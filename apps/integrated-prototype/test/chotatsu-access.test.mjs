// 調達（移行 0052）を誰が見て書けるか。要件は docs/requirements/planning/rights-acquisition.md の FR-PLAN-ACQ-003・049・050。
// 設定: 同じ組織に案件 A（試作の案件）と案件 B（この試験で足す）、作品 A・B。編集担当は案件 A にだけ財務の権限（edit）がある。
// 架空のデータだけを使う。ON_TEST_DB=pg で同じ試験が PostgreSQL で流れる。
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';

const MISSING_CASE = 999999;
// 受け口が書く表（書き込みが断られたら、どれも増えない）
const WRITTEN_TABLES = ['chotatsu_case_versions', 'chotatsu_stage_events', 'chotatsu_estimates', 'chotatsu_estimate_lines', 'chotatsu_agreements', 'chotatsu_ringi',
  'chotatsu_contracts', 'chotatsu_materials', 'chotatsu_handoffs', 'chotatsu_handoff_events', 'chotatsu_documents', 'chotatsu_case_expenses', 'source_documents',
  'rights_intake_cases', 'settlement_contracts', 'work_release_windows', 'work_release_window_versions', 'audit_log'];

const estimate = {format: 'sell_dvd', setCount: 1, listPriceExTaxYen: 3800, unitRevenueExTaxYen: 2280, quantity: 1200, royaltyKind: 'rate', royaltyRateBps: 2000,
  lines: [{expenseType: 'ビデオ製造費', name: 'プレス・印刷', amountExTaxYen: 980000}]};
const contractOf = (workId) => ({workId, signedOn: '2098-12-01', scopes: [{channel: 'ビデオグラム（セル・レンタル）', territory: '日本', rightsStart: '2098-12-01',
  rightsEnd: '2105-11-30', exclusivity: 'exclusive'}], terms: {agencyFeeBps: 3000}});
const pdf = (text, fileName = '見積_架空.pdf') => ({docKind: 'estimate', fileName, mediaType: 'application/pdf', base64: Buffer.from(text).toString('base64')});

async function scene(t) {
  const db = await openTestDb({t});
  const holderId = Number((await db.get("INSERT INTO partners(org_id,code,name,kind) VALUES(1,'CH-ACCESS','架空の権利元','other') RETURNING id")).id);
  const workA = Number((await db.get('SELECT id FROM works WHERE org_id=1 AND project_id=1 ORDER BY id LIMIT 1')).id);
  const projectB = Number((await db.get("INSERT INTO projects(org_id,code,title,status,budget_yen) VALUES(1,'PRJ-CH-B','架空の別案件','active',1) RETURNING id")).id);
  const workB = Number((await db.get("INSERT INTO works(org_id,project_id,code,title,format,forecast_yen) VALUES(1,?,'WRK-CH-B','架空の別作品','film',1) RETURNING id",
    [projectB])).id);
  const expense = async (projectId, workId, description) => Number((await db.get(`INSERT INTO expenses(org_id,project_id,work_id,incurred_on,accounting_month,category,description,
    actual_ex_tax,tax_amount,actual_inc_tax) VALUES(1,?,?,'2098-06-01','2098-06','架空の費目',?,1000,100,1100) RETURNING id`, [projectId, workId, description])).id);
  const expenseA = await expense(1, workA, '架空の案件 A の経費');
  const expenseB = await expense(projectB, workB, '架空の案件 B の経費');
  // 案件 A にだけ財務の権限がある、もう1人の編集担当（作品を指さない案件を作っていない人）
  const editor2Id = Number((await db.get("INSERT INTO users(email,display_name) VALUES('chotatsu-editor2@openingnight.invalid','架空の編集担当2') RETURNING id")).id);
  await db.run("INSERT INTO memberships(org_id,user_id,role) VALUES(1,?,'editor')", [editor2Id]);
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(1,1,?,'edit')", [editor2Id]);

  const app = createApp({db, mode: 'local'});
  const login = async (email) => {
    const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
    assert.equal(response.status, 200, email);
    return response.headers.get('set-cookie').split(';')[0];
  };
  const call = async (cookie, path, {method = 'GET', payload} = {}) => {
    const response = await app.request(`/api${path}`, {method, headers: {cookie, ...(payload ? {'content-type': 'application/json'} : {})},
      body: payload ? JSON.stringify(payload) : undefined});
    const type = response.headers.get('content-type') || '';
    return {status: response.status, body: type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer()).toString()};
  };
  const as = {admin: await login('admin@openingnight.invalid'), editor: await login('editor@openingnight.invalid'),
    editor2: await login('chotatsu-editor2@openingnight.invalid'), production: await login('production@openingnight.invalid'), outsider: await login('outsider@other.invalid')};
  const ok = async (cookie, path, payload) => {
    const response = await call(cookie, path, {method: 'POST', payload});
    assert.equal(response.status, 201, `${path} ${JSON.stringify(response.body)}`);
    return response.body;
  };
  const create = async (cookie, title, workId = null) => (await ok(cookie, '/chotatsu/cases', {title, holderPartnerId: holderId, mediaFamily: 'videogram',
    releaseMonth: '2099-05', releaseSlot: 'first_wed', ...(workId ? {workId} : {})})).caseId;
  // 試算 → 合意 → 稟議（承認）。contractWork を渡せば契約、notice なら製造への予告まで
  const advance = async (cookie, caseId, {contractWork = null, notice = false} = {}) => {
    const p = (entry) => `/chotatsu/cases/${caseId}${entry}`;
    await ok(cookie, p('/estimates'), estimate);
    await ok(cookie, p('/agreements'), {estimateVersionNo: 1, agreedOn: '2098-11-01'});
    await ok(cookie, p('/ringi'), {estimateVersionNo: 1, result: 'approved', resultOn: '2098-11-10'});
    if (contractWork) await ok(cookie, p('/contract'), contractOf(contractWork));
    if (notice) await ok(cookie, p('/handoffs'), {action: 'notice'});
  };
  const counts = async () => Object.fromEntries(await Promise.all(WRITTEN_TABLES.map(async (table) =>
    [table, Number((await db.get(`SELECT COUNT(*) AS n FROM ${table} WHERE org_id=1`)).n)])));
  const windowsOf = async (workId) => Number((await db.get('SELECT COUNT(*) AS n FROM work_release_windows WHERE org_id=1 AND work_id=?', [workId])).n);
  // 全作品のウィンドウへ下書きを足せるように、営業のパッケージの種別を採用しておく
  assert.equal((await call(as.admin, '/release-window-types/adopt', {method: 'POST', payload: {reason: '初期の種別を採用（調達の試験）'}})).status, 201);
  return {db, call, as, ok, create, advance, counts, windowsOf, holderId, workA, workB, expenseA, expenseB};
}

// 管理者が作品 B に結んだ案件を、試算・合意・稟議・契約・原本・製造への予告まで進める。ほかに比べる相手の案件も作る
async function withCases(s) {
  const {as, ok, create, advance, workA, workB} = s;
  const b1 = await create(as.admin, '架空の作品 B の調達', workB);
  await advance(as.admin, b1, {contractWork: workB, notice: true});
  const b1Doc = (await ok(as.admin, `/chotatsu/cases/${b1}/documents`, pdf('架空の作品 B の見積'))).sourceDocumentId;
  const b2 = await create(as.admin, '架空の作品 B の稟議まで', workB);
  await advance(as.admin, b2);
  // 版は作品 A・契約は作品 B（指す作品が2つ）
  const mixed = await create(as.admin, '架空の版は A・契約は B', workA);
  await advance(as.admin, mixed, {contractWork: workB, notice: true});
  const a0 = await create(as.admin, '架空の作品 A の調達', workA);
  await advance(as.admin, a0, {contractWork: workA, notice: true});
  const adminNoWork = await create(as.admin, '架空の作品の無い希望（管理者）');
  const editorNoWork = await create(as.editor, '架空の作品の無い希望（編集担当）');
  return {b1, b1Doc, b2, mixed, a0, adminNoWork, editorNoWork};
}

const sorted = (ids) => [...ids].sort((x, y) => x - y);

test('FR-PLAN-ACQ-003 FR-PLAN-ACQ-051 作品 A にだけ財務の権限がある編集担当には、作品 B を指す調達案件が一覧・1件・原本・製造への引き渡しのどれにも出ず、無い案件と同じ 404。管理者は全件を見る', async (t) => {
  const s = await scene(t);
  const {call, as} = s;
  const cases = await withCases(s);
  const {b1, b1Doc, b2, mixed, a0, adminNoWork, editorNoWork} = cases;

  const listIds = async (cookie) => sorted((await call(cookie, '/chotatsu/cases')).body.cases.map((c) => c.id));
  assert.deepEqual(await listIds(as.editor), sorted([a0, editorNoWork]));
  assert.deepEqual(await listIds(as.admin), sorted([b1, b2, mixed, a0, adminNoWork, editorNoWork]));

  const missing = await call(as.editor, `/chotatsu/cases/${MISSING_CASE}`);
  assert.equal(missing.status, 404);
  for (const id of [b1, b2, mixed]) {
    const one = await call(as.editor, `/chotatsu/cases/${id}`);
    assert.deepEqual([one.status, one.body], [404, missing.body], `case ${id}`);
  }
  const download = await call(as.editor, `/chotatsu/cases/${b1}/documents/${b1Doc}`);
  assert.deepEqual([download.status, download.body], [404, missing.body]);

  const handoffCases = async (cookie) => sorted((await call(cookie, '/chotatsu/handoffs')).body.handoffs.map((h) => h.caseId));
  assert.deepEqual(await handoffCases(as.editor), [a0]);
  assert.deepEqual(await handoffCases(as.admin), sorted([b1, mixed, a0]));

  // 作品 A の案件は、管理者が作ったものでも編集担当が中身まで読める
  const own = await call(as.editor, `/chotatsu/cases/${a0}`);
  assert.deepEqual([own.status, own.body.case.id, own.body.estimates.length, own.body.contract.workId], [200, a0, 1, s.workA]);
  // 管理者は作品 B の案件の中身と原本を読める
  assert.equal((await call(as.admin, `/chotatsu/cases/${b1}/documents/${b1Doc}`)).body, '架空の作品 B の見積');

  // 制作担当は 403、別の組織の人には何も見えない
  assert.equal((await call(as.production, '/chotatsu/cases')).status, 403);
  assert.equal((await call(as.production, `/chotatsu/cases/${a0}/estimates`, {method: 'POST', payload: estimate})).status, 403);
  assert.deepEqual((await call(as.outsider, '/chotatsu/cases')).body.cases, []);
  assert.equal((await call(as.outsider, `/chotatsu/cases/${b1}`)).status, 404);
  assert.deepEqual((await call(as.outsider, '/chotatsu/handoffs')).body.handoffs, []);
});

test('FR-PLAN-ACQ-003 FR-PLAN-ACQ-050 作品 B を指す調達案件への書き込みは、11本の受け口のどれも無い案件と同じ 404 で、表の行が増えず、作品 B のウィンドウに下書きが足されない', async (t) => {
  const s = await scene(t);
  const {call, as, holderId, workA, workB, expenseA} = s;
  const {b1, b2, mixed} = await withCases(s);
  const before = await s.counts();
  const missing = await call(as.editor, `/chotatsu/cases/${MISSING_CASE}/estimates`, {method: 'POST', payload: estimate});
  assert.equal(missing.status, 404);

  // どの書き込みも、断らなければ通る中身で送る（作品 A の権限で足りる値・作品 A の経費）
  const writes = [
    [b1, '/estimates', estimate],
    [b1, '/agreements', {estimateVersionNo: 1, agreedOn: '2098-11-02'}],
    [b1, '/ringi', {estimateVersionNo: 1, result: 'rejected', resultOn: '2098-11-11'}],
    [b2, '/contract', contractOf(workA)],
    [b1, '/materials', {materialKind: 'master', checkResult: 'pending'}],
    [b1, '/handoffs', {action: 'void', reason: '架空の取消'}],
    [b1, '/documents', pdf('架空の編集担当の書き込み', '架空.pdf')],
    [b1, '/versions', {baseVersionNo: 1, title: '架空の書き換え', holderPartnerId: holderId, mediaFamily: 'videogram', reason: '架空の理由',
      releaseMonth: '2099-05', releaseSlot: 'first_wed'}],
    [b1, '/expenses', {expenseId: expenseA}],
    [mixed, '/release-window-draft', {}],
    [b1, '/release-window-draft', {}],
    [b1, '/events', {event: 'dropped', reason: '架空の見送り'}],
  ];
  assert.equal(new Set(writes.map(([, path]) => path)).size, 11);
  for (const [id, path, payload] of writes) {
    const response = await call(as.editor, `/chotatsu/cases/${id}${path}`, {method: 'POST', payload});
    assert.deepEqual([response.status, response.body], [404, missing.body], `${id}${path}`);
  }
  assert.deepEqual(await s.counts(), before);
  assert.equal(await s.windowsOf(workB), 0);
  // 断ったのは権限のためで、管理者なら同じ案件から作品 B のウィンドウへ下書きを足せる
  assert.equal((await call(as.admin, `/chotatsu/cases/${b1}/release-window-draft`, {method: 'POST', payload: {}})).status, 201);
  assert.equal(await s.windowsOf(workB), 1);
});

test('FR-PLAN-ACQ-003 FR-PLAN-ACQ-049 FR-PLAN-ACQ-050 作品 A を指す調達案件は、同じ編集担当が今までどおり全部の段を書けて読める。案件 B の経費は無い経費と同じ 404 で結べない', async (t) => {
  const s = await scene(t);
  const {db, call, as, ok, create, advance, holderId, workA, expenseA, expenseB} = s;
  const a1 = await create(as.editor, '架空の編集担当の作品 A の調達', workA);
  const p = (entry = '') => `/chotatsu/cases/${a1}${entry}`;
  await advance(as.editor, a1, {contractWork: workA});
  const docId = (await ok(as.editor, p('/documents'), pdf('架空の作品 A の見積'))).sourceDocumentId;
  assert.equal((await call(as.editor, p(`/documents/${docId}`))).body, '架空の作品 A の見積');
  await ok(as.editor, p('/materials'), {materialKind: 'master', checkResult: 'pending'});
  await ok(as.editor, p('/handoffs'), {action: 'notice'});
  assert.deepEqual((await call(as.editor, '/chotatsu/handoffs')).body.handoffs.map((h) => h.caseId), [a1]);
  await ok(as.editor, p('/versions'), {baseVersionNo: 1, title: '架空の題の直し', holderPartnerId: holderId, mediaFamily: 'videogram', workId: workA,
    reason: '架空の理由', releaseMonth: '2099-05', releaseSlot: 'first_wed'});
  await ok(as.editor, p('/expenses'), {expenseId: expenseA});

  const missingExpense = await call(as.editor, p('/expenses'), {method: 'POST', payload: {expenseId: 99999999}});
  assert.equal(missingExpense.status, 404);
  const otherExpense = await call(as.editor, p('/expenses'), {method: 'POST', payload: {expenseId: expenseB}});
  assert.deepEqual([otherExpense.status, otherExpense.body], [404, missingExpense.body]);
  const linked = await db.all('SELECT expense_id FROM chotatsu_case_expenses WHERE org_id=1 AND case_id=? ORDER BY id', [a1]);
  assert.deepEqual(linked.map((r) => Number(r.expense_id)), [expenseA]);

  await ok(as.editor, p('/release-window-draft'), {});
  assert.equal(await s.windowsOf(workA), 1);
  const detail = (await call(as.editor, p())).body;
  assert.deepEqual([detail.case.workId, detail.contract.workId, detail.estimates.length, detail.ringi.length, detail.documents.length, detail.materials.length,
    detail.handoffs.length, detail.expenses.map((x) => x.expenseId)], [workA, workA, 1, 1, 1, 1, 1, [expenseA]]);
  await ok(as.editor, p('/events'), {event: 'dropped', reason: '架空の見送り'});
  assert.deepEqual((await call(as.editor, '/chotatsu/cases')).body.cases.map((c) => [c.id, Boolean(c.closed)]), [[a1, true]]);
});

test('FR-PLAN-ACQ-003 FR-PLAN-ACQ-051 作品をまだ指さない調達案件は、作った人と管理者だけに見える。作品を指すと、作った人かどうかでなく、その作品の財務の権限で決まる', async (t) => {
  const s = await scene(t);
  const {call, as, ok, create, holderId, workA, workB} = s;
  const mine = await create(as.editor, '架空の作品の無い希望（編集担当）');
  const admins = await create(as.admin, '架空の作品の無い希望（管理者）');
  const status = async (cookie, id) => (await call(cookie, `/chotatsu/cases/${id}`)).status;
  const listIds = async (cookie) => (await call(cookie, '/chotatsu/cases')).body.cases.map((c) => c.id);

  assert.deepEqual(await listIds(as.editor), [mine]);
  assert.deepEqual(await listIds(as.editor2), []);
  assert.deepEqual([await status(as.editor, mine), await status(as.editor, admins)], [200, 404]);
  assert.deepEqual([await status(as.editor2, mine), await status(as.editor2, admins)], [404, 404]);
  assert.deepEqual([await status(as.admin, mine), await status(as.admin, admins)], [200, 200]);
  assert.equal((await call(as.editor2, `/chotatsu/cases/${mine}/estimates`, {method: 'POST', payload: estimate})).status, 404);

  const version = (no, workId) => ({baseVersionNo: no, title: '架空の作品の決まった希望', holderPartnerId: holderId, mediaFamily: 'videogram', workId,
    reason: '架空の作品を決めた', releaseMonth: '2099-05', releaseSlot: 'first_wed'});
  // 作品 A を指せば、作品 A の財務の権限がある人に見える
  await ok(as.editor, `/chotatsu/cases/${mine}/versions`, version(1, workA));
  assert.equal(await status(as.editor2, mine), 200);
  // 作品 B へ移せば、作った人でも作品 B の財務の権限が無ければ見えない
  await ok(as.admin, `/chotatsu/cases/${mine}/versions`, version(2, workB));
  assert.deepEqual([await status(as.editor, mine), await status(as.editor2, mine), await status(as.admin, mine)], [404, 404, 200]);
  assert.deepEqual(await listIds(as.editor), []);
});
