// 役の格と部屋割り（移行 20261126T1948。会社ルートの plans/2026-11-23-location-scout.md の手順5b）の DB の読み書き。どの読み書きも組織（org_id）と作品で絞る。
// 行は JSON の1つの値で渡し、INSERT … SELECT … FROM json_each で入れる（行の数によらず文が増えない。人は300人までで、1つの値は D1 の上限より小さい）。
//
// 同時の書き込みの守り（PostgreSQL の READ COMMITTED と D1 の両方で効く形。配置図の手順5a と同じ型）:
// - 部屋割りの保存: 先に制作の版の行（production_revisions）を何も変えない UPDATE で鍵を取り、出る人・入りを読んだ制作の版のままかを確かめる。
//   次に配置図の頭に鍵を取り、配置図の版（区画と定員を読んだ時点）を確かめる。最後に部屋割りの頭に鍵を取り、版を確かめてから進める。
//   違えば transaction_guards で止める（受け口は 409）
// - 鍵を取る順は「制作の版 → 配置図の頭 → 部屋割りの頭」。制作の保存も batch の初めに制作の版の行に鍵を取り、そのあと外すロケ地の配置図の頭を取る。
//   配置図を消す（部屋割りも外部キーで消える）・配置図の保存は配置図の頭から取る（制作の版は取らない）
// - 格の保存: 制作の版 → 格の版の頭の順に鍵を取り、版を確かめ、変える役が今もあることを確かめてから進める（制作の保存が役を消すのと行き違わない）
const AUDIT = 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)';
const revisionLock = (orgId, workId, expected) => [
  {sql: 'UPDATE production_revisions SET version=version WHERE org_id=? AND work_id=?', params: [orgId, workId]},
  ...(expected == null ? [] : [{sql: 'INSERT INTO transaction_guards(value) SELECT 0 WHERE ?<>COALESCE((SELECT version FROM production_revisions WHERE org_id=? AND work_id=?),0)',
    params: [expected, orgId, workId]}]),
];
const AT_LOCATION = 'JOIN production_scene_details s ON s.org_id=a.org_id AND s.work_id=a.work_id AND s.scene_id=a.scene_id AND s.location_key=?';

// 作品の1つのロケ地の部屋割りに要るものを、1つの時点で読む（読み取りの一括）
export async function readRoomSources(db, orgId, workId, locationKey) {
  const scope = [orgId, workId], here = [locationKey, orgId, workId];
  const [days, dayScenes, appearances, characters, calls, tierHeads, tiers, heads, rows, layoutHeads, zones, revisions] = await db.readBatch([
    {sql: `SELECT DISTINCT d.id,d.shoot_date,d.unit,d.label FROM shooting_days d JOIN day_scene_assignments a ON a.org_id=d.org_id AND a.work_id=d.work_id AND a.shooting_day_id=d.id
      ${AT_LOCATION} WHERE d.org_id=? AND d.work_id=? ORDER BY d.shoot_date,d.unit,d.id`, params: here},
    {sql: `SELECT a.shooting_day_id AS day_id,a.scene_id FROM day_scene_assignments a ${AT_LOCATION} WHERE a.org_id=? AND a.work_id=?`, params: here},
    {sql: `SELECT a.scene_id,a.character_key FROM production_appearances a ${AT_LOCATION} WHERE a.org_id=? AND a.work_id=?`, params: here},
    {sql: 'SELECT key,name,actor_name FROM production_characters WHERE org_id=? AND work_id=? ORDER BY key', params: scope},
    {sql: 'SELECT day_id,character_key,call_time FROM production_calls WHERE org_id=? AND work_id=?', params: scope},
    {sql: 'SELECT version FROM production_character_tier_heads WHERE org_id=? AND work_id=?', params: scope},
    {sql: 'SELECT character_key,tier FROM production_character_tiers WHERE org_id=? AND work_id=?', params: scope},
    {sql: `SELECT r.day_id,r.version,r.confirmed_at,r.confirmed_inputs,u.display_name AS confirmed_name FROM production_room_assignments r LEFT JOIN users u ON u.id=r.confirmed_by
      WHERE r.org_id=? AND r.work_id=? AND r.location_key=?`, params: [...scope, locationKey]},
    {sql: `SELECT day_id,character_key,row_no,zone_key,rules,source,reason FROM production_room_assignment_rows WHERE org_id=? AND work_id=? AND location_key=?
      ORDER BY day_id,row_no`, params: [...scope, locationKey]},
    {sql: 'SELECT version FROM production_location_layouts WHERE org_id=? AND work_id=? AND location_key=?', params: [...scope, locationKey]},
    {sql: `SELECT zone_key,zone_no,kind,name,capacity,x_e4,y_e4,w_e4,h_e4 FROM production_location_zones WHERE org_id=? AND work_id=? AND location_key=?
      ORDER BY zone_no`, params: [...scope, locationKey]},
    {sql: 'SELECT version FROM production_revisions WHERE org_id=? AND work_id=?', params: scope},
  ]);
  return {days, dayScenes, appearances, characters, calls, tierVersion: Number(tierHeads[0]?.version ?? 0), tiers, heads, rows,
    layoutVersion: layoutHeads.length ? Number(layoutHeads[0].version) : null, zones, productionVersion: Number(revisions[0]?.version ?? 0)};
}
// 作品のいまの役の識別子（格の保存の前の確かめ）
export async function readCharacterKeys(db, orgId, workId) {
  return (await db.all('SELECT key FROM production_characters WHERE org_id=? AND work_id=?', [orgId, workId])).map((r) => r.key);
}
// 撮影日がこの作品のものか
export async function readShootingDay(db, orgId, workId, dayId) {
  return db.get('SELECT id,shoot_date FROM shooting_days WHERE org_id=? AND work_id=? AND id=?', [orgId, workId, dayId]);
}

const v = (name) => `json_extract(j.value,'$.${name}')`;
const n = (name) => `CAST(json_extract(j.value,'$.${name}') AS INTEGER)`;
const ROW_INSERT = `INSERT INTO production_room_assignment_rows(org_id,work_id,day_id,location_key,character_key,row_no,zone_key,rules,source,reason)
  SELECT r.org_id,r.work_id,r.day_id,r.location_key,${v('c')},${n('n')},${v('z')},${v('r')},${v('s')},${v('o')}
  FROM json_each(?) j JOIN production_room_assignments r ON r.org_id=? AND r.work_id=? AND r.day_id=? AND r.location_key=?`;

// 部屋割りを丸ごと保存する（expected=0 は新しい部屋割り）。layoutVersion は区画を読んだ配置図の版、productionVersion は出る人と入りを読んだ制作の版。
// confirmedInputs（確定した時点の入力の指紋）を渡せば確定の印を付け、null なら外す。進めた版を返す
export async function saveRoomAssignment(db, {orgId, workId, userId, dayId, locationKey, expected, layoutVersion, productionVersion, rows, confirmedInputs = null}) {
  const key = [orgId, workId, dayId, locationKey], confirmer = confirmedInputs == null ? null : userId;
  const head = expected === 0
    ? [{sql: `INSERT INTO production_room_assignments(org_id,work_id,day_id,location_key,version,confirmed_by,confirmed_at,confirmed_inputs,created_by,updated_by)
        VALUES(?,?,?,?,1,?,CASE WHEN ? IS NULL THEN NULL ELSE CURRENT_TIMESTAMP END,?,?,?)`, params: [...key, confirmer, confirmer, confirmedInputs, userId, userId]}]
    : [
      {sql: 'UPDATE production_room_assignments SET version=version WHERE org_id=? AND work_id=? AND day_id=? AND location_key=?', params: key},
      {sql: 'INSERT INTO transaction_guards(value) SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM production_room_assignments WHERE org_id=? AND work_id=? AND day_id=? AND location_key=? AND version=?)',
        params: [...key, expected]},
      {sql: `UPDATE production_room_assignments SET version=version+1,confirmed_by=?,confirmed_at=CASE WHEN ? IS NULL THEN NULL ELSE CURRENT_TIMESTAMP END,
        confirmed_inputs=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE org_id=? AND work_id=? AND day_id=? AND location_key=?`, params: [confirmer, confirmer, confirmedInputs, userId, ...key]},
    ];
  await db.batch([
    ...revisionLock(orgId, workId, productionVersion),
    {sql: 'UPDATE production_location_layouts SET version=version WHERE org_id=? AND work_id=? AND location_key=?', params: [orgId, workId, locationKey]},
    {sql: 'INSERT INTO transaction_guards(value) SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM production_location_layouts WHERE org_id=? AND work_id=? AND location_key=? AND version=?)',
      params: [orgId, workId, locationKey, layoutVersion]},
    ...head,
    {sql: 'DELETE FROM production_room_assignment_rows WHERE org_id=? AND work_id=? AND day_id=? AND location_key=?', params: key},
    ...(rows.length ? [{sql: ROW_INSERT, params: [JSON.stringify(rows.map((r) => ({c: r.character_key, n: r.row_no, z: r.zone_key, r: r.rules, s: r.source, o: r.reason}))), ...key]}] : []),
    {sql: AUDIT, params: [orgId, userId, expected === 0 ? 'create' : 'update', 'production_room_assignment', `${workId}:${dayId}:${locationKey}`,
      JSON.stringify({beforeVersion: expected, afterVersion: expected + 1, layoutVersion, rows: rows.length, assigned: rows.filter((r) => r.zone_key != null).length,
        manual: rows.filter((r) => r.source === 'manual').length, confirmed: confirmedInputs != null})]},
  ]);
  return expected + 1;
}

// 役の格を変える（tier が null の行は外す）。expected は読んだ格の版（0 は最初）。進めた版を返す
export async function saveTiers(db, {orgId, workId, userId, expected, tiers}) {
  const scope = [orgId, workId], keys = JSON.stringify(tiers.map((t) => t.character_key)), set = tiers.filter((t) => t.tier != null);
  const head = expected === 0
    ? [{sql: 'INSERT INTO production_character_tier_heads(org_id,work_id,version,updated_by) VALUES(?,?,1,?)', params: [...scope, userId]}]
    : [
      {sql: 'UPDATE production_character_tier_heads SET version=version WHERE org_id=? AND work_id=?', params: scope},
      {sql: 'INSERT INTO transaction_guards(value) SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM production_character_tier_heads WHERE org_id=? AND work_id=? AND version=?)', params: [...scope, expected]},
      {sql: 'UPDATE production_character_tier_heads SET version=version+1,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE org_id=? AND work_id=?', params: [userId, ...scope]},
    ];
  await db.batch([
    ...revisionLock(orgId, workId, null),
    ...head,
    {sql: `INSERT INTO transaction_guards(value) SELECT 0 WHERE EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(
      SELECT 1 FROM production_characters c WHERE c.org_id=? AND c.work_id=? AND c.key=j.value))`, params: [JSON.stringify(set.map((t) => t.character_key)), ...scope]},
    {sql: "DELETE FROM production_character_tiers WHERE org_id=? AND work_id=? AND character_key IN (SELECT j.value FROM json_each(?) j)", params: [...scope, keys]},
    ...(set.length ? [{sql: `INSERT INTO production_character_tiers(org_id,work_id,character_key,tier,updated_by)
      SELECT h.org_id,h.work_id,${v('c')},${v('t')},? FROM json_each(?) j JOIN production_character_tier_heads h ON h.org_id=? AND h.work_id=?`,
      params: [userId, JSON.stringify(set.map((t) => ({c: t.character_key, t: t.tier}))), ...scope]}] : []),
    {sql: AUDIT, params: [orgId, userId, 'update', 'production_character_tiers', String(workId), JSON.stringify({beforeVersion: expected, afterVersion: expected + 1, set: set.length, cleared: tiers.length - set.length})]},
  ]);
  return expected + 1;
}

// 制作の保存（役を消して入れ直す）の batch に積む文。
// - lock は batch の初めに積む: 制作の版の行に鍵を取る（部屋割り・格の保存と同じ順。行き違いの待ち合いを作らない）
// - after は役を入れ直したあとに積む: 今の役に無い識別子の格を消す（同じ識別子で足し直した役が、前の役の格を受け継がない）
export function productionSaveStatements(orgId, workId) {
  return {
    lock: revisionLock(orgId, workId, null),
    after: [{sql: 'DELETE FROM production_character_tiers WHERE org_id=? AND work_id=? AND character_key NOT IN (SELECT key FROM production_characters WHERE org_id=? AND work_id=?)',
      params: [orgId, workId, orgId, workId]}],
  };
}
