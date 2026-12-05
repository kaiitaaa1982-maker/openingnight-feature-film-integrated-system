// Google の文書の目印の表 source_gdrive_documents（移行 20261127T0901。FR-CORE-DATA-076・077）の読み書き。
// 追加だけ（変更・削除は DB のトリガーが断る）。読むときは同じ文書（file_id）の行のうち最終更新がいちばん新しい行だけを返す。
// 業務の判断はしない（一覧の読み方・写しのキーの作り方は gdrive-index-model.mjs）。
import {D1_MAX_STATEMENTS} from '../d1-limits.mjs';

const COLUMNS = 'id, file_id, revision, location, kind, modified_time, imported_at';
// 同じ組織・同じ文書で、自分より新しい行（最終更新が新しい、同じなら後から取り込んだ＝revision が大きい）が無い行
const LATEST = `NOT EXISTS (SELECT 1 FROM source_gdrive_documents n WHERE n.org_id=g.org_id AND n.file_id=g.file_id
  AND (n.modified_time>g.modified_time OR (n.modified_time=g.modified_time AND n.revision>g.revision)))`;

// 1回の batch の文の数（1行1文）。残りは認証などに残す
export const MAX_GDRIVE_INDEX_ROWS = D1_MAX_STATEMENTS - 100;

// 一覧の行を、文書ごとの次の連番（revision）で足す。同じ文書に同時に足した2つ目は UNIQUE で飛ばす（DO NOTHING）。
// いまの行と同じ行を足さないのは呼び出し側（受け口）が決める。戻り値は実際に足した行の数
export async function addGdriveDocuments(db, {orgId, userId, rows}) {
  if (!rows.length) return 0;
  const results = await db.batch(rows.map((row) => ({
    sql: `INSERT INTO source_gdrive_documents(org_id,file_id,revision,location,kind,modified_time,imported_by)
      SELECT ?,?,COALESCE(MAX(p.revision),0)+1,?,?,?,? FROM source_gdrive_documents p WHERE p.org_id=? AND p.file_id=?
      ON CONFLICT (org_id,file_id,revision) DO NOTHING RETURNING id`,
    params: [orgId, row.fileId, row.location, row.kind, row.modifiedTime, userId, orgId, row.fileId],
  })));
  return results.filter((result) => result?.rows?.length).length;
}

// 組織の文書ごとのいまの行（木に並べる）
export async function listLatestGdriveDocuments(db, orgId) {
  return db.all(`SELECT ${COLUMNS} FROM source_gdrive_documents g WHERE g.org_id=? AND ${LATEST} ORDER BY g.location, g.id`, [orgId]);
}

// 文書ごとのいまの行を、ファイル ID で（取り込みの予行で、新しく足す行を数える）
export async function readGdriveDocumentsByFileId(db, orgId, fileIds) {
  if (!fileIds.length) return [];
  const out = [];
  for (let i = 0; i < fileIds.length; i += 90) {
    const part = fileIds.slice(i, i + 90);
    out.push(...await db.all(`SELECT ${COLUMNS} FROM source_gdrive_documents g WHERE g.org_id=? AND g.file_id IN (${part.map(() => '?').join(',')}) AND ${LATEST}`, [orgId, ...part]));
  }
  return out;
}

// 画面が開いた行の id から、同じ文書のいまの行（古い行の id を渡されても、いまの行だけを返す）。組織に無ければ null
export async function readLatestGdriveDocument(db, orgId, id) {
  const row = await db.get(`SELECT ${COLUMNS} FROM source_gdrive_documents g WHERE g.org_id=? AND ${LATEST}
    AND g.file_id=(SELECT s.file_id FROM source_gdrive_documents s WHERE s.org_id=? AND s.id=?)`, [orgId, orgId, id]);
  return row ?? null;
}
