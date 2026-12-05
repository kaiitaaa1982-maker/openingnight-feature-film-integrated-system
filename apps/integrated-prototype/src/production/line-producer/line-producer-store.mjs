// 稿・稿のシーン・S# の結び・予算書の行の印・見通しの設定・進言（移行 20261204T1010_script_revisions の8表）の読み書きと、見通しの材料の読み取り。
// 業務の判断はしない（入力の判定・差分・見通しは *-model.mjs、見える範囲は受け口が決める）。どの文も org_id で絞る。
// 監査の記録には、番号・件数だけを残し、台本の中身・役の名前・金額を残さない。

export const readWork = (db, orgId, workId) => db.get('SELECT id,project_id,title FROM works WHERE org_id=? AND id=?', [orgId, workId]);

export const readRevisionRows = (db, orgId, workId) => db.all(
  'SELECT id,work_id,revision_no,label,received_on,note,source_document_id,scene_count,created_by,created_at FROM script_revisions WHERE org_id=? AND work_id=? ORDER BY revision_no', [orgId, workId]);

// 作品の全稿のシーンと役（差分は間の稿の結びをたどるので、全稿を読む）
export const readSceneRows = (db, orgId, workId) => db.all(
  `SELECT id,revision_id,ord,scene_no,day_night,location,synopsis,estimated_minutes,page_eighths FROM script_revision_scenes WHERE org_id=? AND work_id=? ORDER BY revision_id,ord`, [orgId, workId]);
export const readRoleRows = (db, orgId, workId) => db.all(
  `SELECT r.scene_id,r.revision_id,r.ord,r.role_name FROM script_revision_scene_roles r JOIN script_revisions v ON v.org_id=r.org_id AND v.id=r.revision_id
   WHERE r.org_id=? AND v.work_id=? ORDER BY r.scene_id,r.ord`, [orgId, workId]);

export const readMatchRows = (db, orgId, workId) => db.all(
  'SELECT id,revision_id,scene_no,kind,prev_revision_id,prev_scene_no FROM script_scene_matches WHERE org_id=? AND work_id=? ORDER BY id', [orgId, workId]);

export const readSourceDocument = (db, orgId, documentId) => db.get('SELECT id FROM source_documents WHERE org_id=? AND id=?', [orgId, documentId]);

// 次の ID（同時に書くと主キーが衝突し、受け口は 409 にする）
const nextId = async (db, table) => Number((await db.get(`SELECT COALESCE(MAX(id),0)+1 AS n FROM ${table}`)).n);

const audit = (orgId, actorId, entityType, entityId, detail) => ({
  sql: 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)',
  params: [orgId, actorId, 'create', entityType, String(entityId), JSON.stringify(detail)]});

// 1つの値は D1 の1行の値の上限（128KB）より小さく分ける。日本語は1文字が3バイトなので、文字数でなくバイト数で数える
const CHUNK_BYTES = 60000;
const utf8Bytes = (text) => new TextEncoder().encode(text).length;
function chunked(items) {
  const chunks = [];
  let current = [];
  let size = 2;
  for (const item of items) {
    const length = utf8Bytes(JSON.stringify(item)) + 1;
    if (current.length && size + length > CHUNK_BYTES) { chunks.push(current); current = []; size = 2; }
    current.push(item);
    size += length;
  }
  if (current.length) chunks.push(current);
  return chunks;
}
const v = (name) => `json_extract(j.value,'$.${name}')`;
const n = (name) => `CAST(json_extract(j.value,'$.${name}') AS INTEGER)`;

// 稿の頭・全シーン・役を1回の batch で足す。登録した数と、実際に入った数が違えば batch ごと止める（transaction_guards）
export async function addRevision(db, {orgId, actorId, workId, revisionNo, revision}) {
  const [revisionId, sceneStart, roleStart] = [await nextId(db, 'script_revisions'), await nextId(db, 'script_revision_scenes'), await nextId(db, 'script_revision_scene_roles')];
  const scenes = revision.scenes.map((scene, index) => ({id: sceneStart + index, o: index + 1, no: scene.sceneNo, dn: scene.dayNight, loc: scene.location, syn: scene.synopsis, min: scene.estimatedMinutes, pg: scene.pageEighths}));
  let roleId = roleStart;
  const roles = revision.scenes.flatMap((scene, index) => scene.cast.map((name, castIndex) => ({id: roleId++, s: sceneStart + index, o: castIndex + 1, nm: name})));
  const statements = [
    {sql: `INSERT INTO script_revisions(id,org_id,work_id,revision_no,label,received_on,note,source_document_id,scene_count,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)`,
      params: [revisionId, orgId, workId, revisionNo, revision.label, revision.receivedOn, revision.note, revision.sourceDocumentId, revision.scenes.length, actorId]},
    ...chunked(scenes).map((chunk) => ({
      sql: `INSERT INTO script_revision_scenes(id,org_id,work_id,revision_id,ord,scene_no,day_night,location,synopsis,estimated_minutes,page_eighths)
        SELECT ${n('id')},?,?,?,${n('o')},${v('no')},${v('dn')},${v('loc')},${v('syn')},${n('min')},${n('pg')} FROM json_each(?) j ORDER BY CAST(j.key AS INTEGER)`,
      params: [orgId, workId, revisionId, JSON.stringify(chunk)]})),
    ...chunked(roles).map((chunk) => ({
      sql: `INSERT INTO script_revision_scene_roles(id,org_id,revision_id,scene_id,ord,role_name) SELECT ${n('id')},?,?,${n('s')},${n('o')},${v('nm')} FROM json_each(?) j ORDER BY CAST(j.key AS INTEGER)`,
      params: [orgId, revisionId, JSON.stringify(chunk)]})),
    {sql: `INSERT INTO transaction_guards(value) SELECT 0 WHERE (SELECT COUNT(*) FROM script_revision_scenes WHERE org_id=? AND revision_id=?)<>?
      OR (SELECT COUNT(*) FROM script_revision_scene_roles WHERE org_id=? AND revision_id=?)<>?`, params: [orgId, revisionId, scenes.length, orgId, revisionId, roles.length]},
    audit(orgId, actorId, 'script_revision', revisionId, {workId, revisionNo, scenes: scenes.length, roles: roles.length}),
  ];
  await db.batch(statements);
  return revisionId;
}

export async function addMatch(db, {orgId, actorId, workId, revisionId, sceneNo, kind, prevRevisionId, prevSceneNo}) {
  const id = await nextId(db, 'script_scene_matches');
  await db.batch([
    {sql: 'INSERT INTO script_scene_matches(id,org_id,work_id,revision_id,scene_no,kind,prev_revision_id,prev_scene_no,matched_by) VALUES(?,?,?,?,?,?,?,?,?)',
      params: [id, orgId, workId, revisionId, sceneNo, kind, prevRevisionId, prevSceneNo, actorId]},
    audit(orgId, actorId, 'script_scene_match', id, {workId, revisionId, kind}),
  ]);
  return id;
}

// 小道具: 品目ごとの最新の版（作品の全品目）。シーンの文字・種類・状態・数だけ読む
export const readPropRows = (db, orgId, workId) => db.all(
  `SELECT i.id,v.name,v.kind,v.state,v.quantity,v.scene_label FROM prop_items i
   JOIN prop_item_versions v ON v.org_id=i.org_id AND v.item_id=i.id AND v.version_no=(SELECT MAX(w.version_no) FROM prop_item_versions w WHERE w.org_id=i.org_id AND w.item_id=i.id)
   WHERE i.org_id=? AND i.work_id=? ORDER BY i.id`, [orgId, workId]);

// 日々スケで割り当て済みの撮影日（同じ S# のシーンへの割り当て）
export const readAssignedDates = (db, orgId, workId) => db.all(
  `SELECT s.scene_no,d.id AS day_id,d.shoot_date FROM day_scene_assignments a
   JOIN scenes s ON s.org_id=a.org_id AND s.id=a.scene_id
   JOIN shooting_days d ON d.org_id=a.org_id AND d.id=a.shooting_day_id
   WHERE a.org_id=? AND d.work_id=? AND s.work_id=? ORDER BY d.shoot_date,d.id`, [orgId, workId, workId]);

export const readCharacterRows = (db, orgId, workId) => db.all('SELECT key,name FROM production_characters WHERE org_id=? AND work_id=? ORDER BY name', [orgId, workId]);

export const readMarkRows = (db, orgId, workId, budgetVersionId) => db.all(
  'SELECT id,category_code,line_no,driver,basis FROM budget_driver_marks WHERE org_id=? AND work_id=? AND budget_version_id=? ORDER BY id', [orgId, workId, budgetVersionId]);
export const readSettingRows = (db, orgId, workId, budgetVersionId) => db.all(
  'SELECT id,base_revision_id,day_minutes,set_at FROM budget_outlook_settings WHERE org_id=? AND work_id=? AND budget_version_id=? ORDER BY id', [orgId, workId, budgetVersionId]);

export async function addMarks(db, {orgId, actorId, workId, budgetVersionId, marks}) {
  const start = await nextId(db, 'budget_driver_marks');
  await db.batch([
    ...marks.map((m, index) => ({sql: 'INSERT INTO budget_driver_marks(id,org_id,work_id,budget_version_id,category_code,line_no,driver,basis,marked_by) VALUES(?,?,?,?,?,?,?,?,?)',
      params: [start + index, orgId, workId, budgetVersionId, m.categoryCode, m.lineNo, m.driver, m.basis, actorId]})),
    audit(orgId, actorId, 'budget_driver_marks', start, {workId, budgetVersionId, count: marks.length}),
  ]);
  return marks.length;
}

export async function addSetting(db, {orgId, actorId, workId, budgetVersionId, baseRevisionId, dayMinutes}) {
  const id = await nextId(db, 'budget_outlook_settings');
  await db.batch([
    {sql: 'INSERT INTO budget_outlook_settings(id,org_id,work_id,budget_version_id,base_revision_id,day_minutes,set_by) VALUES(?,?,?,?,?,?,?)',
      params: [id, orgId, workId, budgetVersionId, baseRevisionId, dayMinutes, actorId]},
    audit(orgId, actorId, 'budget_outlook_setting', id, {workId, budgetVersionId}),
  ]);
  return id;
}

export async function addAdvice(db, {orgId, actorId, workId, budgetVersionId, revisionId, baseRevisionId, dayMinutes, signal, incomplete, deltaYen, ideas, body, result}) {
  const id = await nextId(db, 'outlook_advices');
  await db.batch([
    {sql: `INSERT INTO outlook_advices(id,org_id,work_id,budget_version_id,revision_id,base_revision_id,day_minutes,signal,incomplete,delta_yen,ideas_json,body,result_json,created_by)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      params: [id, orgId, workId, budgetVersionId, revisionId, baseRevisionId, dayMinutes, signal, incomplete ? 1 : 0, deltaYen, JSON.stringify(ideas), body, JSON.stringify(result), actorId]},
    audit(orgId, actorId, 'outlook_advice', id, {workId, budgetVersionId, revisionId, signal, ideas: ideas.length}),
  ]);
  return id;
}

export const readAdviceRows = (db, orgId, workId) => db.all(
  `SELECT a.id,a.work_id,a.budget_version_id,a.revision_id,a.base_revision_id,a.day_minutes,a.signal,a.incomplete,a.delta_yen,a.ideas_json,a.created_at,
     r.revision_no,r.label AS revision_label,u.display_name AS author_name
   FROM outlook_advices a LEFT JOIN users u ON u.id=a.created_by LEFT JOIN script_revisions r ON r.org_id=a.org_id AND r.id=a.revision_id
   WHERE a.org_id=? AND a.work_id=? ORDER BY a.id DESC`, [orgId, workId]);
export const readAdviceRow = (db, orgId, workId, adviceId) => db.get(
  `SELECT a.*,u.display_name AS author_name FROM outlook_advices a LEFT JOIN users u ON u.id=a.created_by WHERE a.org_id=? AND a.work_id=? AND a.id=?`, [orgId, workId, adviceId]);
