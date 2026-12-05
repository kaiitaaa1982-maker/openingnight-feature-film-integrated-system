// 年度の売上推移（流通区分別・取引先別）の試験。
// ・流通区分: 流通IDの頭の1文字（D 配信・V 業務用VOD・R と S ビデオ・B 放送・H 劇場・配給・A 海外）と旧区分の語で束ね、ほかは「その他」
// ・取引先別: 年度計の大きい順に上位 N 件、残りは「その他」1行に月ごとに足す。行の和は合計と一致する
// 期待値はこの試験の中で手で書き下した（実装の関数で期待値を作らない）
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAnnualSales, distributionFamily, DISTRIBUTION_FAMILIES} from '../src/reports/annual-sales-model.mjs';
import {familyRows, topPartnerRows, breakdownCheck, OTHERS_LABEL} from '../src/reports/annual-breakdown-model.mjs';

const months = ['2025-07', '2025-08'];
const line = (partner, code, month, amount) => ({id: `${partner}${code}${month}`, month, amount, work_id: 1, work_title: '作品', partner_id: partner,
  partner_name: `取引先${partner}`, distribution_code: code, distribution_label: code});

test('流通IDと旧区分の語は流通区分に束ね、知らない語はその他にする', () => {
  assert.deepEqual(['D004', 'D007', 'V002', 'R003', 'R007', 'S005', 'B002', 'H001', 'A001', 'F001', 'G001', 'tvod', 'package_sell', 'broadcast_bs', 'theatrical', '', null, 'd004']
    .map((c) => distributionFamily(c).label),
  ['配信', '配信', '業務用VOD', 'ビデオ（レンタル・セル）', 'ビデオ（レンタル・セル）', 'ビデオ（レンタル・セル）', '放送', '劇場・配給', '海外', 'その他', 'その他', '配信', 'ビデオ（レンタル・セル）', '放送', '劇場・配給', 'その他', 'その他', 'その他']);
});

test('区分別の行は決まった並びで、0円の区分を出さず、構成比は年度計の合計を分母にする', () => {
  const lines = [line(1, 'B001', '2025-07', 300), line(1, 'D004', '2025-07', 500), line(2, 'R003', '2025-08', 200), line(2, 'D005', '2025-08', -100)];
  const result = buildAnnualSales(lines, {months, axis: 'family'});
  const rows = familyRows(result, DISTRIBUTION_FAMILIES);
  // 配信 500-100=400、ビデオ 200、放送 300。合計 900
  assert.deepEqual(rows.map((r) => [r.label, r.values, r.total]), [['配信', [500, -100], 400], ['ビデオ（レンタル・セル）', [0, 200], 200], ['放送', [300, 0], 300]]);
  assert.deepEqual(rows.map((r) => Math.round(r.share * 1000)), [444, 222, 333]);
});

test('取引先別は上位 N 件と、残りを月ごとに足したその他の行になり、行の和は合計と一致する', () => {
  const lines = [line(1, 'D004', '2025-07', 100), line(2, 'D004', '2025-07', 900), line(3, 'D004', '2025-08', 500), line(4, 'D004', '2025-07', 50), line(4, 'D004', '2025-08', 70)];
  const result = buildAnnualSales(lines, {months, axis: 'partner'});
  const rows = topPartnerRows(result, {n: 2, partners: new Map([[2, 'LP0002']])});
  assert.deepEqual(rows.map((r) => [r.label, r.sub, r.values, r.total]),
    [['取引先2', 'LP0002', [900, 0], 900], ['取引先3', null, [0, 500], 500], [OTHERS_LABEL, '2社', [150, 70], 220]]);
  assert.deepEqual(breakdownCheck(rows, result), {sum: 1620, total: 1620, diff: 0});
});

test('取引先が N 件以下ならその他の行を作らない', () => {
  const result = buildAnnualSales([line(1, 'D004', '2025-07', 100), line(2, 'D004', '2025-08', 200)], {months, axis: 'partner'});
  assert.deepEqual(topPartnerRows(result, {n: 12}).map((r) => r.label), ['取引先2', '取引先1']);
});
