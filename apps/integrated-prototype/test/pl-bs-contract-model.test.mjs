// 会社の PL・BS（src/reports/pl-bs-model.mjs の buildPlBs と、入金の基準の pl-bs-cash-model.mjs の buildPlBsForBasis）に、会社の受託の段
// （受託制作の締めた案件。会社ルートの plans/2026-11-28-production-money-line.md の手順11）を入れたときの試験。
// 小さな架空の材料（作品1つの売上・経費と、締めた案件3つ）で、期待値は下のコメントに手で計算して書いた。数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPlBs, DEFAULT_ACCOUNTS, checksOk} from '../src/reports/pl-bs-model.mjs';
import {buildPlBsForBasis} from '../src/reports/pl-bs-cash-model.mjs';
import {contractCompany} from '../src/expenses/project-plbs/contract-company-model.mjs';
import {CONTRACT_PROJECT_COLUMNS, contractProjectRows} from '../src/pl-bs/pl-bs-view.mjs';
import {cellText} from '../src/ui/grid-model.mjs';

const ACCOUNTS = DEFAULT_ACCOUNTS.map((row, index) => ({...row, id: index + 1}));
const acc = (code) => ACCOUNTS.find((row) => row.code === code).id;

// 自社作品 A（公開 2026-10）。期間 2026-10〜12。売上 1,000（10月・税 100）、P&A 200（11月・税 20、11月に払った）
const base = () => ({
  from: '2026-10', to: '2026-12', asOf: '2026-12',
  fiscal: {fiscalStartMonth: 5, confirmed: true},
  profile: {selfPartnerId: null, openingMonth: null},
  accounts: ACCOUNTS,
  works: [{id: 1, code: 'A', title: '作品A（架空）', projectId: 1, committee: false, releaseMonth: '2026-10', releaseSource: 'window'}],
  saleLines: [{saleId: 1, workId: 1, month: '2026-10', amount: 1000, tax: 100, channelGroup: 'theatrical'}],
  expenses: [{id: 1, workId: 1, projectId: 1, month: '2026-11', category: 'P&A', accountId: acc('6100'), accountName: 'P&A', systemKey: 'promotion', section: 'sga',
    recognitionTiming: 'incurred_month', exTax: 200, tax: 20, incTax: 220}],
  expensePayments: [{id: 1, expenseId: 1, paidOn: '2026-11-20', amount: 220}],
  cashSide: {receiptAllocations: [], invoiceLines: [], expensePayments: [{id: 1, expenseId: 1, paidOn: '2026-11-20', amount: 220, reversesId: null, withheld: null}]},
});

// 締めた案件の要約（contractProjectSummary の形を手で書く）。X: 締め 2026-10（制作委託費 76万・自社のフィー 30万・会社の取り分 72万・会社に残る 178万）、
// Y: 締め 2026-12（同じ額）・その後に材料が変わった（見込み −6万）、Z: 超過で締め 2026-12（会社の取り分 −80万・会社に残る 26万）、W: 締めは 2027-01（期間と BS の基準月より後）
const closing = (month, companyPartYen) => ({closingNo: 1, closedAt: null, month, commissionYen: 760000, selfFeeYen: 300000, companyPartYen,
  keepYen: 760000 + 300000 + companyPartYen});
const summary = (projectId, code, state, closingRow, prospective = null) => ({projectId, code, title: `${code}（架空）`, state, closing: closingRow, closingBlocked: null,
  prospective, blocked: null, flags: {prospective: false, unchecked: false}, incompleteClosings: []});
const contract = () => contractCompany([
  summary(11, 'FICT-X', 'closed', closing('2026-10', 720000)),
  summary(12, 'FICT-Y', 'changed', closing('2026-12', 720000), {commissionYen: 0, selfFeeYen: 0, companyPartYen: -60000, keepYen: -60000}),
  summary(13, 'FICT-Z', 'closed', closing('2026-12', -800000)),
  summary(14, 'FICT-W', 'closed', closing('2027-01', 720000)),
]);
const row = (report, key) => report.companyPl.rows.find((r) => r.key === key);

test('FR-ACCT-PROFIT-022 会社の受託の段が無い（受託制作の案件が無い）組織の会社の PL・BS は、入れる前と1円も変わらない（計上・入金とも）', () => {
  const plain = buildPlBs(base());
  assert.deepEqual(buildPlBs({...base(), contractProduction: null}), plain);
  assert.deepEqual(buildPlBs({...base(), contractProduction: undefined}), plain);
  assert.equal(Object.hasOwn(plain, 'contractProduction'), false);
  for (const basis of ['accrual', 'cash']) assert.deepEqual(buildPlBsForBasis({...base(), contractProduction: null}, basis), buildPlBsForBasis(base(), basis), basis);
  // 受託制作の案件はあるが、締めた月が計算の月（期間と BS の基準月）より後だけなら、PL・BS の行と照合は変わらず、段だけを返す
  const later = buildPlBs({...base(), contractProduction: contractCompany([summary(14, 'FICT-W', 'closed', closing('2027-01', 720000))])});
  const {contractProduction, ...rest} = later;
  assert.deepEqual(rest, plain);
  assert.deepEqual([contractProduction.actual.total.keepYen, contractProduction.actual.period.keepYen], [1780000, 0]);
});

test('FR-ACCT-PROFIT-014 FR-ACCT-PROFIT-025 計上の会社 PL は、締めた案件の会社に残る額を売上高の受託制作の行に締めた月で入れ、内訳3行・利益・BS の受託制作の預り金・照合が合う', () => {
  const plain = buildPlBs(base());
  const report = buildPlBs({...base(), contractProduction: contract()});
  // 受託制作: 10月 178万（X）、12月 178万（Y）＋26万（Z）＝204万。期間計 382万。W（2027-01）は入らない
  const keep = row(report, 'contract_production');
  assert.deepEqual([keep.section, keep.level, keep.origin], ['sales', 1, 'system']);
  assert.deepEqual(keep.values, {'m:2026-10': 1780000, 'm:2026-11': 0, 'm:2026-12': 2040000, period: 3820000});
  assert.deepEqual(['commission', 'selfFee', 'companyPart'].map((k) => row(report, `contract_production:${k}`).values.period), [2280000, 900000, 640000]);
  assert.ok(['commission', 'selfFee', 'companyPart'].every((k) => row(report, `contract_production:${k}`).detailOnly));
  // 売上高（計）と当期純利益は 382万だけ増える（ほかの行は変わらない）
  for (const key of ['total:sales', 'grossProfit', 'operatingProfit', 'netIncome']) assert.equal(row(report, key).values.period - row(plain, key).values.period, 3820000, key);
  assert.equal(row(report, 'total:cogs').values.period, row(plain, 'total:cogs').values.period);
  // BS（手順11b）: 繰越利益剰余金が 382万増え、同じ額を受託制作の預り金から振り替える。請求・入金が無いので預り金は −382万（0円にしない）。
  // 説明のつかない差額と、手がかりで説明できない残りは変わらない（締めた額の手がかりは無い）
  assert.equal(report.companyBs.rows.find((r) => r.key === 'contract_deposit').value, -3820000);
  assert.equal(report.companyBs.hints.find((h) => h.key === 'contractProduction'), undefined);
  assert.equal(report.companyBs.hints.at(-1).value, plain.companyBs.hints.at(-1).value);
  assert.equal(report.companyBs.difference, plain.companyBs.difference);
  // 照合: どれも差0（受託制作の行の期間計＝締めた月が期間に入る案件の会社に残る額の和）
  assert.ok(checksOk(report.checks), JSON.stringify(report.checks.filter((c) => c.value !== 0)));
  assert.ok(report.checks.some((c) => c.item.startsWith('会社PLの受託制作（期間計）')));
  assert.ok(report.notes.some((n) => n.startsWith('売上高の「受託制作」は、締めた案件の会社に残る額') && n.includes('締め直すと、その案件の額は新しい締めの月へ移ります')));
  // 段: 期間計・利益に入れた印
  assert.deepEqual([report.contractProduction.inProfit, report.contractProduction.actual.period.keepYen, report.contractProduction.actual.periodProjectCount], [true, 3820000, 3]);
  // BS の基準月を 2026-10 にすると、預り金から振り替えるのは 10月の締めの分だけ
  assert.equal(buildPlBs({...base(), asOf: '2026-10', contractProduction: contract()}).companyBs.rows.find((r) => r.key === 'contract_deposit').value, -1780000);
});

test('FR-ACCT-PROFIT-014 入金の会社 PL は、締めた案件の会社に残る額を利益に入れず、未確定の行（利益の対象外）に出し、注記も入金の側だけ', () => {
  const plain = buildPlBsForBasis(base(), 'cash');
  const report = buildPlBsForBasis({...base(), contractProduction: contract()}, 'cash');
  assert.equal(row(report, 'contract_production'), undefined);
  const unsettled = row(report, 'contract_production:cash');
  assert.deepEqual([unsettled.values.period, unsettled.excluded, unsettled.origin], [3820000, true, 'unverified']);
  assert.equal(row(report, 'netIncome').values.period, row(plain, 'netIncome').values.period);
  assert.deepEqual(report.notes.filter((n) => n.includes('受託制作')), ['受託制作の締めた案件の会社に残る額は、入金ベースでは利益に入れず未確定の行に出しています（受託の入金と実費の支払を案件に結ぶ記録が無く、入金の月を決められないため）。']);
  assert.equal(report.contractProduction.inProfit, false);
  assert.ok(checksOk(report.checks), JSON.stringify(report.checks.filter((c) => c.value !== 0)));
});

test('FR-ACCT-PROFIT-014 FR-ACCT-PROFIT-020 会社PL の受託制作の表は、状態の札・締めた月・実績・見込み・わけを出し、無いマスは「未確認」でなく「—」', () => {
  const blocked = {...summary(15, 'FICT-V', 'open', null), blocked: {part: 'keep', state: 'unentered', reasons: ['terms']}};
  const none = {...summary(16, 'FICT-U', 'no_records', null), blocked: {part: 'keep', state: 'unentered', reasons: ['no_money_records']}};
  const unchecked = summary(17, 'FICT-T', 'open', null, {commissionYen: 760000, selfFeeYen: 300000, companyPartYen: 720000, keepYen: 1780000});
  unchecked.flags = {prospective: true, unchecked: true};
  const body = {contractProduction: contractCompany([...contract().projects, blocked, none, unchecked])};
  const rows = contractProjectRows(body);
  assert.deepEqual(rows.map((r) => [r.code, r.stateText, r.month, r.actualYen, r.prospectiveYen, r.tags]), [
    ['FICT-T', '締め前', null, null, 1780000, '未確認・見込み'],
    ['FICT-U', '材料なし', null, null, null, '材料なし'],
    ['FICT-V', '締め前', null, null, null, '未入力'],
    ['FICT-W', '締めた', '2027-01', 1780000, null, ''],
    ['FICT-X', '締めた', '2026-10', 1780000, null, ''],
    ['FICT-Y', '決め直し前', '2026-12', 1780000, -60000, ''],
    ['FICT-Z', '締めた', '2026-12', 260000, null, ''],
  ]);
  const text = (row, key) => cellText(CONTRACT_PROJECT_COLUMNS.find((c) => c.key === key), CONTRACT_PROJECT_COLUMNS.find((c) => c.key === key).value?.(row) ?? row[key]);
  const v = rows.find((r) => r.code === 'FICT-V');
  assert.deepEqual(['month', 'actualYen', 'prospectiveYen'].map((key) => text(v, key)), ['—', '—', '—']);
  const x = rows.find((r) => r.code === 'FICT-X');
  assert.deepEqual(['month', 'actualYen', 'prospectiveYen'].map((key) => text(x, key)), ['2026年10月', '1,780,000', '—']);
  assert.deepEqual(contractProjectRows({}), []);
});

test('FR-ACCT-PROFIT-015 FR-ACCT-PROFIT-018 会社PL の受託制作の表は、材料を組み立てられない案件を「出せない」、読めない締めと欠けた締めの記録をわけに出し、額を0円で埋めない', () => {
  const issue = {...summary(21, 'FICT-R', 'unreadable', null), blocked: {part: 'keep', state: 'unavailable', reasons: ['budget_fix_without_version']},
    closingBlocked: {part: 'keep', state: 'unavailable', reasons: ['budget_fix_without_version']}};
  const unreadableClosing = {...summary(22, 'FICT-Q', 'open', null, {commissionYen: 760000, selfFeeYen: 300000, companyPartYen: 720000, keepYen: 1780000}),
    closingBlocked: {part: 'keep', state: 'unavailable', reasons: ['closed_at']}};
  const incomplete = {...summary(23, 'FICT-P', 'closed', closing('2026-10', 720000)), incompleteClosings: [2]};
  const rows = contractProjectRows({contractProduction: contractCompany([issue, unreadableClosing, incomplete])});
  assert.deepEqual(rows.map((r) => [r.code, r.stateText, r.month, r.actualYen, r.prospectiveYen, r.tags]), [
    ['FICT-P', '締めた', '2026-10', 1780000, null, '締めの記録の欠け'],
    ['FICT-Q', '締め前', null, null, 1780000, '締め 出せない'],
    ['FICT-R', '出せない', null, null, null, '材料の食い違い'],
  ]);
});
