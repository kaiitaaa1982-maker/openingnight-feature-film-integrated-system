#!/usr/bin/env node
// staging 専用。ライブラリ販売のデモ（固定データ fixtures/library-demo-*）を、staging の既存のデモの組織 DEMO-SALES（kind=demo）へ
// 追記で入れる SQL を作る。外部へ接続しない。当てるのは代表（core の runbooks/13 の pg-staging.ps1 -Action library）。
//
// - staging には組織を受け口から作る道が無いので、新しい組織は作らず DEMO-SALES に入れる。コードは LW・LP・LS・DEMO-LIB で、既存のデモの行とぶつからない
// - ID は書かない（各表の採番に任せる）。固定データは一時表に積み、作品・取引先・商品はコードで引いて INSERT … SELECT で入れる
// - SQLite と PostgreSQL の両方で同じ文が通る形（試験 test/library-demo.test.mjs が両方へ当てて、集計と番販作品一覧を確かめる）
// - 窓の種別の採用と売上集計シートの列の採用・保存した形は受け口で先に行う（--plan-api が呼ぶ受け口を出す）。SQL の先頭の止めが、採用済みかを確かめる
// - 2回当てても増えない: 先頭の止めが、DEMO-SALES に LW0001 があれば何も書かずに止める
//
// 使い方: node scripts/library-demo/library-staging-sql.mjs [--out data/library-staging/pg.sql] [--limit <売上の行数>]
import {mkdirSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {LocalDatabase} from '../../src/db.mjs';
import {sqlValue} from '../seed-record-to-sql.mjs';
import {loadFixture, settlementOf, reportKindOf, FIXTURE_DIR} from './seed-library-demo.mjs';
import {catalogPlan} from './seed-library-catalog.mjs';
import {normalizeWindowInput, INITIAL_WINDOW_TYPES} from '../../src/sales-ops/release-window-model.mjs';
import {normalizeProfileInput} from '../../src/sales-ops/release-proposal-routes.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const STAGING_TARGET = Object.freeze({orgCode: 'DEMO-SALES', adminEmail: 'demo-admin@openingnight.invalid', projectCode: 'DEMO-LIB', projectTitle: 'ライブラリ販売（架空）'});
const CHUNK = 400;
export const ROW_CHUNK = 2000;
const rowChunks = (rows) => { const nos = rows.map((r) => r.row_no).sort((a, b) => a - b), out = []; for (let i = 0; i < nos.length; i += ROW_CHUNK) out.push([nos[i], nos[Math.min(i + ROW_CHUNK, nos.length) - 1]]); return out; };
const v = sqlValue;
const lastDay = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};
const familyChannel = (code) => ({D: 'digital', V: 'digital', B: 'broadcast', R: 'package', S: 'package', H: 'theatrical'})[code[0]] || 'other';
export const guard = (bad) => `INSERT INTO transaction_guards(value) SELECT 0 WHERE ${bad};`;
const ORG = '(SELECT org_id FROM lib_ctx)', USER = '(SELECT user_id FROM lib_ctx)';

// 一時表へ値を積む文（CHUNK 行ずつ）。columns は [名前, 型]
export function load(table, columns, rows) {
  const out = [`CREATE TEMP TABLE ${table}(${columns.map(([name, type]) => `${name} ${type}`).join(',')});`];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const values = rows.slice(i, i + CHUNK).map((row) => `(${columns.map(([name]) => v(row[name] ?? null)).join(',')})`).join(',');
    out.push(`INSERT INTO ${table}(${columns.map(([name]) => name).join(',')}) VALUES${values};`);
  }
  return out;
}

export function librarySql(fixture, master) {
  const plan = catalogPlan(fixture);
  const types = new Map(INITIAL_WINDOW_TYPES.map((t) => [t.type_key, t]));
  const titleOf = new Map(fixture.works.map((w) => [w.key, w.title]));
  // 売上
  const sales = fixture.sales.map((s) => {
    const m = master.get(s.distribution_code);
    return {row_no: Number(s.row), raw_code: s.distribution_code, work: s.work, partner: s.partner, product: s.product || null, month: s.accounting_month, code: m ? s.distribution_code : null,
      description: m ? `${m.distribution_name} ${m.sales_type}` : `未分類（流通ID ${s.distribution_code}）`, quantity: s.sales_count !== '' && Number(s.sales_count) >= 0 ? Number(s.sales_count) : null,
      ex: Number(s.amount_ex_tax), tax: Number(s.tax_amount), inc: Number(s.amount_inc_tax), method: m ? settlementOf(m.transaction_method) : null};
  });
  const reports = new Map();
  for (const s of sales) {
    const key = `${s.work}|${s.partner}|${s.month}`;
    if (!reports.has(key)) reports.set(key, {work: s.work, partner: s.partner, month: s.month, kind: reportKindOf(familyChannel(s.raw_code)), rows: []});
    reports.get(key).rows.push(s.row_no);
  }
  const reportRows = [...reports.entries()].map(([key, r]) => {
    const raw = r.rows.join(',');
    return {work: r.work, partner: r.partner, month: r.month, kind: r.kind, report_key: `LIB-${r.partner}-${r.month}`, period_to: lastDay(r.month), raw, hash: createHash('sha256').update(`${key}|${raw}`).digest('hex')};
  });
  // 窓・作品情報・作品マスタ（受け口と同じ入力の検査を通す）
  const windows = [], fields = [], profiles = [], catalogs = [], credits = [];
  for (const item of plan) {
    for (const w of item.windows) {
      const normalized = normalizeWindowInput({start: w.start, end: w.end, announce: w.announce, status: 'confirmed', fields: w.fields || {}}, types.get(w.typeKey));
      if (normalized.errors.length) throw new Error(`${item.work} ${w.typeKey}: ${normalized.errors.join(' ／ ')}`);
      const x = normalized.value;
      windows.push({work: item.work, type_key: w.typeKey, territory: types.get(w.typeKey).default_territory, start_on: x.start_on, end_on: x.end_on, announce_on: x.announce_on, date_precision: x.date_precision, timing_raw: x.timing_raw, status: x.status});
      for (const [fieldKey, field] of Object.entries(x.fields)) fields.push({work: item.work, type_key: w.typeKey, field_key: fieldKey, value_text: field.t, value_number: field.n});
    }
    const p = normalizeProfileInput(item.profile);
    if (p.error) throw new Error(`${item.work}: ${p.error}`);
    profiles.push({work: item.work, ...p.value});
    catalogs.push({work: item.work, synopsis_long: item.catalog.synopsis_long, synopsis_short: item.catalog.synopsis_short, production_year: item.catalog.production_year,
      runtime_seconds: item.catalog.runtime_seconds, rating_code: item.catalog.rating_code});
    item.catalog.credits.forEach((c, position) => credits.push({work: item.work, position, role: c.role, name: c.name}));
  }
  const source = '架空データ（ライブラリ販売のデモ）';
  const out = [
    '-- ライブラリ販売のデモ（架空）。scripts/library-demo/library-staging-sql.mjs が固定データから生成。staging の DEMO-SALES へ追記する。',
    '-- psql -1 -v ON_ERROR_STOP=1 で全体を1つのトランザクションとして当てる（途中で止まれば全部戻る）。',
    `CREATE TEMP TABLE lib_ctx AS SELECT o.id AS org_id, (SELECT m.user_id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=o.id AND u.email=${v(STAGING_TARGET.adminEmail)}) AS user_id FROM organizations o WHERE o.code=${v(STAGING_TARGET.orgCode)} AND o.kind='demo';`,
    guard('(SELECT count(*) FROM lib_ctx)<>1'),
    guard(`${USER} IS NULL`),
    guard(`EXISTS(SELECT 1 FROM works WHERE org_id=${ORG} AND code='LW0001')`),
    guard(`EXISTS(SELECT 1 FROM projects WHERE org_id=${ORG} AND code=${v(STAGING_TARGET.projectCode)})`),
    guard(`(SELECT count(*) FROM release_window_types WHERE org_id=${ORG} AND type_key IN (${[...types.keys()].map(v).join(',')}))<>${types.size}`),
    guard(`NOT EXISTS(SELECT 1 FROM sales_sheet_column_versions WHERE org_id=${ORG})`),
    `INSERT INTO projects(org_id,code,title,status,budget_yen) SELECT org_id,${v(STAGING_TARGET.projectCode)},${v(STAGING_TARGET.projectTitle)},'active',0 FROM lib_ctx;`,
    ...load('lib_partners', [['code', 'TEXT'], ['name', 'TEXT'], ['kind', 'TEXT']], fixture.partners.map((p) => ({code: p.key, name: p.name, kind: p.kind}))),
    `INSERT INTO partners(org_id,code,name,kind,region) SELECT ${ORG},code,name,kind,'全国' FROM lib_partners;`,
    ...load('lib_works', [['code', 'TEXT'], ['title', 'TEXT']], fixture.works.map((w) => ({code: w.key, title: w.title}))),
    `INSERT INTO works(org_id,project_id,code,title,format,forecast_yen) SELECT ${ORG},(SELECT id FROM projects WHERE org_id=${ORG} AND code=${v(STAGING_TARGET.projectCode)}),code,title,'film',0 FROM lib_works;`,
    ...load('lib_products', [['code', 'TEXT'], ['work', 'TEXT'], ['name', 'TEXT'], ['channel', 'TEXT']],
      fixture.products.map((p) => ({code: p.key, work: p.work, name: `${(titleOf.get(p.work) || p.work).replace('（架空）', '')} ${p.distribution_code}（架空）`, channel: p.channel}))),
    `INSERT INTO products(org_id,sku,name,channel) SELECT ${ORG},code,name,channel FROM lib_products;`,
    `INSERT INTO product_works(org_id,product_id,work_id,allocation_bps) SELECT ${ORG},p.id,w.id,10000 FROM lib_products x JOIN products p ON p.org_id=${ORG} AND p.sku=x.code JOIN works w ON w.org_id=${ORG} AND w.code=x.work;`,
    ...load('lib_reports', [['work', 'TEXT'], ['partner', 'TEXT'], ['month', 'TEXT'], ['kind', 'TEXT'], ['report_key', 'TEXT'], ['period_to', 'TEXT'], ['raw', 'TEXT'], ['hash', 'TEXT']], reportRows),
    `INSERT INTO report_imports(org_id,work_id,partner_id,report_key,kind,period_from,period_to,accounting_month,raw_text,content_hash,created_by)
      SELECT ${ORG},w.id,p.id,x.report_key,x.kind,x.month || '-01',x.period_to,x.month,x.raw,x.hash,${USER} FROM lib_reports x JOIN works w ON w.org_id=${ORG} AND w.code=x.work JOIN partners p ON p.org_id=${ORG} AND p.code=x.partner;`,
    `INSERT INTO report_recognition(org_id,report_id,recognition_basis_id,sales_month,basis_reason,resolved_month)
      SELECT r.org_id,r.id,1,r.accounting_month,'売上台帳の計上月（架空の固定データ）',r.accounting_month FROM report_imports r JOIN lib_reports x ON x.report_key=r.report_key JOIN works w ON w.org_id=r.org_id AND w.id=r.work_id AND w.code=x.work WHERE r.org_id=${ORG};`,
    ...load('lib_sales', [['row_no', 'INTEGER'], ['work', 'TEXT'], ['partner', 'TEXT'], ['product', 'TEXT'], ['month', 'TEXT'], ['code', 'TEXT'], ['description', 'TEXT'], ['quantity', 'INTEGER'],
      ['ex', 'INTEGER'], ['tax', 'INTEGER'], ['inc', 'INTEGER'], ['method', 'TEXT']], sales),
    'CREATE INDEX lib_sales_key ON lib_sales(work,partner,month);', 'CREATE INDEX lib_sales_row ON lib_sales(row_no);', 'CREATE INDEX lib_reports_key ON lib_reports(report_key);', 'ANALYZE lib_sales;', 'ANALYZE lib_reports;',
    // 明細と流通の分類は、1つの文の行が多いほど重くなる（PGlite で2万行→5万行が5倍超）ので、行番号で ROW_CHUNK 行ずつに分ける
    ...rowChunks(sales).flatMap(([from, to]) => [
    `INSERT INTO sale_lines(org_id,project_id,work_id,report_id,product_id,partner_id,sales_period_from,sales_period_to,accounting_month,description,quantity,amount_ex_tax,tax_amount,amount_inc_tax,source_row)
      SELECT ${ORG},w.project_id,w.id,r.id,pr.id,p.id,r.period_from,r.period_to,x.month,x.description,x.quantity,x.ex,x.tax,x.inc,x.row_no FROM lib_sales x
      JOIN works w ON w.org_id=${ORG} AND w.code=x.work JOIN partners p ON p.org_id=${ORG} AND p.code=x.partner
      JOIN report_imports r ON r.org_id=${ORG} AND r.work_id=w.id AND r.report_key='LIB-' || x.partner || '-' || x.month AND r.status='active'
      LEFT JOIN products pr ON pr.org_id=${ORG} AND pr.sku=x.product WHERE x.row_no BETWEEN ${from} AND ${to};`,
    `INSERT INTO sale_distribution_versions(org_id,sale_id,version_no,distribution_code,territory,service_name,settlement_method,reason,created_by)
      SELECT s.org_id,s.id,1,x.code,'国内','',x.method,'流通マスタの流通ID（架空の固定データ）',${USER} FROM lib_sales x
      JOIN works w ON w.org_id=${ORG} AND w.code=x.work JOIN report_imports r ON r.org_id=${ORG} AND r.work_id=w.id AND r.report_key='LIB-' || x.partner || '-' || x.month AND r.status='active'
      JOIN sale_lines s ON s.org_id=r.org_id AND s.report_id=r.id AND s.source_row=x.row_no WHERE x.code IS NOT NULL AND x.row_no BETWEEN ${from} AND ${to};`
    ]),
    ...load('lib_windows', [['work', 'TEXT'], ['type_key', 'TEXT'], ['territory', 'TEXT'], ['start_on', 'TEXT'], ['end_on', 'TEXT'], ['announce_on', 'TEXT'], ['date_precision', 'TEXT'], ['timing_raw', 'TEXT'], ['status', 'TEXT']], windows),
    `INSERT INTO work_release_windows(org_id,work_id,type_id,territory,created_by) SELECT ${ORG},w.id,t.id,x.territory,${USER} FROM lib_windows x
      JOIN works w ON w.org_id=${ORG} AND w.code=x.work JOIN release_window_types t ON t.org_id=${ORG} AND t.type_key=x.type_key;`,
    `INSERT INTO work_release_window_versions(org_id,window_id,version_no,type_version_no,start_on,end_on,announce_on,date_precision,timing_raw,status,availability_version_id,source_kind,source_reference,reason,created_by)
      SELECT ${ORG},rw.id,1,(SELECT MAX(tv.version_no) FROM release_window_type_versions tv WHERE tv.org_id=t.org_id AND tv.type_id=t.id),x.start_on,x.end_on,x.announce_on,x.date_precision,x.timing_raw,x.status,NULL,'manual',${v(source)},'売上の最初の月から決めた架空の窓',${USER}
      FROM lib_windows x JOIN works w ON w.org_id=${ORG} AND w.code=x.work JOIN release_window_types t ON t.org_id=${ORG} AND t.type_key=x.type_key
      JOIN work_release_windows rw ON rw.org_id=${ORG} AND rw.work_id=w.id AND rw.type_id=t.id AND rw.territory=x.territory;`,
    ...load('lib_window_fields', [['work', 'TEXT'], ['type_key', 'TEXT'], ['field_key', 'TEXT'], ['value_text', 'TEXT'], ['value_number', 'INTEGER']], fields),
    `INSERT INTO work_release_window_field_values(org_id,window_id,version_no,field_key,value_text,value_number) SELECT ${ORG},rw.id,1,x.field_key,x.value_text,x.value_number FROM lib_window_fields x
      JOIN works w ON w.org_id=${ORG} AND w.code=x.work JOIN release_window_types t ON t.org_id=${ORG} AND t.type_key=x.type_key JOIN work_release_windows rw ON rw.org_id=${ORG} AND rw.work_id=w.id AND rw.type_id=t.id;`,
    ...load('lib_profiles', [['work', 'TEXT'], ['title_kana', 'TEXT'], ['title_en', 'TEXT'], ['genre', 'TEXT'], ['copyright_notice', 'TEXT'], ['intro_short', 'TEXT'], ['intro_long', 'TEXT'], ['source_reference', 'TEXT']], profiles),
    `INSERT INTO work_proposal_profiles(org_id,work_id,revision,title_kana,title_en,genre,copyright_notice,caution,intro_short,intro_long,info_url,image_url,image_key,image_file_name,source_reference,created_by)
      SELECT ${ORG},w.id,1,x.title_kana,x.title_en,x.genre,x.copyright_notice,NULL,x.intro_short,x.intro_long,NULL,NULL,NULL,NULL,x.source_reference,${USER} FROM lib_profiles x JOIN works w ON w.org_id=${ORG} AND w.code=x.work;`,
    ...load('lib_catalog', [['work', 'TEXT'], ['synopsis_long', 'TEXT'], ['synopsis_short', 'TEXT'], ['production_year', 'INTEGER'], ['runtime_seconds', 'INTEGER'], ['rating_code', 'TEXT']], catalogs),
    `INSERT INTO catalog_profiles(org_id,work_id,revision,synopsis_long,synopsis_short,catch_long,catch_short,production_year,creation_year,source_reference,created_by)
      SELECT ${ORG},w.id,1,x.synopsis_long,x.synopsis_short,NULL,NULL,x.production_year,NULL,${v(source)},${USER} FROM lib_catalog x JOIN works w ON w.org_id=${ORG} AND w.code=x.work;`,
    `INSERT INTO catalog_editions(org_id,work_id,revision,edition_key,name,runtime_seconds,aspect_ratio,rating_authority,rating_code)
      SELECT ${ORG},w.id,1,'main','本編',x.runtime_seconds,NULL,'映倫',x.rating_code FROM lib_catalog x JOIN works w ON w.org_id=${ORG} AND w.code=x.work;`,
    `INSERT INTO catalog_edition_tags(org_id,work_id,revision,edition_key,kind,value) SELECT ${ORG},w.id,1,'main','country','日本' FROM lib_catalog x JOIN works w ON w.org_id=${ORG} AND w.code=x.work;`,
    `INSERT INTO catalog_edition_tags(org_id,work_id,revision,edition_key,kind,value) SELECT ${ORG},w.id,1,'main','language','日本語' FROM lib_catalog x JOIN works w ON w.org_id=${ORG} AND w.code=x.work;`,
    ...load('lib_credits', [['work', 'TEXT'], ['position', 'INTEGER'], ['role', 'TEXT'], ['name', 'TEXT']], credits),
    `INSERT INTO catalog_credits(org_id,work_id,revision,position,role,name,detail) SELECT ${ORG},w.id,1,x.position,x.role,x.name,NULL FROM lib_credits x JOIN works w ON w.org_id=${ORG} AND w.code=x.work;`,
    // 当てた後の確かめ（件数が固定データと合わなければ全部戻す）
    guard(`(SELECT count(*) FROM works WHERE org_id=${ORG} AND code IN (SELECT code FROM lib_works))<>${fixture.works.length}`),
    guard(`(SELECT count(*) FROM sale_lines s JOIN report_imports r ON r.org_id=s.org_id AND r.id=s.report_id WHERE s.org_id=${ORG} AND r.report_key LIKE 'LIB-%')<>${sales.length}`),
    guard(`(SELECT COALESCE(SUM(s.amount_ex_tax),0) FROM sale_lines s JOIN report_imports r ON r.org_id=s.org_id AND r.id=s.report_id WHERE s.org_id=${ORG} AND r.report_key LIKE 'LIB-%')<>${sales.reduce((n, s) => n + s.ex, 0)}`),
    guard(`(SELECT count(*) FROM work_release_windows rw JOIN works w ON w.org_id=rw.org_id AND w.id=rw.work_id WHERE rw.org_id=${ORG} AND w.code IN (SELECT code FROM lib_works))<>${windows.length}`),
    ...['lib_credits', 'lib_catalog', 'lib_profiles', 'lib_window_fields', 'lib_windows', 'lib_sales', 'lib_reports', 'lib_products', 'lib_works', 'lib_partners', 'lib_ctx'].map((t) => `DROP TABLE ${t};`),
  ];
  const statements = out.filter((x) => !x.startsWith('--'));
  return {statements, sql: `${out.join('\n')}\n`, counts: {works: fixture.works.length, partners: fixture.partners.length, products: fixture.products.length, reports: reportRows.length, sales: sales.length,
    windows: windows.length, amountExTax: sales.reduce((n, s) => n + s.ex, 0)}};
}

// 流通マスタ（流通ID → 名前・取引の方式）。読み先の DB は呼び出し側が渡す
export async function readMaster(db) {
  return new Map((await db.all('SELECT code,distribution_name,transaction_method,sales_type FROM distribution_master')).map((r) => [r.code, r]));
}

async function main() {
  const args = process.argv.slice(2);
  const option = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const out = resolve(option('--out') || resolve(here, '../../data/library-staging/pg.sql'));
  const limit = option('--limit') ? Number(option('--limit')) : undefined;
  const db = new LocalDatabase(':memory:');
  let built;
  try { built = librarySql(loadFixture(FIXTURE_DIR, {limit}), await readMaster(db)); } finally { db.close?.(); }
  const {sql, counts} = built;
  mkdirSync(dirname(out), {recursive: true});
  writeFileSync(out, sql);
  console.log(JSON.stringify({out, bytes: Buffer.byteLength(sql), ...counts}));
}

// Windows のパス（C:\…）でも直接の実行を見分ける（seed-all-demo.mjs と同じ判定）
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
