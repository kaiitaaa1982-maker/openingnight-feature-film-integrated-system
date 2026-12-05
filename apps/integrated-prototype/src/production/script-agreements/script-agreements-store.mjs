// 台本の確認版への合意（移行 20261203T0037_script_agreements の script_review_agreements）の読み書きと、確認版の読み取り。
// 業務の判断はしない（そろったか・押せるかは script-agreements-model と受け口が決める）。役目を持つかは DB のトリガーも確かめる。

// 台本の確認版（原本の名前つき）。workId を省くと組織のすべて
export const readScriptReviews = (db, orgId, workId = null) => (workId == null
  ? db.all(`SELECT r.id,r.work_id,r.artifact_id,r.version_no,r.reviewed_at,a.file_name FROM workflow_script_reviews r
     JOIN workflow_raw_artifacts a ON a.org_id=r.org_id AND a.id=r.artifact_id WHERE r.org_id=? AND a.kind='script' ORDER BY r.id`, [orgId])
  : db.all(`SELECT r.id,r.work_id,r.artifact_id,r.version_no,r.reviewed_at,a.file_name FROM workflow_script_reviews r
     JOIN workflow_raw_artifacts a ON a.org_id=r.org_id AND a.id=r.artifact_id WHERE r.org_id=? AND r.work_id=? AND a.kind='script' ORDER BY r.id`, [orgId, workId]));

export const readScriptReview = (db, orgId, reviewId) => db.get(
  `SELECT r.id,r.work_id,r.artifact_id,(SELECT MAX(x.id) FROM workflow_script_reviews x WHERE x.org_id=r.org_id AND x.artifact_id=r.artifact_id) AS latest_id
   FROM workflow_script_reviews r WHERE r.org_id=? AND r.id=?`, [orgId, reviewId]);

export const readAgreementRows = (db, orgId, workId = null) => (workId == null
  ? db.all(`SELECT a.id,a.work_id,a.review_id,a.role_code,a.user_id,a.agreed_at,u.display_name FROM script_review_agreements a
     JOIN users u ON u.id=a.user_id WHERE a.org_id=? ORDER BY a.id`, [orgId])
  : db.all(`SELECT a.id,a.work_id,a.review_id,a.role_code,a.user_id,a.agreed_at,u.display_name FROM script_review_agreements a
     JOIN users u ON u.id=a.user_id WHERE a.org_id=? AND a.work_id=? ORDER BY a.id`, [orgId, workId]));

// 合意を1行足し、監査の記録に残す（同じ batch）。役目が無い・二度押しは DB が断る
export async function addAgreement(db, {orgId, actorId, workId, reviewId, roleCode}) {
  const id = Number((await db.get('SELECT COALESCE(MAX(id),0)+1 AS n FROM script_review_agreements')).n);
  await db.batch([
    {sql: 'INSERT INTO script_review_agreements(id,org_id,work_id,review_id,role_code,user_id) VALUES(?,?,?,?,?,?)', params: [id, orgId, workId, reviewId, roleCode, actorId]},
    {sql: 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)',
      params: [orgId, actorId, 'create', 'script_review_agreement', String(id), JSON.stringify({workId, reviewId, roleCode})]},
  ]);
  return id;
}
