// 案件の「お金」の1枚の純関数（会社ルートの plans/2026-11-28-production-money-line.md の手順3。決まりは brain の D-049 の決定4・D-050 の決定5）。
// 予算書の版（いまの確定版。無ければ最新の下書き）・案件の全作品の実費の行・残金と、目的（残金が決めた行き先へ渡り終わる）までの5段の鎖、
// 止まっている段を組み立てる。要件は docs/requirements/expenses/production-cost.md の FR-EXP-PCOST-054〜060。
// 残金 ＝ 予算書の確定版の総合計（税抜）− 予算の内にある自社の取り分 − 実費の合計（取消を除く・税抜）。
// 自社の取り分は取り分の条件の版（計画の手順7。src/expenses/remainder-terms/ の ownShareOf）から受け取り、決まったときだけ引く。決まらないあいだは
// 「未入力」で引かない（0円で埋めない。応答の ownShare と ownShareDeducted、残金の札で示す。FR-EXP-PCOST-055・FR-EXP-REMAIN-019・020）。
// 型「受託制作」の案件では、取り分の額（行き先ごとの額・会社に残る額・超過のときの負担。手順8。remainder-amounts-model の remainderAmounts）も
// 同じ材料から出して amounts に返す（FR-EXP-REMAIN-021〜027）。
// 比べた値は保存しない（読むたびに budgetTotals と actualTotals から出す）。DB・時刻・環境変数を読まない（docs/rules/architecture.md）
import {BUDGET_CATEGORIES, budgetTotals, currentFixedVersionNo} from '../../planning/budget/budget-model.mjs';
import {actualTotals, currentActualLines} from '../production-actual/actual-lines-model.mjs';
import {differenceYen, remainderYen} from './money-remainder.mjs';
import {ownShareOf} from '../remainder-terms/remainder-terms-model.mjs';
import {allocationStepState, remainderAmounts} from './remainder-amounts-model.mjs';
import {closeView} from '../remainder-close/remainder-close-model.mjs';
import {handView} from '../remainder-payout/remainder-payout-model.mjs';

// 目的までの段（達成に遠い順）。行き先は型「受託制作」の案件だけで、取り分の額（手順8。remainder-amounts-model）から決める。
// 締め（手順9）の最新の記録といまの材料が同じなら、行き先は done。渡す（手順12）は、渡すの結びを読んだとき（案件1つのお金の1枚）に、
// 締めの個人の行がすべて渡した（経費の出金が済んだ）で、プールの行も前の締めの渡すも無ければ done、前の締めの渡すがあれば stop。読まなければ not_built。
// 受託制作でない案件は行き先も not_built（取り分の工程の外。FR-EXP-REMAIN-001）
export const MONEY_STEPS = Object.freeze([
  {key: 'budget', label: '予算書'},
  {key: 'actual', label: '実費'},
  {key: 'confirm', label: '確定'},
  {key: 'alloc', label: '行き先'},
  {key: 'hand', label: '渡す'},
].map(Object.freeze));

// 自社の取り分の項の状態（条件の版から決まった entered・決まらない unentered。FR-EXP-REMAIN-020）
export const OWN_SHARE_STATES = Object.freeze(['entered', 'unentered']);

// 予算書の版のうち、残金に使う版（FR-EXP-PCOST-056）: いまの確定版。無ければ最新の版（下書き）。版が無ければ none。
// versions は {versionNo}、fixes は {seq, action, versionNo}（budget_fixes の行を数にしたもの）
export function budgetTarget({versions = [], fixes = []} = {}) {
  const latestVersionNo = versions.reduce((max, version) => Math.max(max, Number(version.versionNo)), 0) || null;
  const fixedVersionNo = currentFixedVersionNo(fixes);
  if (latestVersionNo === null) return {state: 'none', versionNo: null, latestVersionNo: null, fixedVersionNo: null};
  if (fixedVersionNo !== null) return {state: 'fixed', versionNo: fixedVersionNo, latestVersionNo, fixedVersionNo};
  return {state: 'draft', versionNo: latestVersionNo, latestVersionNo, fixedVersionNo: null};
}

const lineBrief = (line, workOf) => ({id: line.id, workId: workOf.get(line.id) ?? null, spentOn: line.spentOn, categoryCode: line.categoryCode,
  categoryName: line.categoryName, payeeName: line.payeeName, incTaxYen: line.incTaxYen, exTaxYen: line.exTaxYen});

// 1枚の全部（FR-EXP-PCOST-054〜059）。
//   versions・fixes: 案件の予算書の版（versionNo・managementFeeYen・contingencyYen・taxRateBps）と確定の記録
//   budgetLines: budgetTarget の版の行（{categoryCode, amountExTaxYen}）。版が無ければ空
//   works: 案件の作品（{id, code, title}）
//   lines・voids・checks: 案件の全作品の実費の行（production_actual_lines の行。work_id を持つ）・取消・確認
//   ownShare: 予算の内にある自社の取り分（remainder-terms-model の ownShareOf の値。省けば条件の版が無い案件と同じ unentered）
//   contractProduction: 型「受託制作」の案件か（true のときだけ取り分の額 amounts を出す。省けば false で amounts は null）
//   terms・contract: 取り分の額に使う条件の版（termsVersionsFromRows の1つ。無ければ null）と受託制作の契約の最新の版の要約（無ければ null）
//   closings: 締めの記録（remainder-close-model の closingsFromRows の値。手順9。受託制作の案件だけ close に、締めの状態・締められないわけ・送り返す値を出す）
export function buildProjectMoney({versions = [], fixes = [], budgetLines = [], works = [], lines = [], voids = [], checks = [], ownShare = ownShareOf(),
  contractProduction = false, terms = null, contract = null, closings = [], payouts = null, expenseFacts = null, partnerNames = new Map()} = {}) {
  const target = budgetTarget({versions, fixes});
  const version = target.versionNo === null ? null : versions.find((v) => Number(v.versionNo) === target.versionNo) ?? null;
  if (target.versionNo !== null && !version) throw new Error('予算書の版が見つかりません');
  const totals = version ? budgetTotals({lines: budgetLines, managementFeeYen: version.managementFeeYen, contingencyYen: version.contingencyYen,
    taxRateBps: version.taxRateBps}) : null;

  const workOf = new Map(lines.map((row) => [Number(row.id), Number(row.work_id)]));
  const current = currentActualLines({lines, voids, checks});
  const sums = actualTotals(current);
  const categoryOf = new Map(sums.byCategory.map((row) => [row.categoryCode, row]));

  // 区分ごとの予算・実費（税抜）・差。差は予算書が無いか、その区分に税抜が不明の行があれば null（未確定）
  const categories = BUDGET_CATEGORIES.map((category) => {
    const budgetYen = totals ? totals.byCategory.find((row) => row.code === category.code).subtotalYen : null;
    const actual = categoryOf.get(category.code) ?? null;
    if (!actual && !(budgetYen > 0)) return null;
    const unknownCount = actual ? actual.all.exTaxUnknownCount : 0;
    const actualExTaxYen = actual ? actual.all.exTaxYen : 0;
    return {code: category.code, name: category.name, budgetYen, actualExTaxYen,
      confirmedExTaxYen: actual ? actual.confirmed.exTaxYen : 0, unconfirmedExTaxYen: actual ? actual.unconfirmed.exTaxYen : 0,
      count: actual ? actual.all.count : 0, unknownCount, unknownIncTaxYen: actual ? actual.all.exTaxUnknownIncTaxYen : 0,
      diffYen: budgetYen === null || unknownCount > 0 ? null : differenceYen(budgetYen, actualExTaxYen)};
  }).filter(Boolean);

  // 作品ごとの実費（判断18: 案件の計を正にし、作品ごとは内訳だけ）。作品の一覧に無い作品の行（読んだあとに作品が別の案件へ移った等）は
  // workId が null の1行にまとめ、作品ごとの和が案件の計と必ず合うようにする
  const known = new Set(works.map((work) => Number(work.id)));
  const workRow = (workId, code, title, own) => {
    const bucket = actualTotals(own);
    return {workId, code, title, count: bucket.all.count, exTaxYen: bucket.all.exTaxYen, unconfirmedCount: bucket.unconfirmed.count,
      exTaxUnknownCount: bucket.all.exTaxUnknownCount};
  };
  const byWork = [
    ...works.map((work) => workRow(Number(work.id), work.code, work.title, current.filter((line) => workOf.get(line.id) === Number(work.id)))),
    workRow(null, null, null, current.filter((line) => !known.has(workOf.get(line.id)))),
  ].filter((row) => row.count > 0);

  // 残金（FR-EXP-PCOST-054〜059）。見込みは未確認の行を含めた額。確認済みだけの額も返す（精算へ出す側のため）
  const kind = target.state === 'fixed' ? 'remainder' : target.state === 'draft' ? 'draft_diff' : 'none';
  const budgetExTaxYen = totals ? totals.totalExTaxYen : null;
  // 自社の取り分が決まったときだけ引く（決まらなければ引く前の額のまま。0円として引かない）
  const deducted = ownShare.state === 'entered';
  const ownShareYen = deducted ? ownShare.yen : null;
  const yen = totals && sums.all.exTaxUnknownCount === 0 ? remainderYen({budgetExTaxYen, ownShareYen, actualExTaxYen: sums.all.exTaxYen}) : null;
  const confirmedYen = totals && sums.confirmed.exTaxUnknownCount === 0 ? remainderYen({budgetExTaxYen, ownShareYen, actualExTaxYen: sums.confirmed.exTaxYen}) : null;
  // ownShareDeducted: 自社の取り分を引いた額か（false なら yen は取り分を引く前の額）。determined は税抜がそろったかだけを示す
  const remainder = {kind, yen, determined: yen !== null, ownShareDeducted: deducted, over: yen !== null && yen < 0, prospective: sums.unconfirmed.count > 0, confirmedYen,
    budgetExTaxYen, actualExTaxYen: sums.all.exTaxYen,
    ownShare: {state: ownShare.state, yen: ownShare.yen, unchecked: ownShare.unchecked, missing: ownShare.missing, termsVersionNo: ownShare.termsVersionNo,
      feePlacement: ownShare.feePlacement, selfFeeYen: ownShare.selfFeeYen, contractFeeYen: ownShare.contractFeeYen},
    exTaxUnknownCount: sums.all.exTaxUnknownCount, exTaxUnknownIncTaxYen: sums.all.exTaxUnknownIncTaxYen};

  // 取り分の額（計画の手順8。FR-EXP-REMAIN-021〜027）。保存せず、ここで読むたびに出す。受託制作でない案件は出さない
  const amounts = contractProduction ? remainderAmounts({remainder, ownShare, terms, contract, managementFeeYen: totals ? totals.managementFeeYen : null}) : null;
  const actual = {all: sums.all, confirmed: sums.confirmed, unconfirmed: sums.unconfirmed, byWork};
  // 締め（手順9。FR-EXP-REMAIN-030〜033）。いまの材料から出す締めの記録の中身と、最新の締めの記録を比べる。受託制作でない案件は出さない
  const close = contractProduction ? closeView({view: {budget: target, remainder, actual, amounts}, terms, contract, closings}) : null;
  // 渡す（手順12。FR-EXP-REMAIN-035・036・049・050）。渡すの結びを読んだときだけ組む（会社の受託の段は読まないので null）
  const hand = contractProduction && payouts ? handView({closings, closeState: close.state, payouts, facts: expenseFacts ?? new Map(), partnerNames}) : null;

  // 段の状態（done・stop・todo・not_built）と、いま止まっている段（渡すは数えない）
  const state = {
    budget: target.state === 'fixed' ? 'done' : 'stop',
    actual: sums.all.count > 0 ? 'done' : 'todo',
    confirm: sums.all.count === 0 ? 'todo' : sums.unconfirmed.count > 0 || sums.all.exTaxUnknownCount > 0 ? 'stop' : 'done',
    alloc: close?.state === 'closed' ? 'done' : allocationStepState(amounts), hand: hand ? hand.step : 'not_built',
  };
  const chain = MONEY_STEPS.map((step) => ({...step, state: state[step.key]}));
  const now = chain.find((step) => step.state === 'stop' || step.state === 'todo')?.key ?? null;

  // 止まっている段（鎖の順）。未確認・税抜が不明の行は、実費の画面で確かめる・直す（ここでは書かない）
  const unconfirmed = current.filter((line) => line.unconfirmed);
  const unknown = current.filter((line) => line.taxUnknown);
  const stops = [];
  if (target.state === 'none') stops.push({kind: 'no_budget'});
  if (target.state === 'draft') stops.push({kind: 'draft_budget', versionNo: target.versionNo});
  if (unconfirmed.length) stops.push({kind: 'unconfirmed', count: unconfirmed.length, incTaxYen: sums.unconfirmed.incTaxYen, lines: unconfirmed.map((line) => lineBrief(line, workOf))});
  if (unknown.length) stops.push({kind: 'tax_unknown', count: unknown.length, incTaxYen: sums.all.exTaxUnknownIncTaxYen, lines: unknown.map((line) => lineBrief(line, workOf))});

  return {
    budget: {...target, totals: totals && {byCategory: totals.byCategory.map(({code, name, subtotalYen, lineCount}) => ({code, name, subtotalYen, lineCount})),
      directYen: totals.directYen, managementFeeYen: totals.managementFeeYen, contingencyYen: totals.contingencyYen, totalExTaxYen: totals.totalExTaxYen}},
    actual, categories, remainder, chain, now, stops, amounts, close, hand,
  };
}
