// 登録したあとに残った印を、あとで確かめる受け口（会社ルートの plans/2026-11-09-script-register-first.md の次の候補の1つ目）。
// - GET /api/workflow/script-marks?workId=  作品の登録済みの台本に残った印の一覧（香盤が出す。FR-PROD-STRUCT-015）
// - POST /api/workflow/scripts/:artifactId/marks  {baseReviewId, checked: [{sceneNo, field}]}
//   登録済みの原本だけ。いまの確認済みの版の値はそのままに、確かめた印だけを足した版を1つ足す（版は追記だけ）。
//   値を直すことはできない（直すのは制作の香盤）。読んだ版より新しい版があれば断る（FR-PROD-STRUCT-013）。
import {normalizeScenes, productionWork} from '../../workflow.mjs';
import {applyCheckedMarks, marksMessage, readCheckedMarks, remainingMarks} from './script-marks-model.mjs';
import {addMarksReview, readArtifactCommit, readLatestReview, readNextIds, readRegisteredScripts, readScriptArtifact} from './script-register-store.mjs';
import {isDbConflict} from '../../data-platform/db-errors.mjs';
import {unknownFieldErrors} from '../../core/request-fields.mjs';

// 本文の知らない欄は黙って捨てず、欄の名前を言って断る（docs/rules/architecture.md「受け口の本文の知らない欄」）
const BODY_FIELDS = ['baseReviewId', 'checked'];
const MARK_FIELDS = ['sceneNo', 'field'];
const unknownMarkFields = (input) => [
  ...unknownFieldErrors(input, BODY_FIELDS),
  ...(Array.isArray(input?.checked) ? input.checked.flatMap((mark, index) => unknownFieldErrors(mark, MARK_FIELDS, {field: `checked[${index}]`})) : []),
];
const unknownFieldsMessage = (errors) => `受け付けない欄があります: ${errors.map((e) => e.field).join('・')}`;

const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);

export function registerScriptMarksRoutes(app, {db, bad, body, canonical, sha256, permittedProjects}) {
  if (!app || !db || typeof bad !== 'function' || typeof body !== 'function' || typeof sha256 !== 'function' || typeof canonical !== 'function' || typeof permittedProjects !== 'function') {
    throw new Error('script marks routes require app, db, bad, body, canonical, sha256 and permittedProjects');
  }

  app.get('/api/workflow/script-marks', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.query('workId'));
    if (!workId) return bad(c, '作品の番号を確かめてください', 400);
    if (!await productionWork(db, permittedProjects, identity, workId)) return bad(c, '作品への権限がありません', 403);
    const marks = remainingMarks(await readRegisteredScripts(db, identity.org_id, workId));
    return c.json({ok: true, count: marks.length, marks});
  });

  app.post('/api/workflow/scripts/:artifactId/marks', async (c) => {
    const identity = c.get('identity');
    const artifactId = positiveId(c.req.param('artifactId'));
    if (!artifactId) return bad(c, '原本の番号を確かめてください', 400);
    let input;
    try { input = await body(c); } catch (error) { return bad(c, error.message, 400, undefined, error); }
    const unknown = unknownMarkFields(input);
    if (unknown.length) return bad(c, unknownFieldsMessage(unknown), 400, unknown);
    const baseReviewId = positiveId(input?.baseReviewId);
    if (!baseReviewId) return bad(c, '開いている確認済みの版の番号（baseReviewId）を送ってください', 400);
    let checked;
    try { checked = readCheckedMarks(input?.checked); } catch (error) { return bad(c, error.message, 400, undefined, error); }
    const artifact = await readScriptArtifact(db, identity.org_id, artifactId);
    if (!artifact || !await productionWork(db, permittedProjects, identity, artifact.work_id)) return bad(c, '台本原本への権限がありません', 403);
    const commit = await readArtifactCommit(db, identity.org_id, artifactId);
    if (!commit) return bad(c, 'まだ登録していない原本です。印はシーンの確認の画面で確かめてください', 409);
    const latest = await readLatestReview(db, identity.org_id, artifactId);
    if (!latest || Number(latest.id) !== baseReviewId) return bad(c, 'ほかの画面で印が確かめられました。原本を開き直して、最新の版を確かめてください', 409);
    const extraction = JSON.parse(artifact.extraction_json || '{}');
    let next;
    try {
      const applied = applyCheckedMarks(JSON.parse(latest.scenes_json), extraction, checked);
      next = {scenes: normalizeScenes(applied.scenes), remaining: applied.remaining};
    } catch (error) { return bad(c, error.message, 400, undefined, error); }
    const ids = await readNextIds(db, identity.org_id, artifactId);
    const review = {id: ids.reviewId, versionNo: ids.versionNo, hash: await sha256(canonical({artifactId, rawHash: artifact.raw_sha256, scenes: next.scenes}))};
    try {
      await addMarksReview(db, {orgId: identity.org_id, userId: identity.user_id, artifact, baseReviewId, review, scenes: next.scenes,
        commitId: Number(commit.id), checkedCount: checked.length, remainingCount: next.remaining.length});
    } catch (error) {
      if (isDbConflict(error)) return bad(c, 'ほかの画面で印が確かめられました。原本を開き直して、最新の版を確かめてください', 409, undefined, error);
      throw error;
    }
    return c.json({ok: true, reviewId: review.id, versionNo: review.versionNo, checkedCount: checked.length, remaining: next.remaining,
      message: marksMessage({checkedCount: checked.length, remaining: next.remaining})}, 201);
  });
}
