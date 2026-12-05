// 報酬の行（フェーズ1 #17「報酬と利益の並び」。src/accounting/compensation/ の model・store・routes と、PL・本人の倍率への接続）を確かめる。
// 期待値は要件 docs/requirements/accounting/compensation.md の FR-ACCT-COMP-001〜008 から持ってくる。
// 架空のデータだけを使う（組織1・2と利用者は試作の行）。額は FR-REV-KPI-016 のとおりソースに書かず fictionalYen で実行時に作る。
// ON_TEST_DB=pg で DB を使う試験が PostgreSQL で流れる
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import * as revenueStore from '../src/revenue/revenue-store.mjs';
import {normalizeTargetInput, periodStarts} from '../src/revenue/yojitsu/yojitsu-model.mjs';
import {addCompensationRows, readLastCompensationId} from '../src/accounting/compensation/compensation-store.mjs';
import {COMPENSATION_KINDS, annualCompensationTotals, delegationActive, compensationView, liveCompensationRows, plMonthlyTotals, readCompensationEntries}
  from '../src/accounting/compensation/compensation-model.mjs';
import {allowedAiWrite, COMPENSATION_ENTRY_REFUSAL, compensationEntryRefusal} from '../src/auth/ai-allowlist-model.mjs';
import {identityForUser} from '../src/session-org.mjs';
import {fictionalYen} from './personal-amount-fixture.mjs';

const ADMIN = 1;
const EDITOR = 2;
const EMAIL = {admin: 'admin@openingnight.invalid', editor: 'editor@openingnight.invalid', production: 'production@openingnight.invalid', outsider: 'outsider@other.invalid'};
const PATH = '/api/accounting/compensation';
const yen = (n) => fictionalYen(500 + n);
const row = (overrides) => ({month: '2026-11', kind: 'salary', amountYen: yen(1), paidOn: '2026-11-25', basis: '架空の給与明細', status: 'reviewed', ...overrides});

async function appWithLogin(db) {
  const app = createApp({db, mode: 'local'});
  const login = async (email) => {
    const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };
  const call = async (cookie, path, {method = 'GET', body} = {}) => {
    const response = await app.request(path, {method, headers: {cookie, 'content-type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body)});
    const text = await response.text();
    return {status: response.status, text, body: text ? JSON.parse(text) : null};
  };
  return {app, login, call};
}

test('FR-ACCT-COMP-001 送られた行は月・種類・1円以上の整数の円・支給日・根拠・状態を確かめ、誤りは行ごとに返して1行も入れない', () => {
  assert.equal(readCompensationEntries({entries: [row()]}).ok, true);
  assert.equal(readCompensationEntries({entries: [row({status: undefined})]}).rows[0].status, 'unverified', '状態を省けば未確認');
  const bad = readCompensationEntries({entries: [row({month: '2026-13'}), row({amountYen: yen(1) + 0.5}), row({amountYen: 0}), row({kind: 'bonus'}),
    row({paidOn: '2026/11/25'}), row({basis: ' '}), row({status: 'done'})]});
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errors.map((e) => `${e.row}:${e.field}`), ['1:month', '2:amountYen', '3:amountYen', '4:kind', '5:paidOn', '6:basis', '7:status']);
  assert.equal(readCompensationEntries({entries: []}).ok, false);
  assert.equal(readCompensationEntries({entries: Array.from({length: 51}, () => row())}).ok, false);
});

test('FR-ACCT-COMP-004 種類ごとに PL の科目が決まり（通勤費は旅費交通費、ほかは給与手当）、月×科目の合計は取消を除いた行の和で、未確認を含めば印が付く', () => {
  assert.deepEqual(Object.fromEntries(COMPENSATION_KINDS.map((k) => [k.key, k.accountCode])),
    {salary: '6220', overtime: '6220', rent_allowance: '6220', other_allowance: '6220', commute: '6270'});
  const rows = [
    {id: 1, month: '2026-10', kind: 'salary', amount_yen: yen(1), status: 'reviewed', reverses_id: null},
    {id: 2, month: '2026-11', kind: 'salary', amount_yen: yen(2), status: 'reviewed', reverses_id: null},
    {id: 3, month: '2026-11', kind: 'overtime', amount_yen: yen(3), status: 'unverified', reverses_id: null},
    {id: 4, month: '2026-11', kind: 'commute', amount_yen: yen(4), status: 'reviewed', reverses_id: null},
    {id: 5, month: '2026-11', kind: 'commute', amount_yen: yen(5), status: 'reviewed', reverses_id: null},
    {id: 6, month: '2026-11', kind: 'commute', amount_yen: -yen(5), status: 'reviewed', reverses_id: 5},
  ];
  assert.deepEqual(liveCompensationRows(rows).map((r) => r.id), [1, 2, 3, 4]);
  assert.deepEqual(plMonthlyTotals(rows), [
    {month: '2026-10', accountCode: '6220', amountYen: yen(1), unverified: false},
    {month: '2026-11', accountCode: '6220', amountYen: yen(2) + yen(3), unverified: true},
    {month: '2026-11', accountCode: '6270', amountYen: yen(4), unverified: false},
  ]);
  // 月×種類の表: 行の無い月は0円、年の列は月の和。利益額を渡すと 利益額−報酬 を並べ、渡さなければ null
  const view = compensationView(rows, {from: '2026-09', to: '2026-11', profitByMonth: new Map([['2026-11', yen(9)]])});
  assert.deepEqual(view.months, ['2026-09', '2026-10', '2026-11']);
  assert.deepEqual(view.total.amounts, [0, yen(1), yen(2) + yen(3) + yen(4)]);
  assert.equal(view.total.total, yen(1) + yen(2) + yen(3) + yen(4));
  assert.deepEqual(view.profit.amounts, [0, 0, yen(9)]);
  assert.deepEqual(view.margin.amounts, [0, -yen(1), yen(9) - yen(2) - yen(3) - yen(4)]);
  assert.equal(compensationView(rows).profit, null);
  assert.ok(view.notes.some((n) => n.code === 'unverified'));
  // 期間ごとの12か月の合計（行の無い期間は null。0円で埋めない）
  const totals = annualCompensationTotals(rows, [{id: 7, startsOn: '2026-10-01'}, {id: 8, startsOn: '2027-10-01'}]);
  assert.equal(totals.get(7), yen(1) + yen(2) + yen(3) + yen(4));
  assert.equal(totals.get(8), null);
});

test('FR-ACCT-COMP-002 FR-ACCT-COMP-003 本人の行は本人だけが読み・取り消せ、管理者にも別の組織にも返さず、制作担当は 403。取消は行を足し、変更・削除・食い違う取消は DB が断る', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const editor = await login(EMAIL.editor);
  const admin = await login(EMAIL.admin);
  const added = await call(editor, PATH, {method: 'POST', body: {entries: [row({month: '2026-10', amountYen: yen(1)}), row({amountYen: yen(2)}), row({kind: 'commute', amountYen: yen(3)})]}});
  assert.equal(added.status, 201, added.text);
  const own = await call(editor, PATH);
  assert.equal(own.status, 200);
  assert.deepEqual(own.body.months, ['2026-10', '2026-11']);
  assert.equal(own.body.total.total, yen(1) + yen(2) + yen(3));
  assert.equal(own.body.rows.length, 3);
  // 管理者は自分の行（無い）しか見えない。編集担当の額は応答に無い
  const byAdmin = await call(admin, PATH);
  assert.equal(byAdmin.status, 200);
  assert.deepEqual(byAdmin.body.rows, []);
  for (const value of [yen(1), yen(2), yen(3)]) assert.ok(!byAdmin.text.includes(String(value)));
  const target = own.body.rows.find((r) => r.amountYen === yen(2));
  assert.equal((await call(admin, `${PATH}/${target.id}/reverse`, {method: 'POST', body: {reason: '架空の取消'}})).status, 404, '本人以外は取り消せない');
  assert.equal((await call(await login(EMAIL.outsider), `${PATH}/${target.id}/reverse`, {method: 'POST', body: {reason: '架空の取消'}})).status, 404);
  assert.equal((await call(await login(EMAIL.production), PATH)).status, 403);
  // 本人の取消: 行を足し、いまの行から外れる。二重の取消は 409
  assert.equal((await call(editor, `${PATH}/${target.id}/reverse`, {method: 'POST', body: {reason: '架空の打ち間違い'}})).status, 201);
  const after = await call(editor, PATH);
  assert.equal(after.body.rows.length, 4);
  assert.equal(after.body.total.total, yen(1) + yen(3));
  assert.equal((await call(editor, `${PATH}/${target.id}/reverse`, {method: 'POST', body: {reason: '架空の二度目'}})).status, 409);
  assert.equal((await call(editor, PATH, {method: 'POST', body: {entries: [row({amountYen: yen(1) + 0.5})]}})).status, 400);
  // 画面を通らない書き込み: 変更・削除・額の食い違う取消は DB のトリガーが断る
  await assert.rejects(db.run('UPDATE compensation_lines SET amount_yen=1 WHERE org_id=1'), (e) => e.dbError?.kind === 'raise');
  await assert.rejects(db.run('DELETE FROM compensation_lines WHERE org_id=1'), (e) => e.dbError?.kind === 'raise');
  const other = after.body.rows.find((r) => r.amountYen === yen(3));
  await assert.rejects(db.run(`INSERT INTO compensation_lines(org_id,owner_user_id,month,kind,amount_yen,basis,status,reverses_id,created_by)
    VALUES(1,?,?,?,?,?,?,?,?)`, [EDITOR, other.month, other.kind, -1, '架空', 'reviewed', other.id, EDITOR]), (e) => e.dbError?.kind === 'raise');
});

test('FR-ACCT-COMP-011 監査の記録には件数・月・種類だけを残して額と根拠の文を残さず、取消と委任の変更は AI の許可の一覧に無い', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const editor = await login(EMAIL.editor);
  assert.equal((await call(editor, PATH, {method: 'POST', body: {entries: [row({basis: '架空の根拠の文X'})]}})).status, 201);
  const audit = await db.all("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='compensation_lines'");
  assert.equal(audit.length, 1);
  assert.deepEqual(JSON.parse(audit[0].detail_json), {count: 1, months: ['2026-11'], kinds: ['salary']});
  assert.ok(!audit[0].detail_json.includes(String(yen(1))) && !audit[0].detail_json.includes('架空の根拠の文X'));
  assert.equal(allowedAiWrite('POST', `${PATH}/1/reverse`), null);
  assert.equal(allowedAiWrite('POST', `${PATH}/delegation`), null);
});

test('FR-ACCT-COMP-005 FR-ACCT-COMP-006 会社の PL の給与手当・旅費交通費に月の合計が入って注記が付き、本人の表には会社全体を見られる人にだけ利益額と 利益額−報酬 が並ぶ', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login(EMAIL.admin);
  assert.equal((await call(admin, '/api/pl-bs/accounts/defaults', {method: 'POST', body: {}})).status, 201);
  await addCompensationRows(db, 1, EDITOR, [
    {month: '2026-11', kind: 'salary', amount: yen(1), paidOn: null, basis: '架空', status: 'reviewed'},
    {month: '2026-11', kind: 'overtime', amount: yen(2), paidOn: null, basis: '架空', status: 'reviewed'},
    {month: '2026-11', kind: 'commute', amount: yen(3), paidOn: null, basis: '架空', status: 'unverified'},
  ], {createdBy: EDITOR});
  const pl = await call(admin, '/api/reports/pl-bs?from=2026-10&to=2026-12&asOf=2026-12');
  assert.equal(pl.status, 200, pl.text);
  const line = (code) => pl.body.companyPl.rows.find((r) => r.accountCode === code);
  assert.ok(line('6220') && line('6270'), JSON.stringify(pl.body.companyPl.rows.map((r) => r.accountCode)));
  // 数字の前後が数字でないところだけを探す（大きい数の一部に当たらない）
  const has = (value) => new RegExp(`(?<!\\d)${value}(?!\\d)`).test(pl.text);
  assert.equal(has(yen(1) + yen(2)), true, '給与手当の月の合計が PL に無い');
  assert.equal(has(yen(3)), true, '旅費交通費の月の合計が PL に無い');
  assert.equal(has(yen(1)), false, '1行ずつの額（給与）が PL に出る');
  assert.equal(has(yen(2)), false, '1行ずつの額（時間外）が PL に出る');
  assert.equal(line('6220').origin, 'manual');
  assert.equal(line('6270').origin, 'unverified', '未確認の行を含む科目は未確定');
  assert.ok(pl.body.notes.some((n) => n.includes('報酬の行')), JSON.stringify(pl.body.notes));
  // 本人の表: 管理者（会社全体を見られる）の本人の行には利益額が並び、行の無い人は月が無い
  await addCompensationRows(db, 1, ADMIN, [{month: '2026-11', kind: 'salary', amount: yen(4), paidOn: null, basis: '架空', status: 'reviewed'}], {createdBy: ADMIN});
  const own = await call(admin, PATH);
  assert.equal(own.status, 200);
  assert.deepEqual(own.body.months, ['2026-11']);
  assert.ok(own.body.profit && own.body.margin);
  assert.equal(own.body.margin.total, own.body.profit.total - yen(4));
});

test('FR-ACCT-COMP-007 本人の倍率の API と目標の読み取りは、本人の報酬の行の期間ごとの12か月の合計を人件費として読む（行の無い期間は null）', async (t) => {
  const db = await openTestDb({t});
  await revenueStore.definePeriods(db, 1, periodStarts('2026-10-01').map((startsOn, i) => ({yearNo: i + 1, startsOn})), {createdBy: ADMIN});
  const period = new Map((await revenueStore.listPeriods(db, 1)).map((p) => [p.yearNo, p.id]));
  for (const periodId of [period.get(1), period.get(2)]) {
    const n = normalizeTargetInput({periodId, previousVersionNo: 0, kind: 'self', scope: 'all', unit: 'period_total', basisKind: 'labor_cost_multiple', multiplierX100: 300,
      status: 'provisional', decidedOn: '2026-10-02', decidedBy: '架空の代表', basis: '架空の目標', ownerUserId: EDITOR});
    assert.equal(n.ok, true, JSON.stringify(n.errors));
    await revenueStore.addTargetVersion(db, 1, n.value, {createdBy: EDITOR});
  }
  await addCompensationRows(db, 1, EDITOR, [
    {month: '2026-10', kind: 'salary', amount: yen(1), paidOn: null, basis: '架空', status: 'reviewed'},
    {month: '2027-09', kind: 'commute', amount: yen(2), paidOn: null, basis: '架空', status: 'reviewed'},
  ], {createdBy: EDITOR});
  await addCompensationRows(db, 1, ADMIN, [{month: '2026-11', kind: 'salary', amount: yen(3), paidOn: null, basis: '架空', status: 'reviewed'}], {createdBy: ADMIN});
  const {login, call} = await appWithLogin(db);
  const res = await call(await login(EMAIL.editor), '/api/revenue/metrics/self-multiplier');
  assert.equal(res.status, 200, res.text);
  const byYear = new Map(res.body.periods.map((p) => [p.yearNo, p]));
  assert.equal(byYear.get(1).annualCompensationYen, yen(1) + yen(2), '1年目は本人の行だけの和（管理者の行は入れない）');
  assert.equal(byYear.get(1).compensationResolution, 'recorded');
  assert.equal(byYear.get(2).annualCompensationYen, null);
  // 人件費×倍率の目標の額: 年の報酬×3
  const targets = await revenueStore.readTargets(db, 1, {viewerUserId: EDITOR});
  assert.equal(targets.find((x) => x.periodId === period.get(1)).amountYen, (yen(1) + yen(2)) * 3);
});

test('FR-ACCT-COMP-001 FR-ACCT-COMP-003 実在しない支給日・600か月を超える期間は 400、取消の行の取消は 409 で、1円と10億円ちょうどは入り、10億1円は断る', async (t) => {
  assert.equal(readCompensationEntries({entries: [row({paidOn: '2026-02-31'})]}).ok, false);
  assert.equal(readCompensationEntries({entries: [row({paidOn: '2028-02-29'})]}).ok, true, '閏年の2月29日');
  assert.equal(readCompensationEntries({entries: [row({paidOn: '2026-02-29'})]}).ok, false);
  assert.equal(readCompensationEntries({entries: [row({amountYen: 1}), row({amountYen: 1000000000})]}).ok, true);
  assert.equal(readCompensationEntries({entries: [row({amountYen: 1000000001})]}).ok, false);
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const editor = await login(EMAIL.editor);
  assert.equal((await call(editor, `${PATH}?from=2000-01&to=2099-12`)).status, 400);
  assert.equal((await call(editor, PATH, {method: 'POST', body: {entries: Array.from({length: 51}, () => row())}})).status, 413);
  assert.equal((await call(editor, PATH, {method: 'POST', body: {entries: [row()]}})).status, 201);
  const [original] = (await call(editor, PATH)).body.rows;
  assert.equal((await call(editor, `${PATH}/${original.id}/reverse`, {method: 'POST', body: {reason: '架空', replacement: row({paidOn: '2026-02-31'})}})).status, 400, '置き換えの行も同じ決まりで断る');
  assert.equal((await call(editor, `${PATH}/${original.id}/reverse`, {method: 'POST', body: {reason: '架空', replacement: row({amountYen: yen(7)})}})).status, 201);
  const after = (await call(editor, PATH)).body;
  assert.equal(after.total.total, yen(7), '取消と置き換えが1回で入る');
  const reversal = after.rows.find((r) => r.reversesId === original.id);
  assert.equal((await call(editor, `${PATH}/${reversal.id}/reverse`, {method: 'POST', body: {reason: '架空'}})).status, 409);
});

test('FR-ACCT-COMP-005 PL の科目が組織に無いときは報酬の額を PL に入れず（0円で埋めず）、科目のコードを注記で知らせる', async (t) => {
  const db = await openTestDb({t});
  await addCompensationRows(db, 1, EDITOR, [{month: '2026-11', kind: 'salary', amount: yen(1), paidOn: null, basis: '架空', status: 'reviewed'}], {createdBy: EDITOR});
  const {login, call} = await appWithLogin(db);
  const pl = await call(await login(EMAIL.admin), '/api/reports/pl-bs?from=2026-10&to=2026-12&asOf=2026-12');
  assert.equal(pl.status, 200);
  assert.ok(!pl.text.includes(String(yen(1))));
  assert.ok(pl.body.notes.some((n) => n.includes('6220') && n.includes('入れていません')), JSON.stringify(pl.body.notes));
  assert.ok(!pl.body.notes.some((n) => n.includes('月の合計を含みます')));
});

test('FR-ACCT-COMP-010 足す・取り消す本文の知らない欄（本文・行・置き換えの行）は欄の名前つきの 400 で断り、1行も足さない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const editor = await login(EMAIL.editor);
  const count = async () => (await call(editor, PATH)).body.rows.length;

  const topLevel = await call(editor, PATH, {method: 'POST', body: {entries: [row()], note: '架空のメモ'}});
  assert.equal(topLevel.status, 400, topLevel.text);
  assert.deepEqual(topLevel.body.details.errors.map((e) => e.field), ['note']);
  const {amountYen: _dropped, ...withoutYen} = row();
  const inRow = await call(editor, PATH, {method: 'POST', body: {entries: [row(), {...withoutYen, amount: yen(2)}]}});
  assert.equal(inRow.status, 400, inRow.text);
  assert.deepEqual(inRow.body.details.errors.map((e) => [e.row, e.field]), [[2, 'amount'], [2, 'amountYen']], '額の欄の名前の取り違え（amount）は知らない欄で、amountYen が無いことも返す');
  assert.match(inRow.body.error, /2行目: amount: 知らない欄です（受け付ける欄: month・kind・amountYen・paidOn・basis・status）/);
  assert.equal(await count(), 0, '誤りのある本文では1行も足さない');

  assert.equal((await call(editor, PATH, {method: 'POST', body: {entries: [row()]}})).status, 201);
  const [saved] = (await call(editor, PATH)).body.rows;
  const reverseTop = await call(editor, `${PATH}/${saved.id}/reverse`, {method: 'POST', body: {reason: '架空の取消', why: '架空'}});
  assert.equal(reverseTop.status, 400, reverseTop.text);
  assert.deepEqual(reverseTop.body.details.errors.map((e) => e.field), ['why']);
  const reverseRow = await call(editor, `${PATH}/${saved.id}/reverse`, {method: 'POST', body: {reason: '架空の取消', replacement: {...row(), memo: '架空'}}});
  assert.equal(reverseRow.status, 400, reverseRow.text);
  assert.deepEqual(reverseRow.body.details.errors.map((e) => e.field), ['memo']);
  assert.equal(await count(), 1, '取消も置き換えも足さない');
});

// AI（サービストークン）の呼び出し。本番の Worker が付ける印（via・auth_kind）を、認証の差し替えで同じ形に作る（test/production-actual-lines.test.mjs と同じ）。
// AI のメンバーは架空の管理者の行（利用者1）を使う。本人は編集担当（利用者2）で、手元のログインで委任を足す
async function aiApp(db) {
  const identity = await identityForUser(db, {user_id: ADMIN, email: EMAIL.admin, display_name: '管理者'}, null);
  const app = createApp({db, mode: 'production', authenticate: async () => ({...identity, via: 'service_token', auth_kind: 'service_token'})});
  return async (path, {method = 'GET', body} = {}) => {
    const response = await app.request(path, {method, headers: {'content-type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body)});
    const text = await response.text();
    return {status: response.status, text, body: text ? JSON.parse(text) : null};
  };
}
const aiRow = (overrides) => row({status: undefined, ...overrides});
const countRows = async (db) => Number((await db.get('SELECT COUNT(*) AS n FROM compensation_lines WHERE org_id=1')).n);

test('FR-ACCT-COMP-012 FR-ACCT-COMP-013 委任は本人の人のログインだけが足し・取り下げ、委任中だけ AI が本人の行を未確認で足せ、確認済み・取消・委任の変更は 403', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const editor = await login(EMAIL.editor);
  const ai = await aiApp(db);
  // 委任の無い本人には足せない
  assert.equal((await ai(PATH, {method: 'POST', body: {ownerUserId: EDITOR, entries: [aiRow()]}})).status, 403);
  assert.equal((await call(editor, PATH)).body.delegation.allowed, false);
  // 委任は本人だけ。本文の誤りは 400、AI のトークンでは 403
  assert.equal((await call(editor, `${PATH}/delegation`, {method: 'POST', body: {allowed: 'yes'}})).status, 400);
  assert.equal((await call(editor, `${PATH}/delegation`, {method: 'POST', body: {allowed: true, extra: 1}})).status, 400);
  assert.equal((await ai(`${PATH}/delegation`, {method: 'POST', body: {allowed: true}})).status, 403);
  assert.equal((await call(editor, `${PATH}/delegation`, {method: 'POST', body: {allowed: true}})).status, 201);
  assert.equal((await call(editor, PATH)).body.delegation.allowed, true);
  // AI は ownerUserId が要り、確認済みは許可の一覧の本文の決まりで 403、未確認か省いた状態だけ通る
  assert.equal((await ai(PATH, {method: 'POST', body: {entries: [aiRow()]}})).status, 400);
  const reviewed = await ai(PATH, {method: 'POST', body: {ownerUserId: EDITOR, entries: [aiRow(), aiRow({amountYen: yen(2), status: 'reviewed'})]}});
  assert.deepEqual([reviewed.status, reviewed.body.error], [403, COMPENSATION_ENTRY_REFUSAL]);
  assert.equal(await countRows(db), 0);
  const added = await ai(PATH, {method: 'POST', body: {ownerUserId: EDITOR, entries: [aiRow(), aiRow({kind: 'commute', amountYen: yen(2), status: 'unverified'})]}});
  assert.equal(added.status, 201, added.text);
  // 本人の行として入り、作り手は AI のメンバー。本人の画面に AI が入れた行と分かる印と注記が出る
  const own = await call(editor, PATH);
  assert.equal(own.body.rows.length, 2);
  assert.deepEqual(own.body.rows.map((r) => [r.status, r.enteredByAi]), [['unverified', true], ['unverified', true]]);
  assert.ok(own.body.notes.some((n) => n.code === 'ai_entered'));
  assert.deepEqual((await db.all('SELECT DISTINCT owner_user_id, created_by FROM compensation_lines WHERE org_id=1')).map((r) => [Number(r.owner_user_id), Number(r.created_by)]), [[EDITOR, ADMIN]]);
  const audit = await db.get("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='compensation_lines' AND action='create'");
  assert.deepEqual(JSON.parse(audit.detail_json), {count: 2, months: ['2026-11'], kinds: ['commute', 'salary'], via: 'ai'});
  // 取消・置き換えは AI から 403。本人は確認済みへ直せる（取消と置き換え）
  const target = own.body.rows[0];
  assert.equal((await ai(`${PATH}/${target.id}/reverse`, {method: 'POST', body: {reason: '架空'}})).status, 403);
  const confirmed = await call(editor, `${PATH}/${target.id}/reverse`, {method: 'POST', body: {reason: '表で直した: 状態',
    replacement: {month: target.month, kind: target.kind, amountYen: target.amountYen, paidOn: target.paidOn, basis: target.basis, status: 'reviewed'}}});
  assert.equal(confirmed.status, 201, confirmed.text);
  // 人は本人以外の行を足せない
  assert.equal((await call(editor, PATH, {method: 'POST', body: {ownerUserId: ADMIN, entries: [row()]}})).status, 400);
  // 取り下げると、AI の書き込みは 403 に戻り、行は増えない
  assert.equal((await call(editor, `${PATH}/delegation`, {method: 'POST', body: {allowed: false}})).status, 201);
  const before = await countRows(db);
  assert.equal((await ai(PATH, {method: 'POST', body: {ownerUserId: EDITOR, entries: [aiRow({amountYen: yen(3)})]}})).status, 403);
  assert.equal(await countRows(db), before);
  // 委任の記録は追記だけ（変更・削除は DB が断る。足せるのは本人の行だけ）
  await assert.rejects(db.run('UPDATE compensation_delegations SET allowed=1 WHERE org_id=1'), (e) => e.dbError?.kind === 'raise');
  await assert.rejects(db.run('DELETE FROM compensation_delegations WHERE org_id=1'), (e) => e.dbError?.kind === 'raise');
  await assert.rejects(db.run('INSERT INTO compensation_delegations(org_id,owner_user_id,allowed,created_by) VALUES(1,?,1,?)', [EDITOR, ADMIN]), (e) => e.dbError?.kind === 'check');
});

test('FR-ACCT-COMP-014 委任中だけ AI は本人の表を owner で読め、委任している本人の一覧を読める。人のログインで本人以外の owner は 403', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const editor = await login(EMAIL.editor);
  const admin = await login(EMAIL.admin);
  const ai = await aiApp(db);
  assert.equal((await call(editor, PATH, {method: 'POST', body: {entries: [row({amountYen: yen(1)})]}})).status, 201);
  assert.equal((await ai(`${PATH}?owner=${EDITOR}`)).status, 403, '委任の無い本人は読めない');
  assert.deepEqual((await ai(`${PATH}/delegations`)).body.owners, []);
  assert.equal((await call(editor, `${PATH}/delegation`, {method: 'POST', body: {allowed: true}})).status, 201);
  assert.deepEqual((await ai(`${PATH}/delegations`)).body.owners.map((o) => o.userId), [EDITOR]);
  const read = await ai(`${PATH}?owner=${EDITOR}`);
  assert.equal(read.status, 200, read.text);
  const mine = await call(editor, PATH);
  assert.deepEqual([read.body.total, read.body.rows, read.body.ownerUserId], [mine.body.total, mine.body.rows, EDITOR]);
  // 人は本人以外を読めない（管理者でも）。owner の形が読めなければ 400
  assert.equal((await call(admin, `${PATH}?owner=${EDITOR}`)).status, 403);
  assert.ok(!(await call(admin, `${PATH}?owner=${EDITOR}`)).text.includes(String(yen(1))));
  assert.equal((await ai(`${PATH}?owner=abc`)).status, 400);
  // 取り下げたら読めない
  assert.equal((await call(editor, `${PATH}/delegation`, {method: 'POST', body: {allowed: false}})).status, 201);
  assert.equal((await ai(`${PATH}?owner=${EDITOR}`)).status, 403);
  assert.deepEqual((await ai(`${PATH}/delegations`)).body.owners, []);
});

test('FR-ACCT-COMP-015 AI が足す行に、いまの行か同じ本文の前の行と月・種類・額・根拠が同じ行があれば行の番号つきの 409 で1行も足さず、取り消した行と同じなら足せる', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const editor = await login(EMAIL.editor);
  const ai = await aiApp(db);
  assert.equal((await call(editor, `${PATH}/delegation`, {method: 'POST', body: {allowed: true}})).status, 201);
  assert.equal((await ai(PATH, {method: 'POST', body: {ownerUserId: EDITOR, entries: [aiRow()]}})).status, 201);
  const again = await ai(PATH, {method: 'POST', body: {ownerUserId: EDITOR, entries: [aiRow({amountYen: yen(2)}), aiRow({basis: ' 架空の給与明細 '})]}});
  assert.deepEqual([again.status, again.body.details?.rows], [409, [2]]);
  const inside = await ai(PATH, {method: 'POST', body: {ownerUserId: EDITOR, entries: [aiRow({amountYen: yen(3)}), aiRow({amountYen: yen(3)})]}});
  assert.deepEqual([inside.status, inside.body.details?.rows], [409, [2]]);
  assert.equal(await countRows(db), 1);
  // 額か根拠が違えば足せる。本人が取り消した行と同じ行は入れ直せる
  assert.equal((await ai(PATH, {method: 'POST', body: {ownerUserId: EDITOR, entries: [aiRow({amountYen: yen(2)})]}})).status, 201);
  const first = (await call(editor, PATH)).body.rows.find((r) => r.amountYen === yen(1));
  assert.equal((await call(editor, `${PATH}/${first.id}/reverse`, {method: 'POST', body: {reason: '架空の取消'}})).status, 201);
  assert.equal((await ai(PATH, {method: 'POST', body: {ownerUserId: EDITOR, entries: [aiRow()]}})).status, 201);
});

test('FR-ACCT-COMP-013 AI の本文の状態と ownerUserId: 確認済みは許可の一覧が 403、読めない状態・ownerUserId の形の誤りは人と同じ 400、状態を null・空で送れば未確認で入る', async (t) => {
  // 許可の一覧の本文の決まりは確認済みの行だけを断る
  assert.equal(compensationEntryRefusal({entries: [aiRow({status: 'reviewed'})]}), COMPENSATION_ENTRY_REFUSAL);
  for (const status of [undefined, null, '', 'unverified', 'bogus', 'Reviewed']) assert.equal(compensationEntryRefusal({entries: [aiRow({status})]}), null, String(status));
  assert.equal(compensationEntryRefusal(null), null);
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const editor = await login(EMAIL.editor);
  const ai = await aiApp(db);
  assert.equal((await call(editor, `${PATH}/delegation`, {method: 'POST', body: {allowed: true}})).status, 201);
  for (const status of ['bogus', 'Reviewed', 0]) {
    const refused = await ai(PATH, {method: 'POST', body: {ownerUserId: EDITOR, entries: [aiRow({status})]}});
    assert.deepEqual([refused.status, refused.body.details?.errors?.[0]?.field], [400, 'status'], String(status));
  }
  for (const ownerUserId of ['2', 0, -1, 1.5, 2 ** 53]) {
    const refused = await ai(PATH, {method: 'POST', body: {ownerUserId, entries: [aiRow()]}});
    assert.deepEqual([refused.status, refused.body.details?.errors?.[0]?.field], [400, 'ownerUserId'], String(ownerUserId));
  }
  assert.equal(await countRows(db), 0);
  assert.equal((await ai(PATH, {method: 'POST', body: {ownerUserId: EDITOR, entries: [aiRow({status: null}), aiRow({amountYen: yen(2), status: ''})]}})).status, 201);
  assert.deepEqual((await call(editor, PATH)).body.rows.map((r) => r.status), ['unverified', 'unverified']);
});

test('FR-ACCT-COMP-012 FR-ACCT-COMP-014 委任は本人の所属が制作担当・期限切れなら効かず、委任している人の一覧は AI だけが読める', async (t) => {
  const member = {role: 'editor', expires_at: null};
  const allowed = [{id: 1, allowed: 1}];
  const now = '2026-11-28T00:00:00.000Z';
  assert.equal(delegationActive(allowed, {membership: member, now}), true);
  assert.equal(delegationActive([...allowed, {id: 2, allowed: 0}], {membership: member, now}), false, '最新の行が取り下げ');
  assert.equal(delegationActive([{id: 2, allowed: 0}, {id: 3, allowed: 1}], {membership: member, now}), true);
  assert.equal(delegationActive(allowed, {membership: {role: 'production', expires_at: null}, now}), false);
  assert.equal(delegationActive(allowed, {membership: {role: 'editor', expires_at: '2026-11-27T23:59:59.000Z'}, now}), false);
  assert.equal(delegationActive(allowed, {membership: {role: 'editor', expires_at: '2026-11-28T00:00:01.000Z'}, now}), true);
  assert.equal(delegationActive(allowed, {membership: null, now}), false);
  assert.equal(delegationActive([], {membership: member, now}), false);
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const editor = await login(EMAIL.editor);
  const ai = await aiApp(db);
  assert.equal((await call(editor, `${PATH}/delegation`, {method: 'POST', body: {allowed: true}})).status, 201);
  assert.equal((await call(editor, `${PATH}/delegations`)).status, 403, '人には一覧を返さない');
  assert.deepEqual((await ai(`${PATH}/delegations`)).body.owners.map((o) => o.userId), [EDITOR]);
  // 本人の所属が期限切れになると、委任の行が残っていても AI は読めず書けず、一覧からも外れる
  await db.run("UPDATE memberships SET expires_at='2000-01-01T00:00:00.000Z' WHERE org_id=1 AND user_id=?", [EDITOR]);
  assert.equal((await ai(`${PATH}?owner=${EDITOR}`)).status, 403);
  assert.equal((await ai(PATH, {method: 'POST', body: {ownerUserId: EDITOR, entries: [aiRow()]}})).status, 403);
  assert.deepEqual((await ai(`${PATH}/delegations`)).body.owners, []);
  await db.run("UPDATE memberships SET expires_at=NULL, role='production' WHERE org_id=1 AND user_id=?", [EDITOR]);
  assert.equal((await ai(`${PATH}?owner=${EDITOR}`)).status, 403, '制作担当の本人は報酬の画面を見られないので委任も効かない');
  assert.equal(await countRows(db), 0);
});

test('FR-ACCT-COMP-015 AI の書き込みは、読んだあとに本人の行が足されたか委任が取り下げられたら、同じ batch の止めで1行も足さない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const editor = await login(EMAIL.editor);
  assert.equal((await call(editor, `${PATH}/delegation`, {method: 'POST', body: {allowed: true}})).status, 201);
  const read = readCompensationEntries({entries: [aiRow()]}).rows;
  const lastId = await readLastCompensationId(db, 1, EDITOR);
  assert.equal(lastId, 0);
  // 読んだあとに本人が行を足した（同時の送信・再送と同じ形）
  assert.equal((await call(editor, PATH, {method: 'POST', body: {entries: [row({amountYen: yen(4)})]}})).status, 201);
  const {isGuardViolation} = await import('../src/data-platform/db-errors.mjs');
  await assert.rejects(addCompensationRows(db, 1, EDITOR, read, {createdBy: ADMIN, via: 'ai', aiLastId: lastId}), (e) => isGuardViolation(e));
  assert.equal(await countRows(db), 1);
  // 読んだあとに本人が取り下げた
  const fresh = await readLastCompensationId(db, 1, EDITOR);
  assert.equal((await call(editor, `${PATH}/delegation`, {method: 'POST', body: {allowed: false}})).status, 201);
  await assert.rejects(addCompensationRows(db, 1, EDITOR, read, {createdBy: ADMIN, via: 'ai', aiLastId: fresh}), (e) => isGuardViolation(e));
  assert.equal(await countRows(db), 1);
  // 委任中で行が増えていなければ入る
  assert.equal((await call(editor, `${PATH}/delegation`, {method: 'POST', body: {allowed: true}})).status, 201);
  await addCompensationRows(db, 1, EDITOR, read, {createdBy: ADMIN, via: 'ai', aiLastId: fresh});
  assert.equal(await countRows(db), 2);
});
