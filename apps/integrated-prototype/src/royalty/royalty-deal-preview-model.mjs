// 条件書（royalty-deal/1）の予行の額（純関数）。写した条件版を、契約のいまの版の列の後ろに足して accrueAgreement に通し、
// 前の版のままの accrueAgreement と月ごとに並べる。額の計算は accrueAgreement だけで、ここでは新しい計算の式を書かない
// （差は2つの発生額の引き算、合計は発生額の足し算だけ）。売上の材料は2つ: 架空の売上の型（SAMPLE_PATTERN）と、受け口が読んだ契約のいまの売上・経費。
import {accrueAgreement, addMonths, monthsBetween, isMonth, termFor, TARGET_CHANNELS} from './royalty-model.mjs';

// 架空の売上の型。効く月から months か月、毎月1行の売上（税抜）。本委員会収入を基礎にする版には、本委員会収入も同じ型で渡す
export const SAMPLE_PATTERN = Object.freeze({months: 12, salesYen: 1000000, committeeIncomeYen: 1000000});
export const SAMPLE_PATTERN_TEXT = '架空の売上の型: 効く月から12か月、毎月 1,000,000円（税抜）の売上を1行。流通は写した版の対象の流通のうち一覧の先頭の区分'
  + '（対象がすべての流通なら劇場 theatrical）。経費は0円。本委員会収入を基礎にする版では、本委員会収入も毎月 1,000,000円（委員会の条件は登録済みとみなす）。'
  + '実額入力の版は、架空の実額を作らないので額が出ない';
// いまの売上で計算する月の数の上限（集計シートの期間の上限と同じ60か月）
export const ACTUAL_MONTHS_MAX = 60;

// 写した入力（normalizeTermInput の value）→ accrueAgreement が読む条件版。版はまだ足していないので id は null、番号は次の番号
export function proposedTerm(input, terms = []) {
  return {
    id: null, versionNo: (terms.at(-1)?.versionNo ?? 0) + 1, effectiveFrom: input.effectiveFrom, calcMethod: input.calcMethod, baseKind: input.baseKind,
    rateBps: input.rateBps, windowFeeBps: input.windowFeeBps, fixedAmountYen: input.fixedAmountYen, advanceYen: input.advanceYen, minPaymentYen: input.minPaymentYen,
    clauseReference: input.clauseReference, reason: input.reason, channels: [...input.channels], expenseCategories: [...input.expenseCategories],
  };
}

// 架空の売上の型の材料（accrueAgreement の sales・expenses・committee・manual）と期間
export function sampleSources(term) {
  const from = term.effectiveFrom;
  const to = addMonths(from, SAMPLE_PATTERN.months - 1);
  const channel = TARGET_CHANNELS.find((group) => !term.channels.length || term.channels.includes(group));
  const months = monthsBetween(from, to);
  return {
    from, to, channel,
    sales: months.map((month) => ({accountingMonth: month, amount: SAMPLE_PATTERN.salesYen, channelGroup: channel})),
    expenses: [],
    committee: {available: true, rows: months.map((month) => ({month, channelGroup: channel, sales: SAMPLE_PATTERN.salesYen, income: SAMPLE_PATTERN.committeeIncomeYen})), expenses: []},
    manual: [],
  };
}

// いまの売上で計算する期間: 効く月から今月まで（60か月を超えたら直近の60か月）。効く月が今月より後なら empty
export function actualRange(effectiveFrom, currentMonth) {
  if (!isMonth(effectiveFrom) || !isMonth(currentMonth) || effectiveFrom > currentMonth) return {from: effectiveFrom, to: currentMonth, empty: true, truncated: false};
  const earliest = addMonths(currentMonth, -(ACTUAL_MONTHS_MAX - 1));
  const truncated = effectiveFrom < earliest;
  return {from: truncated ? earliest : effectiveFrom, to: currentMonth, empty: false, truncated};
}

const view = (item) => (item ? {
  termVersionNo: item.termVersionNo, calcMethod: item.calcMethod, baseKind: item.baseKind, rateBps: item.rateBps, windowFeeBps: item.windowFeeBps,
  salesYen: item.salesYen, windowFeeYen: item.windowFeeYen, expenseYen: item.expenseYen, committeeIncomeYen: item.committeeIncomeYen, baseYen: item.baseYen,
  royaltyYen: item.royaltyYen, holdSalesYen: item.holdSalesYen, excludedSalesYen: item.excludedSalesYen, holdReasons: item.holdReasons,
} : null);
// その月の発生額。発生の行が無い月は発生0、算定できない（保留の）月は null
const accrued = (item) => (item ? item.royaltyYen : 0);
export const MANUAL_UNAVAILABLE = '実額入力の版は、分配明細の額を人が入れるまで額が決まらないので、予行では額と差を出さない';
// 実額入力の版が効く側は、額を出さない（架空の売上では発生0に見え、差が「減る」と読めてしまうため）
const unavailableSide = (term, item) => ({...(view(item) ?? {termVersionNo: term.versionNo, calcMethod: term.calcMethod}), royaltyYen: null});
const hasHold = (side) => Boolean(side?.holdReasons?.length);

// 前の版のまま（before）と写した版を足した後（after）の月ごとの額と差。sources: {sales, expenses, committee, manual}
// 合計は、差が出せる月だけを足す。額が出ない月（royaltyYen が null の保留）は heldMonths、実額入力の版が効く月は unavailableMonths に数えて外す。
// 一部の売上だけが保留の月（区分未確認のビデオグラムなど。holdReasons があり額は出ている）は、決まった分を合計に入れ partialHoldMonths に数える
export function comparePreview({agreement, proposed, sources, from, to}) {
  const common = {sales: sources.sales, expenses: sources.expenses, committee: sources.committee, manual: sources.manual, toMonth: to, fromMonth: from};
  const afterTerms = [...agreement.terms, proposed];
  const before = accrueAgreement({...common, agreement});
  const after = accrueAgreement({...common, agreement: {...agreement, terms: afterTerms}});
  const beforeBy = new Map(before.map((item) => [item.accrualMonth, item]));
  const afterBy = new Map(after.map((item) => [item.accrualMonth, item]));
  const months = [...new Set([...beforeBy.keys(), ...afterBy.keys()])].sort();
  const totals = {beforeYen: 0, afterYen: 0, diffYen: 0, heldMonths: 0, partialHoldMonths: 0, unavailableMonths: 0};
  const rows = months.map((month) => {
    const sides = {before: [termFor(agreement.terms, month), beforeBy.get(month)], after: [termFor(afterTerms, month), afterBy.get(month)]};
    const unavailable = Object.entries(sides).filter(([, [term]]) => term?.calcMethod === 'manual').map(([side]) => ({side, reason: MANUAL_UNAVAILABLE}));
    const shown = Object.fromEntries(Object.entries(sides).map(([side, [term, item]]) => [side, unavailable.some((u) => u.side === side) ? unavailableSide(term, item) : view(item)]));
    let diffYen = null;
    if (unavailable.length) totals.unavailableMonths += 1;
    else {
      const b = accrued(beforeBy.get(month));
      const a = accrued(afterBy.get(month));
      if (Number.isSafeInteger(a) && Number.isSafeInteger(b)) {
        diffYen = a - b;
        totals.beforeYen += b; totals.afterYen += a; totals.diffYen += diffYen;
        if (hasHold(shown.before) || hasHold(shown.after)) totals.partialHoldMonths += 1;
      } else totals.heldMonths += 1;
    }
    return {month, before: shown.before, after: shown.after, diffYen, unavailable};
  });
  return {from, to, months: rows, totals};
}

// 予行の注記（額の読み方）。range: actualRange の結果、sample・actual: comparePreview の結果（actual は期間が無ければ null）、unsupportedCount: 書けない条件の数
export function previewNotes(term, {range, sample, actual = null, unsupportedCount = 0}) {
  const notes = ['合計は、額が出ない保留の月（royaltyYen が null。heldMonths）と実額入力の版が効く月（unavailableMonths）を除いて足す'];
  if (unsupportedCount) notes.push(`書けない条件（unsupported）${unsupportedCount}件は、この額に入っていない。人が見るまで版にしない`);
  if (term.advanceYen || term.minPaymentYen !== null) notes.push('前払金と支払の下限は月ごとの発生額を変えない（締め月の報告書で効く）ので、ここの額には出ない');
  if (term.calcMethod === 'manual' || [sample, actual].some((result) => result?.totals.unavailableMonths)) notes.push(`${MANUAL_UNAVAILABLE}（unavailable の月）`);
  if ([sample, actual].some((result) => result?.totals.partialHoldMonths)) {
    notes.push('一部の売上が保留の月（区分未確認のビデオグラム・窓口の条件が無い区分など。holdReasons がある月）は、決まった分だけを合計に入れ、partialHoldMonths に数えた');
  }
  if (term.calcMethod === 'rate' && !term.channels.length) notes.push('対象の流通がすべてなので、架空の売上は劇場（theatrical）の区分で置いた');
  if (range.empty) notes.push('効く月がまだ来ていないので、いまの売上での額は無い');
  if (range.truncated) notes.push(`効く月から今月までが${ACTUAL_MONTHS_MAX}か月を超えるので、直近の${ACTUAL_MONTHS_MAX}か月だけを計算した`);
  return notes;
}
