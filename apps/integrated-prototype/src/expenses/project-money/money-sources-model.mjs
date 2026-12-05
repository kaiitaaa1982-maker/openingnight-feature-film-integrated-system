// 案件の「お金」の材料（予算書の版・確定の記録・予算書の行・作品・実費の行・取り分の条件の版・受託制作の契約の最新の版・締めの記録）の行から、
// buildProjectMoney の入力を組み立てる純関数。案件1つを読む受け口（project-money-routes の readProjectMoneySources）と、受託制作の案件をまとめて読む
// 会社の受託の段（会社ルートの plans/2026-11-28-production-money-line.md の手順11。src/expenses/project-plbs/contract-company-model.mjs）が同じこの関数を通すので、
// お金の1枚・案件の PL・BS と会社の PL・利益額の材料の読み方が食い違わない。DB・時刻・環境変数を読まない（docs/rules/architecture.md）
import {contractVersionComplete, feeYenOf, markupBpsOf} from '../../planning/contract-production/contract-production-model.mjs';
import {ownShareOf, termsVersionsFromRows} from '../remainder-terms/remainder-terms-model.mjs';
import {closingsFromRows} from '../remainder-close/remainder-close-model.mjs';
import {expenseFactsFromRows, payoutsFromRows} from '../remainder-payout/remainder-payout-model.mjs';
import {budgetTarget} from './project-money-model.mjs';

// 予算書の版と確定の記録の行（budget-store の readBudgetVersions・readBudgetFixes の行）から、版の一覧・確定の記録・残金に使う版（budgetTarget）と、
// その版の行（id を持つ）を返す。確定の記録が指す版が版の一覧に無い（読んだ間に版が足された）ときは stale が true
export function budgetTargetOf({versionRows = [], fixRows = []} = {}) {
  const versions = versionRows.map((row) => ({id: Number(row.id), versionNo: Number(row.version_no), managementFeeYen: Number(row.management_fee_yen),
    contingencyYen: Number(row.contingency_yen), taxRateBps: Number(row.tax_rate_bps)}));
  const fixes = fixRows.map((row) => ({seq: Number(row.seq), action: row.action, versionNo: Number(row.version_no)}));
  const target = budgetTarget({versions, fixes});
  const targetVersion = versions.find((v) => v.versionNo === target.versionNo) ?? null;
  return {versions, fixes, target, targetVersion, stale: target.versionNo !== null && !targetVersion};
}

// 受託制作の契約の最新の版の行（planning-store の readLatestContractVersions の1行）を、率と受託費（＝制作委託費。無ければ null）と、
// 版が揃っているか（節目の欠けた版・同じ番号が2つの表に並んだ版は complete が false）にする。行が無ければ null
export function contractSummaryOf(row) {
  return row ? {versionNo: Number(row.version_no), markupBps: markupBpsOf(row), feeYen: feeYenOf(row), complete: contractVersionComplete(row)} : null;
}

// 締めの記録の個人の行の取引先の ID（渡すの行に名前を出す相手。名前は見せるためだけで、額には使わない）
export function closingPartnerIds(closingRecords) {
  return [...new Set((closingRecords?.lines ?? []).filter((l) => l.partner_id !== null && l.partner_id !== undefined).map((l) => Number(l.partner_id)))];
}

// いまの条件の版の受け取り手の取引先の ID（名前を読む相手。名前は見せるためだけで、額には使わない）
export function latestTermsPartnerIds(termsRecords) {
  const latestNo = (termsRecords?.versions ?? []).reduce((max, v) => Math.max(max, Number(v.version_no)), 0);
  return [...new Set((termsRecords?.parties ?? []).filter((p) => Number(p.version_no) === latestNo && p.partner_id !== null && p.partner_id !== undefined)
    .map((p) => Number(p.partner_id)))];
}

// buildProjectMoney の入力（と、受け口が返す条件の版の要約 terms）。budget は budgetTargetOf の値、budgetLineRows は残金に使う版の行
// （{category_code, amount_ex_tax_yen}。区分ごとに足した行でもよい。額は同じ）、works・actual（{lines, voids, checks}）・termsRecords・
// contractRow（readLatestContractVersions の1行か null）・closingRecords（{closings, lines}）は store の行、partnerNames は取引先の ID → 名前
export function projectMoneySources({budget, budgetLineRows = [], works = [], actual = {}, termsRecords = {}, contractRow = null, closingRecords = {},
  partnerNames = new Map(), payoutRecords = null}) {
  const budgetLines = budget.targetVersion ? budgetLineRows.map((row) => ({categoryCode: row.category_code, amountExTaxYen: Number(row.amount_ex_tax_yen)})) : [];
  const contract = contractSummaryOf(contractRow);
  const terms = termsVersionsFromRows(termsRecords, {partnerNames}).at(-1) ?? null;
  return {versions: budget.versions, fixes: budget.fixes, budgetLines, works: works.map((w) => ({id: Number(w.id), code: w.code, title: w.title})),
    lines: actual.lines ?? [], voids: actual.voids ?? [], checks: actual.checks ?? [],
    ownShare: ownShareOf({terms, contract}), termsVersion: terms, contract, closings: closingsFromRows(closingRecords),
    terms: terms && {versionNo: terms.versionNo, contractChecked: terms.contractChecked, complete: terms.complete},
    // 渡すの結びと経費の事実（計画の手順12。案件1つを読むときだけ。会社の受託の段は読まない＝null で、渡すの段を組まない）
    ...(payoutRecords ? {payouts: payoutsFromRows(payoutRecords.payouts), expenseFacts: expenseFactsFromRows(payoutRecords), partnerNames} : {})};
}

// 受託制作の案件をまとめて読んだ行（expenses-store の readContractMoneyRecords の値）を、案件ごとの buildProjectMoney の入力にする。
// 返り値は案件の並び（読んだ順。コードの順）で、どれも {projectId, code, title, hasMoneyRecords, sources}。hasMoneyRecords は条件の版・締めの記録・
// 実費の行のどれかがあるか（無い案件は「お金の材料なし」として、額を出さずに数える）。sources は projectMoneySources の値
// （予算書の行は区分ごとに足した行。作品と取引先の名前は持たない）。同じ文で読むので、確定の記録が版を指さないことはアプリを通る書き込みでは起きない。
// 起きたら（アプリを通さない書き込み）その案件だけを issue（'budget_fix_without_version'）で返し、sources は null（会社の PL・利益額の全体を止めない）。
// hasClosings は締めの記録があるか（出せない案件の実績の側を数える）
export function contractMoneySourcesByProject(records) {
  const byProject = (rows) => {
    const out = new Map();
    for (const row of rows ?? []) {
      const id = Number(row.project_id);
      if (!out.has(id)) out.set(id, []);
      out.get(id).push(row);
    }
    return out;
  };
  const versions = byProject(records.budgetVersions);
  const fixes = byProject(records.budgetFixes);
  const linesOfVersion = new Map();
  for (const row of records.budgetLines ?? []) {
    const id = Number(row.version_id);
    if (!linesOfVersion.has(id)) linesOfVersion.set(id, []);
    linesOfVersion.get(id).push(row);
  }
  const contracts = byProject(records.contracts);
  const groups = Object.fromEntries(['actualLines', 'actualVoids', 'actualChecks', 'termsVersions', 'termsParties', 'termsFees', 'termsDestinations',
    'closings', 'closingLines'].map((key) => [key, byProject(records[key])]));
  const of = (key, id) => groups[key].get(id) ?? [];
  return (records.projects ?? []).map((project) => {
    const projectId = Number(project.id);
    const budget = budgetTargetOf({versionRows: versions.get(projectId) ?? [], fixRows: fixes.get(projectId) ?? []});
    const hasClosings = of('closings', projectId).length > 0;
    if (budget.stale) return {projectId, code: project.code, title: project.title, hasMoneyRecords: true, hasClosings, sources: null, issue: 'budget_fix_without_version'};
    const termsRecords = {versions: of('termsVersions', projectId), parties: of('termsParties', projectId), fees: of('termsFees', projectId),
      destinations: of('termsDestinations', projectId)};
    const closingRecords = {closings: of('closings', projectId), lines: of('closingLines', projectId)};
    const actual = {lines: of('actualLines', projectId), voids: of('actualVoids', projectId), checks: of('actualChecks', projectId)};
    const sources = projectMoneySources({budget, budgetLineRows: budget.targetVersion ? linesOfVersion.get(budget.targetVersion.id) ?? [] : [], actual, termsRecords,
      contractRow: (contracts.get(projectId) ?? [])[0] ?? null, closingRecords});
    return {projectId, code: project.code, title: project.title, hasClosings, issue: null,
      hasMoneyRecords: termsRecords.versions.length > 0 || closingRecords.closings.length > 0 || actual.lines.length > 0, sources};
  });
}
