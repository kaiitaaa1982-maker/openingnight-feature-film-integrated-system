// 企画の試算の原本（xlsx の中身）を読み、試算の写しの版を1つ足す手順。要件 docs/requirements/planning/trial-compare.md（FR-PLAN-TRIAL-013〜015）。
// 企画の試算の原本を置く受け口（kikaku-routes.mjs）と、置いてある原本を読み直す受け口（trial-compare-routes.mjs）の両方が呼ぶ。
// - 同じ案件で同じ原本から作った版があれば足さない（{added: false}）
// - 読めない（xlsx でない・読める形でない・数式の値が無い・照合が合わない）ときは TrialBookError を投げ、何も書かない
// - 版の番号は読んだ最後の番号の次。取り合いは DB のトリガーが断る（呼ぶ側が 409 にする）
import {readBudgetWorkbook} from '../budget/budget-xlsx.mjs';
import {readTrialWorkbook, TrialBookError} from './trial-book-model.mjs';
import {addTrialBook, readTrialBookByDocument, readTrialBookHeads, readTrialBookParts} from './trial-book-store.mjs';

export const DEFAULT_BOOK_REASON = '企画の試算の原本から読んだ';

export function readTrialBytes(bytes) {
  let sheets;
  try {
    sheets = readBudgetWorkbook(bytes);
  } catch (error) {
    throw new TrialBookError('file', `xlsx として読めません（${error.message}）`);
  }
  return readTrialWorkbook(sheets);
}

export async function addTrialBookFromBytes(db, identity, projectId, {documentId, bytes, reason = DEFAULT_BOOK_REASON}) {
  const orgId = identity.org_id;
  const existing = await readTrialBookByDocument(db, orgId, projectId, documentId);
  if (existing) return {added: false, versionNo: Number(existing.version_no)};
  const read = readTrialBytes(bytes);
  const heads = await readTrialBookHeads(db, orgId, [projectId]);
  const versionNo = (heads.length ? Number(heads.at(-1).version_no) : 0) + 1;
  await addTrialBook(db, orgId, projectId, {...read, versionNo, documentId, reason}, {createdBy: identity.user_id});
  return {added: true, versionNo, form: read.form, scenarioCount: read.scenarios.length};
}

// 写しの版の子の行 → 比較のシナリオ（trial-compare-model.mjs の compareTrial が読む形）
export function bookScenarios(parts) {
  return parts.scenarios.map((s) => {
    const n = Number(s.scenario_no);
    return {
      scenarioNo: n, label: s.label, scheduleLabel: s.schedule_label, revenueYen: Number(s.revenue_yen), totalCostYen: Number(s.total_cost_yen),
      channels: parts.channels.filter((row) => Number(row.scenario_no) === n).map((row) => ({lineNo: Number(row.line_no), label: row.label, amountYen: Number(row.amount_yen)})),
      months: parts.months.filter((row) => Number(row.scenario_no) === n)
        .map((row) => ({month: row.month, paidInYen: Number(row.paid_in_yen), investmentYen: Number(row.investment_yen)})),
    };
  });
}

// 案件の写しの最新の版（無ければ null）。比較の受け口と企画の1件の受け口が読む
export async function readLatestTrialBook(db, orgId, projectId) {
  const book = (await readTrialBookHeads(db, orgId, [projectId])).at(-1);
  if (!book) return null;
  const parts = await readTrialBookParts(db, orgId, Number(book.id));
  return {versionNo: Number(book.version_no), form: book.form, sourceFileName: book.file_name, documentId: Number(book.document_id), createdAt: book.created_at,
    horizon: {from: book.horizon_from, to: book.horizon_to}, scenarios: bookScenarios(parts)};
}
