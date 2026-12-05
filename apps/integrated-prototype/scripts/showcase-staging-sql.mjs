#!/usr/bin/env node
// staging 専用。進捗報告会のデモの作品 DEMO-S60（scripts/seed-showcase-demo.mjs）を、staging の組織 DEMO-SALES へ追記する SQL を作る。外部へ接続しない。
// 当てるのは代表（core の runbooks/13。pg-staging.ps1 -Action showcase）。
//
// - 中身は seed-showcase-demo.mjs が作るものと同じ。手元の使い捨ての SQLite に DEMO-SALES を作り（販売の窓の種別は採用済みにする。staging と同じ）、
//   seed を流し、seed が足した行（表ごとに rowid が seed の前より大きい行）を写す。台本の原本・試算・売上報告書の原本も行の値のまま入る
//   （staging の PostgreSQL は、R2 の目印でない値をそのまま読む。src/cloud-r2-db.mjs の R2LargeValueDatabase の hydrateValue）
// - 数の ID（主キーが id の表）は、当てるときに「その表のいまの最大の id + 1」から振り直す（表ごとのずれを一時表 showcase_delta に持つ）。
//   外部キーで seed の行を指す列は同じずれで、組織は DEMO-SALES のコードで、利用者は架空の管理者のメールで、販売の窓の種別は種別のキーで引き直す。
//   組織を持たない表（認識の基準など）は同じ ID をそのまま使う（先頭の止めで、その ID が staging にあることを確かめる）
// - 写さない表: ログイン（sessions）・監査の記録（audit_log。ライブラリのデモと同じ）・同時更新の止め（transaction_guards）
// - 先頭の止め: DEMO-SALES が demo でない・架空の管理者がいない・DEMO-S60 か案件 DEMO-PS か取引先 DEMO-SC- か商品 DEMO-S60- がもうある・
//   使う販売の窓の種別が無い・組織を持たない表の行が無い、のどれかなら何も書かない（transaction_guards の CHECK で止まり、-1 で全部戻る）
// - 後の確かめ: 作品 DEMO-S60 のシーン・撮影日・小道具・予算書の版・売上の明細の数が作り元と合わなければ全部戻す
// - PostgreSQL では最後に、振り直した表の id の順番（identity）を表の最大へ進める（あとから画面で足す行と ID がぶつからないように）
// - SQLite と PostgreSQL の両方で同じ文が通る形（試験 test/showcase-staging-sql.test.mjs が両方へ当てる）。setval だけ PostgreSQL のときに足す
//
// - --part formats: 配信各社の5つの書式（scripts/seed-showcase-formats.mjs）の分だけを写す差分。DEMO-S60 を入れ終えた staging に足す。
//   作品・案件は DEMO-S60・DEMO-PS のコードで引き直し、先頭の止めは「DEMO-S60 がある・取引先 DEMO-FD- と商品 DEMO-S60-VOD がまだ無い」
//
// 使い方: node scripts/showcase-staging-sql.mjs [--part all|formats] [--out data/showcase-staging/pg.sql] [--dialect pg|sqlite]
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {LocalDatabase} from '../src/db.mjs';
import {createApp} from '../src/app.mjs';
import {SALES_DEMO, createOrganization} from './seed-sales-demo.mjs';
import {SHOWCASE_WORK_CODE, loadShowcaseSource, seedShowcaseDemo} from './seed-showcase-demo.mjs';
import {SHOWCASE_SALES} from './seed-showcase-sales.mjs';
import {SHOWCASE_FORMATS, SHOWCASE_FORMAT_PRODUCT} from './seed-showcase-formats.mjs';

export const SKIP_TABLES = Object.freeze(new Set(['sessions', 'audit_log', 'transaction_guards']));
// 組織の中の表で、seed の行でなく staging にもとからある行を指すもの。自然なキーで引き直す
const NATURAL_KEYS = Object.freeze({release_window_types: ['type_key']});
// 差分（--part formats）では、差分の前に入れた作品・案件も自然なキーで引き直す
const FORMAT_NATURAL_KEYS = Object.freeze({...NATURAL_KEYS, works: ['code'], projects: ['code']});
const NATURAL_REF_COLUMNS = Object.freeze({'works.project_id': 'projects'});
// 外部キーを持たないが ID を持つ列（app が手順の中で結ぶ）。どの表の id か。ここに無い *_id・*_by の列に値があれば止める
const SOFT_REFS = Object.freeze({
  'sales_source_commits.binding_id': 'sales_source_bindings', 'sales_source_commits.selection_id': 'sales_source_selections',
  'workflow_schedule_previews.work_id': 'works', 'workflow_schedule_previews.user_id': 'users',
  'workflow_script_commits.work_id': 'works', 'workflow_script_commits.committed_by': 'users',
});

const literal = (value) => {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error(`整数でない数は写せません: ${value}`);
    return String(value);
  }
  if (typeof value === 'string') return `'${value.replace(/'/g, "''")}'`;
  throw new Error(`写せない値の型です: ${typeof value}`);
};
const ident = (name) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`名前に使えない文字があります: ${name}`);
  return name;
};
export const guard = (bad) => `INSERT INTO transaction_guards(value) SELECT 0 WHERE ${bad};`;
const SEQ = Symbol('書いた順');
const TRIGGERED = -1;
const ORG = '(SELECT org_id FROM showcase_ctx)';
const USER = '(SELECT user_id FROM showcase_ctx)';
const delta = (table) => `(SELECT d FROM showcase_delta WHERE t='${ident(table)}')`;

// 手元の使い捨ての SQLite に DEMO-SALES を作って seed を流し、足された行を表ごとに返す
export async function captureShowcase({python = process.env.ON_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), part = 'all'} = {}) {
  if (!['all', 'formats'].includes(part)) throw new Error(`--part は all か formats です（${part}）`);
  const naturalKeys = part === 'formats' ? FORMAT_NATURAL_KEYS : NATURAL_KEYS;
  const dir = mkdtempSync(join(tmpdir(), 'showcase-staging-'));
  const db = new LocalDatabase(join(dir, 'source.sqlite'));
  try {
    await createOrganization(db);
    const app = createApp({db, mode: 'local'});
    const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const adopt = await app.request('/api/release-window-types/adopt', {method: 'POST', headers: {cookie, 'content-type': 'application/json'},
      body: JSON.stringify({reason: 'staging と同じく初期の種別を採用済みにする（showcase-staging-sql）'})});
    if (adopt.status >= 300) throw new Error(`販売の窓の種別を採用できません（${adopt.status}）`);
    const tables = (await db.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")).map((row) => row.name);
    const before = new Map();
    for (const table of tables) before.set(table, Number((await db.get(`SELECT COALESCE(MAX(rowid),0) AS m FROM ${ident(table)}`)).m));
    const org = await db.get('SELECT id FROM organizations WHERE code=?', [SALES_DEMO.orgCode]);
    const admin = await db.get('SELECT id FROM users WHERE email=?', [SALES_DEMO.adminEmail]);
    // 書き込みのたびに、増えた行へ通し番号を振る（行を当てる順を app が書いた順にそろえる。トリガーが前後を見る表があるため。例 確定した予算書の版に検査を足せない）
    const seen = new Map(before), sequence = new Map(tables.map((table) => [table, new Map()]));
    let counter = 0;
    const tableSet = new Set(tables);
    const touched = (sql) => [...String(sql).matchAll(/INSERT\s+INTO\s+([a-z_][a-z0-9_]*)/gi)].map((m) => m[1]).filter((name) => tableSet.has(name));
    // 文が名指しする表を先に、ほかの表（トリガーが足す行）をそのあとに番号を振る
    const mark = async (sqls) => {
      const named = [...new Set(sqls.flatMap(touched))];
      if (!named.length && !sqls.some((sql) => /\b(INSERT|UPDATE|DELETE)\b/i.test(String(sql)))) return;
      for (const table of [...named, ...tables.filter((name) => !named.includes(name))]) {
        const rows = db.raw.prepare(`SELECT rowid AS r FROM ${ident(table)} WHERE rowid>? ORDER BY rowid`).all(seen.get(table));
        // 文が名指ししていない表に増えた行は、トリガーが足した行（当てる先でも親の行を入れればトリガーが足す）
        for (const {r} of rows) sequence.get(table).set(Number(r), named.includes(table) ? (counter += 1) : TRIGGERED);
        if (rows.length) seen.set(table, Number(rows.at(-1).r));
      }
    };
    const wrap = (name, sqlsOf) => { const original = db[name].bind(db); db[name] = async (...args) => { const result = await original(...args); await mark(sqlsOf(...args)); return result; }; };
    wrap('run', (sql) => [sql]);
    wrap('get', (sql) => [sql]);
    wrap('all', (sql) => [sql]);
    wrap('batch', (statements) => statements.map((st) => st.sql));
    // 差分では、5つの書式を入れる直前の行を「前」にする（それまでの行は staging にもうある）
    const beforeFormats = async () => { if (part === 'formats') for (const [table, value] of seen) before.set(table, value); };
    await seedShowcaseDemo(db, {python, beforeFormats});
    const captured = [], triggered = new Map();
    for (const table of tables) {
      if (SKIP_TABLES.has(table)) continue;
      const rows = (await db.all(`SELECT rowid AS __rowid, * FROM ${ident(table)} WHERE rowid>? ORDER BY rowid`, [before.get(table)]))
        .map(({__rowid, ...row}) => {
          const seq = sequence.get(table).get(Number(__rowid));
          if (seq == null) throw new Error(`${table} の行（rowid ${__rowid}）がどの書き込みで入ったか分かりません`);
          return Object.assign(row, {[SEQ]: seq});
        });
      const made = rows.filter((row) => row[SEQ] === TRIGGERED).length;
      if (made && made !== rows.length) throw new Error(`${table} にトリガーが足した行と文で入れた行がまざっています`);
      if (made) { triggered.set(table, made); continue; }
      if (!rows.length) continue;
      const columns = (await db.all(`SELECT name, pk FROM pragma_table_info('${table}') ORDER BY cid`));
      const fks = await db.all(`SELECT id, "table" AS target, "from" AS col, "to" AS ref FROM pragma_foreign_key_list('${table}')`);
      captured.push({table, rows, columns: columns.map((c) => c.name), idKey: columns.length && columns.filter((c) => c.pk).map((c) => c.name).join() === 'id', fks});
    }
    // 組織の外を指す値の読み替えに使う行（自然なキー・組織を持たない表）
    const lookups = {};
    for (const table of Object.keys(naturalKeys)) lookups[table] = new Map((await db.all(`SELECT * FROM ${ident(table)} WHERE org_id=?`, [org.id])).map((row) => [Number(row.id), row]));
    const orgless = new Set();
    for (const table of tables) {
      const cols = (await db.all(`SELECT name FROM pragma_table_info('${table}')`)).map((c) => c.name);
      if (!cols.includes('org_id')) orgless.add(table);
    }
    return {captured, triggered, orgId: Number(org.id), adminId: Number(admin.id), lookups, orgless, part, naturalKeys};
  } finally {
    db.close();
    rmSync(dir, {recursive: true, force: true});
  }
}

// FK の並び（参照先を先に入れる）。同じ表どうしの参照（前の版）は rowid の順で足りる
function insertOrder(captured) {
  const names = new Set(captured.map((c) => c.table));
  const done = new Set(), order = [];
  const visit = (entry, path = new Set()) => {
    if (done.has(entry.table)) return;
    if (path.has(entry.table)) throw new Error(`外部キーが輪になっています: ${[...path, entry.table].join(' → ')}`);
    path.add(entry.table);
    for (const fk of entry.fks) if (fk.target !== entry.table && names.has(fk.target)) visit(captured.find((c) => c.table === fk.target), path);
    path.delete(entry.table);
    done.add(entry.table);
    order.push(entry);
  };
  for (const entry of captured) visit(entry);
  return order;
}

// 行の並び: 書いた順（SEQ）を基本に、外部キーで指す seed の行が先に入るように待たせる（組の参照も同じ。指す値が NULL の組は見ない）
function rowOrder(order) {
  const byTable = new Map(order.map((entry) => [entry.table, entry]));
  const keyOf = (values) => JSON.stringify(values.map((v) => (v == null ? null : String(v))));
  const index = new Map();  // "表|列,列" → Map(値の組 → 行)
  const lookup = (table, cols) => {
    const name = `${table}|${cols.join(',')}`;
    if (!index.has(name)) index.set(name, new Map(byTable.get(table).rows.map((row) => [keyOf(cols.map((c) => row[c])), row])));
    return index.get(name);
  };
  const items = order.flatMap((entry) => entry.rows.map((row) => ({entry, row}))).sort((a, b) => a.row[SEQ] - b.row[SEQ]);
  const deps = new Map();
  for (const item of items) {
    const groups = new Map();
    for (const [i, fk] of item.entry.fks.entries()) {
      const id = fk.id ?? i;
      if (!groups.has(id)) groups.set(id, {target: fk.target, from: [], to: []});
      groups.get(id).from.push(fk.col);
      groups.get(id).to.push(fk.ref);
    }
    const needs = [];
    for (const g of groups.values()) {
      if (!byTable.has(g.target)) continue;
      const values = g.from.map((c) => item.row[c]);
      if (values.some((v) => v == null)) continue;
      const found = lookup(g.target, g.to).get(keyOf(values));
      if (found && found !== item.row) needs.push(found);
    }
    deps.set(item.row, needs);
  }
  const done = new Set(), out = [];
  let pending = items;
  while (pending.length) {
    const next = [];
    for (const item of pending) {
      if (deps.get(item.row).every((row) => done.has(row))) { done.add(item.row); out.push(item); } else next.push(item);
    }
    if (next.length === pending.length) throw new Error(`行の並びが決まりません（${next[0].entry.table} ほか ${next.length}行）`);
    pending = next;
  }
  return out;
}

export function buildShowcaseSql({captured, triggered = new Map(), orgId, adminId, lookups, orgless, part = 'all', naturalKeys = NATURAL_KEYS}, {dialect = 'pg', source = null} = {}) {
  const byTable = new Map(captured.map((c) => [c.table, c]));
  const minId = new Map(captured.filter((c) => c.idKey).map((c) => [c.table, Math.min(...c.rows.map((r) => Number(r.id)))]));
  const external = new Map();  // 組織を持たない表の参照 → 値の集まり（先頭の止めで有ることを確かめる）
  const typeKeys = new Set();
  // 1つの列の値を、当てる先の式にする
  const expressionFor = (entry, column, value, visiting = new Set()) => {
    const here = `${entry.table}.${column}`;
    if (visiting.has(here)) return null;
    visiting.add(here);
    if (value === null || value === undefined) return 'NULL';
    if (column === 'org_id') {
      if (Number(value) !== orgId) throw new Error(`${entry.table}.org_id が DEMO-SALES ではありません（${value}）`);
      return ORG;
    }
    if (entry.idKey && column === 'id') return `(${literal(Number(value))}+${delta(entry.table)})`;
    const soft = SOFT_REFS[here];
    if (soft === 'users') {
      if (Number(value) !== adminId) throw new Error(`${here} が架空の管理者以外の利用者を指しています（${value}）`);
      return USER;
    }
    if (soft) {
      if (!byTable.get(soft)?.idKey || Number(value) < minId.get(soft)) throw new Error(`${here} が seed の外の ${soft}（${value}）を指しています`);
      return `(${literal(Number(value))}+${delta(soft)})`;
    }
    const fks = entry.fks.filter((fk) => fk.col === column);
    if (!fks.length) {
      if (/(_id|_by)$/.test(column)) throw new Error(`${here} は外部キーの無い ID の列です。SOFT_REFS に行き先の表を足してください`);
      return literal(value);
    }
    // 1つの列が複数の外部キーに出るときは、どれも同じ読み替えになること（例: org_id と組の参照）
    const forms = new Set(fks.map((fk) => {
      if (fk.target === 'users' || (fk.target === 'memberships' && fk.ref === 'user_id')) {
        if (Number(value) !== adminId) throw new Error(`${entry.table}.${column} が架空の管理者以外の利用者を指しています（${value}）`);
        return USER;
      }
      if (fk.target === 'organizations') return ORG;
      const target = byTable.get(fk.target);
      if (target && target.idKey && fk.ref === 'id' && Number(value) >= minId.get(fk.target)) return `(${literal(Number(value))}+${delta(fk.target)})`;
      if (naturalKeys[fk.target] && fk.ref === 'id') {
        const row = lookups[fk.target].get(Number(value));
        if (!row) throw new Error(`${entry.table}.${column} の ${fk.target} ${value} が読み替えられません`);
        const keys = naturalKeys[fk.target];
        if (fk.target === 'release_window_types') typeKeys.add(row.type_key);
        return `(SELECT id FROM ${ident(fk.target)} WHERE org_id=${ORG} AND ${keys.map((k) => `${ident(k)}=${literal(row[k])}`).join(' AND ')})`;
      }
      // 自然なキーで引き直す表の、ID でない列を指す組の参照（例 (org_id, project_id, work_id) → works の project_id は案件の ID）
      const naturalRef = NATURAL_REF_COLUMNS[`${fk.target}.${fk.ref}`];
      if (naturalKeys[fk.target] && naturalRef && naturalKeys[naturalRef]) {
        const row = lookups[naturalRef].get(Number(value));
        if (!row) throw new Error(`${entry.table}.${column} の ${naturalRef} ${value} が読み替えられません`);
        return `(SELECT id FROM ${ident(naturalRef)} WHERE org_id=${ORG} AND ${naturalKeys[naturalRef].map((k) => `${ident(k)}=${literal(row[k])}`).join(' AND ')})`;
      }
      if (orgless.has(fk.target)) {
        const key = `${fk.target}.${fk.ref}`;
        if (!external.has(key)) external.set(key, new Set());
        external.get(key).add(value);
        return literal(value);
      }
      // 組の参照の列（例 (org_id, work_id, location_key) → production_locations）。相手の表のその列と同じ読み替えにする
      if (target && fk.ref !== 'id') return expressionFor(target, fk.ref, value, new Set(visiting));
      throw new Error(`${entry.table}.${column} が seed の外の ${fk.target}.${fk.ref}（${value}）を指しています`);
    }));
    forms.delete(null);
    if (forms.size === 0) return literal(value);
    if (forms.size !== 1) throw new Error(`${entry.table}.${column} の読み替えが1つに決まりません: ${[...forms].join(' / ')}`);
    return [...forms][0];
  };

  const order = insertOrder(captured);
  const out = [];
  out.push(part === 'formats' ? `-- 進捗報告会のデモの作品 ${SHOWCASE_WORK_CODE} に、配信各社の5つの書式の2月分を staging の DEMO-SALES へ追記する差分（生成: scripts/showcase-staging-sql.mjs --part formats。手で直さない）`
    : `-- 進捗報告会のデモの作品 ${SHOWCASE_WORK_CODE} を staging の DEMO-SALES へ追記する（生成: scripts/showcase-staging-sql.mjs。手で直さない）`);
  out.push(`-- 表 ${order.length}・行 ${order.reduce((n, e) => n + e.rows.length, 0)}。${dialect === 'pg' ? 'psql -1 で1つのトランザクションとして流す' : 'SQLite（試験）'}`);
  out.push(`CREATE TEMP TABLE showcase_ctx AS SELECT o.id AS org_id, (SELECT m.user_id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=o.id AND u.email=${literal(SALES_DEMO.adminEmail)}) AS user_id FROM organizations o WHERE o.code=${literal(SALES_DEMO.orgCode)} AND o.kind='demo';`);
  // 先頭の止め
  out.push(guard('NOT EXISTS (SELECT 1 FROM showcase_ctx)'));
  out.push(guard('EXISTS (SELECT 1 FROM showcase_ctx WHERE user_id IS NULL)'));
  if (part === 'formats') {
    out.push(guard(`NOT EXISTS (SELECT 1 FROM works WHERE org_id=${ORG} AND code=${literal(SHOWCASE_WORK_CODE)})`));
    out.push(guard(`EXISTS (SELECT 1 FROM partners WHERE org_id=${ORG} AND code IN (${SHOWCASE_FORMATS.map((f) => literal(f.code)).join(',')}))`));
    out.push(guard(`EXISTS (SELECT 1 FROM products WHERE org_id=${ORG} AND sku=${literal(SHOWCASE_FORMAT_PRODUCT.sku)})`));
  } else {
    out.push(guard(`EXISTS (SELECT 1 FROM works WHERE org_id=${ORG} AND code=${literal(SHOWCASE_WORK_CODE)})`));
    out.push(guard(`EXISTS (SELECT 1 FROM projects WHERE org_id=${ORG} AND code=${literal(source?.series?.projectCode ?? 'DEMO-PS')})`));
    out.push(guard(`EXISTS (SELECT 1 FROM partners WHERE org_id=${ORG} AND code IN (${SHOWCASE_SALES.partners.map((p) => literal(p.code)).join(',')}))`));
    out.push(guard(`EXISTS (SELECT 1 FROM products WHERE org_id=${ORG} AND sku IN (${[...SHOWCASE_SALES.products.map((p) => p.sku), SHOWCASE_FORMAT_PRODUCT.sku].map(literal).join(',')}))`));
  }
  // 値を作ってから（種別のキーと組織の外の参照が分かる）、止めと本文を並べる
  // 行は app が書いた順に当てる。ただし、あとで直された値（例 撮影の場所）が指す行がまだ入っていなければ、その行が入るまで待たせる
  const body = rowOrder(order).map(({entry, row}) => `INSERT INTO ${ident(entry.table)}(${entry.columns.map(ident).join(',')}) VALUES(${entry.columns.map((c) => expressionFor(entry, c, row[c])).join(',')});`);
  for (const key of typeKeys) out.push(guard(`NOT EXISTS (SELECT 1 FROM release_window_types WHERE org_id=${ORG} AND type_key=${literal(key)})`));
  for (const [key, values] of external) {
    const [table, column] = key.split('.');
    for (const value of values) out.push(guard(`NOT EXISTS (SELECT 1 FROM ${ident(table)} WHERE ${ident(column)}=${literal(value)})`));
  }
  out.push('CREATE TEMP TABLE showcase_delta(t TEXT PRIMARY KEY, d INTEGER NOT NULL);');
  for (const entry of order.filter((e) => e.idKey)) {
    out.push(`INSERT INTO showcase_delta(t,d) SELECT '${ident(entry.table)}', COALESCE(MAX(id),0)+1-${minId.get(entry.table)} FROM ${ident(entry.table)};`);
  }
  out.push(...body);
  // 後の確かめ（作り元の数と同じか）
  const count = (table) => byTable.get(table)?.rows.length ?? 0;
  const work = `(SELECT id FROM works WHERE org_id=${ORG} AND code=${literal(SHOWCASE_WORK_CODE)})`;
  if (part === 'formats') {
    const fd = `(SELECT id FROM partners WHERE org_id=${ORG} AND code IN (${SHOWCASE_FORMATS.map((f) => literal(f.code)).join(',')}))`;
    out.push(guard(`(SELECT COUNT(*) FROM sale_lines WHERE org_id=${ORG} AND work_id=${work} AND partner_id IN ${fd})<>${count('sale_lines')}`));
    out.push(guard(`(SELECT COUNT(*) FROM report_imports WHERE org_id=${ORG} AND work_id=${work} AND partner_id IN ${fd})<>${count('report_imports')}`));
  } else {
    const checks = [['scenes', count('scenes')], ['shooting_days', count('shooting_days')], ['prop_items', count('prop_items')], ['sale_lines', count('sale_lines')]];
    for (const [table, n] of checks) out.push(guard(`(SELECT COUNT(*) FROM ${table} WHERE org_id=${ORG} AND work_id=${work})<>${n}`));
    out.push(guard(`(SELECT COUNT(*) FROM budget_versions WHERE org_id=${ORG} AND project_id=(SELECT project_id FROM works WHERE org_id=${ORG} AND code=${literal(SHOWCASE_WORK_CODE)}))<>${count('budget_versions')}`));
  }
  // トリガーが足す表は、作り元と同じ数になったか（組織の中のその作品の分。作品の列が無い表は組織の中の増えた数を見ない）
  for (const [table, n] of triggered) out.push(`-- トリガーが足す表: ${table}（作り元 ${n}行）`);
  if (dialect === 'pg') {
    for (const entry of order.filter((e) => e.idKey)) out.push(`SELECT setval(pg_get_serial_sequence('${ident(entry.table)}','id'), (SELECT MAX(id) FROM ${ident(entry.table)}));`);
  }
  out.push('DROP TABLE showcase_delta;');
  out.push('DROP TABLE showcase_ctx;');
  return `${out.join('\n')}\n`;
}

// SQL の文を1行ずつに分ける（生成した文は1文1行。値の中の改行は文字の中なので、行の終わりの ; で区切らない）
export function splitStatements(sql) {
  const statements = [];
  let current = '', quoted = false;
  for (const ch of sql) {
    if (ch === "'") quoted = !quoted;
    if (!quoted && ch === ';') { statements.push(current.trim()); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) statements.push(current.trim());
  return statements.filter((s) => s && !s.split('\n').every((line) => line.startsWith('--') || !line.trim())).map((s) => s.split('\n').filter((line) => !line.startsWith('--')).join('\n'));
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const option = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
  const appRoot = fileURLToPath(new URL('..', import.meta.url));
  const part = option('--part', 'all');
  const out = resolve(option('--out', join(appRoot, 'data', 'showcase-staging', part === 'formats' ? 'formats-pg.sql' : 'pg.sql')));
  const dialect = option('--dialect', 'pg');
  const captured = await captureShowcase({part});
  const sql = buildShowcaseSql(captured, {dialect, source: await loadShowcaseSource()});
  mkdirSync(dirname(out), {recursive: true});
  writeFileSync(out, sql);
  console.log(`書き出しました: ${out}（表 ${captured.captured.length}・文 ${splitStatements(sql).length}・${Buffer.byteLength(sql).toLocaleString('ja-JP')}バイト）`);
}
