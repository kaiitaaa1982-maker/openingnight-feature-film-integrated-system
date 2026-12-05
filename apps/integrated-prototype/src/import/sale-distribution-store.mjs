// 取込で決めた流通区分を、売上の明細の流通区分の最初の版（sale_distribution_versions の version_no 1）として書く文。
// 取込の登録（app.mjs の commitImport）が、sale_lines を入れたのと同じ1回の batch の後ろに足す。明細は報告番号・原本の指紋・原本の行で引く。
// 版は追記だけ（あとから人が直すときは帳票センターの分類で版を足す）。精算方式は決めないので unverified。
import {DISTRIBUTION_REASON} from './distribution-mapping-model.mjs';

export function saleDistributionStatement({orgId, userId, reportKey, contentHash, sourceRow, code}) {
  return {
    sql: `INSERT INTO sale_distribution_versions(org_id,sale_id,version_no,distribution_code,territory,service_name,settlement_method,reason,created_by)
      VALUES(?,(SELECT s.id FROM sale_lines s JOIN report_imports r ON r.org_id=s.org_id AND r.id=s.report_id WHERE s.org_id=? AND r.report_key=? AND r.content_hash=? AND s.source_row=?),1,?,NULL,NULL,'unverified',?,?)`,
    params: [orgId, orgId, reportKey, contentHash, sourceRow, code, DISTRIBUTION_REASON, userId],
  };
}
