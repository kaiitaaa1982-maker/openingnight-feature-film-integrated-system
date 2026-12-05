// 取引先とサービスの一覧・提案資料の取引先の絞り込みが読むもの（DB の読み取りだけ）。
// 取引先別の配信・販売リストの見出し、流通マスタ、取引先の区分（請求・連絡先情報の最新の版）、ウィンドウの種別と流通ID の対応。

// 組織のリストの見出し（取引先・種類の表示名つき。サービスの流通ID・並び順の列も。作った順）。partnerId を渡すとその取引先だけ
export async function readServiceLists(db, orgId, {partnerId = null} = {}) {
  const filter = partnerId === null ? '' : ' AND l.partner_id=?';
  return db.all(`SELECT l.id,l.partner_id,l.list_kind,l.name,l.service_name,l.distribution_code,l.sort_order,p.code AS partner_code,p.name AS partner_name,k.label AS kind_label
    FROM partner_lists l JOIN partners p ON p.org_id=l.org_id AND p.id=l.partner_id JOIN partner_list_kinds k ON k.code=l.list_kind
    WHERE l.org_id=?${filter} ORDER BY l.id`, partnerId === null ? [orgId] : [orgId, partnerId]);
}

// 流通マスタ。code → {distribution_name, transaction_method, sales_type}
export async function readDistributionMaster(db) {
  const rows = await db.all('SELECT code,distribution_name,transaction_method,sales_type FROM distribution_master');
  return new Map(rows.map((row) => [row.code, row]));
}

// 取引先の区分（最新の版の roles_json）。partner_id → ['agency', …]
export async function readPartnerRoles(db, orgId) {
  const rows = await db.all(`SELECT v.partner_id,v.roles_json FROM partner_profile_versions v WHERE v.org_id=?
    AND v.version_no=(SELECT MAX(x.version_no) FROM partner_profile_versions x WHERE x.org_id=v.org_id AND x.partner_id=v.partner_id)`, [orgId]);
  const out = new Map();
  for (const row of rows) {
    let roles = [];
    try { roles = JSON.parse(row.roles_json || '[]'); } catch (error) { if (!(error instanceof SyntaxError)) throw error; roles = []; }
    out.set(row.partner_id, Array.isArray(roles) ? roles : []);
  }
  return out;
}

// 取引先1件（組織で絞る）
export async function readPartner(db, orgId, partnerId) {
  return db.get('SELECT id,code,name,kind FROM partners WHERE org_id=? AND id=?', [orgId, partnerId]);
}

// ウィンドウの種別（最新の版）と流通ID の対応。[{type_key, distribution_code}]
export async function readWindowTypeDistributions(db, orgId) {
  return db.all(`SELECT t.type_key,d.distribution_code FROM release_window_types t
    JOIN release_window_type_distributions d ON d.org_id=t.org_id AND d.type_id=t.id
      AND d.version_no=(SELECT MAX(x.version_no) FROM release_window_type_versions x WHERE x.org_id=t.org_id AND x.type_id=t.id)
    WHERE t.org_id=? ORDER BY t.type_key,d.distribution_code`, [orgId]);
}
