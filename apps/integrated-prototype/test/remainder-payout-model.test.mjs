// 渡す（個人へ払う残金の取り分を経費の行に結ぶ）の純関数（src/expenses/remainder-payout/remainder-payout-model.mjs）を、正解表
// test/fixtures/remainder-payout/cases.json（要件の文から src を読まずに手で出した）と、渡せないわけ・起こす経費の値・取消の確かめで確かめる。
// 正解表の入力は store の行の形に、ここの組み立て（src を通さない）で広げる。数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {closingsFromRows} from '../src/expenses/remainder-close/remainder-close-model.mjs';
import {CANCEL_FIELDS, PAYOUT_FIELDS, cancelTarget, currentExpense, expenseFactsFromRows, handView, normalizeCancelInput, normalizePayoutInput, payoutAccess, payoutExpense,
  payoutProblems, payoutsFromRows} from '../src/expenses/remainder-payout/remainder-payout-model.mjs';

const CASES = JSON.parse(readFileSync(new URL('./fixtures/remainder-payout/cases.json', import.meta.url), 'utf8')).cases;

// 正解表の1件を、store の行（readRemainderClosingRecords・readRemainderPayoutRecords の形）に広げる
function rowsOf(c) {
  const closings = c.closings.map((x) => ({closing_no: x.no, budget_version_no: 1, terms_version_no: 1, contract_version_no: 1, fee_placement: 'outside',
    budget_ex_tax_yen: 0, commission_yen: 0, self_fee_yen: 0, own_share_yen: 0, actual_ex_tax_yen: 0, actual_line_count: 0, remainder_yen: x.remainder,
    company_part_yen: 0, company_keep_yen: 0, line_count: x.lineCount ?? x.lines.length, closed_by: 1, closed_at: '2026-12-04 00:00:00'}));
  const lines = c.closings.flatMap((x) => x.lines.map(([kind, yen, partner], i) => ({closing_no: x.no, seq: i + 1, kind, destination_seq: i + 1, party_seq: null,
    partner_id: kind === 'person' ? partner : null, role: kind === 'person' ? 'line_producer' : null, legal_form: kind === 'person' ? 'individual' : null, share_bps: null,
    amount_yen: null, pool_holding: kind === 'pool' ? 'keep_in_company' : null, pool_target: kind === 'pool' ? 'undecided' : null, pool_work_id: null, yen})));
  const records = {
    payouts: c.payouts.map(([closingNo, lineSeq, payoutNo, expenseId]) => ({closing_no: closingNo, line_seq: lineSeq, payout_no: payoutNo, expense_id: expenseId,
      created_by: 1, created_at: '2026-12-04 00:00:00'})),
    expenses: c.expenses.map((e) => ({id: e.id, partner_id: e.partner, work_id: null, incurred_on: '2026-12-04', accounting_month: '2026-12', actual_ex_tax: e.ex ?? e.inc,
      tax_amount: e.inc - (e.ex ?? e.inc), actual_inc_tax: e.inc})),
    details: c.expenses.filter((e) => e.detailed).map((e) => ({expense_id: e.id, invoice_id: e.id + 1000})),
    invoices: c.expenses.filter((e) => e.detailed).map((e) => ({expense_id: e.id, version_no: 1, active: 1, due_on: e.due})),
    accounting: c.expenses.filter((e) => e.accounting).map((e) => ({expense_id: e.id, version_no: 1, active: 1, withholding_state: e.accounting,
      withholding_yen: e.accounting === 'confirmed' ? 0 : null})),
    payments: c.expenses.flatMap((e) => e.payments.map(([amount, withheld, id, reverses]) => ({id: e.id * 100 + id, expense_id: e.id, paid_on: '2026-12-25',
      amount_yen: amount, reverses_id: reverses === null ? null : e.id * 100 + reverses, withheld_yen: withheld}))),
    voids: c.expenses.filter((e) => e.void).map((e) => ({expense_id: e.id, voided_on: '2026-12-26', replacement_expense_id: e.void.replacement})),
  };
  return {closings: closingsFromRows({closings, lines}), records};
}

const viewOf = (c) => {
  const {closings, records} = rowsOf(c);
  return handView({closings, closeState: c.closeState, payouts: payoutsFromRows(records.payouts), facts: expenseFactsFromRows(records)});
};

for (const c of CASES) {
  test(`FR-EXP-REMAIN-036 FR-EXP-REMAIN-037 FR-EXP-REMAIN-049 FR-EXP-REMAIN-050 FR-EXP-PLBS-021 正解表: ${c.name}`, () => {
    const view = viewOf(c);
    const e = c.expected;
    assert.equal(view.state, e.state ?? 'open');
    assert.deepEqual(view.lines.map((l) => [l.lineSeq, l.partnerId, l.yen, l.state, l.handedYen, l.pendingYen, l.payoutNo, l.expenseId, l.dueOn, l.nextPayoutNo]), e.lines);
    assert.deepEqual(view.earlier.map((x) => [x.partnerId, x.closingNos, x.handedYen, x.pendingYen, x.decidedYen, x.diffYen, x.kind]), e.earlier);
    assert.deepEqual(view.pool.map((p) => [p.seq, p.yen]), e.pool);
    assert.deepEqual([view.progress.done, view.progress.total], e.progress);
    assert.deepEqual([view.complete, view.step], [e.complete, e.step]);
    assert.deepEqual(view.bs === null ? null : [view.bs.yen, view.bs.unresolved], e.bs);
    // BS を出さないわけ（reclose 前の締めの渡すが生きている・mismatch 渡した経費が締めの行と違う）
    if (e.bs?.[1]) assert.deepEqual(view.bs.reasons, e.bsReasons);
    assert.deepEqual(view.incomplete, e.incomplete ?? []);
    // 個人へ払う行には、源泉と所得の区分が確定前の印が付く（FR-EXP-REMAIN-037）
    for (const line of view.lines) assert.equal(line.withholding, 'pending');
  });
}

test('FR-EXP-REMAIN-036 正解表の結果は、結びと経費の行を渡す並びによらない', () => {
  for (const c of CASES) {
    const {closings, records} = rowsOf(c);
    const reversed = {...records, payouts: [...records.payouts].reverse(), expenses: [...records.expenses].reverse(), voids: [...records.voids].reverse()};
    const a = handView({closings, closeState: c.closeState, payouts: payoutsFromRows(records.payouts), facts: expenseFactsFromRows(records)});
    const b = handView({closings, closeState: c.closeState, payouts: payoutsFromRows(reversed.payouts), facts: expenseFactsFromRows(reversed)});
    assert.deepEqual(b, a, c.name);
  }
});

const caseNamed = (name) => CASES.find((c) => c.name.startsWith(name));

test('FR-EXP-REMAIN-047 FR-EXP-REMAIN-050 FR-EXP-REMAIN-052 渡せないわけ: 締めが無い・欠けた締め・最新でない締め・材料が変わった・行が無い・個人でない・渡した・前の締めの渡す、を当たったものすべて返す', () => {
  const none = viewOf(caseNamed('締めの記録が無い'));
  assert.deepEqual(payoutProblems({hand: none, input: {closingNo: 1, lineSeq: 2}}), [{kind: 'no_closing'}]);
  const todo = viewOf(caseNamed('締め1 の個人L 48万円をまだ渡していない'));
  assert.deepEqual(payoutProblems({hand: todo, input: {closingNo: 1, lineSeq: 2}}), []);
  assert.deepEqual(payoutProblems({hand: todo, input: {closingNo: 2, lineSeq: 2}}), [{kind: 'not_latest', closingNo: 1}]);
  assert.deepEqual(payoutProblems({hand: todo, input: {closingNo: 1, lineSeq: 1}}).map((p) => p.kind), ['no_line']);
  assert.deepEqual(payoutProblems({hand: todo, input: {closingNo: 1, lineSeq: 7}}).map((p) => p.kind), ['no_line']);
  const pooled = viewOf(caseNamed('プールの行がある'));
  assert.deepEqual(payoutProblems({hand: pooled, input: {closingNo: 1, lineSeq: 3}}).map((p) => p.kind), ['not_person']);
  assert.deepEqual(payoutProblems({hand: pooled, input: {closingNo: 1, lineSeq: 2}}), [{kind: 'handed', lineSeq: 2, payoutNo: 1, state: 'paid'}]);
  const changed = viewOf(caseNamed('渡し終えたが、締めたあとに材料が変わった'));
  assert.deepEqual(payoutProblems({hand: changed, input: {closingNo: 1, lineSeq: 2}}).map((p) => p.kind), ['reclose', 'handed']);
  const over = viewOf(caseNamed('締め1 で個人L に48万円を渡し終えたあと'));
  assert.deepEqual(payoutProblems({hand: over, input: {closingNo: 2, lineSeq: 2}}),
    [{kind: 'earlier_payout', lineSeq: 2, closingNos: [1], handedYen: 480000, pendingYen: 0, decidedYen: 440000, diffYen: -40000, diffKind: 'over_paid'}]);
  const broken = viewOf(caseNamed('締め2 の記録の行が欠けている'));
  assert.deepEqual(payoutProblems({hand: broken, input: {closingNo: 1, lineSeq: 2}}).map((p) => p.kind), ['incomplete_closing', 'reclose', 'handed']);
  // 超過の締めの個人の行（負担）は払う行でない
  const deficit = viewOf(caseNamed('超過で負担を個人が負う締め'));
  assert.deepEqual(payoutProblems({hand: deficit, input: {closingNo: 1, lineSeq: 2}}).map((p) => p.kind), ['no_line']);
});

test('FR-EXP-REMAIN-048 渡すで起こす経費の行は、作品なし・支払先が受け取り手・税抜が行の額・消費税 0円・計上月が渡した日の月で、額が整数の円でなければ起こさない', () => {
  const [line] = viewOf(caseNamed('締め1 の個人L 48万円をまだ渡していない')).lines;
  assert.deepEqual(payoutExpense({line, today: '2026-12-04', id: 501}), {id: 501, workId: null, partnerId: 11, incurredOn: '2026-12-04', accountingMonth: '2026-12',
    category: '残金の取り分', description: '残金の取り分（締め1）', exTaxYen: 480000, taxYen: 0, incTaxYen: 480000});
  assert.throws(() => payoutExpense({line, today: '2026/12/04', id: 501}), /YYYY-MM-DD/);
  assert.throws(() => payoutExpense({line: {...line, yen: 0}, today: '2026-12-04', id: 501}), /整数の円/);
  assert.throws(() => payoutExpense({line: {...line, yen: 1.5}, today: '2026-12-04', id: 501}), /整数の円/);
});

test('FR-EXP-REMAIN-051 取り消せるのは生きていて出金の無い渡すだけ（取り消した渡す・出金のある渡す・無い結びは断る）', () => {
  const target = (name, input) => {
    const {records} = rowsOf(caseNamed(name));
    return cancelTarget({payouts: payoutsFromRows(records.payouts), facts: expenseFactsFromRows(records), input});
  };
  const fresh = target('渡したが経費の請求書の明細も会計の版も無い', {closingNo: 1, lineSeq: 2, payoutNo: 1});
  assert.deepEqual([fresh.problems, fresh.payout.currentExpenseId, fresh.payout.detailed], [[], 101, false]);
  assert.deepEqual(target('源泉を確かめて出金予定', {closingNo: 1, lineSeq: 2, payoutNo: 1}).problems, []);
  // 出金を取り消して渡した額が 0円に戻っても、出金の記録が残る間（取消の対の出金）は取り消せる
  assert.deepEqual(target('全額を出金したあと出金を取り消した', {closingNo: 1, lineSeq: 2, payoutNo: 1}).problems, []);
  assert.deepEqual(target('源泉 49,008円を控除する形で', {closingNo: 1, lineSeq: 2, payoutNo: 1}).problems, [{kind: 'paid', handedYen: 220420}]);
  assert.deepEqual(target('渡すを取り消した', {closingNo: 1, lineSeq: 2, payoutNo: 1}).problems, [{kind: 'cancelled'}]);
  assert.deepEqual(target('渡すを取り消した', {closingNo: 1, lineSeq: 2, payoutNo: 2}).problems, [{kind: 'no_payout'}]);
  // 置き換えた経費で出金したものは、置き換えの先を見て断る
  assert.deepEqual(target('経費を取消と置き換えで直し', {closingNo: 1, lineSeq: 2, payoutNo: 1}).problems, [{kind: 'paid', handedYen: 480000}]);
  // 源泉を控除した出金を取り消すと、取消の出金が源泉も負の額で持つので渡した額は 0円に戻り、取り消せる（partial のまま残らない）
  const reversedWithheld = target('源泉 49,008円を控除した出金（430,992円）を取り消した', {closingNo: 1, lineSeq: 2, payoutNo: 1});
  assert.deepEqual([reversedWithheld.problems, reversedWithheld.payout.handedYen, reversedWithheld.payout.state], [[], 0, 'scheduled']);
  // 鎖の先が置き換えなしの取消なら、渡すはもう生きていない
  assert.deepEqual(target('経費を取消と置き換えで直したあと、置き換えた経費を置き換えなしで', {closingNo: 1, lineSeq: 2, payoutNo: 1}).problems, [{kind: 'cancelled'}]);
  // 額・支払先が締めと違う経費でも、出金が無ければ取り消せる。出金があれば断る
  assert.deepEqual(target('置き換えた経費の支払先が受け取り手と違う', {closingNo: 1, lineSeq: 2, payoutNo: 1}).problems, []);
  assert.deepEqual(target('置き換えた経費の税抜が行と違う', {closingNo: 1, lineSeq: 2, payoutNo: 1}).problems, [{kind: 'paid', handedYen: 470000}]);
});

test('FR-EXP-REMAIN-047 FR-EXP-REMAIN-049 いまの経費: 置き換えの取消をたどり、鎖のどこかに置き換えなしの取消があれば dead。読めない経費・輪は生きているとみていまの経費を持たない', () => {
  const fact = (id, replacementId) => ({id, void: replacementId === undefined ? null : {voidedOn: '2026-12-26', replacementId}});
  const facts = (...list) => new Map(list.map((f) => [f.id, f]));
  const pick = (r) => [r.dead, r.missing, r.fact?.id ?? null, r.chain];
  assert.deepEqual(pick(currentExpense(facts(fact(101)), 101)), [false, false, 101, [101]]);
  assert.deepEqual(pick(currentExpense(facts(fact(101, null)), 101)), [true, false, 101, [101]]);
  assert.deepEqual(pick(currentExpense(facts(fact(101, 102), fact(102)), 101)), [false, false, 102, [101, 102]]);
  assert.deepEqual(pick(currentExpense(facts(fact(101, 102), fact(102, null)), 101)), [true, false, 102, [101, 102]]);
  assert.deepEqual(pick(currentExpense(facts(fact(101, 102), fact(102, 103), fact(103, null)), 101)), [true, false, 103, [101, 102, 103]]);
  assert.deepEqual(pick(currentExpense(facts(fact(101, 102)), 101)), [false, true, null, [101, 102]]);
  assert.deepEqual(pick(currentExpense(facts(fact(101, 102), fact(102, 101)), 101)), [false, true, null, [101, 102]]);
});

test('FR-EXP-REMAIN-018 FR-EXP-REMAIN-034 渡す・取消の本文は知らない欄と番号でない値を誤りにし、書けるのは管理者の人のログインだけ', () => {
  assert.deepEqual(PAYOUT_FIELDS, ['closingNo', 'lineSeq']);
  assert.deepEqual(CANCEL_FIELDS, ['closingNo', 'lineSeq', 'payoutNo']);
  assert.deepEqual(normalizePayoutInput({closingNo: 1, lineSeq: 2}), {ok: true, value: {closingNo: 1, lineSeq: 2}, errors: []});
  const bad = normalizePayoutInput({closingNo: 0, lineSeq: '2', yen: 1});
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errors.map((e) => e.field), ['yen', 'closingNo', 'lineSeq']);
  assert.deepEqual(normalizeCancelInput({closingNo: 1, lineSeq: 2}).errors.map((e) => e.field), ['payoutNo']);
  assert.deepEqual(normalizePayoutInput(null).errors.map((e) => e.field), ['', 'closingNo', 'lineSeq']);
  const person = {role: 'admin', financeProject: true, authKind: 'person', via: 'access'};
  assert.deepEqual(payoutAccess(person), {read: true, write: true});
  assert.equal(payoutAccess({...person, authKind: 'service_token', via: 'service_token'}).write, false);
  assert.equal(payoutAccess({...person, role: 'editor'}).write, false);
  assert.deepEqual(payoutAccess({...person, role: 'production'}), {read: false, write: false});
});
