// ロケ地の配置図（移行 20261126T1947。会社ルートの plans/2026-11-23-location-scout.md の手順5a）の DB の読み書き。どの読み書きも組織（org_id）と作品で絞る。
// 区画・備品・配線・写真の行は JSON の1つの値で渡し、INSERT … SELECT … FROM json_each で入れる（行の数によらず文が増えない。1文の値の数の上限にも当たらない）。
// 1つの値は D1 の1行の値の上限（128KB）より小さく分ける。
//
// 同時の書き込みの守り（PostgreSQL の READ COMMITTED と D1 の両方で効く形）:
// - 配置図ごとの版: 頭の行を何も変えない UPDATE で鍵を取り、続く文で版が読んだ値かを確かめ（違えば transaction_guards で止める）、それから版を進める。
//   READ COMMITTED では文ごとに見る時点が新しくなるので、鍵を待ったあとの確かめは相手が入れた版を見る。止めるのはいつも transaction_guards（受け口は 409）
// - ロケ地があること: 配置図はロケ地へ外部キーを張らない（制作の保存がロケ地を消して入れ直すため）。代わりに配置図の保存は、頭の行の次にロケ地の行を
//   UPDATE して鍵を取り、ロケ地が無ければ transaction_guards で止める。制作の保存がロケ地を消している途中なら、その終わりを待ってから確かめ直す
// - 鍵を取る順はどちらの保存も「配置図の頭 → ロケ地」（行き違いの待ち合い〈デッドロック〉を作らない）
import {keptLayoutPhotos} from './layout-model.mjs';

const AUDIT = 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)';
const JSON_BYTES = 96 * 1024;
const HEAD_SQL = 'SELECT location_key,version,smoking FROM production_location_layouts WHERE org_id=? AND work_id=?';
const ZONE_SQL = 'SELECT location_key,zone_key,zone_no,kind,name,x_e4,y_e4,w_e4,h_e4,capacity,note FROM production_location_zones WHERE org_id=? AND work_id=?';
const EQUIPMENT_SQL = 'SELECT location_key,zone_key,equipment_key,equipment_no,name,quantity,note FROM production_location_equipment WHERE org_id=? AND work_id=?';
const WIRE_SQL = 'SELECT location_key,wire_no,kind,points_json FROM production_location_wires WHERE org_id=? AND work_id=?';
const PHOTO_SQL = `SELECT p.location_key,p.photo_no,p.zone_key,p.equipment_key,p.document_id,p.created_by,p.created_at,d.file_name FROM production_location_layout_photos p
  JOIN source_documents d ON d.org_id=p.org_id AND d.id=p.document_id WHERE p.org_id=? AND p.work_id=?`;
const one = (sql) => `${sql} AND location_key=?`;
const onePhoto = (sql) => `${sql} AND p.location_key=?`;

// 作品の配置図（locationKey を渡せばそのロケ地だけ）を1つの時点で読む（読み取りの一括。PostgreSQL では REPEATABLE READ の1つのトランザクション）
export async function readLayoutRows(db, orgId, workId, locationKey = null) {
  const params = locationKey == null ? [orgId, workId] : [orgId, workId, locationKey];
  const pick = (sql) => ({sql: locationKey == null ? sql : one(sql), params});
  const [heads, zones, equipment, wires, photos] = await db.readBatch([
    pick(HEAD_SQL), pick(ZONE_SQL), pick(EQUIPMENT_SQL), pick(WIRE_SQL), {sql: locationKey == null ? PHOTO_SQL : onePhoto(PHOTO_SQL), params},
  ]);
  return {heads, zones, equipment, wires, photos};
}
// ロケ地があるか（保存の前の確かめ。保存の batch でも確かめ直す）
export async function readLocationExists(db, orgId, workId, locationKey) {
  return Boolean(await db.get('SELECT key FROM production_locations WHERE org_id=? AND work_id=? AND key=?', [orgId, workId, locationKey]));
}
// 作品の配置図の頭と中身の数（制作の保存が、外すロケ地の配置図を見つけ、中身があれば断るために読む）
export async function readLayoutHeads(db, orgId, workId) {
  return db.all(`SELECT l.location_key,l.version,l.smoking,
    (SELECT p.name FROM production_locations p WHERE p.org_id=l.org_id AND p.work_id=l.work_id AND p.key=l.location_key) AS location_name,
    (SELECT COUNT(*) FROM production_location_zones z WHERE z.org_id=l.org_id AND z.work_id=l.work_id AND z.location_key=l.location_key) AS zones,
    (SELECT COUNT(*) FROM production_location_wires w WHERE w.org_id=l.org_id AND w.work_id=l.work_id AND w.location_key=l.location_key) AS wires,
    (SELECT COUNT(*) FROM production_room_assignments r WHERE r.org_id=l.org_id AND r.work_id=l.work_id AND r.location_key=l.location_key) AS rooms
    FROM production_location_layouts l WHERE l.org_id=? AND l.work_id=? ORDER BY l.location_key`, [orgId, workId]);
}

function jsonInsertStatements(sql, rows, toJson, params) {
  const statements = [];
  let chunk = [], bytes = 2;
  const flush = () => { if (chunk.length) statements.push({sql, params: [`[${chunk.join(',')}]`, ...params]}); chunk = []; bytes = 2; };
  for (const row of rows) {
    const text = JSON.stringify(toJson(row)), size = new TextEncoder().encode(text).byteLength + 1;
    if (chunk.length && bytes + size > JSON_BYTES) flush();
    chunk.push(text); bytes += size;
  }
  flush();
  return statements;
}
const FROM_LAYOUT = 'FROM json_each(?) j JOIN production_location_layouts l ON l.org_id=? AND l.work_id=? AND l.location_key=?';
const v = (name) => `json_extract(j.value,'$.${name}')`;
const n = (name) => `CAST(json_extract(j.value,'$.${name}') AS INTEGER)`;
const ZONE_INSERT = `INSERT INTO production_location_zones(org_id,work_id,location_key,zone_key,zone_no,kind,name,x_e4,y_e4,w_e4,h_e4,capacity,note)
  SELECT l.org_id,l.work_id,l.location_key,${v('k')},${n('n')},${v('t')},${v('m')},${n('x')},${n('y')},${n('w')},${n('h')},${n('c')},${v('o')} ${FROM_LAYOUT}`;
const EQUIPMENT_INSERT = `INSERT INTO production_location_equipment(org_id,work_id,location_key,zone_key,equipment_key,equipment_no,name,quantity,note)
  SELECT l.org_id,l.work_id,l.location_key,${v('z')},${v('k')},${n('n')},${v('m')},${n('q')},${v('o')} ${FROM_LAYOUT}`;
const WIRE_INSERT = `INSERT INTO production_location_wires(org_id,work_id,location_key,wire_no,kind,points_json)
  SELECT l.org_id,l.work_id,l.location_key,${n('n')},${v('t')},${v('p')} ${FROM_LAYOUT}`;
const PHOTO_INSERT = `INSERT INTO production_location_layout_photos(org_id,work_id,location_key,photo_no,zone_key,equipment_key,document_id,created_by,created_at)
  SELECT l.org_id,l.work_id,l.location_key,${n('n')},${v('z')},${v('e')},${n('d')},${n('u')},${v('a')} ${FROM_LAYOUT}`;

// 版の止め: 頭の行に鍵を取り（何も変えない）、版が expected でなければ・頭が無ければ止め、版を1つ進める（smoking を渡せば書き換える）
const versionGuard = (orgId, workId, locationKey, expected) => [
  {sql: 'UPDATE production_location_layouts SET version=version WHERE org_id=? AND work_id=? AND location_key=?', params: [orgId, workId, locationKey]},
  {sql: 'INSERT INTO transaction_guards(value) SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM production_location_layouts WHERE org_id=? AND work_id=? AND location_key=? AND version=?)',
    params: [orgId, workId, locationKey, expected]},
];
const bumpHead = (orgId, workId, locationKey, expected, userId, smoking = null) => [
  ...versionGuard(orgId, workId, locationKey, expected),
  {sql: 'UPDATE production_location_layouts SET version=version+1,smoking=COALESCE(?,smoking),updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE org_id=? AND work_id=? AND location_key=?',
    params: [smoking, userId, orgId, workId, locationKey]},
];
const locationLock = (orgId, workId, locationKey) => [
  {sql: 'UPDATE production_locations SET note=note WHERE org_id=? AND work_id=? AND key=?', params: [orgId, workId, locationKey]},
  {sql: 'INSERT INTO transaction_guards(value) SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM production_locations WHERE org_id=? AND work_id=? AND key=?)', params: [orgId, workId, locationKey]},
];

// 配置図を丸ごと保存する（expected=0 は新しい配置図）。normalized は layout-model.mjs の normalizeLayout の形、photoRows は読んだ時点の写真の行（版 expected のもの）。
// 区画（備品・写真は一緒に消える）と配線を消して入れ直し、残る区画・備品の写真の結び付きを入れ直す。進めたあとの版を返す
export async function saveLayout(db, {orgId, workId, userId, locationKey, expected, normalized, photoRows}) {
  const scope = [orgId, workId, locationKey];
  const head = expected === 0
    ? [{sql: 'INSERT INTO production_location_layouts(org_id,work_id,location_key,version,smoking,created_by,updated_by) VALUES(?,?,?,1,?,?,?)', params: [...scope, normalized.smoking, userId, userId]}]
    : bumpHead(orgId, workId, locationKey, expected, userId, normalized.smoking);
  const kept = keptLayoutPhotos(photoRows, normalized);
  await db.batch([
    ...head,
    ...locationLock(orgId, workId, locationKey),
    {sql: 'DELETE FROM production_location_zones WHERE org_id=? AND work_id=? AND location_key=?', params: scope},
    {sql: 'DELETE FROM production_location_wires WHERE org_id=? AND work_id=? AND location_key=?', params: scope},
    ...jsonInsertStatements(ZONE_INSERT, normalized.zones, (z) => ({k: z.zone_key, n: z.zone_no, t: z.kind, m: z.name, x: z.x_e4, y: z.y_e4, w: z.w_e4, h: z.h_e4, c: z.capacity, o: z.note}), scope),
    ...jsonInsertStatements(EQUIPMENT_INSERT, normalized.equipment, (e) => ({z: e.zone_key, k: e.equipment_key, n: e.equipment_no, m: e.name, q: e.quantity, o: e.note}), scope),
    ...jsonInsertStatements(WIRE_INSERT, normalized.wires, (w) => ({n: w.wire_no, t: w.kind, p: w.points_json}), scope),
    ...jsonInsertStatements(PHOTO_INSERT, kept, (p) => ({n: Number(p.photo_no), z: p.zone_key ?? null, e: p.equipment_key ?? null, d: Number(p.document_id), u: Number(p.created_by), a: p.created_at}), scope),
    {sql: AUDIT, params: [orgId, userId, expected === 0 ? 'create' : 'update', 'production_location_layout', `${workId}:${locationKey}`,
      JSON.stringify({beforeVersion: expected, afterVersion: expected + 1, zones: normalized.zones.length, equipment: normalized.equipment.length, wires: normalized.wires.length, photos: kept.length})]},
  ]);
  return expected + 1;
}

// 区画に写真を結ぶ・備品の画像を置く（備品は1枚。前の画像があれば外して置き換える）。版 expected で止め、進めたあとの版を返す
export async function addLayoutPhoto(db, {orgId, workId, userId, locationKey, expected, photoNo, zoneKey, equipmentKey, documentId}) {
  await db.batch([
    ...bumpHead(orgId, workId, locationKey, expected, userId),
    ...(equipmentKey == null ? [] : [{sql: 'DELETE FROM production_location_layout_photos WHERE org_id=? AND work_id=? AND location_key=? AND equipment_key=?', params: [orgId, workId, locationKey, equipmentKey]}]),
    {sql: 'INSERT INTO production_location_layout_photos(org_id,work_id,location_key,photo_no,zone_key,equipment_key,document_id,created_by) VALUES(?,?,?,?,?,?,?,?)',
      params: [orgId, workId, locationKey, photoNo, zoneKey, equipmentKey, documentId, userId]},
    {sql: AUDIT, params: [orgId, userId, 'append', 'production_location_layout_photo', `${workId}:${documentId}`, JSON.stringify({workId, photoNo, documentId, zone: zoneKey != null})]},
  ]);
  return expected + 1;
}
// 区画の写真・備品の画像を外す（原本は消えない）。版 expected で止め、進めたあとの版を返す
export async function removeLayoutPhoto(db, {orgId, workId, userId, locationKey, expected, documentId}) {
  await db.batch([
    ...bumpHead(orgId, workId, locationKey, expected, userId),
    {sql: 'DELETE FROM production_location_layout_photos WHERE org_id=? AND work_id=? AND location_key=? AND document_id=?', params: [orgId, workId, locationKey, documentId]},
    {sql: AUDIT, params: [orgId, userId, 'remove', 'production_location_layout_photo', `${workId}:${documentId}`, JSON.stringify({workId, documentId})]},
  ]);
  return expected + 1;
}
// 配置図を消す（区画・備品・配線・写真の結び付きも一緒に消える。原本は消えない）。版 expected で止める。ロケ地を外す前に人が明示して消すための道
export async function deleteLayout(db, {orgId, workId, userId, locationKey, expected}) {
  await db.batch([
    ...versionGuard(orgId, workId, locationKey, expected),
    {sql: 'DELETE FROM production_location_layouts WHERE org_id=? AND work_id=? AND location_key=?', params: [orgId, workId, locationKey]},
    {sql: AUDIT, params: [orgId, userId, 'delete', 'production_location_layout', `${workId}:${locationKey}`, JSON.stringify({version: expected})]},
  ]);
}
// 作品の配置図に結んだ写真の原本（見る前に、この作品の写真かを確かめる）
export async function readLayoutPhotoDocument(db, orgId, workId, documentId) {
  return db.get('SELECT document_id FROM production_location_layout_photos WHERE org_id=? AND work_id=? AND document_id=? LIMIT 1', [orgId, workId, documentId]);
}
// 原本の置き場から辿る配置図の写真（作品ごとの参照の行数）
export const readLayoutPhotoSourceLinks = (db, orgId) => db.all(`SELECT p.document_id,
  w.id AS target_id,w.id AS work_id,w.title AS name,COUNT(*) AS n FROM production_location_layout_photos p
  JOIN works w ON w.org_id=p.org_id AND w.id=p.work_id
  WHERE p.org_id=?
  GROUP BY p.document_id,w.id,w.title ORDER BY w.title,w.id`, [orgId]);

// 部屋割り（移行 20261126T1948）は配置図へ外部キー（ON DELETE CASCADE）を張るので、配置図を消すと一緒に消える。人が「配置図を消す」で明示したときだけ消し、
// 制作の保存では、読んだあとに外すロケ地の部屋割りが作られていれば止める（下の before の2つ目の確かめ）。
// 制作の保存（ロケ地を消して入れ直す）の batch に積む文。heads は readLayoutHeads で読んだ頭、keptLocations は保存のあとに残るロケ地の key。
// - before（ロケ地を消す前）: 外すロケ地の配置図（受け口が中身の無いものだけを渡す）に鍵を取り、読んだ版のままかを確かめてから消す。
//   読んだあとに直された・消された配置図があれば transaction_guards で batch ごと止まる（409。直した配置図を黙って消さない）
// - after（ロケ地を入れ直したあと）: ロケ地の無い配置図が残っていれば止める（読んだあとに、外すロケ地の配置図が作られた）
// 文の数は外すロケ地の数によらず、before が 0 か 4、after が 1
export function layoutRemovalStatements(orgId, workId, heads, keptLocations) {
  const removed = heads.filter((h) => !keptLocations.has(h.location_key)).map((h) => ({k: h.location_key, v: Number(h.version)}));
  const keys = JSON.stringify(removed);
  const inKeys = "location_key IN (SELECT json_extract(j.value,'$.k') FROM json_each(?) j)";
  const before = removed.length ? [
    {sql: `UPDATE production_location_layouts SET version=version WHERE org_id=? AND work_id=? AND ${inKeys}`, params: [orgId, workId, keys]},
    {sql: `INSERT INTO transaction_guards(value) SELECT 0 WHERE (SELECT COUNT(*) FROM production_location_layouts l JOIN json_each(?) j
      ON json_extract(j.value,'$.k')=l.location_key AND CAST(json_extract(j.value,'$.v') AS INTEGER)=l.version WHERE l.org_id=? AND l.work_id=?)<>?`,
      params: [keys, orgId, workId, removed.length]},
    {sql: `INSERT INTO transaction_guards(value) SELECT 0 WHERE EXISTS(SELECT 1 FROM production_room_assignments WHERE org_id=? AND work_id=? AND ${inKeys})`, params: [orgId, workId, keys]},
    {sql: `DELETE FROM production_location_layouts WHERE org_id=? AND work_id=? AND ${inKeys}`, params: [orgId, workId, keys]},
  ] : [];
  const after = [{sql: `INSERT INTO transaction_guards(value) SELECT 0 WHERE EXISTS(SELECT 1 FROM production_location_layouts l WHERE l.org_id=? AND l.work_id=?
    AND NOT EXISTS(SELECT 1 FROM production_locations p WHERE p.org_id=l.org_id AND p.work_id=l.work_id AND p.key=l.location_key))`, params: [orgId, workId]}];
  return {before, after};
}
