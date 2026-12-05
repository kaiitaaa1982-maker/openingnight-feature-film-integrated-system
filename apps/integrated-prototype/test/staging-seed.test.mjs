// staging の投入（scripts/staging-seed.mjs）と workflow staging-seed.yml の形。
// 外部の PostgreSQL にはつながない。接続先の検査・予行の ROLLBACK・apply が手動のときだけ、を関数で確かめる。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  APP_ROOT, KINDS, absoluteSql, envProblems, eventProblems, exportWindowBusy, failureEvent, generatorEnv,
  hostProblems, kindsForPath, kindsForPaths, markProblems, normalizeEmail, parseArgs, platformProblems,
  psqlArgv, psqlEnv, psqlVersionProblems, resolveMode, runSeed, sqlTarget, targetProblems,
} from '../scripts/staging-seed.mjs';

const HOST = 'exmpl000host-apnortheast1.horizon.psdb.cloud';
const MARK = 'exmpl000host';
const env = {
  PGHOST: HOST, PGUSER: 'postgres.exmpl000host', PGPASSWORD: 'pscale_pw_test_only_not_real',
  STAGING_PGHOST_MARK: MARK, PATH: '/usr/bin', STAGING_MEMBER_EMAIL: 'Member@Example.invalid',
};
const quiet = () => new Date('2026-12-02T01:00:00Z');
const workflow = () => readFileSync(new URL('../../../.github/workflows/staging-seed.yml', import.meta.url), 'utf8');

function sessionQuery(row = { bad: false }) {
  return async (sql) => {
    if (sql.includes('current_database')) return { database: 'postgres', schema: 'public' };
    if (sql.includes('information_schema')) return { has_orgs: true };
    if (sql.includes('DEMO-SALES')) return row;
    throw new Error('unexpected sql');
  };
}

function install({ status = 0, stderr = '', query = sessionQuery(), exists = existsSync } = {}) {
  const calls = [];
  let connects = 0;
  const spawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    if (cmd === 'psql' && args[0] === '--version') return { status: 0, stdout: 'psql (PostgreSQL) 16.4\n' };
    return { status, stdout: '', stderr };
  };
  const connect = async () => {
    connects += 1;
    return { query, close: async () => {} };
  };
  return { calls, connect, spawn, exists, connects: () => connects };
}

test('日本時間 02:58 から 03:15 のあいだだけ書き出しの時間とみる', () => {
  assert.equal(exportWindowBusy(new Date('2026-12-02T17:57:00Z')), false);
  assert.equal(exportWindowBusy(new Date('2026-12-02T17:58:00Z')), true);
  assert.equal(exportWindowBusy(new Date('2026-12-02T18:15:00Z')), true);
  assert.equal(exportWindowBusy(new Date('2026-12-02T18:16:00Z')), false);
  assert.equal(exportWindowBusy(quiet()), false);
});

test('Host は PlanetScale の staging の形で、印を含み、本番の印なら止まる', () => {
  assert.equal(targetProblems(HOST, MARK), null);
  assert.equal(hostProblems('https://' + HOST), 'host_shape');
  assert.equal(hostProblems('127.0.0.1'), 'host_shape');
  assert.equal(hostProblems('prod-db.horizon.psdb.cloud'), 'production_host');
  assert.equal(hostProblems('db.example.com'), 'not_staging_host');
  assert.equal(targetProblems(HOST, 'otherid99xx'), 'not_staging_host');
  assert.equal(markProblems(''), 'mark_missing');
  assert.equal(markProblems('apnortheast1'), 'mark_too_generic');
  assert.equal(markProblems('horizon.psdb.cloud'), 'mark_shape');
  assert.equal(markProblems('short1'), 'mark_shape');
  assert.equal(envProblems({ ...env, PGSSLMODE: 'disable' }), 'ssl');
  assert.equal(envProblems({ ...env, PGPORT: '6432' }), 'port');
  assert.equal(envProblems({ ...env, PGDATABASE: 'app' }), 'database');
  assert.equal(envProblems({ ...env, PGPASSWORD: '' }), 'password_missing');
});

test('apply は手動起動のときだけ通り、push では止まる', () => {
  assert.equal(resolveMode('dry-run', 'push').mode, 'dry-run');
  assert.equal(resolveMode('apply', 'workflow_dispatch').mode, 'apply');
  assert.equal(resolveMode('apply', 'push').error, 'apply_not_manual');
  assert.equal(resolveMode('apply', '').error, 'apply_not_manual');
  assert.equal(resolveMode('commit', 'workflow_dispatch').error, 'mode');
  assert.equal(platformProblems('linux'), null);
  assert.equal(platformProblems('win32'), 'platform');
});

test('変わったパスから、投入の種類だけを選ぶ', () => {
  assert.deepEqual(kindsForPath('apps/integrated-prototype/migrations/20261202T0000_x.sql'), [...KINDS]);
  assert.deepEqual(kindsForPath('apps/integrated-prototype/pg/schema.sql'), [...KINDS]);
  assert.deepEqual(kindsForPath('apps/integrated-prototype/pg/staging-member-entry.sql'), ['member']);
  assert.deepEqual(kindsForPath('apps/integrated-prototype/pg/reconcile.sql'), ['reconcile']);
  assert.deepEqual(kindsForPath('apps/integrated-prototype/demo-fixtures/showcase/staging-pg.sql'), ['showcase']);
  assert.deepEqual(kindsForPath('apps/integrated-prototype/demo-fixtures/showcase/staging-formats-pg.sql'), ['showcase-formats']);
  assert.deepEqual(kindsForPath('apps/integrated-prototype/demo-fixtures/showcase/staging-distribution-pg.sql'), ['showcase-distribution']);
  assert.deepEqual(kindsForPath('apps/integrated-prototype/scripts/showcase-distribution-sql.mjs'), ['showcase-distribution']);
  assert.deepEqual(kindsForPath('apps/integrated-prototype/demo-fixtures/languages/royalty-deal-1.json'), []);
  assert.deepEqual(kindsForPath('apps/integrated-prototype/scripts/library-demo/library-staging-sql.mjs'), ['library']);
  assert.deepEqual(kindsForPath('apps/integrated-prototype/scripts/library-demo/library-staging-extras-sql.mjs'), ['library-extras']);
  assert.deepEqual(kindsForPath('apps/integrated-prototype/fixtures/library-demo-sales.csv.gz'), ['library', 'library-extras']);
  assert.deepEqual(kindsForPath('apps/integrated-prototype/scripts/seed-staging.mjs'), ['seed']);
  assert.deepEqual(kindsForPaths([
    'apps/integrated-prototype/demo-fixtures/showcase/staging-formats-pg.sql',
    'apps/integrated-prototype/scripts/seed-staging.mjs',
  ]), ['seed', 'showcase-formats']);
});

test('showcase はリポジトリの SQL を使い、seed は生成先を指す', () => {
  assert.equal(sqlTarget('showcase').rel, 'demo-fixtures/showcase/staging-pg.sql');
  assert.equal(sqlTarget('showcase-formats').rel, 'demo-fixtures/showcase/staging-formats-pg.sql');
  assert.equal(sqlTarget('showcase-distribution').rel, 'demo-fixtures/showcase/staging-distribution-pg.sql');
  assert.equal(sqlTarget('member').rel, 'pg/staging-member-entry.sql');
  assert.equal(sqlTarget('reconcile').rel, 'pg/reconcile.sql');
  for (const rel of ['demo-fixtures/showcase/staging-pg.sql', 'demo-fixtures/showcase/staging-formats-pg.sql', 'demo-fixtures/showcase/staging-distribution-pg.sql', 'pg/staging-member-entry.sql', 'pg/reconcile.sql']) {
    assert.equal(existsSync(resolve(APP_ROOT, rel)), true, rel);
  }
  assert.deepEqual(sqlTarget('seed').generate, ['scripts/seed-staging.mjs']);
  assert.equal(absoluteSql('../outside.sql').error, 'sql_path');
});

test('dry-run は ROLLBACK、apply は -1。生成の環境から接続値を外す', () => {
  const file = '/work/demo.sql';
  assert.equal(psqlArgv(file, 'dry-run').includes('-1'), false);
  assert.ok(psqlArgv(file, 'dry-run').includes('ROLLBACK;'));
  assert.ok(psqlArgv(file, 'apply').includes('-1'));
  assert.equal(psqlArgv(file, 'apply').includes('ROLLBACK;'), false);
  assert.equal(psqlArgv(file, 'apply').includes('/dev/null'), true);
  const generated = generatorEnv(env);
  assert.equal(generated.PGHOST, undefined);
  assert.equal(generated.PGPASSWORD, undefined);
  assert.equal(generated.STAGING_MEMBER_EMAIL, undefined);
  assert.equal(psqlEnv(env, 'member@example.invalid').PGSSLMODE, 'verify-full');
  assert.equal(psqlEnv(env).STAGING_MEMBER_EMAIL, undefined);
  assert.equal(normalizeEmail('Member@Example.invalid').email, 'member@example.invalid');
  assert.equal(normalizeEmail('not-an-email').error, 'member_email');
  assert.equal(psqlVersionProblems('psql (PostgreSQL) 16.4'), null);
  assert.equal(psqlVersionProblems('psql (PostgreSQL) 14.2'), 'psql_version');
});

test('予行はつなぎ先を確かめてから ROLLBACK し、push の apply は接続しない', async () => {
  const fake = install();
  const dry = await runSeed({
    kind: 'showcase', mode: 'dry-run', eventName: 'push', env, platform: 'linux', now: quiet, spawn: fake.spawn, connect: fake.connect,
  });
  assert.equal(dry.code, 0);
  assert.equal(fake.connects(), 1);
  assert.equal(dry.events[0].outcome, 'rolled_back');
  const psql = fake.calls.find((call) => call.cmd === 'psql' && call.args[0] !== '--version');
  assert.ok(psql.args.includes('ROLLBACK;'));
  assert.equal(psql.args.includes('-1'), false);
  assert.equal(psql.opts.env.PGPASSWORD, env.PGPASSWORD);
  assert.equal(psql.opts.env.STAGING_MEMBER_EMAIL, undefined);

  const blocked = install();
  const apply = await runSeed({
    kind: 'showcase', mode: 'apply', eventName: 'push', env, platform: 'linux', now: quiet, spawn: blocked.spawn, connect: blocked.connect,
  });
  assert.equal(apply.code, 1);
  assert.equal(apply.events[0].cause, 'apply_not_manual');
  assert.equal(blocked.connects(), 0);
  assert.equal(blocked.calls.length, 0);
});

test('印が違う・デモでない・書き出しの時間は、SQL を流す前に止まる', async () => {
  for (const [name, options, cause] of [
    ['host', { env: { ...env, PGHOST: 'db.example.com' } }, 'not_staging_host'],
    ['window', { now: () => new Date('2026-12-02T18:00:00Z') }, 'export_window'],
    ['demo', { query: sessionQuery({ bad: true }) }, 'not_demo'],
  ]) {
    const fake = install({ query: options.query });
    const result = await runSeed({
      kind: 'showcase', mode: 'dry-run', eventName: 'workflow_dispatch', env: options.env ?? env,
      platform: 'linux', now: options.now ?? quiet, spawn: fake.spawn, connect: fake.connect,
    });
    assert.equal(result.code, 1, name);
    assert.equal(result.events.at(-1).cause, cause, name);
    assert.equal(fake.calls.some((call) => call.cmd === 'psql' && call.args.includes('-f')), false, name);
  }
});

test('止めが働いた予行は成功、apply は失敗で戻ったことにする', async () => {
  const stderr = 'psql:/work/pg.sql:3: ERROR:  23514: new row for relation "transaction_guards" violates check constraint "transaction_guards_value_check"\nDETAIL: Failing row contains (secret-host.example, member@example.invalid).\n';
  assert.equal(failureEvent(stderr).cause, 'guard_stopped');
  assert.equal(JSON.stringify(failureEvent(stderr)).includes('secret-host'), false);
  const dry = install({ status: 1, stderr });
  const dryResult = await runSeed({
    kind: 'showcase', mode: 'dry-run', eventName: 'push', env, platform: 'linux', now: quiet, spawn: dry.spawn, connect: dry.connect,
  });
  assert.equal(dryResult.code, 0);
  assert.equal(dryResult.events[0].event, 'staging_seed_guard');
  const apply = install({ status: 1, stderr });
  const applyResult = await runSeed({
    kind: 'showcase', mode: 'apply', eventName: 'workflow_dispatch', env, platform: 'linux', now: quiet, spawn: apply.spawn, connect: apply.connect,
  });
  assert.equal(applyResult.code, 1);
  assert.equal(applyResult.events[0].cause, 'guard_stopped');
  assert.equal(JSON.stringify(applyResult.events).includes('member@example.invalid'), false);
});

test('表が無い 42P01 は transaction_guards の名を含んでも予行を失敗にする', async () => {
  const stderr = 'psql:/work/pg.sql:1: ERROR:  42P01: relation "transaction_guards" does not exist\n';
  assert.equal(failureEvent(stderr).cause, '42P01');
  assert.equal(failureEvent(stderr).sqlstate, '42P01');
  const dry = install({ status: 1, stderr });
  const result = await runSeed({
    kind: 'showcase', mode: 'dry-run', eventName: 'push', env, platform: 'linux', now: quiet, spawn: dry.spawn, connect: dry.connect,
  });
  assert.equal(result.code, 1);
  assert.equal(result.events.at(-1).event, 'staging_seed_failed');
  assert.equal(result.events.at(-1).cause, '42P01');
  assert.equal(JSON.stringify(result.events).includes('transaction_guards'), false);
});

test('transaction_guards 以外の CHECK（23514）は予行を失敗にする', async () => {
  const stderr = 'psql:/work/pg.sql:1: ERROR:  23514: new row for relation "partners" violates check constraint "partners_code_check"\n';
  assert.equal(failureEvent(stderr).cause, '23514');
  assert.equal(failureEvent(stderr).sqlstate, '23514');
  const dry = install({ status: 1, stderr });
  const result = await runSeed({
    kind: 'showcase', mode: 'dry-run', eventName: 'push', env, platform: 'linux', now: quiet, spawn: dry.spawn, connect: dry.connect,
  });
  assert.equal(result.code, 1);
  assert.equal(result.events.at(-1).event, 'staging_seed_failed');
  assert.equal(result.events.at(-1).cause, '23514');
});

test('apply は -1 で1本だけ。生成スクリプトに接続値を渡さない', async () => {
  const fake = install({ exists: () => true });
  const result = await runSeed({
    kind: 'seed', mode: 'apply', eventName: 'workflow_dispatch', env, platform: 'linux', now: quiet, spawn: fake.spawn, connect: fake.connect, execPath: '/usr/bin/node', exists: fake.exists,
  });
  assert.equal(result.code, 0);
  assert.equal(result.events[0].outcome, 'committed');
  const generate = fake.calls.find((call) => call.cmd === '/usr/bin/node');
  assert.deepEqual(generate.args, ['scripts/seed-staging.mjs']);
  assert.equal(generate.opts.env.PGHOST, undefined);
  assert.equal(generate.opts.env.PGPASSWORD, undefined);
  const psql = fake.calls.find((call) => call.cmd === 'psql' && call.args.includes('-1'));
  assert.ok(psql);
  assert.equal(psql.args.includes('ROLLBACK;'), false);
});

test('自動の member はメールが無いとき接続せずに飛ばし、手動は止まる', async () => {
  const without = { ...env };
  delete without.STAGING_MEMBER_EMAIL;
  const auto = install();
  const skipped = await runSeed({
    kind: 'auto', mode: 'dry-run', eventName: 'push', changedText: 'apps/integrated-prototype/pg/staging-member.sql\n',
    env: without, platform: 'linux', now: quiet, spawn: auto.spawn, connect: auto.connect,
  });
  assert.equal(skipped.code, 0);
  assert.equal(skipped.events[0].cause, 'member_email_missing');
  assert.equal(auto.connects(), 0);
  const manual = install();
  const stopped = await runSeed({
    kind: 'member', mode: 'dry-run', eventName: 'workflow_dispatch', env: without, platform: 'linux', now: quiet,
    spawn: manual.spawn, connect: manual.connect,
  });
  assert.equal(stopped.events.at(-1).cause, 'member_email_missing');
  assert.equal(manual.connects(), 0);
});

test('ログの1行に接続値を混ぜたら、その行を出さずに止まる原因へ替える', () => {
  assert.equal(eventProblems({ event: 'staging_seed_ok', kind: 'seed', mode: 'dry-run', outcome: 'rolled_back' }, env), null);
  assert.equal(eventProblems({ event: 'staging_seed_failed', cause: env.PGHOST }, env), 'secret_in_log');
  assert.equal(eventProblems({ event: 'staging_seed_failed', password: 'x' }, env), 'unexpected');
  assert.deepEqual(parseArgs(['--kind', 'seed', '--mode', 'dry-run']), { kind: 'seed', mode: 'dry-run' });
  assert.equal(parseArgs(['--kind', 'seed', '--mode']).error, 'args');
});

test('workflow は main だけ・ubuntu・dry-run 既定・staging の secret だけで、本番の接続情報を参照しない', () => {
  const source = workflow();
  assert.match(source, /^name: staging-seed\n/);
  assert.match(source, /type: choice\n\s+options:\n(?:\s+- .+\n)+/);
  assert.match(source, /default: dry-run/);
  assert.match(source, /branches: \[main\]/);
  assert.match(source, /apps\/integrated-prototype\/demo-fixtures\/\*\*/);
  assert.match(source, /apps\/integrated-prototype\/migrations\/\*\*/);
  assert.match(source, /if: github\.ref == 'refs\/heads\/main' && vars\.STAGING_SEED_ENABLED == 'true'/);
  assert.match(source, /runs-on: ubuntu-latest/);
  assert.match(source, /group: staging-seed\n\s+cancel-in-progress: false/);
  assert.match(source, /0258/);
  assert.match(source, /0315/);
  assert.match(source, /npm ci --ignore-scripts/);
  assert.match(source, /SEED_MODE: \$\{\{ github\.event_name == 'workflow_dispatch' && inputs\.mode \|\| 'dry-run' \}\}/);
  assert.match(source, /SEED_KIND: \$\{\{ github\.event_name == 'workflow_dispatch' && inputs\.kind \|\| 'auto' \}\}/);
  assert.doesNotMatch(source, /GITHUB_EVENT_NAME:/);
  assert.doesNotMatch(source, /claude|@claude|anthropic|CLOUDFLARE|PRODUCTION_/i);
  const secrets = [...new Set([...source.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((match) => match[1]))].sort();
  assert.deepEqual(secrets, ['STAGING_MEMBER_EMAIL', 'STAGING_PGHOST', 'STAGING_PGPASSWORD', 'STAGING_PGUSER']);
  const migrate = readFileSync(new URL('../../../.github/workflows/staging-pg-migrate.yml', import.meta.url), 'utf8');
  const pin = (text, action) => text.match(new RegExp(`uses: ${action}@([0-9a-f]{40})`))[1];
  assert.equal(pin(source, 'actions/checkout'), pin(migrate, 'actions/checkout'));
  assert.equal(pin(source, 'actions/setup-node'), pin(migrate, 'actions/setup-node'));
});
