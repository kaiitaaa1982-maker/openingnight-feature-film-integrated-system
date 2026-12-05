// 作品ごとの役目（移行 20261130T0538_work_roles の work_role_grants）の読み書き。業務の判断はしない（work-roles-model と受け口が決める）。
export const readWork = (db, orgId, workId) => db.get('SELECT id,project_id,title FROM works WHERE org_id=? AND id=?', [orgId, workId]);

export const readWorkRoleRows = (db, orgId, workId) => db.all(
  `SELECT g.id,g.user_id,g.role_code,g.seat,g.kind,g.ends_grant_id,g.reason,g.granted_at,u.display_name FROM work_role_grants g
   JOIN users u ON u.id=g.user_id WHERE g.org_id=? AND g.work_id=? ORDER BY g.id`, [orgId, workId]);

export const readGrant = (db, orgId, grantId) => db.get(
  "SELECT g.id,g.work_id,g.user_id,g.role_code,g.kind,(SELECT e.id FROM work_role_grants e WHERE e.org_id=g.org_id AND e.ends_grant_id=g.id) AS ended_by FROM work_role_grants g WHERE g.org_id=? AND g.id=?",
  [orgId, grantId]);

// 役目を付けられる相手: 組織の有効な所属のうち、管理者か、その作品の案件に期限内の所属がある人（FR-PROD-SCHED-063）
export const readAssignableMembers = (db, orgId, projectId, nowIso) => db.all(
  `SELECT u.id,u.display_name,m.role FROM memberships m JOIN users u ON u.id=m.user_id
   WHERE m.org_id=? AND m.active=1 AND (m.expires_at IS NULL OR m.expires_at>?)
     AND (m.role='admin' OR EXISTS(SELECT 1 FROM project_memberships p WHERE p.org_id=m.org_id AND p.user_id=m.user_id AND p.project_id=? AND (p.expires_at IS NULL OR p.expires_at>?)))
   ORDER BY u.id`, [orgId, nowIso, projectId, nowIso]);

// 付与か終了の行を1つ足し、監査の記録に残す（同じ batch）。重なり・指す先の違いは DB のトリガーが断る
export async function addRoleRow(db, {orgId, workId, actorId, row}) {
  const id = Number((await db.get('SELECT COALESCE(MAX(id),0)+1 AS n FROM work_role_grants')).n);
  await db.batch([
    {sql: 'INSERT INTO work_role_grants(id,org_id,work_id,user_id,role_code,seat,kind,ends_grant_id,reason,granted_by) VALUES(?,?,?,?,?,?,?,?,?,?)',
      params: [id, orgId, workId, row.userId, row.roleCode, row.seat ?? null, row.kind, row.endsGrantId ?? null, row.reason ?? null, actorId]},
    {sql: 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)',
      params: [orgId, actorId, 'create', 'work_role_grant', String(id), JSON.stringify({workId, kind: row.kind, userId: row.userId, roleCode: row.roleCode, seat: row.seat ?? null, endsGrantId: row.endsGrantId ?? null})]},
  ]);
  return id;
}

// 組織のすべての作品の役目の行（ホームの作業キューが、作品ごとに activeRoles へ渡す）
export const readOrgWorkRoleRows = (db, orgId) => db.all(
  `SELECT g.id,g.work_id,g.user_id,g.role_code,g.seat,g.kind,g.ends_grant_id,g.reason,g.granted_at,u.display_name FROM work_role_grants g
   JOIN users u ON u.id=g.user_id WHERE g.org_id=? ORDER BY g.id`, [orgId]);
