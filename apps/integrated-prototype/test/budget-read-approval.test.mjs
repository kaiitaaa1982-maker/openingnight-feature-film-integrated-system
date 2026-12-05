// 予算書の読み取りの定義の版を足す・予行する・判定する受け口（src/planning/budget/budget-read-routes.mjs。移行 0066・0070）を、API と DB で確かめる。
// ON_TEST_DB=pg で同じ試験が PostgreSQL で流れる。期待値は要件 docs/requirements/planning/budget-book.md の FR-PLAN-BUDGET-044〜052 と、
// 架空の3つ目の書式（test/fixtures/folder-budget/ の fictionalThirdFormatSheets。額は生成の注記に手で書いた値）から手で書いた。
// AI（サービストークン）で入った要求は、Worker の認証（cloud-worker.mjs）が identity.auth_kind='service_token' を付ける。ここでは同じ形の identity を渡す
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {identityForEmail} from '../src/session-org.mjs';
import {BUDGET_READ_SEEDS} from '../src/planning/budget/budget-read-seeds.mjs';
import {buildBudgetXlsx, fictionalThirdFormatSheets, thirdFormatDefinition} from './fixtures/folder-budget/build-budget-xlsx.mjs';

const BASE = '/planning/budget-read-definitions';
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const xlsx = (sheets) => Buffer.from(buildBudgetXlsx(sheets)).toString('base64');
const THIRD = xlsx(fictionalThirdFormatSheets());
// キーを並べ替えた JSON（試験の側で独立に書く。サーバーが保存する正規の文字と同じになるはず）
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
const canonical = (v) => JSON.stringify(sorted(v));

async function harness(db) {
  const app = createApp({db, mode: 'local'});
  const login = async (email) => {
    const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };
  const send = (target, cookie) => async (path, {method = 'GET', payload} = {}) => {
    const response = await target.request(`/api${path}`, {method, headers: {...(cookie ? {cookie} : {}), ...(payload ? {'content-type': 'application/json'} : {})},
      body: payload ? JSON.stringify(payload) : undefined});
    return {status: response.status, body: await response.json()};
  };
  // サービストークンで入った管理者（Worker と同じく auth_kind を付けた identity を認証が返す）
  const serviceApp = createApp({db, mode: 'worker', authenticate: async () => ({...await identityForEmail(db, 'admin@openingnight.invalid', '', Date.now()), auth_kind: 'service_token'})});
  return {
    admin: send(app, await login('admin@openingnight.invalid')),
    editor: send(app, await login('editor@openingnight.invalid')),
    production: send(app, await login('production@openingnight.invalid')),
    ai: send(serviceApp, null),
  };
}
const importBook = (call, base64 = THIRD) => call('/planning/projects/1/budget/import', {method: 'POST', payload: {fileName: '予算書_架空_英文.xlsx', base64}});
const previewOf = (call, profileId, versionNo, base64 = THIRD) => call(`${BASE}/${profileId}/versions/${versionNo}/previews`, {method: 'POST',
  payload: {fileName: '見本_架空_英文.xlsx', base64}});
const decide = (call, profileId, versionNo, action, previewRunNo) => call(`${BASE}/${profileId}/versions/${versionNo}/decisions`, {method: 'POST',
  payload: {action, reason: '架空の判定', previewRunNo}});
const audits = (db, entityType) => db.all('SELECT user_id,action,entity_id,detail_json FROM audit_log WHERE org_id=1 AND entity_type=? ORDER BY id', [entityType]);

test('FR-PLAN-BUDGET-052 FR-PLAN-BUDGET-044 FR-PLAN-BUDGET-046 FR-PLAN-BUDGET-047 架空の3つ目の書式を、コードを変えずに受け口から定義と版を足し、予行し、人が承認するだけで読める', async (t) => {
  const db = await openTestDb({t});
  const {admin, editor} = await harness(db);
  // 初期値の2つの定義では、3つ目の書式は形違い
  const before = await importBook(admin);
  assert.equal(before.status, 422);
  assert.equal(before.body.details.reason, 'no_header');

  // 編集担当が定義を作る（版1。判定は無いので取り込みには使われない）
  const created = await editor(BASE, {method: 'POST', payload: {definition: thirdFormatDefinition(), reason: '英文の書式を足す', definitionHash: '0'.repeat(64)}});
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const profileId = created.body.profileId;
  // 指紋は届いた値ではなく、サーバーが正規化した JSON から取る
  assert.equal(created.body.definitionHash, sha256(canonical(thirdFormatDefinition())));
  assert.equal((await importBook(admin)).status, 422, '判定の無い版は使わない');

  // 予行（使用中の版が無いので比べる版は無く、読めない行だけを出す）。予算書の版は作らない
  const first = await previewOf(editor, profileId, 1);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(first.body.baselineVersionNo, null);
  assert.deepEqual(first.body.candidate, {readable: true, reason: null, lineCount: 4, unreadCount: 2, totalExTaxYen: 1730000, totalMatches: false,
    verdict: 'exceptions', failed: 3});
  assert.deepEqual(first.body.changedRows, [{sheet: 'Budget', cell: 'B10', name: 'Drone aerial', before: null, after: 'unread', beforeAmountExTaxYen: null, amountExTaxYen: 120000}]);
  assert.deepEqual(first.body.alert, {kind: 'unread', count: 2});
  assert.match(first.body.resultHash, /^[0-9a-f]{64}$/);
  assert.equal((await admin('/planning/projects/1/budget')).body.versions.length, 0, '予行で予算書の版を作らない');

  // 管理者が承認すると、その版で読める（例外は残る。空撮の小計の区分が決まらない）
  assert.equal((await decide(admin, profileId, 1, 'approve', 1)).status, 201);
  const v1 = await importBook(admin);
  assert.equal(v1.status, 201, JSON.stringify(v1.body));
  assert.deepEqual(v1.body.readDefinition, {name: '英文 Acct・Line item', versionNo: 1});
  assert.equal(v1.body.verdict, 'exceptions');

  // 語を足した版2（AI も人も足せる。ここは編集担当）。足しただけでは使われない
  const added = await editor(`${BASE}/${profileId}/versions`, {method: 'POST', payload: {definition: thirdFormatDefinition({withAerial: true}), reason: 'aerial を F に', baseVersionNo: 1}});
  assert.equal(added.status, 201, JSON.stringify(added.body));
  assert.equal(added.body.versionNo, 2);
  assert.deepEqual((await importBook(admin)).body.readDefinition, {name: '英文 Acct・Line item', versionNo: 1});

  // 予行は使用中の版1と比べ、区分が変わる行だけを出す
  const second = await previewOf(editor, profileId, 2);
  assert.equal(second.status, 201);
  assert.equal(second.body.baselineVersionNo, 1);
  assert.deepEqual([second.body.candidate.lineCount, second.body.candidate.unreadCount, second.body.candidate.totalExTaxYen, second.body.candidate.totalMatches,
    second.body.candidate.verdict], [5, 0, 1850000, true, 'draft_ok']);
  assert.deepEqual([second.body.baseline.lineCount, second.body.baseline.unreadCount], [4, 2]);
  assert.equal(second.body.categoryChanged, 1);
  assert.deepEqual(second.body.changedRows, [{sheet: 'Budget', cell: 'B10', name: 'Drone aerial', before: 'unread', after: 'F', beforeAmountExTaxYen: 120000, amountExTaxYen: 120000}]);
  assert.deepEqual([second.body.amountChanged, second.body.totalChanged, second.body.lineCountChanged, second.body.baselineUnreadable], [0, true, true, false]);
  assert.deepEqual(second.body.alert, {kind: 'category_changed', count: 1});
  // 承認の画面は保存した見本を読み直して同じ結果を出す
  const seen = await admin(`${BASE}/${profileId}/versions/2/preview`);
  assert.equal(seen.status, 200);
  assert.equal(seen.body.sameAsRecorded, true);
  assert.equal(seen.body.resultHash, second.body.resultHash);
  assert.deepEqual(seen.body.changedRows, second.body.changedRows);

  assert.equal((await decide(admin, profileId, 2, 'approve', 1)).status, 201);
  const v2 = await importBook(admin);
  assert.equal(v2.status, 201);
  assert.deepEqual(v2.body.readDefinition, {name: '英文 Acct・Line item', versionNo: 2});
  assert.equal(v2.body.verdict, 'draft_ok');
  const book = (await admin('/planning/projects/1/budget')).body.version;
  assert.equal(book.totals.totalExTaxYen, 1850000);
  assert.deepEqual(book.lines.map((l) => [l.categoryCode, l.name, l.amountExTaxYen]),
    [['B', 'Lead talent Fictional Actor A', 800000], ['B', 'Supporting talent', 300000], ['F', 'Camera package', 180000], ['F', 'Drone aerial', 120000], ['J', 'Color grading', 250000]]);

  // 予行の記録は追記だけで、見本は共通の原本の表を指し、記録に金額と行の文字を持たない
  const previews = await db.all('SELECT run_no,source_document_id,summary_json FROM budget_read_previews WHERE org_id=1 ORDER BY id');
  assert.equal(previews.length, 2);
  const documents = await db.all('SELECT kind,file_name FROM source_documents WHERE org_id=1 AND id=?', [previews[0].source_document_id]);
  assert.deepEqual(documents.map((d) => [d.kind, d.file_name]), [['budget', '見本_架空_英文.xlsx']]);
  for (const row of previews) assert.doesNotMatch(row.summary_json, /Drone|1850000|1730000/);
  await assert.rejects(db.run('UPDATE budget_read_previews SET run_no=9'), /immutable/);
  await assert.rejects(db.run('DELETE FROM budget_read_previews'), /immutable/);
  // 変更の記録: 版を足した・予行・判定。定義の中身（語）は残さない
  const versionAudit = await audits(db, 'budget_read_version');
  assert.deepEqual(versionAudit.map((r) => [Number(r.user_id), r.action, r.entity_id]),
    [[2, 'append', `${profileId}:1`], [1, 'approve', `${profileId}:1`], [2, 'append', `${profileId}:2`], [1, 'approve', `${profileId}:2`]]);
  for (const row of [...versionAudit, ...await audits(db, 'budget_read_preview')]) assert.doesNotMatch(row.detail_json, /talent|camera|aerial|Drone/);
});

test('FR-PLAN-BUDGET-048 FR-PLAN-BUDGET-050 AI のトークン（サービストークンの管理者）は定義の版を足して予行できるが、承認も差し戻しもできず、予行の応答に行の文字と金額を出さない', async (t) => {
  const db = await openTestDb({t});
  const {admin, editor, production, ai} = await harness(db);
  const created = await ai(BASE, {method: 'POST', payload: {definition: thirdFormatDefinition(), reason: 'AI が形の報告から作った案'}});
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const profileId = created.body.profileId;
  assert.deepEqual(JSON.parse((await audits(db, 'budget_read_version'))[0].detail_json).via, 'service_token');

  const preview = await previewOf(ai, profileId, 1);
  assert.equal(preview.status, 201, JSON.stringify(preview.body));
  assert.equal(preview.body.rowsHidden, true);
  assert.equal(preview.body.changedRows, undefined);
  assert.deepEqual(preview.body.candidate, {readable: true, reason: null, lineCount: 4, unreadCount: 2, totalMatches: false, verdict: 'exceptions', failed: 3});
  assert.doesNotMatch(JSON.stringify(preview.body), /Drone|Fictional Actor|1730000|1850000/);
  assert.match(preview.body.resultHash, /^[0-9a-f]{64}$/);
  const seen = await ai(`${BASE}/${profileId}/versions/1/preview`);
  assert.equal(seen.status, 200);
  assert.equal(seen.body.canDecide, false);
  assert.doesNotMatch(JSON.stringify(seen.body), /Drone|Fictional Actor|1730000/);
  const trial = await ai(`${BASE}/trial`, {method: 'POST', payload: {definition: thirdFormatDefinition(), fileName: '見本.xlsx', base64: THIRD}});
  assert.equal(trial.status, 200);
  assert.doesNotMatch(JSON.stringify(trial.body), /Drone|Fictional Actor|1730000/);
  // 人のログインには変わる行を返す
  assert.deepEqual((await admin(`${BASE}/${profileId}/versions/1/preview`)).body.changedRows.map((r) => r.name), ['Drone aerial']);

  // 判定: AI のトークンは管理者でも 403。編集担当も 403。判定は1行も増えない
  for (const action of ['approve', 'reject']) {
    const denied = await decide(ai, profileId, 1, action, 1);
    assert.equal(denied.status, 403);
    assert.match(denied.body.error, /AI のトークンでは/);
    assert.equal((await decide(editor, profileId, 1, action, 1)).status, 403);
  }
  assert.equal(Number((await db.get("SELECT COUNT(*) AS n FROM budget_read_approvals WHERE org_id=1 AND source='member'")).n), 0);
  assert.equal((await ai(BASE)).body.canDecide, false);
  assert.equal((await admin(BASE)).body.canDecide, true);
  // 制作担当は定義を見られず足せない
  assert.equal((await production(BASE)).status, 403);
  assert.equal((await production(BASE, {method: 'POST', payload: {definition: thirdFormatDefinition({withAerial: true}), reason: 'x'}})).status, 403);
  // AI が足した版を、人の管理者が承認すれば使われる（足した人と承認する人が分かれる）
  assert.equal((await decide(admin, profileId, 1, 'approve', 1)).status, 201);
  assert.deepEqual((await importBook(admin)).body.readDefinition, {name: '英文 Acct・Line item', versionNo: 1});
});

test('FR-PLAN-BUDGET-047 承認は予行の無い版・見本を読めない版・古い予行を見た判定・同じ判定の繰り返し・理由の無い判定を断り、差し戻した版は使わない', async (t) => {
  const db = await openTestDb({t});
  const {admin} = await harness(db);
  const created = await admin(BASE, {method: 'POST', payload: {definition: thirdFormatDefinition(), reason: '架空'}});
  const profileId = created.body.profileId;
  const noPreview = await decide(admin, profileId, 1, 'approve', 1);
  assert.equal(noPreview.status, 409);
  assert.match(noPreview.body.error, /予行の無い版/);
  // 見本を読めない（初期値の書式の見本は、この定義の見出しが無い）
  const unreadable = xlsx([{name: '一覧', cells: [{ref: 'A1', value: '作品'}, {ref: 'B1', value: '金額'}]}]);
  const bad = await previewOf(admin, profileId, 1, unreadable);
  assert.equal(bad.status, 201);
  assert.deepEqual([bad.body.candidate.readable, bad.body.candidate.reason, bad.body.alert], [false, 'no_header', {kind: 'unreadable', count: null}]);
  assert.match((await decide(admin, profileId, 1, 'approve', 1)).body.error, /見本を読めない/);
  // 予行をやり直すと、前の回を見た承認は断る
  assert.equal((await previewOf(admin, profileId, 1)).body.runNo, 2);
  const stale = await decide(admin, profileId, 1, 'approve', 1);
  assert.equal(stale.status, 409);
  assert.match(stale.body.error, /予行が新しくなりました/);
  const noReason = await admin(`${BASE}/${profileId}/versions/1/decisions`, {method: 'POST', payload: {action: 'approve', reason: ' ', previewRunNo: 2}});
  assert.equal(noReason.status, 400);
  // 版を足した人（この管理者）が自分で承認できる
  assert.equal((await decide(admin, profileId, 1, 'approve', 2)).status, 201);
  assert.equal((await decide(admin, profileId, 1, 'approve', 2)).status, 409, '同じ判定を重ねない');
  assert.equal((await importBook(admin)).status, 201);
  // 差し戻すと使わない（ほかに読める定義が無いので形違い）。差し戻しに予行は要らない
  assert.equal((await decide(admin, profileId, 1, 'reject')).status, 201);
  assert.equal((await importBook(admin)).status, 422);
  const detail = await admin(`${BASE}/${profileId}`);
  assert.deepEqual(detail.body.versions.map((v) => [v.versionNo, v.state, v.decisions.map((d) => d.action)]), [[1, 'rejected', ['approve', 'reject']]]);
  assert.equal(detail.body.inUseVersionNo, null);
});

test('FR-PLAN-BUDGET-041 FR-PLAN-BUDGET-044 壊した定義は足せず、形の通る定義でも整数円・照合・区分の集合の検査は予行で止まる', async (t) => {
  const db = await openTestDb({t});
  const {admin} = await harness(db);
  const good = thirdFormatDefinition();
  const broken = [
    [{...good, categories: [...good.categories, {to: 'L', words: ['misc']}]}, /決まった行き先/],
    [{...good, grandTotal: undefined}, /grandTotal がありません/],
    [{...good, categories: [{to: 'B', words: ['.*']}]}, /記号だけの語/],
    [{...good, read: {...good.read, layout: 'regex'}}, /決まった読み方/],
  ];
  for (const [definition, message] of broken) {
    const response = await admin(BASE, {method: 'POST', payload: {definition, reason: '壊した定義'}});
    assert.equal(response.status, 400, JSON.stringify(definition));
    assert.match(response.body.error, message);
  }
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM budget_read_profiles WHERE org_id=1')).n), 0);

  // 金額の列に単価の列を当てた定義: 小計の行を見つけられず明細は区分に入らず、総合計とも合わない
  const swapped = {...good, header: {roles: {...good.header.roles, amount: ['rate'], unitPrice: ['total (net)']}}};
  const created = await admin(BASE, {method: 'POST', payload: {definition: swapped, reason: '列の取り違え'}});
  assert.equal(created.status, 201);
  const preview = await previewOf(admin, created.body.profileId, 1);
  assert.equal(preview.body.candidate.verdict, 'exceptions');
  assert.ok(preview.body.candidate.unreadCount > 0, JSON.stringify(preview.body.candidate));
  assert.equal(preview.body.alert.kind, 'unread');
  // 円未満の端数のある額は、正しい定義でも読まずに例外にする（丸めない）
  const fine = await admin(`${BASE}/${created.body.profileId}/versions`, {method: 'POST', payload: {definition: thirdFormatDefinition({withAerial: true}), reason: '直した', baseVersionNo: 1}});
  assert.equal(fine.status, 201);
  const fractional = await previewOf(admin, created.body.profileId, 2, xlsx(fictionalThirdFormatSheets({fractional: true})));
  assert.equal(fractional.body.candidate.verdict, 'exceptions');
  assert.equal(fractional.body.candidate.unreadCount, 1, '端数の明細1件');
  assert.ok(!fractional.body.changedRows.some((r) => r.name === 'Camera package' && r.after === 'F'), '端数の額を F に入れない');
});

test('FR-PLAN-BUDGET-049 読むとき、指紋が中身の SHA-256 と合わない承認済みの版は飛ばして警告と変更の記録に残し、その版は承認も予行もできない', async (t) => {
  const db = await openTestDb({t});
  const {admin} = await harness(db);
  const created = await admin(BASE, {method: 'POST', payload: {definition: thirdFormatDefinition(), reason: '架空'}});
  const profileId = created.body.profileId;
  await previewOf(admin, profileId, 1);
  assert.equal((await decide(admin, profileId, 1, 'approve', 1)).status, 201);
  // 受け口を通らずに、指紋の合わない版を入れて承認した（DB は SHA-256 を計算できないので止められない）
  const json = JSON.stringify(thirdFormatDefinition({withAerial: true}));
  await db.run(`INSERT INTO budget_read_versions(org_id,profile_id,version_no,definition_json,definition_hash,source,reason,created_by)
    VALUES(1,?,2,?,?,'member','指紋の合わない版',1)`, [profileId, json, sha256(json + ' ')]);
  const versionId = Number((await db.get('SELECT id FROM budget_read_versions WHERE org_id=1 AND profile_id=? AND version_no=2', [profileId])).id);
  await db.run("INSERT INTO budget_read_approvals(org_id,version_id,seq,action,source,reason,created_by) VALUES(1,?,1,'approve','member','架空',1)", [versionId]);
  const book = await importBook(admin);
  assert.equal(book.status, 422, '使用中の版（版2）を飛ばし、ほかの定義（初期値）では読めない');
  assert.deepEqual(book.body.details.skippedDefinitions.map((s) => [s.name, s.versionNo]), [['英文 Acct・Line item', 2]]);
  assert.match(book.body.details.skippedDefinitions[0].errors[0], /指紋が中身と合いません/);
  // 初期値の書式の予算書は残りの定義で読め、飛ばした版を警告と記録に残す
  const {fictionalBudgetSheets} = await import('./fixtures/folder-budget/build-budget-xlsx.mjs');
  const seedBook = await importBook(admin, xlsx(fictionalBudgetSheets()));
  assert.equal(seedBook.status, 201);
  assert.deepEqual(seedBook.body.warnings.map((w) => [w.kind, w.name, w.versionNo]), [['skipped_definition', '英文 Acct・Line item', 2]]);
  const audit = JSON.parse((await db.get("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='budget_version' ORDER BY id DESC LIMIT 1")).detail_json);
  assert.deepEqual(audit.skippedDefinitions.map((s) => [s.name, s.versionNo]), [['英文 Acct・Line item', 2]]);
  const previewBroken = await previewOf(admin, profileId, 2);
  assert.equal(previewBroken.status, 409);
  assert.match(previewBroken.body.error, /指紋が中身と合いません/);
});

test('FR-PLAN-BUDGET-051 FR-PLAN-BUDGET-040 定義の一覧は定義を持たない組織に初期値を入れ、定義ごとに使用中の版・案の版（予行の有無）・読んだ冊数・読めない件数を出す', async (t) => {
  const db = await openTestDb({t});
  const {admin, editor} = await harness(db);
  const empty = await editor(BASE);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.definitions.map((d) => [d.name, d.source, d.inUseVersionNo, d.draft, d.bookCount, d.unreadCount]),
    BUDGET_READ_SEEDS.map((seed) => [seed.name, 'seed', 1, null, 0, null]));
  assert.equal(empty.body.canDecide, false);
  const created = await editor(BASE, {method: 'POST', payload: {definition: thirdFormatDefinition(), reason: '架空'}});
  const profileId = created.body.profileId;
  let list = (await admin(BASE)).body;
  assert.deepEqual(list.definitions.at(-1).draft, {versionNo: 1, state: 'draft'});
  assert.equal(list.awaitingCount, 0);
  await previewOf(editor, profileId, 1);
  list = (await admin(BASE)).body;
  assert.deepEqual(list.definitions.at(-1).draft, {versionNo: 1, state: 'awaiting'});
  assert.equal(list.awaitingCount, 1);
  await decide(admin, profileId, 1, 'approve', 1);
  await importBook(admin);
  await importBook(admin);
  list = (await admin(BASE)).body;
  const row = list.definitions.find((d) => d.id === profileId);
  // 2冊とも、区分の無い行1と A〜K に当たらない区分1
  assert.deepEqual([row.inUseVersionNo, row.draft, row.bookCount, row.unreadCount], [1, null, 2, 4]);
  assert.match(row.lastReadAt, /^\d{4}-\d{2}-\d{2}/);
  assert.equal(list.awaitingCount, 0);
  // 別の組織からは見えない
  const outsider = await db.get('SELECT COUNT(*) AS n FROM budget_read_profiles WHERE org_id=2');
  assert.equal(Number(outsider.n), 0);
  assert.equal((await admin(`${BASE}/999999`)).status, 404);
});

test('FR-PLAN-BUDGET-047 承認は見た予行の回（previewRunNo）が無い・整数でないと 400 で断る。差し戻しは予行の回が無くても受ける', async (t) => {
  const db = await openTestDb({t});
  const {admin} = await harness(db);
  const profileId = (await admin(BASE, {method: 'POST', payload: {definition: thirdFormatDefinition(), reason: '架空'}})).body.profileId;
  await previewOf(admin, profileId, 1);
  for (const previewRunNo of [undefined, null, '1', 0, 1.5]) {
    const response = await decide(admin, profileId, 1, 'approve', previewRunNo);
    assert.equal(response.status, 400, String(previewRunNo));
    assert.match(response.body.error, /previewRunNo/);
  }
  assert.equal(Number((await db.get("SELECT COUNT(*) AS n FROM budget_read_approvals WHERE org_id=1 AND source='member'")).n), 0);
  assert.equal((await decide(admin, profileId, 1, 'reject')).status, 201);
});

test('FR-PLAN-BUDGET-044 版を足すときは見ていた版の番号が必須で、キーの並びだけ違う中身・差し戻した版と同じ中身は断り、保存する JSON はキーを並べ替えた正規の文字でその SHA-256 を指紋にし、初期値の指紋は変わらない', async (t) => {
  const db = await openTestDb({t});
  const {admin, ai} = await harness(db);
  const profileId = (await admin(BASE, {method: 'POST', payload: {definition: thirdFormatDefinition(), reason: '架空'}})).body.profileId;
  const v2 = thirdFormatDefinition({withAerial: true});
  for (const [call, label] of [[admin, '人'], [ai, 'AI']]) {
    const missing = await call(`${BASE}/${profileId}/versions`, {method: 'POST', payload: {definition: v2, reason: 'x'}});
    assert.equal(missing.status, 400, label);
    assert.match(missing.body.error, /baseVersionNo/);
    assert.equal((await call(`${BASE}/${profileId}/versions`, {method: 'POST', payload: {definition: v2, reason: 'x', baseVersionNo: 'abc'}})).status, 400, label);
  }
  // キーの並びを逆にしただけの同じ中身
  const reversed = Object.fromEntries(Object.entries(thirdFormatDefinition()).reverse());
  const dup = await admin(`${BASE}/${profileId}/versions`, {method: 'POST', payload: {definition: reversed, reason: '並べ替えただけ', baseVersionNo: 1}});
  assert.equal(dup.status, 409);
  assert.match(dup.body.error, /版1と同じ中身/);
  // 版2 を足して差し戻す。同じ中身の版3 は理由を変えても足せない
  assert.equal((await admin(`${BASE}/${profileId}/versions`, {method: 'POST', payload: {definition: v2, reason: '版2', baseVersionNo: 1}})).status, 201);
  assert.equal((await decide(admin, profileId, 2, 'reject')).status, 201);
  const again = await admin(`${BASE}/${profileId}/versions`, {method: 'POST', payload: {definition: Object.fromEntries(Object.entries(v2).reverse()), reason: '理由を変えた', baseVersionNo: 2}});
  assert.equal(again.status, 409);
  assert.match(again.body.error, /版2と同じ中身/);
  const stored = await db.all('SELECT version_no,definition_json,definition_hash FROM budget_read_versions WHERE org_id=1 AND profile_id=? ORDER BY version_no', [profileId]);
  assert.deepEqual(stored.map((r) => [Number(r.version_no), r.definition_json, r.definition_hash]),
    [[1, canonical(thirdFormatDefinition()), sha256(canonical(thirdFormatDefinition()))], [2, canonical(v2), sha256(canonical(v2))]]);
  // 初期値の版の文字と指紋は種（移行 0067）のまま。初期値の書式の予算書は飛ばしの警告なしに読める
  const seeds = await db.all("SELECT v.definition_json,v.definition_hash FROM budget_read_versions v JOIN budget_read_profiles p ON p.org_id=v.org_id AND p.id=v.profile_id WHERE v.org_id=1 AND p.source='seed' ORDER BY p.id");
  assert.deepEqual(seeds.map((r) => [r.definition_json, r.definition_hash]), BUDGET_READ_SEEDS.map((seed) => [JSON.stringify(seed.definition), sha256(JSON.stringify(seed.definition))]));
  const {fictionalBudgetSheets} = await import('./fixtures/folder-budget/build-budget-xlsx.mjs');
  const book = await importBook(admin, xlsx(fictionalBudgetSheets()));
  assert.equal(book.status, 201);
  assert.deepEqual([book.body.readDefinition, book.body.warnings], [{name: '科目・金額(税抜)の区画', versionNo: 1}, undefined]);
});

test('FR-PLAN-BUDGET-047 承認は、最後の予行で比べた版がいまの使用中の版と同じときだけ受け、使用中の版が変わったら予行し直しを求める（差し戻し後の再承認も同じ）', async (t) => {
  const db = await openTestDb({t});
  const {admin} = await harness(db);
  const profileId = (await admin(BASE, {method: 'POST', payload: {definition: thirdFormatDefinition(), reason: '架空'}})).body.profileId;
  const plus = (to, word) => ({...thirdFormatDefinition(), categories: [...thirdFormatDefinition().categories, {to, words: [word]}]});
  await admin(`${BASE}/${profileId}/versions`, {method: 'POST', payload: {definition: plus('F', 'aerial'), reason: '版2', baseVersionNo: 1}});
  await admin(`${BASE}/${profileId}/versions`, {method: 'POST', payload: {definition: plus('E', 'aerial'), reason: '版3', baseVersionNo: 2}});
  // 使用中の版が無いときの予行（比べる版なし）
  assert.equal((await previewOf(admin, profileId, 3)).body.baselineVersionNo, null);
  await previewOf(admin, profileId, 1);
  assert.equal((await decide(admin, profileId, 1, 'approve', 1)).status, 201);
  const stale = await decide(admin, profileId, 3, 'approve', 1);
  assert.equal(stale.status, 409, '使用中の版の無かった予行は、版1 が使用中になったら通さない');
  assert.match(stale.body.error, /予行し直して/);
  assert.equal((await admin(`${BASE}/${profileId}/versions/3/preview`)).body.baselineCurrent, false);
  // 版2 を版1 と比べて予行し承認。版3 の予行（版1 と比べた）は版2 が使用中になったので通さない
  assert.equal((await previewOf(admin, profileId, 2)).body.baselineVersionNo, 1);
  const v3 = await previewOf(admin, profileId, 3);
  assert.equal(v3.body.baselineVersionNo, 1);
  assert.equal((await decide(admin, profileId, 2, 'approve', 1)).status, 201);
  assert.equal((await decide(admin, profileId, 3, 'approve', 2)).status, 409);
  const fresh = await previewOf(admin, profileId, 3);
  assert.equal(fresh.body.baselineVersionNo, 2);
  assert.equal((await decide(admin, profileId, 3, 'approve', 3)).status, 201);
  // 版3 を差し戻すと使用中は版2。版3 の最後の予行は版2 と比べたので、再承認は通る。版2 を差し戻すと版1 が使用中になり、版3 の再承認は通さない
  assert.equal((await decide(admin, profileId, 3, 'reject')).status, 201);
  assert.equal((await decide(admin, profileId, 2, 'reject')).status, 201);
  assert.equal((await decide(admin, profileId, 3, 'approve', 3)).status, 409);
  assert.equal((await decide(admin, profileId, 2, 'approve', 1)).status, 201, '版2 の予行は版1 と比べたので、版1 が使用中のいま通る');
  assert.equal((await decide(admin, profileId, 3, 'approve', 3)).status, 201, '版2 が使用中に戻ったので、版2 と比べた予行で通る');
});

test('FR-PLAN-BUDGET-047 判定を書く文の中でも、最後の予行の回と使用中の版を確かめ、受け口が読んでから書くまでに変わっていれば何も書かない', async (t) => {
  const db = await openTestDb({t});
  const {admin} = await harness(db);
  const {addBudgetReadDecision} = await import('../src/planning/budget/budget-store.mjs');
  const {isGuardViolation} = await import('../src/data-platform/db-errors.mjs');
  const profileId = (await admin(BASE, {method: 'POST', payload: {definition: thirdFormatDefinition(), reason: '架空'}})).body.profileId;
  await previewOf(admin, profileId, 1);
  await previewOf(admin, profileId, 1);
  const versionId = Number((await db.get('SELECT id FROM budget_read_versions WHERE org_id=1 AND profile_id=?', [profileId])).id);
  const write = (previewRunNo, baselineReadVersionId) => addBudgetReadDecision(db, 1, {profileId, versionNo: 1, versionId, seq: 1, action: 'approve', reason: '架空',
    previewRunNo, resultHash: null, baselineReadVersionId}, {createdBy: 1});
  await assert.rejects(write(1, null), (error) => isGuardViolation(error), '古い予行の回');
  await assert.rejects(write(2, versionId + 1000), (error) => isGuardViolation(error), '使用中の版が違う');
  assert.equal(Number((await db.get("SELECT COUNT(*) AS n FROM budget_read_approvals WHERE org_id=1 AND source='member'")).n), 0);
  assert.equal(Number((await db.get("SELECT COUNT(*) AS n FROM audit_log WHERE org_id=1 AND action='approve'")).n), 0);
  await write(2, null);
  assert.equal(Number((await db.get("SELECT COUNT(*) AS n FROM budget_read_approvals WHERE org_id=1 AND source='member'")).n), 1);
});

test('FR-PLAN-BUDGET-046 使用中の版がこの見本を読めないときは、全部の行を区分が変わる行にせず専用の確かめる点を出す', async (t) => {
  const db = await openTestDb({t});
  const {admin} = await harness(db);
  await admin(BASE);
  const list = (await admin(BASE)).body.definitions;
  const codeDetail = list.find((d) => d.name === 'Code・Detail・Description');
  // 初期値の定義に、3つ目の書式の見出しで読む版を足す（使用中の初期値は、この見本を読めない）
  const definition = {...thirdFormatDefinition({withAerial: true}), name: 'Code・Detail・Description'};
  assert.equal((await admin(`${BASE}/${codeDetail.id}/versions`, {method: 'POST', payload: {definition, reason: '架空', baseVersionNo: 1}})).status, 201);
  const preview = await previewOf(admin, codeDetail.id, 2);
  assert.equal(preview.status, 201);
  assert.deepEqual([preview.body.baselineVersionNo, preview.body.baseline.readable, preview.body.baselineUnreadable, preview.body.categoryChanged, preview.body.changedRows],
    [1, false, true, 0, []]);
  assert.deepEqual(preview.body.alert, {kind: 'baseline_unreadable', count: null});
});

test('FR-PLAN-BUDGET-048 FR-PLAN-BUDGET-050 人のログインの印（auth_kind: person）の無い要求は、管理者でも判定できず、予行の応答は AI と同じく絞る', async (t) => {
  const db = await openTestDb({t});
  const {admin} = await harness(db);
  const bare = createApp({db, mode: 'worker', authenticate: async () => identityForEmail(db, 'admin@openingnight.invalid', '', Date.now())});
  const call = async (path, {method = 'GET', payload} = {}) => {
    const response = await bare.request(`/api${path}`, {method, headers: payload ? {'content-type': 'application/json'} : {}, body: payload ? JSON.stringify(payload) : undefined});
    return {status: response.status, body: await response.json()};
  };
  const profileId = (await admin(BASE, {method: 'POST', payload: {definition: thirdFormatDefinition(), reason: '架空'}})).body.profileId;
  const preview = await previewOf(call, profileId, 1);
  assert.equal(preview.status, 201);
  assert.equal(preview.body.rowsHidden, true);
  assert.equal(preview.body.sample, undefined);
  assert.equal((await call(BASE)).body.canDecide, false);
  const denied = await decide(call, profileId, 1, 'approve', 1);
  assert.equal(denied.status, 403);
  assert.equal((await decide(call, profileId, 1, 'reject')).status, 403);
  assert.equal((await decide(admin, profileId, 1, 'approve', 1)).status, 201, '同じ管理者が人のログインなら通る');
});

test('FR-PLAN-BUDGET-050 人のログイン以外への応答（予行・最後の予行・定義の1件・試し読み）は、見本の原本の ID と名前・作った人の名前を返さない', async (t) => {
  const db = await openTestDb({t});
  const {admin, ai} = await harness(db);
  const profileId = (await ai(BASE, {method: 'POST', payload: {definition: thirdFormatDefinition(), reason: '架空'}})).body.profileId;
  const posted = await previewOf(ai, profileId, 1);
  const seen = await ai(`${BASE}/${profileId}/versions/1/preview`);
  const detail = await ai(`${BASE}/${profileId}`);
  const trial = await ai(`${BASE}/trial`, {method: 'POST', payload: {definition: thirdFormatDefinition(), fileName: '見本_架空_英文.xlsx', base64: THIRD}});
  for (const [label, response] of [['予行', posted], ['最後の予行', seen], ['定義', detail], ['試し読み', trial]]) {
    const text = JSON.stringify(response.body);
    assert.equal(response.status < 300, true, label);
    assert.doesNotMatch(text, /見本_架空_英文|documentId|sourceDocumentId|管理者|createdByName/, label);
  }
  assert.match(JSON.stringify((await admin(`${BASE}/${profileId}/versions/1/preview`)).body), /見本_架空_英文/);
});

test('FR-PLAN-BUDGET-044 定義・版の番号が安全な正の整数でなければ 404 にし、定義の名前は NFKC と大文字・小文字の違いだけなら同じ名前として断る', async (t) => {
  const db = await openTestDb({t});
  const {admin} = await harness(db);
  const profileId = (await admin(BASE, {method: 'POST', payload: {definition: {...thirdFormatDefinition(), name: 'Café'}, reason: '架空'}})).body.profileId;
  for (const path of [`${BASE}/99999999999999999999999`, `${BASE}/0`, `${BASE}/-1`, `${BASE}/${profileId}/versions/99999999999999999999/preview`, `${BASE}/${profileId}/versions/0/preview`]) {
    assert.equal((await admin(path)).status, 404, path);
  }
  assert.equal((await previewOf(admin, profileId, 0)).status, 404);
  for (const name of ['Café', 'ＣＡＦÉ', ' café ']) {
    const response = await admin(BASE, {method: 'POST', payload: {definition: {...thirdFormatDefinition(), name}, reason: '架空'}});
    assert.equal(response.status, 409, name);
  }
  assert.deepEqual((await admin(`${BASE}/${profileId}`)).body.profile.name, 'Café');
});
