// 取り分の額の純関数（src/expenses/project-money/remainder-amounts-model.mjs と、それを呼ぶ project-money-model.mjs の buildProjectMoney）を、
// src を読まずに作った正解表（test/fixtures/remainder-amounts/cases.json）と、どの入力でも成り立つべき性質で確かめる。
// 期待値は要件 docs/requirements/expenses/remainder-share.md の式と受け入れシナリオから手で出した額。数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProjectMoney} from '../src/expenses/project-money/project-money-model.mjs';
import {amountsIssueLine, commissionOf, remainderAmounts, withholdingOf} from '../src/expenses/project-money/remainder-amounts-model.mjs';
import {overageJudgement, ownShareOf} from '../src/expenses/remainder-terms/remainder-terms-model.mjs';
import {contractFeeYen} from '../src/planning/contract-production/contract-production-model.mjs';
import {AMOUNT_CASES, amountsInput, caseMaterial, comparableAmounts} from './remainder-amounts-fixture.mjs';
import {MONEY_CASES, modelInput} from './project-money-fixture.mjs';

const byName = (name) => AMOUNT_CASES.cases.find((entry) => entry.name.startsWith(name));
const viewOf = (name) => buildProjectMoney(amountsInput(byName(name)));

test('FR-EXP-REMAIN-023 FR-EXP-REMAIN-024 FR-EXP-REMAIN-025 FR-EXP-REMAIN-026 FR-EXP-REMAIN-027 正解表のどの案件でも、残金・行き先ごとの額・残り・会社に残る額（純額と総額）・超過の負担・段が正解表と差0円で一致する', () => {
  assert.equal(AMOUNT_CASES.cases.length, 33);
  for (const entry of AMOUNT_CASES.cases) {
    const {withholding, ...expected} = entry.expected;
    assert.deepEqual(comparableAmounts(buildProjectMoney(amountsInput(entry))), expected, entry.name);
  }
});

test('FR-EXP-REMAIN-026 会社に残る額は、出せるどの案件でも純額と総額が差0円で、プールの行は会社に残る額に入らない（シナリオ9）', () => {
  let entered = 0;
  for (const entry of AMOUNT_CASES.cases) {
    const keep = buildProjectMoney(amountsInput(entry)).amounts.keep;
    if (keep.state !== 'entered') continue;
    entered += 1;
    assert.equal(keep.yen, keep.grossYen, entry.name);
  }
  assert.equal(entered, AMOUNT_CASES.cases.filter((entry) => entry.expected.keep.state === 'entered').length);
  assert.equal(entered, 15);
  const pool = viewOf('シナリオ9').amounts;
  // 純額 ＝ 制作委託費 76万 ＋ 自社のフィー 30万 ＋ 会社の行 60万。プールの 24万円は入らず、外へ渡す額に数える
  assert.deepEqual([pool.keep.commissionYen, pool.keep.selfFeeYen, pool.keep.companyYen, pool.keep.paidOutYen], [760000, 300000, 600000, 600000]);
});

test('FR-EXP-REMAIN-022 制作委託費は契約の版の受託費をそのまま読み（率を掛け直さない）、正解表の額は総製作費×率の truncate と一致する', () => {
  for (const entry of AMOUNT_CASES.cases) {
    const {contract} = caseMaterial(entry);
    if (contract.markupBps === null) continue;
    assert.equal(contractFeeYen(contract.budgetYen, contract.markupBps), contract.feeYen, entry.name);
  }
  assert.equal(contractFeeYen(9999999, 833), 832999);
  // 契約の版が持つ額をそのまま読む（版の受託費が式と違っても、ここでは掛け直さない）
  assert.deepEqual(commissionOf({versionNo: 3, markupBps: 800, feeYen: 123, complete: true}), {state: 'entered', yen: 123, versionNo: 3, missing: []});
  assert.deepEqual(commissionOf({versionNo: 3, markupBps: 0, feeYen: 0, complete: true}).yen, 0);
  assert.deepEqual([commissionOf(null).missing, commissionOf({versionNo: 1, markupBps: 800, feeYen: 760000, complete: false}).missing,
    commissionOf({versionNo: 1, markupBps: null, feeYen: null, complete: true}).missing], [['contract_version'], ['contract_version_incomplete'], ['contract_rate']]);
});

test('FR-EXP-REMAIN-021 取り分の額は保存した値を持たず、同じ材料からは同じ額、実費の行を足すと読み直した額だけが変わる', () => {
  const input = amountsInput(byName('シナリオ1'));
  const first = buildProjectMoney(input).amounts;
  assert.deepEqual(buildProjectMoney(input).amounts, first);
  const more = {...input, lines: [...input.lines, {...input.lines[0], id: 9, entry_key: 'ra-9', ex_tax_yen: 100000, tax_yen: 10000, inc_tax_yen: 110000}],
    checks: [...input.checks, {line_id: 9, checked_by: 1, checked_at: '2026-10-12 00:00:00'}]};
  const after = buildProjectMoney(more).amounts;
  // 残金 110万円 → 66万円・44万円、会社に残る額 76 ＋ 30 ＋ 66 ＝ 172万円
  assert.deepEqual([after.baseYen, after.destinations.map((d) => d.yen), after.keep.yen], [1100000, [660000, 440000], 1720000]);
  assert.deepEqual([first.baseYen, first.destinations.map((d) => d.yen), first.keep.yen], [1200000, [720000, 480000], 1780000]);
});

test('FR-EXP-REMAIN-027 超過のときは行き先のどの行にも額を出さず、赤字の負担が未入力なら負担の行も会社に残る額も出さない（シナリオ10）', () => {
  const a = viewOf('シナリオ10').amounts;
  assert.deepEqual([a.state, a.baseYen, a.destinations.map((d) => [d.kind, d.yen]), a.allocatedYen, a.leftYen],
    ['over', -900000, [['company', null], ['person', null]], null, null]);
  assert.deepEqual([a.deficit.state, a.deficit.rows, a.keep.state, a.keep.yen], ['unentered', [], 'unentered', null]);
  // ちょうど0円は超過でない（境界の両側）
  const zero = viewOf('残金 0円').amounts;
  assert.deepEqual([zero.state, zero.baseYen, zero.deficit], ['ready', 0, null]);
  const input = amountsInput(byName('残金 0円'));
  input.lines[1] = {...input.lines[1], ex_tax_yen: 3700001, tax_yen: 370000, inc_tax_yen: 4070001};
  const one = buildProjectMoney(input).amounts;
  assert.deepEqual([one.state, one.baseYen, one.deficit.overYen], ['over', -1, 1]);
});

test('FR-EXP-REMAIN-027 赤字の負担が入っていれば、その形で負担の額を出し、負担の行の和は超過の額と一致する', () => {
  const rows = (name) => viewOf(name).amounts.deficit.rows;
  assert.deepEqual(rows('超過 90万円・制作会社が全部負う').map((r) => [r.bearer, r.yen]), [['company', 900000]]);
  const same = rows('超過 90万円・残金と同じ割合で分ける（');
  assert.deepEqual(same.map((r) => [r.bearer, r.destinationSeq, r.partnerName, r.yen]), [['company', 1, null, 540000], ['party', 2, '架空の個人L', 360000]]);
  const per = rows('超過 90万円・受け取り手ごとに割合（自社 70%');
  assert.deepEqual(per.map((r) => [r.bearer, r.partySeq, r.role, r.yen]), [['company', 1, 'production_company', 630000], ['party', 2, 'line_producer', 270000],
    ['party', 3, 'producer', 0]]);
  for (const name of ['超過 90万円・制作会社', '超過 90万円・残金と同じ割合で分ける（', '超過 90万円・受け取り手ごとに割合（自社 70%', '超過 90万円・受け取り手ごとに割合（自社 100%', '超過 90万円・発注元']) {
    assert.equal(rows(name).reduce((total, r) => total + r.yen, 0), 900000, name);
  }
});

test('FR-EXP-REMAIN-005 FR-EXP-REMAIN-025 未確認の実費の行があれば見込み、条件の版の印が未確認なら未確認の印を、行き先の額と会社に残る額に付ける', () => {
  const prospective = viewOf('シナリオ11').amounts;
  assert.deepEqual([prospective.prospective, prospective.unchecked, prospective.keep.yen], [true, false, 1780000]);
  const unchecked = viewOf('シナリオ12').amounts;
  assert.deepEqual([unchecked.prospective, unchecked.unchecked, unchecked.keep.yen], [false, true, 1780000]);
  assert.deepEqual([viewOf('シナリオ1').amounts.prospective, viewOf('シナリオ1').amounts.unchecked], [false, false]);
});

test('FR-EXP-REMAIN-007 制作委託費が内のときだけ、予算書の制作管理費と制作委託費の差を返し、差が0円なら返さない', () => {
  assert.deepEqual(viewOf('シナリオ5').amounts.commission, {state: 'entered', yen: 800000, versionNo: 1, missing: [], placement: 'inside', managementFeeYen: 760000,
    managementFeeDiffYen: -40000});
  assert.equal(viewOf('シナリオ4').amounts.commission.managementFeeDiffYen, null);
  // 外の案件は予算書の制作管理費と比べない
  assert.deepEqual([viewOf('シナリオ1').amounts.commission.placement, viewOf('シナリオ1').amounts.commission.managementFeeYen], ['outside', null]);
});

test('FR-EXP-REMAIN-037 個人へ払う行き先と外へ払うフィーにだけ源泉の「確定前」を付け、会社・プールの行と自社のフィーには付けない', () => {
  for (const name of ['シナリオ1', 'シナリオ9']) {
    const entry = byName(name);
    const a = buildProjectMoney(amountsInput(entry)).amounts;
    assert.deepEqual({destinations: a.destinations.map((d) => d.withholding), fees: a.fees.map((f) => f.withholding)}, entry.expected.withholding, name);
  }
  assert.deepEqual([withholdingOf({destinationKind: 'person'}), withholdingOf({destinationKind: 'company'}), withholdingOf({destinationKind: 'pool'}),
    withholdingOf({partySide: 'external'}), withholdingOf({partySide: 'self'})], ['pending', null, null, 'pending', null]);
});

test('FR-EXP-REMAIN-001 型「受託制作」でない案件は取り分の額を出さず、鎖の「行き先」は未着手のまま（いまのお金の1枚と同じ）', () => {
  for (const entry of MONEY_CASES.cases) {
    const view = buildProjectMoney(modelInput(entry));
    assert.equal(view.amounts, null, entry.name);
    assert.equal(view.chain.find((step) => step.key === 'alloc').state, 'not_built', entry.name);
  }
});

// ---------- 性質（種を固定した乱数。落ちたときに同じ反例を出し直せる） ----------

function rng(seed) {
  let s = seed | 0;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  return {next, int, pick: (list) => list[int(0, list.length - 1)]};
}

// 割合だけで和が 10000 の行き先（1〜5行）か、割合と額の混ざった行き先
function destinationsOf(r, base) {
  const n = r.int(1, 5);
  const kinds = Array.from({length: n}, (_, i) => (i === 0 ? 'company' : r.pick(['company', 'person', 'pool'])));
  if (r.next() < 0.6) {
    const raw = kinds.map(() => r.int(1, 100));
    const sum = raw.reduce((a, b) => a + b, 0);
    const bps = raw.map((x) => Math.max(1, Math.floor((x * 10000) / sum)));
    bps[0] += 10000 - bps.reduce((a, b) => a + b, 0);
    if (bps[0] < 1) return kinds.map((kind, i) => ({kind, shareBps: i === 0 ? 10000 : null, amountYen: i === 0 ? null : 1}));
    return kinds.map((kind, i) => ({kind, shareBps: bps[i], amountYen: null}));
  }
  return kinds.map((kind) => (r.next() < 0.5 ? {kind, shareBps: r.int(1, 5000), amountYen: null} : {kind, shareBps: null, amountYen: r.int(1, Math.max(1, base))}));
}

function randomCase(r) {
  const budgetExTaxYen = r.pick([r.int(0, 999), r.int(1e6, 1e9), r.int(1e10, 1e13)]);
  const selfFeeYen = r.pick([0, r.int(1, 1e6), r.int(1, 1e9)]);
  const inside = r.next() < 0.5;
  const commissionYen = r.pick([0, r.int(1, 1e7), r.int(1, 1e10)]);
  const actualExTaxYen = r.int(0, budgetExTaxYen + r.int(0, 1e6));
  const ownShareYen = selfFeeYen + (inside ? commissionYen : 0);
  const base = budgetExTaxYen - ownShareYen - actualExTaxYen;
  const destinations = destinationsOf(r, Math.abs(base)).map((d, i) => ({seq: i + 1, partySeq: d.kind === 'person' ? 2 : null, poolHolding: null, poolTarget: null,
    poolWorkId: null, ...d}));
  const terms = {versionNo: 1, feePlacement: inside ? 'inside' : 'outside', deficitBearing: r.pick([null, 'company_all', 'same_ratio', 'client_contract', 'per_recipient']),
    contractChecked: r.next() < 0.5, complete: true,
    parties: [{seq: 1, side: 'self', partnerId: null, role: 'production_company', legalForm: null, deficitShareBps: r.pick([10000, 6000, null])},
      {seq: 2, side: 'external', partnerId: 11, role: 'line_producer', legalForm: 'individual', deficitShareBps: r.pick([0, 4000, null])}],
    fees: [{seq: 1, partySeq: 1, feeYen: selfFeeYen || null}].filter((f) => f.feeYen !== null), destinations};
  const ownShare = {state: 'entered', yen: ownShareYen, selfFeeYen, contractFeeYen: inside ? commissionYen : null, unchecked: !terms.contractChecked, missing: []};
  const remainder = {kind: 'remainder', budgetExTaxYen, actualExTaxYen, exTaxUnknownCount: 0, prospective: r.next() < 0.3};
  const contract = {versionNo: 1, markupBps: 800, feeYen: commissionYen, complete: true};
  return {remainder, ownShare, terms, contract, base};
}

test('FR-EXP-REMAIN-026 FR-EXP-REMAIN-029 どの入力でも、会社に残る額を出すときは純額と総額が差0円で、行き先の額の和と残りの和が残金と一致する', () => {
  const r = rng(2611);
  let keeps = 0, overs = 0, mixed = 0;
  for (let i = 0; i < 3000; i++) {
    const c = randomCase(r);
    const a = remainderAmounts(c);
    assert.equal(a.baseYen, c.base, JSON.stringify(c));
    if (a.keep.state === 'entered') {
      keeps += 1;
      assert.equal(a.keep.yen, a.keep.grossYen, JSON.stringify(c));
    }
    if (a.state === 'ready') {
      const sum = a.destinations.reduce((total, d) => total + d.yen, 0);
      assert.equal(sum + a.leftYen, c.base, JSON.stringify(c));
      if (a.method === 'truncate') mixed += 1;
      assert.ok(a.destinations.every((d) => !Object.is(d.yen, -0)));
    } else {
      assert.equal(a.state, 'over');
      overs += 1;
      assert.ok(a.destinations.every((d) => d.yen === null));
      if (a.deficit.state === 'entered') assert.equal(a.deficit.rows.reduce((total, row) => total + row.yen, 0), -c.base, JSON.stringify(c));
    }
  }
  // 乱数がどの場合も通ったか（会社に残る額を出す・超過・割合と額の混ざり）
  assert.ok(keeps > 500 && overs > 100 && mixed > 300, JSON.stringify({keeps, overs, mixed}));
});

test('FR-EXP-REMAIN-023 FR-EXP-REMAIN-029 行き先の行を渡す並びを変えても、連番ごとの額と会社に残る額は変わらない', () => {
  const r = rng(2612);
  for (let i = 0; i < 1000; i++) {
    const c = randomCase(r);
    const shuffled = {...c, terms: {...c.terms, destinations: [...c.terms.destinations].sort(() => r.next() - 0.5)}};
    const a = remainderAmounts(c);
    const b = remainderAmounts(shuffled);
    const bySeq = (x) => Object.fromEntries(x.destinations.map((d) => [d.seq, d.yen]));
    assert.deepEqual(bySeq(b), bySeq(a), JSON.stringify(c));
    assert.deepEqual([b.keep.yen, b.leftYen], [a.keep.yen, a.leftYen], JSON.stringify(c));
  }
});

test('FR-EXP-REMAIN-029 会社に残る額が安全な整数を超える材料では、黙って丸めずにその額だけを「出せない」にし、行き先の額とほかの節は返す', () => {
  const c = randomCase(rng(7));
  const huge = {...c, remainder: {...c.remainder, budgetExTaxYen: Number.MAX_SAFE_INTEGER, actualExTaxYen: 0},
    ownShare: {...c.ownShare, yen: 0, selfFeeYen: 0}, terms: {...c.terms, feePlacement: 'outside'},
    contract: {...c.contract, feeYen: 10}};
  huge.terms.destinations = [{seq: 1, kind: 'company', partySeq: null, shareBps: 10000, amountYen: null, poolHolding: null, poolTarget: null, poolWorkId: null}];
  // 残金（安全な整数の最大）はすべて会社の行へ行き、会社に残る額＝制作委託費 10円＋会社の行で安全な整数を超える
  const over = remainderAmounts(huge);
  assert.deepEqual([over.state, over.destinations.map((d) => d.yen), over.keep.state, over.keep.yen, over.keep.missing, over.issues],
    ['ready', [Number.MAX_SAFE_INTEGER], 'unavailable', null, ['overflow'], ['keep_overflow']]);
  // 1円少なければ止まらず、純額と総額が一致する（境界の両側）
  const edge = remainderAmounts({...huge, contract: {...huge.contract, feeYen: 0}});
  assert.deepEqual([edge.keep.yen, edge.keep.grossYen, edge.issues], [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, []]);
});

// ---------- 材料の食い違い・読めない値（受け口ごと 500 にしない） ----------

const SCENARIO1 = () => {
  const input = amountsInput(byName('シナリオ1'));
  return {remainder: {kind: 'remainder', budgetExTaxYen: 9500000, actualExTaxYen: 8000000, exTaxUnknownCount: 0, prospective: false},
    ownShare: input.ownShare, terms: input.terms, contract: input.contract, managementFeeYen: 0};
};

test('FR-EXP-PCOST-057 FR-EXP-REMAIN-025 税抜が不明の行の数が確かに0と読めないとき（欠けた値・NaN・読めない文字・null）は、0行とみなさず額を出さない', () => {
  for (const count of [undefined, null, NaN, '', 'x', 1, '1', 0.5]) {
    const a = remainderAmounts({...SCENARIO1(), remainder: {...SCENARIO1().remainder, exTaxUnknownCount: count}});
    assert.deepEqual([a.state, a.missing, a.remainderView.yen, a.keep.yen], ['unavailable', ['tax_unknown'], null, null], String(count));
    // 超過か判定する側（FR-EXP-REMAIN-028）も、判定できないに倒す
    const judged = overageJudgement({remainder: {kind: 'remainder', budgetExTaxYen: 9500000, actualExTaxYen: 8000000, exTaxUnknownCount: count},
      ownShare: {state: 'entered', yen: 300000}});
    assert.deepEqual([judged.state, judged.reason], ['unknown', 'tax_unknown'], String(count));
  }
  for (const count of [0, '0', 0n]) {
    assert.equal(remainderAmounts({...SCENARIO1(), remainder: {...SCENARIO1().remainder, exTaxUnknownCount: count}}).remainderView.yen, 1200000, String(count));
  }
});

test('FR-EXP-REMAIN-026 自社の取り分と契約の版が食い違って純額と総額が合わないときは、会社に残る額だけを「出せない」（mismatch）にし、行き先の額は返して、ログには理由と ID だけを渡す', () => {
  // 内の版で、自社の取り分は制作委託費 76万円で引いたのに、契約の版の受託費が 80万円（ふつうは同じ版から読むので起きない材料の食い違い）
  const material = SCENARIO1();
  const inside = {...material, terms: {...material.terms, feePlacement: 'inside'},
    ownShare: {state: 'entered', yen: 1060000, selfFeeYen: 300000, contractFeeYen: 760000, unchecked: false, missing: []},
    contract: {versionNo: 2, markupBps: 800, feeYen: 800000, complete: true}};
  const a = remainderAmounts(inside);
  assert.deepEqual([a.state, a.destinations.map((d) => d.yen), a.keep.state, a.keep.yen, a.keep.grossYen, a.keep.missing, a.issues],
    ['ready', [264000, 176000], 'unavailable', null, null, ['mismatch'], ['keep_mismatch']]);
  const line = amountsIssueLine(a, {orgId: 1, projectId: 42});
  assert.deepEqual(JSON.parse(line), {event: 'remainder_amounts_unavailable', reasons: ['keep_mismatch'], org_id: 1, project_id: 42});
  assert.doesNotMatch(line, /264000|176000|800000|760000|300000/);
  assert.equal(amountsIssueLine(remainderAmounts(SCENARIO1()), {orgId: 1, projectId: 42}), null);
  // 選択肢に無い赤字の負担（アプリを通さない書き込み）も投げずに「判定できない」にする
  const over = {...material, remainder: {...material.remainder, actualExTaxYen: 10100000}, terms: {...material.terms, deficitBearing: 'everyone'}};
  const weird = remainderAmounts(over);
  assert.deepEqual([weird.state, weird.deficit.state, weird.deficit.missing, weird.keep.missing, weird.issues],
    ['over', 'unreadable', ['deficit_bearing'], ['deficit'], ['deficit_invalid']]);
});

test('FR-EXP-REMAIN-006 FR-EXP-REMAIN-020 契約の版に率があって受託費が無い材料は、自社の取り分も制作委託費も同じ「未入力」（contract_rate）で、どちらも投げない', () => {
  const contract = {versionNo: 1, markupBps: 800, feeYen: null, complete: true};
  const terms = SCENARIO1().terms;
  assert.deepEqual(commissionOf(contract), {state: 'unentered', yen: null, versionNo: 1, missing: ['contract_rate']});
  const insideShare = ownShareOf({terms: {...terms, feePlacement: 'inside'}, contract});
  assert.deepEqual([insideShare.state, insideShare.yen, insideShare.missing], ['unentered', null, ['contract_rate']]);
  const outside = remainderAmounts({...SCENARIO1(), contract});
  assert.deepEqual([outside.state, outside.keep.state, outside.keep.missing], ['ready', 'unentered', ['contract_rate']]);
});

test('FR-EXP-REMAIN-026 入れている途中の版で種類が未入力の行き先があれば、会社に残る額を出さず未入力にする', () => {
  const material = SCENARIO1();
  const terms = {...material.terms, destinations: [{...material.terms.destinations[0]}, {...material.terms.destinations[1], kind: null}]};
  const a = remainderAmounts({...material, terms});
  assert.deepEqual([a.state, a.destinations.map((d) => [d.kind, d.yen]), a.leftYen, a.keep.state, a.keep.missing],
    ['ready', [['company', 720000], [null, 480000]], 0, 'unentered', ['destinations']]);
});

test('FR-EXP-REMAIN-029 受け取る制作費（予算書の総合計＋外の制作委託費）の和だけが安全な整数を超える材料でも、受け口ごと止めずに会社に残る額だけを overflow で「出せない」にする', () => {
  // 総合計が安全な整数の最大で、外の制作委託費 10円・実費 20円。残金はすべて個人の行へ行き、純額＝総額＝10円は収まるが、受け取る制作費は超える
  const terms = {versionNo: 1, feePlacement: 'outside', deficitBearing: null, contractChecked: true, complete: true,
    parties: [{seq: 1, side: 'external', partnerId: 11, role: 'line_producer', legalForm: 'individual', deficitShareBps: null}], fees: [],
    destinations: [{seq: 1, kind: 'person', partySeq: 1, shareBps: 10000, amountYen: null, poolHolding: null, poolTarget: null, poolWorkId: null}]};
  const material = {remainder: {kind: 'remainder', budgetExTaxYen: Number.MAX_SAFE_INTEGER, actualExTaxYen: 20, exTaxUnknownCount: 0, prospective: false},
    ownShare: {state: 'entered', yen: 0, selfFeeYen: 0, contractFeeYen: null, unchecked: false, missing: []}, terms,
    contract: {versionNo: 1, markupBps: 800, feeYen: 10, complete: true}};
  const a = remainderAmounts(material);
  assert.deepEqual([a.state, a.destinations.map((d) => d.yen), a.keep.state, a.keep.yen, a.keep.missing, a.issues],
    ['ready', [Number.MAX_SAFE_INTEGER - 20], 'unavailable', null, ['overflow'], ['keep_overflow']]);
  // 制作委託費が 0円なら受け取る制作費は安全な整数に収まり、会社に残る額は 0円で出る（境界の両側）
  const fits = remainderAmounts({...material, contract: {...material.contract, markupBps: 0, feeYen: 0}});
  assert.deepEqual([fits.keep.state, fits.keep.yen, fits.keep.grossYen, fits.keep.receivedYen], ['entered', 0, 0, Number.MAX_SAFE_INTEGER]);
});

test('FR-EXP-REMAIN-006 FR-EXP-REMAIN-020 契約の版の受託費が NaN の材料でも、自社の取り分と制作委託費は同じ「未入力」（contract_rate）で投げない', () => {
  const contract = {versionNo: 1, markupBps: 800, feeYen: NaN, complete: true};
  const terms = SCENARIO1().terms;
  const insideShare = ownShareOf({terms: {...terms, feePlacement: 'inside'}, contract});
  assert.deepEqual([insideShare.state, insideShare.yen, insideShare.missing], ['unentered', null, ['contract_rate']]);
  assert.deepEqual(commissionOf(contract).missing, ['contract_rate']);
  const a = remainderAmounts({...SCENARIO1(), terms: {...terms, feePlacement: 'inside'}, ownShare: insideShare, contract});
  assert.deepEqual([a.state, a.missing, a.keep.missing], ['unavailable', ['own_share'], ['allocation']]);
});
