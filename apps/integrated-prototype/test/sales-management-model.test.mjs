// 売上管理表（帳票センター）の行の組み方の試験。期待値は旧の売上管理表の形（上に販売方式ごとの合計と全体の比、下に部門・各社・サービス名・販売方式と
// 部門の比・実績合計、調整金額は上の段だけ）から手で書いた。金額は架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAnnualSales, salesMethodOf, salesDepartmentOf} from '../src/reports/annual-sales-model.mjs';
import {managementCheck, managementDetail, managementSummary} from '../src/reports/sales-management-model.mjs';

const months = ['2026-05', '2026-06'];
const line = (month, amount, code, partner, service) => ({month, amount, distribution_code: code, partner_id: partner.id, partner_name: partner.name, service_name: service});
const PA = {id: 1, name: '架空配信U（架空）'}, PB = {id: 2, name: '架空代理店M（架空）'}, PC = {id: 3, name: '架空放送局（架空）'};
const lines = [
  line('2026-05', 1000, 'D004', PA, '架空配信U'), line('2026-06', 2000, 'D004', PA, '架空配信U'),
  line('2026-05', 500, 'D003', PA, '架空配信U'),
  line('2026-05', 3000, 'D005', PB, '架空ストアA'), line('2026-06', 700, 'D002', PB, '架空ストアA'),
  line('2026-06', 4000, 'B001', PC, '架空チャンネル'),
  line('2026-06', -100, 'F001', PC, null),
];

test('販売方式は流通IDで決まり、S-VOD の定額は上の段で S-VOD（F-VOD）に寄り、明細では S-VOD（FLAT）と分かれ、未分類は推し量らない', () => {
  assert.deepEqual([salesMethodOf('D002').key, salesMethodOf('D002').detailLabel], ['svod', 'S-VOD（FLAT）']);
  assert.deepEqual([salesMethodOf('D005').key, salesMethodOf('D005').detailLabel], ['svod', 'S-VOD']);
  assert.equal(salesMethodOf('D007').label, 'プレミアムT-VOD');
  assert.equal(salesMethodOf('F001').key, 'adjust');
  assert.equal(salesMethodOf('B002').label, '放送');
  assert.equal(salesDepartmentOf('V001').label, 'VOD');
  assert.equal(salesDepartmentOf('A003').label, '海外');
  // 流通の分類がまだ無い売上は推し量らず「流通未分類」。部門は報告の種類から（配信の報告なら配信）
  assert.deepEqual([salesMethodOf('digital_unknown').label, salesDepartmentOf('digital_unknown').label], ['流通未分類', '配信']);
  assert.equal(salesMethodOf('other').label, '流通未分類');
});

test('上の段は販売方式ごとの月別と全体の比、調整金額は比を持たず、合計は明細の和と同じ', () => {
  const summary = managementSummary(buildAnnualSales(lines, {months, axis: 'method'}));
  const byLabel = Object.fromEntries(summary.rows.map((row) => [row.label, row]));
  assert.deepEqual(byLabel['T-VOD'].values, [1000, 2000]);
  assert.deepEqual(byLabel['S-VOD（F-VOD）'].values, [3000, 700]);
  assert.equal(byLabel['EST'].total, 500);
  assert.equal(byLabel['放送'].total, 4000);
  assert.equal(byLabel['調整金額'].total, -100);
  assert.equal(byLabel['調整金額'].share, null);
  assert.equal(summary.total.total, 11100);
  assert.equal(byLabel['放送'].share, 4000 / 11100);
  assert.equal(summary.rows.at(-1).label, '調整金額');
});

test('下の段は部門の順に、部門名は部門の最初の行だけ、部門の比は各社のまとまりの最初の行だけで、調整は出さない', () => {
  const detail = managementDetail(buildAnnualSales(lines, {months, axis: 'management'}));
  assert.deepEqual(detail.rows.map((row) => [row.department, row.partner, row.service, row.method, row.total]), [
    ['放送', '架空放送局（架空）', '架空チャンネル', '放送', 4000],
    ['配信', '架空代理店M（架空）', '架空ストアA', 'S-VOD', 3000],
    ['', '架空代理店M（架空）', '架空ストアA', 'S-VOD（FLAT）', 700],
    ['', '架空配信U（架空）', '架空配信U', 'EST', 500],
    ['', '架空配信U（架空）', '架空配信U', 'T-VOD', 3000],
  ]);
  assert.deepEqual(detail.rows.map((row) => row.departmentShare), [1, 3700 / 7200, null, 3500 / 7200, null]);
  const summary = managementSummary(buildAnnualSales(lines, {months, axis: 'method'}));
  assert.deepEqual(managementCheck(summary, detail), {diff: 0});
});
