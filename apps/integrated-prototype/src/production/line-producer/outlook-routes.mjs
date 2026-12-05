// 予算の見通し・予算書の行の印・見通しの設定の受け口（要件 FR-PROD-LPO-030〜038）。どれも予算書を読める人だけ（制作担当と、案件の権限の無い人は 403）。
// - GET  /api/production/works/:workId/budget-outlook?budgetVersionNo=&revisionNo=   見通し（保存せず、読むたびに計算し直す）
// - GET  /api/production/works/:workId/outlook-setup?budgetVersionNo=                印を付ける画面の材料（行・印・設定・版・稿）
// - POST /api/production/works/:workId/outlook-marks                                 {budgetVersionNo, marks:[…]}
// - POST /api/production/works/:workId/outlook-settings                              {budgetVersionNo, baseRevisionNo?, dayMinutes?}
// 書くのは、稿を登録できる人（管理者と、その作品のラインプロデューサー・制作部・プロデューサー）だけ。AI のサービストークンは書けない。
import {isDbConflict} from '../../data-platform/db-errors.mjs';
import {readBudgetLines, readBudgetVersions} from '../../planning/budget/budget-store.mjs';
import {createLineProducerAccess} from './line-producer-access.mjs';
import {buildBudgetOutlook, loadRevisions} from './line-producer-flow.mjs';
import {addMarks, addSetting, readMarkRows, readSettingRows} from './line-producer-store.mjs';
import {normalizeMarksInput, normalizeSettingInput, positiveNumber} from './outlook-input-model.mjs';
import {effectiveMarks, effectiveSettings} from './outlook-model.mjs';
import {positiveId, problemsResponse} from './route-helpers.mjs';

const FORBIDDEN = 'この作品への権限がありません';
const NO_BUDGET_ACCESS = '予算の見通しを見られるのは、予算書を読める人だけです';
const NOT_REGISTRAR = '印と設定を変えられるのは、管理者か、この作品でラインプロデューサー・制作部・プロデューサーの役目を持つ人です';

export const versionView = (row) => ({id: Number(row.id), versionNo: Number(row.version_no), title: row.title ?? null, contingencyYen: Number(row.contingency_yen),
  managementFeeYen: Number(row.management_fee_yen), taxRateBps: Number(row.tax_rate_bps), createdAt: row.created_at});
export const lineView = (row) => ({categoryCode: row.category_code, lineNo: Number(row.line_no), name: row.name, unit: row.unit ?? null,
  unitPriceYen: row.unit_price_yen == null ? null : Number(row.unit_price_yen), qtyMilli: row.qty_milli == null ? null : Number(row.qty_milli), amountExTaxYen: Number(row.amount_ex_tax_yen)});

// 作品と予算書の読み取りの共通の入口。write なら稿を登録できる人だけ
export function createOutlookAccess({db, bad, permittedProjects}) {
  const {accessFor} = createLineProducerAccess({db, permittedProjects});
  // requireBudget が false のときは、予算書を読めない人も通す（進言の一覧は、いつ誰が出したかだけを返す。versions は空）
  return async function outlookFor(c, {write = false, requireBudget = true} = {}) {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId'));
    if (!workId) return {error: bad(c, '作品の番号を確かめてください', 400)};
    const access = await accessFor(identity, workId);
    if (!access.visible) return {error: bad(c, FORBIDDEN, 403)};
    if (requireBudget && !access.budget) return {error: bad(c, NO_BUDGET_ACCESS, 403)};
    if (write && !access.registrar) return {error: bad(c, NOT_REGISTRAR, 403)};
    const versions = access.budget ? await readBudgetVersions(db, identity.org_id, Number(access.work.project_id)) : [];
    return {identity, workId, access, work: access.work, versions};
  };
}

// 予算書の版を番号で選ぶ（指定が無ければ最新）。無ければ null
export const pickVersion = (versions, no) => (no == null ? versions.at(-1) ?? null : versions.find((v) => Number(v.version_no) === no) ?? null);

export function registerOutlookRoutes(app, {db, bad, body, permittedProjects}) {
  const outlookFor = createOutlookAccess({db, bad, permittedProjects});

  async function versionAndRevision(c, found) {
    const rawVersion = c.req.query('budgetVersionNo');
    const rawRevision = c.req.query('revisionNo');
    const versionNo = rawVersion == null ? null : positiveNumber(rawVersion);
    const revisionNo = rawRevision == null ? null : positiveNumber(rawRevision);
    if (rawVersion != null && versionNo == null) return {error: bad(c, '予算書の版の番号を確かめてください', 400)};
    if (rawRevision != null && revisionNo == null) return {error: bad(c, '稿の番号を確かめてください', 400)};
    const version = pickVersion(found.versions, versionNo);
    if (!version) return {error: bad(c, versionNo == null ? 'この作品の案件に、予算書がまだありません' : '予算書の版が見つかりません', 404)};
    const revisions = await loadRevisions(db, found.identity.org_id, found.workId);
    const revision = revisionNo == null ? revisions.at(-1) : revisions.find((r) => r.revisionNo === revisionNo);
    if (!revision) return {error: bad(c, revisionNo == null ? '台本の稿がまだ登録されていません' : '稿が見つかりません', revisionNo == null ? 409 : 404)};
    return {version, revisions, revision};
  }

  app.get('/api/production/works/:workId/budget-outlook', async (c) => {
    const found = await outlookFor(c);
    if (found.error) return found.error;
    const target = await versionAndRevision(c, found);
    if (target.error) return target.error;
    const result = await buildBudgetOutlook({db, orgId: found.identity.org_id, workId: found.workId, version: target.version, revision: target.revision, revisions: target.revisions});
    const {marks, baseRevision, ...rest} = result;
    const {scenes: _a, ...revisionHead} = target.revision;
    return c.json({ok: true, work: {id: found.workId, title: found.work.title}, budgetVersion: versionView(target.version), revision: revisionHead,
      baseRevision: baseRevision ? {id: baseRevision.id, revisionNo: baseRevision.revisionNo, label: baseRevision.label} : null,
      markCount: marks.size, ...rest, canEdit: found.access.registrar});
  });

  app.get('/api/production/works/:workId/outlook-setup', async (c) => {
    const found = await outlookFor(c);
    if (found.error) return found.error;
    const rawVersion = c.req.query('budgetVersionNo');
    const versionNo = rawVersion == null ? null : positiveNumber(rawVersion);
    if (rawVersion != null && versionNo == null) return bad(c, '予算書の版の番号を確かめてください', 400);
    const version = pickVersion(found.versions, versionNo);
    if (!version) return bad(c, versionNo == null ? 'この作品の案件に、予算書がまだありません' : '予算書の版が見つかりません', 404);
    const orgId = found.identity.org_id;
    const [lines, markRows, settingRows, revisions] = await Promise.all([
      readBudgetLines(db, orgId, Number(version.id)), readMarkRows(db, orgId, found.workId, Number(version.id)), readSettingRows(db, orgId, found.workId, Number(version.id)), loadRevisions(db, orgId, found.workId)]);
    const marks = [...effectiveMarks(markRows)].map(([key, mark]) => { const [categoryCode, lineNo] = key.split('\u0001'); return {categoryCode, lineNo: Number(lineNo), ...mark}; });
    const settings = effectiveSettings(settingRows);
    const base = settings.baseRevisionId == null ? null : revisions.find((r) => r.id === settings.baseRevisionId) ?? null;
    return c.json({ok: true, work: {id: found.workId, title: found.work.title}, budgetVersion: versionView(version), versions: found.versions.map(versionView),
      lines: lines.map(lineView), marks, settings: {baseRevisionNo: base ? base.revisionNo : null, dayMinutes: settings.dayMinutes},
      revisions: revisions.map((r) => ({revisionNo: r.revisionNo, label: r.label, sceneCount: r.scenes.length})), canEdit: found.access.registrar});
  });

  app.post('/api/production/works/:workId/outlook-marks', async (c) => {
    const found = await outlookFor(c, {write: true});
    if (found.error) return found.error;
    const raw = await body(c);
    const versionNo = positiveNumber(raw?.budgetVersionNo);
    const version = pickVersion(found.versions, versionNo ?? -1);
    if (!version) return versionNo == null ? problemsResponse(bad, c, [{where: 'budgetVersionNo', message: '予算書の版の番号を確かめてください'}]) : bad(c, '予算書の版が見つかりません', 404);
    const lines = await readBudgetLines(db, found.identity.org_id, Number(version.id));
    const {input, problems} = normalizeMarksInput(raw, new Set(lines.map((l) => `${l.category_code}\u0001${Number(l.line_no)}`)));
    if (problems.length) return problemsResponse(bad, c, problems);
    try {
      const count = await addMarks(db, {orgId: found.identity.org_id, actorId: found.identity.user_id, workId: found.workId, budgetVersionId: Number(version.id), marks: input.marks});
      return c.json({ok: true, count}, 201);
    } catch (err) {
      if (isDbConflict(err)) return bad(c, 'ほかの画面で印が付けられました。開き直して、もう一度付けてください', 409, undefined, err);
      throw err;
    }
  });

  app.post('/api/production/works/:workId/outlook-settings', async (c) => {
    const found = await outlookFor(c, {write: true});
    if (found.error) return found.error;
    const {input, problems} = normalizeSettingInput(await body(c));
    if (problems.length) return problemsResponse(bad, c, problems);
    const version = pickVersion(found.versions, input.budgetVersionNo);
    if (!version) return bad(c, '予算書の版が見つかりません', 404);
    let baseRevisionId = null;
    if (input.baseRevisionNo != null) {
      const base = (await loadRevisions(db, found.identity.org_id, found.workId)).find((r) => r.revisionNo === input.baseRevisionNo);
      if (!base) return problemsResponse(bad, c, [{where: 'baseRevisionNo', message: '基準稿が、この作品の稿にありません'}]);
      baseRevisionId = base.id;
    }
    try {
      const id = await addSetting(db, {orgId: found.identity.org_id, actorId: found.identity.user_id, workId: found.workId, budgetVersionId: Number(version.id), baseRevisionId, dayMinutes: input.dayMinutes});
      return c.json({ok: true, id}, 201);
    } catch (err) {
      if (isDbConflict(err)) return bad(c, 'ほかの画面で設定が変わりました。開き直して、もう一度入れてください', 409, undefined, err);
      throw err;
    }
  });
}
