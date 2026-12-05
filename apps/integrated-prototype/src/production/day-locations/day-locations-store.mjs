// 撮影日の詳細に出すロケ地（会社ルートの plans/2026-11-23-location-scout.md の手順7）の DB の読み取り。どの読み取りも組織（org_id）と作品で絞る。
// 撮影日に使うロケ地（その日に割り当てたシーンのロケ地）の、ロケ地・駐車場・地点と写真・手書きの線・配置図・部屋割り・道路使用を、
// ロケ地の数によらず1回の読み取りの一括（1つの時点）で読む。道路使用に結んだ申請があるときだけ、申請の最新の版と提出先を2回目の一括で読む（ロケ地ごとに回さない）
import {latestVersionsQuery, officeSettingsQuery} from '../../preprod/permits/permit-store.mjs';
import {REQUEST_COLUMNS} from '../road-use/road-use-store.mjs';

// その撮影日に割り当てたシーンのロケ地（値の置き場は 組織・作品・撮影日）
const DAY_LOCATIONS = `SELECT s.location_key FROM day_scene_assignments a JOIN production_scene_details s ON s.org_id=a.org_id AND s.work_id=a.work_id AND s.scene_id=a.scene_id
  WHERE a.org_id=? AND a.work_id=? AND a.shooting_day_id=? AND s.location_key IS NOT NULL`;
const DAY_DATE = 'SELECT d.shoot_date FROM shooting_days d WHERE d.org_id=? AND d.work_id=? AND d.id=?';

export async function readDayLocationSources(db, orgId, workId, dayId) {
  const scope = [orgId, workId], day = [orgId, workId, dayId];
  const here = (sql, alias = '') => ({sql: `${sql} AND ${alias}location_key IN (${DAY_LOCATIONS})`, params: [...scope, ...day]});
  const [days, dayScenes, locations, parkings, points, pointPhotos, plans, layoutHeads, zones, equipment, wires, layoutPhotos,
    appearances, characters, calls, tierHeads, tiers, roomHeads, roomRows, revisions, requests, requestDetails] = await db.readBatch([
    {sql: 'SELECT id,shoot_date,unit,label FROM shooting_days WHERE org_id=? AND work_id=? AND id=?', params: day},
    {sql: `SELECT a.scene_id,a.sequence_order,sc.scene_no,s.location_key FROM day_scene_assignments a JOIN scenes sc ON sc.org_id=a.org_id AND sc.id=a.scene_id
      LEFT JOIN production_scene_details s ON s.org_id=a.org_id AND s.work_id=a.work_id AND s.scene_id=a.scene_id
      WHERE a.org_id=? AND a.work_id=? AND a.shooting_day_id=? ORDER BY a.sequence_order,a.scene_id`, params: day},
    {sql: `SELECT key,name,address,floor,green_room,parking,facilities,contact,note FROM production_locations WHERE org_id=? AND work_id=? AND key IN (${DAY_LOCATIONS})`,
      params: [...scope, ...day]},
    here('SELECT location_key,parking_no,name,address,map_url,note FROM production_location_parkings WHERE org_id=? AND work_id=?'),
    here('SELECT location_key,point_key,point_no,name,lat_e6,lng_e6,map_url,note FROM production_location_points WHERE org_id=? AND work_id=?'),
    here(`SELECT p.location_key,p.point_key,p.photo_no,p.document_id,d.file_name FROM production_location_point_photos p
      JOIN source_documents d ON d.org_id=p.org_id AND d.id=p.document_id WHERE p.org_id=? AND p.work_id=?`, 'p.'),
    here('SELECT location_key,strokes_json FROM production_location_plans WHERE org_id=? AND work_id=?'),
    here('SELECT location_key,version,smoking FROM production_location_layouts WHERE org_id=? AND work_id=?'),
    here('SELECT location_key,zone_key,zone_no,kind,name,x_e4,y_e4,w_e4,h_e4,capacity,note FROM production_location_zones WHERE org_id=? AND work_id=?'),
    here('SELECT location_key,zone_key,equipment_key,equipment_no,name,quantity,note FROM production_location_equipment WHERE org_id=? AND work_id=?'),
    here('SELECT location_key,wire_no,kind,points_json FROM production_location_wires WHERE org_id=? AND work_id=?'),
    here(`SELECT p.location_key,p.photo_no,p.zone_key,p.equipment_key,p.document_id,d.file_name FROM production_location_layout_photos p
      JOIN source_documents d ON d.org_id=p.org_id AND d.id=p.document_id WHERE p.org_id=? AND p.work_id=?`, 'p.'),
    // 部屋割りの材料（出演・役・入り・格）は、わざとロケ地で絞らず作品と撮影日で読む。ロケ地ごとの出る人（R6）は model の roomDaysView が
    // その日のロケ地のシーンで絞る（部屋割りの受け口 readRoomSources と同じ材料を、ロケ地ごとに読み直さずに1回で渡すため）
    {sql: `SELECT a.scene_id,a.character_key FROM production_appearances a WHERE a.org_id=? AND a.work_id=?
      AND a.scene_id IN (SELECT x.scene_id FROM day_scene_assignments x WHERE x.org_id=? AND x.work_id=? AND x.shooting_day_id=?)`, params: [...scope, ...day]},
    {sql: 'SELECT key,name,actor_name FROM production_characters WHERE org_id=? AND work_id=? ORDER BY key', params: scope},
    {sql: 'SELECT day_id,character_key,call_time FROM production_calls WHERE org_id=? AND work_id=? AND day_id=?', params: day},
    {sql: 'SELECT version FROM production_character_tier_heads WHERE org_id=? AND work_id=?', params: scope},
    {sql: 'SELECT character_key,tier FROM production_character_tiers WHERE org_id=? AND work_id=?', params: scope},
    {sql: `SELECT r.location_key,r.day_id,r.version,r.confirmed_at,r.confirmed_inputs,u.display_name AS confirmed_name FROM production_room_assignments r
      LEFT JOIN users u ON u.id=r.confirmed_by WHERE r.org_id=? AND r.work_id=? AND r.day_id=?`, params: day},
    {sql: `SELECT location_key,day_id,character_key,row_no,zone_key,rules,source,reason FROM production_room_assignment_rows
      WHERE org_id=? AND work_id=? AND day_id=? ORDER BY location_key,row_no`, params: day},
    {sql: 'SELECT version FROM production_revisions WHERE org_id=? AND work_id=?', params: scope},
    // 道路使用: 撮影日が使う日の間に入る、取り下げでない依頼
    {sql: `SELECT ${REQUEST_COLUMNS} FROM production_road_use_requests WHERE org_id=? AND work_id=? AND state<>'withdrawn'
      AND starts_on<=(${DAY_DATE}) AND COALESCE(ends_on,starts_on)>=(${DAY_DATE}) AND location_key IN (${DAY_LOCATIONS}) ORDER BY starts_on,request_key`,
    params: [...scope, ...day, ...day, ...day]},
    // 道路使用の依頼の車両と使うシーン（作品の分。依頼の行に合わせて読む）
    {sql: 'SELECT request_key,vehicle_use,vehicle_count,vehicle_note,scenes_json FROM production_road_use_details WHERE org_id=? AND work_id=?', params: scope},
  ]);
  const applicationIds = [...new Set(requests.map((r) => r.application_id).filter((id) => id != null).map(Number))];
  const [versions, offices] = applicationIds.length ? await db.readBatch([latestVersionsQuery(orgId, applicationIds), officeSettingsQuery(orgId)]) : [[], []];
  return {day: days[0] ?? null, dayScenes, locations, parkings, points, pointPhotos, plans, layoutHeads, zones, equipment, wires, layoutPhotos, appearances, characters, calls,
    tierVersion: Number(tierHeads[0]?.version ?? 0), tiers, roomHeads, roomRows, productionVersion: Number(revisions[0]?.version ?? 0), requests, requestDetails, versions, offices};
}
