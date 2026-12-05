// 締めの純関数（src/expenses/remainder-close/remainder-close-model.mjs）を、取り分の額の正解表（test/fixtures/remainder-amounts/cases.json。src を読まずに作った）の
// 案件で確かめる。期待値は要件 docs/requirements/expenses/remainder-share.md の受け入れシナリオ1・10・11・12・13・14 と FR-EXP-REMAIN-030〜033 から持ってくる。
// 締めの記録の額は取り分の額をそのまま写す（式を作り直さない）ことも確かめる。数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProjectMoney} from '../src/expenses/project-money/project-money-model.mjs';
import {CLOSE_FIELDS, CLOSE_PROBLEMS, closeAccess, closeProblems, closeView, closingRecord, closingsFromRows, expectChanges, normalizeCloseInput, sameClosing}
  from '../src/expenses/remainder-close/remainder-close-model.mjs';
import {contractNewer, ownShareOf} from '../src/expenses/remainder-terms/remainder-terms-model.mjs';
import {AMOUNT_CASES, amountsInput} from './remainder-amounts-fixture.mjs';

const entry = (name) => AMOUNT_CASES.cases.find((c) => c.name.startsWith(name));
const inputOf = (name, patch = {}) => {
  const input = amountsInput(entry(name));
  const next = {...input, ...patch};
  if (patch.terms !== undefined || patch.contract !== undefined) next.ownShare = ownShareOf({terms: next.terms, contract: next.contract});
  return next;
};
const viewOf = (name, patch = {}) => buildProjectMoney(inputOf(name, patch));
const problemsOf = (name, patch = {}) => {
  const input = inputOf(name, patch);
  return closeProblems({view: buildProjectMoney(input), terms: input.terms, contract: input.contract}).map((p) => p.kind);
};
// 締めの記録を、store が読む行の形（remainder_closings・remainder_closing_lines）にする
const rowsOf = (record, closingNo = 1, extra = {}) => ({
  closings: [{closing_no: closingNo, budget_version_no: record.budgetVersionNo, terms_version_no: record.termsVersionNo, contract_version_no: record.contractVersionNo,
    fee_placement: record.feePlacement, budget_ex_tax_yen: record.budgetExTaxYen, commission_yen: record.commissionYen, self_fee_yen: record.selfFeeYen,
    own_share_yen: record.ownShareYen, actual_ex_tax_yen: record.actualExTaxYen, actual_line_count: record.actualLineCount, remainder_yen: record.remainderYen,
    company_part_yen: record.companyPartYen, company_keep_yen: record.companyKeepYen, line_count: record.lines.length, closed_by: 1, closed_at: '2026-11-30 10:00:00', ...extra}],
  lines: record.lines.map((l) => ({closing_no: closingNo, seq: l.seq, kind: l.kind, destination_seq: l.destinationSeq, party_seq: l.partySeq, partner_id: l.partnerId,
    role: l.role, legal_form: l.legalForm, share_bps: l.shareBps, amount_yen: l.amountYen, pool_holding: l.poolHolding, pool_target: l.poolTarget,
    pool_work_id: l.poolWorkId, yen: l.yen})),
});

test('FR-EXP-REMAIN-030 シナリオ1の締めの記録は、予算 950万円・自社の取り分 30万円・実費 800万円・残金 120万円・会社 72万円・個人L 48万円・会社に残る 178万円と版の番号を持ち、額は取り分の額の値をそのまま写す', () => {
  const input = inputOf('シナリオ1');
  const view = buildProjectMoney(input);
  assert.deepEqual(closeProblems({view, terms: input.terms, contract: input.contract}), []);
  const record = closingRecord({view, terms: input.terms, contract: input.contract});
  assert.deepEqual({...record, lines: undefined}, {budgetVersionNo: 1, termsVersionNo: 1, contractVersionNo: 1, feePlacement: 'outside', budgetExTaxYen: 9500000,
    commissionYen: 760000, selfFeeYen: 300000, ownShareYen: 300000, actualExTaxYen: 8000000, actualLineCount: 2, remainderYen: 1200000, companyPartYen: 720000,
    companyKeepYen: 1780000, lines: undefined});
  assert.deepEqual(record.lines.map((l) => [l.seq, l.kind, l.destinationSeq, l.partySeq, l.partnerId, l.legalForm, l.shareBps, l.yen]),
    [[1, 'company', 1, null, null, null, 6000, 720000], [2, 'person', 2, 2, 11, 'individual', 4000, 480000]]);
  // 式を作り直さない: 記録の額は取り分の額（remainderAmounts）の値と同じ
  assert.deepEqual([record.remainderYen, record.companyKeepYen, record.companyPartYen, record.lines.map((l) => l.yen)],
    [view.amounts.baseYen, view.amounts.keep.yen, view.amounts.keep.companyYen, view.amounts.destinations.map((d) => d.yen)]);
});

test('FR-EXP-REMAIN-030 超過で制作会社が全部負うときの記録は、残金 −90万円・会社の負担の行 90万円・会社に残る 16万円（76＋30−90）', () => {
  const input = inputOf('超過 90万円・制作会社が全部負う');
  const view = buildProjectMoney(input);
  assert.deepEqual(closeProblems({view, terms: input.terms, contract: input.contract}), []);
  const record = closingRecord({view, terms: input.terms, contract: input.contract});
  assert.deepEqual([record.remainderYen, record.companyPartYen, record.companyKeepYen, record.lines.map((l) => [l.kind, l.yen])],
    [-900000, -900000, 160000, [['company', 900000]]]);
  // 受け取り手ごとに割合で、自社が 100% を負う（個人は 0円）ときも締められ、0円の個人の行も残す
  const own = inputOf('超過 90万円・受け取り手ごとに割合（自社 100%');
  const ownView = buildProjectMoney(own);
  assert.deepEqual(closeProblems({view: ownView, terms: own.terms, contract: own.contract}), []);
  assert.deepEqual(closingRecord({view: ownView, terms: own.terms, contract: own.contract}).lines.map((l) => [l.kind, l.partySeq, l.yen]),
    [['company', 1, 900000], ['person', 2, 0], ['person', 3, 0]]);
});

test('FR-EXP-REMAIN-031 FR-EXP-REMAIN-007 締められないわけ: 確定版なし・未確認の実費・税抜が不明の行・条件の版なし・未確認の版・超過で負担が未入力・行き先が0行・和が合わない、はそれぞれ当たり、直した側では当たらない', () => {
  assert.deepEqual(problemsOf('シナリオ1'), []);
  assert.deepEqual(problemsOf('確定版が無い'), ['draft_budget']);
  assert.deepEqual(problemsOf('シナリオ11'), ['unconfirmed']);
  assert.deepEqual(problemsOf('税抜が不明の実費の行がある'), ['tax_unknown']);
  assert.deepEqual(problemsOf('シナリオ2'), ['no_terms']);
  assert.deepEqual(problemsOf('シナリオ12'), ['unchecked']);
  assert.deepEqual(problemsOf('シナリオ10'), ['deficit']);
  assert.deepEqual(problemsOf('条件の版に行き先が0行'), ['no_destinations']);
  assert.deepEqual(problemsOf('シナリオ8'), ['allocation']);
  assert.deepEqual(problemsOf('割合と額の行が混ざる'), ['allocation']);
  // 残金 0円で行き先が 0円ずつなら締められる
  assert.deepEqual(problemsOf('残金 0円'), []);
  // 制作委託費が未入力なら会社に残る額を出せないので断る（外。内なら自社の取り分の未入力として出す）
  assert.deepEqual(problemsOf('シナリオ3'), ['commission']);
  assert.deepEqual(problemsOf('内で契約の版の率が未入力'), ['own_share']);
  // 内で予算書の制作管理費と制作委託費が違えば断り（要確認4）、同じなら断らない
  assert.deepEqual(problemsOf('シナリオ5'), ['management_fee_diff']);
  assert.deepEqual(problemsOf('シナリオ4'), []);
  // 超過を個人・発注元が負う分の受け取り方は決まっていない（要確認7）ので断る。選んだ形で読めない負担も断る
  assert.deepEqual(problemsOf('超過 90万円・残金と同じ割合で分ける（会社'), ['deficit_collection']);
  assert.deepEqual(problemsOf('超過 90万円・発注元へ'), ['deficit_collection']);
  assert.deepEqual(problemsOf('超過 90万円・残金と同じ割合で分ける・行き先にプール'), ['deficit']);
  // 境界: 超過 1円を同じ割合で分けて個人が 0円なら会社だけが負うので締められる
  assert.deepEqual(problemsOf('境界 超過 1円'), []);
});

test('FR-EXP-REMAIN-031 個人の受け取り手の法人か個人かが未確認・プールの持ち方か送り先が未入力・会社に残る額が出せないあいだは断る', () => {
  const base = inputOf('シナリオ9');
  // シナリオ9 のプールは持ち方も送り先も未入力
  assert.deepEqual(problemsOf('シナリオ9'), ['pool']);
  const pooled = {...base.terms, destinations: base.terms.destinations.map((d) => (d.kind === 'pool' ? {...d, poolHolding: 'carry_over', poolTarget: 'undecided'} : d))};
  assert.deepEqual(problemsOf('シナリオ9', {terms: pooled}), []);
  assert.deepEqual(problemsOf('シナリオ9', {terms: {...pooled, destinations: pooled.destinations.map((d) => (d.kind === 'pool' ? {...d, poolTarget: null} : d))}}), ['pool']);
  const one = inputOf('シナリオ1').terms;
  const unverified = {...one, parties: one.parties.map((p) => (p.seq === 2 ? {...p, legalForm: 'unverified'} : p))};
  assert.deepEqual(problemsOf('シナリオ1', {terms: unverified}), ['legal_form']);
  // 会社に残る額が材料の食い違いで「出せない」（自社の取り分と契約の版が食い違う）
  const input = inputOf('シナリオ1');
  const mismatch = buildProjectMoney({...input, ownShare: {...input.ownShare, selfFeeYen: 300001}});
  assert.equal(mismatch.amounts.keep.state, 'unavailable');
  assert.deepEqual(closeProblems({view: mismatch, terms: input.terms, contract: input.contract}).map((p) => p.kind), ['keep_unavailable']);
  // 未確認の行の数が確かに0と読めないとき（欠けた値）も断る側に倒す
  const view = buildProjectMoney(input);
  const broken = {...view, actual: {...view.actual, unconfirmed: {...view.actual.unconfirmed, count: Number.NaN}}};
  assert.deepEqual(closeProblems({view: broken, terms: input.terms, contract: input.contract}), [{kind: 'unconfirmed', count: null}]);
  // 型「受託制作」でない案件（取り分の額が無い）は締めない
  assert.deepEqual(closeProblems({view: buildProjectMoney({...input, contractProduction: false}), terms: input.terms, contract: input.contract}), [{kind: 'not_contract'}]);
  assert.ok(CLOSE_PROBLEMS.includes('keep_unavailable') && CLOSE_PROBLEMS.includes('unchanged'));
});

test('FR-EXP-REMAIN-005 確かめたあとに契約の版が足されたら（番号を持たない古い版も）制作委託費から出した額を未確認にし、締めを断る。契約の版が同じなら断らない', () => {
  const input = inputOf('シナリオ1');
  assert.deepEqual([contractNewer({terms: input.terms, contract: input.contract}), contractNewer({terms: input.terms, contract: {...input.contract, versionNo: 2}})], [false, true]);
  assert.equal(contractNewer({terms: {...input.terms, contractVersionNo: null}, contract: input.contract}), true, '番号を持たない版は未確認に倒す');
  assert.equal(contractNewer({terms: input.terms, contract: null}), false, '契約の版が無ければ制作委託費が出ない');
  assert.equal(contractNewer({terms: null, contract: input.contract}), false);
  const newer = {...input.contract, versionNo: 2};
  const outside = viewOf('シナリオ1', {contract: newer});
  // 外: 残金と行き先は制作委託費に依らないので印を変えず、会社に残る額だけが未確認（contractStale）
  assert.deepEqual([outside.amounts.unchecked, outside.amounts.contractStale, outside.remainder.ownShare.unchecked], [false, true, false]);
  assert.deepEqual(problemsOf('シナリオ1', {contract: newer}), ['contract_newer']);
  // 内: 制作委託費は自社の取り分の項なので、自社の取り分・行き先の額も未確認
  const inside = viewOf('シナリオ4', {contract: newer});
  assert.deepEqual([inside.amounts.unchecked, inside.amounts.contractStale, inside.remainder.ownShare.unchecked], [true, true, true]);
  assert.deepEqual(problemsOf('シナリオ4', {contract: newer}), ['contract_newer']);
  const fresh = viewOf('シナリオ4');
  assert.deepEqual([fresh.amounts.unchecked, fresh.amounts.contractStale, fresh.remainder.ownShare.unchecked], [false, false, false]);
});

test('FR-EXP-REMAIN-033 最新の締めと同じ材料なら締めた状態（鎖の「行き先」は済み）で、同じ記録は足さない。実費が変わると前の記録は変わらず、決め直す状態になる', () => {
  const input = inputOf('シナリオ1');
  const record = closingRecord({view: buildProjectMoney(input), terms: input.terms, contract: input.contract});
  const closings = closingsFromRows(rowsOf(record));
  assert.equal(closings[0].complete, true);
  assert.equal(sameClosing(closings[0], record), true);
  const closed = buildProjectMoney({...input, closings});
  assert.deepEqual([closed.close.state, closed.close.latestNo, closed.close.problems, closed.chain.find((s) => s.key === 'alloc').state], ['closed', 1, [], 'done']);
  assert.deepEqual(closeProblems({view: closed, terms: input.terms, contract: input.contract, latest: closings[0]}), [{kind: 'unchanged', closingNo: 1}]);
  // 締めたあとに請求が1件届いた（税抜 10万円・確認済み）: 前の記録はそのまま、いまの材料は残金 110万円で、決め直せる
  const more = {...input, closings, lines: [...input.lines, {...input.lines[1], id: 3, entry_key: 'ra-3', ex_tax_yen: 100000, tax_yen: 10000, inc_tax_yen: 110000}],
    checks: [...input.checks, {line_id: 3, checked_by: 1, checked_at: '2026-11-01 00:00:00'}]};
  const changed = buildProjectMoney(more);
  assert.deepEqual([changed.close.state, changed.close.latest.remainderYen, changed.remainder.yen, changed.close.problems], ['changed', 1200000, 1100000, []]);
  assert.notEqual(changed.chain.find((s) => s.key === 'alloc').state, 'done');
  assert.equal(closingRecord({view: changed, terms: more.terms, contract: more.contract}).remainderYen, 1100000);
  // 締めが無い案件は none。欠けた記録（行の数が合わない）は同じと読まない
  assert.equal(buildProjectMoney(input).close.state, 'none');
  const broken = closingsFromRows({...rowsOf(record), lines: rowsOf(record).lines.slice(0, 1)});
  assert.deepEqual([broken[0].complete, sameClosing(broken[0], record), buildProjectMoney({...input, closings: broken}).close.state], [false, false, 'changed']);
  // 受託制作でない案件には締めの節を出さない
  assert.equal(buildProjectMoney({...input, contractProduction: false}).close, null);
});

test('FR-EXP-REMAIN-018 FR-EXP-REMAIN-032 締めの本文は知らない欄と読めない値を誤りにし、画面が見ていた値と読み直した値の違う欄を返す', () => {
  const body = {previousClosingNo: 0, budgetVersionNo: 1, termsVersionNo: 1, contractVersionNo: 1, remainderYen: 1200000, companyKeepYen: 1780000};
  assert.deepEqual(normalizeCloseInput(body), {ok: true, errors: [], value: {...body, terms: null}});
  assert.deepEqual(normalizeCloseInput({...body, extra: 1}).errors.map((e) => e.field), ['extra']);
  assert.deepEqual(normalizeCloseInput({...body, previousClosingNo: -1, budgetVersionNo: 0, remainderYen: 1.5}).errors.map((e) => e.field),
    ['previousClosingNo', 'budgetVersionNo', 'remainderYen']);
  assert.deepEqual(normalizeCloseInput({budgetVersionNo: 1}).errors.map((e) => e.field), ['previousClosingNo', 'termsVersionNo', 'contractVersionNo', 'remainderYen', 'companyKeepYen']);
  assert.deepEqual(normalizeCloseInput({...body, contractVersionNo: null, remainderYen: null, companyKeepYen: null, terms: {previousVersionNo: 1}}).value.terms, {previousVersionNo: 1});
  assert.deepEqual(normalizeCloseInput({...body, terms: [1]}).errors.map((e) => e.field), ['terms']);
  assert.deepEqual(normalizeCloseInput(null).ok, false);
  assert.deepEqual(CLOSE_FIELDS, ['previousClosingNo', 'budgetVersionNo', 'termsVersionNo', 'contractVersionNo', 'remainderYen', 'companyKeepYen', 'terms']);
  // 画面が見ていた値（お金の1枚の close.expect）と同じなら違いなし。ひとつでも違えばその欄
  const view = viewOf('シナリオ1');
  assert.deepEqual(view.close.expect, {budgetVersionNo: 1, termsVersionNo: 1, contractVersionNo: 1, remainderYen: 1200000, companyKeepYen: 1780000});
  assert.deepEqual(expectChanges(body, view.close.expect), []);
  assert.deepEqual(expectChanges({...body, remainderYen: 1100000, termsVersionNo: 2}, view.close.expect), ['termsVersionNo', 'remainderYen']);
});

test('FR-EXP-REMAIN-034 締められるのは管理者の人のログインだけで、AI（サービストークン）・編集担当・制作担当は書けない', () => {
  assert.deepEqual(closeAccess({role: 'admin', authKind: 'person'}), {read: true, write: true});
  assert.deepEqual(closeAccess({role: 'admin', authKind: 'service_token', via: 'service_token'}), {read: true, write: false});
  assert.deepEqual(closeAccess({role: 'admin', authKind: 'person', via: 'service_token'}), {read: true, write: false});
  assert.deepEqual(closeAccess({role: 'editor', financeProject: true, authKind: 'person'}), {read: true, write: false});
  assert.deepEqual(closeAccess({role: 'editor', financeProject: false, authKind: 'person'}), {read: false, write: false});
  assert.deepEqual(closeAccess({role: 'production', financeProject: true, authKind: 'person'}), {read: false, write: false});
  // 締めの記録が読めるのは条件の版と同じ人（読めない人には close を返さない受け口の側は test/remainder-close.test.mjs）
  assert.deepEqual(closeView({view: viewOf('シナリオ1'), terms: null}).problems.map((p) => p.kind), ['no_terms']);
});

test('FR-EXP-REMAIN-033 同じ材料かは、版の番号と額のほかに、行の受け取り手・役・法人か個人か・割合・額・プールの持ち方と送り先まで比べる（版を介さずに変わった行は同じと読まない）', () => {
  const input = inputOf('シナリオ9');
  const terms = {...input.terms, destinations: input.terms.destinations.map((d) => (d.kind === 'pool' ? {...d, poolHolding: 'carry_over', poolTarget: 'undecided'} : d))};
  const view = buildProjectMoney({...input, terms});
  const record = closingRecord({view, terms, contract: input.contract});
  const [closing] = closingsFromRows(rowsOf(record));
  assert.equal(sameClosing(closing, record), true);
  const changed = (index, patch) => ({...closing, lines: closing.lines.map((l, i) => (i === index ? {...l, ...patch} : l))});
  for (const [index, patch] of [[2, {poolHolding: 'keep_in_company'}], [2, {poolTarget: 'work', poolWorkId: 7}], [1, {legalForm: 'corporation'}], [1, {role: 'producer'}],
    [0, {shareBps: 5001}], [0, {amountYen: 600000, shareBps: null}], [1, {partnerId: 12}], [0, {yen: 600001}]]) {
    assert.equal(sameClosing(changed(index, patch), record), false, JSON.stringify(patch));
  }
});

test('FR-EXP-REMAIN-033 行の欠けた締めの記録は「いまの締め」に使わず、番号の最大の次を送り返す番号にし、次の締めを断るわけ（incomplete_closing）を返す', () => {
  const input = inputOf('シナリオ1');
  const record = closingRecord({view: buildProjectMoney(input), terms: input.terms, contract: input.contract});
  const first = rowsOf(record, 1);
  const second = rowsOf(record, 2);
  const closings = closingsFromRows({closings: [...first.closings, ...second.closings], lines: [...first.lines, ...second.lines.slice(0, 1)]});
  assert.deepEqual(closings.map((c) => c.complete), [true, false]);
  const view = buildProjectMoney({...input, closings});
  assert.deepEqual([view.close.state, view.close.latest.closingNo, view.close.latestNo, view.close.problems.map((p) => p.kind)], ['changed', 1, 2, ['incomplete_closing', 'unchanged']]);
  assert.notEqual(view.chain.find((s) => s.key === 'alloc').state, 'done');
});
