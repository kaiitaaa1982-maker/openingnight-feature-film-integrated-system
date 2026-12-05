// 台本の稿・ロケ香盤・稿の差分・S# の結びの受け口（要件 docs/requirements/production/line-producer-outlook.md の FR-PROD-LPO-001〜004・010〜013・020〜022）。
// - GET  /api/production/works/:workId/script-revisions                                 稿の一覧
// - POST /api/production/works/:workId/script-revisions/check                           稿の本文を検査するだけ（何も書かない）
// - POST /api/production/works/:workId/script-revisions                                 稿を登録する（追記だけ）
// - GET  /api/production/works/:workId/script-revisions/:revisionNo/sheet?dayMinutes=   ロケ香盤の1枚
// - GET  /api/production/works/:workId/script-revisions/:revisionNo/diff?from=          前の稿との差分
// - POST /api/production/works/:workId/script-revisions/:revisionNo/scene-matches       S# の結び {sceneNo, prevSceneNo|null}
// 見える範囲は制作と同じ。登録・結びは、管理者と、その作品でラインプロデューサー・制作部・プロデューサーの役目を持つ人だけ（AI のサービストークンは書けない）。
import {unknownFieldErrors} from '../../core/request-fields.mjs';
import {isDbConflict} from '../../data-platform/db-errors.mjs';
import {computeDrivers} from './drivers-model.mjs';
import {createLineProducerAccess} from './line-producer-access.mjs';
import {buildRevisionSheet, loadRevisions} from './line-producer-flow.mjs';
import {addMatch, addRevision, readMatchRows, readRevisionRows, readSourceDocument} from './line-producer-store.mjs';
import {diffRevisions, matchDisplaces} from './revision-diff-model.mjs';
import {normalizeRevisionInput, revisionView} from './revision-model.mjs';
import {positiveId, problemsResponse, readDayMinutes} from './route-helpers.mjs';

const FORBIDDEN = 'この作品への権限がありません';
const NOT_REGISTRAR = '稿を登録できるのは、管理者か、この作品でラインプロデューサー・制作部・プロデューサーの役目を持つ人です';

export function registerRevisionRoutes(app, {db, bad, body, permittedProjects, today}) {
  const {accessFor} = createLineProducerAccess({db, permittedProjects});

  async function workFor(c, {write = false} = {}) {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId'));
    if (!workId) return {error: bad(c, '作品の番号を確かめてください', 400)};
    const access = await accessFor(identity, workId);
    if (!access.visible) return {error: bad(c, FORBIDDEN, 403)};
    if (write && !access.registrar) return {error: bad(c, NOT_REGISTRAR, 403)};
    return {identity, workId, access, work: access.work};
  }

  async function revisionFor(c, found, raw) {
    const revisionNo = positiveId(raw);
    if (!revisionNo) return {error: bad(c, '稿の番号を確かめてください', 400)};
    const revisions = await loadRevisions(db, found.identity.org_id, found.workId);
    const revision = revisions.find((r) => r.revisionNo === revisionNo);
    if (!revision) return {error: bad(c, '稿が見つかりません', 404)};
    return {revisions, revision};
  }

  app.get('/api/production/works/:workId/script-revisions', async (c) => {
    const found = await workFor(c);
    if (found.error) return found.error;
    const rows = await readRevisionRows(db, found.identity.org_id, found.workId);
    return c.json({ok: true, work: {id: found.workId, title: found.work.title}, revisions: rows.map((row) => revisionView(row)), canRegister: found.access.registrar});
  });

  async function readInput(c, found) {
    const {revision, problems} = normalizeRevisionInput(await body(c));
    if (problems.length) return {error: problemsResponse(bad, c, problems)};
    if (revision.sourceDocumentId != null && !(await readSourceDocument(db, found.identity.org_id, revision.sourceDocumentId))) {
      return {error: problemsResponse(bad, c, [{where: 'sourceDocumentId', message: '原本が見つかりません'}])};
    }
    return {revision};
  }

  app.post('/api/production/works/:workId/script-revisions/check', async (c) => {
    const found = await workFor(c, {write: true});
    if (found.error) return found.error;
    const read = await readInput(c, found);
    if (read.error) return read.error;
    const scenes = read.revision.scenes.map((s, i) => ({...s, ord: i + 1}));
    const d = computeDrivers({scenes, props: [], estimate: null});
    const roles = new Set(scenes.flatMap((s) => s.cast));
    return c.json({ok: true, problems: [], summary: {
      sceneCount: scenes.length, roleCount: roles.size, locationCount: d.location_count.value, nightScenes: d.night_scenes.value, totalMinutes: d.total_minutes.value,
      scenesWithoutMinutes: scenes.filter((s) => s.estimatedMinutes == null).length, scenesWithoutLocation: scenes.filter((s) => s.location == null).length, scenesWithoutDayNight: scenes.filter((s) => s.dayNight == null).length,
      scenesWithoutCast: scenes.filter((s) => s.cast.length === 0).length}});
  });

  app.post('/api/production/works/:workId/script-revisions', async (c) => {
    const found = await workFor(c, {write: true});
    if (found.error) return found.error;
    const read = await readInput(c, found);
    if (read.error) return read.error;
    const last = (await readRevisionRows(db, found.identity.org_id, found.workId)).at(-1);
    const revisionNo = last ? Number(last.revision_no) + 1 : 1;
    try {
      const id = await addRevision(db, {orgId: found.identity.org_id, actorId: found.identity.user_id, workId: found.workId, revisionNo, revision: read.revision});
      return c.json({ok: true, id, revisionNo, sceneCount: read.revision.scenes.length}, 201);
    } catch (err) {
      if (isDbConflict(err)) return bad(c, 'ほかの画面で稿が登録されました。開き直して、もう一度登録してください', 409, undefined, err);
      throw err;
    }
  });

  app.get('/api/production/works/:workId/script-revisions/:revisionNo/sheet', async (c) => {
    const found = await workFor(c);
    if (found.error) return found.error;
    const dayMinutes = readDayMinutes(c.req.query('dayMinutes'));
    if (dayMinutes === undefined) return bad(c, '1日の撮影分は30〜1440の整数（分）で指定してください', 400);
    const target = await revisionFor(c, found, c.req.param('revisionNo'));
    if (target.error) return target.error;
    const {estimate, ...sheet} = await buildRevisionSheet({db, orgId: found.identity.org_id, workId: found.workId, revision: target.revision, dayMinutes, today: today()});
    const {scenes, ...head} = target.revision;
    return c.json({ok: true, work: {id: found.workId, title: found.work.title}, revision: {...head, sceneCount: scenes.length}, dayMinutes, sheet, estimate});
  });

  app.get('/api/production/works/:workId/script-revisions/:revisionNo/diff', async (c) => {
    const found = await workFor(c);
    if (found.error) return found.error;
    const target = await revisionFor(c, found, c.req.param('revisionNo'));
    if (target.error) return target.error;
    const fromNo = c.req.query('from') == null ? target.revision.revisionNo - 1 : positiveId(c.req.query('from'));
    const from = target.revisions.find((r) => r.revisionNo === fromNo);
    if (!from || from.revisionNo >= target.revision.revisionNo) return bad(c, '比べる前の稿が見つかりません（前の稿より後の稿を選んでください）', 400);
    const matches = await readMatchRows(db, found.identity.org_id, found.workId);
    const diff = diffRevisions({revisions: target.revisions, matches, fromId: from.id, toId: target.revision.id});
    return c.json({ok: true, revision: {revisionNo: target.revision.revisionNo, label: target.revision.label}, from: {revisionNo: from.revisionNo, label: from.label}, diff, canMatch: found.access.registrar});
  });

  app.post('/api/production/works/:workId/script-revisions/:revisionNo/scene-matches', async (c) => {
    const found = await workFor(c, {write: true});
    if (found.error) return found.error;
    const target = await revisionFor(c, found, c.req.param('revisionNo'));
    if (target.error) return target.error;
    const index = target.revisions.indexOf(target.revision);
    if (index === 0) return bad(c, '最初の稿には、結ぶ前の稿がありません', 400);
    const previous = target.revisions[index - 1];
    const raw = await body(c);
    const unknown = unknownFieldErrors(raw, ['sceneNo', 'prevSceneNo']);
    if (unknown.length) return bad(c, `${unknown[0].field}: ${unknown[0].message}`, 400);
    const sceneNo = String(raw?.sceneNo ?? '').normalize('NFKC').trim();
    if (!target.revision.scenes.some((s) => s.sceneNo === sceneNo)) return bad(c, '結ぶシーンが、この稿にありません', 400);
    const prevSceneNo = raw?.prevSceneNo == null || String(raw.prevSceneNo).trim() === '' ? null : String(raw.prevSceneNo).normalize('NFKC').trim();
    if (prevSceneNo != null && !previous.scenes.some((s) => s.sceneNo === prevSceneNo)) return bad(c, '結び先のシーンが、前の稿にありません', 400);
    const matches = await readMatchRows(db, found.identity.org_id, found.workId);
    const next = {id: Number.MAX_SAFE_INTEGER, revision_id: target.revision.id, scene_no: sceneNo, kind: prevSceneNo == null ? 'new' : 'same', prev_revision_id: prevSceneNo == null ? null : previous.id, prev_scene_no: prevSceneNo};
    const displaced = matchDisplaces({revisions: target.revisions.slice(0, index + 1), matches, next});
    if (displaced.length) return bad(c, `その前の稿のシーンは、いま S#${displaced.join('・S#')} が受け継いでいます。先にそちらを結び直すか、新しい場面と決めてから結んでください`, 409, {displaced});
    let id;
    try {
      id = await addMatch(db, {orgId: found.identity.org_id, actorId: found.identity.user_id, workId: found.workId, revisionId: target.revision.id, sceneNo,
        kind: next.kind, prevRevisionId: next.prev_revision_id, prevSceneNo});
    } catch (err) {
      if (isDbConflict(err)) return bad(c, 'ほかの画面で結びが足されました。開き直して、もう一度結んでください', 409, undefined, err);
      throw err;
    }
    return c.json({ok: true, id, kind: next.kind}, 201);
  });
}
