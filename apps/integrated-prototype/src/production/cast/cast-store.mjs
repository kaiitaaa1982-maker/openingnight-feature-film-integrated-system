// キャスト一覧（移行 20261202T0600_cast_members の cast_members・cast_managers・cast_cm_conflicts・cast_role_links）の読み書き。
// 業務の判断はしない（見せる範囲・直せる人は cast-model と受け口が決める）。
// 監査の記録には、直した項目の名前とキャストの ID だけを残し、氏名・連絡先の値は残さない（FR-PROD-CAST-024）。

export const readCastRows = (db, orgId) => db.all(
  `SELECT c.id,c.name,c.name_kana,c.phone,c.email,c.agency_partner_id,c.favorite_food,c.smokes,c.can_smoke_on_screen,c.notes,c.version,p.name AS agency_name
   FROM cast_members c LEFT JOIN partners p ON p.org_id=c.org_id AND p.id=c.agency_partner_id WHERE c.org_id=? ORDER BY c.id`, [orgId]);

export const readCastRow = (db, orgId, castId) => db.get(
  'SELECT id,name,name_kana,phone,email,agency_partner_id,favorite_food,smokes,can_smoke_on_screen,notes,version FROM cast_members WHERE org_id=? AND id=?', [orgId, castId]);

export const readManagerRows = (db, orgId) => db.all('SELECT cast_id,sort_no,name,phone,email FROM cast_managers WHERE org_id=? ORDER BY cast_id,sort_no', [orgId]);

export const readCmConflictRows = (db, orgId) => db.all(
  'SELECT cast_id,sort_no,industry,company,starts_on,ends_on,note FROM cast_cm_conflicts WHERE org_id=? ORDER BY cast_id,sort_no', [orgId]);

export const readLinkRows = (db, orgId) => db.all(
  'SELECT id,work_id,character_key,cast_id,kind,ends_link_id FROM cast_role_links WHERE org_id=? ORDER BY id', [orgId]);

export const readLinkRow = (db, orgId, linkId) => db.get(
  `SELECT l.id,l.work_id,l.character_key,l.cast_id,l.kind,(SELECT u.id FROM cast_role_links u WHERE u.org_id=l.org_id AND u.ends_link_id=l.id) AS ended_by
   FROM cast_role_links l WHERE l.org_id=? AND l.id=?`, [orgId, linkId]);

// 作品の役の名前（結び付きの表示に使う。役の行は制作の表）
export const readCharacterRows = (db, orgId) => db.all('SELECT work_id,key,name FROM production_characters WHERE org_id=? ORDER BY work_id,name', [orgId]);
export const readCharacter = (db, orgId, workId, key) => db.get('SELECT key,name FROM production_characters WHERE org_id=? AND work_id=? AND key=?', [orgId, workId, key]);

export const readWorkRows = (db, orgId) => db.all('SELECT id,project_id,title FROM works WHERE org_id=? ORDER BY id', [orgId]);

export const readPartnerRows = (db, orgId) => db.all('SELECT id,name,kind FROM partners WHERE org_id=? ORDER BY kind,name,id', [orgId]);
export const readPartner = (db, orgId, partnerId) => db.get('SELECT id FROM partners WHERE org_id=? AND id=?', [orgId, partnerId]);

// その人がいま、指定の役目のどれかを持つ作品（作品ごとの役目の表。終了の無い付与の行）
export const readRoleWorkIds = async (db, orgId, userId, codes) => (await db.all(
  `SELECT DISTINCT g.work_id FROM work_role_grants g WHERE g.org_id=? AND g.user_id=? AND g.kind='grant' AND g.role_code IN (${codes.map(() => '?').join(',')})
     AND NOT EXISTS(SELECT 1 FROM work_role_grants e WHERE e.org_id=g.org_id AND e.ends_grant_id=g.id) ORDER BY g.work_id`,
  [orgId, userId, ...codes])).map((row) => Number(row.work_id));

// 作品の役に結んだいまのキャストの名前（制作の画面と日々スケの印刷が読む。FR-PROD-CAST-006）
export const readWorkCastNames = (db, orgId, workId) => db.all(
  `SELECT l.character_key,l.cast_id,c.name AS cast_name FROM cast_role_links l JOIN cast_members c ON c.org_id=l.org_id AND c.id=l.cast_id
   WHERE l.org_id=? AND l.work_id=? AND l.kind='link' AND NOT EXISTS(SELECT 1 FROM cast_role_links u WHERE u.org_id=l.org_id AND u.ends_link_id=l.id)`, [orgId, workId]);

const childStatements = (orgId, castId, input, nextManagerId, nextConflictId) => [
  ...input.managers.map((m, index) => ({sql: 'INSERT INTO cast_managers(id,org_id,cast_id,sort_no,name,phone,email) VALUES(?,?,?,?,?,?,?)',
    params: [nextManagerId + index, orgId, castId, m.sortNo, m.name, m.phone, m.email]})),
  ...input.cmConflicts.map((cm, index) => ({sql: 'INSERT INTO cast_cm_conflicts(id,org_id,cast_id,sort_no,industry,company,starts_on,ends_on,note) VALUES(?,?,?,?,?,?,?,?,?)',
    params: [nextConflictId + index, orgId, castId, cm.sortNo, cm.industry, cm.company, cm.startsOn, cm.endsOn, cm.note]})),
];

const nextIds = async (db) => {
  // 表ごとに1文（次の ID を採るだけの形。test/org-scope-sql.test.mjs の next_id）
  const [c, m, k, l] = await Promise.all([
    db.get('SELECT COALESCE(MAX(id),0)+1 AS n FROM cast_members'),
    db.get('SELECT COALESCE(MAX(id),0)+1 AS n FROM cast_managers'),
    db.get('SELECT COALESCE(MAX(id),0)+1 AS n FROM cast_cm_conflicts'),
    db.get('SELECT COALESCE(MAX(id),0)+1 AS n FROM cast_role_links'),
  ]);
  return {cast: Number(c.n), manager: Number(m.n), conflict: Number(k.n), link: Number(l.n)};
};

const linkStatement = (id, orgId, link, actorId) => ({
  sql: 'INSERT INTO cast_role_links(id,org_id,work_id,character_key,cast_id,kind,ends_link_id,linked_by) VALUES(?,?,?,?,?,?,?,?)',
  params: [id, orgId, link.workId, link.characterKey, link.castId, link.kind, link.endsLinkId ?? null, actorId]});

const audit = (orgId, actorId, action, entityType, entityId, detail) => ({
  sql: 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)',
  params: [orgId, actorId, action, entityType, String(entityId), JSON.stringify(detail)]});

// キャストを1件作る。link を渡すと、同じ batch で役に結ぶ
export async function createCast(db, {orgId, actorId, input, link = null}) {
  const ids = await nextIds(db);
  const statements = [
    {sql: `INSERT INTO cast_members(id,org_id,name,name_kana,phone,email,agency_partner_id,favorite_food,smokes,can_smoke_on_screen,notes,created_by,updated_by)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      params: [ids.cast, orgId, input.name, input.nameKana, input.phone, input.email, input.agencyPartnerId, input.favoriteFood, input.smokes, input.canSmokeOnScreen, input.notes, actorId, actorId]},
    ...childStatements(orgId, ids.cast, input, ids.manager, ids.conflict),
    audit(orgId, actorId, 'create', 'cast_member', ids.cast, {managers: input.managers.length, cmConflicts: input.cmConflicts.length}),
  ];
  if (link) {
    statements.push(linkStatement(ids.link, orgId, {...link, castId: ids.cast, kind: 'link'}, actorId));
    statements.push(audit(orgId, actorId, 'create', 'cast_role_link', ids.link, {workId: link.workId, castId: ids.cast, kind: 'link'}));
  }
  await db.batch(statements);
  return {id: ids.cast, linkId: link ? ids.link : null};
}

// キャストを直す。版が違えば何も書かない（transaction_guards が batch ごと止める）。子の表は入れ直す
export async function updateCast(db, {orgId, actorId, castId, expectedVersion, input, fields}) {
  const ids = await nextIds(db);
  await db.batch([
    {sql: 'INSERT INTO transaction_guards(value) SELECT 0 WHERE ?<>COALESCE((SELECT version FROM cast_members WHERE org_id=? AND id=?),0)', params: [expectedVersion, orgId, castId]},
    {sql: `UPDATE cast_members SET name=?,name_kana=?,phone=?,email=?,agency_partner_id=?,favorite_food=?,smokes=?,can_smoke_on_screen=?,notes=?,
       version=version+1,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE org_id=? AND id=?`,
      params: [input.name, input.nameKana, input.phone, input.email, input.agencyPartnerId, input.favoriteFood, input.smokes, input.canSmokeOnScreen, input.notes, actorId, orgId, castId]},
    {sql: 'DELETE FROM cast_managers WHERE org_id=? AND cast_id=?', params: [orgId, castId]},
    {sql: 'DELETE FROM cast_cm_conflicts WHERE org_id=? AND cast_id=?', params: [orgId, castId]},
    ...childStatements(orgId, castId, input, ids.manager, ids.conflict),
    audit(orgId, actorId, 'update', 'cast_member', castId, {fields, version: expectedVersion + 1}),
  ]);
}

// 結び付きか外しの行を1つ足す。重なり・指す先の違いは DB のトリガーが断る
export async function addLinkRow(db, {orgId, actorId, link}) {
  const {link: id} = await nextIds(db);
  await db.batch([
    linkStatement(id, orgId, link, actorId),
    audit(orgId, actorId, 'create', 'cast_role_link', id, {workId: link.workId, castId: link.castId, kind: link.kind, endsLinkId: link.endsLinkId ?? null}),
  ]);
  return id;
}
