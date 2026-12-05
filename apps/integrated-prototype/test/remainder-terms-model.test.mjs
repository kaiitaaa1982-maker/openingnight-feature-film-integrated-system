// 取り分の条件の版の純関数（src/expenses/remainder-terms/remainder-terms-model.mjs）と、条件を入れる画面の純関数（remainder-terms-screen-model.mjs）。
// 期待値は要件 docs/requirements/expenses/remainder-share.md の機能要件と受け入れシナリオ（数字は架空）から持ってくる。DB を使わない
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESTINATION_FIELDS, FEE_FIELDS, PARTY_FIELDS, TERMS_FIELDS, destinationIncreases, normalizeTermsInput, overageJudgement, overageProblems, ownShareOf, termsAccess,
  termsFillState, termsVersionsFromRows,
} from '../src/expenses/remainder-terms/remainder-terms-model.mjs';
import {
  emptyDestination, emptyFee, emptyParty, fixShareTotal, formFromTerms, formOwnShare, goalBoxes, overageNotice, rateVersionBody, termsBody, termsProblems,
} from '../src/expenses/remainder-terms/remainder-terms-screen-model.mjs';

const base = (overrides = {}) => ({
  previousVersionNo: 0, feePlacement: 'outside',
  parties: [{side: 'self', role: 'production_company'}, {side: 'external', partnerId: 7, role: 'line_producer'}],
  fees: [{partySeq: 1, feeYen: 300000}],
  destinations: [{kind: 'company', shareBps: 6000}, {kind: 'person', partySeq: 2, shareBps: 4000}],
  ...overrides,
});
// contractVersionNo は版を足した時点の契約の最新の版の番号（移行 20261130T2211。版の行と同じ形。試験の契約の版はどれも 3 以下なので 3 を既定にする）
const terms = (value, {versionNo = 1, checked = false, complete = true, contractVersionNo = 3} = {}) => ({...value, versionNo, contractChecked: checked, complete, contractVersionNo,
  parties: value.parties.map((p, i) => ({seq: i + 1, ...p, partnerId: p.partnerId ?? null, legalForm: p.side === 'external' ? p.legalForm ?? 'unverified' : null, deficitShareBps: p.deficitShareBps ?? null})),
  fees: value.fees.map((f, i) => ({seq: i + 1, ...f})),
  destinations: value.destinations.map((d, i) => ({seq: i + 1, partySeq: null, shareBps: null, amountYen: null, poolHolding: null, poolTarget: null, poolWorkId: null, ...d}))});

test('FR-EXP-REMAIN-004 FR-EXP-REMAIN-005 FR-EXP-REMAIN-008 どの欄も省けば未入力（null）のまま受け、「契約書で確かめた」を省けば未確認で、原本なしの確かめは外れとして返す', () => {
  const empty = normalizeTermsInput({previousVersionNo: 0});
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.value, {previousVersionNo: 0, sourceDocumentId: null, contractChecked: false, feePlacement: null, receivingAccount: null, deficitBearing: null,
    parties: [], fees: [], destinations: []});
  const noDoc = normalizeTermsInput(base({contractChecked: true}));
  assert.deepEqual([noDoc.ok, noDoc.problems], [false, [{kind: 'check_without_document'}]]);
  assert.equal(normalizeTermsInput(base({contractChecked: true, sourceDocumentId: 3})).value.contractChecked, true);
  assert.equal(normalizeTermsInput(base({contractChecked: 'yes'})).errors[0].field, 'contractChecked');
  // フィーの額は未入力（null）を残せる。0円は受けない（1円以上）
  assert.equal(normalizeTermsInput(base({fees: [{partySeq: 1, feeYen: null}]})).ok, true);
  assert.deepEqual(normalizeTermsInput(base({fees: [{partySeq: 1, feeYen: 0}]})).errors.map((e) => e.field), ['fees.0.feeYen']);
});

test('FR-EXP-REMAIN-018 知らない欄は本文の上でも行の中でも誤りにし、受け付ける欄を返す', () => {
  const result = normalizeTermsInput({...base(), markup: 1, parties: [{side: 'self', name: '自社'}], fees: [{partySeq: 1, feeYen: 1, taxYen: 0}],
    destinations: [{kind: 'company', shareBps: 10000, note: 'x'}]});
  assert.deepEqual(result.errors.map((e) => e.field), ['markup', 'parties.0.name', 'fees.0.taxYen', 'destinations.0.note']);
  assert.deepEqual(result.errors.map((e) => e.allowed), [TERMS_FIELDS, PARTY_FIELDS, FEE_FIELDS, DESTINATION_FIELDS].map((list) => [...list]));
});

test('FR-EXP-REMAIN-010 FR-EXP-REMAIN-011 行き先は割合か額のどちらか一方で、すべて割合の版は和がちょうど 10000、額の行を含む版は割合の和が 10000 を超えないこと（シナリオ6）', () => {
  // シナリオ6: 会社 50%・個人 L 30%（和 80%）は外れ（行き先なし 20%）
  const short = normalizeTermsInput(base({destinations: [{kind: 'company', shareBps: 5000}, {kind: 'person', partySeq: 2, shareBps: 3000}]}));
  assert.deepEqual([short.ok, short.problems], [false, [{kind: 'destination_share_total', totalBps: 8000}]]);
  assert.equal(normalizeTermsInput(base({destinations: [{kind: 'company', shareBps: 6000}, {kind: 'person', partySeq: 2, shareBps: 4001}]})).problems[0].totalBps, 10001);
  assert.equal(normalizeTermsInput(base()).ok, true, '和 10000 ちょうどは通る');
  // 額の行を含む版は、割合の和が 10000 未満でも通る（額の和は決めるときに残金と照らす）
  assert.equal(normalizeTermsInput(base({destinations: [{kind: 'company', amountYen: 720000}, {kind: 'person', partySeq: 2, shareBps: 4000}]})).ok, true);
  assert.equal(normalizeTermsInput(base({destinations: [{kind: 'company', amountYen: 1}, {kind: 'pool', shareBps: 10001}]})).ok, false);
  // 割合と額の両方・どちらも無しは外れ。行き先0行は未入力で通る
  assert.deepEqual(normalizeTermsInput(base({destinations: [{kind: 'company', shareBps: 10000, amountYen: 1}]})).errors.map((e) => e.field), ['destinations.0.shareBps']);
  assert.deepEqual(normalizeTermsInput(base({destinations: [{kind: 'company'}]})).problems, [{kind: 'destination_value_missing', index: 0}]);
  assert.equal(normalizeTermsInput(base({destinations: []})).ok, true);
  // 個人の行は取引先の受け手を指す（自社の行・無い行は外れ）。会社・プールは受け手を持たない
  assert.deepEqual(normalizeTermsInput(base({destinations: [{kind: 'person', partySeq: 1, shareBps: 10000}]})).problems, [{kind: 'destination_party_missing', index: 0}]);
  assert.deepEqual(normalizeTermsInput(base({destinations: [{kind: 'person', partySeq: 9, shareBps: 10000}]})).problems, [{kind: 'destination_party_missing', index: 0}]);
  assert.equal(normalizeTermsInput(base({destinations: [{kind: 'company', partySeq: 2, shareBps: 10000}]})).errors[0].field, 'destinations.0.partySeq');
});

test('FR-EXP-REMAIN-012 FR-EXP-REMAIN-013 FR-EXP-REMAIN-015 プールの持ち方と送り先（未定は選んだ値）・受け取り手の役と法人か個人か・赤字の負担の形', () => {
  const pool = normalizeTermsInput(base({destinations: [{kind: 'company', shareBps: 8000}, {kind: 'pool', shareBps: 2000, poolHolding: 'carry_over', poolTarget: 'undecided'}]}));
  assert.deepEqual(pool.value.destinations[1], {seq: 2, kind: 'pool', partySeq: null, shareBps: 2000, amountYen: null, poolHolding: 'carry_over', poolTarget: 'undecided', poolWorkId: null});
  assert.deepEqual(normalizeTermsInput(base({destinations: [{kind: 'pool', shareBps: 10000}]})).value.destinations[0].poolTarget, null, '未入力は null（未定と別）');
  assert.equal(normalizeTermsInput(base({destinations: [{kind: 'pool', shareBps: 10000, poolTarget: 'work'}]})).errors[0].field, 'destinations.0.poolWorkId');
  assert.equal(normalizeTermsInput(base({destinations: [{kind: 'company', shareBps: 10000, poolHolding: 'carry_over'}]})).errors[0].field, 'destinations.0.poolHolding');
  // 役は4つ、法人か個人かは取引先の行だけ。同じ取引先と役の行は2つ持てず、同じ取引先に違う型は送れない
  assert.equal(normalizeTermsInput(base({parties: [{side: 'self', role: 'director'}]})).errors[0].field, 'parties.0.role');
  assert.equal(normalizeTermsInput(base({parties: [{side: 'self', legalForm: 'corporation'}]})).errors[0].field, 'parties.0.legalForm');
  assert.equal(normalizeTermsInput(base({parties: [{side: 'external', partnerId: 7, role: 'producer'}, {side: 'external', partnerId: 7, role: 'producer'}]})).errors[0].field, 'parties.1');
  assert.equal(normalizeTermsInput(base({parties: [{side: 'external', partnerId: 7, role: 'producer', legalForm: 'individual'},
    {side: 'external', partnerId: 7, role: 'line_producer', legalForm: 'corporation'}], destinations: []})).errors[0].field, 'parties.1.legalForm');
  assert.deepEqual(normalizeTermsInput(base({parties: [{side: 'external', role: 'producer'}], fees: [], destinations: []})).problems, [{kind: 'party_partner_missing', index: 0}]);
  assert.deepEqual(normalizeTermsInput(base({parties: [{role: 'producer'}], fees: [], destinations: []})).problems, [{kind: 'party_partner_missing', index: 0}], '受け手の種類を選んでいない行も同じ外れ');
  // 赤字の負担は4つから。負担の割合は「受け手ごとに割合を入れる」のときだけで、全部入れたら和 10000
  assert.equal(normalizeTermsInput(base({deficitBearing: 'company'})).errors[0].field, 'deficitBearing');
  assert.equal(normalizeTermsInput(base({deficitBearing: 'company_all', parties: [{side: 'self', deficitShareBps: 5000}], fees: [], destinations: []})).errors[0].field, 'parties.0.deficitShareBps');
  const each = (a, b) => normalizeTermsInput(base({deficitBearing: 'per_recipient', parties: [{side: 'self', deficitShareBps: a}, {side: 'external', partnerId: 7, deficitShareBps: b}]}));
  assert.equal(each(6000, 4000).ok, true);
  assert.equal(each(6000, null).ok, true, '途中まで入れた版は足せる');
  assert.deepEqual(each(6000, 3000).problems, [{kind: 'deficit_share_total', totalBps: 9000}]);
});

test('FR-EXP-REMAIN-028 個人・プールの行き先の増え方は、受け取り手ごとに新しい受け取り手・行の数・割合・額を前の版と比べ、減らす・同じは増えたと数えない', () => {
  const previous = terms(base({parties: [{side: 'self'}, {side: 'external', partnerId: 7}, {side: 'external', partnerId: 8}],
    destinations: [{kind: 'company', shareBps: 5000}, {kind: 'person', partySeq: 2, shareBps: 3000}, {kind: 'pool', shareBps: 2000, poolTarget: 'undecided'}]}));
  const next = (destinations, parties = previous.parties) => ({parties, destinations});
  // 同じ行き先・個人を減らす・会社だけを増やす版は増えていない
  assert.deepEqual(destinationIncreases({previous, next: next(previous.destinations)}), []);
  assert.deepEqual(destinationIncreases({previous, next: next([{kind: 'company', shareBps: 8000}, {kind: 'person', partySeq: 2, shareBps: 2000}])}), []);
  // 受け取り手の並びが変わっても、同じ取引先なら同じ受け取り手（連番でなく取引先で比べる）
  const swapped = [{seq: 1, side: 'external', partnerId: 7}, {seq: 2, side: 'self', partnerId: null}];
  assert.deepEqual(destinationIncreases({previous, next: next([{kind: 'company', shareBps: 7000}, {kind: 'person', partySeq: 1, shareBps: 3000}], swapped)}), []);
  // 新しい個人（前の版に無い取引先）・同じ個人の割合の増加・行の数の増加・額の増加・新しいプールの送り先
  assert.deepEqual(destinationIncreases({previous, next: next([{kind: 'company', shareBps: 7000}, {kind: 'person', partySeq: 3, shareBps: 3000}])}),
    [{destinationKind: 'person', change: 'recipient'}]);
  assert.deepEqual(destinationIncreases({previous, next: next([{kind: 'company', shareBps: 4000}, {kind: 'person', partySeq: 2, shareBps: 4000}, {kind: 'pool', shareBps: 2000, poolTarget: 'undecided'}])}),
    [{destinationKind: 'person', change: 'share'}]);
  assert.deepEqual(destinationIncreases({previous, next: next([{kind: 'company', shareBps: 5000}, {kind: 'person', partySeq: 2, shareBps: 1500}, {kind: 'person', partySeq: 2, shareBps: 1500},
    {kind: 'pool', shareBps: 2000, poolTarget: 'undecided'}])}), [{destinationKind: 'person', change: 'count'}]);
  assert.deepEqual(destinationIncreases({previous, next: next([{kind: 'company', shareBps: 7000}, {kind: 'person', partySeq: 2, shareBps: 3000, amountYen: null},
    {kind: 'pool', amountYen: 1, poolTarget: 'undecided'}])}), [{destinationKind: 'pool', change: 'amount'}]);
  assert.deepEqual(destinationIncreases({previous, next: next([{kind: 'company', shareBps: 5000}, {kind: 'person', partySeq: 2, shareBps: 3000}, {kind: 'pool', shareBps: 2000, poolTarget: 'work', poolWorkId: 4}])}),
    [{destinationKind: 'pool', change: 'recipient'}]);
  // 前の版が無ければ、個人・プールの行はどれも新しい受け取り手
  assert.deepEqual(destinationIncreases({previous: null, next: next(previous.destinations)}), [{destinationKind: 'person', change: 'recipient'}, {destinationKind: 'pool', change: 'recipient'}]);
});

test('FR-EXP-REMAIN-028 超過かは足そうとする版の自社の取り分で残金を出して決め、予算書が無い・税抜が不明の実費がある・自社の取り分が未入力・読み直しが要るあいだは判定できない（超過でないと決めつけない）', () => {
  const remainder = {kind: 'remainder', budgetExTaxYen: 9500000, actualExTaxYen: 9300000, exTaxUnknownCount: 0};
  const entered = (yen) => ({state: 'entered', yen});
  assert.deepEqual(overageJudgement({remainder, ownShare: entered(200000)}), {state: 'ok', reason: null, yen: 0});
  assert.deepEqual(overageJudgement({remainder, ownShare: entered(300000)}), {state: 'over', reason: null, yen: -100000});
  assert.deepEqual(overageJudgement({remainder: null, ownShare: entered(0)}), {state: 'unknown', reason: 'reading', yen: null});
  assert.equal(overageJudgement({remainder: {...remainder, kind: 'none', budgetExTaxYen: null}, ownShare: entered(0)}).reason, 'no_budget');
  assert.equal(overageJudgement({remainder: {...remainder, exTaxUnknownCount: 1}, ownShare: entered(0)}).reason, 'tax_unknown');
  assert.equal(overageJudgement({remainder, ownShare: {state: 'unentered', yen: null}}).reason, 'own_share');
  // 超過のあいだと判定できないあいだは、増やす版だけを外れにする（増やさない版・超過でない版は外れにしない）
  const increases = [{destinationKind: 'person', change: 'share'}];
  assert.deepEqual(overageProblems({judgement: {state: 'over', reason: null}, increases}), [{kind: 'overage_destination', destinationKind: 'person', change: 'share', state: 'over'}]);
  assert.deepEqual(overageProblems({judgement: {state: 'unknown', reason: 'own_share'}, increases}),
    [{kind: 'overage_destination', destinationKind: 'person', change: 'share', state: 'unknown', reason: 'own_share'}]);
  assert.deepEqual(overageProblems({judgement: {state: 'over', reason: null}, increases: []}), []);
  assert.deepEqual(overageProblems({judgement: {state: 'ok', reason: null}, increases}), []);
  // 画面の知らせ: 判定できないときは札「判定できない」と理由、直し方の一手（自社のフィーへ・内外と率へ・お金へ）
  assert.deepEqual(overageNotice({state: 'unknown', reason: 'own_share'}, 'person', {ownShare: {missing: ['self_fee']}}),
    {kind: 'overage', tag: '判定できない', text: '自社の取り分 未入力。個人は足せません', fix: 'go_fees', at: []});
  assert.equal(overageNotice({state: 'unknown', reason: 'own_share'}, 'pool', {ownShare: {missing: ['fee_placement']}}).fix, 'go_rate');
  assert.deepEqual([overageNotice({state: 'unknown', reason: 'tax_unknown'}, 'pool').text, overageNotice({state: 'unknown', reason: 'tax_unknown'}, 'pool').fix],
    ['税抜が不明の実費。プールは足せません', 'open_money']);
  assert.deepEqual(overageNotice({state: 'over', reason: null, yen: -600000}, 'person'), {kind: 'overage', tag: null, text: '超過 60万円。個人は足せません', fix: null, at: []});
  assert.equal(overageNotice({state: 'ok', reason: null, yen: 0}, 'person'), null);
  // 欄のままの版の自社の取り分（受け口と同じ ownShareOf）
  const self = {...emptyParty(), choice: 'self', role: 'production_company'};
  const form = {sourceDocumentId: '', contractChecked: false, feePlacement: 'outside', receivingAccount: '', deficitBearing: '', parties: [self],
    fees: [{...emptyFee(), party: self.key, yen: '300,000'}], destinations: []};
  assert.deepEqual([formOwnShare(form).state, formOwnShare(form).yen], ['entered', 300000]);
  assert.deepEqual(formOwnShare({...form, fees: []}).missing, ['self_fee']);
});

test('FR-EXP-REMAIN-017 FR-EXP-REMAIN-038 読めるのは管理者と財務の権限のある編集担当、書けるのは管理者の人のログインだけ', () => {
  assert.deepEqual(termsAccess({role: 'admin', authKind: 'person'}), {read: true, write: true});
  assert.deepEqual(termsAccess({role: 'admin', authKind: 'service_token', via: 'service_token'}), {read: true, write: false});
  assert.deepEqual(termsAccess({role: 'admin', authKind: null}), {read: true, write: false}, '人の印が無ければ書けない');
  assert.deepEqual(termsAccess({role: 'editor', financeProject: true, authKind: 'person'}), {read: true, write: false});
  assert.deepEqual(termsAccess({role: 'editor', financeProject: false, authKind: 'person'}), {read: false, write: false});
  assert.deepEqual(termsAccess({role: 'production', financeProject: true, authKind: 'person'}), {read: false, write: false});
});

test('FR-EXP-REMAIN-019 FR-EXP-REMAIN-020 FR-EXP-REMAIN-009 FR-EXP-REMAIN-006 FR-EXP-REMAIN-022 予算の内にある自社の取り分は、自社のフィーの計と内のときの制作委託費の和で、決まらないあいだは未入力（0円で埋めない）', () => {
  const contract = {versionNo: 3, markupBps: 800, feeYen: 760000};
  // シナリオ1: 外・自社のフィー 30万円（外へ払うフィー 20万円は実費の行に入った額として数え、ここでは引かない）
  const outside = base({fees: [{partySeq: 1, feeYen: 300000}, {partySeq: 2, feeYen: 200000}]});
  assert.deepEqual(ownShareOf({terms: terms(outside), contract}), {termsVersionNo: 1, unchecked: true, feePlacement: 'outside', state: 'entered', yen: 300000, missing: [],
    selfFeeYen: 300000, contractFeeYen: null});
  // シナリオ4: 内・制作委託費 76万円 → 106万円。確かめた版は未確認の印が無い
  const inside = ownShareOf({terms: terms({...outside, feePlacement: 'inside'}, {checked: true}), contract});
  assert.deepEqual([inside.state, inside.yen, inside.contractFeeYen, inside.unchecked], ['entered', 1060000, 760000, false]);
  // シナリオ2: 条件の版が無い。揃わない版・内か外かの未入力・自社のフィーの額の未入力・内で契約の版が無い／率が未入力
  assert.deepEqual([ownShareOf({}).state, ownShareOf({}).yen, ownShareOf({}).missing], ['unentered', null, ['terms']]);
  assert.deepEqual(ownShareOf({terms: terms(outside, {complete: false}), contract}).missing, ['terms_incomplete']);
  assert.deepEqual(ownShareOf({terms: terms({...outside, feePlacement: null}), contract}).missing, ['fee_placement']);
  assert.deepEqual(ownShareOf({terms: terms({...outside, fees: [{partySeq: 1, feeYen: null}]}), contract}).missing, ['self_fee']);
  assert.deepEqual(ownShareOf({terms: terms({...outside, feePlacement: 'inside'}), contract: null}).missing, ['contract_version']);
  assert.deepEqual(ownShareOf({terms: terms({...outside, feePlacement: 'inside'}), contract: {versionNo: 1, markupBps: null, feeYen: null}}).missing, ['contract_rate']);
  // 内で、契約の版が揃わない（節目の欠け・同じ番号が2つの表に並んだ）ときは、その版の率と受託費を使わない
  assert.deepEqual(ownShareOf({terms: terms({...outside, feePlacement: 'inside'}), contract: {...contract, complete: false}}).missing, ['contract_version_incomplete']);
  // 外のときは、契約の版の率が未入力でも決まる（シナリオ3）。率 0% は 0円（なし）で、未入力と混ぜない
  assert.equal(ownShareOf({terms: terms(outside), contract: {versionNo: 1, markupBps: null, feeYen: null}}).yen, 300000);
  const zero = ownShareOf({terms: terms({...outside, feePlacement: 'inside'}), contract: {versionNo: 2, markupBps: 0, feeYen: 0}});
  assert.deepEqual([zero.state, zero.yen, zero.contractFeeYen], ['entered', 300000, 0]);
  // 自社の受け手にフィーの行が無いのは未入力（0円で埋めない）。2人の自社の受け手の片方だけに行がある版も未入力
  const noFee = ownShareOf({terms: terms({...outside, fees: []}), contract});
  assert.deepEqual([noFee.state, noFee.yen, noFee.missing], ['unentered', null, ['self_fee']]);
  const twoSelf = base({parties: [{side: 'self', role: 'production_company'}, {side: 'self', role: 'producer'}, {side: 'external', partnerId: 7, role: 'line_producer'}],
    fees: [{partySeq: 1, feeYen: 300000}], destinations: [{kind: 'company', shareBps: 10000}]});
  assert.deepEqual(ownShareOf({terms: terms(twoSelf), contract}).missing, ['self_fee']);
  // 自社の受け手が無く、フィーの行も無い版は、自社のフィーは 0円（外なら自社の取り分は 0円で決まる）
  const noSelf = base({parties: [{side: 'external', partnerId: 7, role: 'line_producer'}], fees: [], destinations: [{kind: 'company', shareBps: 10000}]});
  assert.deepEqual([ownShareOf({terms: terms(noSelf), contract}).state, ownShareOf({terms: terms(noSelf), contract}).yen], ['entered', 0]);
});

test('FR-EXP-REMAIN-008 1つの受け取り手に付けるフィーの行は1つで、同じ受け手の2行は外れ（画面はその行に「同じ受け手が2行」）', () => {
  const twice = normalizeTermsInput(base({fees: [{partySeq: 1, feeYen: 300000}, {partySeq: 1, feeYen: 100000}]}));
  assert.deepEqual([twice.ok, twice.errors.map((e) => e.field), twice.problems], [false, ['fees.1.partySeq'], [{kind: 'fee_party_duplicate', index: 1}]]);
  assert.equal(normalizeTermsInput(base({fees: [{partySeq: 1, feeYen: 300000}, {partySeq: 2, feeYen: 100000}]})).ok, true);
  const self = {...emptyParty(), choice: 'self', role: 'production_company'};
  const form = {sourceDocumentId: '', contractChecked: false, feePlacement: 'outside', receivingAccount: '', deficitBearing: '', parties: [self],
    fees: [{...emptyFee(), party: self.key, yen: '300,000'}, {...emptyFee(), party: self.key, yen: '1'}], destinations: []};
  assert.deepEqual(termsProblems(form).cards.fees, [{kind: 'fee_party_duplicate', text: '同じ受け手が2行', fix: null, at: ['fees.1.party']}]);
});

test('FR-EXP-REMAIN-003 FR-EXP-REMAIN-014 store の行から版の並びを組み立て、子の行の数が版の数と合わない版を揃っていないと示し、法人か個人かはその版を足した時点の型（無ければ unverified）', () => {
  const versions = termsVersionsFromRows({
    versions: [{version_no: 1, fee_placement: 'inside', receiving_account: null, deficit_bearing: null, source_document_id: null, contract_check: 'checked', party_count: 2, fee_count: 0,
      destination_count: 1, created_by: 1, created_at: '2026-11-29 00:00:00'}],
    parties: [{version_no: 1, seq: 2, side: 'external', partner_id: 9, legal_form_seq: null, legal_form: null, role: null, deficit_share_bps: null},
      {version_no: 1, seq: 1, side: 'self', partner_id: null, legal_form_seq: null, legal_form: null, role: 'production_company', deficit_share_bps: null}],
    fees: [], destinations: [],
  }, {partnerNames: new Map([[9, '架空の取引先']])});
  assert.deepEqual(versions[0].parties.map((p) => [p.seq, p.side, p.legalForm, p.partnerName]), [[1, 'self', null, null], [2, 'external', 'unverified', '架空の取引先']]);
  assert.deepEqual([versions[0].complete, versions[0].contractChecked], [false, true]);
  // 行が持つ時点の型（store がつないだ legal_form）を読む
  const dated = termsVersionsFromRows({versions: [{version_no: 1, contract_check: 'unchecked', party_count: 1, fee_count: 0, destination_count: 0, created_by: 1}],
    parties: [{version_no: 1, seq: 1, side: 'external', partner_id: 9, legal_form_seq: 2, legal_form: 'corporation', role: null, deficit_share_bps: null}]});
  assert.deepEqual([dated[0].parties[0].legalForm, dated[0].complete], ['corporation', true]);
  // 版の値を欄に戻すとき、法人か個人かは空にする（いまの取引先の型を見せ、前の時点の型を送り直さない）
  assert.equal(formFromTerms(dated[0]).parties[0].legalForm, '');
});

test('FR-EXP-REMAIN-043 欄の埋まり具合は値の無い欄を数えるだけで、版は未入力の欄を残したまま足せる', () => {
  assert.equal(termsFillState(null).left, 9);
  const full = terms(base({sourceDocumentId: 2, receivingAccount: 'project_account', deficitBearing: 'company_all',
    parties: [{side: 'self', role: 'production_company'}, {side: 'external', partnerId: 7, role: 'line_producer', legalForm: 'individual'}]}), {checked: true});
  assert.equal(termsFillState(full, {contract: {versionNo: 1, markupBps: 800, feeYen: 760000}}).left, 0);
  assert.deepEqual(termsFillState(full, {contract: {versionNo: 1, markupBps: null, feeYen: null}}).boxes.filter((b) => !b.filled).map((b) => b.key), ['rate']);
});

test('FR-EXP-REMAIN-043 FR-EXP-REMAIN-042 画面の欄から作る本文は受け付ける欄だけで、受け口と同じ判定で外れの場所と直し方を返し、版の値を欄に戻せる', () => {
  const partners = [{id: 7, code: 'P7', name: '架空の個人', legalForm: 'unverified'}];
  const self = {...emptyParty(), choice: 'self', role: 'production_company'};
  const lp = {...emptyParty(), choice: 'p:7', role: 'line_producer', legalForm: 'individual'};
  const form = {sourceDocumentId: '', contractChecked: false, feePlacement: 'outside', receivingAccount: '', deficitBearing: '', parties: [self, lp],
    fees: [{...emptyFee(), party: self.key, yen: '300,000'}],
    destinations: [{...emptyDestination('company'), value: '50'}, {...emptyDestination('person'), party: lp.key, value: '30'}]};
  const {body, parseErrors} = termsBody(form, {previousVersionNo: 2, partners});
  assert.deepEqual(parseErrors, []);
  assert.deepEqual(Object.keys(body).filter((k) => !TERMS_FIELDS.includes(k)), []);
  for (const [rows, fields] of [[body.parties, PARTY_FIELDS], [body.fees, FEE_FIELDS], [body.destinations, DESTINATION_FIELDS]]) {
    for (const row of rows) assert.deepEqual(Object.keys(row).filter((k) => !fields.includes(k)), []);
  }
  assert.deepEqual(body.parties, [{side: 'self', role: 'production_company'}, {side: 'external', partnerId: 7, role: 'line_producer', legalForm: 'individual'}]);
  assert.deepEqual([body.previousVersionNo, body.fees, body.destinations], [2, [{partySeq: 1, feeYen: 300000}], [{kind: 'company', shareBps: 5000}, {kind: 'person', partySeq: 2, shareBps: 3000}]]);
  // シナリオ6: 和 80% は行き先の節に「20% が行き先なし」と「残りを会社へ」。押すと会社の行が 70% になり、通る
  const checked = termsProblems(form, {previousVersionNo: 2, partners});
  assert.deepEqual([checked.ok, checked.cards.destinations.map((c) => [c.text, c.fix])], [false, [['和 80%。20% が行き先なし', 'share_rest_to_company']]]);
  const fixed = fixShareTotal(form);
  assert.equal(fixed.destinations[0].value, '70');
  assert.equal(termsProblems(fixed, {previousVersionNo: 2, partners}).ok, true);
  // 読めない額は送らずにその欄に知らせる（値の未入力として重ねない）
  const bad = termsProblems({...fixed, fees: [{...fixed.fees[0], yen: '三十万'}]}, {partners});
  assert.deepEqual(Object.keys(bad.cards), ['fees']);
  // 法人か個人かは、いまの型と同じなら送らない
  assert.equal(termsBody(form, {partners: [{...partners[0], legalForm: 'individual'}]}).body.parties[1].legalForm, undefined);
  // 版の値を欄に戻す（確かめた印は引き継がない）
  const back = formFromTerms(terms(base({sourceDocumentId: 2, destinations: [{kind: 'company', amountYen: 720000}, {kind: 'pool', shareBps: 4000, poolTarget: 'undecided'}]}), {checked: true}));
  assert.deepEqual([back.contractChecked, back.sourceDocumentId, back.destinations.map((d) => [d.kind, d.mode, d.value, d.poolTarget])],
    [false, '2', [['company', 'yen', '720,000', ''], ['pool', 'pct', '40', 'undecided']]]);
  // いちばん上の枠: 版を足してあり直していないときだけ「版」が埋まる
  assert.equal(goalBoxes(fixed, {partners, saved: false}).boxes.at(-1).filled, false);
  assert.equal(goalBoxes(fixed, {partners, saved: true}).boxes.at(-1).filled, true);
});

test('FR-EXP-REMAIN-043 FR-REV-CWORK-035 制作委託費率を直す本文は最新の契約の版の総製作費と節目を写し、0〜100% の外は送らない', () => {
  const contract = {versionNo: 3, budgetYen: 9500000, markupBps: 800, milestones: [{seq: 1, dueOn: '2026-05-01', shareBps: 10000}], contractReference: '架空の契約書'};
  assert.deepEqual(rateVersionBody(contract, '12.5'), {ok: true, body: {previousVersionNo: 3, budgetYen: 9500000, markupBps: 1250, milestones: [{dueOn: '2026-05-01', shareBps: 10000}],
    contractReference: '架空の契約書'}});
  assert.equal(rateVersionBody(contract, '').body.markupBps, null, '空は未入力');
  assert.equal(rateVersionBody(contract, '0').body.markupBps, 0, '0% は制作委託費なし');
  assert.equal(rateVersionBody(contract, '100').body.markupBps, 10000);
  assert.deepEqual(rateVersionBody(contract, '120'), {ok: false, error: '120 は入りません。0〜100%'});
  assert.equal(rateVersionBody(contract, '-1').ok, false);
});
