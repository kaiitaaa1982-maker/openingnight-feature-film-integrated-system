// 作品ごとのシナリオの比較。試算の版（シナリオごとの権利元収入・総事業費・流通の内訳・月ごとの入金と出資）と、予算書の最新の版の制作費から、
// シナリオごとの損益・回収率（総事業費に対して・制作費に対して）・粗利率・回収できる月・目標の粗利率に要る権利元収入を並べる純関数。
// 要件 docs/requirements/planning/trial-compare.md（FR-PLAN-TRIAL-007〜012）。計画は会社ルートの plans/2026-11-27-work-scenario-compare.md。
// - 比較は保存しない。試算の版か予算書の版が足されれば、次に読んだときの値が変わる
// - 率は bp の truncate（ratioBps）。目標の粗利率に要る権利元収入は ceil（総事業費 ÷（1−目標の率））
// - 制作費は予算書の最新の版の税抜の合計（明細＋制作管理費＋予備費）。予算書が無ければ null（0円で埋めない）。
//   宣伝・配給などの費用は 総事業費 − 制作費。制作費が総事業費を超えるときは null にして、注記で知らせる
// - 回収できる月: 月ごとに 入金 − 出資 を足し、最後の出資の月から後で累計が初めて0以上になった月（企画の画面の ±0 の月と同じ決め方）。試算の月の範囲で届かなければ null
// DB・時刻・環境変数を読まない（docs/rules/architecture.md）
import {ratioBps, ceilBpsQuotient} from '../../revenue/yojitsu/money-yojitsu.mjs';
import {TRIAL_FORMS} from './trial-book-model.mjs';

export const COMPARE_DEFINITION_VERSION = 'trial-compare.2026-11-27';
export const MAX_TARGET_MARGIN_BPS = 9999;

const sum = (rows, pick) => rows.reduce((n, row) => n + pick(row), 0);

// 回収の道筋（月ごとの累計）と、回収できる月・試算の最後の月の累計
export function paybackOf(months) {
  const sorted = [...months].sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
  const lastInvestment = sorted.filter((row) => row.investmentYen > 0).at(-1)?.month ?? null;
  let cumulative = 0;
  let paybackMonth = null;
  const path = sorted.map((row) => {
    cumulative += row.paidInYen - row.investmentYen;
    if (lastInvestment !== null && paybackMonth === null && row.month >= lastInvestment && cumulative >= 0) paybackMonth = row.month;
    return {month: row.month, paidInYen: row.paidInYen, investmentYen: row.investmentYen, cumulativeYen: cumulative};
  });
  return {paybackMonth, endCumulativeYen: cumulative, path};
}

// 企画の画面で入れた3段の型の試算（kikaku-model.mjs の computeTrial の入力と結果）を、比較のシナリオの形にする。
// シナリオは even・good・MAX、流通の内訳は流通の大別、月は回収スケジュールの入金（inflow）と出資（outflow）。0 の月は持たない
export const SCREEN_SCENARIOS = Object.freeze([['even', 'even'], ['good', 'good'], ['max', 'MAX']]);
export function scenariosFromScreenTrial(input, result) {
  const scenarios = SCREEN_SCENARIOS.map(([key, label], i) => ({
    scenarioNo: i + 1, label, scheduleLabel: label,
    revenueYen: result.totals[key].income, totalCostYen: input.costTotalYen,
    channels: result.groups.map((group, n) => ({lineNo: n + 1, label: group.group, amountYen: group[key].income})),
    months: result.totals[key].schedule.filter((row) => row.inflow !== 0 || row.outflow !== 0)
      .map((row) => ({month: row.month, paidInYen: row.inflow, investmentYen: row.outflow})),
  }));
  return {form: 'screen', scenarios, horizon: {from: result.months[0], to: result.months.at(-1)}};
}

// 目標の粗利率に要る権利元収入: 収入 × (1 − 目標) ≥ 総事業費 の最小の円（ceil）
export function requiredRevenueYen(totalCostYen, targetMarginBps) {
  if (targetMarginBps === null || targetMarginBps === undefined) return null;
  return ceilBpsQuotient(totalCostYen, 10000 - targetMarginBps);
}

function column(scenario, {productionCostYen, targetMarginBps}) {
  const {revenueYen, totalCostYen} = scenario;
  const profitYen = revenueYen - totalCostYen;
  const productionKnown = productionCostYen !== null && productionCostYen <= totalCostYen;
  const payback = paybackOf(scenario.months);
  const targetRevenueYen = requiredRevenueYen(totalCostYen, targetMarginBps);
  return {
    scenarioNo: scenario.scenarioNo, label: scenario.label,
    revenueYen, totalCostYen,
    productionCostYen: productionKnown ? productionCostYen : null,
    otherCostYen: productionKnown ? totalCostYen - productionCostYen : null,
    profitYen,
    recoveryTotalBps: ratioBps(revenueYen, totalCostYen),
    recoveryProductionBps: productionKnown ? ratioBps(revenueYen, productionCostYen) : null,
    marginBps: ratioBps(profitYen, revenueYen),
    paybackMonth: payback.paybackMonth,
    endCumulativeYen: payback.endCumulativeYen,
    paidInWithinHorizonYen: sum(scenario.months, (row) => row.paidInYen),
    targetRevenueYen,
    targetGapYen: targetRevenueYen === null ? null : revenueYen - targetRevenueYen,
    channels: scenario.channels.map((row) => ({label: row.label, amountYen: row.amountYen})),
    path: payback.path,
  };
}

// trial: {versionNo, form, sourceFileName, horizon:{from,to}, scenarios:[…]}（試算の版。無ければ null）
// budget: {versionNo, productionCostYen}（予算書の最新の版。無ければ null）
// 返り値: {status, columns, channelLabels, notes, checks}。status は ready（比べられる）・no_trial（試算の版が無い）
export function compareTrial({trial, budget = null, targetMarginBps = null}) {
  if (targetMarginBps !== null && (!Number.isSafeInteger(targetMarginBps) || targetMarginBps < 0 || targetMarginBps > MAX_TARGET_MARGIN_BPS)) {
    throw new RangeError('目標の粗利率は0〜99.99%です');
  }
  const notes = [];
  if (trial && trial.scenarios.some((s) => s.totalCostYen <= 0)) notes.push({code: 'no_cost', text: '試算の総事業費が0円です。回収率・粗利率・回収できる月は出しません'});
  if (!budget) notes.push({code: 'no_budget', text: '予算書の版がありません。制作費に対する回収率と、宣伝・配給などの費用は出しません'});
  if (!trial) {
    return {status: 'no_trial', columns: [], channelLabels: [], notes: [{code: 'no_trial', text: '試算の版がありません。売上試算の xlsx を入れると比べられます'}, ...notes], checks: []};
  }
  const productionCostYen = budget ? budget.productionCostYen : null;
  const columns = trial.scenarios.map((scenario) => column(scenario, {productionCostYen, targetMarginBps}));
  const channelLabels = [...new Set(trial.scenarios.flatMap((s) => s.channels.map((row) => row.label)))];
  if (productionCostYen !== null && columns.some((c) => c.productionCostYen === null)) {
    notes.push({code: 'production_over_total', text: '予算書の制作費が試算の総事業費を超えています。制作費に対する回収率と、宣伝・配給などの費用は出しません'});
  }
  if (columns.some((c) => c.paybackMonth === null)) {
    notes.push({code: 'no_payback', text: `回収できる月が「届かない」の列は、試算の月の範囲（${trial.horizon.from}〜${trial.horizon.to}）の入金で総事業費に届きません`});
  }
  // 月ごとの入金はセルごとに丸めてあるので、月の数 ÷ 2 円までの差は範囲の外の入金と見ない
  if (trial.scenarios.some((s, i) => (columns[i].revenueYen - columns[i].paidInWithinHorizonYen) * 2 > s.months.length)) {
    notes.push({code: 'horizon_cut', text: '試算の月の範囲より後の入金と、月に割り振っていない収入（グッズなど）は、回収できる月の計算に入りません'});
  }
  const checks = [
    {code: 'channels_sum', label: '流通の内訳の和は権利元収入（セルごとの丸めの差まで）', ok: trial.scenarios.every((s) => Math.abs(sum(s.channels, (r) => r.amountYen) - s.revenueYen) * 2 <= s.channels.length)},
    {code: 'investment_sum', label: '回収スケジュールの出資の和は総事業費', ok: trial.scenarios.every((s) => Math.abs(sum(s.months, (r) => r.investmentYen) - s.totalCostYen) <= 1)},
    {code: 'profit', label: '損益は権利元収入−総事業費', ok: columns.every((c) => c.profitYen === c.revenueYen - c.totalCostYen)},
  ];
  return {
    status: 'ready', definitionVersion: COMPARE_DEFINITION_VERSION,
    trial: {versionNo: trial.versionNo, form: trial.form, formLabel: trial.form === 'screen' ? '企画の画面の試算（3段の型）' : TRIAL_FORMS.find((f) => f.code === trial.form)?.label ?? trial.form,
      source: trial.form === 'screen' ? 'screen' : 'book', createdAt: trial.createdAt ?? null,
      sourceFileName: trial.sourceFileName, horizon: trial.horizon},
    budget: budget ? {versionNo: budget.versionNo, productionCostYen: budget.productionCostYen} : null,
    targetMarginBps, columns, channelLabels, notes, checks,
  };
}

// 企画の画面に出す、売上試算の xlsx の写しの最新の版の要約（FR-PLAN-KIKAKU-057）。数字は比較と同じ compareTrial の列から取る（予算書は見ない）。
// book は trial-book-flow.mjs の readLatestTrialBook の返り値。無ければ null
export function trialBookSummary(book) {
  if (!book) return null;
  const compared = compareTrial({trial: book});
  return {
    versionNo: book.versionNo, form: book.form, formLabel: compared.trial.formLabel, sourceFileName: book.sourceFileName, documentId: book.documentId,
    createdAt: book.createdAt ?? null, horizon: book.horizon,
    columns: compared.columns.map((c) => ({scenarioNo: c.scenarioNo, label: c.label, revenueYen: c.revenueYen, totalCostYen: c.totalCostYen, profitYen: c.profitYen,
      recoveryTotalBps: c.recoveryTotalBps, marginBps: c.marginBps, paybackMonth: c.paybackMonth, channels: c.channels})),
    channelLabels: compared.channelLabels,
    // 注記は赤の理由（総事業費0円・回収できる月が届かない）だけ（core docs/design/integrated-system-visual.md §5）
    notes: compared.notes.filter((n) => ['no_cost', 'no_payback'].includes(n.code)),
  };
}

// 写しの版と画面の試算の版のうち、比べる・まとめに出す方（FR-PLAN-TRIAL-017・FR-PLAN-KIKAKU-057）。新しい方で、同じ時刻なら写し。どちらも無ければ null
export function newerTrialSource(bookCreatedAt, screenCreatedAt) {
  const hasBook = bookCreatedAt !== null && bookCreatedAt !== undefined;
  const hasScreen = screenCreatedAt !== null && screenCreatedAt !== undefined;
  if (hasBook && (!hasScreen || String(bookCreatedAt) >= String(screenCreatedAt))) return 'book';
  return hasScreen ? 'screen' : null;
}
