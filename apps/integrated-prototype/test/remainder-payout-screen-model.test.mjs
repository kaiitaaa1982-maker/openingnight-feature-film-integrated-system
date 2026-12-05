// お金の1枚の「渡す」のカードの純関数（src/expenses/remainder-payout/remainder-payout-screen-model.mjs）と、帯・いちばん上の札への渡したの出し方
// （src/expenses/project-money/project-money-screen-model.mjs）を、受け口の hand の形の架空の値で確かめる。期待値は要件 FR-EXP-REMAIN-036・037・040・042・049〜051 と
// 承認されたモック 10 の「渡す」（見出しに 渡した行の数 / 全体、行ごとに受け取り手・額・押す所）から持ってくる。数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixLabel, handCard, handProblemItems} from '../src/expenses/remainder-payout/remainder-payout-screen-model.mjs';
import {moneyBand, moneyCards, moneyHeadline} from '../src/expenses/project-money/project-money-screen-model.mjs';

const line = (over) => ({closingNo: 1, lineSeq: 2, destinationSeq: 2, partnerId: 11, partnerName: '架空の個人L', role: 'line_producer', legalForm: 'individual', yen: 480000,
  nextPayoutNo: 1, withholding: 'pending', state: 'todo', payoutNo: null, expenseId: null, handedYen: 0, pendingYen: 0, dueOn: null, cancellable: false, ...over});
const hand = (over = {}) => ({state: 'open', closingNo: 1, closeState: 'closed', incomplete: [], lines: [line()], pool: [], earlier: [], progress: {done: 0, total: 1},
  complete: false, step: 'todo', bs: null, ...over});
const rowOf = (card, key = 'h2') => card.rows.find((r) => r.key === key);
const texts = (tags) => tags.map((t) => t.text);

test('FR-EXP-REMAIN-036 FR-EXP-REMAIN-037 渡す前の個人の行: 受け取り手・額・札「源泉 確定前」と「渡す」。見出しは 渡した行の数 / 全体。読むだけの人には押す所を出さない', () => {
  const card = handCard({hand: hand(), canHand: true});
  assert.deepEqual([card.kind, card.step, card.title, card.value, card.valueStop, card.tags], ['hand', 'hand', '渡す', '0 / 1', false, []]);
  const row = rowOf(card);
  assert.deepEqual([row.kindLabel, row.who, row.valueText, texts(row.tags)], ['個人', '架空の個人L・ラインP', '48万円', ['源泉 確定前']]);
  assert.deepEqual(row.actions, [{kind: 'hand', label: '渡す', body: {closingNo: 1, lineSeq: 2}, primary: true}]);
  assert.deepEqual(rowOf(handCard({hand: hand(), canHand: false})).actions, []);
  // 締めの記録が無い・受託制作でない案件はカードを出さない
  assert.equal(handCard({hand: {...hand(), state: 'none'}, canHand: true}), null);
  assert.equal(handCard({hand: null, canHand: true}), null);
});

test('FR-EXP-REMAIN-049 FR-EXP-REMAIN-051 渡したあとの状態の札と押す所: 経費で整える（経費へ・取り消す）→ 源泉 確定前 → 出金予定 12/25 → 一部 20万円 → 渡した', () => {
  const at = (over) => rowOf(handCard({hand: hand({lines: [line(over)]}), canHand: true}));
  const unready = at({state: 'unready', payoutNo: 1, expenseId: 101, cancellable: true, pendingYen: 480000});
  assert.deepEqual([texts(unready.tags), unready.actions.map((a) => [a.kind, a.label])], [['源泉 確定前', '経費で整える'], [['expense', '経費へ'], ['cancel', '取り消す']]]);
  assert.deepEqual(unready.actions[1].body, {closingNo: 1, lineSeq: 2, payoutNo: 1});
  const withholding = at({state: 'withholding', payoutNo: 1, cancellable: true, dueOn: '2026-12-25'});
  assert.deepEqual([texts(withholding.tags), withholding.actions.map((a) => a.kind)], [['源泉 確定前'], ['expense', 'cancel']]);
  const scheduled = at({state: 'scheduled', payoutNo: 1, cancellable: true, dueOn: '2026-12-25'});
  assert.deepEqual([texts(scheduled.tags), scheduled.actions.map((a) => a.kind)], [['出金予定 12/25'], ['cancel']]);
  const partial = at({state: 'partial', payoutNo: 1, handedYen: 200000, cancellable: false});
  assert.deepEqual([texts(partial.tags), partial.actions], [['一部 20万円'], []]);
  const paid = at({state: 'paid', payoutNo: 1, handedYen: 480000});
  assert.deepEqual([paid.tags, paid.actions], [[{text: '渡した', fill: true}], []]);
  // 渡した経費の額か支払先が締めの行と違えば、出金によらず赤の札で止め、経費へ（直す先）を出す。出金が無ければ取り消せる
  const mismatch = at({state: 'mismatch', payoutNo: 1, handedYen: 470000, cancellable: false});
  assert.deepEqual([mismatch.tags, mismatch.actions.map((a) => a.kind)], [[{text: '額・支払先の不一致', stop: true}], ['expense']]);
  assert.deepEqual(at({state: 'mismatch', payoutNo: 1, cancellable: true}).actions.map((a) => a.kind), ['expense', 'cancel']);
});

test('FR-EXP-REMAIN-050 前の締めの差: いまの行は札「前の締めの差」（赤）でも「渡す」を残し（押すと理由）、受け取り手ごとに 渡した・予定・いま と 過払い／不足 を出し、出金前の渡すは取り消せる', () => {
  const card = handCard({canHand: true, hand: hand({step: 'stop', lines: [line({state: 'blocked', yen: 440000})],
    earlier: [{partnerId: 11, partnerName: '架空の個人L', closingNos: [1], handedYen: 480000, pendingYen: 0, decidedYen: 440000, diffYen: -40000, kind: 'over_paid',
      payouts: [{closingNo: 1, lineSeq: 2, payoutNo: 1, expenseId: 101, state: 'paid', handedYen: 480000, pendingYen: 0, dueOn: null, cancellable: false}]}]})});
  assert.equal(card.valueStop, true);
  const row = rowOf(card);
  assert.deepEqual([row.tags, row.actions.map((a) => a.kind)], [[{text: '源泉 確定前'}, {text: '前の締めの差', stop: true}], ['hand']]);
  assert.deepEqual(card.earlier.map((e) => [e.kindLabel, e.who, e.parts, e.tags, e.actions]),
    [['前の締め', '架空の個人L', ['締め1 渡した 48万円', 'いま 44万円'], [{text: '過払い 4万円', stop: true}], []]]);
  const short = handCard({canHand: true, hand: hand({step: 'stop', lines: [line({state: 'blocked', yen: 520000})],
    earlier: [{partnerId: 11, partnerName: '架空の個人L', closingNos: [1], handedYen: 0, pendingYen: 480000, decidedYen: 520000, diffYen: 40000, kind: 'short',
      payouts: [{closingNo: 1, lineSeq: 2, payoutNo: 1, expenseId: 101, state: 'scheduled', handedYen: 0, pendingYen: 480000, dueOn: '2026-12-25', cancellable: true}]}]})});
  assert.deepEqual(short.earlier.map((e) => [e.parts, texts(e.tags), e.actions]),
    [[['締め1 渡した 0円', '予定 48万円', 'いま 52万円'], ['不足 4万円'], [{kind: 'cancel', label: '締め1を取り消す', body: {closingNo: 1, lineSeq: 2, payoutNo: 1}}]]]);
  const even = handCard({canHand: true, hand: hand({earlier: [{partnerId: 11, partnerName: null, closingNos: [1], handedYen: 480000, pendingYen: 0, decidedYen: 480000, diffYen: 0,
    kind: 'even', payouts: []}]})});
  assert.deepEqual([even.earlier[0].who, even.earlier[0].tags], ['取引先', [{text: '差 0円', stop: false}]]);
});

test('FR-EXP-REMAIN-036 FR-EXP-REMAIN-040 プールの行は札「渡し方 未決」で押す所を持たず、渡し終わったら見出しの札・いちばん上の札・帯の渡したの枠を出す', () => {
  const pooled = handCard({canHand: true, poolWorks: [{id: 7, title: '架空の次回作'}], hand: hand({pool: [{seq: 3, yen: 240000, poolHolding: 'keep_in_company', poolTarget: 'work',
    poolWorkId: 7}]})});
  assert.deepEqual(['p3', 'プール', '架空の次回作', '24万円', ['渡し方 未決'], []], ((r) => [r.key, r.kindLabel, r.who, r.valueText, texts(r.tags), r.actions])(rowOf(pooled, 'p3')));
  const done = hand({lines: [line({state: 'paid', payoutNo: 1, handedYen: 480000})], progress: {done: 1, total: 1}, complete: true, step: 'done'});
  const card = handCard({canHand: true, hand: done});
  assert.deepEqual([card.value, card.tags], ['1 / 1', [{text: '渡し終わった', fill: true}]]);
  // いちばん上の札と、帯の個人の行き先の渡したの枠（決めた枠のあいだ）
  const view = {remainder: {kind: 'remainder', yen: 1200000, over: false, prospective: false, exTaxUnknownCount: 0, ownShare: {state: 'entered', unchecked: false, selfFeeYen: 300000}},
    actual: {all: {count: 2}}, close: {state: 'closed'}, hand: done, canHand: true, stops: [], poolWorks: [], terms: {versionNo: 1},
    amounts: {state: 'ready', baseYen: 1200000, leftYen: 0, prospective: false, unchecked: false, contractStale: false,
      commission: {state: 'entered', yen: 760000}, keep: {state: 'entered', yen: 1780000, companyYen: 720000},
      destinations: [{seq: 1, kind: 'company', yen: 720000, shareBps: 6000}, {seq: 2, kind: 'person', yen: 480000, shareBps: 4000, partnerName: '架空の個人L', role: 'line_producer',
        withholding: 'pending'}]}};
  assert.deepEqual(moneyHeadline(view).tags, [{text: '渡し終わった', fill: true}]);
  assert.deepEqual(moneyBand(view).segments.map((s) => [s.kind, s.state]), [['company', 'decided'], ['person', 'done']]);
  // 材料が変わった（決めた枠でない）あいだは、渡した行でも白い枠
  assert.deepEqual(moneyBand({...view, close: {state: 'changed'}}).segments.map((s) => s.state), ['draft', 'draft']);
  // カードは行き先のあとに渡す（鎖の順）
  assert.deepEqual(moneyCards(view).map((c) => c.kind), ['alloc', 'hand']);
});

test('FR-EXP-REMAIN-042 渡す・取消の断るわけは、その場の語と直し方の一手にする（材料が変わった → 決め直す、出金がある → 経費へ、古い画面 → 読み直す）', () => {
  assert.deepEqual(handProblemItems([{kind: 'reclose'}, {kind: 'handed'}]), [{kind: 'reclose', text: '締めたあとに材料が変わった', fix: 'reopen'},
    {kind: 'handed', text: '画面が古い', fix: 'reload'}]);
  assert.deepEqual(handProblemItems([{kind: 'earlier_payout', closingNos: [1], handedYen: 480000, pendingYen: 0, decidedYen: 440000}]),
    [{kind: 'earlier_payout', text: '締め1で渡した 48万円。いま 44万円', fix: null}]);
  assert.deepEqual(handProblemItems([{kind: 'earlier_payout', closingNos: [1], handedYen: 0, pendingYen: 480000, decidedYen: 520000}])[0].text, '締め1で渡した 0円・予定 48万円。いま 52万円');
  assert.deepEqual(handProblemItems([{kind: 'paid', handedYen: 100000}]), [{kind: 'paid', text: '出金がある', fix: 'expense'}]);
  assert.deepEqual([fixLabel('reopen'), fixLabel('expense'), fixLabel('reload'), fixLabel(null)], ['決め直す', '経費へ', '読み直す', null]);
});
