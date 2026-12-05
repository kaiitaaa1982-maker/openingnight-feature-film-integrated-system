// 作品ごとのシナリオの比較の試験に使う、架空の売上試算の xlsx（値だけを保存したブック）。実在の作品・数字は使わない。
// 4シートの型（簡易試算3パターン＋回収スケジュール）と3段の型（表紙＋回収スケジュール）の、見出しの名前と並びだけを本物の型に合わせた。
// 期待値（手で計算した値）は各試験に書く。額は計算しやすい架空の値で、端数（.4・.2）はセルごとの丸めを確かめるために置いた
import {zipSync, unzipSync, strFromU8, strToU8} from 'fflate';
import {encodeXlsx} from '../src/xlsx.mjs';

// YYYY-MM → その月の1日の Excel の通し番号（1899-12-30 からの日数）
export function serialOf(month) {
  const [y, m] = month.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, 1) - Date.UTC(1899, 11, 30)) / 86400000);
}

export const MONTHS = ['2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09', '2027-10', '2027-11', '2027-12', '2028-01', '2028-02', '2028-03'];
const blankMonths = () => MONTHS.map(() => 0);
const withValues = (pairs) => { const row = blankMonths(); for (const [i, v] of pairs) row[i] = v; return row; };

// 4シートの型。シナリオは 下限（架空の前作A）・good・上限（架空の前作B）。総事業費は 10,000,000円（2027-04 と 2027-07 に 5,000,000円ずつ）
export function fourSheetRows({revenue = [3500000.4, 13000000, 20000000.2], channelOverride = null, investment = 5000000} = {}) {
  const summary = [
    ['簡易試算3パターン（すべて税別） 架空の作品 2本'],
    ['項目', '下限（架空の前作A）', 'good', '上限（架空の前作B）', '単位'],
    ['① 劇場配給（配収）', 1000000, 3000000, 6000000, '円'],
    ['② 国内配信', 2000000.4, 9000000, 12000000.2, '円'],
    channelOverride ?? ['③ 番販・放送権', 500000, 1000000, 2000000, '円'],
    ['総権利元収入', ...revenue, '円'],
    ['総事業費（2本・制作＋宣伝）', 10000000, 10000000, 10000000, '円'],
    ['損益', -6499999.6, 3000000, 10000000.2, '円'],
  ];
  const head = ['シナリオ', '流通', '本', '権利元収入（1本あたり）', '開始月', ...MONTHS.map(serialOf)];
  const block = (name, paidIn) => [
    [name, '劇場（配収）', '2本まとめ', 1000000, serialOf('2027-08'), ...blankMonths()],
    [name, '売上合計', null, null, null, ...paidIn],
    [name, '入金', null, null, null, ...paidIn],
    [name, '出資', null, null, null, ...withValues([[0, -investment], [3, -investment]])],
    [name, '累計', null, null, null, ...blankMonths()],
  ];
  const schedule = [
    ['回収スケジュール（すべて税別で計算）'],
    ['入金サイト（月）', 2],
    head,
    ...block('下限', withValues([[6, 3000000]])),
    ...block('good', withValues([[4, 2000000], [5, 4000000], [6, 6000000]])),
    ...block('上限', withValues([[4, 10000000], [5, 10000000]])),
  ];
  return [{name: '簡易試算3パターン', rows: summary}, {name: '詳細試算表', rows: [['詳細']]}, {name: '回収スケジュール', rows: schedule}];
}

// 3段の型。シナリオは even・good・MAX。総事業費 4,000,000円（2027-04 に一度）
export function threeStageRows() {
  const cover = [
    ['架空の作品 売上試算'],
    ['作成日 2027-01-01 総事業費 4,000,000 円（税抜）'],
    ['流通の大別', 'even', 'good', 'MAX', '前作実績\n（売上）'],
    ['劇場', 1500000, 2000000, 4000000, 0],
    ['配信', 2500000, 3000000, 6000000, 0],
    ['権利元収入の合計', 4000000, 5000000, 10000000, 0],
    ['総事業費（制作＋宣伝）', 4000000, 4000000, 4000000, null],
  ];
  const schedule = [
    ['回収スケジュール'],
    ['行', '取引先', '販売の型', ...MONTHS.map(serialOf)],
    ['L01', '劇場 1本目', 'THEA', ...blankMonths()],
    [],
    ['月', null, null, ...MONTHS.map(serialOf)],
    ['出資', '出金', null, ...withValues([[0, 4000000]])],
    ['入金 even', '権利元収入', null, ...withValues([[3, 1000000], [11, 3000000]])],
    ['累計 even', '入金−出資', null, ...blankMonths()],
    ['入金 good', '権利元収入', null, ...withValues([[3, 2000000], [6, 3000000]])],
    ['累計 good', '入金−出資', null, ...blankMonths()],
    ['入金 MAX', '権利元収入', null, ...withValues([[3, 10000000]])],
    ['累計 MAX', '入金−出資', null, ...blankMonths()],
  ];
  return [{name: '表紙', rows: cover}, {name: '流通の大別', rows: [['大別']]}, {name: '回収スケジュール', rows: schedule}];
}

export const bookBytes = (sheets) => encodeXlsx(sheets);
export const bookBase64 = (sheets) => Buffer.from(encodeXlsx(sheets)).toString('base64');

// 1枚目のシートの1つのセル（例 'B6'）を、値の無い数式に置き換えたブック（Python で作って Excel で保存していない試算の形）
export function withUnsavedFormula(sheets, ref = 'B6') {
  const files = unzipSync(encodeXlsx(sheets));
  const path = 'xl/worksheets/sheet1.xml';
  const xml = strFromU8(files[path]).replace(new RegExp(`<c r="${ref}"[^>]*>.*?</c>`), `<c r="${ref}"><f>SUM(B3:B5)</f><v></v></c>`);
  files[path] = strToU8(xml);
  return zipSync(files);
}
