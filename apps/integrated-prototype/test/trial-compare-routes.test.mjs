// 作品ごとのシナリオの比較の受け口（src/planning/trial-compare/trial-compare-routes.mjs）と、企画の試算の原本を置いたときの写しの版（kikaku-routes.mjs）。
// ON_TEST_DB=pg で同じ試験が PostgreSQL で流れる。期待値は要件 docs/requirements/planning/trial-compare.md と架空の試算（test/trial-compare-fixture.mjs）から手で計算した値
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {identityForEmail} from '../src/session-org.mjs';
import {bookBase64, fourSheetRows, threeStageRows, withUnsavedFormula} from './trial-compare-fixture.mjs';

async function appWithLogin(db) {
  const app = createApp({db, mode: 'local'});
  const login = async (email) => {
    const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };
  const call = async (cookie, path, {method = 'GET', payload} = {}) => {
    const response = await app.request(`/api${path}`, {method, headers: {cookie, ...(payload ? {'content-type': 'application/json'} : {})}, body: payload ? JSON.stringify(payload) : undefined});
    return {status: response.status, body: await response.json()};
  };
  return {login, call};
}

async function project(call, admin, code) {
  const made = await call(admin, '/planning/kikaku/projects', {method: 'POST', payload: {code, title: '架空の作品'}});
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return made.body.id;
}
const putTrial = (call, cookie, id, base64, fileName = '架空の試算.xlsx') =>
  call(cookie, `/planning/kikaku/${id}/documents`, {method: 'POST', payload: {kind: 'trial', fileName, mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', base64}});
const count = async (db, table) => Number((await db.get(`SELECT COUNT(*) AS n FROM ${table}`)).n);

test('FR-PLAN-TRIAL-013 FR-PLAN-TRIAL-008 FR-PLAN-TRIAL-010 企画の試算の原本に xlsx を置くと写しの版が足され、作品ごとの比較が試算と予算書の最新の版から出る', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const id = await project(call, admin, 'TC-T1');
  const empty = await call(admin, `/planning/projects/${id}/trial-compare`);
  assert.equal(empty.status, 200);
  assert.equal(empty.body.status, 'no_trial');

  const put = await putTrial(call, admin, id, bookBase64(fourSheetRows()));
  assert.equal(put.status, 201, JSON.stringify(put.body));
  assert.deepEqual(put.body.trialBook, {added: true, versionNo: 1, form: 'four_sheet', scenarioCount: 3});
  const budget = await call(admin, `/planning/projects/${id}/budget/versions`, {method: 'POST',
    payload: {reason: '架空の見積り', managementFeeYen: 500000, contingencyYen: 500000, lines: [{categoryCode: 'A', name: '脚本料', amountExTaxYen: 6000000}]}});
  assert.equal(budget.status, 201, JSON.stringify(budget.body));

  const compared = await call(admin, `/planning/projects/${id}/trial-compare?targetMargin=67`);
  assert.equal(compared.status, 200, JSON.stringify(compared.body));
  assert.equal(compared.body.status, 'ready');
  assert.deepEqual([compared.body.trial.source, compared.body.trial.versionNo, compared.body.trial.sourceFileName, compared.body.budget], ['book', 1, '架空の試算.xlsx', {versionNo: 1, productionCostYen: 7000000}]);
  assert.deepEqual(compared.body.columns.map((c) => [c.label, c.revenueYen, c.profitYen, c.recoveryTotalBps, c.recoveryProductionBps, c.marginBps, c.paybackMonth, c.otherCostYen, c.targetRevenueYen]), [
    ['下限（架空の前作A）', 3500000, -6500000, 3500, 5000, -18571, null, 3000000, 30303031],
    ['good', 13000000, 3000000, 13000, 18571, 2307, '2027-10', 3000000, 30303031],
    ['上限（架空の前作B）', 20000000, 10000000, 20000, 28571, 5000, '2027-08', 3000000, 30303031],
  ]);
  const list = await call(admin, '/planning/trial-compare');
  assert.deepEqual(list.body.projects.find((p) => p.id === id), {id, code: 'TC-T1', title: '架空の作品', bookVersionNo: 1, screenTrialRevision: null, budgetVersionNo: 1});
  // 目標の粗利率の読めない値は 400
  assert.equal((await call(admin, `/planning/projects/${id}/trial-compare?targetMargin=100`)).status, 400);
  assert.equal((await call(admin, `/planning/projects/${id}/trial-compare?targetMargin=abc`)).status, 400);
});

test('FR-PLAN-TRIAL-014 読めない試算の原本は置けるが写しを作らずに理由を返し、同じ原本から2つの版を作らない。新しい原本は次の版になる', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const id = await project(call, admin, 'TC-T2');
  const unsaved = await putTrial(call, admin, id, Buffer.from(withUnsavedFormula(fourSheetRows())).toString('base64'), '未計算.xlsx');
  assert.equal(unsaved.status, 201);
  assert.equal(unsaved.body.trialBook.added, false);
  assert.match(unsaved.body.trialBook.error, /Excel で開いて保存してから入れてください/);
  const pdf = await putTrial(call, admin, id, Buffer.from('架空の PDF').toString('base64'), '試算.pdf');
  assert.equal(pdf.status, 201);
  assert.match(pdf.body.trialBook.error, /xlsx として読めません/);
  assert.equal(await count(db, 'planning_trial_books'), 0);

  const first = await putTrial(call, admin, id, bookBase64(threeStageRows()), '3段.xlsx');
  assert.equal(first.body.trialBook.versionNo, 1);
  const again = await call(admin, `/planning/projects/${id}/trial-books`, {method: 'POST', payload: {documentId: first.body.documentId}});
  assert.deepEqual([again.status, again.body.added, again.body.versionNo], [200, false, 1]);
  const second = await putTrial(call, admin, id, bookBase64(fourSheetRows()), '4シート.xlsx');
  assert.equal(second.body.trialBook.versionNo, 2);
  assert.equal(await count(db, 'planning_trial_books'), 2);
  assert.equal((await call(admin, `/planning/projects/${id}/trial-compare`)).body.trial.formLabel, '4シートの型');
  // 写しの版は書き換え・消せない
  await assert.rejects(db.run('DELETE FROM planning_trial_book_months WHERE org_id=1'), (e) => e.dbError?.kind === 'raise');
  await assert.rejects(db.run("UPDATE planning_trial_book_scenarios SET label='x' WHERE org_id=1"), (e) => e.dbError?.kind === 'raise');
});

test('FR-PLAN-TRIAL-015 置いてある試算の原本を読み直す受け口は、案件の試算の原本だけを読み、読めない原本は 422、知らない欄は 400', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const id = await project(call, admin, 'TC-T3');
  const other = await project(call, admin, 'TC-T3B');
  const unsaved = await putTrial(call, admin, id, Buffer.from(withUnsavedFormula(fourSheetRows())).toString('base64'), '未計算.xlsx');
  const reread = await call(admin, `/planning/projects/${id}/trial-books`, {method: 'POST', payload: {documentId: unsaved.body.documentId}});
  assert.equal(reread.status, 422);
  assert.match(reread.body.error, /数式の値が保存されていません/);
  // 別の案件の原本・試算でない原本は読まない
  const deck = await call(admin, `/planning/kikaku/${id}/documents`, {method: 'POST', payload: {kind: 'material', fileName: 'm.xlsx', base64: bookBase64(fourSheetRows())}});
  assert.equal((await call(admin, `/planning/projects/${id}/trial-books`, {method: 'POST', payload: {documentId: deck.body.documentId}})).status, 404);
  assert.equal((await call(admin, `/planning/projects/${other}/trial-books`, {method: 'POST', payload: {documentId: unsaved.body.documentId}})).status, 404);
  const extra = await call(admin, `/planning/projects/${id}/trial-books`, {method: 'POST', payload: {documentId: unsaved.body.documentId, form: 'x'}});
  assert.equal(extra.status, 400);
  assert.match(extra.body.error, /知らない欄です（受け付ける欄: documentId・reason）/);
  assert.equal((await call(admin, `/planning/projects/${id}/trial-books`, {method: 'POST', payload: {documentId: 'x'}})).status, 400);
  // 読めるブックの原本を material から trial に結び直すと読める
  const linked = await call(admin, `/planning/kikaku/${id}/documents/link`, {method: 'POST', payload: {kind: 'trial', documentId: deck.body.documentId}});
  assert.equal(linked.status, 201, JSON.stringify(linked.body));
  assert.equal(linked.body.trialBook.added, true);
});

test('FR-PLAN-TRIAL-016 制作担当と別の組織には一覧も比較も読み直しも 403 で、案件の有無を見せない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const id = await project(call, admin, 'TC-T4');
  const put = await putTrial(call, admin, id, bookBase64(fourSheetRows()));
  for (const email of ['production@openingnight.invalid', 'outsider@other.invalid']) {
    const cookie = await login(email);
    const list = await call(cookie, '/planning/trial-compare');
    if (email.startsWith('production')) assert.equal(list.status, 403);
    else assert.equal(list.body.projects.some((p) => p.id === id), false);
    assert.equal((await call(cookie, `/planning/projects/${id}/trial-compare`)).status, 403);
    assert.equal((await call(cookie, `/planning/projects/999999/trial-compare`)).status, 403);
    assert.equal((await call(cookie, `/planning/projects/${id}/trial-books`, {method: 'POST', payload: {documentId: put.body.documentId}})).status, 403);
  }
});

test('FR-PLAN-TRIAL-017 比べる試算は、xlsx の写しと企画の画面の試算のうち新しい方', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const id = await project(call, admin, 'TC-T5');
  const screen = await call(admin, `/planning/kikaku/${id}/trials`, {method: 'POST', payload: {template: true, costTotalYen: 4000000, firstMonth: '2027-01', expectedRevision: 0}});
  assert.equal(screen.status, 201, JSON.stringify(screen.body));
  const first = await call(admin, `/planning/projects/${id}/trial-compare`);
  assert.deepEqual([first.body.trial.source, first.body.columns.map((c) => c.label)], ['screen', ['even', 'good', 'MAX']]);
  // あとから入れた写し（同じ秒に入ったときも写しを先にする）
  await putTrial(call, admin, id, bookBase64(threeStageRows()));
  const second = await call(admin, `/planning/projects/${id}/trial-compare`);
  assert.equal(second.body.trial.source, 'book');
  assert.deepEqual(second.body.columns.map((c) => c.revenueYen), [4000000, 5000000, 10000000]);
});

test('FR-PLAN-TRIAL-019 AI（サービストークン）は、staging では企画に原本を置いて写しの版を足せる（企画書は下書きだけ）。staging でない Worker では原本を置けず、読み直しだけができる', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const id = await project(call, admin, 'TC-T6');
  // 人が置いた原本（読めない形）を、あとで AI が読み直す。読み直しは読めないので 422 だが、許可の一覧では断らない
  const unsaved = await putTrial(call, admin, id, Buffer.from(withUnsavedFormula(fourSheetRows())).toString('base64'), '未計算.xlsx');
  const linked = await call(admin, `/planning/kikaku/${id}/documents`, {method: 'POST', payload: {kind: 'material', fileName: 'm.xlsx', base64: bookBase64(fourSheetRows())}});
  await call(admin, `/planning/kikaku/${id}/documents/link`, {method: 'POST', payload: {kind: 'trial', documentId: linked.body.documentId}});
  const identity = await identityForEmail(db, 'admin@openingnight.invalid', '', Date.now());
  const aiApp = (aiStage) => {
    const app = createApp({db, mode: 'worker', aiStage, authenticate: async () => ({...identity, via: 'service_token', auth_kind: 'service_token'})});
    return async (path, payload) => {
      const response = await app.request(`/api${path}`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(payload)});
      return {status: response.status, body: await response.json()};
    };
  };
  const production = aiApp(null);
  const staging = aiApp('staging');
  assert.equal((await production(`/planning/projects/${id}/trial-books`, {documentId: unsaved.body.documentId})).status, 422);
  const before = await count(db, 'planning_trial_books');
  // staging でない Worker（本番）では、AI は原本を置けず、結ぶこともできない
  const put = await production(`/planning/kikaku/${id}/documents`, {kind: 'trial', fileName: 'ai.xlsx', base64: bookBase64(threeStageRows())});
  assert.equal(put.status, 403);
  assert.equal((await production(`/planning/kikaku/${id}/documents/link`, {kind: 'trial', documentId: unsaved.body.documentId})).status, 403);
  assert.equal(await count(db, 'planning_trial_books'), before);
  const reread = await production(`/planning/projects/${id}/trial-books`, {documentId: linked.body.documentId});
  assert.deepEqual([reread.status, reread.body.added, reread.body.versionNo], [200, false, 1]);
  // staging では、AI が試算を置くと受け口がその場で写しの版を足す
  const placed = await staging(`/planning/kikaku/${id}/documents`, {kind: 'trial', fileName: 'ai.xlsx', base64: bookBase64(threeStageRows())});
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  assert.equal(await count(db, 'planning_trial_books'), before + 1);
  // 企画書は下書きなら置け、提出版の印は断る（人が付ける）
  const draftDeck = await staging(`/planning/kikaku/${id}/documents`, {kind: 'deck', fileName: '企画書.pptx', base64: Buffer.from('fict-deck').toString('base64')});
  assert.equal(draftDeck.status, 201, JSON.stringify(draftDeck.body));
  const submitted = await staging(`/planning/kikaku/${id}/documents`, {kind: 'deck', role: 'submitted', submittedOn: '2026-11-28', fileName: '提出.pptx', base64: Buffer.from('fict-deck-2').toString('base64')});
  assert.equal(submitted.status, 403);
  assert.match(submitted.body.error, /提出版/);
  const submittedLink = await staging(`/planning/kikaku/${id}/documents/link`, {kind: 'deck', role: 'submitted', submittedOn: '2026-11-28', documentId: linked.body.documentId});
  assert.equal(submittedLink.status, 403);
});

test('FR-PLAN-KIKAKU-057 企画の1件に、売上試算の xlsx の写しの最新の版が比較と同じ数字で出て、試算の揃いと企画書の試算のページが埋まる', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const id = await project(call, admin, 'TC-T7');
  const before = await call(admin, `/planning/kikaku/${id}`);
  assert.equal(before.status, 200, JSON.stringify(before.body));
  assert.deepEqual([before.body.trialBook, before.body.trialShown, before.body.readiness.marks.find((m) => m.key === 'trial').done], [null, null, false]);
  assert.equal(before.body.board.pages.find((p) => p.no === 27).state, 'none');

  await putTrial(call, admin, id, bookBase64(fourSheetRows()));
  const after = await call(admin, `/planning/kikaku/${id}`);
  const book = after.body.trialBook;
  assert.deepEqual([book.versionNo, book.form, book.sourceFileName, after.body.trialShown], [1, 'four_sheet', '架空の試算.xlsx', 'book']);
  // 数字は作品ごとの比較（FR-PLAN-TRIAL-008）と同じ。総事業費 1,000万円・3つのシナリオ
  assert.deepEqual(book.columns.map((c) => [c.label, c.revenueYen, c.totalCostYen, c.profitYen, c.recoveryTotalBps, c.marginBps, c.paybackMonth]), [
    ['下限（架空の前作A）', 3500000, 10000000, -6500000, 3500, -18571, null],
    ['good', 13000000, 10000000, 3000000, 13000, 2307, '2027-10'],
    ['上限（架空の前作B）', 20000000, 10000000, 10000000, 20000, 5000, '2027-08'],
  ]);
  assert.equal(after.body.readiness.marks.find((m) => m.key === 'trial').done, true);
  assert.equal(after.body.board.pages.find((p) => p.no === 27).state, 'confirmed');
  // 写しのあとに画面の試算（型から作った空の版）を足しても、写しは消えずに残る（どちらをまとめに出すかは newerTrialSource。trial-compare-model の試験）
  const screen = await call(admin, `/planning/kikaku/${id}/trials`, {method: 'POST', payload: {template: true, costTotalYen: 0, firstMonth: '2027-01', expectedRevision: 0}});
  assert.equal(screen.status, 201, JSON.stringify(screen.body));
  const both = await call(admin, `/planning/kikaku/${id}`);
  assert.deepEqual([both.body.trial.revision, both.body.trialBook.versionNo, both.body.trialBook.columns[1].revenueYen], [1, 1, 13000000]);
});
