// 番販作品一覧（88列）が窓のほかに読むもの: 提案資料の作品情報・作品マスタ（あらすじ・クレジット・映像版とタグ）・作品の商品・更新日。
// DB の読み取りだけ。作品は呼び出し側が権限で絞った ID の一覧で渡す。どれも最新の版だけを返す。
const IN_CHUNK = 200;
const chunks = (ids) => { const out = []; for (let i = 0; i < ids.length; i += IN_CHUNK) out.push(ids.slice(i, i + IN_CHUNK)); return out; };
const marks = (n) => Array.from({length: n}, () => '?').join(',');

export async function readBanpanExtras(db, orgId, workIds) {
  const profile = new Map(), catalog = new Map(), products = new Map(), updated = new Map();
  for (const ids of chunks(workIds)) {
    const q = marks(ids.length), p = [orgId, ...ids];
    for (const row of await db.all(`SELECT * FROM work_proposal_profiles x WHERE x.org_id=? AND x.work_id IN (${q})
      AND x.revision=(SELECT MAX(y.revision) FROM work_proposal_profiles y WHERE y.org_id=x.org_id AND y.work_id=x.work_id)`, p)) profile.set(row.work_id, row);
    const latest = await db.all(`SELECT x.work_id,x.revision,x.synopsis_long,x.synopsis_short,x.production_year,x.created_at FROM catalog_profiles x WHERE x.org_id=? AND x.work_id IN (${q})
      AND x.revision=(SELECT MAX(y.revision) FROM catalog_profiles y WHERE y.org_id=x.org_id AND y.work_id=x.work_id)`, p);
    for (const row of latest) catalog.set(row.work_id, {profile: row, credits: [], editions: [], tags: []});
    if (latest.length) {
      const keys = latest.flatMap((r) => [r.work_id, r.revision]);
      const pairs = latest.map(() => '(work_id=? AND revision=?)').join(' OR ');
      for (const row of await db.all(`SELECT work_id,position,role,name FROM catalog_credits WHERE org_id=? AND (${pairs}) ORDER BY work_id,position`, [orgId, ...keys])) catalog.get(row.work_id).credits.push(row);
      for (const row of await db.all(`SELECT work_id,edition_key,runtime_seconds,aspect_ratio,rating_code FROM catalog_editions WHERE org_id=? AND (${pairs}) ORDER BY work_id,edition_key`, [orgId, ...keys])) catalog.get(row.work_id).editions.push(row);
      for (const row of await db.all(`SELECT work_id,edition_key,kind,value FROM catalog_edition_tags WHERE org_id=? AND (${pairs}) ORDER BY work_id,edition_key,kind,value`, [orgId, ...keys])) catalog.get(row.work_id).tags.push(row);
    }
    for (const row of await db.all(`SELECT pw.work_id,p.sku FROM product_works pw JOIN products p ON p.org_id=pw.org_id AND p.id=pw.product_id WHERE pw.org_id=? AND pw.work_id IN (${q}) ORDER BY p.sku`, p)) {
      if (!products.has(row.work_id)) products.set(row.work_id, []);
      products.get(row.work_id).push({sku: row.sku});
    }
    for (const row of await db.all(`SELECT w.work_id,MAX(v.created_at) AS at FROM work_release_windows w JOIN work_release_window_versions v ON v.org_id=w.org_id AND v.window_id=w.id
      WHERE w.org_id=? AND w.work_id IN (${q}) GROUP BY w.work_id`, p)) updated.set(row.work_id, row.at);
  }
  for (const [workId, row] of profile) if (!updated.has(workId) || String(row.created_at) > String(updated.get(workId))) updated.set(workId, row.created_at);
  for (const [workId, row] of catalog) if (!updated.has(workId) || String(row.profile.created_at) > String(updated.get(workId))) updated.set(workId, row.profile.created_at);
  return {profile, catalog, products, updated};
}
