// 台本の確認版への合意の受け口（要件 schedule-commit.md の FR-PROD-SCHED-065・066）。
// - GET  /api/production/works/:workId/script-agreements   原本ごとの最新の確認版と、役目ごとの合意の状況（作品の案件に入っている人が見られる）
// - POST /api/production/script-reviews/:reviewId/agreements  {roleCode}  呼んだ人が、その役目で合意する（その作品でその役目を持つ人だけ。最新の確認版だけ）
import {productionWork} from '../../workflow.mjs';
import {activeRoles} from '../work-roles/work-roles-model.mjs';
import {readWorkRoleRows} from '../work-roles/work-roles-store.mjs';
import {agreementStatus, latestReviews, normalizeAgreementInput} from './script-agreements-model.mjs';
import {addAgreement, readAgreementRows, readScriptReview, readScriptReviews} from './script-agreements-store.mjs';
import {dbErrorKind, isDbConflict} from '../../data-platform/db-errors.mjs';

const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);

export function registerScriptAgreementRoutes(app, {db, bad, body, permittedProjects}) {
  if (!app || !db || typeof bad !== 'function' || typeof body !== 'function' || typeof permittedProjects !== 'function') {
    throw new Error('script agreement routes require app, db, bad, body and permittedProjects');
  }

  app.get('/api/production/works/:workId/script-agreements', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId'));
    if (!workId) return bad(c, '作品の番号を確かめてください', 400);
    if (!await productionWork(db, permittedProjects, identity, workId)) return bad(c, '作品への権限がありません', 403);
    const [reviews, agreements, roleRows] = await Promise.all([readScriptReviews(db, identity.org_id, workId), readAgreementRows(db, identity.org_id, workId),
      readWorkRoleRows(db, identity.org_id, workId)]);
    const roles = activeRoles(roleRows);
    return c.json({ok: true, workId, reviews: latestReviews(reviews).map((review) => agreementStatus({review, roles, agreements, userId: identity.user_id}))});
  });

  app.post('/api/production/script-reviews/:reviewId/agreements', async (c) => {
    const identity = c.get('identity');
    const reviewId = positiveId(c.req.param('reviewId'));
    if (!reviewId) return bad(c, '確認版の番号を確かめてください', 400);
    const review = await readScriptReview(db, identity.org_id, reviewId);
    if (!review || !await productionWork(db, permittedProjects, identity, Number(review.work_id))) return bad(c, '確認版への権限がありません', 403);
    if (Number(review.latest_id) !== reviewId) return bad(c, 'もっと新しい確認版があります。新しい版に合意してください', 409);
    let input;
    try { input = normalizeAgreementInput(await body(c)); } catch (err) { return bad(c, err.message, 400, undefined, err); }
    const roles = activeRoles(await readWorkRoleRows(db, identity.org_id, Number(review.work_id)));
    if (!roles.some((r) => r.userId === Number(identity.user_id) && r.roleCode === input.roleCode)) return bad(c, 'この作品でその役目を持つ人だけが合意できます', 403);
    try {
      const id = await addAgreement(db, {orgId: identity.org_id, actorId: identity.user_id, workId: Number(review.work_id), reviewId, roleCode: input.roleCode});
      return c.json({ok: true, id}, 201);
    } catch (err) {
      if (dbErrorKind(err) === 'unique' || isDbConflict(err)) return bad(c, 'この役目ではもう合意しています', 409, undefined, err);
      throw err;
    }
  });
}
