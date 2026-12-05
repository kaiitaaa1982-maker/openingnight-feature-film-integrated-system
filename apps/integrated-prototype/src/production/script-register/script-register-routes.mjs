// 台本の「まず登録」の受け口（会社ルートの plans/2026-11-09-script-register-first.md）。
// - POST /api/workflow/scripts/:artifactId/register  {scenes, confirmed: true}
//   確認済みの版を保存し（同じ中身の最新の版があれば使う）、シーン・役・出演・予定尺・頁を香盤へ1回で登録する。撮影日は作らない。
//   確かめていない印（補った値・読めない値）があっても止めず、数と場所を控え・監査の記録・応答に残す（FR-PROD-STRUCT-011）。
// 権限と止める場合は、台本の取込の確定（src/workflow.mjs の commit）と同じ: 原本と作品の案件への所属、OCR 待ち、確定済み、
// 同じ作品に登録済みの S#、読み取りに無いシーンを指す版、出どころのある原本で結び付きを送らない版。
import {normalizeScenes, productionWork} from '../../workflow.mjs';
import {hasProvenance, uncheckedMarks} from '../script-structuring/script-structuring-model.mjs';
import {registerMessage, registerRecord} from './script-register-model.mjs';
import {readArtifactCommit, readNextIds, readReviewByHash, readScriptArtifact, readTakenSceneNos, registerScript} from './script-register-store.mjs';
import {isDbConflict} from '../../data-platform/db-errors.mjs';

const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);

export function registerScriptRegisterRoutes(app, {db, bad, body, canonical, sha256, nowIso, permittedProjects}) {
  if (!app || !db || typeof bad !== 'function' || typeof body !== 'function' || typeof sha256 !== 'function' || typeof canonical !== 'function' || typeof permittedProjects !== 'function') {
    throw new Error('script register routes require app, db, bad, body, canonical, sha256, nowIso and permittedProjects');
  }

  app.post('/api/workflow/scripts/:artifactId/register', async (c) => {
    const identity = c.get('identity');
    const artifactId = positiveId(c.req.param('artifactId'));
    if (!artifactId) return bad(c, '原本の番号を確かめてください', 400);
    let input;
    try { input = await body(c); } catch (error) { return bad(c, error.message, 400, undefined, error); }
    if (input?.confirmed !== true) return bad(c, '登録のボタンから送ってください（confirmed: true）', 400);
    const artifact = await readScriptArtifact(db, identity.org_id, artifactId);
    if (!artifact || !await productionWork(db, permittedProjects, identity, artifact.work_id)) return bad(c, '台本原本への権限がありません', 403);
    if (await readArtifactCommit(db, identity.org_id, artifactId)) return bad(c, 'この原本は登録済みです。香盤を直すときは制作の香盤で直してください', 409);
    if (artifact.extraction_status === 'ocr_pending') return bad(c, '画像PDFはOCR待ちです。空のシーン一覧として登録できません', 409);
    let scenes;
    try { scenes = normalizeScenes(input.scenes); } catch (error) { return bad(c, error.message, 400, undefined, error); }
    const extraction = JSON.parse(artifact.extraction_json || '{}');
    const known = Array.isArray(extraction.scenes) ? extraction.scenes.length : 0;
    if (scenes.some((x) => Number.isSafeInteger(x.extractionIndex) && x.extractionIndex >= known)) return bad(c, '読み取りに無いシーンを指しています。原本を開き直してください', 400);
    if (hasProvenance(extraction) && scenes.some((x) => !('extractionIndex' in x))) {
      return bad(c, 'この原本には読み取りの出どころがあります。シーンごとに読み取りとの結び付き（extractionIndex。人が足したシーンは null）を送ってください', 400);
    }
    const taken = await readTakenSceneNos(db, identity.org_id, artifact.work_id);
    const clash = scenes.map((x) => x.sceneNo).filter((no) => taken.has(no));
    if (clash.length) {
      return bad(c, `この作品に登録済みのシーン番号があります: ${clash.slice(0, 5).join('、')}${clash.length > 5 ? ` ほか${clash.length - 5}件` : ''}。話数を付けるなど番号を変えてから登録してください`, 409);
    }

    const unchecked = uncheckedMarks(extraction, scenes);
    const reviewHash = await sha256(canonical({artifactId, rawHash: artifact.raw_sha256, scenes}));
    const same = await readReviewByHash(db, identity.org_id, artifactId, reviewHash);
    if (same && Number(same.id) !== Number(same.latest_id)) {
      return bad(c, `同じ内容の確認済みの版（第${same.version_no}版）が前にあります。最新の版と違う値にしてから登録してください`, 409);
    }
    const ids = await readNextIds(db, identity.org_id, artifactId);
    const review = same ? {id: Number(same.id), versionNo: Number(same.version_no), isNew: false, hash: reviewHash}
      : {id: ids.reviewId, versionNo: ids.versionNo, isNew: true, hash: reviewHash};
    const record = registerRecord(scenes, unchecked);
    const recordHash = {input: await sha256(canonical(record.input)), proposal: await sha256(canonical(record.proposal))};
    const token = `register-${crypto.randomUUID()}`;
    try {
      const {commitId} = await registerScript(db, {orgId: identity.org_id, userId: identity.user_id, artifact, scenes, review, ids, token, record, recordHash,
        expiresAt: nowIso(), unchecked: unchecked.length});
      const roleCount = new Set(scenes.flatMap((x) => x.cast)).size;
      return c.json({ok: true, commitId, reviewId: review.id, versionNo: review.versionNo, sceneCount: scenes.length, roleCount, dayCount: 0,
        unchecked, message: registerMessage({sceneCount: scenes.length, roleCount, unchecked})}, 201);
    } catch (error) {
      if (isDbConflict(error)) return bad(c, 'ほかの画面で同じ台本が承認か登録されました。原本を開き直して、最新の状態を確かめてください', 409, undefined, error);
      throw error;
    }
  });
}
