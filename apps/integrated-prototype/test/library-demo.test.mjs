// ライブラリ販売のデモ（scripts/library-demo/）の試験。
// ・置き換え: 売上台帳の様式の行から、元の取引先・作品・商品・MG の ID と名前が出力に残らないこと。金額は取引先ごとの係数で整数円にし、
//   税は税率から計算し直し、税込＝税抜＋税になること。日付・件数・流通ID は残ること。名前の入りうる列（劇場名・備考・伝票番号）は出さないこと
// ・投入: 組織 DEMO-LIBRARY が kind=demo で作られ、本番の組織（real）なら何も書かないこと。2回目は何も足さないこと。組織1からは見えないこと。
//   売上集計シートの取引先別・流通別の月別の集計が、この試験の中で固定データから計算した合計と一致すること
import test, {before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {pseudonymize, toCsv, SALES_COLUMNS, taxBps, scale} from '../scripts/library-demo/pseudonymize-ledger.mjs';
import {seedLibraryDemo, loadFixture, LIBRARY_DEMO, LIBRARY_SHEET_VIEWS} from '../scripts/library-demo/seed-library-demo.mjs';
import {seedLibraryCatalog} from '../scripts/library-demo/seed-library-catalog.mjs';
import {decodeXlsx} from '../src/xlsx.mjs';

// ---------- 架空の売上台帳の行（様式の列名だけを使う。値はこの試験で作った架空のもの） ----------
const ledgerRow = (over) => ({
  'ID': '', '流通ID': 'D004', '販売日（YYYY/MM/DD）': '2025/07/31', '計上日（YYYY/MM/DD）': '2025/07/31', 'ロイヤリティ計上月（YYYY/MM）': '2025/07',
  '統一作品ID': '9000000001', '商品ID': '7000001', 'MGグループID': '', '取引先ID': 'CL-TEST-0001', '計上金額（税別）': '1000', '消費税率': '10', '消費税額': '100',
  '計上金額（消費税込）': '1100', 'ロイヤリティ計上金額（税別）': '600', 'RS_劇場_セル_レンタル_EST_TVOD_販売件数': '4', 'RS_SVOD_AVOD_海外_視聴回数の合計': '',
  '劇場名': '試験用シアター名前', '備考': '試験用の備考の名前', '伝票番号': 'SLIP-TEST-1', 'FLAT_取引額（税別）': '', 'MG_最低保証取引額（税別）': '', ...over,
});
const LEDGER = [
  ledgerRow({}),
  ledgerRow({'計上金額（税別）': '-333', '消費税額': '-33', '計上金額（消費税込）': '-366', '消費税率': '0.10', 'RS_劇場_セル_レンタル_EST_TVOD_販売件数': '-1'}),
  ledgerRow({'取引先ID': 'CL-TEST-0002', '統一作品ID': '9000000002', '商品ID': '7000002', '流通ID': 'B001', '計上日（YYYY/MM/DD）': '2025/08/31', '計上金額（税別）': '2500', '消費税率': '10%', 'MGグループID': '555001'}),
  ledgerRow({'取引先ID': 'CL-TEST-0002', '統一作品ID': '9000000001', '商品ID': '', '流通ID': 'R003', '計上日（YYYY/MM/DD）': '2025/08/31', '計上金額（税別）': '777', '消費税率': '0'}),
  ledgerRow({'統一作品ID': '', '計上金額（税別）': '50'}), // 作品が無い行は落とす
];
// 係数は取引先ごと。試験では決め打ちにする（本番の実行は 0.6〜1.4 の乱数）
const COEF = {LP0001: 1.25, LP0002: 0.6};

test('税率は 10・0.10・10%・0 のどの書き方でも万分率にそろう', () => {
  assert.deepEqual(['10', '0.10', '10%', '0.1', '0', '8', ''].map(taxBps), [1000, 1000, 1000, 1000, 0, 800, null]);
});

test('係数を掛けた金額の端数 0.5 は、符号によらず0から遠い方へ丸める（返品と売上が同じ額になる）', () => {
  assert.deepEqual([scale(10, 1.25), scale(-10, 1.25), scale(3, 0.6), scale(-3, 0.6), scale(0, 1.4), scale(null, 1.4)], [13, -13, 2, -2, 0, null]);
});

test('置き換えた売上は元の ID と名前を持たず、金額は取引先ごとの係数で整数円になり税は税率から計算し直す', () => {
  const out = pseudonymize(LEDGER, {coefOf: (key) => COEF[key]});
  assert.equal(out.dropped, 1);
  assert.equal(out.sales.length, 4);
  // 1行目: 1000×1.25=1250、税は 1250×10%=125
  assert.deepEqual(['partner', 'work', 'product', 'distribution_code', 'accounting_month', 'sales_on', 'amount_ex_tax', 'tax_bps', 'tax_amount', 'amount_inc_tax', 'royalty_amount_ex_tax', 'sales_count']
    .map((k) => out.sales[0][k]), ['LP0001', 'LW0001', 'LS00001', 'D004', '2025-07', '2025-07-31', 1250, 1000, 125, 1375, 750, 4]);
  // 返品: -333×1.25=-416.25 → -416（絶対値で四捨五入して符号を戻す）。税は -416×10% を0の方へ切り捨てて -41
  assert.deepEqual([out.sales[1].amount_ex_tax, out.sales[1].tax_amount, out.sales[1].amount_inc_tax, out.sales[1].sales_count], [-416, -41, -457, -1]);
  // 2社目: 係数0.6。2500→1500、税150。MG グループも置き換える
  assert.deepEqual([out.sales[2].partner, out.sales[2].work, out.sales[2].amount_ex_tax, out.sales[2].tax_amount, out.sales[2].mg_group], ['LP0002', 'LW0002', 1500, 150, 'LG0001']);
  // 税率0: 777×0.6=466.2→466、税0。商品の無い行は商品を空にする
  assert.deepEqual([out.sales[3].amount_ex_tax, out.sales[3].tax_amount, out.sales[3].product], [466, 0, '']);
  for (const s of out.sales) assert.equal(s.amount_inc_tax, s.amount_ex_tax + s.tax_amount);
  const text = JSON.stringify(out);
  for (const original of ['CL-TEST-0001', 'CL-TEST-0002', '9000000001', '9000000002', '7000001', '7000002', '555001', '試験用シアター名前', '試験用の備考の名前', 'SLIP-TEST-1']) {
    assert.equal(text.includes(original), false, `${original} が残っている`);
  }
  assert.deepEqual(out.partners.map((p) => [p.key, p.kind, p.name.endsWith('（架空）')]), [['LP0001', 'platform', true], ['LP0002', 'platform', true]]);
  assert.deepEqual(Object.keys(out.sales[0]), SALES_COLUMNS);
});

// ---------- 投入 ----------
let db, dir, fixture, result, again, catalog, catalogAgain, api, orgId, cookies;
before(async (t) => {
  dir = mkdtempSync(join(tmpdir(), 'library-demo-'));
  const out = pseudonymize(LEDGER, {coefOf: (key) => COEF[key]});
  writeFileSync(join(dir, 'library-demo-partners.csv'), toCsv(['key', 'name', 'kind', 'family'], out.partners));
  writeFileSync(join(dir, 'library-demo-works.csv'), toCsv(['key', 'title'], out.works));
  writeFileSync(join(dir, 'library-demo-products.csv'), toCsv(['key', 'work', 'distribution_code', 'channel'], out.products));
  writeFileSync(join(dir, 'library-demo-services.csv'), toCsv(['partner', 'distribution_code', 'service', 'sales_method', 'sort_order'], out.services));
  writeFileSync(join(dir, 'library-demo-sales.csv.gz'), gzipSync(toCsv(SALES_COLUMNS, out.sales)));
  fixture = loadFixture(dir);
  db = await openTestDb({t});
  result = await seedLibraryDemo(db, {fixture});
  again = await seedLibraryDemo(db, {fixture});
  catalog = await seedLibraryCatalog(db, {fixture});
  catalogAgain = await seedLibraryCatalog(db, {fixture});
  orgId = result.orgId;
  const app = createApp({db, mode: 'local'});
  const as = async (email) => {
    const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const get = async (path) => { const r = await app.request(`/api${path}`, {headers: {cookie}}); return {status: r.status, ...(await r.json())}; };
    get.raw = (path) => app.request(`/api${path}`, {headers: {cookie}});
    return get;
  };
  api = {library: await as(LIBRARY_DEMO.adminEmail), org1: await as('admin@openingnight.invalid')};
});
after(async () => { await db?.close?.(); rmSync(dir, {recursive: true, force: true}); });

test('DEMO-LIBRARY は kind=demo の組織として作られ、2回目は何も足さない', async () => {
  assert.equal((await db.get('SELECT kind FROM organizations WHERE id=?', [orgId])).kind, 'demo');
  assert.deepEqual([result.partners, result.works, result.products, result.reports, result.lines, result.unclassified], [2, 2, 2, 3, 4, 0]);
  assert.deepEqual(again, {skipped: true, orgId});
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM sale_lines WHERE org_id=?', [orgId])).n), 4);
  assert.equal((await api.library('/settings/fiscal')).setting.fiscalStartMonth, 7);
  const views = (await api.library('/sales-sheet/views')).views.map((v) => v.name).sort();
  assert.deepEqual(views, LIBRARY_SHEET_VIEWS.map((v) => v.name).sort());
});

test('同じコードの組織が本番（real）なら何も書かずに止まる', async (t) => {
  const other = await openTestDb({t});
  await other.run("INSERT INTO organizations(id,code,name,kind) VALUES(90,?,'本番の組織','real')", [LIBRARY_DEMO.orgCode]);
  await assert.rejects(seedLibraryDemo(other, {fixture}), (e) => e.code === 'real_org_refused');
  assert.equal(Number((await other.get('SELECT COUNT(*) AS n FROM works WHERE org_id=90')).n), 0);
});

test('取引先別と流通別の月別の集計が、固定データの明細の合計と一致する', async () => {
  for (const [dim, keyOf] of [['partner', (s) => s.partner], ['distribution', (s) => s.distribution_code]]) {
    const want = {};
    for (const s of fixture.sales) want[`${keyOf(s)}|${s.accounting_month}`] = (want[`${keyOf(s)}|${s.accounting_month}`] || 0) + Number(s.amount_ex_tax);
    const out = await api.library(`/sales-sheet?grain=aggregate&dims=${dim}&pivot=1&from=2025-07&to=2025-08&columns=amount_ex_tax&pageSize=100`);
    assert.equal(out.status, 200, out.error);
    const got = {};
    for (const row of out.rows) for (const [k, v] of Object.entries(row)) if (k.startsWith('m_') && v !== null) got[`${row[`dimkey_${dim}`]}|${k.slice(2)}`] = v;
    assert.deepEqual(got, want, dim);
  }
  // 手で書き下した値: 1社目の7月は 1250-416=834、2社目の8月は 1500+466=1966
  const byPartner = await api.library('/sales-sheet?grain=aggregate&dims=partner&pivot=1&from=2025-07&to=2025-08&columns=amount_ex_tax&pageSize=100');
  assert.deepEqual(byPartner.rows.map((r) => [r.dimkey_partner, r['m_2025-07'], r['m_2025-08']]).sort(), [['LP0001', 834, null], ['LP0002', null, 1966]]);
});

test('組織1からは DEMO-LIBRARY の売上が見えない', async () => {
  const out = await api.org1('/sales-sheet?grain=aggregate&dims=partner&from=2025-07&to=2025-08&columns=amount_ex_tax&pageSize=100');
  const keys = (out.rows || []).map((r) => r.dimkey_partner);
  assert.equal(keys.some((k) => String(k).startsWith('LP')), false);
});

// ---------- 番販作品一覧 ----------
// 決まり（seed-library-catalog の冒頭の文をこの試験で書き下したもの）: 解禁日＝その流通の最初の売上の月の1日、告知＝1か月前、
// 配信期限＝5年後の前日（放送は3年後の前日）。作品の番号が3の倍数（LW0001）は、通常の1か月前に独占の先行を置く
const xlsxRows = async (path) => {
  const response = await api.library.raw(path);
  assert.equal(response.status, 200);
  const sheet = decodeXlsx(new Uint8Array(await response.arrayBuffer()))[0];
  const [header, ...body] = sheet.rows;
  return {header, rows: body.map((r) => Object.fromEntries(header.map((h, n) => [h, r[n] ?? null])))};
};

test('作品情報の投入は2回目は何も足さず、窓は売上の流通のある作品にだけ入る', async () => {
  // LW0001: TVOD の通常と先行（3の倍数）・レンタル（R003）の3件、LW0002: 放送（B001）の1件
  assert.deepEqual([catalog.works, catalog.windows], [2, 4]);
  assert.deepEqual(catalogAgain, {skipped: true, orgId});
});

test('番販作品一覧は定型の88列の並びで出る', async () => {
  const {header} = await xlsxRows('/release-windows/banpan.xlsx');
  assert.equal(header.length, 88);
  assert.deepEqual([1, 2, 3, 12, 17, 24, 29, 33, 36, 42, 47, 51, 55, 57, 59, 61, 63, 67, 68, 69, 70, 71, 72, 76, 88].map((n) => header[n - 1]),
    ['品番', 'タイトル', 'フリガナ', 'PVOD先行 解禁日', 'PVOD先行 種別', 'EST先行 解禁日', 'EST通常 解禁日', '放送解禁日', 'T-VOD先行 解禁日', 'T-VOD通常 解禁日', 'S-VOD先行 解禁日',
      'S-VOD通常 解禁日', 'A-VOD解禁日', '業務用VOD解禁日', '権利期限', 'CAST（メイン）', '監督', 'INTRODUCTION\n（500文字程度）', 'INTRODUCTION\n（100文字以内）',
      'STORY\n(500文字程度)', 'STORY\n(100文字程度)', 'コピーライト', 'レーティング', '製作国', '更新日']);
});

test('番販作品一覧の窓の列は、売上の最初の月から決めた解禁日・期限・告知・価格・独占の種別になり、出どころの無い列は空のまま', async () => {
  const {rows} = await xlsxRows('/release-windows/banpan.xlsx');
  const first = rows.find((r) => r['タイトル'] === fixture.works[0].title);
  // LW0001 は TVOD（D004）が 2025-07 に初めて売れた。3の倍数なので 2025-06 に独占の先行がある。レンタル（R003）は88列に無い
  assert.deepEqual(['T-VOD通常 解禁日', 'T-VOD通常 配信期限', 'T-VOD通常 告知解禁日', 'T-VOD通常 販売予定価格(税抜)', 'T-VOD通常 視聴権利時間'].map((k) => first[k]),
    ['2025-07-01', '2030-06-30', '2025-06-01', 400, 48]);
  assert.deepEqual(['T-VOD先行 解禁日', 'T-VOD先行 配信期限', 'T-VOD先行 種別', 'TVOD先行 販売予定価格(税抜)'].map((k) => first[k]), ['2025-06-01', '2030-05-31', '独占', 500]);
  assert.deepEqual(['放送解禁日', 'EST通常 解禁日', '権利期限', '配信権', '画質/字幕・吹替'].map((k) => first[k]), [null, null, null, null, null]);
  assert.equal(first['品番'], 'LS00001');
  assert.ok(first['INTRODUCTION\n（500文字程度）'].length > first['INTRODUCTION\n（100文字以内）'].length);
  // LW0002 は放送（B001）が 2025-08 に初めて売れた。放送は3年後の前日まで
  const second = rows.find((r) => r['タイトル'] === fixture.works[1].title);
  assert.deepEqual(['放送解禁日', '放送期限', '放送告知解禁日'].map((k) => second[k]), ['2025-08-01', '2028-07-31', '2025-07-01']);
});

test('組織1の番販作品一覧に DEMO-LIBRARY の作品は出ない', async () => {
  const response = await api.org1.raw('/release-windows/banpan.xlsx');
  assert.equal(response.status, 200);
  const [, ...body] = decodeXlsx(new Uint8Array(await response.arrayBuffer()))[0].rows;
  assert.equal(body.some((r) => String(r[1] ?? '').includes('（架空）') && fixture.works.some((w) => w.title === r[1])), false);
});

// ---------- staging（既存のデモの組織 DEMO-SALES への追記）の SQL ----------
// staging と同じく、先に既存の売上デモ（DEMO-SALES）を入れ、窓の種別と売上集計シートの列を受け口で採用してから、生成した SQL を1文ずつ当てる。
// 当てたあと、DEMO-SALES の中で LW・LP の行の集計と番販作品一覧が、DEMO-LIBRARY に入れた結果と同じになることを確かめる
test('staging 用の SQL は DEMO-SALES に追記し、集計と番販作品一覧が DEMO-LIBRARY と同じになり、2回目は止めで何も書かない', async (t) => {
  const {seedSalesDemo, SALES_DEMO} = await import('../scripts/seed-sales-demo.mjs');
  const {librarySql, readMaster, STAGING_TARGET} = await import('../scripts/library-demo/library-staging-sql.mjs');
  const target = await openTestDb({t});
  await seedSalesDemo(target);
  const app = createApp({db: target, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, payload) => {
    const r = await app.request(`/api${path}`, {method, headers: {cookie, 'content-type': 'application/json'}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    return {status: r.status, response: r, ...(r.headers.get('content-type')?.includes('json') ? await r.json() : {})};
  };
  const {statements, counts} = librarySql(fixture, await readMaster(target));
  // 採用の前に当てると、先頭の止めで何も書かない
  await assert.rejects(async () => { for (const sql of statements) await target.run(sql); });
  assert.equal(Number((await target.get("SELECT COUNT(*) AS n FROM works WHERE code LIKE 'LW%'")).n), 0);
  for (const sql of ['DROP TABLE IF EXISTS lib_ctx;']) await target.run(sql);
  assert.equal((await call('POST', '/release-window-types/adopt', {reason: '試験'})).status, 201);
  assert.equal((await call('POST', '/sales-sheet/columns/adopt', {reason: '試験'})).status < 300, true);
  for (const sql of statements) await target.run(sql);
  assert.deepEqual([counts.works, counts.sales, counts.windows], [2, 4, 4]);
  const org = (await target.get('SELECT id FROM organizations WHERE code=?', [STAGING_TARGET.orgCode])).id;
  assert.equal(Number((await target.get("SELECT COUNT(*) AS n FROM works WHERE org_id=? AND code LIKE 'LW%'", [org])).n), 2);
  // 集計: DEMO-SALES の LP の取引先の月別が、DEMO-LIBRARY の受け口の結果と同じ
  const pick = (rows) => rows.filter((r) => String(r.dimkey_partner).startsWith('LP')).map((r) => [r.dimkey_partner, r['m_2025-07'] ?? null, r['m_2025-08'] ?? null]).sort();
  const staged = await call('GET', '/sales-sheet?grain=aggregate&dims=partner&pivot=1&from=2025-07&to=2025-08&columns=amount_ex_tax&pageSize=100');
  const library = await api.library('/sales-sheet?grain=aggregate&dims=partner&pivot=1&from=2025-07&to=2025-08&columns=amount_ex_tax&pageSize=100');
  assert.deepEqual(pick(staged.rows), pick(library.rows));
  // 番販作品一覧: LW の行の全88列が同じ（更新日は当てた日なので除く）
  const sheet = async (get) => {
    const r = await get('/release-windows/banpan.xlsx');
    const [header, ...body] = decodeXlsx(new Uint8Array(await r.arrayBuffer()))[0].rows;
    return body.filter((row) => fixture.works.some((w) => w.title === row[1])).map((row) => header.map((h, n) => (h === '更新日' ? null : row[n] ?? null))).sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  };
  assert.deepEqual(await sheet((path) => app.request(`/api${path}`, {headers: {cookie}})), await sheet(api.library.raw));
  // 2回目は先頭の止めで何も書かない
  for (const sql of ['DROP TABLE IF EXISTS lib_ctx;']) await target.run(sql);
  await assert.rejects(async () => { for (const sql of statements) await target.run(sql); });
  assert.equal(Number((await target.get("SELECT COUNT(*) AS n FROM sale_lines s JOIN report_imports r ON r.org_id=s.org_id AND r.id=s.report_id WHERE r.report_key LIKE 'LIB-%'")).n), 4);
});

test('年度の売上推移の流通区分別は、固定データの明細を流通IDの頭の文字で束ねた合計と一致する', async () => {
  const {distributionFamily} = await import('../src/reports/annual-sales-model.mjs');
  const want = {};
  for (const s of fixture.sales) {
    if (s.accounting_month < '2025-07' || s.accounting_month > '2025-08') continue;
    const key = distributionFamily(s.distribution_code).key;
    want[key] = (want[key] || 0) + Number(s.amount_ex_tax);
  }
  const out = await api.library('/reports/annual-sales?from=2025-07&to=2025-08&tax=ex&axis=family');
  assert.equal(out.status, 200, out.error);
  // 固定データ: 7月は配信（D004）の 1250-416=834、8月は放送（B001）の 1500 とビデオ（R003 レンタル）の 466
  assert.deepEqual(Object.fromEntries(out.rows.map((r) => [r.keys[0], r.total])), want);
  assert.deepEqual(want, {digital: 834, broadcast: 1500, video: 466});
});

// 流通ID R007（レンタル・納品。2026-11-27 代表の判断で流通マスタに足した）の売上は流通の分類が付き、年度の売上推移でビデオに入る。
// 定義の分からない H007 は流通マスタに無いので、分類を付けない（未分類）のまま残る。
// R007 を同じ報告の先頭の行（配信 D004）の後ろに置くので、分類が無ければ報告の種類（配信）で数えられ、ビデオに入らない
test('R007 の売上は流通マスタで分類されて年度の売上推移のビデオに入り、H007 だけが未分類で残る', async (t) => {
  const local = mkdtempSync(join(tmpdir(), 'library-demo-r007-'));
  t.after(() => rmSync(local, {recursive: true, force: true}));
  const ledger = [
    ledgerRow({}),
    ledgerRow({'流通ID': 'R007', '計上金額（税別）': '300', '消費税額': '30', '計上金額（消費税込）': '330'}),
    ledgerRow({'流通ID': 'H007', '計上金額（税別）': '50', '消費税額': '5', '計上金額（消費税込）': '55'}),
  ];
  const out = pseudonymize(ledger, {coefOf: () => 1});
  writeFileSync(join(local, 'library-demo-partners.csv'), toCsv(['key', 'name', 'kind', 'family'], out.partners));
  writeFileSync(join(local, 'library-demo-works.csv'), toCsv(['key', 'title'], out.works));
  writeFileSync(join(local, 'library-demo-products.csv'), toCsv(['key', 'work', 'distribution_code', 'channel'], out.products));
  writeFileSync(join(local, 'library-demo-services.csv'), toCsv(['partner', 'distribution_code', 'service', 'sales_method', 'sort_order'], out.services));
  writeFileSync(join(local, 'library-demo-sales.csv.gz'), gzipSync(toCsv(SALES_COLUMNS, out.sales)));
  const localDb = await openTestDb({t});
  assert.deepEqual({...(await localDb.get("SELECT t.family, t.sort_order, m.distribution_name, m.transaction_method, m.sales_type FROM distribution_types t JOIN distribution_master m ON m.code=t.code WHERE t.code='R007'"))},
    {family: 'unverified', sort_order: 140, distribution_name: 'レンタル', transaction_method: '納品', sales_type: 'レンタル_納品'});
  assert.equal(await localDb.get("SELECT code FROM distribution_master WHERE code='H007'"), null);
  const seeded = await seedLibraryDemo(localDb, {fixture: loadFixture(local)});
  assert.deepEqual([seeded.lines, seeded.unclassified], [3, 1]);
  const classified = await localDb.all('SELECT s.description, d.distribution_code FROM sale_lines s LEFT JOIN sale_distribution_versions d ON d.org_id=s.org_id AND d.sale_id=s.id WHERE s.org_id=? ORDER BY s.amount_ex_tax', [seeded.orgId]);
  assert.deepEqual(classified.map((r) => [r.description, r.distribution_code]), [['未分類（流通ID H007）', null], ['レンタル レンタル_納品', 'R007'], [classified[2].description, 'D004']]);
  const app = createApp({db: localDb, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: LIBRARY_DEMO.adminEmail})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const res = await app.request('/api/reports/annual-sales?from=2025-07&to=2025-08&tax=ex&axis=family', {headers: {cookie}});
  const body = await res.json();
  assert.equal(res.status, 200, body.error);
  // 手で書き下した値: ビデオは R007 の 300 だけ。配信は D004 の 1000 と、報告の種類で数えた未分類の H007 の 50
  assert.deepEqual(Object.fromEntries(body.rows.map((r) => [r.keys[0], r.total])), {digital: 1050, video: 300});
});
