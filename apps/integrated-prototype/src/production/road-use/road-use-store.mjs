// 道路使用の依頼（移行 20261126T1949。会社ルートの plans/2026-11-23-location-scout.md の手順6）の DB の読み書き。どの読み書きも組織（org_id）で絞る。
// 同時の書き込みの守り（PostgreSQL の READ COMMITTED と D1 の両方で効く形。止めるのはいつも transaction_guards で、受け口は 409）:
// - 鍵を取る順は、どの保存も「制作の版（production_revisions）→ 依頼の行」。制作の保存（地点を消して入れ直す）と同じ順で、行き違いの待ち合いを作らない
// - 依頼を出す・直す・下書きは、制作の版に鍵を取ってから、地点があることを同じ batch で確かめる（制作の保存が地点を消している途中なら、その終わりを待って確かめ直す）
// - 制作の保存は、地点を入れ直したあとに「依頼中・下書き済みの依頼の地点が残っている」ことを同じ batch で確かめる（roadUsePointGuard）
// - 依頼の版と状態: 依頼の行を何も変えない UPDATE で鍵を取り、続く文で読んだ版と状態かを確かめてから書く
// 表は直してよい行（ほかの production_* と同じ作業中のデータ）。代わりに、状態と形（線・日付・寸法）の前後を毎回 audit_log に残す
import {latestVersionsQuery, officeSettingsQuery} from '../../preprod/permits/permit-store.mjs';

const AUDIT = 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)';
export const REQUEST_COLUMNS = `org_id,work_id,request_key,location_key,point_key,version,state,lines_json,sketch_document_id,sketch_strokes_json,starts_on,ends_on,start_time,end_time,
  sidewalk_width_cm,use_width_cm,length_cm,note,application_id,requested_by,created_at,updated_by,updated_at`;
const ACTIVE = "('requested','drafted')";
const inList = (column) => `${column} IN (SELECT CAST(j.value AS INTEGER) FROM json_each(?) j)`;

// 依頼の行。workId・workIds（作品の id の並び）・key・state で絞る。limit を渡せば使う日の早い順にその数まで
export async function readRequestRows(db, orgId, {workId = null, workIds = null, key = null, state = null, limit = null} = {}) {
  const where = [], params = [orgId];
  if (workId != null) { where.push(' AND work_id=?'); params.push(workId); }
  if (workIds != null) { where.push(` AND ${inList('work_id')}`); params.push(JSON.stringify(workIds)); }
  if (key != null) { where.push(' AND request_key=?'); params.push(key); }
  if (state != null) { where.push(' AND state=?'); params.push(state); }
  const tail = Number.isSafeInteger(limit) && limit > 0 ? ` LIMIT ${limit}` : '';
  return db.all(`SELECT ${REQUEST_COLUMNS} FROM production_road_use_requests WHERE org_id=?${where.join('')} ORDER BY starts_on,work_id,request_key${tail}`, params);
}

// 依頼を読む形にするのに要るもの（作品の題・ロケ地・地点・申請の最新の版・提出先）を、1つの時点で1回に読む
export async function readViewContext(db, orgId, {workIds, applicationIds}) {
  const [works, locations, points, versions, offices, marks, details, leads] = await db.readBatch([
    {sql: `SELECT id,title FROM works WHERE org_id=? AND ${inList('id')}`, params: [orgId, JSON.stringify(workIds)]},
    {sql: `SELECT work_id,key,name,address FROM production_locations WHERE org_id=? AND ${inList('work_id')}`, params: [orgId, JSON.stringify(workIds)]},
    {sql: `SELECT work_id,location_key,point_key,name,lat_e6,lng_e6,map_url,note FROM production_location_points WHERE org_id=? AND ${inList('work_id')}`, params: [orgId, JSON.stringify(workIds)]},
    latestVersionsQuery(orgId, applicationIds),
    officeSettingsQuery(orgId),
    {sql: `SELECT work_id,request_key,mark_no,kind,label,lat_e6,lng_e6,heading_deg FROM production_road_use_marks WHERE org_id=? AND ${inList('work_id')}`, params: [orgId, JSON.stringify(workIds)]},
    {sql: `SELECT work_id,request_key,vehicle_use,vehicle_count,vehicle_note,scenes_json FROM production_road_use_details WHERE org_id=? AND ${inList('work_id')}`, params: [orgId, JSON.stringify(workIds)]},
    {sql: `SELECT work_id,request_key,lead_name,lead_address,lead_tel FROM production_road_use_leads WHERE org_id=? AND ${inList('work_id')}`, params: [orgId, JSON.stringify(workIds)]},
  ]);
  return {works, locations, points, versions, offices, marks, details, leads};
}

// 地点があるか（書く前の確かめ。batch の中でも確かめ直す）
export const readPointExists = async (db, orgId, workId, locationKey, pointKey) => Boolean(await db.get(
  'SELECT point_key FROM production_location_points WHERE org_id=? AND work_id=? AND location_key=? AND point_key=?', [orgId, workId, locationKey, pointKey]));

// 作品の見える範囲の絞り込みに使う、組織の作品（id と案件）
export const readOrgWorks = (db, orgId) => db.all('SELECT id,project_id FROM works WHERE org_id=? ORDER BY id', [orgId]);

// 依頼中・下書き済みの依頼がある地点（制作の保存が、外す地点に依頼が無いかを先に確かめる）
export const readActiveRequestPoints = (db, orgId, workId) => db.all(
  `SELECT DISTINCT location_key,point_key FROM production_road_use_requests WHERE org_id=? AND work_id=? AND state IN ${ACTIVE}`, [orgId, workId]);

// 制作の保存の batch に積む確かめ（地点を入れ直したあと）: 依頼中・下書き済みの依頼の地点が消えていれば止める
export const roadUsePointGuard = (orgId, workId) => ({sql: `INSERT INTO transaction_guards(value) SELECT 0 WHERE EXISTS(SELECT 1 FROM production_road_use_requests r
  WHERE r.org_id=? AND r.work_id=? AND r.state IN ${ACTIVE} AND NOT EXISTS(SELECT 1 FROM production_location_points p
  WHERE p.org_id=r.org_id AND p.work_id=r.work_id AND p.location_key=r.location_key AND p.point_key=r.point_key))`, params: [orgId, workId]});

// 依頼の側の確かめ: 制作の版に鍵を取り（制作の保存と同じ順）、地点が無ければ止める
const pointGuard = (orgId, workId, locationKey, pointKey) => [
  {sql: 'UPDATE production_revisions SET version=version WHERE org_id=? AND work_id=?', params: [orgId, workId]},
  {sql: 'INSERT INTO transaction_guards(value) SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM production_location_points WHERE org_id=? AND work_id=? AND location_key=? AND point_key=?)',
    params: [orgId, workId, locationKey, pointKey]},
];

// スクショの写真の原本が、この作品の依頼に結んだものか（画面に返す前に確かめる）
export const readSketchDocument = (db, orgId, workId, documentId) => db.get(
  'SELECT request_key FROM production_road_use_requests WHERE org_id=? AND work_id=? AND sketch_document_id=? LIMIT 1', [orgId, workId, documentId]);

const linesJson = (row) => (row.lines ? JSON.stringify(row.lines) : null);
const strokesJson = (row) => (row.sketchStrokes ? JSON.stringify(row.sketchStrokes) : null);
// 監査に残す形（状態・線・スクショ・日付・時刻・寸法）。DB の行からも本文の正規形からも作る
export const shapeOfRow = (row) => ({state: row.state, lines: row.lines_json ? JSON.parse(row.lines_json) : null, sketchDocumentId: row.sketch_document_id ?? null,
  sketchStrokes: row.sketch_strokes_json ? JSON.parse(row.sketch_strokes_json).length : 0, startsOn: row.starts_on, endsOn: row.ends_on, startTime: row.start_time ?? null,
  endTime: row.end_time ?? null, sidewalkWidthCm: row.sidewalk_width_cm ?? null, useWidthCm: row.use_width_cm ?? null, lengthCm: row.length_cm ?? null});
// 依頼の今の印の行（直す前の確かめと監査に使う）
export const readRequestMarks = (db, orgId, workId, key) => db.all(
  'SELECT mark_no,kind,label,lat_e6,lng_e6,heading_deg FROM production_road_use_marks WHERE org_id=? AND work_id=? AND request_key=? ORDER BY mark_no', [orgId, workId, key]);
// 依頼の今の車両と使うシーンの行（無ければ null）
export const readRequestDetails = async (db, orgId, workId, key) => (await db.get(
  'SELECT vehicle_use,vehicle_count,vehicle_note,scenes_json FROM production_road_use_details WHERE org_id=? AND work_id=? AND request_key=?', [orgId, workId, key])) ?? null;
// 作品の香盤のシーン番号（使うシーンが香盤にあるかの確かめと、画面の選ぶ候補）。scenes はまだ領域フォルダへ移していない古い形の表
export const readWorkSceneNos = async (db, orgId, workId) => (await db.all(
  'SELECT scene_no FROM scenes WHERE org_id=? AND work_id=? ORDER BY id', [orgId, workId])).map((row) => row.scene_no);
// 作品の登録した台本（確定した版のある取込。確定の古い順）と、いちばん新しい確認済みの版のシーン（台本の抜粋の頁を決める元）。原本の中身は読まない。
// workflow_* はまだ領域フォルダへ移していない古い形の表
export const readWorkScripts = (db, orgId, workId) => db.all(`SELECT a.id,a.file_name,a.media_type,a.byte_length,a.extraction_json,r.scenes_json FROM workflow_raw_artifacts a
  JOIN workflow_script_reviews r ON r.org_id=a.org_id AND r.artifact_id=a.id
    AND r.version_no=(SELECT MAX(x.version_no) FROM workflow_script_reviews x WHERE x.org_id=a.org_id AND x.artifact_id=a.id)
  WHERE a.org_id=? AND a.work_id=? AND a.kind='script'
    AND EXISTS(SELECT 1 FROM workflow_script_commits c WHERE c.org_id=a.org_id AND c.artifact_id=a.id)
  ORDER BY (SELECT MAX(c.id) FROM workflow_script_commits c WHERE c.org_id=a.org_id AND c.artifact_id=a.id), a.id`, [orgId, workId]);
// 依頼の今の現場責任者の行（無ければ null）
export const readRequestLead = async (db, orgId, workId, key) => (await db.get(
  'SELECT lead_name,lead_address,lead_tel FROM production_road_use_leads WHERE org_id=? AND work_id=? AND request_key=?', [orgId, workId, key])) ?? null;
// 現場責任者を入れ直す文（lead が undefined なら今のまま。全部空なら行を消すだけ）
const leadStatements = (orgId, workId, key, lead) => (lead === undefined ? [] : [
  {sql: 'DELETE FROM production_road_use_leads WHERE org_id=? AND work_id=? AND request_key=?', params: [orgId, workId, key]},
  ...(lead.name || lead.address || lead.tel ? [{sql: 'INSERT INTO production_road_use_leads(org_id,work_id,request_key,lead_name,lead_address,lead_tel) VALUES(?,?,?,?,?,?)',
    params: [orgId, workId, key, lead.name, lead.address, lead.tel]}] : []),
]);
// 監査に残す現場責任者（字数だけ。名前・住所・電話を残さない）
const shapeOfLead = (lead) => ({leadLengths: [lead?.name?.length ?? 0, lead?.address?.length ?? 0, lead?.tel?.length ?? 0]});
// 車両と使うシーンを入れ直す文（details が undefined なら今のまま）
const detailsStatements = (orgId, workId, key, details) => (details === undefined ? [] : [
  {sql: 'DELETE FROM production_road_use_details WHERE org_id=? AND work_id=? AND request_key=?', params: [orgId, workId, key]},
  {sql: 'INSERT INTO production_road_use_details(org_id,work_id,request_key,vehicle_use,vehicle_count,vehicle_note,scenes_json) VALUES(?,?,?,?,?,?,?)',
    params: [orgId, workId, key, details.vehicles.use, details.vehicles.count, details.vehicles.note, JSON.stringify(details.scenes)]},
]);
// 監査に残す車両と使うシーン（一言は字数だけ）
const shapeOfDetails = (details) => ({vehicleUse: details.vehicles.use, vehicleCount: details.vehicles.count, vehicleNoteLength: details.vehicles.note ? details.vehicles.note.length : 0, scenes: details.scenes});
// 印を入れ直す文（marks が undefined なら今の印を残す）
const marksStatements = (orgId, workId, key, marks) => (marks === undefined ? [] : [
  {sql: 'DELETE FROM production_road_use_marks WHERE org_id=? AND work_id=? AND request_key=?', params: [orgId, workId, key]},
  ...marks.map((mark, index) => ({sql: `INSERT INTO production_road_use_marks(org_id,work_id,request_key,mark_no,kind,label,lat_e6,lng_e6,heading_deg) VALUES(?,?,?,?,?,?,?,?,?)`,
    params: [orgId, workId, key, index + 1, mark.kind, mark.label, mark.latE6, mark.lngE6, mark.heading]})),
]);
const shapeOfInput = (row, state, sketchDocumentId) => ({state, lines: row.lines, sketchDocumentId: sketchDocumentId ?? null, sketchStrokes: row.sketchStrokes ? row.sketchStrokes.length : 0,
  startsOn: row.startsOn, endsOn: row.endsOn, startTime: row.startTime, endTime: row.endTime, sidewalkWidthCm: row.sidewalkWidthCm, useWidthCm: row.useWidthCm, lengthCm: row.lengthCm,
  ...(row.marks === undefined ? {} : {marks: row.marks.length})});

export async function createRequest(db, {orgId, workId, userId, key, locationKey, pointKey, row, sketchDocumentId, details = undefined}) {
  const lead = row.lead;
  await db.batch([
    ...pointGuard(orgId, workId, locationKey, pointKey),
    {sql: `INSERT INTO production_road_use_requests(org_id,work_id,request_key,location_key,point_key,version,state,lines_json,sketch_document_id,sketch_strokes_json,
      starts_on,ends_on,start_time,end_time,sidewalk_width_cm,use_width_cm,length_cm,note,requested_by,updated_by) VALUES(?,?,?,?,?,1,'requested',?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    params: [orgId, workId, key, locationKey, pointKey, linesJson(row), sketchDocumentId ?? null, strokesJson(row), row.startsOn, row.endsOn, row.startTime, row.endTime,
      row.sidewalkWidthCm, row.useWidthCm, row.lengthCm, row.note, userId, userId]},
    ...marksStatements(orgId, workId, key, row.marks ?? []),
    ...detailsStatements(orgId, workId, key, details),
    ...leadStatements(orgId, workId, key, lead),
    {sql: AUDIT, params: [orgId, userId, 'create', 'production_road_use_request', key,
      JSON.stringify({workId, locationKey, pointKey, before: null, after: {...shapeOfInput(row, 'requested', sketchDocumentId), ...(details ? shapeOfDetails(details) : {}), ...(lead ? shapeOfLead(lead) : {})}})]},
  ]);
}

// 版と状態の止め（鍵 → 確かめ）。states は書いてよい今の状態
export const requestGuard = (orgId, workId, key, expected, states) => [
  {sql: 'UPDATE production_road_use_requests SET version=version WHERE org_id=? AND work_id=? AND request_key=?', params: [orgId, workId, key]},
  {sql: `INSERT INTO transaction_guards(value) SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM production_road_use_requests
    WHERE org_id=? AND work_id=? AND request_key=? AND version=? AND state IN (${states.map(() => '?').join(',')}))`, params: [orgId, workId, key, expected, ...states]},
];

// 直す。state は直したあとの状態（線・日付が変われば依頼中へ戻す。受け口が決める）。sketchDocumentId は新しいスクショか、今のまま（undefined）。current は読んだ行
export async function updateRequest(db, {orgId, workId, userId, key, expected, row, state, sketchDocumentId, current, currentMarks = null, details = undefined, beforeDetails = null, beforeLead = null}) {
  const keepSketch = sketchDocumentId === undefined;
  await db.batch([
    ...pointGuard(orgId, workId, current.location_key, current.point_key),
    ...requestGuard(orgId, workId, key, expected, ['requested', 'drafted']),
    {sql: `UPDATE production_road_use_requests SET version=version+1,state=?,lines_json=?,sketch_document_id=${keepSketch ? 'sketch_document_id' : '?'},sketch_strokes_json=?,
      starts_on=?,ends_on=?,start_time=?,end_time=?,sidewalk_width_cm=?,use_width_cm=?,length_cm=?,note=?,updated_by=?,updated_at=CURRENT_TIMESTAMP
      WHERE org_id=? AND work_id=? AND request_key=?`,
    params: [state, linesJson(row), ...(keepSketch ? [] : [sketchDocumentId]), strokesJson(row), row.startsOn, row.endsOn, row.startTime, row.endTime,
      row.sidewalkWidthCm, row.useWidthCm, row.lengthCm, row.note, userId, orgId, workId, key]},
    ...marksStatements(orgId, workId, key, row.marks),
    ...detailsStatements(orgId, workId, key, details),
    ...leadStatements(orgId, workId, key, row.lead),
    {sql: AUDIT, params: [orgId, userId, 'update', 'production_road_use_request', key, JSON.stringify({workId, beforeVersion: expected, afterVersion: expected + 1,
      before: {...shapeOfRow(current), ...(currentMarks ? {marks: currentMarks.length} : {}), ...(details && beforeDetails ? shapeOfDetails(beforeDetails) : {}), ...(row.lead !== undefined ? shapeOfLead(beforeLead) : {})},
      after: {...shapeOfInput(row, state, keepSketch ? current.sketch_document_id : sketchDocumentId), ...(details ? shapeOfDetails(details) : {}), ...(row.lead !== undefined ? shapeOfLead(row.lead) : {})}})]},
  ]);
  return expected + 1;
}

export async function withdrawRequest(db, {orgId, workId, userId, key, expected, current}) {
  await db.batch([
    ...requestGuard(orgId, workId, key, expected, ['requested', 'drafted']),
    {sql: "UPDATE production_road_use_requests SET version=version+1,state='withdrawn',updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE org_id=? AND work_id=? AND request_key=?",
      params: [userId, orgId, workId, key]},
    {sql: AUDIT, params: [orgId, userId, 'withdraw', 'production_road_use_request', key, JSON.stringify({workId, beforeVersion: expected, afterVersion: expected + 1,
      before: shapeOfRow(current), after: {...shapeOfRow(current), state: 'withdrawn'}})]},
  ]);
  return expected + 1;
}

// 下書きを結ぶ文（申請は一意の application_key で引く）。地点の確かめを先に積む。via はサービストークンの呼び出しの印（監査の記録に残す）
export const markDraftedStatements = ({orgId, workId, userId, key, expected, applicationKey, applicationVersionNo, via, current}) => [
  {sql: `UPDATE production_road_use_requests SET version=version+1,state='drafted',
    application_id=(SELECT a.id FROM permit_applications a WHERE a.org_id=? AND a.application_key=?),updated_by=?,updated_at=CURRENT_TIMESTAMP
    WHERE org_id=? AND work_id=? AND request_key=?`, params: [orgId, applicationKey, userId, orgId, workId, key]},
  // 下書き済みの作り直し（寸法を入れたあとなど）は redraft で残す（初めの下書きと見分ける）
  {sql: AUDIT, params: [orgId, userId, current.state === 'drafted' ? 'redraft' : 'draft', 'production_road_use_request', key, JSON.stringify({workId, beforeVersion: expected, afterVersion: expected + 1,
    applicationVersionNo, before: shapeOfRow(current), after: {...shapeOfRow(current), state: 'drafted'}, ...(via ? {via} : {})})]},
];
export const draftPointGuard = (orgId, workId, current) => pointGuard(orgId, workId, current.location_key, current.point_key);

// --- 申請書の文章を AI に書かせた記録（移行 20261201T0913。brain の D-070） ---
// day は日本時間の日付 'YYYY-MM-DD'。その日に組織が AI を呼んだ回数（結果を問わない）
export async function countAiCalls(db, orgId, day) {
  const row = await db.get('SELECT COUNT(*) AS n FROM road_use_ai_calls WHERE org_id=? AND day=?', [orgId, day]);
  return Number(row?.n ?? 0);
}
// 呼ぶ前に「呼ぶ」の行を足す。番号はその日の回数+1 で、上限に届いていれば足さずに null を返す。
// 同時に押されて同じ番号を取ろうとしたら、一意の (組織・日・番号) であとの方が断られる（呼び出し側は 409 にする）
export async function reserveAiCall(db, {orgId, day, limit, workId, key, requestVersion, userId, input}) {
  const row = await db.get(`INSERT INTO road_use_ai_calls(org_id,day,seq,work_id,request_key,request_version,input_json,created_by)
    SELECT ?,?,COUNT(*)+1,?,?,?,?,? FROM road_use_ai_calls WHERE org_id=? AND day=? HAVING COUNT(*) < ? RETURNING id`,
  [orgId, day, workId, key, requestVersion, JSON.stringify(input), userId, orgId, day, limit]);
  return row ? Number(row.id) : null;
}
// 呼んだ結果を1行足す（追記だけ）。output は検査を通した文（ok のときだけ）
export async function addAiResult(db, {orgId, callId, model, status, reason = null, output = null, usage = null}) {
  await db.run(`INSERT INTO road_use_ai_results(org_id,call_id,model,status,reason,output_json,input_tokens,output_tokens) VALUES(?,?,?,?,?,?,?,?)`,
    [orgId, callId, model, status, reason, output == null ? null : JSON.stringify(output), usage?.inputTokens ?? null, usage?.outputTokens ?? null]);
}

// --- 申請書の定型文（移行 20261202T0400。会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順2）。行は足すだけ ---
// 組織の全部の版（いま使える文は road-use-phrases-model.mjs の activePhrases が決める）
export const readPhraseRows = (db, orgId) => db.all(
  'SELECT phrase_no,version,kind,text,active FROM production_road_use_phrases WHERE org_id=? ORDER BY phrase_no,version', [orgId]);

// 定型文を足す。番号は組織の中で 101 から（同時に足して同じ番号を取り合ったら、主キーの一意で片方を断る）。→ 足した番号
export async function addPhrase(db, {orgId, userId, kind, text}) {
  const out = await db.batch([
    {sql: `INSERT INTO production_road_use_phrases(org_id,phrase_no,version,kind,text,active,created_by)
      SELECT ?, CASE WHEN COALESCE(MAX(phrase_no),0) < 101 THEN 101 ELSE MAX(phrase_no)+1 END, 1, ?, ?, 1, ? FROM production_road_use_phrases WHERE org_id=?
      RETURNING phrase_no`, params: [orgId, kind, text, userId, orgId]},
    {sql: AUDIT, params: [orgId, userId, 'add_phrase', 'production_road_use_phrase', kind, JSON.stringify({kind, length: text.length})]},
  ]);
  return Number(out[0].rows[0].phrase_no);
}

// 定型文を止める（止めた版を1つ足す）。同じ版を取り合ったら主キーの一意で片方を断る
export async function stopPhrase(db, {orgId, userId, no, version, kind, text}) {
  await db.batch([
    {sql: 'INSERT INTO production_road_use_phrases(org_id,phrase_no,version,kind,text,active,created_by) VALUES(?,?,?,?,?,0,?)', params: [orgId, no, version, kind, text, userId]},
    {sql: AUDIT, params: [orgId, userId, 'stop_phrase', 'production_road_use_phrase', String(no), JSON.stringify({kind, version})]},
  ]);
}
