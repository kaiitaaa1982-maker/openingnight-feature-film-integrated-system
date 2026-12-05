// 作品ごとの役目の受け口（要件 schedule-commit.md の FR-PROD-SCHED-062・063。会社ルートの plans/2026-11-11-cast-list.md の PR-A）。
// - GET  /api/production/works/:workId/roles            いまの役目の一覧（作品の案件に入っている人が見られる）。管理者には付けられる相手の一覧も返す
// - POST /api/production/works/:workId/roles            {userId, roleCode, seat?, reason?}  役目を付ける（管理者だけ。相手はその作品の案件に入っている人か管理者）
// - POST /api/production/work-roles/:grantId/end        {reason?}  役目を外す（管理者だけ。元の付与の行を指す終了の行を足す）
import {productionWork} from '../../workflow.mjs';
import {activeRoles, normalizeEndInput, normalizeGrantInput, ROLE_CODES, SEAT_LABELS} from './work-roles-model.mjs';
import {addRoleRow, readAssignableMembers, readGrant, readWork, readWorkRoleRows} from './work-roles-store.mjs';
import {dbErrorKind, isDbConflict} from '../../data-platform/db-errors.mjs';

const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);

export function registerWorkRoleRoutes(app, {db, bad, body, nowIso, permittedProjects}) {
  if (!app || !db || typeof bad !== 'function' || typeof body !== 'function' || typeof nowIso !== 'function' || typeof permittedProjects !== 'function') {
    throw new Error('work role routes require app, db, bad, body, nowIso and permittedProjects');
  }

  async function workFor(c, raw) {
    const identity = c.get('identity');
    const workId = positiveId(raw);
    if (!workId) return {error: bad(c, '作品の番号を確かめてください', 400)};
    const work = await readWork(db, identity.org_id, workId);
    if (!work || !await productionWork(db, permittedProjects, identity, workId)) return {error: bad(c, '作品への権限がありません', 403)};
    return {identity, work};
  }

  app.get('/api/production/works/:workId/roles', async (c) => {
    const {identity, work, error} = await workFor(c, c.req.param('workId'));
    if (error) return error;
    const roles = activeRoles(await readWorkRoleRows(db, identity.org_id, work.id));
    const canEdit = identity.role === 'admin';
    const members = canEdit ? (await readAssignableMembers(db, identity.org_id, work.project_id, nowIso())).map((m) => ({id: Number(m.id), name: m.display_name, orgRole: m.role})) : [];
    return c.json({ok: true, workId: work.id, roles, canEdit, members, codes: ROLE_CODES, seats: SEAT_LABELS});
  });

  app.post('/api/production/works/:workId/roles', async (c) => {
    const {identity, work, error} = await workFor(c, c.req.param('workId'));
    if (error) return error;
    if (identity.role !== 'admin') return bad(c, '役目を付けられるのは管理者だけです', 403);
    let grant;
    try { grant = normalizeGrantInput(await body(c)); } catch (err) { return bad(c, err.message, 400, undefined, err); }
    const members = await readAssignableMembers(db, identity.org_id, work.project_id, nowIso());
    if (!members.some((m) => Number(m.id) === grant.userId)) return bad(c, 'この作品の案件に入っている人（か管理者）にだけ役目を付けられます', 409);
    try {
      const id = await addRoleRow(db, {orgId: identity.org_id, workId: work.id, actorId: identity.user_id, row: {...grant, kind: 'grant'}});
      return c.json({ok: true, id}, 201);
    } catch (err) {
      if (dbErrorKind(err) === 'raise' || isDbConflict(err)) return bad(c, 'この人にはこの役目がもう付いています。外してから付け直してください', 409, undefined, err);
      throw err;
    }
  });

  app.post('/api/production/work-roles/:grantId/end', async (c) => {
    const identity = c.get('identity');
    const grantId = positiveId(c.req.param('grantId'));
    if (!grantId) return bad(c, '役目の番号を確かめてください', 400);
    const grant = await readGrant(db, identity.org_id, grantId);
    if (!grant || grant.kind !== 'grant' || !await productionWork(db, permittedProjects, identity, grant.work_id)) return bad(c, '役目への権限がありません', 403);
    if (identity.role !== 'admin') return bad(c, '役目を外せるのは管理者だけです', 403);
    if (grant.ended_by != null) return bad(c, 'この役目はもう外れています', 409);
    let input;
    try { input = normalizeEndInput(await body(c)); } catch (err) { return bad(c, err.message, 400, undefined, err); }
    try {
      const id = await addRoleRow(db, {orgId: identity.org_id, workId: grant.work_id, actorId: identity.user_id,
        row: {kind: 'end', userId: Number(grant.user_id), roleCode: grant.role_code, endsGrantId: grantId, reason: input.reason}});
      return c.json({ok: true, id}, 201);
    } catch (err) {
      if (isDbConflict(err)) return bad(c, 'ほかの画面で、この役目はもう外れています', 409, undefined, err);
      throw err;
    }
  });
}
