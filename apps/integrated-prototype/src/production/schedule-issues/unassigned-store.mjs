// 日程案の確定で撮影日に入らなかったシーン（未割当）の読み取り（FR-PROD-SCHED-025）。
// 台本の確定で登録したシーンのうち、撮影済みでなく、どの撮影日にも割り当たっていないものを、確定記録が指す日程案の控えと一緒に読む。
// 業務の判断（重大な課題か・理由）はしない。model の unassignedIssues が決める。
export function readCommittedUnassignedScenes(db, orgId, workId = null) {
  return db.all(`SELECT s.id,s.work_id,s.scene_no,s.location,p.proposal_json FROM scenes s
    JOIN workflow_script_commit_scenes cs ON cs.org_id=s.org_id AND cs.scene_id=s.id
    JOIN workflow_script_commits c ON c.org_id=cs.org_id AND c.id=cs.commit_id
    JOIN workflow_schedule_previews p ON p.org_id=c.org_id AND p.token=c.preview_token
    WHERE s.org_id=? AND s.status<>'shot'${workId == null ? '' : ' AND s.work_id=?'}
      AND NOT EXISTS (SELECT 1 FROM day_scene_assignments a WHERE a.org_id=s.org_id AND a.scene_id=s.id)
    ORDER BY s.work_id,s.id`, workId == null ? [orgId] : [orgId, workId]);
}

// 割り当てる先の撮影日と、足すシーン（同じ作品・まだどの撮影日にも入っていない・撮影済みでない）を読む
export const readShootingDay = (db, orgId, dayId) =>
  db.get('SELECT id,work_id,shoot_date,unit,version,(SELECT COALESCE(MAX(a.sequence_order),0) FROM day_scene_assignments a WHERE a.org_id=d.org_id AND a.shooting_day_id=d.id) AS max_order FROM shooting_days d WHERE d.org_id=? AND d.id=?', [orgId, dayId]);

export async function readAssignableScenes(db, orgId, workId, sceneIds) {
  const marks = sceneIds.map(() => '?').join(',');
  return db.all(`SELECT s.id,s.scene_no FROM scenes s WHERE s.org_id=? AND s.work_id=? AND s.id IN (${marks}) AND s.status<>'shot'
    AND NOT EXISTS (SELECT 1 FROM day_scene_assignments a WHERE a.org_id=s.org_id AND a.scene_id=s.id) ORDER BY s.id`, [orgId, workId, ...sceneIds]);
}

// 撮影日の最後にシーンを足す（日程案を通さない人の手の割当。FR-PROD-SCHED-094）。読んだ版の撮影日でなければ、
// あるいは同じシーンがほかの画面で先に割り当てられていたら、何も書かない（止め札）。撮影日の版を1つ上げ、監査の記録に足したシーンを残す
export async function appendScenesToDay(db, {orgId, userId, day, expectedVersion, scenes}) {
  const next = Number((await db.get('SELECT COALESCE(MAX(id),0)+1 AS n FROM day_scene_assignments')).n);
  const marks = scenes.map(() => '?').join(',');
  const statements = [
    {sql: 'INSERT INTO transaction_guards(value) SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM shooting_days WHERE org_id=? AND id=? AND version=?)', params: [orgId, day.id, expectedVersion]},
    {sql: `INSERT INTO transaction_guards(value) SELECT 0 WHERE EXISTS(SELECT 1 FROM day_scene_assignments WHERE org_id=? AND scene_id IN (${marks}))`, params: [orgId, ...scenes.map((scene) => scene.id)]},
    {sql: 'UPDATE shooting_days SET version=version+1 WHERE org_id=? AND id=? AND version=?', params: [orgId, day.id, expectedVersion]},
  ];
  scenes.forEach((scene, index) => statements.push({sql: 'INSERT INTO day_scene_assignments(id,org_id,work_id,shooting_day_id,scene_id,sequence_order,outcome,notes) VALUES(?,?,?,?,?,?,?,?)',
    params: [next + index, orgId, day.work_id, day.id, scene.id, Number(day.max_order) + index + 1, 'planned', '未割当の課題から足した']}));
  statements.push({sql: 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)',
    params: [orgId, userId, 'update', 'shooting_day', String(day.id), JSON.stringify({appendUnassigned: true, version: expectedVersion + 1, sceneIds: scenes.map((scene) => scene.id)})]});
  await db.batch(statements);
  return {version: expectedVersion + 1};
}
