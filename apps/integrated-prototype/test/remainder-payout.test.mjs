// 渡す（個人へ払う残金の取り分を、経費の行として今の出金予定・支払に乗せる。移行 20261204T0608）を、DB の制約・受け口・お金の1枚・案件の PL・BS で確かめる。
// 期待値は要件 docs/requirements/expenses/remainder-share.md（FR-EXP-REMAIN-018・034・035〜037・047〜052）の受け入れシナリオ1・14・15・19〜22（数字は架空）と、
// 会社ルートの plans/2026-11-28-production-money-line.md の手順12 の受け入れ基準から持ってくる。ON_TEST_DB=pg で同じ試験が PostgreSQL（PGlite）で流れる。
// 数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb, writeMark} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {dbErrorKind, isGuardViolation} from '../src/data-platform/db-errors.mjs';
import * as planning from '../src/planning/planning-store.mjs';
import {registerSourceDocument} from '../src/source-documents/source-documents-store.mjs';
import {addRemainderPayout, readCloseMark} from '../src/expenses/expenses-store.mjs';
import {identityForUser} from '../src/session-org.mjs';
import {allowedAiWrite} from '../src/auth/ai-allowlist-model.mjs';
import {ensureExpenseDemoSettings} from '../scripts/seed-expense-support.mjs';

const ADMIN = 1;
const EMAIL = {admin: 'admin@openingnight.invalid', editor: 'editor@openingnight.invalid', production: 'production@openingnight.invalid', outsider: 'outsider@other.invalid'};
const FORBIDDEN = 'この案件の渡すへの権限がありません';
const rejects = (promise, kind, message) => assert.rejects(promise, (error) => {
  assert.equal(dbErrorKind(error), kind, error.message);
  if (message) assert.match(error.message, message);
  return true;
});

const createProject = (db, code, overrides = {}) => planning.createProject(db, 1, {
  code, title: `${code}（架空）`, projectType: 'contract_production', earningType: 'contract_work', baseAmountYen: null, revenueRateBps: null,
  counterpartyName: null, keyPerson: null, startedOn: null, planningFolder: null, note: null, stage: null, ...overrides,
}, {createdBy: ADMIN});
const addPartner = async (db, code) => Number((await db.get('INSERT INTO partners(org_id,code,name) VALUES(1,?,?) RETURNING id', [code, `${code}（架空）`])).id);
const addWork = async (db, projectId, code) => Number((await db.get('INSERT INTO works(org_id,project_id,code,title) VALUES(1,?,?,?) RETURNING id', [projectId, code, `${code}（架空）`])).id);
const addContract = async (db, code) => (await registerSourceDocument(db, {orgId: 1, userId: ADMIN, kind: 'contract', fileName: `${code}-架空の契約書.pdf`,
  mediaType: 'application/pdf', receivedOn: '2026-10-01', bytes: new TextEncoder().encode(`架空の契約書 ${code}`)})).id;
const count = async (db, table, projectId) => Number((await db.get(`SELECT count(*) AS n FROM ${table} WHERE org_id=1 AND project_id=?`, [projectId])).n);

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
    return {status: response.status, body: text ? JSON.parse(text) : null};
  };
  return {login, call};
}

// AI（サービストークン）の呼び出し（test/remainder-close.test.mjs と同じ形。役割は管理者）
async function aiApp(db) {
  const identity = await identityForUser(db, {user_id: ADMIN, email: EMAIL.admin, display_name: '管理者'}, null);
  const app = createApp({db, mode: 'production', authenticate: async () => ({...identity, via: 'service_token', auth_kind: 'service_token'})});
  return async (path, {method = 'GET', payload} = {}) => {
    const response = await app.request(`/api${path}`, {method, headers: {'content-type': 'application/json'}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    const text = await response.text();
    return {status: response.status, body: text ? JSON.parse(text) : null};
  };
}

const ok = (result, label) => {
  assert.ok(result.status >= 200 && result.status < 300, `${label}: ${result.status} ${JSON.stringify(result.body)}`);
  return result.body;
};
const human = (spentOn, categoryCode, payeeName, exTaxYen) => ({spentOn, categoryCode, payeeName, incTaxYen: exTaxYen + exTaxYen / 10, exTaxYen, taxYen: exTaxYen / 10,
  entryMethod: 'human'});

// 受け入れシナリオ1 の架空の案件 X（test/remainder-close.test.mjs と同じ材料）: 予算書の確定版 950万円・契約 8%（委託費 76万円・外）・実費 確認済み 800万円・
// 条件の版1（自社のフィー 30万円・個人P 20万円・会社 60%・個人L 40%・赤字は制作会社が全部負う）を契約書の原本つきで確かめた。closed なら締め1 まで入れる
async function seedScenario(db, call, admin, code, {destinations = null, closed = true} = {}) {
  const projectId = await createProject(db, code);
  const workId = await addWork(db, projectId, `${code}-W1`);
  ok(await call(admin, `/planning/projects/${projectId}/contract-versions`, {method: 'POST',
    payload: {previousVersionNo: 0, budgetYen: 9500000, markupBps: 800, milestones: [{dueOn: '2026-05-01', shareBps: 10000}]}}), `${code} 契約の版`);
  ok(await call(admin, `/planning/projects/${projectId}/budget/versions`, {method: 'POST', payload: {reason: '架空の版', managementFeeYen: 0, contingencyYen: 500000,
    lines: [{categoryCode: 'B', name: '架空の出演料', amountExTaxYen: 5000000}, {categoryCode: 'F', name: '架空の機材', amountExTaxYen: 4000000}]}}), `${code} 予算書`);
  ok(await call(admin, `/planning/projects/${projectId}/budget/fixes`, {method: 'POST', payload: {action: 'fix', versionNo: 1, reason: '架空'}}), `${code} 確定`);
  const added = ok(await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [human('2026-10-01', 'B', '架空の支払先1', 5500000),
    human('2026-10-02', 'F', '架空の支払先2', 2500000)]}}), `${code} 実費`);
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: added.lineIds}}), `${code} 確認`);
  const lp = await addPartner(db, `${code}-L`);
  const pr = await addPartner(db, `${code}-P`);
  const documentId = await addContract(db, code);
  ok(await call(admin, `/expenses/projects/${projectId}/remainder-terms/versions`, {method: 'POST', payload: {
    previousVersionNo: 0, sourceDocumentId: documentId, contractChecked: true, feePlacement: 'outside', receivingAccount: 'company_account', deficitBearing: 'company_all',
    parties: [{side: 'self', role: 'production_company'}, {side: 'external', partnerId: lp, role: 'line_producer', legalForm: 'individual'},
      {side: 'external', partnerId: pr, role: 'producer', legalForm: 'individual'}],
    fees: [{partySeq: 1, feeYen: 300000}, {partySeq: 3, feeYen: 200000}],
    destinations: destinations ?? [{kind: 'company', shareBps: 6000}, {kind: 'person', partySeq: 2, shareBps: 4000}]}}), `${code} 条件の版`);
  if (closed) ok(await close(call, admin, projectId), `${code} 締め1`);
  return {projectId, workId, lp, pr, documentId};
}

const money = async (call, cookie, projectId) => ok(await call(cookie, `/expenses/projects/${projectId}/money`), 'お金の1枚');
const close = async (call, cookie, projectId) => {
  const view = await money(call, cookie, projectId);
  return call(cookie, `/expenses/projects/${projectId}/remainder-closings`, {method: 'POST', payload: {previousClosingNo: view.close.latestNo, ...view.close.expect}});
};
const hand = (call, cookie, projectId, payload) => call(cookie, `/expenses/projects/${projectId}/remainder-payouts`, {method: 'POST', payload});
const cancel = (call, cookie, projectId, payload) => call(cookie, `/expenses/projects/${projectId}/remainder-payouts/cancel`, {method: 'POST', payload});
const kinds = (result) => (result.body?.details?.problems ?? []).map((p) => p.kind);
const lineOf = (view, lineSeq = 2) => view.hand.lines.find((l) => l.lineSeq === lineSeq);
const unpaidShares = async (call, cookie, projectId) => {
  const plbs = ok(await call(cookie, `/expenses/projects/${projectId}/plbs`), 'PL・BS');
  return plbs.bs.sections.find((s) => s.key === 'liability').rows.find((r) => r.key === 'unpaidShares').cell;
};

// 経費の側の流れ（経費集計シートの「整備」→ 源泉を確かめた会計の版 → 出金）を、人が画面でするのと同じ受け口で通す（架空の会計の設定）
async function expenseFlow(db, call, admin) {
  const post = async (path, payload) => ok(await call(admin, path, {method: 'POST', payload}), path);
  const settings = await ensureExpenseDemoSettings(db, 1, post);
  const reason = '架空の経費の整備';
  const repair = (expenseId, code, {dueOn = '2026-12-25'} = {}) => post(`/expenses/${expenseId}/repair`, {reason, expectedExpenseVersion: 1, details: {recorded_on: null},
    invoice: {code, invoice_number: `${code}（架空）`, invoice_on: '2026-12-04', closing_on: '2026-12-04', due_on: dueOn, expectedVersion: 0, reason},
    accounting: {category_version_id: settings.categories.work_other_expense, tax_category_version_id: settings.taxes.OUT,
      withholding_category_version_id: null, withholding_state: 'unverified', expectedVersion: 0, reason}});
  const confirm = (expenseId, {withholdingYen = 0} = {}) => post(`/expenses/${expenseId}/accounting`, {expectedVersion: 1, reason,
    category_version_id: settings.categories.work_other_expense, tax_category_version_id: settings.taxes.OUT,
    withholding_category_version_id: settings.withholding[withholdingYen ? 'MANUAL' : 'NONE'], withholding_state: 'confirmed', withholding_yen: withholdingYen});
  const pay = (expenseId, amountYen, {withheldYen = 0, paidOn = '2026-12-25', version = 2} = {}) => post('/expense-payments', {expenseId, expectedVersion: version,
    paidOn, amountYen, withheldYen, method: 'transfer', cashAccountClassVersionId: settings.classes['1100'], reason});
  // 経費の行を取消と置き換えで直す（経費集計シートの「訂正」と同じ受け口。置き換えた経費は同じ請求書の明細に入り、会計の版1 を持つ）
  // 計上日と取消の日は今日（渡すの取消は今日の日で経費を取り消すので、それより後にしない）
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const correct = async (expenseId, {projectId, partnerId, exTaxYen = 480000, accountingVersion = 2} = {}) => post(`/expenses/${expenseId}/correct`, {
    project_id: projectId, work_id: null, partner_id: partnerId, incurred_on: today, accounting_month: today.slice(0, 7), category: '残金の取り分',
    description: '残金の取り分（締め1・架空の直し）', actual_ex_tax: exTaxYen, tax_amount: 0, actual_inc_tax: exTaxYen, reason, expectedVersion: 1,
    expectedAccountingVersion: accountingVersion, voided_on: today,
    accounting: {category_version_id: settings.categories.work_other_expense, tax_category_version_id: settings.taxes.OUT,
      withholding_category_version_id: settings.withholding.NONE, withholding_state: 'confirmed', withholding_yen: 0, expectedVersion: 0, reason}});
  const reverse = (paymentId, {version = 2, reversedOn = '2026-12-26'} = {}) => post(`/expense-payments/${paymentId}/reverse`, {expectedVersion: version, reversedOn, reason});
  return {settings, repair, confirm, pay, correct, reverse};
}

// アプリ（お金の1枚の渡すの節）と DB（トリガー remainder_payouts_live）が、同じ行の渡すを「生きている」と読むかを突き合わせる。
// 生きていれば、DB は同じ行への2つ目の結び（アプリを通さない書き込み）を断る。生きていなければ受け入れる（確かめたあと巻き戻す）
async function liveInDb(db, projectId, partnerId, closingNo = 1, lineSeq = 2) {
  const next = Number((await db.get('SELECT COALESCE(MAX(payout_no),0)+1 AS n FROM remainder_payouts WHERE org_id=1 AND project_id=? AND closing_no=? AND line_seq=?',
    [projectId, closingNo, lineSeq])).n);
  const yen = Number((await db.get('SELECT yen FROM remainder_closing_lines WHERE org_id=1 AND project_id=? AND closing_no=? AND seq=?', [projectId, closingNo, lineSeq])).yen);
  await db.run('BEGIN');
  try {
    const probe = Number((await db.get(`INSERT INTO expenses(org_id,project_id,work_id,partner_id,incurred_on,accounting_month,category,description,actual_ex_tax,tax_amount,
      actual_inc_tax) VALUES(1,?,NULL,?,'2026-12-04','2026-12','残金の取り分','架空の確かめ',?,0,?) RETURNING id`, [projectId, partnerId, yen, yen])).id);
    await db.run('INSERT INTO remainder_payouts(org_id,project_id,closing_no,line_seq,payout_no,expense_id,created_by) VALUES(1,?,?,?,?,?,1)',
      [projectId, closingNo, lineSeq, next, probe]);
    return false;
  } catch (error) {
    if (!/remainder line already handed/.test(error.message)) throw error;
    return true;
  } finally {
    await db.run('ROLLBACK');
  }
}

test('FR-EXP-REMAIN-035 FR-EXP-REMAIN-047 FR-EXP-REMAIN-048 FR-EXP-REMAIN-018 締め1 の個人L の行（48万円）を渡すと、作品なし・支払先が L・税抜 48万円・税 0円の経費の行が1つ起き、締めの行と1対1で結ばれ、実費・残金・締めは変わらない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId, lp} = await seedScenario(db, call, admin, 'FICT-RP-1');
  const before = await money(call, admin, projectId);
  assert.equal(before.canHand, true);
  // 渡すの節: いまの締めの個人の行だけ（会社の行は払わない）。源泉と所得の区分は確定前
  assert.deepEqual(before.hand.lines.map((l) => [l.lineSeq, l.partnerId, l.yen, l.state, l.withholding]), [[2, lp, 480000, 'todo', 'pending']]);
  assert.deepEqual([before.hand.progress, before.hand.complete, before.chain.find((s) => s.key === 'hand').state, before.now], [{done: 0, total: 1}, false, 'todo', 'hand']);
  const expensesBefore = await count(db, 'expenses', projectId);
  const handed = await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2});
  assert.equal(handed.status, 201, JSON.stringify(handed.body));
  assert.deepEqual([handed.body.closingNo, handed.body.lineSeq, handed.body.payoutNo], [1, 2, 1]);
  const expense = await db.get('SELECT * FROM expenses WHERE org_id=1 AND id=?', [handed.body.expenseId]);
  assert.deepEqual([Number(expense.project_id), expense.work_id, Number(expense.partner_id), Number(expense.actual_ex_tax), Number(expense.tax_amount),
    Number(expense.actual_inc_tax), expense.category, expense.budget_yen], [projectId, null, lp, 480000, 0, 480000, '残金の取り分', null]);
  assert.equal(expense.accounting_month, expense.incurred_on.slice(0, 7));
  assert.equal(await count(db, 'expenses', projectId), expensesBefore + 1);
  // 請求書の明細・会計の版はまだ無い（日付・費用区分・源泉は経費の側で人が入れる。推測で埋めない）
  assert.equal(await db.get('SELECT 1 AS x FROM expense_details WHERE org_id=1 AND expense_id=?', [handed.body.expenseId]), null);
  assert.equal(await db.get('SELECT 1 AS x FROM expense_accounting_versions WHERE org_id=1 AND expense_id=?', [handed.body.expenseId]), null);
  const links = await db.all('SELECT * FROM remainder_payouts WHERE org_id=1 AND project_id=?', [projectId]);
  assert.deepEqual(links.map((l) => [Number(l.closing_no), Number(l.line_seq), Number(l.payout_no), Number(l.expense_id), Number(l.created_by)]),
    [[1, 2, 1, handed.body.expenseId, ADMIN]]);
  // 変更の記録は同じ batch で1行。案件・締め・行・結びの番号と経費の ID だけで、金額と名前を残さない
  const audit = await db.all("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='remainder_payout'");
  assert.deepEqual(audit.map((a) => JSON.parse(a.detail_json)), [{projectId, closingNo: 1, lineSeq: 2, payoutNo: 1, expenseId: handed.body.expenseId}]);
  assert.doesNotMatch(audit[0].detail_json, /480000|FICT-RP-1-L/);
  // 実費の合計に二重に入らない: 実費・残金・会社に残る額・締めの状態は渡す前と同じ（取り分の支払は締めた残金からの支払で、実費ではない）
  const after = await money(call, admin, projectId);
  assert.deepEqual([after.actual.all.count, after.actual.all.exTaxYen, after.remainder.yen, after.amounts.keep.yen, after.close.state, after.close.problems],
    [before.actual.all.count, 8000000, 1200000, 1780000, 'closed', []]);
  assert.deepEqual([lineOf(after).state, lineOf(after).payoutNo, lineOf(after).expenseId, lineOf(after).cancellable], ['unready', 1, handed.body.expenseId, true]);
  // 経費集計シートと出金予定に乗る（未整備として。費用区分と源泉を入れるまで出金予定の一覧には出ず、別枠に数える）
  const sheet = ok(await call(admin, `/expense-sheet?projectId=${projectId}`), '経費集計シート');
  assert.deepEqual(sheet.rows.filter((r) => r.id === handed.body.expenseId).map((r) => [r.status, r.actual_inc_tax]), [['未整備', 480000]]);
  const payouts = ok(await call(admin, `/expense-payouts?projectId=${projectId}`), '出金予定');
  assert.equal(payouts.excluded.unready, 1);
  // 同じ行は2回渡せない（受け口も、アプリを通さない書き込みも）
  const again = await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2});
  assert.deepEqual([again.status, kinds(again)], [409, ['handed']]);
  const extra = Number((await db.get(`INSERT INTO expenses(org_id,project_id,work_id,partner_id,incurred_on,accounting_month,category,description,actual_ex_tax,tax_amount,actual_inc_tax)
    VALUES(1,?,NULL,?,'2026-12-04','2026-12','残金の取り分','架空',480000,0,480000) RETURNING id`, [projectId, lp])).id);
  await rejects(db.run('INSERT INTO remainder_payouts(org_id,project_id,closing_no,line_seq,payout_no,expense_id,created_by) VALUES(1,?,1,2,2,?,1)', [projectId, extra]),
    'raise', /remainder line already handed/);
  await rejects(db.run('INSERT INTO remainder_payouts(org_id,project_id,closing_no,line_seq,payout_no,expense_id,created_by) VALUES(1,?,1,2,1,?,1)', [projectId, extra]),
    'raise', /out of order/);
  await rejects(db.run('INSERT INTO remainder_payouts(org_id,project_id,closing_no,line_seq,payout_no,expense_id,created_by) VALUES(1,?,1,2,3,?,1)', [projectId, extra]),
    'raise', /out of order/);
  // 結びは追記だけ
  await rejects(db.run('UPDATE remainder_payouts SET created_by=created_by WHERE org_id=1 AND project_id=?', [projectId]), 'raise', /append-only/);
  await rejects(db.run('DELETE FROM remainder_payouts WHERE org_id=1 AND project_id=?', [projectId]), 'raise', /append-only/);
  assert.equal(await count(db, 'remainder_payouts', projectId), 1);
});

test('FR-EXP-REMAIN-047 渡せるのは最新の締めの、額が1円以上の個人の行だけで、経費は同じ案件・支払先が受け取り手・税抜が行の額でなければ DB が断る', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId, lp, pr} = await seedScenario(db, call, admin, 'FICT-RP-DB');
  const other = await createProject(db, 'FICT-RP-DB-OTHER');
  const expense = async ({project = projectId, partner = lp, exTax = 480000} = {}) => Number((await db.get(`INSERT INTO expenses(org_id,project_id,work_id,partner_id,
    incurred_on,accounting_month,category,description,actual_ex_tax,tax_amount,actual_inc_tax) VALUES(1,?,NULL,?,'2026-12-04','2026-12','残金の取り分','架空',?,0,?) RETURNING id`,
  [project, partner, exTax, exTax])).id);
  const link = (lineSeq, expenseId, closingNo = 1) => db.run('INSERT INTO remainder_payouts(org_id,project_id,closing_no,line_seq,payout_no,expense_id,created_by) VALUES(1,?,?,?,1,?,1)',
    [projectId, closingNo, lineSeq, expenseId]);
  // 会社の行（行1）は払う行でない
  await rejects(link(1, await expense()), 'raise', /needs a person line of the closing/);
  // 経費が別の案件・別の支払先・行と違う額
  await rejects(link(2, await expense({project: other})), 'raise', /expense does not match the line/);
  await rejects(link(2, await expense({partner: pr})), 'raise', /expense does not match the line/);
  await rejects(link(2, await expense({exTax: 480001})), 'raise', /expense does not match the line/);
  // 取り消した経費は結べない
  const voided = await expense();
  await db.run("INSERT INTO expense_line_voids(org_id,created_by,reason,expense_id,voided_on) VALUES(1,1,'架空',?,'2026-12-04')", [voided]);
  await rejects(link(2, voided), 'raise', /expense does not match the line/);
  const used = await expense();
  await link(2, used);
  // 1つの経費の行は1つの結びにしか使えない（同じ受け取り手・同じ額の個人の行が2つある締めでも）
  const twin = await seedScenario(db, call, admin, 'FICT-RP-TWIN', {destinations: [{kind: 'company', shareBps: 2000}, {kind: 'person', partySeq: 2, shareBps: 4000},
    {kind: 'person', partySeq: 2, shareBps: 4000}]});
  const twinExpense = Number((await db.get(`INSERT INTO expenses(org_id,project_id,work_id,partner_id,incurred_on,accounting_month,category,description,actual_ex_tax,
    tax_amount,actual_inc_tax) VALUES(1,?,NULL,?,'2026-12-04','2026-12','残金の取り分','架空',480000,0,480000) RETURNING id`, [twin.projectId, twin.lp])).id);
  const twinLink = (lineSeq) => db.run('INSERT INTO remainder_payouts(org_id,project_id,closing_no,line_seq,payout_no,expense_id,created_by) VALUES(1,?,1,?,1,?,1)',
    [twin.projectId, lineSeq, twinExpense]);
  await twinLink(2);
  await rejects(twinLink(3), 'unique');
  // 締め2 ができると、締め1 の行には結べない（実費を足して決め直す）
  const workId = Number((await db.get('SELECT id FROM works WHERE org_id=1 AND project_id=?', [projectId])).id);
  const added = ok(await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [human('2026-10-10', 'F', '架空の追加', 100000)]}}), '請求');
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: added.lineIds}}), '確認');
  ok(await close(call, admin, projectId), '締め2');
  await rejects(db.run('INSERT INTO remainder_payouts(org_id,project_id,closing_no,line_seq,payout_no,expense_id,created_by) VALUES(1,?,1,2,2,?,1)',
    [projectId, await expense()]), 'raise', /needs the latest closing/);
});

test('FR-EXP-REMAIN-049 FR-EXP-REMAIN-036 FR-EXP-REMAIN-037 FR-EXP-PLBS-013 FR-EXP-PLBS-019 渡したかは結んだ経費から読み、未整備 → 源泉 確定前 → 出金予定 → 一部 → 渡した と進み、案件の BS の未払の取り分は決めた額から渡した額を引く', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId} = await seedScenario(db, call, admin, 'FICT-RP-FLOW');
  const flow = await expenseFlow(db, call, admin);
  // 渡す前: 未払の取り分は、渡すの記録が無いので未接続（0円を渡さない取り決め）。決めた額 48万円を添える
  const unlinked = await unpaidShares(call, admin, projectId);
  assert.deepEqual([unlinked.state, unlinked.reasons], ['unconnected', ['handed_not_linked']]);
  const {expenseId} = ok(await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2}), '渡す');
  // 結んだだけで出金は無い: 未払の取り分 48万円（渡した 0円）
  assert.deepEqual([(await unpaidShares(call, admin, projectId)).state, (await unpaidShares(call, admin, projectId)).yen], ['amount', 480000]);
  // 経費集計シートで整える（請求書の日付・費用区分・税区分。源泉は確定前のまま）→ 源泉 確定前。出金予定の一覧には出ず、源泉未確認の別枠に数える
  await flow.repair(expenseId, 'FICT-RP-FLOW-INV');
  let view = await money(call, admin, projectId);
  assert.deepEqual([lineOf(view).state, lineOf(view).dueOn, lineOf(view).cancellable], ['withholding', '2026-12-25', true]);
  assert.equal(ok(await call(admin, `/expense-payouts?projectId=${projectId}`), '出金予定').excluded.withholding, 1);
  // 源泉を確かめた会計の版（会社に相談して確かめたあとに人が入れる）→ 出金予定（12/25）に乗る
  await flow.confirm(expenseId);
  view = await money(call, admin, projectId);
  assert.deepEqual([lineOf(view).state, lineOf(view).dueOn, lineOf(view).handedYen], ['scheduled', '2026-12-25', 0]);
  const scheduled = ok(await call(admin, `/expense-payouts?projectId=${projectId}`), '出金予定');
  assert.deepEqual(scheduled.rows.flatMap((g) => g.lines).filter((r) => r.id === expenseId).map((r) => r.cash_due_yen), [480000]);
  // 一部を出金 → 一部（取消はできない）。未払の取り分は 48万 − 20万 ＝ 28万円
  await flow.pay(expenseId, 200000);
  view = await money(call, admin, projectId);
  assert.deepEqual([lineOf(view).state, lineOf(view).handedYen, lineOf(view).cancellable, view.hand.progress], ['partial', 200000, false, {done: 0, total: 1}]);
  assert.deepEqual([(await unpaidShares(call, admin, projectId)).yen], [280000]);
  // 残りを出金 → 渡した。渡し終わった（個人の行がすべて渡した・プールなし・前の締めの差なし）。鎖の「渡す」は済み。未払の取り分は 0円
  await flow.pay(expenseId, 280000);
  view = await money(call, admin, projectId);
  assert.deepEqual([lineOf(view).state, lineOf(view).handedYen, view.hand.progress, view.hand.complete, view.chain.find((s) => s.key === 'hand').state],
    ['paid', 480000, {done: 1, total: 1}, true, 'done']);
  const settled = await unpaidShares(call, admin, projectId);
  assert.deepEqual([settled.state, settled.yen], ['amount', 0]);
  // 実費の合計・残金・締めの状態は最後まで変わらない（経費の出金は実費に入らない）
  assert.deepEqual([view.actual.all.exTaxYen, view.remainder.yen, view.close.state], [8000000, 1200000, 'closed']);
});

test('FR-EXP-REMAIN-051 出金の無い渡すは取り消せ（経費の行を取消にする。結びは残る）、同じ行をまた渡せる。出金があれば取り消せず、何も書かない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId} = await seedScenario(db, call, admin, 'FICT-RP-CANCEL');
  const flow = await expenseFlow(db, call, admin);
  const first = ok(await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2}), '渡す1');
  // 未整備の経費の取消
  const cancelled = await cancel(call, admin, projectId, {closingNo: 1, lineSeq: 2, payoutNo: 1});
  assert.equal(cancelled.status, 201, JSON.stringify(cancelled.body));
  const voided = await db.get('SELECT voided_on,replacement_expense_id FROM expense_line_voids WHERE org_id=1 AND expense_id=?', [first.expenseId]);
  assert.deepEqual([typeof voided.voided_on, voided.replacement_expense_id], ['string', null]);
  assert.equal(await count(db, 'remainder_payouts', projectId), 1, '結びの行は残る');
  let view = await money(call, admin, projectId);
  assert.deepEqual([lineOf(view).state, lineOf(view).nextPayoutNo], ['todo', 2]);
  // 取り消した結びはもう取り消せない
  assert.deepEqual(kinds(await cancel(call, admin, projectId, {closingNo: 1, lineSeq: 2, payoutNo: 1})), ['cancelled']);
  // 同じ行をまた渡すと、結びの番号は2
  const second = ok(await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2}), '渡す2');
  assert.equal(second.payoutNo, 2);
  // 整えて源泉を確かめた経費も、出金が無ければ取り消せる（経費の取消と同じ止めを通す）
  await flow.repair(second.expenseId, 'FICT-RP-CANCEL-INV');
  await flow.confirm(second.expenseId);
  ok(await cancel(call, admin, projectId, {closingNo: 1, lineSeq: 2, payoutNo: 2}), '取消2');
  view = await money(call, admin, projectId);
  assert.equal(lineOf(view).state, 'todo');
  // 出金のある渡すは取り消せない（経費の出金の取消を先にする）
  const third = ok(await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2}), '渡す3');
  await flow.repair(third.expenseId, 'FICT-RP-CANCEL-INV3');
  await flow.confirm(third.expenseId);
  await flow.pay(third.expenseId, 100000);
  const refused = await cancel(call, admin, projectId, {closingNo: 1, lineSeq: 2, payoutNo: 3});
  assert.deepEqual([refused.status, kinds(refused)], [409, ['paid']]);
  assert.equal(await db.get('SELECT 1 AS x FROM expense_line_voids WHERE org_id=1 AND expense_id=?', [third.expenseId]), null, '何も書かない');
  // 無い結び・知らない欄
  assert.deepEqual(kinds(await cancel(call, admin, projectId, {closingNo: 1, lineSeq: 2, payoutNo: 9})), ['no_payout']);
  const unknown = await cancel(call, admin, projectId, {closingNo: 1, lineSeq: 2, payoutNo: 3, amountYen: 1});
  assert.deepEqual([unknown.status, unknown.body.details.errors.map((e) => e.field)], [400, ['amountYen']]);
});

test('FR-EXP-REMAIN-047 FR-EXP-REMAIN-049 FR-EXP-REMAIN-051 渡した経費を取消と置き換えで直すと置き換えた経費で読み、置き換えた経費を取り消すと（鎖の先が置き換えなしの取消）同じ行をまた渡せる。アプリと DB の読みは同じ', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId, lp} = await seedScenario(db, call, admin, 'FICT-RP-CHAIN');
  const flow = await expenseFlow(db, call, admin);
  const first = ok(await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2}), '渡す');
  await flow.repair(first.expenseId, 'FICT-RP-CHAIN-INV');
  await flow.confirm(first.expenseId);
  assert.equal(await liveInDb(db, projectId, lp), true);
  // 経費の側で直す（同じ額・同じ支払先。出金予定日は請求書の 12/25 のまま）: 渡すは生きたまま、いまの経費は置き換えた経費
  const replaced = await flow.correct(first.expenseId, {projectId, partnerId: lp});
  let view = await money(call, admin, projectId);
  assert.deepEqual([lineOf(view).state, lineOf(view).expenseId, lineOf(view).payoutNo, lineOf(view).cancellable], ['scheduled', replaced.id, 1, true]);
  assert.equal(await liveInDb(db, projectId, lp), true, 'DB も生きていると読む');
  assert.deepEqual(kinds(await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2})), ['handed']);
  // 渡すを取り消す（置き換えた経費を置き換えなしで取り消す）: 鎖の先が取消なので、アプリも DB も渡すは生きていないと読む
  ok(await cancel(call, admin, projectId, {closingNo: 1, lineSeq: 2, payoutNo: 1}), '取消');
  const voided = await db.get('SELECT replacement_expense_id FROM expense_line_voids WHERE org_id=1 AND expense_id=?', [replaced.id]);
  assert.equal(voided.replacement_expense_id, null);
  view = await money(call, admin, projectId);
  assert.deepEqual([lineOf(view).state, lineOf(view).nextPayoutNo, view.hand.progress], ['todo', 2, {done: 0, total: 1}]);
  assert.equal(await liveInDb(db, projectId, lp), false, 'DB も生きていないと読む');
  // 生きていない行への次の結びでも、経費は行に合っていなければ DB が断る（鎖の読みが「生きている」に倒れると、この確かめが飛ぶ）
  const wrong = Number((await db.get(`INSERT INTO expenses(org_id,project_id,work_id,partner_id,incurred_on,accounting_month,category,description,actual_ex_tax,tax_amount,
    actual_inc_tax) VALUES(1,?,NULL,?,'2026-12-04','2026-12','残金の取り分','架空',480001,0,480001) RETURNING id`, [projectId, lp])).id);
  await rejects(db.run('INSERT INTO remainder_payouts(org_id,project_id,closing_no,line_seq,payout_no,expense_id,created_by) VALUES(1,?,1,2,2,?,1)', [projectId, wrong]),
    'raise', /expense does not match the line/);
  assert.deepEqual(kinds(await cancel(call, admin, projectId, {closingNo: 1, lineSeq: 2, payoutNo: 1})), ['cancelled']);
  // 同じ行をまた渡せる（結びの番号は2）。案件の BS の未払の取り分は 48万円
  const second = ok(await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2}), '渡す2');
  assert.equal(second.payoutNo, 2);
  assert.deepEqual([(await unpaidShares(call, admin, projectId)).state, (await unpaidShares(call, admin, projectId)).yen], ['amount', 480000]);
});

test('FR-EXP-REMAIN-049 FR-EXP-PLBS-021 置き換えた経費の額が締めの行と違えば（47万円）、全額を出金しても渡したと言わず「額・支払先の不一致」で止め、案件の BS の未払の取り分は出さない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId, lp} = await seedScenario(db, call, admin, 'FICT-RP-MISMATCH');
  const flow = await expenseFlow(db, call, admin);
  const first = ok(await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2}), '渡す');
  await flow.repair(first.expenseId, 'FICT-RP-MISMATCH-INV');
  await flow.confirm(first.expenseId);
  const replaced = await flow.correct(first.expenseId, {projectId, partnerId: lp, exTaxYen: 470000});
  let view = await money(call, admin, projectId);
  assert.deepEqual([lineOf(view).state, lineOf(view).expenseId, view.hand.step, view.chain.find((s) => s.key === 'hand').state], ['mismatch', replaced.id, 'stop', 'stop']);
  const cell = await unpaidShares(call, admin, projectId);
  assert.deepEqual([cell.state, cell.reasons], ['unavailable', ['handed_mismatch']]);
  await flow.pay(replaced.id, 470000, {version: 1});
  view = await money(call, admin, projectId);
  assert.deepEqual([lineOf(view).state, lineOf(view).handedYen, view.hand.progress, view.hand.complete], ['mismatch', 470000, {done: 0, total: 1}, false]);
  assert.deepEqual((await unpaidShares(call, admin, projectId)).reasons, ['handed_mismatch']);
  // 生きている渡すなので、同じ行にまた渡せない（DB も断る）。出金があるので取り消せない（経費の側で直す）
  const again = await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2});
  assert.deepEqual([again.status, kinds(again), again.body.details.problems[0].state], [409, ['handed'], 'mismatch']);
  assert.equal(await liveInDb(db, projectId, lp), true);
  assert.deepEqual(kinds(await cancel(call, admin, projectId, {closingNo: 1, lineSeq: 2, payoutNo: 1})), ['paid']);
});

test('FR-EXP-REMAIN-049 FR-EXP-REMAIN-051 源泉を控除した出金（43.0992万円・源泉 4.9008万円）を取り消すと、渡した額は 0円に戻って出金予定になり、渡すを取り消せる', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId} = await seedScenario(db, call, admin, 'FICT-RP-WITHHELD');
  const flow = await expenseFlow(db, call, admin);
  const {expenseId} = ok(await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2}), '渡す');
  await flow.repair(expenseId, 'FICT-RP-WITHHELD-INV');
  await flow.confirm(expenseId, {withholdingYen: 49008});
  // 渡すの取消（経費の取消）の日は今日なので、出金は昨日・出金の取消は今日にする（取消の日は出金と出金の取消の日より前にできない）
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() + 9 * 3600 * 1000 - 24 * 3600 * 1000).toISOString().slice(0, 10);
  const payment = await flow.pay(expenseId, 430992, {withheldYen: 49008, paidOn: yesterday});
  let view = await money(call, admin, projectId);
  assert.deepEqual([lineOf(view).state, lineOf(view).handedYen, lineOf(view).cancellable], ['paid', 480000, false]);
  await flow.reverse(payment.id, {reversedOn: today});
  view = await money(call, admin, projectId);
  assert.deepEqual([lineOf(view).state, lineOf(view).handedYen, lineOf(view).pendingYen, lineOf(view).cancellable], ['scheduled', 0, 480000, true]);
  ok(await cancel(call, admin, projectId, {closingNo: 1, lineSeq: 2, payoutNo: 1}), '取消');
  assert.equal(lineOf(await money(call, admin, projectId)).state, 'todo');
});

test('FR-EXP-REMAIN-050 FR-EXP-REMAIN-052 FR-EXP-PLBS-021 締めたあとに材料が変わると決め直すまで渡せず、締め直すと前の締めで渡した額といまの締めの額の過払いを出して渡せず、案件の BS の未払の取り分は出さない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId, workId, lp} = await seedScenario(db, call, admin, 'FICT-RP-RECLOSE');
  const flow = await expenseFlow(db, call, admin);
  const {expenseId} = ok(await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2}), '渡す');
  await flow.repair(expenseId, 'FICT-RP-RECLOSE-INV');
  await flow.confirm(expenseId);
  await flow.pay(expenseId, 480000);
  // 決めたあとに請求が1件届いた（税抜 10万円）: 締めの材料が変わったので、決め直すまで渡せない（締め1 の行も）
  const added = ok(await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [human('2026-10-10', 'F', '架空の追加', 100000)]}}), '請求');
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: added.lineIds}}), '確認');
  let view = await money(call, admin, projectId);
  assert.equal(view.close.state, 'changed');
  assert.deepEqual(kinds(await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2})), ['reclose', 'handed']);
  // 決め直す（締め2: 残金 110万円 → 会社 66万円・個人L 44万円）。締め1 で L へ渡した 48万円は消さず、いまの締めの 44万円との過払い 4万円を出す
  ok(await close(call, admin, projectId), '締め2');
  view = await money(call, admin, projectId);
  assert.deepEqual([view.hand.closingNo, lineOf(view).yen, lineOf(view).state], [2, 440000, 'blocked']);
  assert.deepEqual(view.hand.earlier.map((e) => [e.partnerId, e.closingNos, e.handedYen, e.pendingYen, e.decidedYen, e.diffYen, e.kind]),
    [[lp, [1], 480000, 0, 440000, -40000, 'over_paid']]);
  assert.deepEqual([view.hand.complete, view.chain.find((s) => s.key === 'hand').state, view.now], [false, 'stop', 'hand']);
  const refused = await hand(call, admin, projectId, {closingNo: 2, lineSeq: 2});
  assert.deepEqual([refused.status, kinds(refused)], [409, ['earlier_payout']]);
  assert.deepEqual([refused.body.details.problems[0].diffYen, refused.body.details.problems[0].diffKind], [-40000, 'over_paid']);
  // 案件の BS: 受け取り手ごとの過不足を和で隠さないよう、未払の取り分は「出せない」（締め直しの差）
  const cell = await unpaidShares(call, admin, projectId);
  assert.deepEqual([cell.state, cell.reasons], ['unavailable', ['handed_reclose']]);
  // 締め1 の結びは消えていない
  assert.equal(await count(db, 'remainder_payouts', projectId), 1);
  // 古い画面（締め1）からの渡すは not_latest
  assert.deepEqual(kinds(await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2})), ['not_latest']);
});

test('FR-EXP-REMAIN-050 締め直す前の渡すが出金前なら、前の締めの渡すを取り消すと、いまの締めの行を渡せる（不足も過払いも黙って消さず、取り消すのは人）', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId, workId, lp} = await seedScenario(db, call, admin, 'FICT-RP-SHORT');
  ok(await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2}), '渡す（締め1）');
  // 実費の行を取り消して置き換える（10万円減る）→ 決め直す（締め2: 残金 130万円 → 個人L 52万円）
  const lines = ok(await call(admin, `/expenses/works/${workId}/actual-lines`), '実費').lines;
  const target = lines.find((l) => l.exTaxYen === 2500000);
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/${target.id}/void`, {method: 'POST', payload: {reason: '架空の直し',
    replacement: human('2026-10-02', 'F', '架空の支払先2', 2400000)}}), '取消と置き換え');
  const fresh = ok(await call(admin, `/expenses/works/${workId}/actual-lines`), '実費').lines.filter((l) => l.unconfirmed).map((l) => l.id);
  if (fresh.length) ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: fresh}}), '確認');
  ok(await close(call, admin, projectId), '締め2');
  let view = await money(call, admin, projectId);
  // 締め1 の渡す（出金予定 48万円・出金 0円）と、いまの締めの 52万円の不足 4万円
  assert.deepEqual(view.hand.earlier.map((e) => [e.partnerId, e.handedYen, e.pendingYen, e.decidedYen, e.diffYen, e.kind, e.payouts.map((p) => p.cancellable)]),
    [[lp, 0, 480000, 520000, 40000, 'short', [true]]]);
  assert.equal(lineOf(view).state, 'blocked');
  // 人が前の締めの渡すを取り消すと、差の記録は無くなり、いまの締めの 52万円を渡せる
  ok(await cancel(call, admin, projectId, {closingNo: 1, lineSeq: 2, payoutNo: 1}), '前の締めの取消');
  view = await money(call, admin, projectId);
  assert.deepEqual([view.hand.earlier, lineOf(view).state], [[], 'todo']);
  const handed = ok(await hand(call, admin, projectId, {closingNo: 2, lineSeq: 2}), '渡す（締め2）');
  assert.equal(Number((await db.get('SELECT actual_ex_tax FROM expenses WHERE org_id=1 AND id=?', [handed.expenseId])).actual_ex_tax), 520000);
});

test('FR-EXP-REMAIN-034 FR-EXP-REMAIN-038 渡すの状態は管理者と財務の権限のある編集担当が読め、渡す・取り消すは管理者の人のログインだけで、AI・編集担当・制作担当・別の組織の人は何も書けない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const editor = await login(EMAIL.editor);
  const production = await login(EMAIL.production);
  const outsider = await login(EMAIL.outsider);
  const ai = await aiApp(db);
  const {projectId} = await seedScenario(db, call, admin, 'FICT-RP-ROLE');
  const path = `/expenses/projects/${projectId}/remainder-payouts`;
  const payload = {closingNo: 1, lineSeq: 2};
  // この受け口は AI の書き込みの許可の一覧に載っていない（受け口より手前で断る）
  assert.equal(allowedAiWrite('POST', `/api${path}`), null);
  assert.equal(allowedAiWrite('POST', `/api${path}/cancel`), null);
  assert.equal((await ai(path, {method: 'POST', payload})).status, 403);
  assert.equal((await ai(`${path}/cancel`, {method: 'POST', payload: {...payload, payoutNo: 1}})).status, 403);
  // 編集担当: 所属の無い案件は 403。編集の権限で所属すると渡すの状態を読めるが、渡せない
  assert.deepEqual([(await call(editor, path, {method: 'POST', payload})).status, (await call(editor, path, {method: 'POST', payload})).body.error], [403, FORBIDDEN]);
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(1,?,2,'edit')", [projectId]);
  const read = await money(call, editor, projectId);
  assert.deepEqual([read.canHand, lineOf(read).state], [false, 'todo']);
  assert.equal((await call(editor, path, {method: 'POST', payload})).status, 403);
  // 制作担当と別の組織の管理者には、ある案件も無い案件も同じ 403
  for (const id of [projectId, 999999]) {
    for (const who of [production, outsider]) {
      const refused = await call(who, `/expenses/projects/${id}/remainder-payouts`, {method: 'POST', payload});
      assert.deepEqual([refused.status, refused.body.error], [403, FORBIDDEN]);
    }
  }
  assert.equal(await count(db, 'remainder_payouts', projectId), 0, '断った書き込みは何も残さない');
  // 型が受託制作でない案件は、書ける人には 409
  const acquisition = await createProject(db, 'FICT-RP-ACQ', {projectType: 'acquisition', earningType: 'acquisition'});
  assert.equal((await call(admin, `/expenses/projects/${acquisition}/remainder-payouts`, {method: 'POST', payload})).status, 409);
  // 管理者の人のログインは渡せ、編集担当も渡したの状態を読める
  ok(await hand(call, admin, projectId, payload), '渡す');
  assert.equal(lineOf(await money(call, editor, projectId)).state, 'unready');
});

test('FR-EXP-REMAIN-047 FR-EXP-REMAIN-052 締めが無い・行が無い・会社やプールの行・知らない欄は何も書かずに断り、読んだあとに締めの材料が変わったら止めの行の値が合わずに何も書かない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const open = await seedScenario(db, call, admin, 'FICT-RP-NONE', {closed: false});
  const none = await hand(call, admin, open.projectId, {closingNo: 1, lineSeq: 2});
  assert.deepEqual([none.status, kinds(none)], [409, ['no_closing']]);
  const pooled = await seedScenario(db, call, admin, 'FICT-RP-POOL', {destinations: [{kind: 'company', shareBps: 5000}, {kind: 'person', partySeq: 2, shareBps: 3000},
    {kind: 'pool', shareBps: 2000, poolHolding: 'keep_in_company', poolTarget: 'undecided'}]});
  const view = await money(call, admin, pooled.projectId);
  assert.deepEqual([view.hand.lines.map((l) => [l.lineSeq, l.yen]), view.hand.pool.map((p) => [p.seq, p.yen])], [[[2, 360000]], [[3, 240000]]]);
  assert.deepEqual(kinds(await hand(call, admin, pooled.projectId, {closingNo: 1, lineSeq: 1})), ['no_line']);
  assert.deepEqual(kinds(await hand(call, admin, pooled.projectId, {closingNo: 1, lineSeq: 3})), ['not_person']);
  assert.deepEqual(kinds(await hand(call, admin, pooled.projectId, {closingNo: 1, lineSeq: 9})), ['no_line']);
  const unknown = await hand(call, admin, pooled.projectId, {closingNo: 1, lineSeq: 2, yen: 1});
  assert.deepEqual([unknown.status, unknown.body.details.errors.map((e) => e.field)], [400, ['yen']]);
  // 渡しても、プールの行の渡し方は未決なので渡し終わらない
  const handed = ok(await hand(call, admin, pooled.projectId, {closingNo: 1, lineSeq: 2}), '渡す');
  assert.equal((await money(call, admin, pooled.projectId)).hand.complete, false);
  assert.equal(await count(db, 'remainder_payouts', pooled.projectId), 1);
  // 読んだあとに締めの材料（実費の行）が commit されたら、渡すの batch は止めの行で断る（経費の行も結びも書かない）
  const stale = await readCloseMark(db, 1, open.projectId);
  const workId = Number((await db.get('SELECT id FROM works WHERE org_id=1 AND project_id=?', [pooled.projectId])).id);
  const mark = await readCloseMark(db, 1, pooled.projectId);
  ok(await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: [human('2026-10-10', 'F', '架空の追加', 100000)]}}), '請求');
  const expensesBefore = await count(db, 'expenses', pooled.projectId);
  await assert.rejects(addRemainderPayout(db, 1, pooled.projectId, {closingNo: 1, lineSeq: 2, payoutNo: 2, mark, createdBy: ADMIN,
    expense: {id: handed.expenseId + 1000, workId: null, partnerId: pooled.lp, incurredOn: '2026-12-04', accountingMonth: '2026-12', category: '残金の取り分',
      description: '架空', exTaxYen: 360000, taxYen: 0, incTaxYen: 360000}}), (error) => isGuardViolation(error));
  assert.deepEqual([await count(db, 'expenses', pooled.projectId), await count(db, 'remainder_payouts', pooled.projectId)], [expensesBefore, 1]);
  assert.ok(Number.isSafeInteger(stale));
});

test('FR-EXP-REMAIN-021 FR-EXP-REMAIN-049 お金の1枚と案件の PL・BS を読んでも、渡すの記録も経費も書かない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  const {projectId} = await seedScenario(db, call, admin, 'FICT-RP-READ');
  ok(await hand(call, admin, projectId, {closingNo: 1, lineSeq: 2}), '渡す');
  const before = await writeMark(db);
  await money(call, admin, projectId);
  ok(await call(admin, `/expenses/projects/${projectId}/plbs`), 'PL・BS');
  assert.deepEqual(await writeMark(db), before);
});
