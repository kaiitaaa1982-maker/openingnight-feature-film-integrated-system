// 案件の「お金」の1枚の純関数（src/expenses/project-money/project-money-model.mjs）を、src を読まずに作った正解表
// （test/fixtures/project-money/cases.json）と照らす。期待値は会社ルートの plans/2026-11-28-production-money-line.md の式
// （残金 ＝ 予算書の確定版の総合計 − 予算の内にある自社の取り分 − 実費の合計。税抜）から手で足し引きした数。数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {budgetTarget, buildProjectMoney} from '../src/expenses/project-money/project-money-model.mjs';
import {differenceYen} from '../src/expenses/project-money/money-remainder.mjs';
import {MONEY_CASES, comparable, modelInput} from './project-money-fixture.mjs';

const workKey = (id) => id - 100;
const byName = (name) => MONEY_CASES.cases.find((entry) => entry.name === name);

test('FR-EXP-PCOST-054 正解表のどの案件でも、予算書の版・区分ごとの予算と実費と差・残金・段が正解表と差0円で一致する', () => {
  assert.equal(MONEY_CASES.cases.length, 9);
  for (const entry of MONEY_CASES.cases) {
    assert.deepEqual(comparable(buildProjectMoney(modelInput(entry)), workKey), entry.expected, entry.name);
  }
});

test('FR-EXP-PCOST-054 残金は保存した値を持たず、実費の行を足すと読み直した結果だけが変わる（同じ入力からは同じ結果）', () => {
  const input = modelInput(byName('確定版と確認済みの実費（作品2つ）'));
  const first = buildProjectMoney(input);
  assert.deepEqual(buildProjectMoney(input), first);
  const more = {...input, lines: [...input.lines, {...input.lines[0], id: 9, entry_key: 'pm-9', ex_tax_yen: 100000, tax_yen: 10000, inc_tax_yen: 110000}],
    checks: [...input.checks, {line_id: 9, checked_by: 1, checked_at: '2026-10-12 00:00:00'}]};
  assert.equal(buildProjectMoney(more).remainder.yen, 1400000);
  assert.equal(first.remainder.yen, 1500000);
});

test('FR-EXP-PCOST-055 FR-EXP-REMAIN-020 条件の版の無い案件の自社の取り分は未入力で、引かず 0円でも埋めない（残金＝総合計−実費のまま、項の額は null）', () => {
  const view = buildProjectMoney(modelInput(byName('確定版と確認済みの実費（作品2つ）')));
  assert.deepEqual([view.remainder.ownShare.state, view.remainder.ownShare.yen, view.remainder.ownShare.missing], ['unentered', null, ['terms']]);
  // 機械が読む印: yen は自社の取り分を引く前の額（determined は税抜がそろったことだけを示す）
  assert.deepEqual([view.remainder.determined, view.remainder.ownShareDeducted], [true, false]);
  for (const entry of MONEY_CASES.cases) assert.equal(buildProjectMoney(modelInput(entry)).remainder.ownShareDeducted, false, entry.name);
  assert.deepEqual([view.remainder.budgetExTaxYen, view.remainder.actualExTaxYen, view.remainder.yen], [9500000, 8000000, 1500000]);
});

test('FR-EXP-REMAIN-019 FR-EXP-REMAIN-005 条件の版から決まった自社の取り分は残金（見込み・確認済みとも）から引き、未確認の印をそのまま返す', () => {
  const ownShare = {state: 'entered', yen: 300000, unchecked: true, missing: [], termsVersionNo: 2, feePlacement: 'outside', selfFeeYen: 300000, contractFeeYen: null};
  const view = buildProjectMoney({...modelInput(byName('確定版と確認済みの実費（作品2つ）')), ownShare});
  // 950万円 − 30万円 − 800万円 ＝ 120万円（受け入れシナリオ1）
  assert.deepEqual([view.remainder.yen, view.remainder.confirmedYen, view.remainder.ownShareDeducted, view.remainder.ownShare.unchecked], [1200000, 1200000, true, true]);
  // 税抜が不明の行があれば、取り分が決まっていても残金は未確定（null）
  const unknown = buildProjectMoney({...modelInput(byName('税抜が不明の行がある（未確認）')), ownShare});
  assert.equal(unknown.remainder.yen, null);
});

test('FR-EXP-PCOST-056 確定版が無ければ最新の下書きとの差（参考）、版が無ければ差を出さず、確定版のあとの新しい下書きは使わない', () => {
  assert.deepEqual(budgetTarget({versions: [], fixes: []}), {state: 'none', versionNo: null, latestVersionNo: null, fixedVersionNo: null});
  assert.deepEqual(budgetTarget({versions: [{versionNo: 1}, {versionNo: 2}], fixes: [{seq: 1, action: 'fix', versionNo: 1}]}),
    {state: 'fixed', versionNo: 1, latestVersionNo: 2, fixedVersionNo: 1});
  assert.deepEqual(budgetTarget({versions: [{versionNo: 1}, {versionNo: 2}], fixes: [{seq: 1, action: 'fix', versionNo: 1}, {seq: 2, action: 'void', versionNo: 1}]}),
    {state: 'draft', versionNo: 2, latestVersionNo: 2, fixedVersionNo: null});
  const draft = buildProjectMoney(modelInput(byName('確定版なし（確定を取り消した版1と、下書きの版2）')));
  assert.deepEqual([draft.remainder.kind, draft.remainder.yen, draft.stops[0]], ['draft_diff', 1300000, {kind: 'draft_budget', versionNo: 2}]);
  const none = buildProjectMoney(modelInput(byName('予算書なし')));
  assert.deepEqual([none.remainder.kind, none.remainder.yen, none.remainder.confirmedYen, none.budget.totals], ['none', null, null, null]);
});

test('FR-EXP-PCOST-057 税抜が不明の行があれば残金は未確定（null。0円で埋めない）で、件数と税込の計・その区分の差も未確定にする', () => {
  const view = buildProjectMoney(modelInput(byName('税抜が不明の行がある（未確認）')));
  assert.deepEqual([view.remainder.yen, view.remainder.determined, view.remainder.exTaxUnknownCount, view.remainder.exTaxUnknownIncTaxYen], [null, false, 1, 33000]);
  const stop = view.stops.find((s) => s.kind === 'tax_unknown');
  assert.deepEqual([stop.count, stop.incTaxYen, stop.lines.map((l) => [l.payeeName, l.incTaxYen, l.exTaxYen, l.workId])], [1, 33000, [['架空弁当店', 33000, null, 102]]]);
  assert.equal(view.categories.find((c) => c.code === 'H').diffYen, null);
  assert.equal(view.categories.find((c) => c.code === 'G').diffYen, 200000);
});

test('FR-EXP-PCOST-058 実費が予算書の総合計を超えたら超過（負の残金）として示し、取り分の額をどこにも出さない', () => {
  const view = buildProjectMoney(modelInput(byName('超過（実費が予算書の総合計を超えた）')));
  assert.deepEqual([view.remainder.over, view.remainder.yen], [true, -600000]);
  assert.deepEqual(view.chain.filter((s) => ['alloc', 'hand'].includes(s.key)).map((s) => s.state), ['not_built', 'not_built']);
  // 取り分の額はどこにも無い: 自社の取り分は未入力の印だけで、取り分・受け取り手の額のキーを返さない
  assert.deepEqual([view.remainder.ownShare.state, view.remainder.ownShare.yen], ['unentered', null]);
  const keys = [];
  const walk = (value) => { if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { keys.push(k); walk(v); } };
  walk(view);
  assert.deepEqual(keys.filter((k) => /share|alloc|recipient|payout/i.test(k)), ['ownShareDeducted', 'ownShare']);
  // ちょうど同じ額なら超過でない（境界の両側）
  const exact = modelInput(byName('超過（実費が予算書の総合計を超えた）'));
  exact.lines[1] = {...exact.lines[1], ex_tax_yen: 8900000, tax_yen: 890000, inc_tax_yen: 9790000};
  const even = buildProjectMoney(exact).remainder;
  assert.deepEqual([even.yen, even.over], [0, false]);
  exact.lines[1] = {...exact.lines[1], ex_tax_yen: 8900001, tax_yen: 890000, inc_tax_yen: 9790001};
  const one = buildProjectMoney(exact).remainder;
  assert.deepEqual([one.yen, one.over], [-1, true]);
});

test('FR-EXP-PCOST-059 未確認の行を含めた額を残金にして見込みの印を付け、確認済みだけの額も返す。取消した行は数えず置き換えの行を数える', () => {
  const only = buildProjectMoney(modelInput(byName('未確認だけ')));
  assert.deepEqual([only.remainder.yen, only.remainder.prospective, only.remainder.confirmedYen], [1500000, true, 9500000]);
  const unconfirmed = only.stops.find((s) => s.kind === 'unconfirmed');
  assert.deepEqual([unconfirmed.count, unconfirmed.incTaxYen], [5, 8800000]);
  const replaced = buildProjectMoney(modelInput(byName('取消と置き換え（置き換えの行は未確認）')));
  assert.deepEqual(replaced.stops.find((s) => s.kind === 'unconfirmed').lines.map((l) => [l.id, l.incTaxYen]), [[7, 3960000]]);
  assert.equal(replaced.categories.some((c) => c.code === 'D'), false);
});

test('FR-EXP-PCOST-054 残金の引き算は整数の円だけを受け、安全な整数を超えたら止め、−0 を返さない', () => {
  assert.equal(differenceYen(9500000, 8000000), 1500000);
  assert.equal(Object.is(differenceYen(0, 0), 0), true);
  assert.throws(() => differenceYen(1.5, 1), /整数の円/);
  assert.throws(() => differenceYen(1, 0.5), /整数の円/);
  assert.throws(() => differenceYen(Number.MIN_SAFE_INTEGER, 1), /安全な整数/);
});

test('FR-EXP-PCOST-054 負の額の行（返金）は実費の合計から引かれ、残金が増える（DB は符号のそろった負の額を通す。受け口はいまは受けない）', () => {
  const input = modelInput(byName('確定版と確認済みの実費（作品2つ）'));
  input.lines.push({...input.lines[0], id: 9, entry_key: 'pm-9', inc_tax_yen: -55000, ex_tax_yen: -50000, tax_yen: -5000});
  input.checks.push({line_id: 9, checked_by: 1, checked_at: '2026-10-12 00:00:00'});
  const view = buildProjectMoney(input);
  assert.deepEqual([view.actual.all.exTaxYen, view.remainder.yen, view.categories.find((c) => c.code === 'A').diffYen], [7950000, 1550000, 100000]);
});

test('FR-EXP-PCOST-057 税抜が不明の行が確認済みなら、確認済みだけの額も未確定（null）にする', () => {
  const input = modelInput(byName('税抜が不明の行がある（未確認）'));
  input.checks.push({line_id: 6, checked_by: 1, checked_at: '2026-10-12 00:00:00'});
  const view = buildProjectMoney(input);
  assert.deepEqual([view.remainder.yen, view.remainder.confirmedYen, view.remainder.prospective], [null, null, false]);
  assert.deepEqual(view.stops.map((s) => s.kind), ['tax_unknown']);
});

test('FR-EXP-PCOST-054 残金が安全な整数を超える側では、黙って丸めずに止める', () => {
  const input = modelInput(byName('確定版と確認済みの実費（作品2つ）'));
  input.budgetLines = [{categoryCode: 'A', amountExTaxYen: Number.MAX_SAFE_INTEGER - 600000}];
  input.versions = input.versions.map((v) => ({...v, managementFeeYen: 0, contingencyYen: 0}));
  input.lines = [{...input.lines[0], inc_tax_yen: 1, ex_tax_yen: -1000000, tax_yen: 1000001}];
  assert.throws(() => buildProjectMoney(input), /安全な整数/);
});

test('FR-EXP-PCOST-054 作品の一覧に無い作品の行も、作品ごとの和に「一覧に無い作品」として入り、和は案件の計と一致する', () => {
  const input = modelInput(byName('確定版と確認済みの実費（作品2つ）'));
  input.works = input.works.slice(0, 1);
  const view = buildProjectMoney(input);
  assert.deepEqual(view.actual.byWork.map((w) => [w.workId, w.exTaxYen]), [[101, 5700000], [null, 2300000]]);
  assert.equal(view.actual.byWork.reduce((sum, w) => sum + w.exTaxYen, 0), view.actual.all.exTaxYen);
});
