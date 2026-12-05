// 受託制作のお金の架空データ（scripts/seed-contract-production-demo.mjs の seedContractProductionMoneyDemo。seed-all-demo の節 contract-production）の試験
// （会社ルートの plans/2026-11-30-demo-real-parity.md。verify の project-money・remainder-terms・remainder-amounts をデモの組織で試せるようにする）。
// ・デモの組織 DEMO-SALES に型「受託制作」の案件 FICT-DEMO-CP1・CP2 が入り、デモ管理者の受け口の読みで、
//   CP1 は残金 120万円・行き先 会社 72万円・個人 48万円・会社に残る 178万円（条件の版1は未確認）、CP2 は未確認 1行のカード・残金 500万円（見込み）・条件の版なし（取り分 未入力で行き先は出せない）
// ・2回目は何も書かない。原本を書かない。組織 DEMO-SALES が無い DB では何も書かずに skipped。組織1には何も書かない
// ON_TEST_DB=pg で同じ試験が PostgreSQL（PGlite）で流れる。数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {seedSalesDemo, SALES_DEMO} from '../scripts/seed-sales-demo.mjs';
import {CONTRACT_PRODUCTION_DEMO, CONTRACT_PRODUCTION_ORIGINAL, CONTRACT_PRODUCTION_PAYOUT, fictionalContractPdf, seedContractProductionMoneyDemo, seedContractProductionOriginalDemo,
  seedContractProductionPayoutDemo} from '../scripts/seed-contract-production-demo.mjs';
import {tableCounts} from '../scripts/seed-all-demo.mjs';

async function reader(db) {
  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  return async (path) => {
    const response = await app.request(`/api${path}`, {headers: {cookie}});
    assert.equal(response.status, 200, path);
    return response.json();
  };
}

test('デモの組織に受託制作の案件2つが入り、お金の1枚・条件・取り分の額が読め、2回目は何も書かない', async (t) => {
  const db = await openTestDb({t});
  await seedSalesDemo(db, {});
  const org = await db.get('SELECT id FROM organizations WHERE code=?', [SALES_DEMO.orgCode]);
  const homeProjects = Number((await db.get('SELECT COUNT(*) AS n FROM projects WHERE org_id=1')).n);
  const documents = (await tableCounts(db)).source_documents;

  const first = await seedContractProductionMoneyDemo(db);
  assert.deepEqual([first.skipped, first.projects.map((p) => p.code), first.newProjects, first.partners, first.contracts, first.budgets, first.lines, first.checks, first.terms],
    [false, ['FICT-DEMO-CP1', 'FICT-DEMO-CP2'], 2, 2, 2, 2, 4, 3, 1]);
  const rows = await db.all("SELECT org_id, project_type FROM projects WHERE code IN ('FICT-DEMO-CP1','FICT-DEMO-CP2') ORDER BY code");
  assert.deepEqual(rows.map((r) => [Number(r.org_id), r.project_type]), [[Number(org.id), 'contract_production'], [Number(org.id), 'contract_production']]);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM projects WHERE org_id=1')).n), homeProjects, '組織1には書かない');
  assert.equal((await tableCounts(db)).source_documents, documents, '原本を書かない');

  const read = await reader(db);
  const [cp1, cp2] = first.projects;
  const money1 = await read(`/expenses/projects/${cp1.projectId}/money`);
  assert.equal(money1.project.contractProduction, true);
  assert.deepEqual([money1.remainder.yen, money1.amounts.state, money1.amounts.destinations.map((d) => [d.kind, d.yen]), money1.amounts.keep.yen, money1.amounts.keep.grossYen],
    [1200000, 'ready', [['company', 720000], ['person', 480000]], 1780000, 1780000]);
  assert.deepEqual(money1.stops.map((s) => s.kind), []);
  const terms1 = await read(`/expenses/projects/${cp1.projectId}/remainder-terms`);
  assert.deepEqual([terms1.latestVersionNo, terms1.current.contractChecked, terms1.canWrite, terms1.contract.markupBps, terms1.contract.feeYen], [1, false, true, 800, 760000]);

  const money2 = await read(`/expenses/projects/${cp2.projectId}/money`);
  assert.deepEqual(money2.stops.map((s) => [s.kind, s.count]), [['unconfirmed', 1]]);
  assert.deepEqual([money2.remainder.yen, money2.remainder.ownShare.state, money2.amounts.state, money2.amounts.missing], [5000000, 'unentered', 'unavailable', ['own_share']]);
  assert.deepEqual(money2.chain.map((c) => [c.key, c.state]), [['budget', 'done'], ['actual', 'done'], ['confirm', 'stop'], ['alloc', 'stop'], ['hand', 'todo']]);
  const terms2 = await read(`/expenses/projects/${cp2.projectId}/remainder-terms`);
  assert.deepEqual([terms2.latestVersionNo, terms2.canWrite, terms2.contract.markupBps], [null, true, 800]);
  // 条件の画面の取引先の一覧にデモの取引先が出る（白紙から入れる練習で選べる）
  assert.deepEqual(['FICT-DEMO-CP-LP', 'FICT-DEMO-CP-PR'].map((code) => terms2.partners.some((p) => p.code === code)), [true, true]);

  const counts = await tableCounts(db);
  const second = await seedContractProductionMoneyDemo(db);
  assert.equal(second.skipped, true);
  assert.deepEqual(await tableCounts(db), counts);
});

test('組織 DEMO-SALES が無い DB では何も書かずに skipped を返す', async (t) => {
  const db = await openTestDb({t});
  const counts = await tableCounts(db);
  const result = await seedContractProductionMoneyDemo(db);
  assert.deepEqual([result.skipped, result.reason], [true, '組織 DEMO-SALES がありません（売上の架空データを先に入れる）']);
  assert.deepEqual(await tableCounts(db), counts);
});

// 節 contract-production-original（代表 2026-12-01）: CP1 の作品の保管庫に架空の契約書の原本1通と、それを指す条件の版（未確認）。デモで「契約書で確かめた」→「決める」→ 締めた、まで通る
test('契約書の原本の節は、CP1 に架空の PDF 1通とそれを指す未確認の条件の版を足し、デモの管理者が確かめて決めると締めの記録が入り、2回目は何も書かない', async (t) => {
  const db = await openTestDb({t});
  await seedSalesDemo(db, {});
  // 先に節 contract-production が無ければ何も書かない
  const empty = await tableCounts(db);
  const early = await seedContractProductionOriginalDemo(db);
  assert.deepEqual([early.skipped, early.reason], [true, '案件 FICT-DEMO-CP1 がありません（節 contract-production を先に流す）']);
  assert.deepEqual(await tableCounts(db), empty);

  const {projects} = await seedContractProductionMoneyDemo(db);
  const cp1 = projects.find((p) => p.code === 'FICT-DEMO-CP1');
  const before = await tableCounts(db);
  const added = await seedContractProductionOriginalDemo(db);
  assert.deepEqual([added.skipped, added.projectId, added.termsVersionNo], [false, cp1.projectId, 2]);
  assert.equal((await tableCounts(db)).source_documents, before.source_documents + 1, '原本を1通だけ書く');
  const document = await db.get('SELECT org_id, file_name, media_type FROM source_documents WHERE id=?', [added.documentId]);
  const org = await db.get('SELECT id FROM organizations WHERE code=?', [SALES_DEMO.orgCode]);
  assert.deepEqual([Number(document.org_id), document.file_name, document.media_type], [Number(org.id), CONTRACT_PRODUCTION_ORIGINAL.fileName, 'application/pdf']);

  const read = await reader(db);
  const terms = await read(`/expenses/projects/${cp1.projectId}/remainder-terms`);
  assert.deepEqual([terms.latestVersionNo, terms.current.sourceDocumentId, terms.current.contractChecked], [2, added.documentId, false]);
  // 額は版1と同じ（原本を指しただけ）
  const money = await read(`/expenses/projects/${cp1.projectId}/money`);
  assert.deepEqual([money.remainder.yen, money.amounts.keep.yen, money.amounts.unchecked, money.close.problems.map((p) => p.kind)], [1200000, 1780000, true, ['unchecked']]);

  // 2回目は何も書かない
  const counts = await tableCounts(db);
  const second = await seedContractProductionOriginalDemo(db);
  assert.deepEqual([second.skipped, second.documentId, second.termsVersionNo], [true, added.documentId, 2]);
  assert.deepEqual(await tableCounts(db), counts);

  // デモの管理者が画面と同じ本文で「契約書で確かめた」を付けて決めると、確かめた条件の版3 と締め1 が入る
  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const partner = async (code) => Number((await db.get('SELECT id FROM partners WHERE org_id=? AND code=?', [org.id, code])).id);
  const [lp, pr] = [await partner(CONTRACT_PRODUCTION_DEMO.partners[0].code), await partner(CONTRACT_PRODUCTION_DEMO.partners[1].code)];
  const body = {previousClosingNo: money.close.latestNo, ...money.close.expect, terms: {previousVersionNo: 2, sourceDocumentId: added.documentId, contractChecked: true,
    feePlacement: 'outside', receivingAccount: 'company_account', deficitBearing: 'company_all',
    parties: [{side: 'self', role: 'production_company'}, {side: 'external', partnerId: lp, role: 'line_producer', legalForm: 'individual'},
      {side: 'external', partnerId: pr, role: 'producer', legalForm: 'individual'}],
    fees: [{partySeq: 1, feeYen: 300000}, {partySeq: 3, feeYen: 200000}],
    destinations: [{kind: 'company', shareBps: 6000}, {kind: 'person', partySeq: 2, shareBps: 4000}]}};
  const closed = await app.request(`/api/expenses/projects/${cp1.projectId}/remainder-closings`, {method: 'POST', headers: {cookie, 'content-type': 'application/json'},
    body: JSON.stringify(body)});
  const result = await closed.json();
  assert.equal(closed.status, 201, JSON.stringify(result));
  assert.deepEqual([result.closingNo, result.termsVersionNo, result.termsAdded], [1, 3, true]);
  const after = await read(`/expenses/projects/${cp1.projectId}/money`);
  assert.deepEqual([after.close.state, after.close.latest.companyKeepYen], ['closed', 1780000]);
});

test('契約書の原本の節は、原本を置いたあと条件の版を足す前に止まった流し方を流し直しても、同じ原本を2通にせず、置き済みの原本を指す条件の版を足す', async (t) => {
  const db = await openTestDb({t});
  await seedSalesDemo(db, {});
  const {projects} = await seedContractProductionMoneyDemo(db);
  const cp1 = projects.find((p) => p.code === 'FICT-DEMO-CP1');
  // 止まった流し方と同じ状態: 原本だけが保管庫に置かれ、条件の版はまだ版1
  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const put = await app.request(`/api/preprod/works/${cp1.workId}/documents`, {method: 'POST', headers: {cookie, 'content-type': 'application/json'},
    body: JSON.stringify({fileName: CONTRACT_PRODUCTION_ORIGINAL.fileName, mediaType: 'application/pdf', category: 'contract', base64: fictionalContractPdf().toString('base64')})});
  const placed = await put.json();
  assert.equal(put.status, 200, JSON.stringify(placed));
  const before = await tableCounts(db);
  const added = await seedContractProductionOriginalDemo(db);
  assert.deepEqual([added.skipped, added.documentId, added.documentReused, added.termsVersionNo], [false, placed.id, true, 2]);
  const after = await tableCounts(db);
  assert.deepEqual([after.source_documents, after.preprod_document_placements], [before.source_documents, before.preprod_document_placements], '原本も置き場の行も増やさない');
  const read = await reader(db);
  const terms = await read(`/expenses/projects/${cp1.projectId}/remainder-terms`);
  assert.deepEqual([terms.latestVersionNo, terms.current.sourceDocumentId, terms.current.contractChecked], [2, placed.id, false]);
});

// 節 contract-production-payout（会社ルートの plans/2026-11-28-production-money-line.md の手順12）: 締めた案件 CP3 と経費の会計の設定。デモで 渡す → 経費で整える まで通る
test('渡すの節は、締めた受託制作の案件 CP3（個人L 48万円の行はまだ渡していない）と経費の会計の設定を入れ、デモの管理者が渡せて、2回目は何も書かない', async (t) => {
  const db = await openTestDb({t});
  await seedSalesDemo(db, {});
  // 先に節 contract-production（取引先）が無ければ何も書かない
  const empty = await tableCounts(db);
  const early = await seedContractProductionPayoutDemo(db);
  assert.deepEqual([early.skipped, early.reason], [true, `取引先 ${CONTRACT_PRODUCTION_DEMO.partners[0].code} がありません（節 contract-production を先に流す）`]);
  assert.deepEqual(await tableCounts(db), empty);
  await seedContractProductionMoneyDemo(db);
  const added = await seedContractProductionPayoutDemo(db);
  assert.deepEqual([added.skipped, added.closingNo], [false, 1]);
  const org = await db.get('SELECT id FROM organizations WHERE code=?', [SALES_DEMO.orgCode]);
  const project = await db.get('SELECT id,project_type FROM projects WHERE org_id=? AND code=?', [org.id, CONTRACT_PRODUCTION_PAYOUT.projectCode]);
  assert.deepEqual([Number(project.id), project.project_type], [added.projectId, 'contract_production']);
  const read = await reader(db);
  const money = await read(`/expenses/projects/${added.projectId}/money`);
  assert.deepEqual([money.close.state, money.remainder.yen, money.amounts.keep.yen, money.canHand], ['closed', 1200000, 1780000, true]);
  assert.deepEqual(money.hand.lines.map((l) => [l.lineSeq, l.yen, l.state, l.partnerName]), [[2, 480000, 'todo', CONTRACT_PRODUCTION_DEMO.partners[0].name]]);
  // 経費の会計の設定（費用区分・税区分・源泉区分）がそろっている
  const settings = await read('/expense-accounting/settings');
  assert.ok(settings.settings.categories.length >= 4 && settings.settings.taxes.length >= 5 && settings.settings.withholding.length >= 2, JSON.stringify(Object.keys(settings.settings)));
  // 2回目は何も書かない
  const counts = await tableCounts(db);
  const second = await seedContractProductionPayoutDemo(db);
  assert.deepEqual([second.skipped, second.projectId], [true, added.projectId]);
  assert.deepEqual(await tableCounts(db), counts);
  // デモの管理者が画面と同じ本文で渡すと、経費の行が1つ起きて結ばれる
  const app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: SALES_DEMO.adminEmail})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const handed = await app.request(`/api/expenses/projects/${added.projectId}/remainder-payouts`, {method: 'POST', headers: {cookie, 'content-type': 'application/json'},
    body: JSON.stringify({closingNo: 1, lineSeq: 2})});
  assert.equal(handed.status, 201, await handed.clone().text());
  assert.equal((await read(`/expenses/projects/${added.projectId}/money`)).hand.lines[0].state, 'unready');
});
