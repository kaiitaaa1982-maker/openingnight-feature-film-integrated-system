// 会社の受託の段（会社ルートの plans/2026-11-28-production-money-line.md の手順11。代表の裁定 R3〈brain の D-064 決定3〉）の純関数。
// 要件は docs/requirements/accounting/company-profit.md の FR-ACCT-PROFIT-014〜020。
// 制作を受託した案件ごとに、案件の PL・BS の純関数（project-plbs-model の projectPlBs）が出した PL の純額の4行（制作委託費・自社のフィー・
// 残金の会社の取り分・会社に残る額）を写し、締めた案件の分（最新の締めの列）を「実績」、締める前の分（いまの列。締めたあとに材料が変わった案件は
// いまの列−締めの列）を「見込み」に分けて会社の単位に足す。額は案件の PL の値を写すだけで、残金・取り分の式を書き直さない
// （足し引きは money-remainder.mjs の sumShareYen・differenceYen。docs/rules/money.md の「同じ式は1か所の関数で」）。
// 額を出せない案件（未入力・未確定・出せない・お金の材料なし）は 0円で埋めず、件数と理由で返す。
// 実績の月は締めた日時（UTC で残る closed_at）の日本時間の月。DB・時刻・環境変数を読まない（docs/rules/architecture.md）
import {buildProjectMoney} from '../project-money/project-money-model.mjs';
import {differenceYen, sumShareYen} from '../project-money/money-remainder.mjs';
import {contractMoneySourcesByProject} from '../project-money/money-sources-model.mjs';
import {projectPlBs} from './project-plbs-model.mjs';

export const CONTRACT_COMPANY_VERSION = 'contract-company.2026-12-01';
// 会社の受託の段の4つの額（案件の PL の純額の4行。FR-EXP-PLBS-004。keep ＝ commission ＋ selfFee ＋ companyPart）
export const CONTRACT_PARTS = Object.freeze(['commission', 'selfFee', 'companyPart', 'keep']);
// 案件の状態: closed 締めた（最新の締めといまの材料が同じ）・changed 締めたあとに材料が変わった（実績は最新の締め、見込みは差）・
// open 締める前・no_records お金の材料（条件の版・締めの記録・実費の行）が無い・unreadable 材料を組み立てられない（材料の食い違い）
export const CONTRACT_PROJECT_STATES = Object.freeze(['closed', 'changed', 'open', 'no_records', 'unreadable']);
// 見込みを出せないわけ（案件の PL のいまの列の会社に残る額の状態の語と、材料なし）。額は 0円で埋めない
export const NO_RECORDS_REASON = 'no_money_records';

const JST_MS = 9 * 60 * 60 * 1000;
const STAMP = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|([+-])(\d{2}):?(\d{2}))?$/;

// 締めた日時（remainder_closings.closed_at。DB は UTC の 'YYYY-MM-DD HH:MM:SS' で残す。時差つきの ISO も読む）を日本時間の月（YYYY-MM）にする。
// 無い日付・時刻（2026-02-30・24:00:00・61分など）は繰り上げずに読めないとし、読めなければ null（実績の月を推測で決めない）
export function jstMonthOfClosedAt(value) {
  const m = STAMP.exec(String(value ?? '').trim());
  if (!m) return null;
  const [y, mo, d, hh, mi, ss] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number);
  const utc = Date.UTC(y, mo - 1, d, hh, mi, ss);
  const back = new Date(utc);
  // 年月日と時分秒を往復で確かめる（Date は 2026-02-30 を 3月2日に、24:00 を翌日に繰り上げるので、繰り上がったら読めない）
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || back.getUTCHours() !== hh || back.getUTCMinutes() !== mi
    || back.getUTCSeconds() !== ss) return null;
  let offsetMs = 0;
  if (m[7] && m[7] !== 'Z') {
    const [oh, om] = [Number(m[9]), Number(m[10])];
    if (oh > 14 || om > 59) return null;
    offsetMs = (m[8] === '-' ? -1 : 1) * (oh * 60 + om) * 60 * 1000;
  }
  return new Date(utc - offsetMs + JST_MS).toISOString().slice(0, 7);
}

const cellsOf = (plbs, column) => Object.fromEntries(CONTRACT_PARTS.map((key) => [key, plbs.pl.rows.find((row) => row.key === key)?.cells[column] ?? null]));
const allAmounts = (cells) => CONTRACT_PARTS.every((key) => cells[key]?.state === 'amount' && Number.isSafeInteger(cells[key].yen));
// 会社に残る額が3つの額の和と合うか（アプリを通さない書き込みで食い違った締めの記録を、会社の段に足さない）
const consistent = (cells) => sumShareYen([cells.commission.yen, cells.selfFee.yen, cells.companyPart.yen]) === cells.keep.yen;
const yenOf = (cells) => ({commissionYen: cells.commission.yen, selfFeeYen: cells.selfFee.yen, companyPartYen: cells.companyPart.yen, keepYen: cells.keep.yen});
const YEN_KEYS = Object.freeze(['commissionYen', 'selfFeeYen', 'companyPartYen', 'keepYen']);
// 額を出せないわけ（会社に残る額のセルを先に見る。額のあるセルは飛ばす）
function blockedOf(cells) {
  for (const key of ['keep', 'commission', 'selfFee', 'companyPart']) {
    const cell = cells[key];
    if (!cell || cell.state !== 'amount' || !Number.isSafeInteger(cell.yen)) return {part: key, state: cell?.state ?? 'unavailable', reasons: [...(cell?.reasons ?? [])]};
  }
  return null;
}

// 1つの案件の要約。plbs は projectPlBs の値（お金の材料が無い案件は null）。issue は材料を組み立てられなかったわけ（money-sources-model の
// contractMoneySourcesByProject。例 予算書の確定の記録が版を指さない）で、その案件だけを「出せない」にし（締めの記録があれば実績の側も）、会社の段の
// 全体を止めない
export function contractProjectSummary({projectId, code = null, title = null, hasMoneyRecords = true, hasClosings = false, plbs = null, issue = null}) {
  const base = {projectId: Number(projectId), code, title};
  if (issue) {
    const blockedIssue = {part: 'keep', state: 'unavailable', reasons: [issue]};
    return {...base, state: 'unreadable', closing: null, closingBlocked: hasClosings ? blockedIssue : null, prospective: null, blocked: blockedIssue,
      flags: {prospective: false, unchecked: false}, incompleteClosings: []};
  }
  if (!hasMoneyRecords || !plbs) {
    return {...base, state: 'no_records', closing: null, closingBlocked: null, prospective: null, blocked: {part: 'keep', state: 'unentered', reasons: [NO_RECORDS_REASON]},
      flags: {prospective: false, unchecked: false}, incompleteClosings: []};
  }
  if (!plbs.applicable) throw new Error('受託制作の案件の PL・BS ではありません');
  const closingColumn = plbs.columns.find((c) => c.key === 'closing') ?? null;
  const state = !closingColumn ? 'open' : closingColumn.current ? 'closed' : 'changed';
  const incompleteClosings = (plbs.issues ?? []).filter((i) => i.kind === 'incomplete_closing').flatMap((i) => i.closingNos);

  let closing = null;
  let closingBlocked = null;
  if (closingColumn) {
    const cells = cellsOf(plbs, 'closing');
    const month = jstMonthOfClosedAt(closingColumn.closedAt);
    if (!allAmounts(cells)) closingBlocked = blockedOf(cells);
    else if (!consistent(cells)) closingBlocked = {part: 'keep', state: 'unavailable', reasons: ['mismatch']};
    else if (month === null) closingBlocked = {part: 'keep', state: 'unavailable', reasons: ['closed_at']};
    else closing = {closingNo: closingColumn.closingNo, closedAt: closingColumn.closedAt, month, ...yenOf(cells)};
  }

  // 見込み: 締める前はいまの列、締めたあとに材料が変わった案件はいまの列−締めの列（実績と見込みの和が、いまの額になる）
  let prospective = null;
  let blocked = null;
  if (state !== 'closed') {
    const now = cellsOf(plbs, 'now');
    if (!allAmounts(now)) blocked = blockedOf(now);
    else if (!consistent(now)) blocked = {part: 'keep', state: 'unavailable', reasons: ['mismatch']};
    else if (state === 'open') prospective = yenOf(now);
    else if (closing) {
      const current = yenOf(now);
      prospective = Object.fromEntries(YEN_KEYS.map((key) => [key, differenceYen(current[key], closing[key])]));
    } else blocked = closingBlocked;
  }
  return {...base, state, closing, closingBlocked, prospective, blocked,
    flags: {prospective: Boolean(plbs.flags?.prospective), unchecked: Boolean(plbs.flags?.unchecked)}, incompleteClosings};
}

// 締めの記録がある案件か（読めた締め・読めない締め・欠けた締めのどれか）。締めた案件の制作委託費は締めの記録で数えるので、源泉1（節目の受託費の
// 純額）の計上の基準は、この案件の分を数えない（制作委託費を二重に数えない。FR-ACCT-PROFIT-019）。会社への利益額の計上の基準は、2026-12-03 から
// 締めの前後によらず受託制作の案件の売上明細を数えない（FR-ACCT-PROFIT-026）
export function hasClosingRecord(summary) {
  return Boolean(summary.closing || summary.closingBlocked || summary.incompleteClosings?.length);
}

const sumParts = (rows) => Object.fromEntries(YEN_KEYS.map((key) => [key, sumShareYen(rows.map((row) => row[key]))]));

// 会社の受託の段。summaries は contractProjectSummary の並び。
//   actual: 実績（締めた案件の最新の締めの額）。byMonth は日本時間の締めた月ごとの和（月の順）、total は全部の和
//   prospective: 見込み（締める前の分。利益に入れない）。uncheckedCount は条件の版が未確認の案件、prospectiveCount は未確認の実費の行がある案件
//   blocked: 額を出せない案件の数と理由（0円で埋めない）。実績の側（締めの記録の額を読めない）と見込みの側を分ける。お金の材料の無い案件は noRecordsCount
export function contractCompany(summaries) {
  const projects = [...summaries].sort((a, b) => (String(a.code) < String(b.code) ? -1 : String(a.code) > String(b.code) ? 1 : a.projectId - b.projectId));
  const closed = projects.filter((p) => p.closing);
  const months = [...new Set(closed.map((p) => p.closing.month))].sort();
  const byMonth = months.map((month) => ({month, ...sumParts(closed.filter((p) => p.closing.month === month).map((p) => p.closing)), projectCount: closed.filter((p) => p.closing.month === month).length}));
  const withProspective = projects.filter((p) => p.prospective);
  const reasonCounts = (list, pick) => {
    const counts = new Map();
    for (const p of list) for (const reason of pick(p).reasons.length ? pick(p).reasons : [pick(p).state]) counts.set(reason, (counts.get(reason) ?? 0) + 1);
    return [...counts].map(([reason, count]) => ({reason, count})).sort((a, b) => (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0));
  };
  const blockedNow = projects.filter((p) => p.blocked && p.state !== 'no_records');
  const blockedClosing = projects.filter((p) => p.closingBlocked);
  return {
    version: CONTRACT_COMPANY_VERSION,
    projects,
    projectCount: projects.length,
    actual: {byMonth, total: sumParts(closed.map((p) => p.closing)), projectCount: closed.length},
    prospective: {total: sumParts(withProspective.map((p) => p.prospective)), projectCount: withProspective.length,
      uncheckedCount: withProspective.filter((p) => p.flags.unchecked).length, prospectiveCount: withProspective.filter((p) => p.flags.prospective).length},
    blocked: {
      prospective: {projectCount: blockedNow.length, reasons: reasonCounts(blockedNow, (p) => p.blocked)},
      actual: {projectCount: blockedClosing.length, reasons: reasonCounts(blockedClosing, (p) => p.closingBlocked)},
    },
    // お金の材料（条件の版・締め・実費）の無い受託制作の案件の数（額を出せない案件と分ける）
    noRecordsCount: projects.filter((p) => p.state === 'no_records').length,
    incompleteClosingCount: projects.filter((p) => p.incompleteClosings.length).length,
  };
}

// まとめて読んだ材料（expenses-store の readContractMoneyRecords の値）から、会社の受託の段を出す。お金の材料のある案件は、お金の1枚と同じ
// buildProjectMoney と案件の PL・BS の projectPlBs を通す（同じ値を写すので、会社の段と案件の PL の和が差0円で合う）
export function contractCompanyFromRecords(records) {
  return contractCompany(contractMoneySourcesByProject(records).map((p) => {
    if (p.issue || !p.hasMoneyRecords) return contractProjectSummary({...p, plbs: null});
    const money = buildProjectMoney({...p.sources, contractProduction: true, terms: p.sources.termsVersion});
    return contractProjectSummary({...p, plbs: projectPlBs({money, terms: p.sources.termsVersion})});
  }));
}

// お金の材料を読まなかったとき（材料のある受託制作の案件が1つも無い）の会社の受託の段。projects は受託制作の案件の {id, code, title}
export function contractCompanyWithoutRecords(projects) {
  return contractCompany(projects.map((p) => contractProjectSummary({projectId: p.id, code: p.code, title: p.title, hasMoneyRecords: false})));
}
