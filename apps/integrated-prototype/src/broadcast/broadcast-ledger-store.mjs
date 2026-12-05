// 放送の売上とウィンドウ（作品×放送局）の一覧の読み取り。組織で絞って読み、見てよい作品で絞るのは受け口が行う。
// 読むもの: 放送の販売契約（最新の条件版の販路が放送）、放送枠の最新版（提案の下書きのうちに削除した枠を除く）、実放送の回数と最終日、
// 放送枠に紐付けた売上（有効な報告だけ。放送枠×計上月の税抜の和）、放送枠に紐付いていない放送の売上（作品×取引先×計上月の税抜の和）、契約を指す取引先別リストの明細の許諾回数、作品の放送の系統のリリースウィンドウ。
// 1回の読み取りの一括（readBatch）で読む。値は組織の ID だけ（D1 の1文の値の上限に当たらない）。

const AGREEMENTS = `SELECT a.id AS agreement_id,a.work_id,a.partner_id,p.name AS partner_name,a.contract_code,t.license_start,t.license_end,t.expected_amount_yen
  FROM sales_agreements a JOIN partners p ON p.org_id=a.org_id AND p.id=a.partner_id
  JOIN sales_agreement_term_versions t ON t.org_id=a.org_id AND t.agreement_id=a.id
    AND t.version_no=(SELECT MAX(z.version_no) FROM sales_agreement_term_versions z WHERE z.org_id=a.org_id AND z.agreement_id=a.id)
  WHERE a.org_id=? AND t.channel='broadcast'`;
const SLOTS = `SELECT v.slot_id,v.work_id,v.agreement_id,v.customer_partner_id,v.station_name,v.broadcast_month,v.planned_runs,v.status
  FROM broadcast_slot_versions v
  WHERE v.org_id=? AND v.revision=(SELECT MAX(z.revision) FROM broadcast_slot_versions z WHERE z.org_id=v.org_id AND z.slot_id=v.slot_id)
    AND NOT EXISTS(SELECT 1 FROM broadcast_proposal_draft_deletions dd WHERE dd.org_id=v.org_id AND dd.slot_id=v.slot_id)`;
const AIRINGS = 'SELECT slot_id,SUM(run_count) AS runs,MAX(aired_on) AS last_aired_on FROM broadcast_airings WHERE org_id=? GROUP BY slot_id';
const SALES = `SELECT l.slot_id,s.accounting_month,SUM(s.amount_ex_tax) AS amount_ex_tax
  FROM broadcast_sale_links l JOIN sale_lines s ON s.org_id=l.org_id AND s.id=l.sale_id
  JOIN report_imports r ON r.org_id=s.org_id AND r.id=s.report_id
  WHERE l.org_id=? AND r.status='active' GROUP BY l.slot_id,s.accounting_month`;
// 放送枠に紐付いていない放送の売上。放送の系統は最新の流通分類の流通ID が、流通の名前「放送」か分類の系統 broadcast のもの
// （放送ウィンドウの受け口の broadcastCodes と同じ決め方）。提案の下書きのうちに削除した枠への紐付けは、紐付いていないものとして数える
const UNLINKED_SALES = `SELECT s.work_id,s.partner_id,p.name AS partner_name,s.accounting_month,SUM(s.amount_ex_tax) AS amount_ex_tax
  FROM sale_lines s JOIN report_imports r ON r.org_id=s.org_id AND r.id=s.report_id
  JOIN partners p ON p.org_id=s.org_id AND p.id=s.partner_id
  JOIN sale_distribution_versions d ON d.org_id=s.org_id AND d.sale_id=s.id
    AND d.version_no=(SELECT MAX(x.version_no) FROM sale_distribution_versions x WHERE x.org_id=s.org_id AND x.sale_id=s.id)
  LEFT JOIN distribution_types t ON t.code=d.distribution_code
  LEFT JOIN distribution_master m ON m.code=d.distribution_code
  WHERE s.org_id=? AND r.status='active' AND (t.family='broadcast' OR m.distribution_name='放送')
    AND NOT EXISTS(SELECT 1 FROM broadcast_sale_links l WHERE l.org_id=s.org_id AND l.sale_id=s.id
      AND NOT EXISTS(SELECT 1 FROM broadcast_proposal_draft_deletions dd WHERE dd.org_id=l.org_id AND dd.slot_id=l.slot_id))
  GROUP BY s.work_id,s.partner_id,p.name,s.accounting_month`;
// 契約を指す明細が複数あるときは、新しい明細（ID の大きいもの）の許諾回数を使う
const LICENSED = `SELECT v.agreement_id,t.licensed_runs,v.entry_id
  FROM partner_list_entry_versions v
  JOIN broadcast_entry_term_versions t ON t.org_id=v.org_id AND t.entry_id=v.entry_id
    AND t.version_no=(SELECT MAX(x.version_no) FROM broadcast_entry_term_versions x WHERE x.org_id=t.org_id AND x.entry_id=t.entry_id)
  WHERE v.org_id=? AND v.agreement_id IS NOT NULL
    AND v.version_no=(SELECT MAX(z.version_no) FROM partner_list_entry_versions z WHERE z.org_id=v.org_id AND z.entry_id=v.entry_id)
  ORDER BY v.entry_id`;
const WINDOWS = `SELECT w.work_id,t.type_key,v.start_on,v.end_on,v.announce_on
  FROM work_release_windows w JOIN release_window_types t ON t.org_id=w.org_id AND t.id=w.type_id
  JOIN release_window_type_versions tv ON tv.org_id=t.org_id AND tv.type_id=t.id
    AND tv.version_no=(SELECT MAX(x.version_no) FROM release_window_type_versions x WHERE x.org_id=t.org_id AND x.type_id=t.id)
  JOIN work_release_window_versions v ON v.org_id=w.org_id AND v.window_id=w.id
    AND v.version_no=(SELECT MAX(x.version_no) FROM work_release_window_versions x WHERE x.org_id=w.org_id AND x.window_id=w.id)
  WHERE w.org_id=? AND tv.family='broadcast' AND v.status<>'withdrawn'`;
const LATEST_IMPORT = "SELECT MAX(created_at) AS at FROM report_imports WHERE org_id=? AND status='active' AND kind='broadcast'";

export async function readBroadcastLedgerSource(db, orgId) {
  const [agreements, slots, airings, sales, unlinked, licensed, windows, latest] = await db.readBatch(
    [AGREEMENTS, SLOTS, AIRINGS, SALES, UNLINKED_SALES, LICENSED, WINDOWS, LATEST_IMPORT].map((sql) => ({sql, params: [orgId]})));
  const byAgreement = new Map();
  for (const row of licensed) byAgreement.set(row.agreement_id, {agreement_id: row.agreement_id, licensed_runs: row.licensed_runs});
  return {
    agreements, slots,
    airings: airings.map((a) => ({slot_id: a.slot_id, runs: Number(a.runs), last_aired_on: a.last_aired_on})),
    sales: sales.map((s) => ({slot_id: s.slot_id, accounting_month: s.accounting_month, amount_ex_tax: Number(s.amount_ex_tax)})),
    unlinked: unlinked.map((u) => ({work_id: u.work_id, partner_id: u.partner_id, partner_name: u.partner_name,
      accounting_month: u.accounting_month, amount_ex_tax: Number(u.amount_ex_tax)})),
    licensed: [...byAgreement.values()], windows,
    latestImportAt: latest[0]?.at ?? null,
  };
}

// 組織の作品（受け口が財務の権限で絞る）
export function readOrgWorks(db, orgId) {
  return db.all('SELECT id,project_id,code,title FROM works WHERE org_id=?', [orgId]);
}
