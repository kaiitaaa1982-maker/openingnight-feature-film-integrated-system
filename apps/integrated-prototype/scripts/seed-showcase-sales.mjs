// 進捗報告会のデモの作品 DEMO-S60 の「試算 → 営業資料 → 売上報告書の取込 → 売上の集計」の部品（scripts/seed-showcase-demo.mjs が使う）。
// 値はすべて架空。縦型ショートドラマの稼ぎ方（アプリの話ごとの課金・見放題の配信・海外配信）の形だけをまねた。
// - 試算: 企画の売上試算の xlsx（4シートの型。src/planning/trial-compare/trial-book-model.mjs が読む形）
// - 売上報告書: 配信の売上報告の xlsx（デモ資料の配信の報告と同じ見出し）。取込は画面と同じ受け口の順（原本 → 見出し → 列対応 → 作品ごとの確認 → 登録）
import {unzipSync, zipSync} from 'fflate';
import {decodeXlsx, encodeXlsx} from '../src/xlsx.mjs';
import {buildDefinition, defaultFields, guessPeriod} from '../src/import/wizard-model.mjs';

const FIXED_MTIME = new Date(Date.UTC(2026, 10, 30));
const rezip = (bytes) => Buffer.from(zipSync(Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, data]) => [name, [data, {mtime: FIXED_MTIME}]])), {level: 6}));

export const SHOWCASE_SALES = Object.freeze({
  partners: Object.freeze([
    Object.freeze({key: 'APP', code: 'DEMO-SC-APP', name: '架空縦型ドラマアプリA（架空）', kind: 'platform'}),
    Object.freeze({key: 'SVOD', code: 'DEMO-SC-SVOD', name: '架空配信S・見放題（架空）', kind: 'platform'}),
  ]),
  products: Object.freeze([
    Object.freeze({key: 'APP', sku: 'DEMO-S60-APP', name: '星降る丘でもう一度 縦型アプリ配信（架空）', channel: 'digital'}),
    Object.freeze({key: 'SVOD', sku: 'DEMO-S60-SVOD', name: '星降る丘でもう一度 見放題配信（架空）', channel: 'digital'}),
  ]),
  // 販売の窓（全作品のウィンドウ・提案資料に出る）
  windows: Object.freeze([
    Object.freeze({typeKey: 'tvod_regular', start: '2027-02-01', end: '', status: 'confirmed', fields: {price_ex_tax: '30', exclusivity: 'exclusive'}, reason: '縦型アプリで話ごとの課金（1話30円・独占・架空）'}),
    Object.freeze({typeKey: 'svod_regular', start: '2027-05-01', end: '2028-04-30', status: 'draft', fields: {price_ex_tax: '800000', exclusivity: 'nonexclusive'}, reason: '見放題の配信（月額80万円・架空）'}),
    Object.freeze({typeKey: 'overseas', start: '2027-08-01', end: '', status: 'draft', fields: {}, reason: '海外配信（台湾・韓国。架空）'}),
  ]),
  opportunity: Object.freeze({partner: 'APP', name: 'DEMO-S60-O1 架空縦型ドラマアプリAへの独占配信（架空）', stage: 'won', expected: 12000000, close: '2026-11-20'}),
  activities: Object.freeze([
    Object.freeze({on: '2026-10-15', type: 'contact', summary: '縦型アプリAの編成担当と面談。全60話・1話1〜2分の形を説明（架空）'}),
    Object.freeze({on: '2026-11-05', type: 'proposal', summary: '営業資料（あらすじ・見どころ・条件）を提案（架空）'}),
    Object.freeze({on: '2026-11-20', type: 'contact', summary: '2027年2月1日からの独占配信で合意（架空）'}),
  ]),
  material: Object.freeze({
    title: '『星降る丘でもう一度』縦型アプリ独占配信のご提案（架空）',
    synopsis: '六年前の流星群の夜に消えた娘・ひかり。母の遥は毎年、約束の丘でチラシを配り続けている。捜査一課の鳴海と柴田は、レンタカーの古い台帳と大量のSDカードから、山へ向かった白いワゴンの跡をたどる。近所の青年・陽太が守ってきた「約束」とは――。全60話・1話1〜2分の縦型ショートドラマ（架空）。',
    pitch: '1話1〜2分・各話の終わりに次の話へ引く「引き」を置いた構成。母・刑事・青年の三つの視点が、第40話の山の小屋で一つになる。家族向けの泣ける縦型として、見放題へも展開しやすい（架空）。',
    terms: '独占配信 2027年2月1日〜（1年）。1話30円の話ごとの課金。PF手数料30%。月次で売上報告、翌月末払い。見放題は 2027年5月から別の取引先へ（架空）',
  }),
  // 企画の試算（4シートの型）。シナリオ 最低ライン・目標・MAX。総事業費 2,000万円（制作 1,736万円＋宣伝 264万円）を 2026-11・2026-12 に1,000万円ずつ
  trial: Object.freeze({
    fileName: '星降る丘でもう一度_売上試算（架空）.xlsx',
    months: Object.freeze(['2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09', '2027-10']),
    scenarios: Object.freeze([
      Object.freeze({name: '最低ライン', full: '最低ライン（架空の前作の下限）', channels: [9000000, 4000000, 1000000], paid: [[4, 2000000], [5, 2000000], [6, 2000000], [7, 1500000], [8, 1500000], [9, 5000000], [10, 0], [11, 0]]}),
      Object.freeze({name: '目標', full: '目標', channels: [16000000, 8000000, 2000000], paid: [[4, 3500000], [5, 3500000], [6, 3000000], [7, 3000000], [8, 3000000], [9, 9000000], [10, 1000000], [11, 0]]}),
      Object.freeze({name: 'MAX', full: 'MAX（架空の前作の上限）', channels: [28000000, 12000000, 5000000], paid: [[4, 6000000], [5, 6000000], [6, 5000000], [7, 5000000], [8, 5000000], [9, 13000000], [10, 5000000], [11, 0]]}),
    ]),
    channelNames: Object.freeze(['① 縦型アプリ（話ごとの課金）', '② 国内配信（見放題）', '③ 海外配信']),
    totalCost: 20000000,
    investments: Object.freeze([[0, 10000000], [1, 10000000]]),
  }),
  // 売上報告（縦型アプリA。対象月で計上）。行は話の区切りごと。1話30円、PF手数料30%
  reports: Object.freeze([
    Object.freeze({month: '2027-02', seeded: true, rows: [[1, 10, 0], [11, 20, 38400], [21, 30, 31200], [31, 40, 26500], [41, 50, 22800], [51, 60, 19900]]}),
    Object.freeze({month: '2027-03', seeded: false, rows: [[1, 10, 0], [11, 20, 45600], [21, 30, 39800], [31, 40, 35100], [41, 50, 31700], [51, 60, 29400]]}),
  ]),
});

const serialOf = (month) => {
  const [y, m] = month.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, 1) - Date.UTC(1899, 11, 30)) / 86400000);
};

// 企画の売上試算の xlsx（4シートの型）。額は整数円。照合（流通の和＝総権利元収入・出資の和＝総事業費）を満たす
export function showcaseTrialWorkbook(trial = SHOWCASE_SALES.trial) {
  const blank = () => trial.months.map(() => 0);
  const at = (pairs, sign = 1) => { const row = blank(); for (const [i, v] of pairs) row[i] = sign * v; return row; };
  const total = (s) => s.channels.reduce((a, b) => a + b, 0);
  for (const s of trial.scenarios) {
    const paid = s.paid.reduce((a, [, v]) => a + v, 0);
    if (paid !== total(s)) throw new Error(`試算の ${s.name} の入金の和（${paid}）が権利元収入（${total(s)}）と合いません`);
  }
  const summary = [
    ['簡易試算3パターン（すべて税別） 星降る丘でもう一度（架空） 全60話'],
    ['項目', ...trial.scenarios.map((s) => s.full), '単位'],
    ...trial.channelNames.map((name, i) => [name, ...trial.scenarios.map((s) => s.channels[i]), '円']),
    ['総権利元収入', ...trial.scenarios.map(total), '円'],
    ['総事業費（制作＋宣伝）', ...trial.scenarios.map(() => trial.totalCost), '円'],
    ['損益', ...trial.scenarios.map((s) => total(s) - trial.totalCost), '円'],
  ];
  const head = ['シナリオ', '流通', '本', '権利元収入（1本あたり）', '開始月', ...trial.months.map(serialOf)];
  const block = (s) => [
    [s.name, '縦型アプリ（話ごとの課金）', '1本', s.channels[0], serialOf('2027-02'), ...blank()],
    [s.name, '売上合計', null, null, null, ...at(s.paid)],
    [s.name, '入金', null, null, null, ...at(s.paid)],
    [s.name, '出資', null, null, null, ...at(trial.investments, -1)],
    [s.name, '累計', null, null, null, ...blank()],
  ];
  const schedule = [['回収スケジュール（すべて税別で計算）'], ['入金サイト（月）', 2], head, ...trial.scenarios.flatMap(block)];
  return rezip(encodeXlsx([{name: '簡易試算3パターン', rows: summary}, {name: '詳細試算表', rows: [['詳細（架空）']]}, {name: '回収スケジュール', rows: schedule}]));
}

export const REPORT_HEADERS = Object.freeze(['作品CD', '商品ｺｰﾄﾞ', '配信区分', '対象月', '視聴/契約数', '単価(税抜)', '総額', 'PF手数料', '正味売上', '備考']);
const PRICE = 30;
const FEE_BPS = 3000;

// 縦型アプリAの月次の売上報告（xlsx）。1〜4行目は表題・注意・期間・見出し（デモ資料の配信の報告と同じ形）。PF手数料は整数円（30% ちょうど）
export function showcaseReportWorkbook(report, {workCode = 'DEMO-S60', sku = 'DEMO-S60-APP'} = {}) {
  const rows = report.rows.map(([from, to, count]) => {
    const gross = count * PRICE;
    const fee = gross * FEE_BPS / 10000;
    if (!Number.isInteger(fee)) throw new Error(`PF手数料が整数円になりません（${from}〜${to}話）`);
    return [workCode, sku, 'TVOD', report.month, count, PRICE, gross, fee, gross - fee, from === 1 ? `第${from}〜${to}話（無料話）` : `第${from}〜${to}話`];
  });
  const sheet = [['縦型ドラマアプリ 売上報告（架空）'], ['非公式・架空データ・実在企業発行書式ではありません。取込・加工テスト専用。'],
    [`対象期間: ${report.month} / 取引先: 架空縦型ドラマアプリA（架空）/ 1作品`], [...REPORT_HEADERS], ...rows];
  return {fileName: `縦型アプリA_売上報告_${report.month}（架空）.xlsx`, bytes: rezip(encodeXlsx([{name: 'Details', rows: sheet}])), sheet: 'Details', headerRow: 4,
    kind: 'digital', productColumn: '商品ｺｰﾄﾞ', month: report.month, net: rows.reduce((sum, row) => sum + row[8], 0)};
}

const literal = (value) => ({mode: 'literal', value, source: '', operands: ['', '']});

// 取引先の列対応（画面の「列の対応」で保存するのと同じ定義）
export async function prepareReportMapping(call, workbook, partner, productId) {
  const definition = showcaseReportDefinition(workbook, partner, productId);
  let profile = (await call('GET', `/sales-import/context?partnerId=${partner.id}&kind=${workbook.kind}`)).profile;
  if (!profile) profile = {id: (await call('POST', '/mapping-profiles', {partnerId: partner.id, kind: workbook.kind, name: `${partner.name}｜月次の売上報告`})).profileId};
  return (await call('POST', `/mapping-profiles/${profile.id}/versions`, definition)).mappingVersionId;
}

// 縦型アプリA の列対応の定義（staging の差分 scripts/showcase-distribution-sql.mjs も同じ定義を使う）
export function showcaseReportDefinition(workbook, partner, productId) {
  const sheet = decodeXlsx(workbook.bytes, {formulas: 'sheet'}).find((row) => row.name === workbook.sheet);
  const text = (cells) => cells.map((cell) => (cell == null ? '' : String(cell)));
  const headers = text(sheet.rows[workbook.headerRow - 1]);
  const sample = [text(sheet.rows[workbook.headerRow])];
  const {fields} = defaultFields({headers, sampleRows: sample, productIds: [productId], period: guessPeriod(headers, sample), resolvedProduct: false});
  const reportKey = `DEMO-S60-APP-${workbook.month}`;
  // 計上は報告の対象月（「対象月」の列）。列で持つので、次の月の報告も同じ列対応のまま取り込める（画面は前回の列対応を読み直す）。明細名は話の区切り（備考）
  Object.assign(fields, {report_key: literal(reportKey), recognition_basis_id: literal('1'), basis_date: {mode: 'source', source: '対象月', value: '', operands: ['', '']},
    basis_reason: literal('配信の月次報告の対象月で計上（架空）'), description: {mode: 'source', source: '備考', value: '', operands: ['', '']}, product_id: literal(String(productId)),
    tax_amount: {mode: 'zero', value: '', source: '', operands: ['', '']}, amount_inc_tax: {mode: 'same_ex', value: '', source: '', operands: ['', '']},
    // 流通区分: 縦型アプリの話ごとの課金は TVOD（売上管理表の販売方式）
    distribution_code: {mode: 'literal', value: 'tvod', source: '', operands: ['', ''], map: []}});
  const built = buildDefinition(fields, {headers, partnerId: partner.id, autoKey: reportKey, resolvedProduct: false});
  if (built.errors.length) throw new Error(`列対応を作れません: ${JSON.stringify(built.errors)}`);
  return built.definition;
}

// 売上報告書を、画面の取込と同じ受け口の順で登録する（画面の既定の「1つの作品」。作品は受け取るときに決める）。返すのは登録した報告の ID の一覧
export async function importReportWorkbook(call, workbook, partner, mappingVersionId, workId) {
  const fileId = (await call('POST', '/sales-import/files', {name: workbook.fileName, base64: workbook.bytes.toString('base64'), binding: {mode: 'single_work', workId}})).fileId;
  await call('POST', `/sales-import/files/${fileId}/selection`, {sheetName: workbook.sheet, headerRow: workbook.headerRow, excludedRows: []});
  const split = await call('POST', `/sales-import/files/${fileId}/partitions`, {kind: workbook.kind, mappingVersionId});
  if (split.saved !== true) throw new Error(`分割を保存できません: ${JSON.stringify(split).slice(0, 400)}`);
  const reportIds = [];
  for (const partition of split.partitions) {
    const preview = await call('POST', '/mapped-imports/preview', {workId: partition.workId, mappingVersionId, text: partition.csv, sourcePartitionId: partition.id});
    if (preview.ok !== true) throw new Error(`確認で止まりました: ${JSON.stringify(preview.errors).slice(0, 400)}`);
    const commit = await call('POST', '/sales-import/commit', {token: preview.token, checks: [], decision: null, kind: workbook.kind, partnerId: Number(partner.id)});
    reportIds.push(commit.reportId);
  }
  return reportIds;
}
