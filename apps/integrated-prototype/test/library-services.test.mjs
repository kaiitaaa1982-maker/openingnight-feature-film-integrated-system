// 取引先→サービス（代理店→配信先→放送局）と、解禁月・取引先ごとの営業資料の試験（scripts/library-demo/seed-library-services.mjs・
// src/sales-ops/partner-service-*.mjs・提案資料の取引先の絞り込み）。
// 固定データはこの試験で書いた架空の小さなもの。期待値は固定データの行から手で書き下した（実装の関数で作らない）。
// ・サービスの投入: 取引先×サービスで1つのリストができ、並び順・流通ID・販売方式（流通マスタ）が一覧に出る。2回目は何も足さない。本番の組織には書かない
// ・区分: サービスが2つ以上の取引先は代理店、サービスの流通ID の最も多い頭の文字が B の取引先は放送局
// ・提案資料: 取引先（とサービス1つ）を選ぶと、そのサービスの流通ID の種別だけが基準になり、ファイル名と見出しに提案先が入る。選ばなければ元のまま
// ・提案資料の列（H-7）: 取引先で絞ると、売らない種別のウィンドウの列を隠す（作品・権利・作品詳細の列は残す）。画面・Excel・CSV・_条件 が同じ
import test, {before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {toCsv, SALES_COLUMNS} from '../scripts/library-demo/pseudonymize-ledger.mjs';
import {seedLibraryDemo, loadFixture, LIBRARY_DEMO} from '../scripts/library-demo/seed-library-demo.mjs';
import {seedLibraryCatalog} from '../scripts/library-demo/seed-library-catalog.mjs';
import {seedLibraryServices} from '../scripts/library-demo/seed-library-services.mjs';
import {decodeXlsx} from '../src/xlsx.mjs';
import {serviceRoles, narrowColumns} from '../src/sales-ops/partner-service-model.mjs';

// ---------- 架空の固定データ ----------
const PARTNERS = [
  {key: 'LP0001', name: 'テスト放送（架空）', kind: 'platform', family: 'broadcast'},
  {key: 'LP0002', name: 'テスト代理店（架空）', kind: 'platform', family: 'digital'},
  {key: 'LP0003', name: 'テスト配信（架空）', kind: 'platform', family: 'digital'},
  {key: 'LP0004', name: 'テスト放送代理店（架空）', kind: 'platform', family: 'broadcast'},
  {key: 'LP0005', name: 'テスト二枠（架空）', kind: 'platform', family: 'digital'},
];
const WORKS = [{key: 'LW0001', title: '試験の作品一（架空）'}, {key: 'LW0002', title: '試験の作品二（架空）'}, {key: 'LW0003', title: '試験の作品三（架空）'}];
// 並び順は fixture の行の順と違う（並び順で並ぶことを確かめる）
const SERVICES = [
  {partner: 'LP0001', distribution_code: 'B001', service: 'テスト放送チャンネル（架空）', sales_method: '放送_FLAT', sort_order: 2},
  {partner: 'LP0002', distribution_code: 'D004', service: 'テストシネマ（架空）', sales_method: 'TVOD', sort_order: 1},
  {partner: 'LP0002', distribution_code: 'D003', service: 'テストストア（架空）', sales_method: 'EST', sort_order: 3},
  {partner: 'LP0002', distribution_code: 'D005', service: 'テスト見放題（架空）', sales_method: 'SVOD', sort_order: 4},
  {partner: 'LP0003', distribution_code: 'D005', service: 'テスト定額（架空）', sales_method: 'SVOD', sort_order: 5},
  {partner: 'LP0004', distribution_code: 'B001', service: 'テスト地上波（架空）', sales_method: '放送_FLAT', sort_order: 6},
  {partner: 'LP0004', distribution_code: 'B002', service: 'テスト衛星（架空）', sales_method: '放送_RS', sort_order: 7},
  {partner: 'LP0004', distribution_code: 'D002', service: 'テスト配信枠（架空）', sales_method: '配信_FLAT', sort_order: 8},
  {partner: 'LP0004', distribution_code: 'F001', service: 'テスト調整（架空）', sales_method: '調整', sort_order: 9},
  // サービスがちょうど2つ（代理店になる境目。1つの LP0001・LP0003 は代理店にならない）
  {partner: 'LP0005', distribution_code: 'D006', service: 'テスト広告付き（架空）', sales_method: 'AVOD', sort_order: 10},
  {partner: 'LP0005', distribution_code: 'V001', service: 'テスト業務用（架空）', sales_method: '業務用VOD_FLAT', sort_order: 11},
];
// 窓は流通の最初の売上の月の1日（seed-library-catalog の決まり）。LW0001 は3の倍数の番号（1番目）なので、TVOD の1か月前に先行がある
//   LW0001: TVOD通常 2025-04-01・TVOD先行 2025-03-01、LW0002: EST通常 2025-04-01・TVOD通常 2025-03-01、LW0003: SVOD通常 2025-04-01
const sale = (row, month, work, code) => ({row, accounting_month: month, sales_on: `${month}-28`, royalty_month: month, work, product: '', partner: 'LP0002', distribution_code: code,
  amount_ex_tax: 1000, tax_bps: 1000, tax_amount: 100, amount_inc_tax: 1100, royalty_amount_ex_tax: 1000});
const SALES = [sale(1, '2025-04', 'LW0001', 'D004'), sale(2, '2025-04', 'LW0002', 'D003'), sale(3, '2025-03', 'LW0002', 'D004'), sale(4, '2025-04', 'LW0003', 'D005')];

let db, dir, fixture, first, second, api, orgId;
before(async (t) => {
  dir = mkdtempSync(join(tmpdir(), 'library-services-'));
  writeFileSync(join(dir, 'library-demo-partners.csv'), toCsv(['key', 'name', 'kind', 'family'], PARTNERS));
  writeFileSync(join(dir, 'library-demo-works.csv'), toCsv(['key', 'title'], WORKS));
  writeFileSync(join(dir, 'library-demo-products.csv'), toCsv(['key', 'work', 'distribution_code', 'channel'], []));
  writeFileSync(join(dir, 'library-demo-services.csv'), toCsv(['partner', 'distribution_code', 'service', 'sales_method', 'sort_order'], SERVICES));
  writeFileSync(join(dir, 'library-demo-sales.csv.gz'), gzipSync(toCsv(SALES_COLUMNS, SALES)));
  fixture = loadFixture(dir);
  db = await openTestDb({t});
  orgId = (await seedLibraryDemo(db, {fixture})).orgId;
  await seedLibraryCatalog(db, {fixture});
  first = await seedLibraryServices(db, {fixture});
  second = await seedLibraryServices(db, {fixture});
  const app = createApp({db, mode: 'local'});
  const as = async (email) => {
    const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const get = async (path) => { const r = await app.request(`/api${path}`, {headers: {cookie}}); return {status: r.status, ...(await r.json())}; };
    get.raw = (path) => app.request(`/api${path}`, {headers: {cookie}});
    return get;
  };
  api = {library: await as(LIBRARY_DEMO.adminEmail), org1: await as('admin@openingnight.invalid'), production: await as('production@openingnight.invalid')};
});
after(async () => { await db?.close?.(); rmSync(dir, {recursive: true, force: true}); });

const xlsx = async (get, path) => {
  const response = await get.raw(path);
  assert.equal(response.status, 200);
  return {response, sheets: decodeXlsx(new Uint8Array(await response.arrayBuffer()))};
};

// ---------- 取引先とサービス ----------
test('サービスは取引先×サービスで1つずつリストになり、2回目は何も足さない', async () => {
  assert.deepEqual([first.services, first.created, first.kept, first.profiles], [11, 11, 0, 4]);
  assert.deepEqual([second.created, second.kept, second.profiles], [0, 11, 0]);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM partner_lists WHERE org_id=?', [orgId])).n), 11);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM partner_profile_versions WHERE org_id=?', [orgId])).n), 4);
});

test('新しく入れたリストは、名前とサービス名がサービス名だけで、流通ID と並び順を列に持つ', async () => {
  const rows = await db.all(`SELECT p.code AS partner,l.name,l.service_name,l.distribution_code,l.sort_order FROM partner_lists l
    JOIN partners p ON p.org_id=l.org_id AND p.id=l.partner_id WHERE l.org_id=? ORDER BY l.sort_order`, [orgId]);
  assert.deepEqual(rows.slice(0, 3).map((r) => [r.partner, r.name, r.service_name, r.distribution_code, Number(r.sort_order)]), [
    ['LP0002', 'テストシネマ（架空）', 'テストシネマ（架空）', 'D004', 1],
    ['LP0001', 'テスト放送チャンネル（架空）', 'テスト放送チャンネル（架空）', 'B001', 2],
    ['LP0002', 'テストストア（架空）', 'テストストア（架空）', 'D003', 3],
  ]);
  assert.equal(rows.some((r) => r.name.includes('｜')), false, '名前に流通ID を書かない');
  assert.deepEqual(rows.map((r) => Number(r.sort_order)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
});

// サービスを入れる前の DEMO-LIBRARY（取引先・作品・売上だけ）を別の DB に作り、架空の管理者で受け口を呼ぶ
async function freshLibrary(t) {
  const fresh = await openTestDb({t});
  const id = (await seedLibraryDemo(fresh, {fixture})).orgId;
  const app = createApp({db: fresh, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: LIBRARY_DEMO.adminEmail})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, payload) => {
    const r = await app.request(`/api${path}`, {method, headers: {cookie, 'content-type': 'application/json'}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    return {status: r.status, ...(await r.json())};
  };
  const partner = async (code) => (await fresh.get('SELECT id FROM partners WHERE org_id=? AND code=?', [id, code])).id;
  return {db: fresh, orgId: id, call, partner};
}

test('リストを作る受け口は、流通マスタに無い流通ID と 1〜100000 の外の並び順を断り、省けば列は空のまま', async (t) => {
  const lib = await freshLibrary(t);
  const post = (payload) => lib.call('POST', '/partner-lists', payload);
  const base = {partnerId: await lib.partner('LP0003'), listKind: 'distribution', reason: '受け口の試験（架空）'};
  const unknown = await post({...base, name: '試験の不明な流通（架空）', distributionCode: 'Z999'});
  assert.equal(unknown.status, 400);
  assert.equal(unknown.error, '流通ID Z999 は流通マスタにありません');
  for (const sortOrder of [0, 100001, 1.5, -1]) {
    const bad = await post({...base, name: `試験の並び順 ${sortOrder}（架空）`, distributionCode: 'D004', sortOrder});
    assert.equal(bad.status, 400, String(sortOrder));
    assert.equal(bad.error, '並び順は 1 から 100000 の整数で入れてください');
  }
  // 受け口を通らない書き込みでも、流通マスタに無い流通ID は DB が断る（移行 20261127T1230 のトリガー）
  const userId = (await lib.db.get('SELECT user_id FROM memberships WHERE org_id=? ORDER BY user_id LIMIT 1', [lib.orgId])).user_id;
  await assert.rejects(lib.db.run("INSERT INTO partner_lists(org_id,partner_id,list_kind,name,distribution_code,reason,created_by) VALUES(?,?,'distribution','直接の不明な流通（架空）','Z999','試験（架空）',?)",
    [lib.orgId, base.partnerId, userId]), (e) => e.dbError?.kind === 'raise' && /partner list distribution code unknown/.test(e.message));
  assert.equal(Number((await lib.db.get('SELECT COUNT(*) AS n FROM partner_lists WHERE org_id=?', [lib.orgId])).n), 0, '断ったときは1件も足さない');
  // 小文字の流通ID は大文字にそろえ、並び順の上限ちょうどは通す。省いたリストは2列とも空
  const edge = await post({...base, name: '試験の上限（架空）', serviceName: '試験の上限（架空）', distributionCode: 'd005', sortOrder: 100000});
  assert.equal(edge.status, 201, edge.error);
  const first = await post({...base, name: '試験の先頭（架空）', serviceName: '試験の先頭（架空）', distributionCode: 'D004', sortOrder: 1});
  assert.equal(first.status, 201, first.error);
  const plain = await post({...base, name: '試験の列なし（架空）'});
  assert.equal(plain.status, 201, plain.error);
  const saved = await lib.db.all('SELECT name,distribution_code,sort_order FROM partner_lists WHERE org_id=? ORDER BY id', [lib.orgId]);
  assert.deepEqual(saved.map((r) => [r.name, r.distribution_code, r.sort_order === null ? null : Number(r.sort_order)]),
    [['試験の上限（架空）', 'D005', 100000], ['試験の先頭（架空）', 'D004', 1], ['試験の列なし（架空）', null, null]]);
  // 一覧は作った順でなく列の並び順。列なしのリストは流通ID の無いリストとして後ろに出る
  const out = await lib.call('GET', '/partner-services');
  assert.deepEqual(out.rows.map((r) => [r.service, r.distribution_code, r.sales_method, r.sort_order]),
    [['試験の先頭（架空）', 'D004', 'TVOD', 1], ['試験の上限（架空）', 'D005', 'SVOD', 100000], ['試験の列なし（架空）', null, null, null]]);
  assert.deepEqual([out.counts.services, out.counts.withoutCode], [2, 1]);
});

test('列を足す前の名前（流通ID｜サービス名）で入れたリストも読み、サービスの投入はそれを作り直さない', async (t) => {
  const lib = await freshLibrary(t);
  // 列を足す前の seed と同じ形: 名前の頭に流通ID、列は空。並び順 1・2 のサービスをこの順で作る
  for (const [partner, name, service] of [['LP0002', 'D004｜テストシネマ（架空）', 'テストシネマ（架空）'], ['LP0001', 'B001｜テスト放送チャンネル（架空）', 'テスト放送チャンネル（架空）']]) {
    const made = await lib.call('POST', '/partner-lists', {partnerId: await lib.partner(partner), listKind: partner === 'LP0001' ? 'sales' : 'distribution', name, serviceName: service, reason: '古い形の試験（架空）'});
    assert.equal(made.status, 201, made.error);
  }
  const legacy = await lib.call('GET', '/partner-services');
  assert.deepEqual(legacy.rows.map((r) => [r.sort_order, r.partner_code, r.service, r.distribution_code, r.distribution_name, r.sales_method]), [
    [1, 'LP0002', 'テストシネマ（架空）', 'D004', '配信', 'TVOD'],
    [2, 'LP0001', 'テスト放送チャンネル（架空）', 'B001', '放送', '放送_FLAT'],
  ]);
  const seeded = await seedLibraryServices(lib.db, {fixture});
  assert.deepEqual([seeded.created, seeded.kept], [9, 2]);
  assert.equal(Number((await lib.db.get('SELECT COUNT(*) AS n FROM partner_lists WHERE org_id=?', [lib.orgId])).n), 11);
  // 古い2件と新しい9件が、固定データの並び順どおりに1本の一覧になる
  const out = await lib.call('GET', '/partner-services');
  assert.deepEqual(out.rows.map((r) => [r.sort_order, r.partner_code, r.distribution_code]), [
    [1, 'LP0002', 'D004'], [2, 'LP0001', 'B001'], [3, 'LP0002', 'D003'], [4, 'LP0002', 'D005'], [5, 'LP0003', 'D005'], [6, 'LP0004', 'B001'],
    [7, 'LP0004', 'B002'], [8, 'LP0004', 'D002'], [9, 'LP0004', 'F001'], [10, 'LP0005', 'D006'], [11, 'LP0005', 'V001'],
  ]);
  assert.deepEqual(out.counts, {partners: 5, services: 11, agencies: 3, broadcasters: 2, withoutCode: 0});
});

test('取引先とサービスの一覧は並び順で、取引先・サービス・流通ID（流通名）・販売方式・並び順・リストの種類を出す', async () => {
  const out = await api.library('/partner-services');
  assert.equal(out.status, 200, out.error);
  assert.deepEqual(out.rows.map((r) => [r.sort_order, r.partner_code, r.service, r.distribution_code, r.distribution_name, r.sales_method, r.kind_label]), [
    [1, 'LP0002', 'テストシネマ（架空）', 'D004', '配信', 'TVOD', '配信リスト'],
    [2, 'LP0001', 'テスト放送チャンネル（架空）', 'B001', '放送', '放送_FLAT', '販売リスト'],
    [3, 'LP0002', 'テストストア（架空）', 'D003', '配信', 'EST', '配信リスト'],
    [4, 'LP0002', 'テスト見放題（架空）', 'D005', '配信', 'SVOD', '配信リスト'],
    [5, 'LP0003', 'テスト定額（架空）', 'D005', '配信', 'SVOD', '配信リスト'],
    [6, 'LP0004', 'テスト地上波（架空）', 'B001', '放送', '放送_FLAT', '販売リスト'],
    [7, 'LP0004', 'テスト衛星（架空）', 'B002', '放送', '放送_RS', '販売リスト'],
    [8, 'LP0004', 'テスト配信枠（架空）', 'D002', '配信', '配信_FLAT', '配信リスト'],
    [9, 'LP0004', 'テスト調整（架空）', 'F001', '調整', '調整', '販売リスト'],
    [10, 'LP0005', 'テスト広告付き（架空）', 'D006', '配信', 'AVOD', '配信リスト'],
    [11, 'LP0005', 'テスト業務用（架空）', 'V001', '業務用VOD', '業務用VOD_FLAT', '配信リスト'],
  ]);
  // 固定データの販売方式の列と、流通マスタから引いた販売方式が一致する
  for (const s of SERVICES) assert.equal(out.rows.find((r) => r.sort_order === s.sort_order).sales_method, s.sales_method);
  assert.deepEqual(out.counts, {partners: 5, services: 11, agencies: 3, broadcasters: 2, withoutCode: 0});
});

test('サービスが2つ以上の取引先は代理店、主な流通ID が放送（B）の取引先は放送局になる', async () => {
  const out = await api.library('/partner-services');
  const roles = Object.fromEntries(out.rows.map((r) => [r.partner_code, r.partner_roles]));
  assert.deepEqual(roles, {LP0001: '放送局', LP0002: '代理店', LP0003: null, LP0004: '代理店・放送局', LP0005: '代理店'});
  const lp4 = (await db.get("SELECT v.roles_json FROM partner_profile_versions v JOIN partners p ON p.org_id=v.org_id AND p.id=v.partner_id WHERE v.org_id=? AND p.code='LP0004'", [orgId])).roles_json;
  assert.deepEqual(JSON.parse(lp4).sort(), ['agency', 'broadcaster']);
});

test('取引先とサービスの一覧の Excel は同じ並びで、_条件 に件数を書く', async () => {
  const {response, sheets} = await xlsx(api.library, '/partner-services/export.xlsx');
  assert.match(decodeURIComponent(response.headers.get('content-disposition')), /取引先とサービスの一覧_\d{8}\.xlsx/);
  const [header, ...rows] = sheets[0].rows;
  assert.deepEqual(header, ['取引先コード', '取引先', '取引先の区分', 'サービス', '流通ID', '流通名', '販売方式', '並び順', 'リストの種類']);
  assert.deepEqual(rows.map((r) => [r[0], r[4], r[7]]), SERVICES.slice().sort((a, b) => a.sort_order - b.sort_order).map((s) => [s.partner, s.distribution_code, s.sort_order]));
  assert.ok(sheets[1].rows.some((r) => r[0] === '件数' && r[1] === '取引先 5社・サービス 11件・代理店 3社・放送局 2社・流通ID の無いリスト 0件'));
});

test('取引先とサービスの一覧は、ほかの組織と制作担当には出ない', async () => {
  const other = await api.org1('/partner-services');
  assert.equal(other.status, 200);
  assert.equal(other.rows.some((r) => String(r.partner_code).startsWith('LP')), false);
  assert.equal((await api.production('/partner-services')).status, 403);
  assert.equal((await api.production.raw('/partner-services/export.xlsx')).status, 403);
});

test('同じコードの組織が本番（real）ならサービスを入れずに止まる', async (t) => {
  const other = await openTestDb({t});
  await other.run("INSERT INTO organizations(id,code,name,kind) VALUES(91,?,'本番の組織','real')", [LIBRARY_DEMO.orgCode]);
  await assert.rejects(seedLibraryServices(other, {fixture}), (e) => e.code === 'real_org_refused');
  assert.equal(Number((await other.get('SELECT COUNT(*) AS n FROM partner_lists WHERE org_id=91')).n), 0);
});

// ---------- 解禁月・取引先ごとの営業資料 ----------
const partnerIdOf = async (code) => (await db.get('SELECT id FROM partners WHERE org_id=? AND code=?', [orgId, code])).id;
const listIdOf = async (code, service) => (await db.get("SELECT l.id FROM partner_lists l JOIN partners p ON p.org_id=l.org_id AND p.id=l.partner_id WHERE l.org_id=? AND p.code=? AND l.service_name=?", [orgId, code, service])).id;
const works = (out) => out.rows.map((r) => r.work_code);

test('取引先を選ばない月別の提案資料は、3月解禁・4月解禁の作品をそのまま出す', async () => {
  assert.deepEqual(works(await api.library('/release-proposals/tvod?month=2025-04')), ['LW0001']);
  assert.deepEqual(works(await api.library('/release-proposals/tvod?month=2025-03')), ['LW0002']);
  assert.deepEqual(works(await api.library('/release-proposals/tvod_early?month=2025-03')), ['LW0001']);
  assert.deepEqual(works(await api.library('/release-proposals/est?month=2025-04')), ['LW0002']);
  const plain = await api.library('/release-proposals/tvod?month=2025-04');
  assert.equal(plain.partnerFilter, null);
  assert.equal(plain.fileName, '提案資料_TVOD基準_2025-04.xlsx');
});

test('取引先を選ぶと、そのサービスの流通ID の種別の行だけになり、名前に取引先が入る', async () => {
  const lp2 = await partnerIdOf('LP0002'), lp3 = await partnerIdOf('LP0003'), lp4 = await partnerIdOf('LP0004');
  // LP0002 は TVOD（D004）・EST（D003）・SVOD（D005）
  const tvod = await api.library(`/release-proposals/tvod?month=2025-04&partnerId=${lp2}`);
  assert.equal(tvod.status, 200, tvod.error);
  assert.deepEqual(works(tvod), ['LW0001']);
  assert.equal(tvod.fileName, '提案資料_TVOD基準_2025-04_LP0002.xlsx');
  assert.equal(tvod.partnerFilter.text, 'LP0002 テスト代理店（架空）');
  assert.deepEqual(works(await api.library(`/release-proposals/est?month=2025-04&partnerId=${lp2}`)), ['LW0002']);
  // LP0003 は SVOD（D005）だけ、LP0004 は放送・配信_FLAT・調整なので、TVOD・EST の基準の行は無い
  for (const id of [lp3, lp4]) {
    assert.deepEqual(works(await api.library(`/release-proposals/tvod?month=2025-04&partnerId=${id}`)), []);
    assert.deepEqual(works(await api.library(`/release-proposals/est?month=2025-04&partnerId=${id}`)), []);
  }
  // 基準と月の件数も取引先で絞る
  const summary = await api.library(`/release-proposals?partnerId=${lp3}`);
  assert.deepEqual(summary.bases.map((b) => [b.key, b.total]), [['pvod', 0], ['tvod', 0], ['tvod_early', 0], ['est_early', 0], ['est', 0]]);
  const all = await api.library(`/release-proposals?partnerId=${lp2}`);
  assert.deepEqual(all.bases.map((b) => [b.key, b.total]), [['pvod', 0], ['tvod', 2], ['tvod_early', 1], ['est_early', 0], ['est', 1]]);
  // 選択肢は流通ID のあるサービスを持つ取引先（コードの順）とそのサービス（並び順）
  assert.deepEqual(all.partners.map((p) => [p.code, p.services.map((s) => s.distribution_code)]),
    [['LP0001', ['B001']], ['LP0002', ['D004', 'D003', 'D005']], ['LP0003', ['D005']], ['LP0004', ['B001', 'B002', 'D002', 'F001']], ['LP0005', ['D006', 'V001']]]);
});

test('サービスを1つ選ぶと、そのサービスの流通ID の種別だけになる', async () => {
  const lp2 = await partnerIdOf('LP0002'), store = await listIdOf('LP0002', 'テストストア（架空）');
  const tvod = await api.library(`/release-proposals/tvod?month=2025-04&partnerId=${lp2}&listId=${store}`);
  assert.deepEqual(works(tvod), []);
  const est = await api.library(`/release-proposals/est?month=2025-04&partnerId=${lp2}&listId=${store}`);
  assert.deepEqual(works(est), ['LW0002']);
  assert.equal(est.fileName, '提案資料_EST基準_2025-04_LP0002_テストストア（架空）.xlsx');
  assert.equal(est.partnerFilter.text, 'LP0002 テスト代理店（架空）・テストストア（架空）（D003）');
  // ほかの取引先のサービスは選べない
  const lp3 = await partnerIdOf('LP0003');
  assert.equal((await api.library(`/release-proposals/est?month=2025-04&partnerId=${lp3}&listId=${store}`)).status, 404);
});

test('取引先で絞った Excel は、ファイル名・見出し・_条件 に提案先を書く', async () => {
  const lp2 = await partnerIdOf('LP0002');
  const {response, sheets} = await xlsx(api.library, `/release-proposals/tvod/export.xlsx?month=2025-04&partnerId=${lp2}`);
  assert.match(decodeURIComponent(response.headers.get('content-disposition')), /提案資料_TVOD基準_2025-04_LP0002\.xlsx/);
  assert.equal(sheets[0].rows[0][0], 'TVOD基準の提案資料 2025年4月　提案先: LP0002 テスト代理店（架空）');
  assert.ok(sheets[1].rows.some((r) => r[0] === '提案先' && r[1] === 'LP0002 テスト代理店（架空）'));
  // 絞らない Excel は見出しが1行目のまま（提案先の行も無い）。絞った Excel は、絞った画面と同じ列の見出しの行を見出しの帯の下に持つ
  const plain = await xlsx(api.library, '/release-proposals/tvod/export.xlsx?month=2025-04');
  assert.equal(plain.sheets[0].rows[0][0], '基準の種別');
  const narrowed = (await api.library(`/release-proposals/tvod?month=2025-04&partnerId=${lp2}`)).columns.map((c) => c.label);
  assert.ok(sheets[0].rows.slice(1).some((r) => JSON.stringify(r) === JSON.stringify(narrowed)));
  assert.equal(plain.sheets[1].rows.some((r) => r[0] === '提案先'), false);
});

// TVOD 基準の列（種別の初期の版。TVOD 基準のまとまりは PVOD②・TVOD通常・SVOD通常）。固定データから手で書き下した
const NON_WINDOW_KEYS = ['basis_type', 'basis_start', 'basis_end', 'basis_status', 'work_code', 'work_title', 'title_kana', 'title_en', 'genre', 'production_year', 'runtime_minutes',
  'rating', 'countries', 'languages', 'copyright', 'rights_end', 'rights_scope', 'catch', 'synopsis_short', 'synopsis_long', 'intro_short', 'intro_long', 'credits', 'caution',
  'info_url', 'image_ref', 'image_file_name', 'note'];
const TVOD_LABELS = ['TVOD通常 解禁日', 'TVOD通常 配信期限', 'TVOD通常 販売予定価格（税抜）', 'TVOD通常 視聴権利時間', 'TVOD通常 独占種別'];
const PVOD2_LABELS = ['PVOD② 解禁日', 'PVOD② 配信期限', 'PVOD② 販売予定価格（税抜）', 'PVOD② 視聴権利時間', 'PVOD② 独占種別'];
const SVOD_LABELS = ['SVOD通常 解禁日', 'SVOD通常 配信期限', 'SVOD通常 月額単価（税抜）', 'SVOD通常 独占種別'];
const windowLabels = (columns) => columns.filter((c) => !NON_WINDOW_KEYS.includes(c.key)).map((c) => c.label);

test('TVOD だけのサービスで絞ると、ほかの種別のウィンドウの列を隠し、TVOD と作品の列は残す', async () => {
  const lp2 = await partnerIdOf('LP0002'), cinema = await listIdOf('LP0002', 'テストシネマ（架空）');
  const plain = await api.library('/release-proposals/tvod?month=2025-04');
  assert.deepEqual(windowLabels(plain.columns), [...PVOD2_LABELS, ...TVOD_LABELS, ...SVOD_LABELS]);
  assert.equal(plain.columns.length, NON_WINDOW_KEYS.length + 14);
  const tvod = await api.library(`/release-proposals/tvod?month=2025-04&partnerId=${lp2}&listId=${cinema}`);
  assert.equal(tvod.status, 200, tvod.error);
  assert.deepEqual(works(tvod), ['LW0001']);
  assert.deepEqual(windowLabels(tvod.columns), TVOD_LABELS);
  for (const key of NON_WINDOW_KEYS) assert.ok(tvod.columns.some((c) => c.key === key), key);
  assert.deepEqual(tvod.partnerFilter.hiddenColumns, [...PVOD2_LABELS, ...SVOD_LABELS]);
  // 行に隠した列の値を持たない
  assert.equal(Object.keys(tvod.rows[0]).some((key) => key.startsWith('svod_regular:') || key.startsWith('pvod_second:')), false);
  assert.equal(tvod.rows[0]['tvod_regular:start'], '2025-04-01');
  // EST 基準でも EST通常の列は出ない
  const est = await api.library(`/release-proposals/est?month=2025-04&partnerId=${lp2}&listId=${cinema}`);
  assert.deepEqual(windowLabels(est.columns), TVOD_LABELS);
  // 取引先全体（TVOD・EST・SVOD）なら PVOD② の列だけを隠す
  const all = await api.library(`/release-proposals/est?month=2025-04&partnerId=${lp2}`);
  assert.deepEqual(all.partnerFilter.hiddenColumns, PVOD2_LABELS);
  assert.ok(windowLabels(all.columns).includes('EST通常 解禁日'));
});

test('絞った Excel・CSV の見出しは画面の列と同じで、_条件 に隠した列を書く', async () => {
  const lp2 = await partnerIdOf('LP0002'), cinema = await listIdOf('LP0002', 'テストシネマ（架空）');
  const q = `month=2025-04&partnerId=${lp2}&listId=${cinema}`;
  const out = await api.library(`/release-proposals/tvod?${q}`);
  const {sheets} = await xlsx(api.library, `/release-proposals/tvod/export.xlsx?${q}`);
  const header = sheets[0].rows.find((r) => r[0] === '基準の種別');
  assert.deepEqual(header, out.columns.map((c) => c.label));
  assert.equal(header.includes('SVOD通常 解禁日'), false);
  assert.ok(header.includes('TVOD通常 解禁日') && header.includes('あらすじ（長）'));
  const hiddenRow = sheets[1].rows.find((r) => r[0] === '隠した列');
  assert.equal(hiddenRow[1], `9列: ${[...PVOD2_LABELS, ...SVOD_LABELS].join('、')}`);
  assert.ok(sheets[1].rows.some((r) => r[0] === '列の数' && r[1] === `${NON_WINDOW_KEYS.length + 5}列`));
  const csv = await (await api.library.raw(`/release-proposals/tvod/export.csv?${q}`)).text();
  assert.equal(csv.replace(/^\uFEFF/, '').split(/\r?\n/)[0], out.columns.map((c) => `"${c.label}"`).join(','));
  // 絞らない Excel の _条件 には隠した列の行が無い
  const plain = await xlsx(api.library, '/release-proposals/tvod/export.xlsx?month=2025-04');
  assert.equal(plain.sheets[1].rows.some((r) => r[0] === '隠した列'), false);
  assert.ok(plain.sheets[0].rows[0].includes('SVOD通常 解禁日'));
});

test('列の絞り込みは種別に結び付いた列だけを隠し、null なら元のまま', () => {
  const columns = [{key: 'work_code'}, {key: 'a:start', typeKey: 'a'}, {key: 'b:start', typeKey: 'b'}, {key: 'note'}];
  assert.equal(narrowColumns(columns, null).columns, columns);
  assert.deepEqual(narrowColumns(columns, null).hidden, []);
  const out = narrowColumns(columns, new Set(['b']));
  assert.deepEqual(out.columns.map((c) => c.key), ['work_code', 'b:start', 'note']);
  assert.deepEqual(out.hidden.map((c) => c.key), ['a:start']);
  assert.deepEqual(narrowColumns(columns, new Set()).columns.map((c) => c.key), ['work_code', 'note']);
});

test('ほかの組織の取引先では絞れない', async () => {
  const lp2 = await partnerIdOf('LP0002');
  const out = await api.org1(`/release-proposals?partnerId=${lp2}`);
  assert.equal(out.status, 404);
  assert.equal(out.error, '提案先の取引先がありません');
});

test('放送局は最初のサービスでなく、いちばん多い流通IDの頭の文字で決める', () => {
  // X: 先頭は配信 D だが B が2件で多い → 放送局。Y: 先頭は B だが D が2件で多い → 放送局でない。Z: B と D が1件ずつ → 並びの先の B
  const roles = serviceRoles([
    {partner: 'X', code: 'D004', sortOrder: 1}, {partner: 'X', code: 'B001', sortOrder: 2}, {partner: 'X', code: 'B002', sortOrder: 3},
    {partner: 'Y', code: 'B001', sortOrder: 4}, {partner: 'Y', code: 'D004', sortOrder: 5}, {partner: 'Y', code: 'D005', sortOrder: 6},
    {partner: 'Z', code: 'B003', sortOrder: 7}, {partner: 'Z', code: 'D004', sortOrder: 8},
  ]);
  assert.deepEqual(Object.fromEntries(roles), {X: ['agency', 'broadcaster'], Y: ['agency'], Z: ['agency', 'broadcaster']});
});
