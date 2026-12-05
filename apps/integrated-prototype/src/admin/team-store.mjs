// チーム（招待と在籍）の DB の文。要件は docs/requirements/admin/team.md

// 確定した招待を取り消すときの文。その案件の在籍を消し、組織の中で案件の在籍が残らなければ組織の在籍も外す（FR-ADMIN-TEAM-001・002）。
// 管理者の在籍はどちらも触らない
// 期限の切れた案件の在籍は残っていないものとみなす。この招待の案件の在籍が既に無かった人（別の手で外された人）の組織の在籍は触らない
export function revokeAcceptedInvitationStatements({orgId, projectId, email, now, hadProjectMembership = true}) {
  const statements = [
    {sql: "DELETE FROM project_memberships WHERE org_id=? AND project_id=? AND user_id=(SELECT id FROM users WHERE email=?) AND user_id NOT IN(SELECT user_id FROM memberships WHERE org_id=? AND role='admin')", params: [orgId, projectId, email, orgId]},
  ];
  if (hadProjectMembership) statements.push({sql: "UPDATE memberships SET active=0 WHERE org_id=? AND role<>'admin' AND user_id=(SELECT id FROM users WHERE email=?) AND NOT EXISTS(SELECT 1 FROM project_memberships pm WHERE pm.org_id=memberships.org_id AND pm.user_id=memberships.user_id AND (pm.expires_at IS NULL OR pm.expires_at>?))", params: [orgId, email, now]});
  return statements;
}

// 招待の監査の記録。メールは入れず、招待の番号で引く（FR-ADMIN-TEAM-006）
export function invitationAuditStatement({orgId, userId, action, invitationId, detail}) {
  return {sql: 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)', params: [orgId, userId, action, 'invitation', String(invitationId), JSON.stringify(detail)]};
}

// 招待を準備した直後の監査の記録。番号は同じ組織・メール・案件の待ちの招待から引く（待ちは1つまで）
export function invitationCreatedAuditStatement({orgId, userId, email, projectId, detail}) {
  return {sql: "INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) SELECT ?,?,'create','invitation',CAST(id AS TEXT),? FROM invitations WHERE org_id=? AND email=? AND project_id=? AND status='pending'", params: [orgId, userId, JSON.stringify(detail), orgId, email, projectId]};
}

export async function pendingInvitationExists(db, {orgId, email, projectId}) {
  return Boolean(await db.get("SELECT id FROM invitations WHERE org_id=? AND email=? AND project_id=? AND status='pending'", [orgId, email, projectId]));
}

// 同じ組織・メール・案件の招待は、状態ごとに1行まで（表の一意の制約）。
// 状態を移す前に、移った先の状態にある古い行を片づける。経緯は監査の記録（招待の番号）に残る（FR-ADMIN-TEAM-008）
export function clearInvitationSlotStatement({orgId, email, projectId, status, keepId}) {
  return {sql: 'DELETE FROM invitations WHERE org_id=? AND email=? AND project_id=? AND status=? AND id<>?', params: [orgId, email, projectId, status, keepId]};
}

// 確定のときの組織の在籍。有効な在籍の期限は長いほうを残し（期限なしは最も長い）、無効だった在籍は招待の期限で始め直す（FR-ADMIN-TEAM-007）
export function acceptMembershipStatement({orgId, userId, role, expiresAt}) {
  return {sql: 'INSERT INTO memberships(org_id,user_id,role,active,expires_at) VALUES(?,?,?,?,?) ON CONFLICT(org_id,user_id) DO UPDATE SET role=excluded.role,active=1,expires_at=CASE WHEN memberships.active<>1 THEN excluded.expires_at WHEN memberships.expires_at IS NULL OR excluded.expires_at IS NULL THEN NULL WHEN memberships.expires_at>excluded.expires_at THEN memberships.expires_at ELSE excluded.expires_at END', params: [orgId, userId, role, 1, expiresAt]};
}

export async function hasProjectMembership(db, {orgId, projectId, email}) {
  return Boolean(await db.get('SELECT 1 AS present FROM project_memberships WHERE org_id=? AND project_id=? AND user_id=(SELECT id FROM users WHERE email=?)', [orgId, projectId, email]));
}

// 読んだときの状態のままかを確かめる止め。変わっていれば batch 全体が戻る（isGuardViolation で見分ける）
export function invitationStatusGuardStatement({orgId, invitationId, status}) {
  return {sql: 'INSERT INTO transaction_guards(value) SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM invitations WHERE org_id=? AND id=? AND status=?)', params: [orgId, invitationId, status]};
}

// 同じ組織・メール・案件のいちばん新しい招待の番号（準備した直後に、状態が変わっていても引ける）
export async function latestInvitationId(db, {orgId, email, projectId}) {
  return (await db.get('SELECT MAX(id) AS id FROM invitations WHERE org_id=? AND email=? AND project_id=?', [orgId, email, projectId]))?.id;
}

// 確定のときの案件の在籍。既にある在籍の期限は長いほうを残す（期限なしは最も長い）
export function acceptProjectMembershipStatement({orgId, projectId, userId, permission, expiresAt}) {
  return {sql: 'INSERT INTO project_memberships(org_id,project_id,user_id,permission,expires_at) VALUES(?,?,?,?,?) ON CONFLICT(org_id,project_id,user_id) DO UPDATE SET permission=excluded.permission,expires_at=CASE WHEN project_memberships.expires_at IS NULL OR excluded.expires_at IS NULL THEN NULL WHEN project_memberships.expires_at>excluded.expires_at THEN project_memberships.expires_at ELSE excluded.expires_at END', params: [orgId, projectId, userId, permission, expiresAt]};
}
