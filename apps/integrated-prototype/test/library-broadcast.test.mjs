// 放送の売上とウィンドウ（作品×放送局）の一覧と、その中身を作る seed-library-broadcast の試験。
// 小さな架空の固定データ（この試験で書いた8行）から、seed の冒頭の決まりを手で当てた値を期待値にする（seed と一覧の実装は読まずに書き下した）。
// ・seed: 契約・取引先別リスト・放送枠・実放送・紐付けの数、2回目は何も足さない、本番の組織（real）なら何も書かない
// ・一覧: 年度の行・各列・合計・状態、年度の外の契約は出ない、契約の無い放送枠は作品×局の行になる、Excel に同じ値が出る
// ・権限: 制作担当と財務権限の無い編集担当は 403、組織1からは DEMO-LIBRARY の行が見えない
// ・枠なし: 放送枠に紐付いていない放送の売上（最新の流通分類が放送の B001・B002）は作品×局の「枠なし」の1行。放送でない売上・無効の報告は数えない。
//   年度の合計は 紐付けた売上＋枠なし。ほかの組織の枠なしの行は見えない（試験の最後で売上を足すので、ほかの試験より後に置く）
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
import {seedLibraryBroadcast} from '../scripts/library-demo/seed-library-broadcast.mjs';
import {ledgerSheet} from '../src/broadcast/broadcast-ledger-model.mjs';
import {encodeReportXlsx} from '../src/xlsx-report.mjs';
import {decodeXlsx} from '../src/xlsx.mjs';

const PARTNERS = [{key: 'LP0001', name: 'あおば放送（架空）', kind: 'platform', family: 'broadcast'}, {key: 'LP0002', name: 'かもめ放送（架空）', kind: 'platform', family: 'broadcast'}];
const WORKS = [{key: 'LW0001', title: '試験の航路（架空）'}, {key: 'LW0002', title: '試験の灯台（架空）'}];
const PRODUCTS = [
  {key: 'LS00001', work: 'LW0001', distribution_code: 'B001', channel: 'broadcast'}, {key: 'LS00002', work: 'LW0001', distribution_code: 'B002', channel: 'broadcast'},
  {key: 'LS00003', work: 'LW0002', distribution_code: 'B001', channel: 'broadcast'}, {key: 'LS00004', work: 'LW0002', distribution_code: 'D004', channel: 'digital'},
];
const sale = (row, month, work, product, partner, code, amount, flat = {}) => ({
  row, accounting_month: month, sales_on: `${month}-28`, royalty_month: month, work, product, partner, distribution_code: code, mg_group: '',
  amount_ex_tax: amount, tax_bps: 1000, tax_amount: amount / 10, amount_inc_tax: amount + amount / 10, royalty_amount_ex_tax: amount, sales_count: '', view_count: '', admissions: '',
  flat_amount_ex_tax: flat.amount ?? '', flat_start_on: flat.start ?? '', flat_end_on: flat.end ?? '', mg_amount_ex_tax: '', mg_start_on: '', mg_end_on: '', rate_bps: '',
});
const SALES = [
  sale(1, '2025-05', 'LW0001', 'LS00001', 'LP0001', 'B001', 300000, {amount: 300000, start: '2025-05-01', end: '2025-07-31'}),
  sale(2, '2025-06', 'LW0001', 'LS00002', 'LP0002', 'B002', 1000),
  sale(3, '2025-07', 'LW0001', 'LS00002', 'LP0002', 'B002', 2000),
  sale(4, '2025-07', 'LW0001', 'LS00002', 'LP0002', 'B002', 500),
  sale(5, '2025-09', 'LW0001', 'LS00002', 'LP0002', 'B002', 700), // 8月が空くので別の契約
  sale(6, '2026-05', 'LW0002', 'LS00003', 'LP0001', 'B001', 120000, {amount: 120000, start: '2026-06-01', end: '2026-08-31'}), // 売上の月が契約期間の外
  sale(7, '2025-08', 'LW0002', 'LS00004', 'LP0002', 'D004', 990), // 放送でない売上は数えない
  sale(8, '2025-06', 'LW0002', 'LS00003', 'LP0001', 'B001', 80000, {amount: 80000, start: '2025-06-01', end: '2025-09-31'}), // 暦に無い終了日
];

let db, dir, fixture, seeded, again, api;
before(async (t) => {
  dir = mkdtempSync(join(tmpdir(), 'library-broadcast-'));
  writeFileSync(join(dir, 'library-demo-partners.csv'), toCsv(['key', 'name', 'kind', 'family'], PARTNERS));
  writeFileSync(join(dir, 'library-demo-works.csv'), toCsv(['key', 'title'], WORKS));
  writeFileSync(join(dir, 'library-demo-products.csv'), toCsv(['key', 'work', 'distribution_code', 'channel'], PRODUCTS));
  writeFileSync(join(dir, 'library-demo-services.csv'), toCsv(['partner', 'distribution_code', 'service', 'sales_method', 'sort_order'], []));
  writeFileSync(join(dir, 'library-demo-sales.csv.gz'), gzipSync(toCsv(SALES_COLUMNS, SALES)));
  fixture = loadFixture(dir);
  db = await openTestDb({t});
  await seedLibraryDemo(db, {fixture});
  await seedLibraryCatalog(db, {fixture});
  seeded = await seedLibraryBroadcast(db, {fixture});
  again = await seedLibraryBroadcast(db, {fixture});
  const app = createApp({db, mode: 'local'});
  const as = async (email) => {
    const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
    assert.equal(login.status, 200, email);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const call = async (path, init = {}) => {
      const r = await app.request(`/api${path}`, {...init, headers: {cookie, 'content-type': 'application/json', ...(init.headers || {})}});
      return {status: r.status, ...(await r.json())};
    };
    return call;
  };
  const orgId = seeded.orgId;
  for (const [email, role] of [['library-production@openingnight.invalid', 'production'], ['library-editor@openingnight.invalid', 'editor']]) {
    await db.run('INSERT INTO users(email,display_name) VALUES(?,?)', [email, `試験の${role}`]);
    await db.run('INSERT INTO memberships(org_id,user_id,role) SELECT ?,id,? FROM users WHERE email=?', [orgId, role, email]);
  }
  api = {library: await as(LIBRARY_DEMO.adminEmail), org1: await as('admin@openingnight.invalid'),
    production: await as('library-production@openingnight.invalid'), editor: await as('library-editor@openingnight.invalid')};
});
after(async () => { await db?.close?.(); rmSync(dir, {recursive: true, force: true}); });

const FY2025 = '/broadcast/ledger?from=2025-05&to=2026-04&asOf=2025-08-15';
const pick = (row) => [row.work_code, row.partner_name, row.contract_code, row.window_start, row.window_end, row.window_announce, row.contract_start, row.contract_end,
  row.licensed_runs, row.planned_runs, row.aired_runs, row.last_aired_on, row.contract_amount, row.sales_total, row.year_total, row.status];

test('seed は契約5・リスト2・放送枠6・実放送1・紐付け7を作り、2回目は何も足さない', async () => {
  assert.deepEqual([seeded.contracts, seeded.lists, seeded.slots, seeded.airings, seeded.links], [5, 2, 6, 1, 7]);
  assert.deepEqual(again, {skipped: true, orgId: seeded.orgId});
  const n = async (sql) => Number((await db.get(sql, [seeded.orgId])).n);
  assert.equal(await n("SELECT COUNT(*) AS n FROM sales_agreements WHERE org_id=? AND contract_code LIKE 'LBC-%'"), 5);
  assert.equal(await n('SELECT COUNT(*) AS n FROM broadcast_sale_links WHERE org_id=?'), 7);
  assert.equal(await n('SELECT COUNT(*) AS n FROM broadcast_entry_term_versions WHERE org_id=?'), 5);
  // 放送枠はすべて確定まで進んでいる
  assert.equal(await n(`SELECT COUNT(*) AS n FROM broadcast_slot_versions v WHERE v.org_id=? AND v.status='confirmed'
    AND v.revision=(SELECT MAX(z.revision) FROM broadcast_slot_versions z WHERE z.org_id=v.org_id AND z.slot_id=v.slot_id)`), 6);
});

test('同じコードの組織が本番（real）なら seed は何も書かずに止まる', async (t) => {
  const other = await openTestDb({t});
  await other.run("INSERT INTO organizations(id,code,name,kind) VALUES(90,?,'本番の組織','real')", [LIBRARY_DEMO.orgCode]);
  await assert.rejects(seedLibraryBroadcast(other, {fixture}), (e) => e.code === 'real_org_refused');
  assert.equal(Number((await other.get('SELECT COUNT(*) AS n FROM sales_agreements WHERE org_id=90')).n), 0);
});

test('2025年度（5月〜翌4月）の一覧は、年度に重なる4契約を作品・局・開始日の順に並べ、各列が決まりどおりになる', async () => {
  const out = await api.library(FY2025);
  assert.equal(out.status, 200, out.error);
  assert.deepEqual(out.months, ['2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04']);
  // 放送ウィンドウ: その作品の放送の売上の最初の月の1日が解禁、3年後の前日が期限、1か月前が告知解禁（seed-library-catalog の決まり）
  assert.deepEqual(out.rows.map(pick), [
    // 契約1（FLAT）: 許諾 2+(1 mod 3)=3、枠1つなので予定も3、実放送は n mod 5=1 で 5/1 に min(3, 1+1)=2回
    ['LW0001', 'あおば放送（架空）', 'LBC-0001', '2025-05-01', '2028-04-30', '2025-04-01', '2025-05-01', '2025-07-31', 3, 3, 2, '2025-05-01', 300000, 300000, 300000, 'expired'],
    // 契約2（RS・6〜7月）: 許諾は月2つ×2=4、予定は枠ごとに 1+(2 mod 2)=1 が2枠。契約額は未確認
    ['LW0001', 'かもめ放送（架空）', 'LBC-0002', '2025-05-01', '2028-04-30', '2025-04-01', '2025-06-01', '2025-07-31', 4, 2, 0, null, null, 3500, 3500, 'expired'],
    // 契約3（RS・9月）: 8月が空くので別の契約。許諾 1×2=2、予定 1+(3 mod 2)=2。基準日 8/15 より後に始まる
    ['LW0001', 'かもめ放送（架空）', 'LBC-0003', '2025-05-01', '2028-04-30', '2025-04-01', '2025-09-01', '2025-09-30', 2, 2, 0, null, null, 700, 700, 'before'],
    // 契約4（FLAT・終了日が暦に無い）: 終了日は未確認なので、始まっていれば期間中。許諾 2+(4 mod 3)=3
    ['LW0002', 'あおば放送（架空）', 'LBC-0004', '2025-06-01', '2028-05-31', '2025-05-01', '2025-06-01', null, 3, 3, 0, null, 80000, 80000, 80000, 'active'],
  ]);
  assert.deepEqual(out.rows.map((r) => r.months), [
    [300000, null, null, null, null, null, null, null, null, null, null, null],
    [null, 1000, 2500, null, null, null, null, null, null, null, null, null],
    [null, null, null, null, 700, null, null, null, null, null, null, null],
    [null, 80000, null, null, null, null, null, null, null, null, null, null],
  ]);
  assert.deepEqual(out.counts, {before: 1, active: 1, expired: 2, unknown: 0, no_slot: 0});
  assert.deepEqual(out.totals, {contract_amount: 380000, contract_amount_unknown: 2, sales_total: 384200,
    months: [300000, 81000, 2500, 0, 700, 0, 0, 0, 0, 0, 0, 0], year_total: 384200, aired_runs: 2});
});

test('年度の外の契約は出ず、売上の月が契約期間の外でもその月の枠で数える', async () => {
  const out = await api.library('/broadcast/ledger?from=2026-05&to=2027-04&asOf=2025-08-15');
  assert.equal(out.status, 200, out.error);
  // 契約5（2026-06〜08）の売上は2026-05。許諾 2+(5 mod 3)=4、予定4。契約4は終了日が未確認なので年度に重なり、売上の無い行で出る
  assert.deepEqual(out.rows.map(pick), [
    ['LW0002', 'あおば放送（架空）', 'LBC-0004', '2025-06-01', '2028-05-31', '2025-05-01', '2025-06-01', null, 3, 3, 0, null, 80000, 80000, 0, 'active'],
    ['LW0002', 'あおば放送（架空）', 'LBC-0005', '2025-06-01', '2028-05-31', '2025-05-01', '2026-06-01', '2026-08-31', 4, 4, 0, null, 120000, 120000, 120000, 'before'],
  ]);
  assert.equal(out.rows[1].months[0], 120000);
  // 1か月だけの期間: 5月は契約1だけ（契約4は6月から）。6月は契約1・2・4で、基準日を後ろへずらしても終了日が未確認の契約4は期間中のまま
  const may = await api.library('/broadcast/ledger?from=2025-05&to=2025-05&asOf=2026-09-01');
  assert.deepEqual(may.rows.map((r) => [r.contract_code, r.status, r.months.length]), [['LBC-0001', 'expired', 1]]);
  const june = await api.library('/broadcast/ledger?from=2025-06&to=2025-06&asOf=2026-09-01');
  assert.deepEqual(june.rows.map((r) => [r.contract_code, r.status, r.months]), [['LBC-0001', 'expired', [null]], ['LBC-0002', 'expired', [1000]], ['LBC-0004', 'active', [80000]]]);
});

test('期間の誤りは 400 で、何が違うかを返す', async () => {
  assert.deepEqual([(await api.library('/broadcast/ledger?from=2025-05&to=2026-05')).status, (await api.library('/broadcast/ledger?from=2025-05&to=2026-05')).error],
    [400, '期間は12か月までです']);
  assert.equal((await api.library('/broadcast/ledger?from=2025-06&to=2025-05')).error, '期間の終わりは始まり以降の月にしてください');
  assert.equal((await api.library('/broadcast/ledger?from=2025-5&to=2025-06')).status, 400);
  assert.equal((await api.library('/broadcast/ledger?from=2025-05&to=2025-06&asOf=2025-02-30')).status, 400);
});

test('制作担当と財務権限の無い編集担当は 403、組織1からは DEMO-LIBRARY の行が見えない', async () => {
  const production = await api.production(FY2025);
  assert.deepEqual([production.status, production.rows], [403, undefined]);
  const editor = await api.editor(FY2025);
  assert.deepEqual([editor.status, editor.rows], [403, undefined]);
  const org1 = await api.org1(FY2025);
  assert.equal(org1.status, 200, org1.error);
  assert.equal(org1.rows.some((r) => String(r.work_code).startsWith('LW')), false);
});

test('Excel は画面と同じ行・合計を出し、未確認の値だけを空欄にする', async () => {
  const out = await api.library(FY2025);
  const bytes = encodeReportXlsx({sheets: [ledgerSheet(out, {title: '放送の売上とウィンドウ', conditions: [['年度', '2025年度']]})]});
  const rows = decodeXlsx(bytes)[0].rows;
  const head = rows.findIndex((r) => r[0] === '作品コード');
  assert.deepEqual(rows[head].slice(0, 18), ['作品コード', '作品', '放送局', '状態', '放送枠', '放送解禁日', '放送期限', '告知解禁日', '契約コード', '契約開始', '契約終了',
    '許諾回数', '予定回数', '放送回数', '最終放送日', '契約額（税抜）', '売上合計（税抜）', '2025年5月']);
  assert.equal(rows[head].at(-1), '年度の合計');
  const second = rows[head + 2];
  // 契約額（未確認）は空欄のまま。売上の無い月は 0、実放送の無い行の最終放送日は「—」
  assert.deepEqual([second[0], second[2], second[3], second[4], second[8], second[14], second[15] ?? null, second[16], second[17], second[18], second[19], second.at(-1)],
    ['LW0001', 'かもめ放送（架空）', '期間終了', 'あり', 'LBC-0002', '—', null, 3500, 0, 1000, 2500, 3500]);
  const total = rows.find((r) => r[0] === '合計');
  assert.deepEqual([total[15], total[16], total[17], total[18], total.at(-1)], [380000, 384200, 300000, 81000, 384200]);
});

test('契約の無い放送枠は作品×局の1行になり、契約期間・契約額は空欄で状態は未確認', async () => {
  const works = new Map((await db.all('SELECT id,code FROM works WHERE org_id=?', [seeded.orgId])).map((w) => [w.code, w.id]));
  const partner = await db.get("SELECT id FROM partners WHERE org_id=? AND code='LP0002'", [seeded.orgId]);
  const created = await api.library('/broadcast/slots', {method: 'POST', body: JSON.stringify({workId: works.get('LW0002'), broadcastMonth: '2025-10', stationName: 'かもめ放送（架空）',
    customerPartnerId: partner.id, periodFrom: '2025-10-01', periodTo: '2025-10-31', plannedRuns: 2})});
  assert.equal(created.status, 201, created.error);
  const out = await api.library(FY2025);
  const row = out.rows.find((r) => r.contract_code === null);
  assert.deepEqual(pick(row), ['LW0002', 'かもめ放送（架空）', null, '2025-06-01', '2028-05-31', '2025-05-01', null, null, null, 2, 0, null, null, 0, 0, 'unknown']);
  assert.equal(out.rows.length, 5);
  assert.equal(out.rows.at(-1).key, row.key);
  assert.deepEqual(out.counts, {before: 1, active: 1, expired: 2, unknown: 1, no_slot: 0});
});

// 売上を1行ずつ足す（報告・明細・流通の分類。放送枠には紐付けない）。status は報告の状態
async function addSale(orgId, {workCode, partnerCode, month, code, amount, status = 'active'}) {
  const work = await db.get('SELECT id,project_id FROM works WHERE org_id=? AND code=?', [orgId, workCode]);
  const partner = await db.get('SELECT id FROM partners WHERE org_id=? AND code=?', [orgId, partnerCode]);
  const user = await db.get("SELECT user_id FROM memberships WHERE org_id=? AND role='admin' ORDER BY user_id LIMIT 1", [orgId]);
  const key = `TEST-UNLINKED-${workCode}-${partnerCode}-${month}-${code}-${status}`;
  const report = await db.get(`INSERT INTO report_imports(org_id,work_id,partner_id,report_key,kind,period_from,period_to,accounting_month,raw_text,content_hash,status,created_by)
    VALUES(?,?,?,?,'broadcast',?,?,?,'試験',?,?,?) RETURNING id`, [orgId, work.id, partner.id, key, `${month}-01`, `${month}-28`, month, key, status, user.user_id]);
  const line = await db.get(`INSERT INTO sale_lines(org_id,project_id,work_id,report_id,partner_id,sales_period_from,sales_period_to,accounting_month,description,amount_ex_tax,tax_amount,amount_inc_tax)
    VALUES(?,?,?,?,?,?,?,?,'試験の放送の売上（架空）',?,?,?) RETURNING id`, [orgId, work.project_id, work.id, report.id, partner.id, `${month}-01`, `${month}-28`, month, amount, amount / 10, amount + amount / 10]);
  await db.run(`INSERT INTO sale_distribution_versions(org_id,sale_id,version_no,distribution_code,territory,service_name,settlement_method,reason,created_by)
    VALUES(?,?,1,?,'国内','','unverified','試験',?)`, [orgId, line.id, code, user.user_id]);
}

test('放送枠に紐付いていない放送の売上は作品×局の「枠なし」の行になり、年度の合計は紐付けた売上と枠なしの和になる', async () => {
  const orgId = seeded.orgId;
  await addSale(orgId, {workCode: 'LW0002', partnerCode: 'LP0002', month: '2025-10', code: 'B002', amount: 4000});
  await addSale(orgId, {workCode: 'LW0002', partnerCode: 'LP0002', month: '2025-11', code: 'B002', amount: 600});
  await addSale(orgId, {workCode: 'LW0002', partnerCode: 'LP0002', month: '2026-05', code: 'B002', amount: 50}); // 年度の外（売上合計には入る）
  await addSale(orgId, {workCode: 'LW0002', partnerCode: 'LP0002', month: '2025-12', code: 'B002', amount: 9990, status: 'void'}); // 無効の報告は数えない
  await addSale(orgId, {workCode: 'LW0002', partnerCode: 'LP0002', month: '2025-12', code: 'D004', amount: 8000}); // 放送でない売上は数えない
  await addSale(orgId, {workCode: 'LW0001', partnerCode: 'LP0001', month: '2026-03', code: 'B001', amount: 7000});
  await addSale(1, {workCode: 'WRK-DEMO', partnerCode: 'PT-CINEMA', month: '2025-07', code: 'B001', amount: 5000}); // 組織1の枠なし

  const out = await api.library(FY2025);
  assert.equal(out.status, 200, out.error);
  // 枠・契約の行5（前の試験の契約の無い放送枠を含む）のあとに、枠なしの2行が作品・局の順で並ぶ
  assert.deepEqual(out.rows.map((r) => [r.work_code, r.partner_name, r.no_slot]), [
    ['LW0001', 'あおば放送（架空）', false], ['LW0001', 'かもめ放送（架空）', false], ['LW0001', 'かもめ放送（架空）', false],
    ['LW0002', 'あおば放送（架空）', false], ['LW0002', 'かもめ放送（架空）', false],
    ['LW0001', 'あおば放送（架空）', true], ['LW0002', 'かもめ放送（架空）', true],
  ]);
  const noSlot = out.rows.filter((r) => r.no_slot);
  // 放送ウィンドウは作品のもの。契約・許諾・予定・放送の回数・契約額は未確認（空欄）。売上合計は期間を問わず 4000+600+50
  assert.deepEqual(noSlot.map(pick), [
    ['LW0001', 'あおば放送（架空）', null, '2025-05-01', '2028-04-30', '2025-04-01', null, null, null, null, null, null, null, 7000, 7000, 'unknown'],
    ['LW0002', 'かもめ放送（架空）', null, '2025-06-01', '2028-05-31', '2025-05-01', null, null, null, null, null, null, null, 4650, 4600, 'unknown'],
  ]);
  assert.deepEqual(noSlot.map((r) => r.months), [
    [null, null, null, null, null, null, null, null, null, null, 7000, null],
    [null, null, null, null, null, 4000, 600, null, null, null, null, null],
  ]);
  assert.deepEqual(out.counts, {before: 1, active: 1, expired: 2, unknown: 3, no_slot: 2});
  // 紐付けた売上 384200 ＋ 枠なし 7000＋4600。契約額の未確認は LBC-0002・LBC-0003・契約の無い放送枠・枠なし2行の5
  assert.deepEqual(out.totals, {contract_amount: 380000, contract_amount_unknown: 5, sales_total: 395850,
    months: [300000, 81000, 2500, 0, 700, 4000, 600, 0, 0, 0, 7000, 0], year_total: 395800, aired_runs: 2});

  // 次の年度は 2026-05 の 50 だけの枠なしの行
  const next = await api.library('/broadcast/ledger?from=2026-05&to=2027-04&asOf=2025-08-15');
  assert.deepEqual(next.rows.filter((r) => r.no_slot).map((r) => [r.work_code, r.partner_name, r.months[0], r.year_total]), [['LW0002', 'かもめ放送（架空）', 50, 50]]);

  // Excel にも同じ行が「枠なし」で出て、合計の行は画面の年度の合計と同じ
  const bytes = encodeReportXlsx({sheets: [ledgerSheet(out, {title: '放送の売上とウィンドウ'})]});
  const rows = decodeXlsx(bytes)[0].rows;
  const last = rows.filter((r) => r[4] === '枠なし');
  assert.deepEqual(last.map((r) => [r[0], r[2], r[3], r[8] ?? null, r[12] ?? null, r[13] ?? null, r[16], r.at(-1)]),
    [['LW0001', 'あおば放送（架空）', '未確認', null, null, null, 7000, 7000], ['LW0002', 'かもめ放送（架空）', '未確認', null, null, null, 4650, 4600]]);
  assert.equal(rows.find((r) => r[0] === '合計').at(-1), 395800);

  // 組織1は自分の枠なしの行だけが見え、DEMO-LIBRARY の枠なしは見えない。DEMO-LIBRARY からも組織1の行は見えない
  const org1 = await api.org1(FY2025);
  assert.equal(org1.status, 200, org1.error);
  assert.deepEqual(org1.rows.filter((r) => r.no_slot).map((r) => [r.work_code, r.partner_name, r.year_total]), [['WRK-DEMO', '架空シネマ', 5000]]);
  assert.equal(out.rows.some((r) => r.work_code === 'WRK-DEMO'), false);
  // 制作担当・財務権限の無い編集担当は枠なしの行も含めて見えない
  assert.deepEqual([(await api.production(FY2025)).status, (await api.editor(FY2025)).status], [403, 403]);
});
