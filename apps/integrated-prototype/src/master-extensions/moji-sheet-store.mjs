// 文字資料（115列）が読むもの: パッケージの商品・商品と作品の結び付き・商品の仕様の最新の版と発売元・販売元の名前・
// 作品マスタの最新の版で商品に結んだ映像版・作品の窓（種別ごとの最新の版）。作品情報とあらすじ・クレジットは番販作品一覧と同じ readBanpanExtras で読む。
// DB の読み取りだけ。権限での絞り込みは呼び出し側が、作品の ID の集合で行う。
import {readBanpanExtras} from '../sales-ops/banpan-catalog-store.mjs';

export async function readMojiSheet(db, orgId) {
  const products = await db.all("SELECT p.id,p.sku,p.name FROM products p WHERE p.org_id=? AND p.channel='package' ORDER BY p.sku,p.id", [orgId]);
  const links = await db.all(`SELECT pw.product_id,pw.work_id,w.code,w.title FROM product_works pw
    JOIN products p ON p.org_id=pw.org_id AND p.id=pw.product_id JOIN works w ON w.org_id=pw.org_id AND w.id=pw.work_id
    WHERE pw.org_id=? AND p.channel='package' ORDER BY pw.product_id,w.code,w.id`, [orgId]);
  const masters = await db.all(`SELECT x.*,pub.name AS publisher_name,dis.name AS distributor_name FROM product_master_profile_versions x
    JOIN products p ON p.org_id=x.org_id AND p.id=x.product_id
    LEFT JOIN partners pub ON pub.org_id=x.org_id AND pub.id=x.publisher_partner_id
    LEFT JOIN partners dis ON dis.org_id=x.org_id AND dis.id=x.distributor_partner_id
    WHERE x.org_id=? AND p.channel='package' AND x.revision=(SELECT MAX(y.revision) FROM product_master_profile_versions y WHERE y.org_id=x.org_id AND y.product_id=x.product_id)`, [orgId]);
  const bindings = await db.all(`SELECT b.product_id,b.work_id,b.edition_key FROM catalog_product_editions b WHERE b.org_id=?
    AND b.revision=(SELECT MAX(y.revision) FROM catalog_profiles y WHERE y.org_id=b.org_id AND y.work_id=b.work_id)`, [orgId]);
  const windows = await db.all(`SELECT w.work_id,t.type_key,w.territory,tv.default_territory,v.start_on,v.announce_on,v.date_precision,v.timing_raw,v.status
    FROM work_release_windows w JOIN release_window_types t ON t.org_id=w.org_id AND t.id=w.type_id
    JOIN release_window_type_versions tv ON tv.org_id=t.org_id AND tv.type_id=t.id
      AND tv.version_no=(SELECT MAX(x.version_no) FROM release_window_type_versions x WHERE x.org_id=t.org_id AND x.type_id=t.id)
    JOIN work_release_window_versions v ON v.org_id=w.org_id AND v.window_id=w.id
      AND v.version_no=(SELECT MAX(x.version_no) FROM work_release_window_versions x WHERE x.org_id=w.org_id AND x.window_id=w.id)
    WHERE w.org_id=? ORDER BY w.work_id,w.id`, [orgId]);
  return {products, links, masters, bindings, windows};
}

// 作品情報・作品マスタ（番販作品一覧と同じ読み取り。作品は権限で絞った ID の一覧で渡す）
export const readMojiWorkExtras = (db, orgId, workIds) => readBanpanExtras(db, orgId, workIds);
