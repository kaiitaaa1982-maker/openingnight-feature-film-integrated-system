#!/usr/bin/env node
// staging の PostgreSQL へ、pg-staging.ps1 のデータの投入（seed・library・library-extras・showcase・
// showcase-formats・showcase-distribution・member・reconcile）と同じ SQL を流す。GitHub の ubuntu runner 用。ps1 は残す。
//
// - 投入先は staging 固定。Host が PlanetScale の *.horizon.psdb.cloud で、変数 STAGING_PGHOST_MARK を含み、
//   つなぎ先の database が postgres・schema が public であるときだけ続ける。違えば SQL を流さない
// - apply は workflow_dispatch のときだけ。1つのトランザクション（psql の -1）で、失敗したら全部戻る
// - dry-run は BEGIN から ROLLBACK まで。何も残さない。transaction_guards の CHECK（SQLSTATE 23514）で止まった予行だけ成功にする
// - 日本時間 02:58〜03:15（日次の書き出し）は、始める前と psql の直前に止まる。当てるトランザクションの lock_timeout は 5 秒
// - ログは固定の語の1行だけ。接続値・メール・行の値は出さない
//
// 使い方: node scripts/staging-seed.mjs --kind <種類|auto> --mode <dry-run|apply> [--changed <パス一覧>]
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const KINDS = Object.freeze(['seed', 'reconcile', 'library', 'library-extras', 'showcase', 'showcase-formats', 'showcase-distribution', 'member']);
export const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EVENT_KEYS = new Set(['event', 'cause', 'kind', 'mode', 'outcome', 'sqlstate']);
const GENERIC_MARK = /^(useast|uswest|euwest|eucentral|apnortheast|apsoutheast|apsouth|saeast|staging|postgres|horizon|psdb|cloud|production|prod)\d*$/i;

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!/^--[a-z][a-z-]*$/.test(token)) return { error: 'args' };
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) return { error: 'args' };
    out[token.slice(2)] = value;
    i += 1;
  }
  if (Object.keys(out).some((key) => !['kind', 'mode', 'changed'].includes(key)) || !out.kind || !out.mode) return { error: 'args' };
  return out;
}

export function resolveMode(mode, eventName) {
  if (mode !== 'dry-run' && mode !== 'apply') return { error: 'mode' };
  if (mode === 'apply' && eventName !== 'workflow_dispatch') return { error: 'apply_not_manual' };
  return { mode };
}

export function hostProblems(host) {
  if (typeof host !== 'string' || host.length < 12 || host.length > 253 || host !== host.trim()) return 'host_shape';
  if (/[\s/@:\\]/.test(host) || host.includes('://')) return 'host_shape';
  const normalized = host.toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,62}\.)+[a-z0-9](?:[a-z0-9-]{0,62})$/.test(normalized)) return 'host_shape';
  if (!normalized.endsWith('.horizon.psdb.cloud')) return 'not_staging_host';
  const name = normalized.slice(0, -'.horizon.psdb.cloud'.length);
  if (name.split(/[.-]/).some((part) => part === 'prod' || part === 'production' || part.startsWith('prod'))) return 'production_host';
  return null;
}

export function markProblems(mark) {
  if (typeof mark !== 'string' || mark.length === 0) return 'mark_missing';
  if (mark !== mark.trim()) return 'mark_shape';
  if (!/^[A-Za-z0-9]{10,40}$/.test(mark) || !/[A-Za-z]/.test(mark) || !/[0-9]/.test(mark)) return 'mark_shape';
  if (GENERIC_MARK.test(mark)) return 'mark_too_generic';
  return null;
}

export function targetProblems(host, mark) {
  return hostProblems(host) || markProblems(mark) || (host.toLowerCase().includes(mark.toLowerCase()) ? null : 'not_staging_host');
}

export function envProblems(env) {
  if (!env?.PGPASSWORD) return 'password_missing';
  if (!env.PGUSER || /[\s/]/.test(env.PGUSER)) return 'user_shape';
  if (env.PGPORT && env.PGPORT !== '5432') return 'port';
  if (env.PGDATABASE && env.PGDATABASE !== 'postgres') return 'database';
  if (env.PGSSLMODE && env.PGSSLMODE !== 'verify-full') return 'ssl';
  return targetProblems(env.PGHOST, env.STAGING_PGHOST_MARK);
}

export function normalizeEmail(email) {
  if (typeof email !== 'string' || !email.trim()) return { error: 'member_email_missing' };
  const value = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || /['\\\r\n]/.test(value)) return { error: 'member_email' };
  return { email: value };
}

export function exportWindowBusy(date) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === 'hour').value);
  const minute = Number(parts.find((part) => part.type === 'minute').value);
  const hhmm = hour * 100 + minute;
  return hhmm >= 258 && hhmm <= 315;
}

export function platformProblems(platform) {
  return platform === 'linux' ? null : 'platform';
}

export function psqlVersionProblems(text) {
  const match = String(text ?? '').match(/\b(\d+)\.(\d+)/);
  if (!match || Number(match[1]) < 15) return 'psql_version';
  return null;
}

export function failureEvent(stderr) {
  const text = String(stderr ?? '');
  const state = text.match(/ERROR:\s+([0-9A-Z]{5})\b/);
  const sqlstate = state ? state[1] : null;
  if (sqlstate === '23514' && /transaction_guards/.test(text)) return { cause: 'guard_stopped', sqlstate };
  if (sqlstate === '55P03') return { cause: 'lock_timeout', sqlstate };
  if (!sqlstate && /could not connect|could not translate|Connection refused|timeout expired|password authentication|authentication failed|\bSSL\b|no pg_hba|ENOTFOUND|server closed the connection/i.test(text)) {
    return { cause: 'connect_failed' };
  }
  return sqlstate ? { cause: sqlstate, sqlstate } : { cause: 'unexpected' };
}

export function psqlArgv(file, mode) {
  const common = ['-X', '-w', '-q', '-o', '/dev/null', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose'];
  const setup = ['-c', 'SET LOCAL search_path TO public;', '-c', "SET LOCAL lock_timeout = '5s';"];
  if (mode === 'apply') return [...common, '-1', ...setup, '-f', file];
  if (mode === 'dry-run') return [...common, '-c', 'BEGIN;', ...setup, '-f', file, '-c', 'ROLLBACK;'];
  return null;
}

export function generatorEnv(env) {
  const next = { ...env };
  for (const key of ['PGHOST', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PGPORT', 'PGSSLMODE', 'DATABASE_URL', 'STAGING_MEMBER_EMAIL', 'STAGING_PGHOST_MARK', 'PGPASSFILE', 'PGSERVICE']) delete next[key];
  return next;
}

export function psqlEnv(env, email) {
  const next = { ...env, PGDATABASE: 'postgres', PGPORT: '5432', PGSSLMODE: 'verify-full', PGSSLROOTCERT: 'system', PGCLIENTENCODING: 'UTF8', PGAPPNAME: 'staging-seed' };
  delete next.PGSERVICE;
  delete next.PGPASSFILE;
  delete next.DATABASE_URL;
  if (email) next.STAGING_MEMBER_EMAIL = email;
  else delete next.STAGING_MEMBER_EMAIL;
  return next;
}

export function kindsForPath(path) {
  const normalized = String(path || '').replaceAll('\\', '/').replace(/^\.\//, '');
  if (!normalized || normalized.endsWith('/')) return [];
  const all = () => [...KINDS];
  if (normalized === '.github/workflows/staging-seed.yml' || normalized.endsWith('/scripts/staging-seed.mjs') || normalized.endsWith('/scripts/pg-staging.ps1')) return all();
  if (normalized.startsWith('apps/integrated-prototype/migrations/')) return all();
  if (normalized.startsWith('apps/integrated-prototype/pg/')) {
    if (normalized.endsWith('/pg/staging-member.sql') || normalized.endsWith('/pg/staging-member-entry.sql')) return ['member'];
    if (normalized.endsWith('/pg/reconcile.sql')) return ['reconcile'];
    return all();
  }
  const out = [];
  const add = (kind) => { if (!out.includes(kind)) out.push(kind); };
  if (/\/seed-(staging|sales-demo|all-demo|record-to-sql)\.mjs$/.test(normalized)) add('seed');
  if (normalized.endsWith('/library-staging-extras-sql.mjs') || /\/seed-library-(services|broadcast|moji)\.mjs$/.test(normalized)) add('library-extras');
  else if (normalized.startsWith('apps/integrated-prototype/scripts/library-demo/') || normalized.startsWith('apps/integrated-prototype/fixtures/library-demo')) {
    add('library');
    if (normalized.startsWith('apps/integrated-prototype/fixtures/library-demo') || /\/seed-library-(demo|catalog)\.mjs$/.test(normalized)) add('library-extras');
  }
  if (normalized.endsWith('/demo-fixtures/showcase/staging-distribution-pg.sql') || normalized.endsWith('/showcase-distribution-sql.mjs')) add('showcase-distribution');
  else if (normalized.endsWith('/demo-fixtures/showcase/staging-formats-pg.sql') || normalized.endsWith('/seed-showcase-formats.mjs')) add('showcase-formats');
  else if (normalized.startsWith('apps/integrated-prototype/demo-fixtures/showcase/') || normalized.endsWith('/showcase-staging-sql.mjs') || /\/seed-showcase-(demo|sales)\.mjs$/.test(normalized)) {
    add('showcase');
    if (normalized.endsWith('/showcase-staging-sql.mjs')) add('showcase-formats');
  }
  return out;
}

export function kindsForPaths(paths) {
  const found = new Set(paths.flatMap((path) => kindsForPath(path)));
  return KINDS.filter((kind) => found.has(kind));
}

export function sqlTarget(kind, exists = existsSync) {
  if (!KINDS.includes(kind)) return { error: 'kind' };
  if (kind === 'seed') return { rel: 'data/staging-seed/pg.sql', generate: ['scripts/seed-staging.mjs'] };
  if (kind === 'library') return { rel: 'data/library-staging/pg.sql', generate: ['scripts/library-demo/library-staging-sql.mjs'] };
  if (kind === 'library-extras') return { rel: 'data/library-staging/extras.sql', generate: ['scripts/library-demo/library-staging-extras-sql.mjs'] };
  if (kind === 'showcase') {
    const local = 'data/showcase-staging/pg.sql';
    return { rel: exists(resolve(APP_ROOT, local)) ? local : 'demo-fixtures/showcase/staging-pg.sql' };
  }
  if (kind === 'showcase-formats') {
    const local = 'data/showcase-staging/formats-pg.sql';
    return { rel: exists(resolve(APP_ROOT, local)) ? local : 'demo-fixtures/showcase/staging-formats-pg.sql' };
  }
  if (kind === 'showcase-distribution') return { rel: 'demo-fixtures/showcase/staging-distribution-pg.sql' };
  if (kind === 'member') return { rel: 'pg/staging-member-entry.sql' };
  return { rel: 'pg/reconcile.sql' };
}

export function absoluteSql(rel) {
  const abs = resolve(APP_ROOT, rel);
  if (abs !== APP_ROOT && !abs.startsWith(APP_ROOT + sep)) return { error: 'sql_path' };
  return { abs };
}

export async function inspectSession(query) {
  const row = await query('SELECT current_database() AS database, current_schema() AS schema');
  if (row?.database !== 'postgres') return 'database';
  if (row?.schema !== 'public') return 'schema';
  const tables = await query("SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'organizations') AS has_orgs");
  if (tables?.has_orgs !== true && tables?.has_orgs !== 't') return null;
  const bad = await query("SELECT EXISTS (SELECT 1 FROM organizations WHERE code = 'DEMO-SALES' AND kind IS DISTINCT FROM 'demo') AS bad");
  if (bad?.bad === true || bad?.bad === 't') return 'not_demo';
  return null;
}

async function defaultConnect(env) {
  let pg;
  try {
    pg = (await import('pg')).default;
  } catch {
    const error = new Error('pg_missing');
    error.causeCode = 'pg_missing';
    throw error;
  }
  const client = new pg.Client({
    host: env.PGHOST, user: env.PGUSER, password: env.PGPASSWORD, database: 'postgres', port: 5432,
    ssl: { rejectUnauthorized: true }, connectionTimeoutMillis: 20000, statement_timeout: 15000, application_name: 'staging-seed-check',
  });
  try {
    await client.connect();
  } catch {
    try { await client.end(); } catch { /* 接続の失敗の文は出さない */ }
    const error = new Error('connect_failed');
    error.causeCode = 'connect_failed';
    throw error;
  }
  return { query: async (sql) => (await client.query(sql)).rows[0], close: () => client.end() };
}

function failed(events, cause, extra = {}) {
  return { code: 1, events: [...events, { event: 'staging_seed_failed', cause, ...extra }] };
}

export async function runSeed(options) {
  const events = [];
  const env = options.env ?? {};
  const now = () => (options.now ? options.now() : new Date());
  const spawn = options.spawn ?? spawnSync;
  const exists = options.exists ?? existsSync;
  if (platformProblems(options.platform ?? process.platform)) return failed(events, platformProblems(options.platform ?? process.platform));
  const modeResult = resolveMode(options.mode, options.eventName ?? '');
  if (modeResult.error) return failed(events, modeResult.error);
  const mode = modeResult.mode;
  let kinds;
  if (options.kind === 'auto') {
    if (mode !== 'dry-run') return failed(events, 'apply_not_manual');
    kinds = kindsForPaths(String(options.changedText ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
    if (!kinds.length) return { code: 0, events: [{ event: 'staging_seed_skipped', cause: 'no_kind' }] };
  } else if (KINDS.includes(options.kind)) kinds = [options.kind];
  else return failed(events, 'kind');
  if (mode === 'apply' && kinds.length !== 1) return failed(events, 'apply_one_kind');
  if (exportWindowBusy(now())) return failed(events, 'export_window');
  const envProblem = envProblems(env);
  if (envProblem) return failed(events, envProblem);

  const plans = [];
  for (const kind of kinds) {
    const target = sqlTarget(kind, exists);
    if (target.error) return failed(events, target.error, { kind });
    if (target.generate) {
      const spawned = spawn(options.execPath ?? process.execPath, target.generate, { cwd: APP_ROOT, encoding: 'utf8', timeout: 15 * 60 * 1000, env: generatorEnv(env) });
      if (spawned?.error?.code === 'ETIMEDOUT' || spawned?.signal) return failed(events, 'generate_timeout', { kind });
      if (spawned?.status !== 0) return failed(events, 'generate_failed', { kind });
    }
    const abs = absoluteSql(target.rel);
    if (abs.error) return failed(events, abs.error, { kind });
    if (!exists(abs.abs)) return failed(events, 'sql_missing', { kind });
    let email;
    if (kind === 'member') {
      const normalized = normalizeEmail(env.STAGING_MEMBER_EMAIL);
      if (normalized.error && normalized.error === 'member_email_missing' && options.kind === 'auto') {
        events.push({ event: 'staging_seed_skipped', kind, cause: 'member_email_missing' });
        continue;
      }
      if (normalized.error) return failed(events, normalized.error, { kind });
      email = normalized.email;
    }
    plans.push({ kind, abs: abs.abs, email });
  }
  if (!plans.length) return { code: 0, events };
  if (exportWindowBusy(now())) return failed(events, 'export_window');

  const version = spawn('psql', ['--version'], { encoding: 'utf8', env: { PATH: env.PATH || '', LANG: 'C' } });
  if (version?.error || version?.status !== 0) return failed(events, 'psql_missing');
  const versionProblem = psqlVersionProblems(`${version.stdout ?? ''}\n${version.stderr ?? ''}`);
  if (versionProblem) return failed(events, versionProblem);

  let session;
  try {
    session = await (options.connect ?? defaultConnect)(env);
    const problem = await inspectSession(session.query);
    if (problem) return failed(events, problem);
  } catch (error) {
    return failed(events, error?.causeCode === 'pg_missing' ? 'pg_missing' : 'connect_failed');
  } finally {
    await session?.close?.().catch(() => {});
  }
  if (exportWindowBusy(now())) return failed(events, 'export_window');

  for (const plan of plans) {
    const spawned = spawn('psql', psqlArgv(plan.abs, mode), { cwd: APP_ROOT, encoding: 'utf8', timeout: 30 * 60 * 1000, env: psqlEnv(env, plan.email) });
    if (spawned?.status === 0 && !spawned?.error) {
      events.push({ event: 'staging_seed_ok', kind: plan.kind, mode, outcome: mode === 'apply' ? 'committed' : 'rolled_back' });
      continue;
    }
    const found = failureEvent(`${spawned?.stdout ?? ''}\n${spawned?.stderr ?? ''}`);
    if (found.cause === 'guard_stopped' && mode === 'dry-run') {
      events.push({ event: 'staging_seed_guard', kind: plan.kind, mode, cause: 'guard_stopped' });
      continue;
    }
    const event = found.cause === 'guard_stopped' ? 'staging_seed_guard' : 'staging_seed_failed';
    events.push({ event, kind: plan.kind, mode, cause: found.cause, ...(found.sqlstate ? { sqlstate: found.sqlstate } : {}) });
    return { code: 1, events };
  }
  return { code: 0, events };
}

export function eventProblems(event, env) {
  const line = JSON.stringify(event);
  const secrets = [env?.PGHOST, env?.PGPASSWORD, env?.PGUSER, env?.STAGING_MEMBER_EMAIL, env?.STAGING_PGHOST_MARK].filter((value) => typeof value === 'string' && value.length >= 4);
  if (secrets.some((secret) => line.includes(secret))) return 'secret_in_log';
  if (Object.keys(event).some((key) => !EVENT_KEYS.has(key))) return 'unexpected';
  return null;
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error) {
    process.stdout.write(`${JSON.stringify({ event: 'staging_seed_failed', cause: parsed.error })}\n`);
    process.exitCode = 1;
    return;
  }
  let changedText = '';
  if (parsed.changed) {
    try { changedText = readFileSync(parsed.changed, 'utf8'); }
    catch {
      process.stdout.write(`${JSON.stringify({ event: 'staging_seed_failed', cause: 'args' })}\n`);
      process.exitCode = 1;
      return;
    }
  }
  const result = await runSeed({ kind: parsed.kind, mode: parsed.mode, changedText, env: process.env, eventName: process.env.GITHUB_EVENT_NAME || '' });
  for (const event of result.events) {
    if (eventProblems(event, process.env)) {
      process.stdout.write(`${JSON.stringify({ event: 'staging_seed_failed', cause: 'secret_in_log' })}\n`);
      process.exitCode = 1;
      return;
    }
    process.stdout.write(`${JSON.stringify(event)}\n`);
  }
  process.exitCode = result.code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => {
    process.stdout.write(`${JSON.stringify({ event: 'staging_seed_failed', cause: 'unexpected' })}\n`);
    process.exitCode = 1;
  });
}
