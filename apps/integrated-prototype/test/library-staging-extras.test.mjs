// staging のデモの組織 DEMO-SALES へ、ライブラリ販売のデモの2段目（取引先のサービス C・放送の契約と枠 F・パッケージの商品の仕様 D）を
// 追記する SQL（scripts/library-demo/library-staging-extras-sql.mjs）の試験。
// staging と同じく、先に売上デモ（DEMO-SALES）と1段目（library-staging-sql.mjs）を当て、2段目の SQL を1文ずつ当てる。
// 期待値はこの試験の小さな架空の固定データから、3つの seed の冒頭の決まりを手で当てて書き下した（生成の実装は読まずに書いた）。
// ・数: 取引先の情報の版1・リスト4・商談1・販売契約2・条件2・明細2・許諾回数2・放送枠3（版15）・実放送1・紐付け3・商品の仕様2
// ・行: サービスの流通ID と並び順、代理店と放送局の区分、許諾回数、放送の売上とウィンドウの一覧の年度の合計（＝紐付けた売上＋枠なし）、品番・JAN・定価
// ・2回当てても増えない、DEMO-SALES が demo でなければ何も書かない、作り元の売上を放送だけに絞っても同じ SQL になる
import test, {before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {toCsv, SALES_COLUMNS} from '../scripts/library-demo/pseudonymize-ledger.mjs';
import {loadFixture} from '../scripts/library-demo/seed-library-demo.mjs';
import {librarySql, readMaster, STAGING_TARGET} from '../scripts/library-demo/library-staging-sql.mjs';
import {seedExtrasSource, readExtras, libraryExtrasSql} from '../scripts/library-demo/library-staging-extras-sql.mjs';

const PARTNERS = [{key: 'LP0001', name: 'あおば放送（架空）', kind: 'platform', family: 'broadcast'}, {key: 'LP0002', name: 'かもめ配信（架空）', kind: 'platform', family: 'digital'}];
const WORKS = [{key: 'LW0001', title: '試験の航路（架空）'}, {key: 'LW0002', title: '試験の灯台（架空）'}];
const PRODUCTS = [
  {key: 'LS00001', work: 'LW0001', distribution_code: 'B001', channel: 'broadcast'}, {key: 'LS00002', work: 'LW0001', distribution_code: 'B002', channel: 'broadcast'},
  {key: 'LS00003', work: 'LW0002', distribution_code: 'S001', channel: 'package'}, {key: 'LS00004', work: 'LW0002', distribution_code: 'R003', channel: 'package'},
];
// 並び順は行の順と違う
const SERVICES = [
  {partner: 'LP0001', distribution_code: 'B001', service: 'あおばチャンネル（架空）', sales_method: '放送_FLAT', sort_order: 2},
  {partner: 'LP0001', distribution_code: 'B002', service: 'あおば衛星（架空）', sales_method: '放送_RS', sort_order: 3},
  {partner: 'LP0002', distribution_code: 'D004', service: 'かもめシネマ（架空）', sales_method: 'TVOD', sort_order: 1},
];
const sale = (row, month, work, product, partner, code, amount, flat = {}) => ({
  row, accounting_month: month, sales_on: `${month}-28`, royalty_month: month, work, product, partner, distribution_code: code, mg_group: '',
  amount_ex_tax: amount, tax_bps: 1000, tax_amount: amount / 10, amount_inc_tax: amount + amount / 10, royalty_amount_ex_tax: amount, sales_count: '', view_count: '', admissions: '',
  flat_amount_ex_tax: flat.amount ?? '', flat_start_on: flat.start ?? '', flat_end_on: flat.end ?? '', mg_amount_ex_tax: '', mg_start_on: '', mg_end_on: '', rate_bps: '',
});
const SALES = [
  sale(1, '2025-05', 'LW0001', 'LS00001', 'LP0001', 'B001', 300000, {amount: 300000, start: '2025-05-01', end: '2025-07-31'}),
  sale(2, '2025-06', 'LW0001', 'LS00002', 'LP0001', 'B002', 1000),
  sale(3, '2025-07', 'LW0001', 'LS00002', 'LP0001', 'B002', 2000),
  sale(4, '2025-08', 'LW0002', 'LS00003', 'LP0002', 'S001', 500),
  sale(5, '2025-09', 'LW0002', 'LS00004', 'LP0002', 'R003', 700),
];

let dir, fixture, built;
before(async (t) => {
  dir = mkdtempSync(join(tmpdir(), 'library-extras-'));
  writeFileSync(join(dir, 'library-demo-partners.csv'), toCsv(['key', 'name', 'kind', 'family'], PARTNERS));
  writeFileSync(join(dir, 'library-demo-works.csv'), toCsv(['key', 'title'], WORKS));
  writeFileSync(join(dir, 'library-demo-products.csv'), toCsv(['key', 'work', 'distribution_code', 'channel'], PRODUCTS));
  writeFileSync(join(dir, 'library-demo-services.csv'), toCsv(['partner', 'distribution_code', 'service', 'sales_method', 'sort_order'], SERVICES));
  writeFileSync(join(dir, 'library-demo-sales.csv.gz'), gzipSync(toCsv(SALES_COLUMNS, SALES)));
  fixture = loadFixture(dir);
  const source = await openTestDb({t});
  await seedExtrasSource(source, fixture);
  built = libraryExtrasSql(await readExtras(source));
});
after(() => rmSync(dir, {recursive: true, force: true}));

// 文を順に当て、止めに当たった文の番号を返す（止めは transaction_guards の CHECK で断る）。最後まで通れば -1
async function stoppedAt(db, statements) {
  for (const [index, sql] of statements.entries()) {
    try { await db.run(sql); } catch (e) { assert.equal(e.dbError?.kind, 'check', `${index}: ${e.message}`); assert.match(sql, /^INSERT INTO transaction_guards/); return index; }
  }
  return -1;
}
const guardAt = (text) => { const i = built.statements.findIndex((s) => s.startsWith('INSERT INTO transaction_guards') && s.includes(text)); assert.ok(i >= 0, text); return i; };

// staging と同じ形の DEMO-SALES（売上デモ・窓の種別とシートの列の採用・1段目）を作る
async function stagingLike(t) {
  const {seedSalesDemo, SALES_DEMO} = await import('../scripts/seed-sales-demo.mjs');
  const db = await openTestDb({t});
  await seedSalesDemo(db);
  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, payload) => {
    const r = await app.request(`/api${path}`, {method, headers: {cookie, 'content-type': 'application/json'}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    return {status: r.status, ...(await r.json())};
  };
  assert.equal((await call('POST', '/release-window-types/adopt', {reason: '試験'})).status, 201);
  assert.ok((await call('POST', '/sales-sheet/columns/adopt', {reason: '試験'})).status < 300);
  for (const sql of librarySql(fixture, await readMaster(db)).statements) await db.run(sql);
  const org = Number((await db.get('SELECT id FROM organizations WHERE code=?', [STAGING_TARGET.orgCode])).id);
  return {db, call, org};
}
const COUNTED = {
  partner_profile_versions: 'SELECT COUNT(*) AS n FROM partner_profile_versions x JOIN partners p ON p.org_id=x.org_id AND p.id=x.partner_id WHERE x.org_id=? AND p.code LIKE \'LP%\'',
  partner_lists: 'SELECT COUNT(*) AS n FROM partner_lists x JOIN partners p ON p.org_id=x.org_id AND p.id=x.partner_id WHERE x.org_id=? AND p.code LIKE \'LP%\'',
  sales_opportunities: 'SELECT COUNT(*) AS n FROM sales_opportunities x JOIN works w ON w.org_id=x.org_id AND w.id=x.work_id WHERE x.org_id=? AND w.code LIKE \'LW%\'',
  sales_agreements: 'SELECT COUNT(*) AS n FROM sales_agreements WHERE org_id=? AND contract_code LIKE \'LBC-%\'',
  sales_agreement_term_versions: 'SELECT COUNT(*) AS n FROM sales_agreement_term_versions x JOIN sales_agreements a ON a.org_id=x.org_id AND a.id=x.agreement_id WHERE x.org_id=? AND a.contract_code LIKE \'LBC-%\'',
  partner_list_entries: 'SELECT COUNT(*) AS n FROM partner_list_entries x JOIN works w ON w.org_id=x.org_id AND w.id=x.work_id WHERE x.org_id=? AND w.code LIKE \'LW%\'',
  partner_list_entry_versions: 'SELECT COUNT(*) AS n FROM partner_list_entry_versions x JOIN works w ON w.org_id=x.org_id AND w.id=x.work_id WHERE x.org_id=? AND w.code LIKE \'LW%\'',
  broadcast_entry_term_versions: 'SELECT COUNT(*) AS n FROM broadcast_entry_term_versions x JOIN partner_list_entries e ON e.org_id=x.org_id AND e.id=x.entry_id JOIN works w ON w.org_id=e.org_id AND w.id=e.work_id WHERE x.org_id=? AND w.code LIKE \'LW%\'',
  broadcast_slots: 'SELECT COUNT(*) AS n FROM broadcast_slots x JOIN works w ON w.org_id=x.org_id AND w.id=x.work_id WHERE x.org_id=? AND w.code LIKE \'LW%\'',
  broadcast_slot_versions: 'SELECT COUNT(*) AS n FROM broadcast_slot_versions x JOIN works w ON w.org_id=x.org_id AND w.id=x.work_id WHERE x.org_id=? AND w.code LIKE \'LW%\'',
  broadcast_airings: 'SELECT COUNT(*) AS n FROM broadcast_airings x JOIN works w ON w.org_id=x.org_id AND w.id=x.work_id WHERE x.org_id=? AND w.code LIKE \'LW%\'',
  broadcast_sale_links: 'SELECT COUNT(*) AS n FROM broadcast_sale_links x JOIN works w ON w.org_id=x.org_id AND w.id=x.work_id WHERE x.org_id=? AND w.code LIKE \'LW%\'',
  product_master_profile_versions: 'SELECT COUNT(*) AS n FROM product_master_profile_versions x JOIN products p ON p.org_id=x.org_id AND p.id=x.product_id WHERE x.org_id=? AND p.sku LIKE \'LS%\'',
};
const countAll = async (db, org) => Object.fromEntries(await Promise.all(Object.entries(COUNTED).map(async ([k, sql]) => [k, Number((await db.get(sql, [org])).n)])));
// 固定データから手で数えた数: サービス3つと LP0001 の「放送の許諾」のリストで4。契約は FLAT（5月）と RS（6〜7月）の2つで、明細と許諾回数も2。
// 放送枠は 5月・6月・7月の3つで、版は 作成＋4つの状態（一次申請→仮押さえ→最終申請→確定）の5ずつ。実放送は n mod 5=1 の契約1だけ。パッケージの商品は2つ
const WANT = {partner_profile_versions: 1, partner_lists: 4, sales_opportunities: 1, sales_agreements: 2, sales_agreement_term_versions: 2, partner_list_entries: 2,
  partner_list_entry_versions: 2, broadcast_entry_term_versions: 2, broadcast_slots: 3, broadcast_slot_versions: 15, broadcast_airings: 1, broadcast_sale_links: 3,
  product_master_profile_versions: 2};

test('2段目の SQL の数は固定データから手で数えた数と同じで、契約額の合計は FLAT の 300000（RS は未確認）', () => {
  assert.deepEqual(built.counts, {...WANT, expectedAmountYen: 300000});
});

test('作り元の売上を放送だけに絞っても、全部の売上で作っても、同じ SQL になる', async (t) => {
  const full = await openTestDb({t});
  await seedExtrasSource(full, fixture, {allSales: true});
  assert.equal(libraryExtrasSql(await readExtras(full)).sql, built.sql);
});

test('DEMO-SALES に当てると表ごとの数・サービス・区分・許諾回数・放送の一覧・商品の仕様が決まりどおりになり、2回目は止めで何も足さない', async (t) => {
  const {db, call, org} = await stagingLike(t);
  assert.deepEqual(await countAll(db, org), Object.fromEntries(Object.keys(WANT).map((k) => [k, 0])));
  assert.equal(await stoppedAt(db, built.statements), -1);
  assert.deepEqual(await countAll(db, org), WANT);

  // C: サービスは並び順で、流通ID・並び順は列に入る。LP0001 はサービス2つ（代理店）で流通ID の頭が B（放送局）。LP0002 は1つで D なので区分なし
  const services = (await call('GET', '/partner-services')).rows.filter((r) => String(r.partner_code).startsWith('LP') && r.distribution_code);
  assert.deepEqual(services.map((r) => [r.sort_order, r.partner_code, r.service, r.distribution_code, r.sales_method]), [
    [1, 'LP0002', 'かもめシネマ（架空）', 'D004', 'TVOD'], [2, 'LP0001', 'あおばチャンネル（架空）', 'B001', '放送_FLAT'], [3, 'LP0001', 'あおば衛星（架空）', 'B002', '放送_RS']]);
  const lists = await db.all(`SELECT p.code, l.list_kind, l.name, l.distribution_code, l.sort_order FROM partner_lists l JOIN partners p ON p.org_id=l.org_id AND p.id=l.partner_id
    WHERE l.org_id=? AND p.code LIKE 'LP%' ORDER BY p.code, l.name`, [org]);
  assert.deepEqual(lists.map((r) => [r.code, r.list_kind, r.name, r.distribution_code, r.sort_order === null ? null : Number(r.sort_order)]), [
    ['LP0001', 'sales', 'あおばチャンネル（架空）', 'B001', 2], ['LP0001', 'sales', 'あおば衛星（架空）', 'B002', 3], ['LP0001', 'sales', '放送の許諾（架空）', null, null],
    ['LP0002', 'distribution', 'かもめシネマ（架空）', 'D004', 1]]);
  const roles = await db.all(`SELECT p.code, v.version_no, v.roles_json FROM partner_profile_versions v JOIN partners p ON p.org_id=v.org_id AND p.id=v.partner_id WHERE v.org_id=? AND p.code LIKE 'LP%'`, [org]);
  assert.deepEqual(roles.map((r) => [r.code, Number(r.version_no), JSON.parse(r.roles_json)]), [['LP0001', 1, ['agency', 'broadcaster']]]);

  // F: 契約1（FLAT）は許諾 2+(1 mod 3)=3、契約2（RS・2か月）は 2×2=4。同じリスト×作品の明細2つが、それぞれの契約を指す
  const terms = await db.all(`SELECT a.contract_code, v.settlement_method, v.amount_ex_tax, v.contract_start, v.contract_end, b.licensed_runs FROM partner_list_entry_versions v
    JOIN sales_agreements a ON a.org_id=v.org_id AND a.id=v.agreement_id JOIN broadcast_entry_term_versions b ON b.org_id=v.org_id AND b.entry_id=v.entry_id
    WHERE v.org_id=? AND a.contract_code LIKE 'LBC-%' ORDER BY a.contract_code`, [org]);
  assert.deepEqual(terms.map((r) => [r.contract_code, r.settlement_method, r.amount_ex_tax === null ? null : Number(r.amount_ex_tax), r.contract_start, r.contract_end, Number(r.licensed_runs)]), [
    ['LBC-0001', 'FLAT', 300000, '2025-05-01', '2025-07-31', 3], ['LBC-0002', 'RS', null, '2025-06-01', '2025-07-31', 4]]);
  // 放送の売上とウィンドウの一覧（2025年度）: 予定は 契約1 が枠1つで許諾と同じ3、契約2 が 1+(2 mod 2)=1 の2枠。実放送は 5/1 に min(3, 1+1)=2回
  const ledger = await call('GET', '/broadcast/ledger?from=2025-05&to=2026-04&asOf=2025-08-15');
  assert.equal(ledger.status, 200, ledger.error);
  const mine = ledger.rows.filter((r) => String(r.work_code).startsWith('LW'));
  assert.deepEqual(mine.map((r) => [r.work_code, r.partner_name, r.contract_code, r.licensed_runs, r.planned_runs, r.aired_runs, r.last_aired_on, r.contract_amount, r.sales_total, r.no_slot ?? false]), [
    ['LW0001', 'あおば放送（架空）', 'LBC-0001', 3, 3, 2, '2025-05-01', 300000, 300000, false],
    ['LW0001', 'あおば放送（架空）', 'LBC-0002', 4, 2, 0, null, null, 3000, false]]);
  // 年度の合計は 紐付けた売上＋枠なし。放送の売上 300000+1000+2000 は全部紐付き、枠なしは0
  const linked = mine.filter((r) => !r.no_slot).reduce((n, r) => n + r.year_total, 0), unlinked = mine.filter((r) => r.no_slot).reduce((n, r) => n + r.year_total, 0);
  assert.deepEqual([linked, unlinked, linked + unlinked], [303000, 0, 303000]);

  // D: 商品の番号が4の倍数は BD。品番・JAN（20＋番号10桁＋検査数字）・発売日（最初の売上の月の1日）・定価（セル DVD 3800、レンタル BD 12800。税込は＋10%）
  const moji = await db.all(`SELECT p.sku, v.product_number, v.jan_code, v.media, v.release_on, v.sales_class, v.price_ex_tax_yen, v.price_inc_tax_yen FROM product_master_profile_versions v
    JOIN products p ON p.org_id=v.org_id AND p.id=v.product_id WHERE v.org_id=? AND p.sku LIKE 'LS%' ORDER BY p.sku`, [org]);
  assert.deepEqual(moji.map((r) => [r.sku, r.product_number, r.jan_code, r.media, r.release_on, r.sales_class, Number(r.price_ex_tax_yen), Number(r.price_inc_tax_yen)]), [
    ['LS00003', 'DEMO-D00003', '2000000000039', 'DVD', '2025-08-01', 'セル', 3800, 4180],
    ['LS00004', 'DEMO-B00004', '2000000000046', 'BD', '2025-09-01', 'レンタル', 12800, 14080]]);

  // 2回目は「もう当ててある」（LBC- の販売契約）の止めで断り、どの表も増えない
  assert.equal(await stoppedAt(db, built.statements), guardAt("contract_code LIKE 'LBC-%')"));
  assert.deepEqual(await countAll(db, org), WANT);
});

test('DEMO-SALES が demo でなければ、先頭の止めで何も書かない', async (t) => {
  const db = await openTestDb({t});
  await db.run("INSERT INTO organizations(id,code,name,kind) VALUES(90,?,'本番の組織','real')", [STAGING_TARGET.orgCode]);
  assert.equal(await stoppedAt(db, built.statements), guardAt('(SELECT count(*) FROM lib_ctx)<>1'));
  assert.deepEqual(await countAll(db, 90), Object.fromEntries(Object.keys(WANT).map((k) => [k, 0])));
});

test('1段目を当てていない DEMO-SALES には、先頭の止めで何も書かない', async (t) => {
  const {seedSalesDemo} = await import('../scripts/seed-sales-demo.mjs');
  const db = await openTestDb({t});
  await seedSalesDemo(db);
  const org = Number((await db.get('SELECT id FROM organizations WHERE code=?', [STAGING_TARGET.orgCode])).id);
  assert.equal(await stoppedAt(db, built.statements), guardAt("code='LW0001'"));
  assert.deepEqual(await countAll(db, org), Object.fromEntries(Object.keys(WANT).map((k) => [k, 0])));
});
