#!/usr/bin/env node
// 架空データの組織 DEMO-LIBRARY（ライブラリ販売のデモ）を作り、fixtures/library-demo-*.csv・library-demo-sales.csv.gz の固定データを入れる。
// 固定データは pseudonymize-ledger.mjs が売上台帳の様式から置き換えて作ったもの（brain D-016「2026-11-23 変更」）。
//
// - 組織は kind='demo'。同じコードの組織が demo 以外なら何も書かずに止まる（本番の組織には入れない）
// - 案件・作品・取引先・商品・商品の配賦は、ほかの seed と同じく実際の API で作る
// - 売上の明細（約20万行）は件数が多いので、報告・計上の根拠・明細・流通の分類を、DB の制約とトリガーを通す一括の INSERT で入れる。
//   報告は「作品×取引先×計上月」で1件にまとめる（取込の受け口が作品ごとに1報告を受けるのと同じ単位）
// - 2回流しても増えない（作品 LW0001 があれば止まる）
//
// 使い方: node scripts/library-demo/seed-library-demo.mjs --db data/library-demo.sqlite [--limit <売上の行数>]
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve, dirname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {LocalDatabase} from '../../src/db.mjs';
import {createApp} from '../../src/app.mjs';
import {csvRecords, readSalesFixture} from './pseudonymize-ledger.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const FIXTURE_DIR = resolve(here, '../../fixtures');
export const LIBRARY_DEMO = Object.freeze({
  orgCode: 'DEMO-LIBRARY', orgName: '架空データ（ライブラリ販売）',
  adminEmail: 'demo-library-admin@openingnight.invalid', adminName: '架空ライブラリ管理者', fixtureAdminEmail: 'admin@openingnight.invalid',
  projectCode: 'DEMO-LIB', projectTitle: 'ライブラリ販売（架空）', fiscalStartMonth: 7,
});

// 売上集計シートの保存した形。月別の集計・取引先別の集計・取引先×流通の月別（月を横に並べる。計上月・税抜）
export const LIBRARY_SHEET_VIEWS = Object.freeze([
  {name: '月別の売上集計（流通別）', definition: {columns: ['amount_ex_tax', 'tax_amount', 'amount_inc_tax'], grain: 'aggregate', dimensions: ['distribution'],
    monthBasis: 'accounting', taxBasis: 'ex', pivot: true, hideEmpty: true, filters: {}}},
  {name: '取引先別の売上集計（月別）', definition: {columns: ['amount_ex_tax', 'tax_amount', 'amount_inc_tax'], grain: 'aggregate', dimensions: ['partner'],
    monthBasis: 'accounting', taxBasis: 'ex', pivot: true, hideEmpty: true, filters: {}}},
  {name: '取引先×流通の月別', definition: {columns: ['amount_ex_tax', 'tax_amount', 'amount_inc_tax'], grain: 'aggregate', dimensions: ['partner', 'distribution'],
    monthBasis: 'accounting', taxBasis: 'ex', pivot: true, hideEmpty: true, filters: {}}},
]);

// 1回の batch の文の数（D1 の上限 500 より小さく）
export const BATCH_STATEMENTS = 480;

// 流通マスタの取引の方式 → 売上の流通の分類の精算方式
export function settlementOf(transactionMethod) {
  if (transactionMethod === 'MG') return 'MG';
  if (transactionMethod === 'FLAT') return 'FLAT';
  if (transactionMethod === 'RS') return 'royalty';
  return 'other';
}
export const reportKindOf = (channel) => (['theatrical', 'digital', 'package', 'broadcast'].includes(channel) ? channel : 'other');
const lastDay = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

export function loadFixture(dir = FIXTURE_DIR, {limit} = {}) {
  const read = (name) => csvRecords(readFileSync(join(dir, name), 'utf8'));
  const sales = readSalesFixture(join(dir, 'library-demo-sales.csv.gz'));
  return {partners: read('library-demo-partners.csv'), works: read('library-demo-works.csv'), products: read('library-demo-products.csv'), services: read('library-demo-services.csv'),
    sales: limit ? sales.slice(0, limit) : sales};
}

export async function assertLibraryOrgTarget(db) {
  const row = await db.get('SELECT kind FROM organizations WHERE code=?', [LIBRARY_DEMO.orgCode]);
  if (row && row.kind !== 'demo') throw Object.assign(new Error(`組織 ${LIBRARY_DEMO.orgCode} は本番（kind=${row.kind}）です。何も書いていません`), {code: 'real_org_refused'});
}

async function createOrganization(db) {
  const orgId = Number((await db.get('SELECT COALESCE(MAX(id),0)+1 AS id FROM organizations')).id);
  await db.batch([
    {sql: "INSERT INTO organizations(id,code,name,kind) VALUES(?,?,?,'demo')", params: [orgId, LIBRARY_DEMO.orgCode, LIBRARY_DEMO.orgName]},
    {sql: 'INSERT INTO schema_meta(org_id,version) VALUES(?,1) ON CONFLICT(org_id) DO NOTHING', params: [orgId]},
    {sql: 'INSERT INTO users(email,display_name) VALUES(?,?) ON CONFLICT(email) DO NOTHING', params: [LIBRARY_DEMO.adminEmail, LIBRARY_DEMO.adminName]},
    {sql: "INSERT INTO memberships(org_id,user_id,role) SELECT ?,id,'admin' FROM users WHERE email=? ON CONFLICT(org_id,user_id) DO NOTHING", params: [orgId, LIBRARY_DEMO.adminEmail]},
    {sql: "INSERT INTO memberships(org_id,user_id,role) SELECT ?,id,'admin' FROM users WHERE email=? ON CONFLICT(org_id,user_id) DO NOTHING", params: [orgId, LIBRARY_DEMO.fixtureAdminEmail]},
  ]);
  return orgId;
}

export async function seedLibraryDemo(db, {fixture = loadFixture(), log = () => {}} = {}) {
  await assertLibraryOrgTarget(db);
  const found = await db.get('SELECT id FROM organizations WHERE code=?', [LIBRARY_DEMO.orgCode]);
  if (found && await db.get("SELECT 1 FROM works WHERE org_id=? AND code='LW0001'", [found.id])) return {skipped: true, orgId: found.id};
  const orgId = found ? found.id : await createOrganization(db);

  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: LIBRARY_DEMO.adminEmail})});
  if (login.status !== 200) throw new Error(`架空の管理者でログインできません（${login.status}）`);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const post = async (path, payload) => {
    const response = await app.request(`/api${path}`, {method: 'POST', headers: {cookie, 'content-type': 'application/json'}, body: JSON.stringify(payload)});
    const data = await response.json();
    if (response.status >= 300 || data.ok === false) throw new Error(`POST ${path}: ${response.status} ${data.error || JSON.stringify(data).slice(0, 400)}`);
    return data;
  };
  const session = await (await app.request('/api/session', {headers: {cookie}})).json();
  if (session.user?.orgId !== orgId) throw new Error(`架空の管理者が ${LIBRARY_DEMO.orgCode} で入れていません`);
  const userId = session.user.id;

  const projectId = (await post('/projects', {code: LIBRARY_DEMO.projectCode, title: LIBRARY_DEMO.projectTitle, status: 'active', budget_yen: 0})).id;
  const partnerId = new Map();
  for (const p of fixture.partners) partnerId.set(p.key, (await post('/partners', {code: p.key, name: p.name, kind: p.kind, region: '全国'})).id);
  const workId = new Map();
  for (const w of fixture.works) workId.set(w.key, (await post('/works', {project_id: projectId, code: w.key, title: w.title, format: 'film', forecast_yen: 0})).id);
  const productId = new Map();
  for (const p of fixture.products) {
    const title = fixture.works.find((w) => w.key === p.work)?.title.replace('（架空）', '') ?? p.work;
    const id = (await post('/products', {sku: p.key, name: `${title} ${p.distribution_code}（架空）`, channel: p.channel})).id;
    await post('/product-works', {productId: id, allocations: [{workId: workId.get(p.work), allocationBps: 10000}]});
    productId.set(p.key, id);
  }
  log(`取引先 ${partnerId.size}・作品 ${workId.size}・商品 ${productId.size}`);

  const master = new Map((await db.all('SELECT code,distribution_name,transaction_method,sales_type FROM distribution_master')).map((r) => [r.code, r]));
  const familyChannel = (code) => ({D: 'digital', V: 'digital', B: 'broadcast', R: 'package', S: 'package', H: 'theatrical'})[code[0]] || 'other';

  // 作品×取引先×計上月 で報告にまとめる
  const reports = new Map();
  for (const s of fixture.sales) {
    const key = `${s.work}|${s.partner}|${s.accounting_month}`;
    if (!reports.has(key)) reports.set(key, []);
    reports.get(key).push(s);
  }
  // ID は先に割り当てて、報告・計上の根拠・明細・流通の分類を1つの batch に入れる（D1・PostgreSQL の入口でも同じ文で通る）
  const nextId = async (table) => Number((await db.get(`SELECT COALESCE(MAX(id),0)+1 AS id FROM ${table}`)).id);
  let reportId = await nextId('report_imports'), saleId = await nextId('sale_lines');
  let reportCount = 0, lineCount = 0, unclassified = 0;
  const entries = [...reports.entries()];
  let statements = [];
  const flush = async () => { if (statements.length) await db.batch(statements); statements = []; };
  for (const [key, lines] of entries) {
    const [work, partner, month] = key.split('|');
    const from = `${month}-01`, to = lastDay(month);
    const kind = reportKindOf(familyChannel(lines[0].distribution_code));
    const text = lines.map((l) => l.row).join(',');
    const hash = createHash('sha256').update(`${key}|${text}`).digest('hex');
    const rid = reportId++;
    statements.push(
      {sql: `INSERT INTO report_imports(id,org_id,work_id,partner_id,report_key,kind,period_from,period_to,accounting_month,raw_text,content_hash,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
        params: [rid, orgId, workId.get(work), partnerId.get(partner), `LIB-${partner}-${month}`, kind, from, to, month, text, hash, userId]},
      {sql: 'INSERT INTO report_recognition(org_id,report_id,recognition_basis_id,sales_month,basis_reason,resolved_month) VALUES(?,?,1,?,?,?)',
        params: [orgId, rid, month, '売上台帳の計上月（架空の固定データ）', month]});
    for (const l of lines) {
      const m = master.get(l.distribution_code);
      const description = m ? `${m.distribution_name} ${m.sales_type}` : `未分類（流通ID ${l.distribution_code}）`;
      const quantity = l.sales_count !== '' && Number(l.sales_count) >= 0 ? Number(l.sales_count) : null;
      const sid = saleId++;
      statements.push({sql: `INSERT INTO sale_lines(id,org_id,project_id,work_id,report_id,product_id,partner_id,sales_period_from,sales_period_to,accounting_month,description,quantity,amount_ex_tax,tax_amount,amount_inc_tax,source_row)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, params: [sid, orgId, projectId, workId.get(work), rid, l.product ? productId.get(l.product) : null, partnerId.get(partner), from, to, month,
        description, quantity, Number(l.amount_ex_tax), Number(l.tax_amount), Number(l.amount_inc_tax), Number(l.row)]});
      // 流通マスタに無い流通ID（定義の分からない元の行）は、流通の分類を付けない（未分類のまま残し、推測で当てない）
      if (m) statements.push({sql: 'INSERT INTO sale_distribution_versions(org_id,sale_id,version_no,distribution_code,territory,service_name,settlement_method,reason,created_by) VALUES(?,?,1,?,?,?,?,?,?)',
        params: [orgId, sid, l.distribution_code, '国内', '', settlementOf(m.transaction_method), '流通マスタの流通ID（架空の固定データ）', userId]});
      else unclassified += 1;
      lineCount += 1;
    }
    reportCount += 1;
    if (statements.length >= BATCH_STATEMENTS) await flush();
    if (reportCount % 20000 === 0) log(`報告 ${reportCount}/${entries.length}`);
  }
  await flush();
  // 年度は7月始まり（売上台帳の様式の年度。年度の売上推移の帳票が 7月〜翌6月 で並ぶ）
  const fiscal = await app.request('/api/settings/fiscal', {method: 'PUT', headers: {cookie, 'content-type': 'application/json'}, body: JSON.stringify({fiscalStartMonth: LIBRARY_DEMO.fiscalStartMonth, confirmed: true})});
  if (fiscal.status !== 200) throw new Error(`PUT /settings/fiscal: ${fiscal.status}`);
  await post('/sales-sheet/columns/adopt', {reason: '架空データ（ライブラリ販売）の組織で売上集計シートの列（辞書）を採用（seed-library-demo）'});
  for (const view of LIBRARY_SHEET_VIEWS) await post('/sales-sheet/views', {name: view.name, definition: view.definition, reason: '月別・取引先別の集計の形（seed-library-demo）'});
  log(`売上集計シート: 保存した形 ${LIBRARY_SHEET_VIEWS.length}件`);
  return {orgId, partners: partnerId.size, works: workId.size, products: productId.size, reports: reportCount, lines: lineCount, unclassified};
}

async function main() {
  const args = process.argv.slice(2);
  const option = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const path = option('--db');
  if (!path) throw new Error('--db <SQLite> が必要です（data/integrated.sqlite へは書きません）');
  if (resolve(path) === resolve(here, '../../data/integrated.sqlite')) throw new Error('data/integrated.sqlite へは書きません。別のファイルを指定してください');
  const limit = option('--limit') ? Number(option('--limit')) : undefined;
  const db = new LocalDatabase(resolve(path));
  const started = Date.now();
  const result = await seedLibraryDemo(db, {fixture: loadFixture(FIXTURE_DIR, {limit}), log: (m) => console.log(`  ${m}`)});
  console.log(JSON.stringify({...result, seconds: Math.round((Date.now() - started) / 1000)}));
}

// Windows のパス（C:\…）でも直接の実行を見分ける（seed-all-demo.mjs と同じ判定）
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
