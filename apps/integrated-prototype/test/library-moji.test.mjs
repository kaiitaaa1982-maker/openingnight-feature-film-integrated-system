// 文字資料（115列。GET /api/products/moji.xlsx）と、その元になる架空の商品の仕様（scripts/library-demo/seed-library-moji.mjs）の試験。
// 期待値は、この試験の小さな架空の固定データと、この試験の中で受け口から入れた値から書き下した（実装の計算を写さない）。
// ・列: 115列で、旧の文字資料の一元化の並び（出どころ10・作品67・品番と ID 3・商品29・照合6）。「作品名」は2回出る
// ・行: パッケージの商品だけ、1品番×作品で1行。リリース日の新しい順（空は最後）、同じ日は品番の順
// ・値: 商品の仕様・作品情報・作品マスタ（商品に結んだ映像版）・作品の窓から。出どころの無い列は空
// ・権限: 閲覧だけの人には定価を出さない。別の組織からは見えない
// ・投入: 品番・JAN（検査数字）・発売日（最初の計上月の1日）・定価（税込＝税抜＋10% の切り捨て）。2回目は何も足さない。本番の組織には書かない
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
import {seedLibraryMoji, janCheckDigit} from '../scripts/library-demo/seed-library-moji.mjs';
import {decodeXlsx} from '../src/xlsx.mjs';

// ---------- 架空の固定データ ----------
// 商品: LS00001 作品甲のセル（S001）、LS00002 作品甲のレンタル（R001）、LS00003 作品乙の配信（D004。文字資料に出ない）、LS00004 作品乙のセル（S003。番号が4の倍数なので BD）
const sale = (row, month, work, product, code) => Object.fromEntries(SALES_COLUMNS.map((k) => [k, {row: String(row), accounting_month: month, sales_on: `${month}-28`, royalty_month: month,
  work, product, partner: 'LP0001', distribution_code: code, amount_ex_tax: '1000', tax_bps: '1000', tax_amount: '100', amount_inc_tax: '1100', royalty_amount_ex_tax: '1000', sales_count: '1'}[k] ?? '']));
const SALES = [
  sale(1, '2025-07', 'LW0001', 'LS00001', 'S001'), sale(2, '2025-05', 'LW0001', 'LS00001', 'S001'), sale(3, '2025-08', 'LW0001', 'LS00002', 'R001'),
  sale(4, '2025-06', 'LW0002', 'LS00003', 'D004'), sale(5, '2025-09', 'LW0002', 'LS00004', 'S003'),
];

let db, dir, fixture, seeded, again, orgId, api;
before(async (t) => {
  dir = mkdtempSync(join(tmpdir(), 'library-moji-'));
  writeFileSync(join(dir, 'library-demo-partners.csv'), toCsv(['key', 'name', 'kind', 'family'], [{key: 'LP0001', name: '試験の配給先（架空）', kind: 'platform', family: 'S'}]));
  writeFileSync(join(dir, 'library-demo-works.csv'), toCsv(['key', 'title'], [{key: 'LW0001', title: '試験の作品甲（架空）'}, {key: 'LW0002', title: '試験の作品乙（架空）'}]));
  writeFileSync(join(dir, 'library-demo-products.csv'), toCsv(['key', 'work', 'distribution_code', 'channel'], [
    {key: 'LS00001', work: 'LW0001', distribution_code: 'S001', channel: 'package'}, {key: 'LS00002', work: 'LW0001', distribution_code: 'R001', channel: 'package'},
    {key: 'LS00003', work: 'LW0002', distribution_code: 'D004', channel: 'digital'}, {key: 'LS00004', work: 'LW0002', distribution_code: 'S003', channel: 'package'}]));
  writeFileSync(join(dir, 'library-demo-services.csv'), toCsv(['partner', 'distribution_code', 'service', 'sales_method', 'sort_order'], []));
  writeFileSync(join(dir, 'library-demo-sales.csv.gz'), gzipSync(toCsv(SALES_COLUMNS, SALES)));
  fixture = loadFixture(dir);
  db = await openTestDb({t});
  orgId = (await seedLibraryDemo(db, {fixture})).orgId;
  await seedLibraryCatalog(db, {fixture});
  seeded = await seedLibraryMoji(db, {fixture});
  again = await seedLibraryMoji(db, {fixture});

  // 閲覧だけの人（案件の権限が production）
  await db.run("INSERT INTO users(email,display_name) VALUES('moji-viewer@openingnight.invalid','閲覧の試験者')");
  const viewer = (await db.get("SELECT id FROM users WHERE email='moji-viewer@openingnight.invalid'")).id;
  await db.run("INSERT INTO memberships(org_id,user_id,role) VALUES(?,?,'editor')", [orgId, viewer]);
  const project = (await db.get('SELECT id FROM projects WHERE org_id=? AND code=?', [orgId, LIBRARY_DEMO.projectCode])).id;
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(?,?,?,'production')", [orgId, project, viewer]);

  const app = createApp({db, mode: 'local'});
  const as = async (email) => {
    const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const call = async (method, path, payload) => {
      const r = await app.request(`/api${path}`, {method, headers: {cookie, 'content-type': 'application/json'}, body: payload === undefined ? undefined : JSON.stringify(payload)});
      return {status: r.status, response: r};
    };
    return call;
  };
  api = {admin: await as(LIBRARY_DEMO.adminEmail), viewer: await as('moji-viewer@openingnight.invalid'), org1: await as('admin@openingnight.invalid')};

  const id = async (table, column, value) => (await db.get(`SELECT id FROM ${table} WHERE org_id=? AND ${column}=?`, [orgId, value])).id;
  const json = async (out) => { const body = await out.response.json(); assert.ok(out.status < 300, JSON.stringify(body)); return body; };
  // 作品甲のレンタル（LS00002）の仕様を、発売元・販売元・権利元・収録時間などつきの第2版にする
  const publisher = await json(await api.admin('POST', '/partners', {code: 'LPPUB', name: '試験の発売元（架空）', kind: 'platform', region: '全国'}));
  const distributor = await json(await api.admin('POST', '/partners', {code: 'LPDIS', name: '試験の販売元（架空）', kind: 'platform', region: '全国'}));
  await json(await api.admin('POST', `/product-master/${await id('products', 'sku', 'LS00002')}`, {baseRevision: 1, source_reference: '試験', reason: '試験',
    product_number: 'DEMO-D00002', jan_code: '2000000000022', media: 'DVD', release_on: '2025-08-01', sales_class: 'レンタル', label: '試験レーベル', series: '試験シリーズ',
    disc_layer: '2層', audio: 'ドルビーデジタル2.0ch', video_quality: '16:9 LB', runtime_minutes: '95', rights_holder: '©試験の権利元（架空）', notes: '試験のメモ',
    system_product_name: '試験の作品甲 レンタル版', publisher_partner_id: String(publisher.id), distributor_partner_id: String(distributor.id),
    price_yen: '9000', price_tax_basis: 'unknown', price_status: 'estimated', price_as_of: '2025-08-01', price_evidence: '試験',
    price_ex_tax_yen: '9800', price_ex_tax_status: 'confirmed', price_ex_tax_as_of: '2025-08-01', price_ex_tax_evidence: '試験',
    price_inc_tax_yen: '10780', price_inc_tax_status: 'confirmed', price_inc_tax_as_of: '2025-08-01', price_inc_tax_evidence: '試験'}));
  // 作品乙の作品マスタを、映像版2つ（本編・BD版。本編のキーが並びで先）とクレジットつきの版にし、LS00004 を BD版に結ぶ
  const work2 = await id('works', 'code', 'LW0002');
  await json(await api.admin('POST', `/work-catalog/${work2}`, {baseRevision: 1, source_reference: '試験', synopsis_long: '乙の長いあらすじ（架空）', synopsis_short: '乙の短いあらすじ（架空）', production_year: 2023,
    credits: [{role: 'director', name: '監督の甲（架空）'}, {role: 'writer', name: '脚本の乙（架空）'}, {role: 'cast', name: '俳優1（架空）'}, {role: 'cast', name: '俳優2（架空）'},
      {role: 'staff', name: '撮影の丙（架空）'}, ...[3, 4, 5, 6].map((n) => ({role: 'cast', name: `俳優${n}（架空）`}))],
    editions: [{edition_key: 'a_main', name: '本編', runtime_seconds: 4800, aspect_ratio: '4:3', rating_code: 'G', country: ['日本'], language: ['日本語']},
      {edition_key: 'bd', name: 'BD版', runtime_seconds: 5430, aspect_ratio: '16:9', rating_code: 'PG12', country: ['日本', '韓国'], language: ['日本語', '韓国語']}],
    bindings: [{product_id: await id('products', 'sku', 'LS00004'), edition_key: 'bd'}]}));
  // 作品甲に劇場公開の窓（日付）を入れる
  const types = await (await api.admin('GET', '/release-window-types')).response.json();
  const theatrical = types.types.find((type) => type.type_key === 'theatrical');
  await json(await api.admin('POST', '/release-windows', {workId: await id('works', 'code', 'LW0001'), typeId: theatrical.id, baseVersion: 0, start: '2024-11-15', status: 'confirmed', reason: '試験'}));
});
after(async () => { await db?.close?.(); rmSync(dir, {recursive: true, force: true}); });

const sheetOf = async (call, query = '') => {
  const out = await call('GET', `/products/moji.xlsx${query}`);
  assert.equal(out.status, 200);
  const [header, ...body] = decodeXlsx(new Uint8Array(await out.response.arrayBuffer()))[0].rows;
  return {header, rows: body.map((r) => header.map((_, n) => r[n] ?? null))};
};
// 見出しは「作品名」が2回出るので、列の位置（1始まり）で引く
const at = (row, n) => row[n - 1];

test('JAN の検査数字は GS1 の決まり（後ろから奇数番目を3倍）どおり', () => {
  // 手で数えた値: 200000000001 → 1×3＋2＝5 → 5。400000000000 の例は 4×1＝4 → 6。490000000000 は 4＋9×3＝31 → 9
  assert.deepEqual(['200000000001', '400000000000', '490000000000', '000000000000'].map(janCheckDigit), ['5', '6', '9', '0']);
});

test('文字資料は旧の一元化と同じ115列の並びで、作品名が出どころと作品の2か所に出る', async () => {
  const {header} = await sheetOf(api.admin);
  assert.equal(header.length, 115);
  assert.deepEqual([1, 3, 4, 10, 11, 12, 24, 25, 28, 57, 58, 61, 66, 67, 68, 69, 71, 77, 78, 79, 80, 81, 84, 85, 86, 109, 110, 115].map((n) => header[n - 1]),
    ['年月', 'リリース日', '作品名', '下サブタイトル', '作品名', 'レーベル', 'DVD発売月日・セル', 'DVD発売月日・レンタル', 'STAFF_全文', 'INTRODUCTION_500', 'INTRODUCTION_100',
      '劇場公開年', '情報解禁日_レンタル', '情報解禁日_セル', '情報解禁日', '発売元', 'C表記', '備考', '品番', '統一作品ID', '商品ID', '商品名', '税込定価', '収録時間', 'メディア', 'メモ',
      'products_流通', 'products_定価']);
});

test('行はパッケージの商品だけで、リリース日の新しい順に並ぶ', async () => {
  const {rows} = await sheetOf(api.admin);
  // 発売日: LS00004 は 2025-09-01、LS00002 は 2025-08-01、LS00001 は 2025-05-01（最初の計上月が5月）。配信の LS00003 は出ない
  assert.deepEqual(rows.map((r) => [at(r, 80), at(r, 3), at(r, 78), at(r, 79)]),
    [['LS00004', '2025-09-01', 'DEMO-B00004', 'LW0002'], ['LS00002', '2025-08-01', 'DEMO-D00002', 'LW0001'], ['LS00001', '2025-05-01', 'DEMO-D00001', 'LW0001']]);
});

test('投入した仕様は品番・JAN・セル/レンタル・メディア・定価（税込は10%を切り捨て）になり、2回目は何も足さない', async () => {
  assert.deepEqual([seeded.products, again.skipped], [3, true]);
  const {rows} = await sheetOf(api.admin);
  const bySku = Object.fromEntries(rows.map((r) => [at(r, 80), r]));
  // 列: 24 セルの発売日・25 レンタルの発売日・82 JAN・83 税抜・84 税込・86 メディア・88 商品形態コード
  const pick = (r) => [24, 25, 82, 83, 84, 86, 88].map((n) => at(r, n));
  assert.deepEqual(pick(bySku.LS00001), ['2025-05-01', null, '2000000000015', 3800, 4180, 'DVD', 'セル']);
  assert.deepEqual(pick(bySku.LS00004), ['2025-09-01', null, '2000000000046', 4800, 5280, 'BD', 'セル']);
  assert.deepEqual(pick(bySku.LS00002), [null, '2025-08-01', '2000000000022', 9800, 10780, 'DVD', 'レンタル']);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM product_master_profile_versions WHERE org_id=?', [orgId])).n), 4);
});

test('商品の仕様の版から発売元・販売元・権利元・収録時間・照合の列が出る', async () => {
  const {rows} = await sheetOf(api.admin, '?product=DEMO-D00002');
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.deepEqual([12, 69, 70, 71, 85, 87, 91, 92, 109, 110, 111, 112, 113, 114, 115].map((n) => at(r, n)),
    ['試験レーベル', '試験の発売元（架空）', '試験の販売元（架空）', '©試験の権利元（架空）', '95分', '2層', 'ドルビーデジタル2.0ch', '16:9 LB', '試験のメモ',
      'レンタル', '試験シリーズ', '2025-08-01', '試験の作品甲 レンタル版', '試験の発売元（架空）', 9000]);
  // 劇場の窓（2024-11-15）から劇場公開年・劇場公開日
  assert.deepEqual([at(r, 61), at(r, 62)], ['2024', '2024-11-15']);
});

test('作品マスタは商品に結んだ映像版の時間・画面サイズ・審査区分・製作国と言語を使い、クレジットを分けて出す', async () => {
  const {rows} = await sheetOf(api.admin, '?product=LS00004');
  const r = rows[0];
  assert.deepEqual([11, 15, 16, 19, 21, 23, 85].map((n) => at(r, n)), ['試験の作品乙（架空）', 2023, '日本、韓国', '日本語、韓国語', 'PG12', '16:9', '91分']);
  assert.deepEqual([26, 27, 28, 29, 31].map((n) => at(r, n)), ['俳優1（架空）', '俳優1（架空）、俳優2（架空）、俳優3（架空）、俳優4（架空）、俳優5（架空）',
    '監督：監督の甲（架空）、脚本：脚本の乙（架空）、スタッフ：撮影の丙（架空）', '監督の甲（架空）', '脚本の乙（架空）']);
  assert.deepEqual([42, 43, 44, 45, 46, 47].map((n) => at(r, n)), ['俳優1（架空）', '俳優2（架空）', '俳優3（架空）', '俳優4（架空）', '俳優5（架空）', null]);
  assert.deepEqual([59, 60].map((n) => at(r, n)), ['乙の長いあらすじ（架空）', '乙の短いあらすじ（架空）']);
  // 権利元の無い商品の C表記は作品情報のコピーライト。作品乙の配信（D004）は 2025-06 に初めて売れ、告知は1か月前
  const notice = (await db.get("SELECT p.copyright_notice FROM work_proposal_profiles p JOIN works w ON w.org_id=p.org_id AND w.id=p.work_id WHERE p.org_id=? AND w.code='LW0002'", [orgId])).copyright_notice;
  assert.deepEqual([at(r, 71), at(r, 68), at(r, 66), at(r, 67)], [notice, '2025-05-01', null, null]);
});

test('出どころの無い列は空のまま', async () => {
  const {rows} = await sheetOf(api.admin);
  for (const n of [1, 2, 5, 6, 7, 8, 9, 10, 17, 18, 20, 22, 30, 32, 33, 52, 53, 54, 55, 56, 63, 64, 65, 72, 73, 74, 75, 76, 77, 90, 93, 94, 95, 96, 108]) {
    assert.deepEqual(rows.map((r) => at(r, n)), [null, null, null], `列 ${n}`);
  }
});

test('絞り込みは品番か商品ID・作品コードの完全一致と、語句の部分一致', async () => {
  const skus = async (query) => (await sheetOf(api.admin, query)).rows.map((r) => at(r, 80));
  assert.deepEqual(await skus('?product=LS00001'), ['LS00001']);
  assert.deepEqual(await skus('?product=DEMO-B00004'), ['LS00004']);
  assert.deepEqual(await skus('?product=DEMO-B0000'), []);
  assert.deepEqual(await skus('?work=LW0001'), ['LS00002', 'LS00001']);
  assert.deepEqual(await skus('?work=LW000'), []);
  assert.deepEqual(await skus(`?q=${encodeURIComponent('作品乙')}`), ['LS00004']);
  assert.deepEqual(await skus('?q=demo-d'), ['LS00002', 'LS00001']);
});

test('閲覧だけの人には定価を出さず、別の組織からは行が見えない', async () => {
  const viewer = await sheetOf(api.viewer);
  assert.equal(viewer.rows.length, 3);
  assert.deepEqual(viewer.rows.map((r) => [at(r, 83), at(r, 84), at(r, 115)]), [[null, null, null], [null, null, null], [null, null, null]]);
  assert.equal(at(viewer.rows[1], 82), '2000000000022');
  const other = await sheetOf(api.org1);
  assert.equal(other.rows.some((r) => String(at(r, 80)).startsWith('LS')), false);
});

test('番販作品一覧は作品コードの完全一致で1作品に絞れる', async () => {
  const titles = async (query) => {
    const out = await api.admin('GET', `/release-windows/banpan.xlsx${query}`);
    assert.equal(out.status, 200);
    const [, ...body] = decodeXlsx(new Uint8Array(await out.response.arrayBuffer()))[0].rows;
    return body.map((r) => r[1]);
  };
  assert.deepEqual(await titles('?work=LW0002'), ['試験の作品乙（架空）']);
  assert.deepEqual(await titles('?work=LW000'), []);
  assert.equal((await titles('')).length, 2);
});

test('同じコードの組織が本番（real）なら商品の仕様を何も書かずに止まる', async (t) => {
  const other = await openTestDb({t});
  await other.run("INSERT INTO organizations(id,code,name,kind) VALUES(90,?,'本番の組織','real')", [LIBRARY_DEMO.orgCode]);
  await assert.rejects(seedLibraryMoji(other, {fixture}), (e) => e.code === 'real_org_refused');
  assert.equal(Number((await other.get('SELECT COUNT(*) AS n FROM product_master_profile_versions')).n), 0);
});
