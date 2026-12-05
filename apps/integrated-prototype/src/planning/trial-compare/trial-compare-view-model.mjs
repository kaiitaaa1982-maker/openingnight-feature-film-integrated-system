// 作品ごとのシナリオの比較の画面の表示（受け口の応答 → 表の行・札・文字）。純関数。DB・時刻・環境変数を読まない。
// 表は 行＝項目・列＝シナリオ。止まっている値（損益の赤字・回収できない）だけに赤の印を付け、文字でも分かるようにする（integrated-system-visual.md §1・§2）
const NONE = '—';

export function yenText(yen) {
  if (yen === null || yen === undefined) return NONE;
  const sign = yen < 0 ? '−' : '';
  return `${sign}${Math.abs(yen).toLocaleString('ja-JP')}`;
}

// bp → 「12.34%」（truncate 済みの bp をそのまま小数2桁で見せる。丸めない）
export function percentText(bps) {
  if (bps === null || bps === undefined) return NONE;
  const sign = bps < 0 ? '−' : '';
  const digits = String(Math.abs(bps)).padStart(3, '0');
  return `${sign}${digits.slice(0, -2)}.${digits.slice(-2)}%`;
}

export function monthText(month) {
  if (!month) return NONE;
  const [y, m] = month.split('-');
  return `${y}年${Number(m)}月`;
}

const cell = (text, {stop = false} = {}) => ({text, stop});

// 表の行。kind: 'head'（太字の行）・'sub'（内訳。字下げ）・'row'
export function compareRows(response) {
  const columns = response?.columns ?? [];
  if (!columns.length) return [];
  const rows = [];
  const add = (key, label, pick, kind = 'row') => rows.push({key, label, kind, cells: columns.map(pick)});
  add('revenue', '権利元収入', (c) => cell(yenText(c.revenueYen)), 'head');
  for (const [i, label] of (response.channelLabels ?? []).entries()) {
    add(`channel-${i}`, label, (c) => cell(yenText(c.channels.find((row) => row.label === label)?.amountYen ?? null)), 'sub');
  }
  add('total-cost', '総事業費', (c) => cell(yenText(c.totalCostYen)), 'head');
  const budgetNo = response.budget?.versionNo;
  add('production-cost', budgetNo ? `制作費（予算書 版${budgetNo}）` : '制作費（予算書）', (c) => cell(yenText(c.productionCostYen)), 'sub');
  add('other-cost', '宣伝・配給など', (c) => cell(yenText(c.otherCostYen)), 'sub');
  add('profit', '損益', (c) => cell(yenText(c.profitYen), {stop: c.profitYen < 0}), 'head');
  add('recovery-total', '回収率（総事業費）', (c) => cell(percentText(c.recoveryTotalBps), {stop: c.recoveryTotalBps !== null && c.recoveryTotalBps < 10000}));
  add('recovery-production', '回収率（制作費）', (c) => cell(percentText(c.recoveryProductionBps)));
  add('margin', '粗利率', (c) => cell(percentText(c.marginBps), {stop: c.marginBps !== null && c.marginBps < 0}));
  add('payback', '回収できる月', (c) => cell(c.paybackMonth ? monthText(c.paybackMonth) : '届かない', {stop: !c.paybackMonth}));
  const horizonTo = response.trial?.horizon?.to;
  add('end-cumulative', horizonTo ? `${monthText(horizonTo)}の累計` : '最後の月の累計', (c) => cell(yenText(c.endCumulativeYen), {stop: c.endCumulativeYen < 0}));
  if (response.targetMarginBps !== null && response.targetMarginBps !== undefined) {
    const target = percentText(response.targetMarginBps);
    add('target-revenue', `粗利率${target}に要る権利元収入`, (c) => cell(yenText(c.targetRevenueYen)), 'head');
    add('target-gap', '要る額との差', (c) => cell(yenText(c.targetGapYen), {stop: c.targetGapYen !== null && c.targetGapYen < 0}));
  }
  return rows;
}

// 表の上の札（試算の出どころ・予算書の版）
export function sourceChips(response) {
  const chips = [];
  const trial = response?.trial;
  if (trial) {
    chips.push(trial.source === 'screen' ? `画面の試算 版${trial.versionNo}` : `${trial.formLabel} 版${trial.versionNo}`);
    if (trial.sourceFileName) chips.push(trial.sourceFileName);
    if (trial.horizon) chips.push(`${monthText(trial.horizon.from)}〜${monthText(trial.horizon.to)}`);
  }
  chips.push(response?.budget ? `予算書 版${response.budget.versionNo}` : '予算書なし');
  return chips;
}

// 案件の選択肢の文字（コード・題名と、試算・予算書の有無）
export function projectOptionText(project) {
  const parts = [];
  if (project.bookVersionNo) parts.push(`試算 版${project.bookVersionNo}`);
  else if (project.screenTrialRevision) parts.push(`画面の試算 版${project.screenTrialRevision}`);
  else parts.push('試算なし');
  if (project.budgetVersionNo) parts.push(`予算書 版${project.budgetVersionNo}`);
  return `${project.code} ${project.title}（${parts.join('・')}）`;
}

// 試算を入れたあとの知らせ（企画の原本の受け口の応答の trialBook）
export function uploadMessage(trialBook) {
  if (!trialBook) return {tone: 'error', text: '試算の原本は置きましたが、読み取りの結果が返りませんでした。読み直してください'};
  if (trialBook.added) return {tone: 'ok', text: `試算の版${trialBook.versionNo}を入れました`};
  if (trialBook.error) return {tone: 'error', text: `試算の原本は置きましたが、読めませんでした: ${trialBook.error}`};
  return {tone: 'ok', text: `この原本は試算の版${trialBook.versionNo}として入っています`};
}
