// お金の1枚の「決める」（締め）の画面の純関数（src/expenses/remainder-close/remainder-close-screen-model.mjs）を確かめる。期待値は要件
// docs/requirements/expenses/remainder-share.md の FR-EXP-REMAIN-024・040〜042・046 と受け入れシナリオ1・7・8（数字は架空）から持ってくる
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProjectMoney} from '../src/expenses/project-money/project-money-model.mjs';
import {moneyAllocCard, moneyBand} from '../src/expenses/project-money/project-money-screen-model.mjs';
import {CLOSE_FIELDS, closingRecord, closingsFromRows} from '../src/expenses/remainder-close/remainder-close-model.mjs';
import {amountsWithNames, canFixLeft, closeFormFrom, closeProblemItems, closeRequestBody, closingDetails, fixLeftToCompany}
  from '../src/expenses/remainder-close/remainder-close-screen-model.mjs';
import {emptyDestination, formAmounts} from '../src/expenses/remainder-terms/remainder-terms-screen-model.mjs';
import {AMOUNT_CASES, amountsInput} from './remainder-amounts-fixture.mjs';

const input = amountsInput(AMOUNT_CASES.cases.find((c) => c.name.startsWith('シナリオ1')));
const view = buildProjectMoney(input);
const contract = input.contract;
const partners = [{id: 11, name: '架空の個人L', legalForm: 'individual'}, {id: 12, name: '架空の個人P', legalForm: 'unverified'}];
const termsData = {current: input.terms, contractStale: false, partners, latestVersionNo: 1};
const row = (kind, mode, value, extra = {}) => ({...emptyDestination(kind), mode, value, ...extra});
const withRows = (form, destinations) => ({...form, destinations});
const amountsOf = (form) => formAmounts(form, {money: view, partners, contract});

test('FR-EXP-REMAIN-042 締められないわけを、その場所に出す短い語と直し方の一手にする（決まりは押したときだけ）', () => {
  assert.deepEqual(closeProblemItems([{kind: 'unconfirmed', count: 2}, {kind: 'tax_unknown', count: 1}, {kind: 'unchecked'}, {kind: 'contract_newer', contractVersionNo: 2},
    {kind: 'allocation', leftYen: 120000}, {kind: 'allocation', leftYen: -100000}, {kind: 'draft_budget'}, {kind: 'unchanged', closingNo: 1}, {kind: 'not_contract'}]), [
    {kind: 'unconfirmed', text: '実費に未確認が 2行', fix: 'confirm'},
    {kind: 'tax_unknown', text: '税抜 不明 1行', fix: 'tax'},
    {kind: 'unchecked', text: '条件が未確認', fix: 'check'},
    {kind: 'contract_newer', text: '契約の版2 を未確認', fix: 'check'},
    {kind: 'allocation', text: '12万円 が行き先なし', fix: 'left_to_company'},
    {kind: 'allocation', text: '10万円 多く割り振っています', fix: 'over_from_company'},
    {kind: 'draft_budget', text: '予算書の確定版なし', fix: 'budget'},
    {kind: 'unchanged', text: '締め1 と同じ', fix: null},
  ]);
  assert.deepEqual(closeProblemItems([{kind: 'unconfirmed', count: null}]), [{kind: 'unconfirmed', text: '実費に未確認の行', fix: 'confirm'}]);
  assert.deepEqual(closeProblemItems([{kind: 'incomplete_closing', closingNos: [2]}]), [{kind: 'incomplete_closing', text: '締め2 の行が欠けています', fix: null}]);
});

test('FR-EXP-REMAIN-024 「残りを会社へ」は人が押したときだけ寄せ、割合だけなら会社の割合で和を 100% に、額の行があれば会社の行を額にして残りを足す', () => {
  const {form, inherited} = closeFormFrom(termsData);
  assert.deepEqual([inherited, form.contractChecked, form.destinations.map((d) => [d.kind, d.mode, d.value])], [true, true, [['company', 'pct', '60'], ['person', 'pct', '40']]]);
  // 確かめたあとに契約の版が足された版は「確かめた」を引き継がない（要確認5）
  assert.deepEqual([closeFormFrom({...termsData, contractStale: true}).inherited, closeFormFrom({...termsData, contractStale: true}).form.contractChecked], [false, false]);
  // 割合だけ: 会社 50%・個人 40% → 残り 12万円。押すと会社が 60%
  const pct = withRows(form, [row('company', 'pct', '50'), {...form.destinations[1]}]);
  assert.equal(amountsOf(pct).leftYen, 120000);
  assert.deepEqual(fixLeftToCompany(pct, amountsOf(pct)).destinations.map((d) => d.value), ['60', '40']);
  // 額の行: 会社 50万円・個人 40%（48万円）→ 残り 22万円。押すと会社が額の 72万円になり、残り 0円
  const yen = withRows(form, [row('company', 'yen', '500,000'), {...form.destinations[1]}]);
  assert.equal(amountsOf(yen).leftYen, 220000);
  const fixed = fixLeftToCompany(yen, amountsOf(yen));
  assert.deepEqual(fixed.destinations.map((d) => [d.mode, d.value]), [['yen', '720,000'], ['pct', '40']]);
  assert.equal(amountsOf(fixed).leftYen, 0);
  // 多い: 会社 80万円・個人 48万円（シナリオ8 の形）→ 8万円多い。押すと会社が 72万円
  const over = withRows(form, [row('company', 'yen', '800,000'), row('person', 'yen', '480,000', {party: form.parties[1].key})]);
  assert.equal(amountsOf(over).leftYen, -80000);
  assert.deepEqual(fixLeftToCompany(over, amountsOf(over)).destinations.map((d) => d.value), ['720,000', '480,000']);
  // 会社の行が無く額で多いときは寄せられない（押せない）。行き先が0行なら会社 100% の行を足す
  const noCompany = withRows(form, [row('person', 'yen', '1,300,000', {party: form.parties[1].key})]);
  assert.equal(canFixLeft(noCompany, amountsOf(noCompany)), false);
  assert.deepEqual(fixLeftToCompany(withRows(form, []), null).destinations.map((d) => [d.kind, d.mode, d.value]), [['company', 'pct', '100']]);
  // 和が合っていれば何もしない
  assert.equal(canFixLeft(form, amountsOf(form)), false);
});

test('FR-EXP-REMAIN-046 「決める」の本文は受け付ける欄だけでできていて、画面が見ていた締めの番号・版の番号・残金・会社に残る額と、カードで直した条件の版を送る', () => {
  const body = closeRequestBody({view, amounts: view.amounts});
  assert.deepEqual(body, {previousClosingNo: 0, budgetVersionNo: 1, termsVersionNo: 1, contractVersionNo: 1, remainderYen: 1200000, companyKeepYen: 1780000});
  const withTerms = closeRequestBody({view, amounts: view.amounts, terms: {previousVersionNo: 1}});
  assert.deepEqual(Object.keys(withTerms).filter((key) => !CLOSE_FIELDS.includes(key)), []);
  assert.deepEqual(withTerms.terms, {previousVersionNo: 1});
  // 会社に残る額が出ないあいだは null を送る（0円で埋めない）
  assert.equal(closeRequestBody({view, amounts: {...view.amounts, keep: {state: 'unentered', yen: null}}}).companyKeepYen, null);
});

test('FR-EXP-REMAIN-040 最新の締めといまの材料が同じなら、帯は確定の枠、カードに締めの番号と「決め直す」、内訳に締めの記録。材料が変われば白い枠に戻り、番号は枠だけ', () => {
  const record = closingRecord({view, terms: input.terms, contract});
  const closings = closingsFromRows({closings: [{closing_no: 1, budget_version_no: 1, terms_version_no: 1, contract_version_no: 1, fee_placement: 'outside',
    budget_ex_tax_yen: 9500000, commission_yen: 760000, self_fee_yen: 300000, own_share_yen: 300000, actual_ex_tax_yen: 8000000, actual_line_count: 2,
    remainder_yen: 1200000, company_part_yen: 720000, company_keep_yen: 1780000, line_count: 2, closed_by: 1, closed_at: '2026-11-30 10:15:00'}],
  lines: record.lines.map((l) => ({closing_no: 1, seq: l.seq, kind: l.kind, destination_seq: l.destinationSeq, party_seq: l.partySeq, partner_id: l.partnerId,
    role: l.role, legal_form: l.legalForm, share_bps: l.shareBps, amount_yen: l.amountYen, pool_holding: null, pool_target: null, pool_work_id: null, yen: l.yen}))});
  const closed = {...buildProjectMoney({...input, closings}), canClose: true, terms: {versionNo: 1}};
  assert.deepEqual(moneyBand(closed).segments.map((s) => s.state), ['decided', 'decided']);
  const card = moneyAllocCard(closed);
  assert.deepEqual([card.closed, card.actions.map((a) => a.label)], [{no: 1, state: 'closed'}, ['条件で直す', '決め直す']]);
  // 日時は日本時間（受け口の closedAt は UTC。UTC 10:15 は 日本時間 19:15）
  assert.deepEqual(closingDetails(closed), {total: '締め1', rows: [{key: 'c1', label: '締め1', at: '2026/11/30 19:15', remainder: '残金 120万円', keep: '178万円', current: true}]});
  // 読むだけの人（canClose が false）には「決め直す」を出さない
  assert.deepEqual(moneyAllocCard({...closed, canClose: false}).actions.map((a) => a.label), ['条件で直す']);
  // 締めたあとに請求が足されて材料が変わると、帯は白い枠に戻り、カードの番号は枠だけ（state changed）で「決め直す」は出ない（欄を出す）
  const more = {...input, closings, lines: [...input.lines, {...input.lines[1], id: 3, entry_key: 'ra-3', ex_tax_yen: 100000, tax_yen: 10000, inc_tax_yen: 110000}],
    checks: [...input.checks, {line_id: 3, checked_by: 1, checked_at: '2026-11-01 00:00:00'}]};
  const changed = {...buildProjectMoney(more), canClose: true, terms: {versionNo: 1}};
  assert.deepEqual([moneyBand(changed).segments.map((s) => s.state), moneyAllocCard(changed).closed, moneyAllocCard(changed).actions.map((a) => a.label)],
    [['draft', 'draft'], {no: 1, state: 'changed'}, ['条件で直す']]);
  assert.equal(closingDetails(changed).rows[0].current, false);
  // 締めの前は白い枠で、締めの節の記録は無い
  const open = {...view, canClose: true, terms: {versionNo: 1}};
  assert.deepEqual([moneyBand(open).segments.map((s) => s.state), moneyAllocCard(open).closed, closingDetails(open)], [['draft', 'draft'], null, null]);
});

test('FR-EXP-REMAIN-041 カードで直した版の額にも受け取り手の名前を添え（額は変えない）、帯に「ラインP」だけが出ないようにする', () => {
  const {form} = closeFormFrom(termsData);
  const raw = amountsOf(form);
  assert.equal(raw.destinations[1].partnerName, null);
  const named = amountsWithNames(raw, partners);
  assert.deepEqual([named.destinations.map((d) => d.partnerName), named.destinations.map((d) => d.yen)], [[null, '架空の個人L'], raw.destinations.map((d) => d.yen)]);
  assert.match(moneyBand({...view, amounts: named}).ariaLabel, /個人 架空の個人L・ラインP 48万円/);
});

test('FR-EXP-REMAIN-033 内訳の「締め」の日時は日本時間で出し、日本時間の 0〜9時に締めた記録は UTC の前の日ではなく日本の日付になる', () => {
  const at = (closedAt) => closingDetails({close: {latestNo: 1, state: 'closed', closings: [{closingNo: 1, closedAt, remainderYen: 0, companyKeepYen: 0}]}}).rows[0].at;
  // 日本時間 12/1 0:20（UTC 11/30 15:20）。UTC の先頭をそのまま出すと 11/30 になる
  assert.equal(at('2026-11-30 15:20:00'), '2026/12/01 00:20');
  // 境目の前後: 日本時間 11/30 23:59（UTC 14:59）と 12/1 0:00（UTC 15:00）、日本時間 8:59（UTC の前の日 23:59）と 9:00（UTC 0:00）
  assert.deepEqual(['2026-11-30 14:59:00', '2026-11-30 15:00:00', '2026-11-30 23:59:00', '2026-12-01 00:00:00'].map(at),
    ['2026/11/30 23:59', '2026/12/01 00:00', '2026/12/01 08:59', '2026/12/01 09:00']);
  // 月と年の変わり目（UTC 12/31 15:00 は 日本時間 1/1 0:00）
  assert.equal(at('2026-12-31 15:00:00'), '2027/01/01 00:00');
});
