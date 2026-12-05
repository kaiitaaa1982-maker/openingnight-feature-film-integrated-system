// 進捗報告会のデモ: 配信各社の売上報告書の5つの書式（架空）と、その列対応・2月分の取込（scripts/seed-showcase-demo.mjs が使う）。
// 書式の形（シート名・見出しの行・列名・合計の行・ファイル名の形）は、定型業務の取込の仕組みが読んでいた
// 原本の形をまねた。会社名・作品名・コード・金額はすべて架空。旧の判定は登録した書式表（シート名・見出しの語・ファイル名の正規表現）で取引先を決めていたが、
// この基幹システムは登録した取込を手本に書式を判定する（src/import/format-detect-model.mjs）ので、2月分を登録しておけば、3月分はファイルを選ぶだけで
// 取引先・報告の種類・列対応が決まる。
// - U型（架空配信U）: シート「ヘッダー」（項目と値）と「作品一覧」（1行目が見出し）＋商品ごとの明細のシート。対象月はファイル名の末尾の YYYYMM だけ
// - M型（架空代理店M）: 支払通知書。シート「表紙」（集計期間）と「明細TE」（5行目が見出し、A列が「作品名」。最後に合計の行）。対象月はファイル名の「YYYY年M月度」
// - H型（架空配信H）: TVOD レポート。1〜7行目が情報の欄、8行目が見出し、合計の行で終わる。対象月はファイル名の「YYYY-MM」。旧は B 列から始まるが、A列が空の見出しは取り込めないので A 列から始める
// - B型（架空代理店B）: シート「明細」の1行目が見出し、行ごとに対象月とサービス名・分析文字列（TVOD-VOD など）。旧は対象月を YYYY/MM でも書くが、この取込は YYYY-MM だけを読むので YYYY-MM にした
// - 手入力型（架空配信T）: 手入力のテンプレートの型A（シート「入力」と記入例・補足メモ・参考・選択肢）。計上月の列（YYYYMM）。返品は負の件数
import {unzipSync, zipSync} from 'fflate';
import {decodeXlsx, encodeXlsx} from '../src/xlsx.mjs';
import {buildDefinition, defaultFields, guessPeriod, periodFromFileName} from '../src/import/wizard-model.mjs';

const FIXED_MTIME = new Date(Date.UTC(2026, 11, 1));
const rezip = (bytes) => Buffer.from(zipSync(Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, data]) => [name, [data, {mtime: FIXED_MTIME}]])), {level: 6}));
const TITLE = '星降る丘でもう一度（架空）';
const COMPANY = '架空データ映像';
const MONTHS = Object.freeze(['2027-02', '2027-03']);
const ym = (month) => month.replace('-', '');
const jpMonth = (month) => `${month.slice(0, 4)}年${Number(month.slice(5))}月`;
const lastDay = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
const sum = (list) => list.reduce((a, b) => a + b, 0);
// 金額の割合はどれも整数円になる組み合わせだけを使う（割り切れなければ止める）
const part = (amount, numerator, denominator) => {
  if ((amount * numerator) % denominator !== 0) throw new Error(`架空の額が整数円になりません: ${amount}×${numerator}/${denominator}`);
  return amount * numerator / denominator;
};
const tax10 = (amount) => part(amount, 1, 10);

// ---------- U型 ----------
const U_ROWS = {
  '2027-02': {TOD: {count: 1228}, EST: {count: 48}, SOD: {share: 92840, uu: 3120, seconds: 1873200}},
  '2027-03': {TOD: {count: 1344}, EST: {count: 38}, SOD: {share: 105320, uu: 3480, seconds: 2088000}},
};
function uWorkbook(month) {
  const m = U_ROWS[month];
  const tod = part(300 * m.TOD.count, 1, 2), est = part(1500 * m.EST.count, 1, 2), sod = m.SOD.share;
  const before = month === '2027-02' ? {TOD: 0, EST: 0, SOD: 0} : {TOD: part(300 * U_ROWS['2027-02'].TOD.count, 1, 2), EST: part(1500 * U_ROWS['2027-02'].EST.count, 1, 2), SOD: U_ROWS['2027-02'].SOD.share};
  const total = tod + est + sod;
  const line = (type, amount, cumulative) => [type, 'K0000101', 'T0000201', TITLE, '', '2027/02/01', '2029/01/31', '視聴実績分配', 0, cumulative, 0, amount, amount];
  return {
    fileName: `済1_hol0000101_CRG0000000101_【${COMPANY}】星降る丘でもう一度 視聴実績分配_${ym(month)}.xlsx`,
    sheets: [
      {name: 'ヘッダー', rows: [['項目 ITEM', '値 VALUE'], ['実績期間 TERM', `${month.replace('-', '/')}/01-${month.replace('-', '/')}/${lastDay(month)}`],
        ['10%税抜 TAX_EXCLUSIVE', total], ['消費税/CONSUMPTION_TAX', tax10(total)], ['支払先 PAYEE', `${COMPANY}（架空）`], ['発行 ISSUER', '架空配信U（架空）']]},
      {name: '作品一覧', rows: [['商品種別', '契約作品コード', 'タイトルコード', 'タイトル名', '原題', '許諾開始', '許諾終了', '取引種別', 'MG額', '分配額累計', '残MG', '当月分配額', '支払額'],
        line('TOD', tod, before.TOD), line('EST', est, before.EST), line('SOD', sod, before.SOD)]},
      {name: 'TVOD商品ごと明細', rows: [['商品コード', '契約作品コード', '契約名', '原題', '商品名', '販売開始', '販売終了', '売価[税抜]', '販売数', '販売合計額', '料率', '分配額'],
        ['PRD0000301', 'K0000101', `${TITLE} 視聴実績分配`, '', `${TITLE} 全60話パック（TVOD）`, '2027/02/01', '2029/01/31', 300, m.TOD.count, 300 * m.TOD.count, '50%', tod]]},
      {name: 'EST商品ごと明細', rows: [['商品コード', '契約作品コード', '契約名', '原題', '商品名', '販売開始', '販売終了', '売価[税抜]', '販売数', '販売合計額', '料率', '分配額'],
        ['PRD0000302', 'K0000101', `${TITLE} 視聴実績分配`, '', `${TITLE} 全60話（EST）`, '2027/02/01', '2029/01/31', 1500, m.EST.count, 1500 * m.EST.count, '50%', est]]},
      {name: 'SVOD作品ごと明細', rows: [['契約コード', '契約名', 'タイトルコード', 'タイトル名', '話数', '配信開始', '配信終了', 'UU数', '視聴秒', '分配額'],
        ['K0000101', `${TITLE} 視聴実績分配`, 'T0000201', TITLE, 60, '2027/02/01', '2029/01/31', m.SOD.uu, m.SOD.seconds, sod]]},
    ],
    sheet: '作品一覧', headerRow: 1, excludedRows: [], net: total,
    fields: {amount: '当月分配額', description: '商品種別', quantity: null, basisSource: null},
    distribution: {mode: 'lookup', source: '商品種別', map: [{from: 'TOD', to: 'tvod'}, {from: 'EST', to: 'est'}, {from: 'SOD', to: 'svod'}]},
  };
}

// ---------- M型 ----------
const M_ROWS = {
  '2027-02': [['架空ストアA', 'TVOD', 410], ['架空ストアA', 'EST', 22], ['架空ストアB', 'TVOD', 265], ['架空ストアB', 'EST', 9], ['架空ストアC', 'TVOD', 130]],
  '2027-03': [['架空ストアA', 'TVOD', 455], ['架空ストアA', 'EST', 18], ['架空ストアB', 'TVOD', 290], ['架空ストアB', 'EST', 12], ['架空ストアC', 'TVOD', 160]],
};
const M_HEADERS = ['作品名', 'No.', '～No.', '配信プラットフォーム', '販売単価', '販売種別', '弊社配分率％', '当月販売数', '売上金額', '配信会社からの\n収入金額', 'マイシアター売上', 'ライセンス料率％', 'ライセンス料'];
function mWorkbook(month) {
  const rows = M_ROWS[month].map(([platform, type, count]) => {
    const price = type === 'EST' ? 1500 : 300;
    const sales = price * count, income = part(sales, 7, 10), fee = part(income, 8, 10);
    return [TITLE, 'DMSS-00101', 'DMSS-00160', platform, price, type, 0.7, count, sales, income, 0, 0.8, fee];
  });
  const totalRow = ['合計', '', '', '', '', '', '', sum(rows.map((r) => r[7])), sum(rows.map((r) => r[8])), sum(rows.map((r) => r[9])), 0, '', sum(rows.map((r) => r[12]))];
  const net = totalRow[12];
  return {
    fileName: `済8_CP00101-00【${COMPANY}様】支払通知書${jpMonth(month)}度.xlsx`,
    sheets: [
      {name: '表紙', rows: [['支払通知書'], [], [`${COMPANY}（架空） 御中`], ['架空代理店M（架空）'], [], [`集計期間 ${jpMonth(month)}1日～${jpMonth(month)}${lastDay(month)}日`],
        ['お支払金額（税込）', net + tax10(net)], ['うち消費税', tax10(net)], ['お支払予定日', '集計月の3か月後の末日（架空）']]},
      {name: '明細TE', rows: [['明細書（EST・TVOD）'], [`対象: ${jpMonth(month)}度`], [`${COMPANY}（架空） 様`], [], M_HEADERS, ...rows, totalRow]},
    ],
    sheet: '明細TE', headerRow: 5, excludedRows: [{sourceRow: 5 + rows.length + 1, reason: '合計の行（明細の和と同じ）'}], net,
    fields: {amount: 'ライセンス料', description: '配信プラットフォーム', quantity: '当月販売数', basisSource: null},
    distribution: {mode: 'lookup', source: '販売種別', map: [{from: 'TVOD', to: 'tvod'}, {from: 'EST', to: 'est'}]},
  };
}

// ---------- H型 ----------
const H_ROWS = {'2027-02': [520, 410, 350, 300], '2027-03': [480, 450, 390, 340]};
function hWorkbook(month) {
  const episodes = ['1-15', '16-30', '31-45', '46-60'];
  const rows = H_ROWS[month].map((count, index) => {
    const sales = 200 * count;
    return [index + 1, 'H00000301', TITLE, 'シーズン1', episodes[index], 'HD', 200, 'TVOD', count, sales, 0.5, part(sales, 1, 2)];
  });
  const total = ['合計', '', '', '', '', '', '', '', sum(rows.map((r) => r[8])), sum(rows.map((r) => r[9])), '', sum(rows.map((r) => r[11]))];
  return {
    fileName: `済1_0101-${COMPANY} TVODレポート ${month}.xlsx`,
    sheets: [{name: 'TVODレポート', rows: [['TVODレポート（架空）'], ['取引先', '架空配信H（架空）'], ['コンテンツプロバイダー', `${COMPANY}（架空）`],
      ['対象期間', `${month}-01〜${month}-${lastDay(month)}`], ['通貨', 'JPY'], ['注', '金額は税抜'], [],
      ['No.', '作品ID', '作品名', 'シーズン', 'エピソード番号', 'Format', '販売単価', '販売種別', '当月販売数', '売上金額', 'ライセンス料率', 'ライセンス料'], ...rows, total]}],
    sheet: 'TVODレポート', headerRow: 8, excludedRows: [{sourceRow: 8 + rows.length + 1, reason: '合計の行（明細の和と同じ）'}], net: total[11],
    fields: {amount: 'ライセンス料', description: 'エピソード番号', quantity: '当月販売数', basisSource: null},
    distribution: {mode: 'literal', value: 'tvod'},
  };
}

// ---------- B型 ----------
const B_ROWS = {
  '2027-02': [['架空サービスL', 'TVOD-VOD', 120], ['架空サービスL', 'TVOD-EST', 6], ['架空サービスJ', 'TVOD-VOD', 80], ['架空サービスK', 'SVOD', {gross: 150000, seconds: 812400, plays: 9540}]],
  '2027-03': [['架空サービスL', 'TVOD-VOD', 140], ['架空サービスL', 'TVOD-EST', 4], ['架空サービスJ', 'TVOD-VOD', 95], ['架空サービスK', 'SVOD', {gross: 165000, seconds: 893100, plays: 10320}]],
};
function bWorkbook(month) {
  const rows = B_ROWS[month].map(([service, analysis, value]) => {
    if (analysis === 'SVOD') return [month, service, analysis, TITLE, `${TITLE} 見放題`, '', '', '', value.gross, 0.6, part(value.gross, 6, 10), value.seconds, value.plays, ''];
    const price = analysis === 'TVOD-EST' ? 1650 : 330;
    const end = price * value, mid = part(end, 1, 2);
    return [month, service, analysis, TITLE, `${TITLE} 全60話`, price, value, end, mid, 0.6, part(mid, 6, 10), '', '', ''];
  });
  return {
    fileName: `済2_${ym(month)}_株式会社${COMPANY}.xlsx`,
    sheets: [{name: '明細', rows: [['対象月', 'サービス名称', '分析文字列', '作品名', '商品名', '商品単価', '数量', '末端売上金額', '架空B売上金額', '料率', 'メーカー売上金額', '視聴時間', '視聴回数', '備考'], ...rows]}],
    sheet: '明細', headerRow: 1, excludedRows: [], net: sum(rows.map((r) => r[10])),
    fields: {amount: 'メーカー売上金額', description: 'サービス名称', quantity: null, basisSource: '対象月'},
    distribution: {mode: 'lookup', source: '分析文字列', map: [{from: 'TVOD-VOD', to: 'tvod'}, {from: 'TVOD-EST', to: 'est'}, {from: 'SVOD', to: 'svod'}]},
  };
}

// ---------- 手入力型（型A） ----------
const T_ROWS = {
  '2027-02': [['TVOD', '', 210, 31500], ['EST', '', 12, 9000], ['TVOD', 100, 40, 2000]],
  '2027-03': [['TVOD', '', 230, 34500], ['EST', '', 15, 11250], ['EST', '', -1, -750]],
};
function tWorkbook(month) {
  const rows = T_ROWS[month].map(([type, special, count, amount]) => [ym(month), `星降る丘でもう一度 第1話〜第60話（架空）`, 'DMSS-00101', type, special, count, amount]);
  return {
    fileName: `入力フォーマット_型A_単価件数_架空配信T_${ym(month)}.xlsx`,
    sheets: [
      {name: '入力', rows: [['計上月', 'raw_タイトル', '品番', '販売種別(EST/TVOD)', '単価(特価時のみ)', '件数', '計上額(税別)'], ...rows]},
      {name: '記入例', rows: [['計上月', 'raw_タイトル', '品番', '販売種別(EST/TVOD)', '単価(特価時のみ)', '件数', '計上額(税別)'], ['202701', '架空の作品 第1話（記入例）', 'ABCD-00001', 'TVOD', '', 10, 1500]]},
      {name: '補足メモ', rows: [['計上月は YYYYMM（6桁）で書く'], ['品番は 英字4文字-数字5桁'], ['返品は件数と計上額を負で書く'], ['単価は特価のときだけ書く']]},
      {name: '参考', rows: [['販売種別', '意味'], ['EST', '購入（ダウンロード・見放題でない買い切り）'], ['TVOD', 'レンタル（期間つきの視聴）']]},
      {name: '_選択肢', rows: [['EST'], ['TVOD']]},
    ],
    sheet: '入力', headerRow: 1, excludedRows: [], net: sum(rows.map((r) => r[6])),
    // 件数は数量にしない（返品の負の件数を、この基幹システムの数量は受け付けない。返品は計上額の負で入る）
    fields: {amount: '計上額(税別)', description: '販売種別(EST/TVOD)', quantity: null, basisSource: null},
    distribution: {mode: 'lookup', source: '販売種別(EST/TVOD)', map: [{from: 'EST', to: 'est'}, {from: 'TVOD', to: 'tvod'}]},
  };
}

export const SHOWCASE_FORMATS = Object.freeze([
  Object.freeze({key: 'U', code: 'DEMO-FD-U', name: '架空配信U（架空）', label: 'U型（作品一覧＋明細のシート）', build: uWorkbook}),
  Object.freeze({key: 'M', code: 'DEMO-FD-M', name: '架空代理店M（架空）', label: 'M型（支払通知書・明細TE）', build: mWorkbook}),
  Object.freeze({key: 'H', code: 'DEMO-FD-H', name: '架空配信H（架空）', label: 'H型（TVODレポート）', build: hWorkbook}),
  Object.freeze({key: 'B', code: 'DEMO-FD-B', name: '架空代理店B（架空）', label: 'B型（明細・サービスごと）', build: bWorkbook}),
  Object.freeze({key: 'T', code: 'DEMO-FD-T', name: '架空配信T（架空・手入力）', label: '手入力型（型A 単価×件数）', build: tWorkbook}),
]);
export const SHOWCASE_FORMAT_MONTHS = MONTHS;
export const SHOWCASE_FORMAT_PRODUCT = Object.freeze({sku: 'DEMO-S60-VOD', name: '星降る丘でもう一度 配信各社（架空）', channel: 'digital'});

// 書式1つの1か月分の xlsx（バイト列つき）
export function showcaseFormatWorkbook(format, month) {
  const book = format.build(month);
  return {...book, month, kind: 'digital', bytes: rezip(encodeXlsx(book.sheets))};
}

const literal = (value) => ({mode: 'literal', value, source: '', operands: ['', '']});
const source = (name) => ({mode: 'source', value: '', source: name, operands: ['', '']});

// 取引先の列対応（画面の「列の対応」で保存するのと同じ定義）。対象期間はファイル名か対象月の列から、計上は販売月
export function showcaseFormatDefinition(workbook, partnerId, productId) {
  const sheet = decodeXlsx(workbook.bytes, {formulas: 'sheet'}).find((row) => row.name === workbook.sheet);
  const text = (cells) => cells.map((cell) => (cell == null ? '' : String(cell)));
  const headers = text(sheet.rows[workbook.headerRow - 1]);
  const sample = [text(sheet.rows[workbook.headerRow])];
  const period = guessPeriod(headers, sample) || periodFromFileName(workbook.fileName);
  if (!period || period.month !== workbook.month) throw new Error(`対象期間を読めません: ${workbook.fileName}`);
  const {fields} = defaultFields({headers, sampleRows: sample, productIds: [productId], period, resolvedProduct: false});
  const reportKey = `DEMO-S60-${workbook.formatKey}-${ym(workbook.month)}`;
  Object.assign(fields, {report_key: literal(reportKey), recognition_basis_id: literal('1'),
    basis_date: workbook.fields.basisSource ? source(workbook.fields.basisSource) : literal(workbook.month),
    basis_reason: literal('配信の月次報告の対象月（販売月）で計上（架空）'), description: source(workbook.fields.description), product_id: literal(String(productId)),
    amount_ex_tax: source(workbook.fields.amount), quantity: workbook.fields.quantity ? source(workbook.fields.quantity) : {mode: '', value: '', source: '', operands: ['', '']},
    tax_amount: {mode: 'zero', value: '', source: '', operands: ['', '']}, amount_inc_tax: {mode: 'same_ex', value: '', source: '', operands: ['', '']},
    // 流通区分（売上管理表の販売方式）。元の列に販売種別があればその値を読み替え、TVOD だけの報告は報告ごとに TVOD
    distribution_code: {mode: workbook.distribution.mode, value: workbook.distribution.value || '', source: workbook.distribution.source || '', operands: ['', ''], map: workbook.distribution.map || []}});
  const built = buildDefinition(fields, {headers, partnerId, autoKey: reportKey, resolvedProduct: false});
  if (built.errors.length) throw new Error(`列対応を作れません（${workbook.fileName}）: ${JSON.stringify(built.errors)}`);
  return built.definition;
}

// 5つの取引先・配信各社の商品・列対応を作り、2月分を画面と同じ受け口の順で登録する。3月分は当日に画面で取り込む（ファイルは代表へ渡す）。
// call(method, path, body) は受け口を呼ぶ関数。返り値 {partners, reports}
export async function seedShowcaseFormats(call, workId) {
  const productId = (await call('POST', '/products', SHOWCASE_FORMAT_PRODUCT)).id;
  await call('POST', '/product-works', {productId, allocations: [{workId, allocationBps: 10000}]});
  let reports = 0;
  for (const format of SHOWCASE_FORMATS) {
    const partnerId = (await call('POST', '/partners', {code: format.code, name: format.name, kind: 'platform', region: '全国'})).id;
    const workbook = {...showcaseFormatWorkbook(format, MONTHS[0]), formatKey: format.key};
    const profileId = (await call('POST', '/mapping-profiles', {partnerId, kind: 'digital', name: `${format.name}｜${format.label}`})).profileId;
    const mappingVersionId = (await call('POST', `/mapping-profiles/${profileId}/versions`, showcaseFormatDefinition(workbook, partnerId, productId))).mappingVersionId;
    const fileId = (await call('POST', '/sales-import/files', {name: workbook.fileName, base64: workbook.bytes.toString('base64'), binding: {mode: 'single_work', workId}})).fileId;
    await call('POST', `/sales-import/files/${fileId}/selection`, {sheetName: workbook.sheet, headerRow: workbook.headerRow, excludedRows: workbook.excludedRows});
    const split = await call('POST', `/sales-import/files/${fileId}/partitions`, {kind: 'digital', mappingVersionId});
    if (split.saved !== true) throw new Error(`分割を保存できません（${format.key}）: ${JSON.stringify(split).slice(0, 400)}`);
    for (const partition of split.partitions) {
      const preview = await call('POST', '/mapped-imports/preview', {workId: partition.workId, mappingVersionId, text: partition.csv, sourcePartitionId: partition.id});
      if (preview.ok !== true) throw new Error(`確認で止まりました（${format.key}）: ${JSON.stringify(preview.errors).slice(0, 400)}`);
      await call('POST', '/sales-import/commit', {token: preview.token, checks: [], decision: null, kind: 'digital', partnerId: Number(partnerId)});
      reports += 1;
    }
  }
  return {partners: SHOWCASE_FORMATS.length, reports};
}
