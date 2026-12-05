// 進言（ラインプロデューサーから企画側のプロデューサーへ）の受け口（要件 FR-PROD-LPO-040〜044）。予算書を読める人だけが見通し・差額を見られる。
// - POST /api/production/works/:workId/advices        進言を固定する {budgetVersionNo, revisionNo, ideas:[{text,touchesContent}], body?}。結果は送られた数を信じず、受け口が計算し直して固定する
// - GET  /api/production/works/:workId/advices        進言の一覧（新しい順。予算書を読めない人には、いつ誰が出したかだけ）
// - GET  /api/production/works/:workId/advices/:id    1件（印刷用の書式 print つき）
// 出せるのは、稿を登録できる人だけ（AI のサービストークンは書けない）。固定した進言は書き換えない。
import {isDbConflict} from '../../data-platform/db-errors.mjs';
import {adviceListView, adviceView, normalizeAdviceInput, SnapshotLimitError, snapshotResult} from './advice-model.mjs';
import {printDocument} from './advice-print-model.mjs';
import {buildBudgetOutlook, loadRevisions} from './line-producer-flow.mjs';
import {addAdvice, readAdviceRow, readAdviceRows} from './line-producer-store.mjs';
import {createOutlookAccess, pickVersion, versionView} from './outlook-routes.mjs';
import {positiveId, problemsResponse} from './route-helpers.mjs';

export function registerAdviceRoutes(app, {db, bad, body, permittedProjects}) {
  const outlookFor = createOutlookAccess({db, bad, permittedProjects});

  app.post('/api/production/works/:workId/advices', async (c) => {
    const found = await outlookFor(c, {write: true});
    if (found.error) return found.error;
    const {advice, problems} = normalizeAdviceInput(await body(c));
    if (problems.length) return problemsResponse(bad, c, problems);
    const version = pickVersion(found.versions, advice.budgetVersionNo);
    if (!version) return problemsResponse(bad, c, [{where: 'budgetVersionNo', message: '予算書の版が見つかりません'}]);
    const revisions = await loadRevisions(db, found.identity.org_id, found.workId);
    const revision = revisions.find((r) => r.revisionNo === advice.revisionNo);
    if (!revision) return problemsResponse(bad, c, [{where: 'revisionNo', message: '稿が見つかりません'}]);
    const orgId = found.identity.org_id;
    const computed = await buildBudgetOutlook({db, orgId, workId: found.workId, version, revision, revisions});
    let result;
    try {
      result = snapshotResult({
        work: {id: found.workId, title: found.work.title},
        revision: {id: revision.id, revisionNo: revision.revisionNo, label: revision.label, receivedOn: revision.receivedOn},
        baseRevision: computed.baseRevision ? {id: computed.baseRevision.id, revisionNo: computed.baseRevision.revisionNo, label: computed.baseRevision.label} : null,
        budgetVersion: versionView(version), dayMinutes: computed.dayMinutes, outlook: computed.outlook, drivers: computed.drivers, effects: computed.effects});
    } catch (err) {
      if (err instanceof SnapshotLimitError) return bad(c, err.message, 413);
      throw err;
    }
    const {outlook} = computed;
    try {
      const id = await addAdvice(db, {orgId, actorId: found.identity.user_id, workId: found.workId, budgetVersionId: Number(version.id), revisionId: revision.id,
        baseRevisionId: computed.baseRevision ? computed.baseRevision.id : null, dayMinutes: computed.dayMinutes, signal: outlook.signal, incomplete: outlook.incomplete,
        deltaYen: outlook.signal === 'unknown' ? null : outlook.totals.deltaYen, ideas: advice.ideas, body: advice.body, result});
      return c.json({ok: true, id, signal: outlook.signal, incomplete: outlook.incomplete}, 201);
    } catch (err) {
      if (isDbConflict(err)) return bad(c, 'ほかの画面で進言が出されました。開き直して、もう一度出してください', 409, undefined, err);
      throw err;
    }
  });

  // 予算書を読めない人には、いつ誰が出したかだけを返す（信号・差額・結果・工夫の案は返さない）
  app.get('/api/production/works/:workId/advices', async (c) => {
    const found = await outlookFor(c, {requireBudget: false});
    if (found.error) return found.error;
    const rows = await readAdviceRows(db, found.identity.org_id, found.workId);
    return c.json({ok: true, work: {id: found.workId, title: found.work.title}, canSeeResult: found.access.budget, canCreate: found.access.registrar && found.access.budget,
      advices: rows.map((row) => adviceListView(row, {showResult: found.access.budget, authorName: row.author_name ?? null}))});
  });

  app.get('/api/production/works/:workId/advices/:adviceId', async (c) => {
    const found = await outlookFor(c, {requireBudget: false});
    if (found.error) return found.error;
    const adviceId = positiveId(c.req.param('adviceId'));
    if (!adviceId) return bad(c, '進言の番号を確かめてください', 400);
    const row = await readAdviceRow(db, found.identity.org_id, found.workId, adviceId);
    if (!row) return bad(c, '進言が見つかりません', 404);
    const view = adviceView(row, {showResult: found.access.budget, authorName: row.author_name ?? null});
    return c.json({ok: true, advice: view, print: found.access.budget ? printDocument(view) : null});
  });
}
