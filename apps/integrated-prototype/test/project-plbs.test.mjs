// 案件の PL・BS の受け口（GET /api/expenses/projects/:projectId/plbs。src/expenses/project-plbs/project-plbs-routes.mjs）を、契約の版・予算書・実費・
// 取り分の条件の版・締めのいまの受け口から架空の行を入れて読み、src を読まずに作った正解表（test/fixtures/project-plbs/cases.json）と照らす。
// 期待値は要件 docs/requirements/expenses/project-plbs.md の受け入れシナリオ1・4・5・17・18。ON_TEST_DB=pg で同じ試験が PostgreSQL で流れる。数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import * as planning from '../src/planning/planning-store.mjs';
import {registerSourceDocument} from '../src/source-documents/source-documents-store.mjs';
import {identityForUser} from '../src/session-org.mjs';
import {PLBS_CASES, comparablePlBs} from './project-plbs-fixture.mjs';

const ADMIN = 1;
const FORBIDDEN = 'この案件のお金への権限がありません';
const expectedOf = (prefix) => {
  const entry = PLBS_CASES.cases.find((c) => c.name.startsWith(prefix));
  assert.ok(entry, `正解表に ${prefix} がありません`);
  return entry.expected;
};

async function appWithLogin(db) {
  const app = createApp({db, mode: 'local'});
  const login = async (email) => {
    const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };
  const call = async (cookie, path, {method = 'GET', payload} = {}) => {
    const response = await app.request(`/api${path}`, {method, headers: {cookie, ...(payload ? {'content-type': 'application/json'} : {})}, body: payload ? JSON.stringify(payload) : undefined});
    const text = await response.text();
    const json = (response.headers.get('content-type') ?? '').includes('application/json');
    return {status: response.status, body: json ? JSON.parse(text) : text};
  };
  return {login, call};
}

// AI（サービストークン）の呼び出し。本番の Worker が付ける印（via・auth_kind）を、認証の差し替えで同じ形に作る（test/remainder-close.test.mjs と同じ）。
// 役割は所属のとおり（管理者か編集担当）
async function aiApp(db, {userId, email}) {
  const identity = await identityForUser(db, {user_id: userId, email, display_name: '架空のAI'}, null);
  const app = createApp({db, mode: 'production', authenticate: async () => ({...identity, via: 'service_token', auth_kind: 'service_token'})});
  return async (path) => {
    const response = await app.request(`/api${path}`, {method: 'GET'});
    const text = await response.text();
    return {status: response.status, body: text ? JSON.parse(text) : null};
  };
}

const ok = (result, label) => assert.ok(result.status >= 200 && result.status < 300, `${label}: ${result.status} ${JSON.stringify(result.body)}`);
const human = (spentOn, categoryCode, payeeName, exTaxYen) => ({spentOn, categoryCode, payeeName, incTaxYen: exTaxYen + exTaxYen / 10, exTaxYen, taxYen: exTaxYen / 10,
  entryMethod: 'human'});
const addPartner = async (db, code) => Number((await db.get('INSERT INTO partners(org_id,code,name) VALUES(1,?,?) RETURNING id', [code, `${code}（架空）`])).id);
const addWork = async (db, projectId, code) => Number((await db.get('INSERT INTO works(org_id,project_id,code,title) VALUES(1,?,?,?) RETURNING id', [projectId, code, `${code}（架空）`])).id);
const createProject = (db, code, projectType = 'contract_production') => planning.createProject(db, 1, {
  code, title: `${code}（架空）`, projectType, earningType: projectType === 'contract_production' ? 'contract_work' : null, baseAmountYen: null, revenueRateBps: null,
  counterpartyName: null, keyPerson: null, startedOn: null, planningFolder: null, note: null, stage: null,
}, {createdBy: ADMIN});

// 型「受託制作」の案件と作品1つだけ（お金の材料はまだ無い）
async function seedProject(db, code) {
  const projectId = await createProject(db, code);
  return {projectId, workId: await addWork(db, projectId, `${code}-W1`)};
}

// 受け入れシナリオ1 の案件 X（予算書の確定版 950万円・契約の版 950万円×8%・実費 確認済み 800万円・条件の版1〈外・会社の口座・自社のフィー 30万円・
// 個人 P 20万円・会社 60%・個人 L 40%・赤字は制作会社が全部負う・契約書の原本つきで確かめた〉）を、人が画面でするのと同じ受け口で入れる
async function seedScenario(db, call, admin, code, base = null) {
  const {projectId, workId} = base ?? await seedProject(db, code);
  ok(await call(admin, `/planning/projects/${projectId}/contract-versions`, {method: 'POST',
    payload: {previousVersionNo: 0, budgetYen: 9500000, markupBps: 800, milestones: [{dueOn: '2026-05-01', shareBps: 10000}]}}), `${code} 契約の版`);
  ok(await call(admin, `/planning/projects/${projectId}/budget/versions`, {method: 'POST', payload: {reason: '架空の版', managementFeeYen: 0, contingencyYen: 500000,
    lines: [{categoryCode: 'B', name: '架空の出演料', amountExTaxYen: 5000000}, {categoryCode: 'F', name: '架空の機材', amountExTaxYen: 4000000}]}}), `${code} 予算書`);
  ok(await call(admin, `/planning/projects/${projectId}/budget/fixes`, {method: 'POST', payload: {action: 'fix', versionNo: 1, reason: '架空'}}), `${code} 確定`);
  const added = await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [human('2026-10-01', 'B', '架空の支払先1', 5500000),
    human('2026-10-02', 'F', '架空の支払先2', 2500000)]}});
  ok(added, `${code} 実費`);
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: added.body.lineIds}}), `${code} 確認`);
  const lp = await addPartner(db, `${code}-L`);
  const pr = await addPartner(db, `${code}-P`);
  const documentId = (await registerSourceDocument(db, {orgId: 1, userId: ADMIN, kind: 'contract', fileName: `${code}-架空の契約書.pdf`, mediaType: 'application/pdf',
    receivedOn: '2026-10-01', bytes: new TextEncoder().encode(`架空の契約書 ${code}`)})).id;
  ok(await call(admin, `/expenses/projects/${projectId}/remainder-terms/versions`, {method: 'POST', payload: {previousVersionNo: 0, sourceDocumentId: documentId,
    contractChecked: true, feePlacement: 'outside', receivingAccount: 'company_account', deficitBearing: 'company_all',
    parties: [{side: 'self', role: 'production_company'}, {side: 'external', partnerId: lp, role: 'line_producer', legalForm: 'individual'},
      {side: 'external', partnerId: pr, role: 'producer', legalForm: 'individual'}],
    fees: [{partySeq: 1, feeYen: 300000}, {partySeq: 3, feeYen: 200000}],
    destinations: [{kind: 'company', shareBps: 6000}, {kind: 'person', partySeq: 2, shareBps: 4000}]}}), `${code} 条件の版`);
  return {projectId, workId};
}

const plbs = async (call, cookie, projectId) => {
  const read = await call(cookie, `/expenses/projects/${projectId}/plbs`);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  return read.body;
};

test('FR-EXP-PLBS-002 FR-EXP-PLBS-003 FR-EXP-PLBS-006 FR-EXP-PLBS-013 受け口から入れた案件 X を読むと、締めの前・締めたあと・締めのあとに請求が足されたあとのどれも正解表と一致し、額は保存されない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const {projectId, workId} = await seedScenario(db, call, admin, 'FICT-PB-1');

  const before = await plbs(call, admin, projectId);
  assert.equal(before.heading, '管理会計の試算（決算書ではありません）');
  assert.deepEqual([before.project.contractProduction, before.budget.state, before.budget.versionNo, before.termsVersionNo], [true, 'fixed', 1, 1]);
  assert.deepEqual(comparablePlBs(before), expectedOf('シナリオ1 '));

  // 締める（お金の1枚が返す送り返す値をそのまま送る。画面の「決める」と同じ本文）
  const money = (await call(admin, `/expenses/projects/${projectId}/money`)).body;
  ok(await call(admin, `/expenses/projects/${projectId}/remainder-closings`, {method: 'POST', payload: {previousClosingNo: money.close.latestNo, ...money.close.expect}}), '締め');
  const closed = await plbs(call, admin, projectId);
  assert.deepEqual(comparablePlBs(closed), expectedOf('シナリオ4'));
  assert.match(closed.columns[0].closedAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

  // 締めのあとに確認済みの請求 10万円が足された: 締め1 の列は変わらず、いまの列が並ぶ
  const late = await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [human('2026-10-03', 'F', '架空の支払先3', 100000)]}});
  ok(late, '請求');
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: late.body.lineIds}}), '請求の確認');
  assert.deepEqual(comparablePlBs(await plbs(call, admin, projectId)), expectedOf('シナリオ5'));

  // 読んでも書かない（締めの記録は1件のまま。PL・BS の表は無い）
  assert.equal(Number((await db.get('SELECT count(*) AS n FROM remainder_closings WHERE org_id=1 AND project_id=?', [projectId])).n), 1);
});

test('FR-EXP-PLBS-001 型が受託制作でない案件は、PL・BS を出さない（applicable が false で、0円の表を返さない）', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const projectId = Number((await db.get("INSERT INTO projects(org_id,code,title,status) VALUES(1,'FICT-PB-OWN','自社出資の案件（架空）','active') RETURNING id")).id);
  await addWork(db, projectId, 'FICT-PB-OWN-W1');
  const read = await plbs(call, admin, projectId);
  assert.deepEqual([read.project.contractProduction, read.applicable, read.pl, read.bs, read.heading], [false, false, null, null, '管理会計の試算（決算書ではありません）']);
});

test('FR-EXP-PLBS-015 読めるのは管理者と案件の財務の権限を持つ編集担当だけで、制作担当・権限の無い案件・別の組織・無い案件は同じ 403、書き込みの受け口は無い', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const editor = await login('editor@openingnight.invalid');
  const production = await login('production@openingnight.invalid');
  const outsider = await login('outsider@other.invalid');
  const {projectId} = await seedScenario(db, call, admin, 'FICT-PB-ROLE');
  // 編集担当は、所属の無い案件は 403。編集の権限で所属すると読める
  const before = await call(editor, `/expenses/projects/${projectId}/plbs`);
  assert.deepEqual([before.status, before.body.error, before.body.pl], [403, FORBIDDEN, undefined]);
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(1,?,2,'edit')", [projectId]);
  const after = await call(editor, `/expenses/projects/${projectId}/plbs`);
  assert.deepEqual([after.status, after.body.headline.cell.yen], [200, 1780000]);
  // 制作の権限での所属（財務の権限ではない）と、期限の切れた編集の所属では 403
  const {projectId: other} = await seedScenario(db, call, admin, 'FICT-PB-ROLE2');
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(1,?,2,'production')", [other]);
  const asProduction = await call(editor, `/expenses/projects/${other}/plbs`);
  assert.deepEqual([asProduction.status, asProduction.body.error], [403, FORBIDDEN]);
  const {projectId: expired} = await seedScenario(db, call, admin, 'FICT-PB-ROLE3');
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission,expires_at) VALUES(1,?,2,'edit','2000-01-01T00:00:00.000Z')", [expired]);
  const asExpired = await call(editor, `/expenses/projects/${expired}/plbs`);
  assert.deepEqual([asExpired.status, asExpired.body.error], [403, FORBIDDEN]);
  // 制作担当は、案件を読む前に同じ 403（所属のある案件・無い案件・形の違う番号）
  for (const id of [1, projectId, 999999, 'abc']) {
    const refused = await call(production, `/expenses/projects/${id}/plbs`);
    assert.deepEqual([refused.status, refused.body.error, refused.body.pl], [403, FORBIDDEN, undefined], String(id));
  }
  // 別の組織の管理者には、ある案件も無い案件も同じ 403（有無を見せない）
  const foreign = await call(outsider, `/expenses/projects/${projectId}/plbs`);
  const missing = await call(outsider, '/expenses/projects/999999/plbs');
  assert.deepEqual([foreign.status, foreign.body.error, foreign.body.pl, missing.status, missing.body.error], [403, FORBIDDEN, undefined, 403, FORBIDDEN]);
  assert.equal((await call(admin, '/expenses/projects/abc/plbs')).status, 400);
  // 書き込みの受け口は無い
  for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await call(admin, `/expenses/projects/${projectId}/plbs`, {method, payload: {}})).status, 404, method);
});

test('FR-EXP-PLBS-018 FR-ACCT-PROFIT-014 案件の契約の版・予算書・実費・条件の版・締めを入れても、締めた月が期間の外なら作品別と会社の PL・BS の応答は変わらず、会社の受託の段だけが実績を返す', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const base = await seedProject(db, 'FICT-PB-CO');
  // 生成した日時と会社の受託の段（計画の手順11）を除いて比べる（ほかの欄はすべて同じ）。締めは試験を流した日時（2026-12 以降）なので、期間 2026-09〜11 の外
  const company = async () => {
    const read = await call(admin, '/reports/pl-bs?from=2026-09&to=2026-11&asOf=2026-11');
    assert.equal(read.status, 200, JSON.stringify(read.body));
    const {dataAsOf, contractProduction, ...rest} = read.body;
    return {rest: {...rest, latestImportAt: dataAsOf.latestImportAt}, contractProduction};
  };
  const before = await company();
  const {projectId} = await seedScenario(db, call, admin, 'FICT-PB-CO', base);
  const money = (await call(admin, `/expenses/projects/${projectId}/money`)).body;
  ok(await call(admin, `/expenses/projects/${projectId}/remainder-closings`, {method: 'POST', payload: {previousClosingNo: money.close.latestNo, ...money.close.expect}}), '締め');
  assert.equal((await plbs(call, admin, projectId)).headline.cell.yen, 1780000);
  const after = await company();
  assert.deepEqual(after.rest, before.rest);
  // 会社の受託の段: 締める前は材料なし、締めたあとは実績 178万円（期間計は 0円。締めた月が期間の外）
  assert.deepEqual(before.contractProduction.projects.map((p) => [p.projectId, p.state]), [[projectId, 'no_records']]);
  assert.deepEqual([after.contractProduction.projects[0].state, after.contractProduction.actual.total.keepYen, after.contractProduction.actual.period.keepYen], ['closed', 1780000, 0]);
});

test('FR-EXP-PLBS-015 AI（サービストークン）は、管理者の所属なら PL・BS を読め（200）、財務の権限の無い案件・無い案件は人と同じ 403', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const {projectId} = await seedScenario(db, call, admin, 'FICT-PB-AI');
  const asAdmin = await aiApp(db, {userId: ADMIN, email: 'admin@openingnight.invalid'});
  const read = await asAdmin(`/expenses/projects/${projectId}/plbs`);
  assert.deepEqual([read.status, read.body.applicable, read.body.headline.cell.yen], [200, true, 1780000]);
  // お金の1枚と同じ判定（同じ関数）なので、お金の1枚も同じく読める
  assert.equal((await asAdmin(`/expenses/projects/${projectId}/money`)).status, 200);
  const missing = await asAdmin('/expenses/projects/999999/plbs');
  assert.deepEqual([missing.status, missing.body.error], [403, FORBIDDEN]);
  // 編集担当の所属の AI は、案件に財務の権限（編集の所属）が無ければ 403、所属を足すと 200
  const asEditor = await aiApp(db, {userId: 2, email: 'editor@openingnight.invalid'});
  const refused = await asEditor(`/expenses/projects/${projectId}/plbs`);
  assert.deepEqual([refused.status, refused.body.error, refused.body.pl], [403, FORBIDDEN, undefined]);
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(1,?,2,'edit')", [projectId]);
  assert.equal((await asEditor(`/expenses/projects/${projectId}/plbs`)).status, 200);
});
