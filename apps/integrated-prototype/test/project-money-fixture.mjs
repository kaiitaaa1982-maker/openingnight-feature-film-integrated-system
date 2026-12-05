// 案件の「お金」の1枚の正解表（test/fixtures/project-money/cases.json）を、純関数の入力（DB の行の形）と受け口の手順に読み替え、
// 受け口・純関数の結果から正解表と同じ形を抜き出す。期待値は正解表だけが持つ（ここでは計算しない）。数字・名前はすべて架空
import {readFileSync} from 'node:fs';

export const MONEY_CASES = JSON.parse(readFileSync(new URL('./fixtures/project-money/cases.json', import.meta.url), 'utf8'));

// 案件の実費の行の一覧（文字ならまとめの名前）
export function caseLines(entry) {
  if (entry.lines === null) return [];
  return typeof entry.lines === 'string' ? MONEY_CASES.lineSets[entry.lines] : entry.lines;
}

// 予算書の版（版の番号は並び順に1から）
export const caseVersions = (entry) => entry.budget.versions.map((name, i) => ({versionNo: i + 1, taxRateBps: 1000, ...MONEY_CASES.budgets[name]}));

// 純関数の入力。fixes は seq を並び順に振る。行は production_actual_lines の行の形（作品は works の番号 101・102）
export function modelInput(entry) {
  const versions = caseVersions(entry);
  const fixes = entry.budget.fixes.map((fix, i) => ({seq: i + 1, ...fix}));
  const fixed = [...fixes].reduce((current, fix) => (fix.action === 'void' ? null : fix.versionNo), null);
  const target = fixed ?? versions.at(-1)?.versionNo ?? null;
  const works = [{id: 101, code: 'FICT-PM-1', title: '架空の作品1'}, {id: 102, code: 'FICT-PM-2', title: '架空の作品2'}];
  const row = (line, work) => ({id: line.id, work_id: 100 + work, entry_key: `pm-${line.id}`, spent_on: line.spentOn, category_code: line.categoryCode,
    payee_partner_id: null, payee_name: line.payeeName, description: null, inc_tax_yen: line.incTaxYen, ex_tax_yen: line.exTaxYen, tax_yen: line.taxYen,
    source_document_id: null, shooting_day_id: null, entry_method: 'human', ai_read_json: null, created_by: 1, created_at: '2026-10-01 00:00:00'});
  const lines = [], voids = [], checks = [];
  for (const line of caseLines(entry)) {
    lines.push(row(line, line.work));
    if (line.checked) checks.push({line_id: line.id, checked_by: 1, checked_at: '2026-10-10 00:00:00'});
    if (line.void) {
      const replacement = line.void.replacement;
      if (replacement) {
        lines.push(row(replacement, line.work));
        if (replacement.checked) checks.push({line_id: replacement.id, checked_by: 1, checked_at: '2026-10-10 00:00:00'});
      }
      voids.push({line_id: line.id, reason: '架空の取消', replacement_line_id: replacement ? replacement.id : null, created_by: 1, created_at: '2026-10-11 00:00:00'});
    }
  }
  lines.sort((a, b) => a.id - b.id);
  return {versions, fixes, budgetLines: target === null ? [] : versions.find((v) => v.versionNo === target).lines, works, lines, voids, checks};
}

// 結果から正解表と同じ形を抜き出す。workKey は作品の ID → 正解表の作品の番号（1・2）
export function comparable(view, workKey) {
  const totals = view.budget.totals;
  return {
    budget: {state: view.budget.state, versionNo: view.budget.versionNo, latestVersionNo: view.budget.latestVersionNo,
      directYen: totals?.directYen ?? null, managementFeeYen: totals?.managementFeeYen ?? null, contingencyYen: totals?.contingencyYen ?? null,
      totalExTaxYen: totals?.totalExTaxYen ?? null,
      byCategory: Object.fromEntries((totals?.byCategory ?? []).filter((row) => row.subtotalYen > 0).map((row) => [row.code, row.subtotalYen]))},
    actual: {count: view.actual.all.count, incTaxYen: view.actual.all.incTaxYen, exTaxYen: view.actual.all.exTaxYen,
      confirmedExTaxYen: view.actual.confirmed.exTaxYen, unconfirmedExTaxYen: view.actual.unconfirmed.exTaxYen, unconfirmedCount: view.actual.unconfirmed.count,
      exTaxUnknownCount: view.actual.all.exTaxUnknownCount, exTaxUnknownIncTaxYen: view.actual.all.exTaxUnknownIncTaxYen,
      byCategory: Object.fromEntries(view.categories.filter((row) => row.count > 0).map((row) => [row.code, [row.confirmedExTaxYen, row.unconfirmedExTaxYen]])),
      byWork: Object.fromEntries(view.actual.byWork.map((row) => [String(workKey(row.workId)), row.exTaxYen]))},
    remainder: {kind: view.remainder.kind, yen: view.remainder.yen, over: view.remainder.over, prospective: view.remainder.prospective,
      confirmedYen: view.remainder.confirmedYen, ownShare: view.remainder.ownShare.state},
    categoryDiffs: Object.fromEntries(view.categories.map((row) => [row.code, row.diffYen])),
    chain: Object.fromEntries(view.chain.map((step) => [step.key, step.state])),
    now: view.now,
    stops: view.stops.map((stop) => stop.kind),
  };
}
