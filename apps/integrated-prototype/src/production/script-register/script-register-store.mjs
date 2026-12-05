// 台本の「まず登録」（日程を入れずに、シーン・役・出演・予定尺・頁を香盤へ入れる）の DB の読み書き。
// 表は台本の取込と同じ（workflow_script_reviews・workflow_schedule_previews・workflow_script_commits と、scenes・制作の表）。
// 日程を入れない登録も、確定の記録は1つの原本に1つ（workflow_script_commits の UNIQUE(org_id,artifact_id)）で、日程案の控えは
// 撮影日を持たない「登録のみ」の控えを使い済みとして1行残す（確定記録とシーンを結ぶトリガーが、その控えから撮影日を探して0件になる）。
// 全部を1回の batch で書き、途中で失敗したら何も残さない。
import {productionCommitStatements} from '../../production.mjs';

export const readScriptArtifact = (db, orgId, artifactId) =>
  db.get("SELECT * FROM workflow_raw_artifacts WHERE org_id=? AND id=? AND kind='script'", [orgId, artifactId]);

export const readArtifactCommit = (db, orgId, artifactId) =>
  db.get('SELECT id FROM workflow_script_commits WHERE org_id=? AND artifact_id=?', [orgId, artifactId]);

export async function readTakenSceneNos(db, orgId, workId) {
  return new Set((await db.all('SELECT scene_no FROM scenes WHERE org_id=? AND work_id=?', [orgId, workId])).map((row) => row.scene_no));
}

// 同じ中身の確認済みの版（あれば、いまの最新かどうかも）
export const readReviewByHash = (db, orgId, artifactId, reviewHash) => db.get(
  'SELECT r.id,r.version_no,(SELECT MAX(x.id) FROM workflow_script_reviews x WHERE x.org_id=r.org_id AND x.artifact_id=r.artifact_id) AS latest_id FROM workflow_script_reviews r WHERE r.org_id=? AND r.artifact_id=? AND r.review_hash=?',
  [orgId, artifactId, reviewHash]);

// 新しい行の番号（台本の取込の確定と同じく、最大の番号＋1 を読んでから入れる。取り合いは一意の制約と止め札が断る）
export async function readNextIds(db, orgId, artifactId) {
  const [review, version, scene, commit] = await Promise.all([
    db.get('SELECT COALESCE(MAX(id),0)+1 AS n FROM workflow_script_reviews'),
    db.get('SELECT COALESCE(MAX(version_no),0)+1 AS n FROM workflow_script_reviews WHERE org_id=? AND artifact_id=?', [orgId, artifactId]),
    db.get('SELECT COALESCE(MAX(id),0)+1 AS n FROM scenes'),
    db.get('SELECT COALESCE(MAX(id),0)+1 AS n FROM workflow_script_commits'),
  ]);
  return {reviewId: Number(review.n), versionNo: Number(version.n), sceneStart: Number(scene.n), commitId: Number(commit.n)};
}

// 登録の batch。review は {id, versionNo, isNew, hash}、record は控えに残す中身（日程なし・未確認の印の数）
export async function registerScript(db, {orgId, userId, artifact, scenes, review, ids, token, record, recordHash, expiresAt, unchecked}) {
  const sceneIds = new Map(scenes.map((scene, index) => [scene.sceneNo, ids.sceneStart + index]));
  const statements = [
    // 止め札: もう確定があるか、確かめたあとに新しい確認済みの版が入っていたら、何も書かない
    {sql: 'INSERT INTO transaction_guards(value) SELECT 0 WHERE EXISTS(SELECT 1 FROM workflow_script_commits WHERE org_id=? AND artifact_id=?) OR EXISTS(SELECT 1 FROM workflow_script_reviews WHERE org_id=? AND artifact_id=? AND id>?)',
      params: [orgId, artifact.id, orgId, artifact.id, review.isNew ? ids.reviewId - 1 : review.id]},
  ];
  if (review.isNew) {
    statements.push({sql: 'INSERT INTO workflow_script_reviews(id,org_id,artifact_id,work_id,version_no,scenes_json,review_hash,reviewed_by) VALUES(?,?,?,?,?,?,?,?)',
      params: [review.id, orgId, artifact.id, artifact.work_id, review.versionNo, JSON.stringify(scenes), review.hash, userId]});
  }
  statements.push({sql: 'INSERT INTO workflow_schedule_previews(token,org_id,artifact_id,review_id,work_id,user_id,input_json,input_hash,proposal_json,proposal_hash,consumed,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,1,?)',
    params: [token, orgId, artifact.id, review.id, artifact.work_id, userId, JSON.stringify(record.input), recordHash.input, JSON.stringify(record.proposal), recordHash.proposal, expiresAt]});
  scenes.forEach((scene, index) => statements.push({sql: 'INSERT INTO scenes(id,org_id,project_id,work_id,scene_no,day_night,location,synopsis,status) VALUES(?,?,?,?,?,?,?,?,?)',
    params: [ids.sceneStart + index, orgId, artifact.project_id, artifact.work_id, scene.sceneNo, scene.dayNight, scene.location || null, scene.synopsis, 'draft']}));
  statements.push(...productionCommitStatements(orgId, artifact.work_id, scenes, sceneIds));
  statements.push(
    {sql: 'INSERT INTO workflow_script_commits(id,org_id,artifact_id,review_id,work_id,preview_token,proposal_hash,committed_by) VALUES(?,?,?,?,?,?,?,?)',
      params: [ids.commitId, orgId, artifact.id, review.id, artifact.work_id, token, recordHash.proposal, userId]},
    {sql: 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,version_hash,detail_json) VALUES(?,?,?,?,?,?,?)',
      params: [orgId, userId, 'create', 'workflow_script_commit', String(ids.commitId), recordHash.proposal,
        JSON.stringify({artifactId: artifact.id, reviewId: review.id, sceneCount: scenes.length, dayCount: 0, registerOnly: true, uncheckedCount: unchecked})]},
  );
  await db.batch(statements);
  return {commitId: ids.commitId};
}

// いまの確認済みの版（登録のあとに印を確かめた版も含めて、いちばん新しいもの）
export const readLatestReview = (db, orgId, artifactId) => db.get(
  'SELECT id,version_no,scenes_json FROM workflow_script_reviews WHERE org_id=? AND artifact_id=? ORDER BY version_no DESC LIMIT 1', [orgId, artifactId]);

// 登録のあとに印を確かめた版を足す。読んだ版より新しい版が入っていたら何も書かない（止め札）。監査の記録に数を残す
export async function addMarksReview(db, {orgId, userId, artifact, baseReviewId, review, scenes, commitId, checkedCount, remainingCount}) {
  await db.batch([
    {sql: 'INSERT INTO transaction_guards(value) SELECT 0 WHERE EXISTS(SELECT 1 FROM workflow_script_reviews WHERE org_id=? AND artifact_id=? AND id>?)',
      params: [orgId, artifact.id, baseReviewId]},
    {sql: 'INSERT INTO workflow_script_reviews(id,org_id,artifact_id,work_id,version_no,scenes_json,review_hash,reviewed_by) VALUES(?,?,?,?,?,?,?,?)',
      params: [review.id, orgId, artifact.id, artifact.work_id, review.versionNo, JSON.stringify(scenes), review.hash, userId]},
    {sql: 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,version_hash,detail_json) VALUES(?,?,?,?,?,?,?)',
      params: [orgId, userId, 'create', 'workflow_script_review', String(review.id), review.hash,
        JSON.stringify({artifactId: artifact.id, commitId, baseReviewId, marksAfterRegister: true, checkedCount, remainingCount})]},
  ]);
}

// 登録済みの台本ごとに、いちばん新しい確認済みの版と読み取り（残った印を数える元。workId を渡せばその作品だけ）
export function readRegisteredScripts(db, orgId, workId = null) {
  return db.all(`SELECT a.id,a.work_id,a.file_name,a.extraction_json,r.scenes_json FROM workflow_raw_artifacts a
    JOIN workflow_script_commits c ON c.org_id=a.org_id AND c.artifact_id=a.id
    JOIN workflow_script_reviews r ON r.org_id=a.org_id AND r.artifact_id=a.id
      AND r.version_no=(SELECT MAX(x.version_no) FROM workflow_script_reviews x WHERE x.org_id=a.org_id AND x.artifact_id=a.id)
    WHERE a.org_id=? AND a.kind='script'${workId == null ? '' : ' AND a.work_id=?'} ORDER BY a.work_id,a.id`, workId == null ? [orgId] : [orgId, workId]);
}
