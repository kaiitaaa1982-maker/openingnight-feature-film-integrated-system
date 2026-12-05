// 置き場（R2）の同期の記録（移行 20261201T1617_business_data_sync_runs）の読み書き。件数だけを持ち、名前・キー・中身は持たない。
// 会社ルートの plans/2026-11-30-business-data-versions.md の手順4・6。要件 FR-CORE-DATA-085・086
import {SYNC_RUN_COUNT_FIELDS} from './business-data-sync-model.mjs';

const COLUMNS = {uploadedNew: 'uploaded_new', replaced: 'replaced', unchanged: 'unchanged', importedNew: 'imported_new', versionsNew: 'versions_new', rejected: 'rejected'};

// run は business-data-sync-model.mjs の normalizeSyncRun が返した形。戻り値は足した行の id
export async function addBusinessDataSyncRun(db, {orgId, userId, run}) {
  const row = await db.get(`INSERT INTO business_data_sync_runs(org_id,ran_at,status,stage,uploaded_new,replaced,unchanged,imported_new,versions_new,rejected,created_by)
    VALUES(?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
  [orgId, run.ranAt, run.status, run.stage, ...SYNC_RUN_COUNT_FIELDS.map((field) => run.counts[field]), userId]);
  return Number(row.id);
}

// 新しい順に limit 件
export async function readBusinessDataSyncRuns(db, orgId, {limit = 48} = {}) {
  const rows = await db.all(`SELECT id, ran_at, status, stage, uploaded_new, replaced, unchanged, imported_new, versions_new, rejected
    FROM business_data_sync_runs WHERE org_id=? ORDER BY id DESC LIMIT ?`, [orgId, limit]);
  return rows.map((row) => ({id: Number(row.id), ranAt: row.ran_at, status: row.status, stage: row.stage ?? null,
    counts: Object.fromEntries(SYNC_RUN_COUNT_FIELDS.map((field) => [field, Number(row[COLUMNS[field]])]))}));
}
