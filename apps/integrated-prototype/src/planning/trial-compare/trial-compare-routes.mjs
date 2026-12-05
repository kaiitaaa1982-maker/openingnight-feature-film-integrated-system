// 作品ごとのシナリオの比較の受け口。要件 docs/requirements/planning/trial-compare.md。計画は会社ルートの plans/2026-11-27-work-scenario-compare.md。
//   GET  /api/planning/trial-compare                         財務の権限がある案件の一覧（試算の写し・画面の試算・予算書の版の有無）
//   GET  /api/planning/projects/:projectId/trial-compare     比較（?targetMargin=67 で目標の粗利率〈%〉。保存しない）
//   POST /api/planning/projects/:projectId/trial-books       置いてある企画の試算の原本（documentId）を読み、写しの版を足す
// 比較は読むたびに、試算（xlsx の写しと画面の試算のうち新しい方）と予算書の最新の版から計算する（比較は保存しない）。
// 権限: 制作担当は403。財務の権限がある案件（permittedProjects(…, true)）だけ。見えない案件は無い案件と同じ 403
import {unknownFieldErrors} from '../../core/request-fields.mjs';
import {isDbConflict} from '../../data-platform/db-errors.mjs';
import {percentToBps} from '../../royalty/royalty-model.mjs';
import {getSourceDocument} from '../../source-documents/source-documents-store.mjs';
import {budgetTotals} from '../budget/budget-model.mjs';
import {readBudgetLines, readBudgetSummaries, readBudgetVersions, readProjectTitles} from '../budget/budget-store.mjs';
import {trialFromRows} from '../kikaku/kikaku-model.mjs';
import {readListRows, readTrialParts} from '../kikaku/kikaku-store.mjs';
import {addTrialBookFromBytes, readLatestTrialBook} from './trial-book-flow.mjs';
import {TrialBookError} from './trial-book-model.mjs';
import {isProjectTrialDocument, readTrialBookHeads} from './trial-book-store.mjs';
import {compareTrial, newerTrialSource, scenariosFromScreenTrial} from './trial-compare-model.mjs';

export const TRIAL_BOOK_FIELDS = Object.freeze(['documentId', 'reason']);
const FORBIDDEN = 'この案件の試算を見る権限がありません';

// 予算書の最新の版の制作費（税抜の合計＝明細＋制作管理費＋予備費）
async function latestBudget(db, orgId, projectId) {
  const versions = await readBudgetVersions(db, orgId, projectId);
  const latest = versions.at(-1);
  if (!latest) return null;
  const lines = await readBudgetLines(db, orgId, latest.id);
  const totals = budgetTotals({lines: lines.map((row) => ({categoryCode: row.category_code, amountExTaxYen: Number(row.amount_ex_tax_yen)})),
    managementFeeYen: Number(latest.management_fee_yen), contingencyYen: Number(latest.contingency_yen), taxRateBps: Number(latest.tax_rate_bps)});
  return {versionNo: Number(latest.version_no), productionCostYen: totals.totalExTaxYen, createdAt: latest.created_at};
}

// 試算の写しの最新の版と、画面の試算の最新の版のうち、新しい方（同じ時刻なら写し）
async function latestTrial(db, orgId, projectId) {
  const [book, list] = await Promise.all([readLatestTrialBook(db, orgId, projectId), readListRows(db, orgId, [projectId])]);
  const screen = list.trials.at(-1) ?? null;
  if (newerTrialSource(book?.createdAt ?? null, screen?.created_at ?? null) === 'book') return book;
  if (!screen) return null;
  const parts = await readTrialParts(db, orgId, [Number(screen.id)]);
  const {input, result} = trialFromRows(screen, parts);
  return {versionNo: Number(screen.revision), sourceFileName: null, documentId: null, createdAt: screen.created_at, ...scenariosFromScreenTrial(input, result)};
}

export function registerTrialCompareRoutes(app, {db, bad, body, permittedProjects}) {
  if (!app || !db || typeof bad !== 'function' || typeof body !== 'function' || typeof permittedProjects !== 'function') {
    throw new Error('trial compare routes require app, db, bad, body and permittedProjects');
  }
  async function financeIds(identity) {
    if (!identity || identity.role === 'production') return [];
    return (await permittedProjects(db, identity, true)).map((row) => Number(row.id));
  }
  async function projectAccess(c) {
    const identity = c.get('identity');
    if (!identity || identity.role === 'production') return {error: bad(c, FORBIDDEN, 403)};
    const raw = c.req.param('projectId');
    const projectId = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(projectId) || projectId <= 0) return {error: bad(c, '案件の番号を確かめてください', 400)};
    const ids = await financeIds(identity);
    if (!ids.includes(projectId)) return {error: bad(c, FORBIDDEN, 403)};
    return {identity, projectId};
  }

  app.get('/api/planning/trial-compare', async (c) => {
    const identity = c.get('identity');
    if (!identity || identity.role === 'production') return bad(c, FORBIDDEN, 403);
    const ids = await financeIds(identity);
    const orgId = identity.org_id;
    const [projects, heads, list, summaries] = await Promise.all([readProjectTitles(db, orgId, ids), readTrialBookHeads(db, orgId, ids), readListRows(db, orgId, ids),
      readBudgetSummaries(db, orgId, ids)]);
    const budgets = new Map(summaries.versions.map((v) => [Number(v.project_id), v])); // 版の番号の順なので、最後に入れた行が最新
    const rows = projects.map((p) => {
      const id = Number(p.id);
      const book = heads.filter((h) => Number(h.project_id) === id).at(-1) ?? null;
      const screen = list.trials.filter((t) => Number(t.project_id) === id).at(-1) ?? null;
      const budget = budgets.get(id);
      return {id, code: p.code, title: p.title, bookVersionNo: book ? Number(book.version_no) : null, screenTrialRevision: screen ? Number(screen.revision) : null,
        budgetVersionNo: budget ? Number(budget.version_no) : null};
    });
    return c.json({ok: true, projects: rows});
  });

  app.get('/api/planning/projects/:projectId/trial-compare', async (c) => {
    const access = await projectAccess(c); if (access.error) return access.error;
    const rawTarget = c.req.query('targetMargin');
    let targetMarginBps = null;
    if (rawTarget !== undefined && rawTarget !== '') {
      targetMarginBps = percentToBps(rawTarget);
      if (targetMarginBps === null || targetMarginBps < 0 || targetMarginBps > 9999) return bad(c, '目標の粗利率は0〜99.99の数（%）で入れてください', 400, {field: 'targetMargin'});
    }
    const orgId = access.identity.org_id;
    const [project] = await readProjectTitles(db, orgId, [access.projectId]);
    const [trial, budget] = await Promise.all([latestTrial(db, orgId, access.projectId), latestBudget(db, orgId, access.projectId)]);
    const result = compareTrial({trial, budget, targetMarginBps});
    return c.json({ok: true, project: {id: Number(project.id), code: project.code, title: project.title}, ...result});
  });

  app.post('/api/planning/projects/:projectId/trial-books', async (c) => {
    const access = await projectAccess(c); if (access.error) return access.error;
    let input;
    try { input = await body(c); } catch (error) { return bad(c, error.message, 400, undefined, error); }
    if (!input || typeof input !== 'object' || Array.isArray(input)) return bad(c, '本文は {documentId} の形です', 400);
    const unknown = unknownFieldErrors(input, TRIAL_BOOK_FIELDS);
    if (unknown.length) return c.json({ok: false, error: unknown[0].message, errors: unknown}, 400);
    const {documentId} = input;
    if (!Number.isSafeInteger(documentId) || documentId <= 0) return bad(c, '原本の番号を確かめてください', 400, {field: 'documentId'});
    const reason = input.reason === undefined ? undefined : typeof input.reason === 'string' && input.reason.trim() ? input.reason.trim().slice(0, 1000) : null;
    if (reason === null) return bad(c, '理由は1文字以上の文字にしてください', 400, {field: 'reason'});
    const orgId = access.identity.org_id;
    if (!(await isProjectTrialDocument(db, orgId, access.projectId, documentId))) return bad(c, 'この案件の試算の原本ではありません（企画の「試算」に置いた原本を指してください）', 404);
    const doc = await getSourceDocument(db, orgId, documentId, {withContent: true});
    if (!doc?.bytes) return bad(c, 'この原本は外の置き場にあり、ここからは読めません', 409);
    try {
      const out = await addTrialBookFromBytes(db, access.identity, access.projectId, {documentId, bytes: doc.bytes, ...(reason ? {reason} : {})});
      return c.json({ok: true, ...out}, out.added ? 201 : 200);
    } catch (error) {
      if (error instanceof TrialBookError) return bad(c, `試算を読めません: ${error.message}`, 422, {field: error.field});
      if (isDbConflict(error)) return bad(c, 'ほかの人が同時に試算を入れました。読み直してからもう一度入れてください', 409, undefined, error);
      throw error;
    }
  });
}
