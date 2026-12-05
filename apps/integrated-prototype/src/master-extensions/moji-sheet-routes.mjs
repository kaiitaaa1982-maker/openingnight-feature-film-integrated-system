// 文字資料（115列）の出力の受け口。パッケージの商品を1品番×作品の1行にし、絞り込みと並べ替えをして xlsx で返す（読み取りだけ）。
// 行に出すのは、結び付いた作品をすべて閲覧できる商品だけ（商品の仕様の受け口と同じ）。定価は、結び付いた作品をすべて編集できるときだけ出す。
import {encodeReportXlsx} from '../xlsx-report.mjs';
import {masterSupport} from './work-master-routes.mjs';
import {MOJI_COLUMNS, MOJI_SHEET_NAME, mojiRow, pickWindow, normalizeMojiFilters, mojiRowMatches, sortMojiRows} from './moji-sheet-model.mjs';
import {readMojiSheet, readMojiWorkExtras} from './moji-sheet-store.mjs';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const attachment = (name, ascii) => `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(String(name).toWellFormed())}`;
const stamp = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10).replaceAll('-', '');

export function registerMojiSheetRoutes(app, deps) {
  const {db} = deps, s = masterSupport(deps);
  app.get('/api/products/moji.xlsx', s.wrap(async (c) => {
    const i = c.get('identity');
    const filters = normalizeMojiFilters(c.req.query());
    const [visible, editable, data] = await Promise.all([s.works(i), s.works(i, true), readMojiSheet(db, i.org_id)]);
    const view = new Set(visible.map((w) => w.id)), edit = new Set(editable.map((w) => w.id));
    const linksOf = new Map();
    for (const link of data.links) {
      if (!linksOf.has(link.product_id)) linksOf.set(link.product_id, []);
      linksOf.get(link.product_id).push(link);
    }
    const shown = data.products.filter((p) => (linksOf.get(p.id) || []).length > 0 && linksOf.get(p.id).every((l) => view.has(l.work_id)));
    const workIds = [...new Set(shown.flatMap((p) => linksOf.get(p.id).map((l) => l.work_id)))];
    const extras = await readMojiWorkExtras(db, i.org_id, workIds);
    const master = new Map(data.masters.map((m) => [m.product_id, m]));
    const binding = new Map(data.bindings.map((b) => [`${b.product_id}|${b.work_id}`, b.edition_key]));
    const windowsOf = new Map(), typesOf = new Map();
    for (const w of data.windows) {
      if (!typesOf.has(w.work_id)) typesOf.set(w.work_id, new Set());
      typesOf.get(w.work_id).add(w.type_key);
      const key = `${w.work_id}|${w.type_key}`;
      if (!windowsOf.has(key)) windowsOf.set(key, []);
      windowsOf.get(key).push(w);
    }
    const rows = [];
    for (const product of shown) {
      const links = linksOf.get(product.id), m = master.get(product.id) || null;
      const showMoney = links.every((l) => edit.has(l.work_id));
      for (const link of links) {
        const windows = Object.fromEntries([...(typesOf.get(link.work_id) || [])].map((t) => [t, pickWindow(windowsOf.get(`${link.work_id}|${t}`))]));
        const row = mojiRow({product, work: {code: link.code, title: link.title}, master: m, publisherName: m?.publisher_name ?? null, distributorName: m?.distributor_name ?? null,
          showMoney, profile: extras.profile.get(link.work_id), catalog: extras.catalog.get(link.work_id), editionKey: binding.get(`${product.id}|${link.work_id}`) ?? null, windows});
        if (mojiRowMatches(row, filters)) rows.push(row);
      }
    }
    const sheets = [{name: MOJI_SHEET_NAME, titleBand: false, freezeCols: 0, columns: MOJI_COLUMNS.map(({key, label, type, wrap, width}) => ({key, label, type, wrap, width})), rows: sortMojiRows(rows)}];
    return new Response(encodeReportXlsx({sheets}), {headers: {'content-type': XLSX_TYPE, 'content-disposition': attachment(`文字資料_${stamp()}.xlsx`, 'moji-shiryo.xlsx')}});
  }));
}
