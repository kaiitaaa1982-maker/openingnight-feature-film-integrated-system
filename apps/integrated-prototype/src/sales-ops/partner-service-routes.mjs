// 営業基幹「取引先とサービスの一覧」の API（読み取りだけ）。取引先 → サービス → 流通ID（流通名）→ 販売方式 → 並び順。
// - GET /api/partner-services: 一覧と集計（JSON）
// - GET /api/partner-services/export.xlsx: 同じ一覧の Excel（一覧と _条件）
// 見られるのは制作担当以外（取引先別の配信・販売リスト・取引先の区分と同じ）。組織は identity の組織だけ。
import {encodeReportXlsx} from '../xlsx-report.mjs';
import {dateTimeJst} from '../ui/format.mjs';
import {PARTNER_ROLES} from '../partners/partner-profile.mjs';
import {readServiceLists, readDistributionMaster, readPartnerRoles} from './partner-service-store.mjs';
import {partnerServiceRows, partnerServiceCounts, SERVICE_COLUMNS, SERVICE_SHEET, SERVICE_CONDITION_SHEET} from './partner-service-model.mjs';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const attachment = (name, ascii) => `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(String(name).toWellFormed())}`;
const ROLE_LABELS = Object.freeze({agency: '代理店', broadcaster: '放送局', customer: '得意先', supplier: '仕入先', rights_holder: '権利元'});
const stampJst = (iso) => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10).replaceAll('-', '');

export function registerPartnerServiceRoutes(app, {db, bad}) {
  async function report(i) {
    const [lists, master, roles] = await Promise.all([readServiceLists(db, i.org_id), readDistributionMaster(db), readPartnerRoles(db, i.org_id)]);
    const rows = partnerServiceRows(lists, {master, roles, roleLabels: ROLE_LABELS});
    return {rows, counts: partnerServiceCounts(rows, roles), dataAsOf: new Date().toISOString()};
  }

  app.get('/api/partner-services', async (c) => {
    const i = c.get('identity');
    if (i.role === 'production') return bad(c, '営業基幹は担当範囲外です', 403);
    const {rows, counts, dataAsOf} = await report(i);
    return c.json({ok: true, columns: SERVICE_COLUMNS, rows, counts, roleLabels: {agency: PARTNER_ROLES.agency, broadcaster: PARTNER_ROLES.broadcaster}, dataAsOf});
  });

  app.get('/api/partner-services/export.xlsx', async (c) => {
    const i = c.get('identity');
    if (i.role === 'production') return bad(c, '営業基幹は担当範囲外です', 403);
    const {rows, counts, dataAsOf} = await report(i);
    const conditions = [
      {item: '資料', value: '取引先とサービスの一覧'},
      {item: '並び', value: '並び順（リストの並び順の列。列の無い古いリストは作った順）。流通ID の無いリストは後ろに出す'},
      {item: 'サービス', value: '取引先別の配信・販売リストの1件（流通ID の列のあるもの。列の無い古いリストは名前の頭の「流通ID｜」を読む）'},
      {item: '販売方式', value: '流通マスタの販売種別（無ければ取引の方式）'},
      {item: '取引先の区分', value: '取引先の請求・連絡先情報の最新の版の区分（代理店・放送局など）'},
      {item: '件数', value: `取引先 ${counts.partners}社・サービス ${counts.services}件・代理店 ${counts.agencies}社・放送局 ${counts.broadcasters}社・流通ID の無いリスト ${counts.withoutCode}件`},
      {item: 'データ時点', value: `${dateTimeJst(dataAsOf)}（日本時間）`},
    ];
    const sheets = [
      {name: SERVICE_SHEET, titleBand: false, freezeCols: 0, columns: SERVICE_COLUMNS.map(({key, label, type}) => ({key, label, type})), rows},
      {name: SERVICE_CONDITION_SHEET, titleBand: false, freezeCols: 0, columns: [{key: 'item', label: '項目', type: 'text', width: 20}, {key: 'value', label: '内容', type: 'text', wrap: true, width: 90}], rows: conditions},
    ];
    const stamp = stampJst(dataAsOf);
    return new Response(encodeReportXlsx({sheets}), {headers: {'content-type': XLSX_TYPE,
      'content-disposition': attachment(`取引先とサービスの一覧_${stamp}.xlsx`, `partner-services-${stamp}.xlsx`)}});
  });
}
