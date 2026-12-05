// 作品ごとのシナリオの比較の読み取り（src/planning/trial-compare/trial-book-model.mjs）と計算（trial-compare-model.mjs）・表示（trial-compare-view-model.mjs）。
// 期待値は要件 docs/requirements/planning/trial-compare.md と、架空の試算（test/trial-compare-fixture.mjs）から手で計算した値
import test from 'node:test';
import assert from 'node:assert/strict';
import {readBudgetWorkbook} from '../src/planning/budget/budget-xlsx.mjs';
import {readTrialWorkbook, TrialBookError} from '../src/planning/trial-compare/trial-book-model.mjs';
import {compareTrial, newerTrialSource, paybackOf, requiredRevenueYen, scenariosFromScreenTrial, trialBookSummary} from '../src/planning/trial-compare/trial-compare-model.mjs';
import {compareRows, percentText, sourceChips, uploadMessage} from '../src/planning/trial-compare/trial-compare-view-model.mjs';
import {computeTrial, templateTrial} from '../src/planning/kikaku/kikaku-model.mjs';
import {bookBytes, fourSheetRows, threeStageRows, withUnsavedFormula} from './trial-compare-fixture.mjs';

const read = (sheets) => readTrialWorkbook(readBudgetWorkbook(bookBytes(sheets)));
const refuses = (fn, field, pattern) => assert.throws(fn, (error) => error instanceof TrialBookError && error.field === field && pattern.test(error.message));

test('FR-PLAN-TRIAL-001 4シートの型の試算から、シナリオの名前を書いてあるまま・額をセルごとに円へ丸めて読み、回収スケジュールの短い名前を当てる', () => {
  const book = read(fourSheetRows());
  assert.equal(book.form, 'four_sheet');
  assert.deepEqual(book.horizon, {from: '2027-04', to: '2028-03'});
  assert.deepEqual(book.scenarios.map((s) => [s.scenarioNo, s.label, s.scheduleLabel, s.revenueYen, s.totalCostYen]), [
    [1, '下限（架空の前作A）', '下限', 3500000, 10000000],
    [2, 'good', 'good', 13000000, 10000000],
    [3, '上限（架空の前作B）', '上限', 20000000, 10000000],
  ]);
  assert.deepEqual(book.scenarios[0].channels, [
    {lineNo: 1, label: '① 劇場配給（配収）', amountYen: 1000000}, {lineNo: 2, label: '② 国内配信', amountYen: 2000000}, {lineNo: 3, label: '③ 番販・放送権', amountYen: 500000}]);
  // 出資は負の額で書いてあっても正の額で持ち、0 の月は持たない
  assert.deepEqual(book.scenarios[1].months, [
    {month: '2027-04', paidInYen: 0, investmentYen: 5000000}, {month: '2027-07', paidInYen: 0, investmentYen: 5000000},
    {month: '2027-08', paidInYen: 2000000, investmentYen: 0}, {month: '2027-09', paidInYen: 4000000, investmentYen: 0}, {month: '2027-10', paidInYen: 6000000, investmentYen: 0}]);
});

test('FR-PLAN-TRIAL-002 3段の型の試算（表紙と、月の見出し・共通の出資・「入金 名前」の行）を読む', () => {
  const book = read(threeStageRows());
  assert.equal(book.form, 'three_stage');
  assert.deepEqual(book.scenarios.map((s) => [s.label, s.revenueYen, s.totalCostYen, s.channels.map((c) => c.amountYen)]), [
    ['even', 4000000, 4000000, [1500000, 2500000]], ['good', 5000000, 4000000, [2000000, 3000000]], ['MAX', 10000000, 4000000, [4000000, 6000000]]]);
  assert.deepEqual(book.scenarios[2].months, [{month: '2027-04', paidInYen: 0, investmentYen: 4000000}, {month: '2027-07', paidInYen: 10000000, investmentYen: 0}]);
});

test('FR-PLAN-TRIAL-003 数式の値が保存されていない試算は、0 と読まずに断り、Excel で保存してから入れるよう返す', () => {
  const bytes = withUnsavedFormula(fourSheetRows(), 'B6');
  refuses(() => readTrialWorkbook(readBudgetWorkbook(bytes)), '簡易試算3パターン.formula', /数式の値が保存されていません（簡易試算3パターン の B6 ほか 1セル）。Excel で開いて保存してから入れてください/);
});

test('FR-PLAN-TRIAL-004 流通の内訳の和と権利元収入がセルごとの丸めの差（内訳の数÷2円）を超えて違えば断る。ちょうどまでは通す', () => {
  // 3行の内訳の丸めの差は 1.5円まで。1円の差は通り、2円の差は断る
  assert.equal(read(fourSheetRows({revenue: [3500001, 13000000, 20000000]})).scenarios[0].revenueYen, 3500001);
  refuses(() => read(fourSheetRows({revenue: [3500002, 13000000, 20000000]})), '簡易試算3パターン.下限（架空の前作A）.revenue', /流通の内訳の和と総権利元収入が 2円 合いません/);
});

test('FR-PLAN-TRIAL-005 回収スケジュールの出資の和が総事業費と1円を超えて違えば断る', () => {
  refuses(() => read(fourSheetRows({investment: 4000000})), '回収スケジュール.下限.出資', /出資の和（8000000円）と総事業費（10000000円）が合いません/);
});

test('FR-PLAN-TRIAL-006 読める形でないブック（要約か回収スケジュールのシートが無い）は、要るシートの名前を添えて断る', () => {
  refuses(() => read([{name: '表紙', rows: [['x']]}]), 'sheets', /4シートの型は「簡易試算3パターン」と「回収スケジュール」、3段の型は「表紙」と「回収スケジュール」のシートが要ります/);
});

test('FR-PLAN-TRIAL-007 FR-PLAN-TRIAL-008 シナリオごとに損益・回収率（総事業費・制作費）・粗利率を出し、制作費は予算書の版から、宣伝・配給などは総事業費−制作費にする', () => {
  const book = read(fourSheetRows());
  const result = compareTrial({trial: {versionNo: 1, sourceFileName: '架空.xlsx', ...book}, budget: {versionNo: 2, productionCostYen: 7000000}});
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.columns.map((c) => [c.label, c.profitYen, c.recoveryTotalBps, c.recoveryProductionBps, c.marginBps, c.productionCostYen, c.otherCostYen]), [
    ['下限（架空の前作A）', -6500000, 3500, 5000, -18571, 7000000, 3000000],
    ['good', 3000000, 13000, 18571, 2307, 7000000, 3000000],
    ['上限（架空の前作B）', 10000000, 20000, 28571, 5000, 7000000, 3000000],
  ]);
  assert.deepEqual(result.checks.map((c) => [c.code, c.ok]), [['channels_sum', true], ['investment_sum', true], ['profit', true]]);
  // 予算書が無いときは、制作費に対する回収率と宣伝・配給などを 0 で埋めず null にして知らせる
  const noBudget = compareTrial({trial: {versionNo: 1, sourceFileName: '架空.xlsx', ...book}});
  assert.deepEqual(noBudget.columns.map((c) => [c.productionCostYen, c.otherCostYen, c.recoveryProductionBps]), [[null, null, null], [null, null, null], [null, null, null]]);
  assert.ok(noBudget.notes.some((n) => n.code === 'no_budget'));
  // 制作費が総事業費を超えるときも出さない
  const over = compareTrial({trial: {versionNo: 1, ...book}, budget: {versionNo: 1, productionCostYen: 10000001}});
  assert.equal(over.columns[1].otherCostYen, null);
  assert.ok(over.notes.some((n) => n.code === 'production_over_total'));
  assert.equal(compareTrial({trial: {versionNo: 1, ...book}, budget: {versionNo: 1, productionCostYen: 10000000}}).columns[1].otherCostYen, 0);
});

test('FR-PLAN-TRIAL-009 回収できる月は、最後の出資の月から後で累計が初めて0以上になった月。届かなければ null で、最後の月の累計を出す', () => {
  const result = compareTrial({trial: {versionNo: 1, ...read(fourSheetRows())}});
  assert.deepEqual(result.columns.map((c) => [c.paybackMonth, c.endCumulativeYen]), [[null, -7000000], ['2027-10', 2000000], ['2027-08', 10000000]]);
  assert.ok(result.notes.some((n) => n.code === 'no_payback'));
  // 最後の出資より前に累計が0以上になっても、回収できる月にしない（出資の月より前の月は数えない）
  assert.equal(paybackOf([{month: '2027-01', paidInYen: 100, investmentYen: 50}, {month: '2027-02', paidInYen: 0, investmentYen: 100},
    {month: '2027-03', paidInYen: 49, investmentYen: 0}, {month: '2027-04', paidInYen: 1, investmentYen: 0}]).paybackMonth, '2027-04');
  // 3段の型: 累計がちょうど0の月で回収できる
  assert.deepEqual(compareTrial({trial: {versionNo: 1, ...read(threeStageRows())}}).columns.map((c) => c.paybackMonth), ['2028-03', '2027-10', '2027-07']);
});

test('FR-PLAN-TRIAL-010 目標の粗利率に要る権利元収入は 総事業費÷(1−目標) の切り上げで、シナリオとの差を出す。目標が無ければ出さない', () => {
  assert.equal(requiredRevenueYen(10000000, 6700), 30303031);
  assert.equal(requiredRevenueYen(27000000, 6700), 81818182);
  assert.equal(requiredRevenueYen(3300, 6700), 10000); // ちょうど割り切れるときは切り上げない
  const result = compareTrial({trial: {versionNo: 1, ...read(fourSheetRows())}, targetMarginBps: 6700});
  assert.deepEqual(result.columns.map((c) => [c.targetRevenueYen, c.targetGapYen]), [[30303031, -26803031], [30303031, -17303031], [30303031, -10303031]]);
  assert.deepEqual(compareTrial({trial: {versionNo: 1, ...read(fourSheetRows())}}).columns.map((c) => c.targetRevenueYen), [null, null, null]);
  assert.throws(() => compareTrial({trial: null, targetMarginBps: 10000}), RangeError);
});

test('FR-PLAN-TRIAL-011 企画の画面で入れた3段の型の試算も、even・good・MAX の列として比べられ、試算が無ければ no_trial を返す', () => {
  const input = templateTrial({costTotalYen: 20000000, firstMonth: '2027-01'});
  const screen = scenariosFromScreenTrial(input, computeTrial(input));
  const result = compareTrial({trial: {versionNo: 1, ...screen}, budget: null});
  assert.deepEqual(result.columns.map((c) => c.label), ['even', 'good', 'MAX']);
  const totals = computeTrial(input).totals;
  assert.deepEqual(result.columns.map((c) => c.revenueYen), [totals.even.income, totals.good.income, totals.max.income]);
  assert.deepEqual(result.columns.map((c) => c.paybackMonth), [totals.even.breakEvenMonth, totals.good.breakEvenMonth, totals.max.breakEvenMonth]);
  assert.equal(result.trial.source, 'screen');
  assert.equal(compareTrial({trial: null}).status, 'no_trial');
});

test('FR-PLAN-TRIAL-012 表は行＝項目・列＝シナリオで、赤字・回収できない・目標に届かない値だけに止まっている印を付ける', () => {
  const response = compareTrial({trial: {versionNo: 3, sourceFileName: '架空.xlsx', ...read(fourSheetRows())}, budget: {versionNo: 2, productionCostYen: 7000000}, targetMarginBps: 6700});
  const rows = compareRows(response);
  const row = (key) => rows.find((r) => r.key === key);
  assert.deepEqual(row('profit').cells, [{text: '−6,500,000', stop: true}, {text: '3,000,000', stop: false}, {text: '10,000,000', stop: false}]);
  assert.deepEqual(row('payback').cells.map((c) => [c.text, c.stop]), [['届かない', true], ['2027年10月', false], ['2027年8月', false]]);
  assert.equal(row('production-cost').label, '制作費（予算書 版2）');
  assert.equal(row('target-revenue').label, '粗利率67.00%に要る権利元収入');
  assert.deepEqual(rows.filter((r) => r.kind === 'sub').map((r) => r.label), ['① 劇場配給（配収）', '② 国内配信', '③ 番販・放送権', '制作費（予算書 版2）', '宣伝・配給など']);
  assert.deepEqual(sourceChips(response), ['4シートの型 版3', '架空.xlsx', '2027年4月〜2028年3月', '予算書 版2']);
  assert.deepEqual([percentText(-18571), percentText(5), percentText(0), percentText(null)], ['−185.71%', '0.05%', '0.00%', '—']);
  assert.deepEqual(uploadMessage({added: true, versionNo: 2}), {tone: 'ok', text: '試算の版2を入れました'});
  assert.equal(uploadMessage({added: false, error: '数式の値が保存されていません'}).tone, 'error');
});

test('FR-PLAN-KIKAKU-057 FR-PLAN-TRIAL-017 写しと画面の試算は新しい方を出し、同じ時刻なら写し、どちらも無ければ出さない', () => {
  assert.equal(newerTrialSource('2026-11-30 01:33:21', '2026-11-25 07:01:47'), 'book');
  assert.equal(newerTrialSource('2026-11-30 01:33:21', '2026-11-30 01:33:21'), 'book');
  assert.equal(newerTrialSource('2026-11-30 01:33:20', '2026-11-30 01:33:21'), 'screen');
  assert.equal(newerTrialSource(null, '2026-11-25 07:01:47'), 'screen');
  assert.equal(newerTrialSource('2026-11-25 07:01:47', null), 'book');
  assert.equal(newerTrialSource(null, null), null);
});

test('FR-PLAN-KIKAKU-057 写しの要約は予算書を見ず、注記は赤の理由（総事業費0円・回収できる月が届かない）だけにする', () => {
  assert.equal(trialBookSummary(null), null);
  const months = [{month: '2027-01', paidInYen: 0, investmentYen: 0}];
  const summary = trialBookSummary({versionNo: 2, form: 'four_sheet', sourceFileName: '架空.xlsx', documentId: 9, createdAt: '2027-01-01 00:00:00', horizon: {from: '2027-01', to: '2027-01'},
    scenarios: [{scenarioNo: 1, label: '架空', revenueYen: 1000, totalCostYen: 0, channels: [{lineNo: 1, label: '配信', amountYen: 1000}], months}]});
  assert.deepEqual([summary.versionNo, summary.formLabel, summary.columns[0].profitYen, summary.columns[0].recoveryTotalBps], [2, '4シートの型', 1000, null]);
  assert.deepEqual(summary.notes.map((n) => n.code).sort(), ['no_cost', 'no_payback']);
});
