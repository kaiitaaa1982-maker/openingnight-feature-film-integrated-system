// 日程案の未割当（撮影日に入らなかったシーン）の一覧の受け口（FR-PROD-SCHED-025）。
// - GET /api/workflow/unassigned-scenes?workId=  作品の未割当のシーンを、S#・場所・理由つきで返す（制作の香盤が出す）
// - POST /api/workflow/unassigned-scenes/assign  {dayId, version, sceneIds}  未割当のシーンを、登録済みの撮影日の最後に足す（FR-PROD-SCHED-094）
import {productionWork} from '../../workflow.mjs';
import {assignInputErrors, unassignedIssues} from './unassigned-model.mjs';
import {appendScenesToDay, readAssignableScenes, readCommittedUnassignedScenes, readShootingDay} from './unassigned-store.mjs';
import {isDbConflict} from '../../data-platform/db-errors.mjs';

const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);

export function registerUnassignedRoutes(app, {db, bad, body, permittedProjects}) {
  if (!app || !db || typeof bad !== 'function' || typeof body !== 'function' || typeof permittedProjects !== 'function') throw new Error('unassigned routes require app, db, bad, body and permittedProjects');
  app.get('/api/workflow/unassigned-scenes', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.query('workId'));
    if (!workId) return bad(c, '作品の番号を確かめてください', 400);
    if (!await productionWork(db, permittedProjects, identity, workId)) return bad(c, '作品への権限がありません', 403);
    const issues = unassignedIssues(await readCommittedUnassignedScenes(db, identity.org_id, workId));
    return c.json({ok: true, count: issues.length, issues});
  });

  app.post('/api/workflow/unassigned-scenes/assign', async (c) => {
    const identity = c.get('identity');
    let input;
    try { input = await body(c); } catch (error) { return bad(c, error.message, 400, undefined, error); }
    const unknown = assignInputErrors(input);
    if (unknown.length) return bad(c, unknown.map((e) => `${e.field}: ${e.message}`).join(' ／ '), 400, {errors: unknown});
    const dayId = positiveId(input?.dayId);
    const version = positiveId(input?.version);
    const raw = Array.isArray(input?.sceneIds) ? input.sceneIds : null;
    const sceneIds = raw ? [...new Set(raw.map(positiveId))] : [];
    if (!dayId || !version) return bad(c, '撮影日の番号と、開いている撮影日の版（version）を送ってください', 400);
    if (!raw || !raw.length || raw.length > 50 || sceneIds.some((id) => !id)) return bad(c, '足すシーンを1〜50件、番号で送ってください', 400);
    const day = await readShootingDay(db, identity.org_id, dayId);
    if (!day || !await productionWork(db, permittedProjects, identity, day.work_id)) return bad(c, '撮影日への権限がありません', 403);
    if (Number(day.version) !== version) return bad(c, 'ほかの画面で撮影日が更新されました。再読込してください', 409);
    const scenes = await readAssignableScenes(db, identity.org_id, day.work_id, sceneIds);
    if (scenes.length !== sceneIds.length) return bad(c, '撮影日に入れられないシーンがあります（別の作品・撮影済み・もうどこかの撮影日に入っている）。再読込してください', 409);
    try {
      const done = await appendScenesToDay(db, {orgId: identity.org_id, userId: identity.user_id, day, expectedVersion: version, scenes});
      return c.json({ok: true, dayId, version: done.version, added: scenes.map((scene) => scene.scene_no),
        message: `${day.shoot_date} に S#${scenes.map((scene) => scene.scene_no).join('、S#')} を足しました`}, 201);
    } catch (error) {
      if (isDbConflict(error)) return bad(c, 'ほかの画面で撮影日か割当が更新されました。再読込してください', 409, undefined, error);
      throw error;
    }
  });
}
