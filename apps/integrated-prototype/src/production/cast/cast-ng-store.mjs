// キャストの NG 日（移行 20261203T0036_cast_ng_days の cast_ng_receipts・cast_ng_days）の読み書きと、重なりを導く材料の読み取り。
// 業務の判断はしない（入力の判定・いまの NG 日・重なりは cast-ng-model、見せる範囲は受け口が決める）。
// 監査の記録には、キャストの ID・件数・日付だけを残し、氏名・連絡先は残さない（FR-PROD-CAST-024）。

export const readReceiptRows = (db, orgId, castId) => db.all(
  'SELECT id,cast_id,period_from,period_to,received_on,channel,note,entered_at FROM cast_ng_receipts WHERE org_id=? AND cast_id=? ORDER BY id', [orgId, castId]);

export const readNgDayRows = (db, orgId, castId = null) => (castId == null
  ? db.all('SELECT id,cast_id,kind,receipt_id,withdraws_id,ng_date,time_band,time_from,time_to,certainty,reason,entered_at FROM cast_ng_days WHERE org_id=? ORDER BY id', [orgId])
  : db.all('SELECT id,cast_id,kind,receipt_id,withdraws_id,ng_date,time_band,time_from,time_to,certainty,reason,entered_at FROM cast_ng_days WHERE org_id=? AND cast_id=? ORDER BY id', [orgId, castId]));

export const readNgDay = (db, orgId, dayId) => db.get(
  `SELECT d.id,d.cast_id,d.kind,d.ng_date,(SELECT w.id FROM cast_ng_days w WHERE w.org_id=d.org_id AND w.withdraws_id=d.id) AS withdrawn_by
   FROM cast_ng_days d WHERE d.org_id=? AND d.id=?`, [orgId, dayId]);

// 撮影日に割り当てたシーンと、そのシーンに出る役（重なりの材料。作品と日付で絞る）
const SCHEDULE_SQL = `SELECT d.work_id,d.id AS day_id,d.shoot_date,s.id AS scene_id,s.scene_no,p.character_key
   FROM shooting_days d
   JOIN day_scene_assignments a ON a.org_id=d.org_id AND a.shooting_day_id=d.id
   JOIN scenes s ON s.org_id=a.org_id AND s.id=a.scene_id
   JOIN production_appearances p ON p.org_id=s.org_id AND p.scene_id=s.id
   WHERE d.org_id=? AND d.shoot_date>=?`;
export const readScheduleRows = (db, orgId, {workId = null, from}) => (workId == null
  ? db.all(`${SCHEDULE_SQL} ORDER BY d.shoot_date,d.id,s.scene_no`, [orgId, from])
  : db.all(`${SCHEDULE_SQL} AND d.work_id=? ORDER BY d.shoot_date,d.id,s.scene_no`, [orgId, from, workId]));

const nextIds = async (db) => {
  const [receipt, day] = await Promise.all([
    db.get('SELECT COALESCE(MAX(id),0)+1 AS n FROM cast_ng_receipts'),
    db.get('SELECT COALESCE(MAX(id),0)+1 AS n FROM cast_ng_days'),
  ]);
  return {receipt: Number(receipt.n), day: Number(day.n)};
};

const audit = (orgId, actorId, entityType, entityId, detail) => ({
  sql: 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)',
  params: [orgId, actorId, 'create', entityType, String(entityId), JSON.stringify(detail)]});

// 受け取りを1件と、その NG 日を同じ batch で足す。期間の外の日は DB のトリガーも断る
export async function addReceipt(db, {orgId, actorId, castId, input}) {
  const ids = await nextIds(db);
  await db.batch([
    {sql: 'INSERT INTO cast_ng_receipts(id,org_id,cast_id,period_from,period_to,received_on,channel,note,entered_by) VALUES(?,?,?,?,?,?,?,?,?)',
      params: [ids.receipt, orgId, castId, input.periodFrom, input.periodTo, input.receivedOn, input.channel, input.note, actorId]},
    ...input.days.map((d, index) => ({
      sql: "INSERT INTO cast_ng_days(id,org_id,cast_id,kind,receipt_id,ng_date,time_band,time_from,time_to,certainty,entered_by) VALUES(?,?,?,'add',?,?,?,?,?,?,?)",
      params: [ids.day + index, orgId, castId, ids.receipt, d.date, d.timeBand, d.timeFrom, d.timeTo, d.certainty, actorId]})),
    audit(orgId, actorId, 'cast_ng_receipt', ids.receipt, {castId, periodFrom: input.periodFrom, periodTo: input.periodTo, days: input.days.length}),
  ]);
  return ids.receipt;
}

// NG 日を1つ取り下げる（元の行を指す取り下げの行を足す）。二度目は UNIQUE が断る
export async function addWithdraw(db, {orgId, actorId, day, reason}) {
  const {day: id} = await nextIds(db);
  await db.batch([
    {sql: "INSERT INTO cast_ng_days(id,org_id,cast_id,kind,withdraws_id,ng_date,reason,entered_by) VALUES(?,?,?,'withdraw',?,?,?,?)",
      params: [id, orgId, Number(day.cast_id), Number(day.id), day.ng_date, reason, actorId]},
    audit(orgId, actorId, 'cast_ng_day', id, {castId: Number(day.cast_id), kind: 'withdraw', withdrawsId: Number(day.id)}),
  ]);
  return id;
}
