// 制作（production）の領域の DB の読み書き。いまは台本の構造化画面が使う読み取りだけを置く。
// 台本の原本の表（workflow_raw_artifacts、src/workflow.sql）と作品（works）はまだ領域フォルダへ移していない古い形の表なので、
// ここから直接読む（docs/rules/architecture.md の「ほかの領域の表」）。どの読み取りも組織（org_id）で絞る。

// 台本の原本の行（本体を除く）。権限を確かめる前に読むので、R2 に置いた本体（original_base64）は読まない。台本でない原本・別の組織の原本は返さない
export async function readScriptArtifact(db, orgId, artifactId) {
  return db.get("SELECT id,work_id FROM workflow_raw_artifacts WHERE org_id=? AND id=? AND kind='script'", [orgId, artifactId]);
}

// 台本の原本の本体（保存した元のファイル）。権限を確かめたあとにだけ読む
export async function readScriptOriginal(db, orgId, artifactId) {
  return db.get("SELECT id,file_name,media_type,raw_sha256,original_base64 FROM workflow_raw_artifacts WHERE org_id=? AND id=? AND kind='script'", [orgId, artifactId]);
}

// 作品が属する案件（権限の確かめに使う）
export async function readWorkProject(db, orgId, workId) {
  return db.get('SELECT id,project_id FROM works WHERE org_id=? AND id=?', [orgId, workId]);
}

// 同じ内容（review_hash が同じ）の確認済みの版と、その原本の最新の版の ID。同じ内容の承認をくり返したときに、新しい版を作らずに済ませるために読む
export async function readScriptReviewByHash(db, orgId, artifactId, reviewHash) {
  return db.get('SELECT r.id,r.version_no,(SELECT MAX(x.id) FROM workflow_script_reviews x WHERE x.org_id=r.org_id AND x.artifact_id=r.artifact_id) latest_id FROM workflow_script_reviews r WHERE r.org_id=? AND r.artifact_id=? AND r.review_hash=?', [orgId, artifactId, reviewHash]);
}
// 原本の置き場から辿る撮影の記録。履歴も含む参照の行数。
export const readShootingSourceLinks = (db, orgId) => db.all(`SELECT d.source_document_id AS document_id,
  w.id AS target_id,w.id AS work_id,w.title AS name,COUNT(*) AS n FROM shooting_day_records d
  JOIN works w ON w.org_id=d.org_id AND w.id=d.work_id
  WHERE d.org_id=? AND d.source_document_id IS NOT NULL
  GROUP BY d.source_document_id,w.id,w.title ORDER BY w.title,w.id`, [orgId]);

// 撮影日のスタッフの数を書く文（制作の保存の batch に積む。移行 0058）。撮影日の更新（PATCH /api/field/days）は触れない
export const crewCountStatement = (orgId, workId, dayId, crewCount) => ({sql: 'UPDATE shooting_days SET crew_count=? WHERE org_id=? AND work_id=? AND id=?', params: [crewCount, orgId, workId, dayId]});

// ロケ地の下の駐車場の行（移行 0071）。作品の分をロケ地・番号の順に返す。組織と作品で絞る
export async function readLocationParkingRows(db, orgId, workId) {
  return db.all('SELECT location_key,parking_no,name,address,map_url,note FROM production_location_parkings WHERE org_id=? AND work_id=? ORDER BY location_key,parking_no', [orgId, workId]);
}

// ロケ地の下の地点（移行 20261126T1945）。作品の分をロケ地・番号の順に返す。組織と作品で絞る
export async function readLocationPointRows(db, orgId, workId) {
  return db.all('SELECT location_key,point_key,point_no,name,lat_e6,lng_e6,map_url,note FROM production_location_points WHERE org_id=? AND work_id=? ORDER BY location_key,point_no', [orgId, workId]);
}
// 地点に結んだ写真（移行 20261126T1945）。原本の名前を添える。制作の保存で入れ直すので、足した人と時刻も読む
export async function readLocationPointPhotoRows(db, orgId, workId) {
  return db.all(`SELECT p.location_key,p.point_key,p.photo_no,p.document_id,p.created_by,p.created_at,d.file_name FROM production_location_point_photos p
    JOIN source_documents d ON d.org_id=p.org_id AND d.id=p.document_id
    WHERE p.org_id=? AND p.work_id=? ORDER BY p.location_key,p.point_key,p.photo_no`, [orgId, workId]);
}
// 1つの地点（写真を足す・外す前に、作品の地点かを確かめる）と、その写真の数・次の番号
export async function readLocationPoint(db, orgId, workId, locationKey, pointKey) {
  return db.get(`SELECT p.point_key,(SELECT COUNT(*) FROM production_location_point_photos x WHERE x.org_id=p.org_id AND x.work_id=p.work_id AND x.location_key=p.location_key AND x.point_key=p.point_key) AS photo_count,
    (SELECT COALESCE(MAX(photo_no),0) FROM production_location_point_photos x WHERE x.org_id=p.org_id AND x.work_id=p.work_id AND x.location_key=p.location_key AND x.point_key=p.point_key) AS last_no
    FROM production_location_points p WHERE p.org_id=? AND p.work_id=? AND p.location_key=? AND p.point_key=?`, [orgId, workId, locationKey, pointKey]);
}
const POINT_AUDIT = 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)';
// 写真を足す・外すたびに制作の版を1つ進める（制作の保存は版で止めるので、写真を読んだあとに結び付きが変わった保存は 409 になり、古い結び付きを戻さない）。
// 進めたあとの版を RETURNING で返す
const bumpRevision = (orgId, workId) => ({sql: 'INSERT INTO production_revisions(org_id,work_id,version) VALUES(?,?,1) ON CONFLICT(org_id,work_id) DO UPDATE SET version=production_revisions.version+1 RETURNING version',
  params: [orgId, workId]});
const versionOf = (results) => Number(results.at(-1)?.rows?.[0]?.version);
// 地点に写真を結ぶ（原本は先に共通の原本の表へ受け取っておく）。同じ地点に同じ原本は2つ結べない（DB の UNIQUE）。進めたあとの制作の版を返す
export async function addLocationPointPhoto(db, {orgId, workId, userId, locationKey, pointKey, photoNo, documentId}) {
  return versionOf(await db.batch([
    {sql: 'INSERT INTO production_location_point_photos(org_id,work_id,location_key,point_key,photo_no,document_id,created_by) VALUES(?,?,?,?,?,?,?)',
      params: [orgId, workId, locationKey, pointKey, photoNo, documentId, userId]},
    {sql: POINT_AUDIT, params: [orgId, userId, 'append', 'production_location_point_photo', `${workId}:${documentId}`, JSON.stringify({workId, photoNo, documentId})]},
    bumpRevision(orgId, workId),
  ]));
}
// 地点から写真を外す（原本は消えない）。外せたら進めたあとの制作の版、無ければ null を返す
export async function removeLocationPointPhoto(db, {orgId, workId, userId, locationKey, pointKey, documentId}) {
  const found = await db.get('SELECT photo_no FROM production_location_point_photos WHERE org_id=? AND work_id=? AND location_key=? AND point_key=? AND document_id=?', [orgId, workId, locationKey, pointKey, documentId]);
  if (!found) return null;
  const results = await db.batch([
    {sql: 'DELETE FROM production_location_point_photos WHERE org_id=? AND work_id=? AND location_key=? AND point_key=? AND document_id=?', params: [orgId, workId, locationKey, pointKey, documentId]},
    {sql: POINT_AUDIT, params: [orgId, userId, 'remove', 'production_location_point_photo', `${workId}:${documentId}`, JSON.stringify({workId, documentId})]},
    bumpRevision(orgId, workId),
  ]);
  return Number(results[0]?.changes ?? 0) ? versionOf(results) : null;
}
// 作品の地点に結んだ写真の原本（見る前に、この作品の写真かを確かめる）
export async function readLocationPointPhotoDocument(db, orgId, workId, documentId) {
  return db.get('SELECT document_id FROM production_location_point_photos WHERE org_id=? AND work_id=? AND document_id=? LIMIT 1', [orgId, workId, documentId]);
}
// 原本の置き場から辿る地点の写真（作品ごとの参照の行数）
export const readLocationPointSourceLinks = (db, orgId) => db.all(`SELECT p.document_id,
  w.id AS target_id,w.id AS work_id,w.title AS name,COUNT(*) AS n FROM production_location_point_photos p
  JOIN works w ON w.org_id=p.org_id AND w.id=p.work_id
  WHERE p.org_id=?
  GROUP BY p.document_id,w.id,w.title ORDER BY w.title,w.id`, [orgId]);

// ロケハン香盤（移行 20261126T1946）。作品のロケハンと、見て回る地点の行。組織と作品で絞る
const SCOUT_COLUMNS = 'scout_key,version,scout_date,depart_time,depart_place,first_travel_minutes,members,note';
const STOP_COLUMNS = 'stop_no,location_key,point_key,stay_minutes,travel_minutes,travel_source,note';
const SCOUT_ROWS_SQL = `SELECT ${SCOUT_COLUMNS} FROM production_location_scouts WHERE org_id=? AND work_id=? ORDER BY scout_date,scout_key`;
const STOP_ROWS_SQL = `SELECT scout_key,${STOP_COLUMNS} FROM production_location_scout_stops WHERE org_id=? AND work_id=? ORDER BY scout_key,stop_no`;
export async function readLocationScoutRows(db, orgId, workId) {
  return db.all(SCOUT_ROWS_SQL, [orgId, workId]);
}
export async function readLocationScoutStopRows(db, orgId, workId) {
  return db.all(STOP_ROWS_SQL, [orgId, workId]);
}
// ロケハンと地点の行を1つの時点で読む（読み取りの一括。PostgreSQL では REPEATABLE READ の1つのトランザクション）。
// 制作の保存は、ここで読んだ版を書く batch の最初で確かめるので、読んだ時点より後のロケハンの直しは必ず止まる
export async function readLocationScoutSnapshot(db, orgId, workId) {
  const [scouts, stops] = await db.readBatch([{sql: SCOUT_ROWS_SQL, params: [orgId, workId]}, {sql: STOP_ROWS_SQL, params: [orgId, workId]}]);
  return {scouts, stops};
}
export async function readLocationScout(db, orgId, workId, scoutKey) {
  return db.get(`SELECT ${SCOUT_COLUMNS} FROM production_location_scouts WHERE org_id=? AND work_id=? AND scout_key=?`, [orgId, workId, scoutKey]);
}
export async function countLocationScouts(db, orgId, workId) {
  return Number((await db.get('SELECT COUNT(*) AS n FROM production_location_scouts WHERE org_id=? AND work_id=?', [orgId, workId]))?.n ?? 0);
}

// 地点の行は JSON の1つの値で渡し、INSERT … SELECT … FROM json_each で入れる（行の数によらず文が増えない。値の数の上限〈1文100〉にも当たらない）。
// 1つの値は D1 の1行の値の上限（128KB）より小さく分ける。ロケハンが無ければ（消された）入れない（ロケハンの表と結んで入れる）
const STOP_JSON_BYTES = 96 * 1024;
const STOP_INSERT_SQL = `INSERT INTO production_location_scout_stops(org_id,work_id,scout_key,${STOP_COLUMNS})
  SELECT s.org_id,s.work_id,s.scout_key,CAST(json_extract(j.value,'$.n') AS INTEGER),json_extract(j.value,'$.l'),json_extract(j.value,'$.p'),
  CAST(json_extract(j.value,'$.s') AS INTEGER),CAST(json_extract(j.value,'$.t') AS INTEGER),json_extract(j.value,'$.r'),json_extract(j.value,'$.m')
  FROM json_each(?) j JOIN production_location_scouts s ON s.org_id=? AND s.work_id=? AND s.scout_key=json_extract(j.value,'$.k')`;
const stopJson = (r) => ({k: r.scout_key, n: Number(r.stop_no), l: r.location_key, p: r.point_key, s: r.stay_minutes == null ? null : Number(r.stay_minutes),
  t: r.travel_minutes == null ? null : Number(r.travel_minutes), r: r.travel_source ?? null, m: r.note ?? null});
export function stopInsertStatements(orgId, workId, stopRows) {
  const statements = [];
  let chunk = [], bytes = 2;
  const flush = () => { if (chunk.length) statements.push({sql: STOP_INSERT_SQL, params: [`[${chunk.join(',')}]`, orgId, workId]}); chunk = []; bytes = 2; };
  for (const row of stopRows) {
    const text = JSON.stringify(stopJson(row)), size = new TextEncoder().encode(text).byteLength + 1;
    if (chunk.length && bytes + size > STOP_JSON_BYTES) flush();
    chunk.push(text); bytes += size;
  }
  flush();
  return statements;
}
const stopRow = (scoutKey, stop) => ({scout_key: scoutKey, stop_no: stop.no, location_key: stop.locationKey, point_key: stop.pointKey, stay_minutes: stop.stayMinutes,
  travel_minutes: stop.travelMinutes, travel_source: stop.travelSource, note: stop.note});
const scoutAudit = (orgId, userId, action, workId, scoutKey, detail) => ({sql: POINT_AUDIT, params: [orgId, userId, action, 'production_location_scout', `${workId}:${scoutKey}`, JSON.stringify(detail)]});
const scoutValues = (s) => [s.date, s.departTime, s.departPlace, s.firstTravelMinutes, s.members, s.note];
// 版の止め。ロケハンの行を UPDATE して行の鍵を取り、版が読んだ値でなければ 0 を書いて表の CHECK（version>0）で batch ごと止める。
// PostgreSQL の READ COMMITTED でも、同じ行を書く別の保存はこの UPDATE で待たされ、相手が入ったあとの行で版を比べ直すので、2つの保存が同じ版で通ることはない
const scoutExists = (orgId, workId, scoutKey, version) => ({sql: 'INSERT INTO transaction_guards(value) SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM production_location_scouts WHERE org_id=? AND work_id=? AND scout_key=? AND version=?)',
  params: [orgId, workId, scoutKey, version]});

// 新しいロケハン（版1）。scout は scout-model.mjs の normalizeScout の形
export async function createLocationScout(db, {orgId, workId, userId, scoutKey, scout}) {
  await db.batch([
    {sql: 'INSERT INTO production_location_scouts(org_id,work_id,scout_key,version,scout_date,depart_time,depart_place,first_travel_minutes,members,note,created_by,updated_by) VALUES(?,?,?,1,?,?,?,?,?,?,?,?)',
      params: [orgId, workId, scoutKey, ...scoutValues(scout), userId, userId]},
    ...stopInsertStatements(orgId, workId, scout.stops.map((stop) => stopRow(scoutKey, stop))),
    scoutAudit(orgId, userId, 'create', workId, scoutKey, {version: 1, stops: scout.stops.length}),
  ]);
  return 1;
}
// 版 expected のロケハンを丸ごと直す（地点の行は消して入れ直す）。版が違えば・行が無ければ batch ごと止める
export async function updateLocationScout(db, {orgId, workId, userId, scoutKey, expected, scout}) {
  await db.batch([
    {sql: 'UPDATE production_location_scouts SET version=CASE WHEN version=? THEN version+1 ELSE 0 END,scout_date=?,depart_time=?,depart_place=?,first_travel_minutes=?,members=?,note=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE org_id=? AND work_id=? AND scout_key=?',
      params: [expected, ...scoutValues(scout), userId, orgId, workId, scoutKey]},
    scoutExists(orgId, workId, scoutKey, expected + 1),
    {sql: 'DELETE FROM production_location_scout_stops WHERE org_id=? AND work_id=? AND scout_key=?', params: [orgId, workId, scoutKey]},
    ...stopInsertStatements(orgId, workId, scout.stops.map((stop) => stopRow(scoutKey, stop))),
    scoutAudit(orgId, userId, 'update', workId, scoutKey, {beforeVersion: expected, afterVersion: expected + 1, stops: scout.stops.length}),
  ]);
  return expected + 1;
}
export async function deleteLocationScout(db, {orgId, workId, userId, scoutKey, expected}) {
  await db.batch([
    {sql: 'UPDATE production_location_scouts SET version=CASE WHEN version=? THEN version ELSE 0 END WHERE org_id=? AND work_id=? AND scout_key=?', params: [expected, orgId, workId, scoutKey]},
    scoutExists(orgId, workId, scoutKey, expected),
    {sql: 'DELETE FROM production_location_scouts WHERE org_id=? AND work_id=? AND scout_key=?', params: [orgId, workId, scoutKey]},
    scoutAudit(orgId, userId, 'delete', workId, scoutKey, {version: expected}),
  ]);
}
// 制作の保存（地点を消して入れ直す）の batch に積む文。scoutRows・stopRows は readLocationScoutSnapshot で1つの時点に読んだ行。
// 地点の行を持つロケハンだけを扱う（地点の行が無いロケハン・読んだあとに足されたロケハンには触れない）。
// - before（地点を消す前）: 読んだロケハンの行を版の止めつきで UPDATE して鍵を取り（版は変えない）、その地点の行だけを消す。
//   読んだあとに直された・消されたロケハンがあれば、CHECK（version>0）で batch ごと止まる（409）。鍵を取ったあとのロケハンの保存は、この batch が終わるまで待つ
// - after（地点を入れ直したあと）: 読んだ地点の行を同じ中身で入れ直す（使っている地点が消えていれば、地点への参照が batch ごと止める）
// 文の数は、ロケハンと地点の数によらず 2＋地点の行の JSON の分け数（1作品100回×30か所でも数文）
export function scoutStopReinsertStatements(orgId, workId, scoutRows, stopRows) {
  const used = new Set(stopRows.map((r) => r.scout_key));
  const locked = scoutRows.filter((r) => used.has(r.scout_key)).map((r) => ({k: r.scout_key, v: Number(r.version)}));
  if (!locked.length) return {before: [], after: []};
  const keys = JSON.stringify(locked);
  return {
    before: [
      {sql: `UPDATE production_location_scouts SET version=CASE WHEN version=(SELECT CAST(json_extract(j.value,'$.v') AS INTEGER) FROM json_each(?) j WHERE json_extract(j.value,'$.k')=production_location_scouts.scout_key) THEN version ELSE 0 END
        WHERE org_id=? AND work_id=? AND scout_key IN (SELECT json_extract(j.value,'$.k') FROM json_each(?) j)`, params: [keys, orgId, workId, keys]},
      {sql: `DELETE FROM production_location_scout_stops WHERE org_id=? AND work_id=? AND scout_key IN (SELECT json_extract(j.value,'$.k') FROM json_each(?) j)`, params: [orgId, workId, keys]},
    ],
    after: stopInsertStatements(orgId, workId, stopRows),
  };
}

// 香盤の11表（10表と地点〈移行 20261126T1945〉）のいまの行の識別子（AI の経路の保存が行を減らさないかを見る。FR-CORE-DATA-067）。中身は読まず、識別子の列だけを作品で絞って返す
export async function readProductionRowKeys(db, orgId, workId) {
  const scope = [orgId, workId];
  const [characters, locations, locationParkings, locationPoints, locationPlans, sceneDetails, appearances, looks, sceneLooks, daySlots, calls, transitionMarks] = await db.readBatch([
    {sql: 'SELECT key FROM production_characters WHERE org_id=? AND work_id=?', params: scope},
    {sql: 'SELECT key FROM production_locations WHERE org_id=? AND work_id=?', params: scope},
    {sql: 'SELECT location_key,parking_no FROM production_location_parkings WHERE org_id=? AND work_id=?', params: scope},
    {sql: 'SELECT location_key,point_key FROM production_location_points WHERE org_id=? AND work_id=?', params: scope},
    {sql: 'SELECT location_key FROM production_location_plans WHERE org_id=? AND work_id=?', params: scope},
    {sql: 'SELECT scene_id FROM production_scene_details WHERE org_id=? AND work_id=?', params: scope},
    {sql: 'SELECT scene_id,character_key FROM production_appearances WHERE org_id=? AND work_id=?', params: scope},
    {sql: 'SELECT key FROM production_looks WHERE org_id=? AND work_id=?', params: scope},
    {sql: 'SELECT scene_id,look_key FROM production_scene_looks WHERE org_id=? AND work_id=?', params: scope},
    {sql: 'SELECT day_id,key FROM production_day_slots WHERE org_id=? AND work_id=?', params: scope},
    {sql: 'SELECT day_id,character_key FROM production_calls WHERE org_id=? AND work_id=?', params: scope},
    {sql: 'SELECT day_id,scene_id FROM production_transition_marks WHERE org_id=? AND work_id=?', params: scope},
  ]);
  return {characters, locations, locationParkings, locationPoints, locationPlans, sceneDetails, appearances, looks, sceneLooks, daySlots, calls, transitionMarks};
}

// 撮影の切り替えの決まり（移行 20261127T0930）。種類ごとの最新の版だけを返す。組織で絞る
export async function readTransitionRuleRows(db, orgId) {
  return db.all(`SELECT v.kind,v.version_no,v.min_minutes,v.max_minutes,v.note,v.created_at FROM shooting_transition_rule_versions v
    WHERE v.org_id=? AND v.version_no=(SELECT MAX(x.version_no) FROM shooting_transition_rule_versions x WHERE x.org_id=v.org_id AND x.kind=v.kind)
    ORDER BY v.kind`, [orgId]);
}

// 切り替えの決まりの版を1つ足す。版は種類ごとに続きの番号（トリガーが飛びと重なりを断る）
export async function addTransitionRuleVersion(db, {orgId, kind, minMinutes, maxMinutes = null, note = null, userId}) {
  return db.get(`INSERT INTO shooting_transition_rule_versions(org_id,kind,version_no,min_minutes,max_minutes,note,created_by)
    VALUES(?,?,(SELECT COALESCE(MAX(x.version_no),0)+1 FROM shooting_transition_rule_versions x WHERE x.org_id=? AND x.kind=?),?,?,?,?)
    RETURNING id,version_no`, [orgId, kind, orgId, kind, minMinutes, maxMinutes, note, userId]);
}

// 役ごとの準備の分。作品の役ごとの最新の版だけを返す。組織と作品で絞る
export async function readCharacterPrepRows(db, orgId, workId) {
  return db.all(`SELECT v.character_key,v.version_no,v.prep_min_minutes,v.prep_max_minutes,v.note,v.created_at FROM production_character_prep_versions v
    WHERE v.org_id=? AND v.work_id=? AND v.version_no=(SELECT MAX(x.version_no) FROM production_character_prep_versions x
      WHERE x.org_id=v.org_id AND x.work_id=v.work_id AND x.character_key=v.character_key)
    ORDER BY v.character_key`, [orgId, workId]);
}

// 役の準備の分の版を1つ足す。版は役ごとに続きの番号
export async function addCharacterPrepVersion(db, {orgId, workId, characterKey, minMinutes = null, maxMinutes = null, note = null, userId}) {
  return db.get(`INSERT INTO production_character_prep_versions(org_id,work_id,character_key,version_no,prep_min_minutes,prep_max_minutes,note,created_by)
    VALUES(?,?,?,(SELECT COALESCE(MAX(x.version_no),0)+1 FROM production_character_prep_versions x WHERE x.org_id=? AND x.work_id=? AND x.character_key=?),?,?,?,?)
    RETURNING id,version_no`, [orgId, workId, characterKey, orgId, workId, characterKey, minMinutes, maxMinutes, note, userId]);
}

// 撮影日×シーンの切り替えの印（移行 20261127T0930）。作品の分を撮影日・シーンの順に返す。組織と作品で絞る
export async function readTransitionMarkRows(db, orgId, workId) {
  return db.all('SELECT day_id,scene_id,continuous,prep_keys_json FROM production_transition_marks WHERE org_id=? AND work_id=? ORDER BY day_id,scene_id', [orgId, workId]);
}
