// 会社への利益額（K-16。src/accounting/profit/profit-model.mjs の buildCompanyProfit）に、受託制作の締めた案件の会社に残る額（計上の基準。制作委託費＋
// 残金の会社の取り分＋自社のフィー）を足す（代表の裁定 R3〈brain の D-064 決定3〉と代表の承認 2026-12-01。会社ルートの plans/2026-11-28-production-money-line.md
// の手順11）経路を、架空の小さな記録で確かめる。
// 期待値は計画の式と D-064 決定3 から手で計算した値（下のコメント）。数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCompanyProfit, profitItemRows} from '../src/accounting/profit/profit-model.mjs';
import {contractCompany} from '../src/expenses/project-plbs/contract-company-model.mjs';

const project = (id, over = {}) => ({id, code: `P${String(id).padStart(2, '0')}`, title: `架空案件${id}`, earningType: 'contract_work', earningTypeLabel: '制作受託',
  rateBps: 800, rateReason: null, hasWork: true, mgContracts: 0, purchaseWorks: 0, ...over});
const records = (over = {}) => ({
  projects: [project(1), project(2), project(3)], receipts: {settled: [], unsettled: []}, saleLines: [], expenses: [], expensePayments: [],
  ownInvestmentPayments: [], committeeInvestmentPayments: [], mgPayments: [], buyoutPayments: [], withholdingPartnerIds: [], ...over,
});
const closing = (month, companyPartYen, selfFeeYen = 300000) => ({closingNo: 1, closedAt: null, month, commissionYen: 760000, selfFeeYen, companyPartYen,
  keepYen: 760000 + selfFeeYen + companyPartYen});
const summary = (projectId, state, closingRow, prospective = null, flags = {}) => ({projectId, code: `P${String(projectId).padStart(2, '0')}`, title: `架空案件${projectId}`,
  state, closing: closingRow, closingBlocked: null, prospective, blocked: null, flags: {prospective: false, unchecked: false, ...flags}, incompleteClosings: []});

// 案件1: 2026-10 に締めた（会社の取り分 72万・自社のフィー 30万）。案件2: 締める前（見込み 会社の取り分 72万・自社のフィー 30万・未確認）。
// 案件3: 2026-11 に超過で締めた（会社の取り分 −80万・自社のフィー 30万）。案件1 には入金 950万（請求どおり。×制作委託費率 8% ＝ 76万）がある
const contract = () => contractCompany([
  summary(1, 'closed', closing('2026-10', 720000)),
  summary(2, 'open', null, {commissionYen: 760000, selfFeeYen: 300000, companyPartYen: 720000, keepYen: 1780000}, {unchecked: true}),
  summary(3, 'closed', closing('2026-11', -800000)),
]);
const withReceipt = (over = {}) => records({receipts: {settled: [{projectId: 1, month: '2026-10', exTaxYen: 9500000, partnerId: 7}], unsettled: []}, ...over});

test('FR-ACCT-PROFIT-016 計上の利益額は、締めた月に会社に残る額（制作委託費＋会社の取り分＋自社のフィー）だけ増え、制作委託費は締めの記録の1か所だけで数える', () => {
  const plain = buildCompanyProfit(withReceipt(), {basis: 'accrual'});
  const view = buildCompanyProfit(withReceipt({contractProduction: contract()}), {basis: 'accrual'});
  // 10月: 76万＋72万＋30万＝178万、11月: 76万−80万＋30万＝26万。入金 950万（予算の総額にあたる受け取る制作費）は売上に入れない
  assert.deepEqual(view.months, ['2026-10', '2026-11']);
  assert.deepEqual(view.settled.salesYen, [1780000, 260000]);
  assert.deepEqual(view.settled.profitYen, [1780000, 260000]);
  assert.deepEqual(plain.settled.totals, {salesYen: 0, costYen: 0, profitYen: 0}, '計上の基準は売上明細の売上で、受託の入金（制作費）も入金×受託費率も入らない');
  assert.deepEqual(view.byProject.map((p) => [p.projectId, p.salesYen, p.profitYen]), [[1, 1780000, 1780000], [3, 260000, 260000]]);
  // 費目の行（月×案件）。制作委託費は contract_closed_commission の1行だけ（10月の案件1に 76万が2回入らない）
  const items = profitItemRows(withReceipt({contractProduction: contract()}), {basis: 'accrual'}).filter((r) => r.item.startsWith('contract_'));
  assert.deepEqual(items.map((r) => [r.month, r.projectId, r.item, r.status, r.amount]), [
    ['2026-10', 1, 'contract_closed_commission', 'settled', 760000], ['2026-10', 1, 'contract_closed_company_part', 'settled', 720000],
    ['2026-10', 1, 'contract_closed_self_fee', 'settled', 300000],
    ['2026-11', 3, 'contract_closed_commission', 'settled', 760000], ['2026-11', 3, 'contract_closed_company_part', 'settled', -800000],
    ['2026-11', 3, 'contract_closed_self_fee', 'settled', 300000],
  ]);
});

test('FR-ACCT-PROFIT-016 入金の利益額は、入金×受託費率の 76万円（制作委託費を数えるのはここだけ）のままで、締めた案件の会社の取り分と自社のフィーは未確定の行に出る（利益額に入れない）', () => {
  const plain = buildCompanyProfit(withReceipt(), {basis: 'cash'});
  const view = buildCompanyProfit(withReceipt({contractProduction: contract()}), {basis: 'cash'});
  // 入金 950万×8%＝76万（10月）。締めた分は未確定: 10月 102万・11月 −50万
  assert.equal(plain.settled.totals.salesYen, 760000);
  assert.deepEqual(view.settled.totals, plain.settled.totals);
  const unsettled = view.unsettled.find((r) => r.key === 'contract_closed_cash');
  assert.deepEqual([unsettled.amounts, unsettled.total, unsettled.statusLabel], [[1020000, -500000], 520000, '未確定']);
});

test('FR-ACCT-PROFIT-017 FR-ACCT-PROFIT-018 締める前の分は見込みとして利益額に入れず別に出し、実績は期間に入る締めだけを数える', () => {
  const view = buildCompanyProfit(records({contractProduction: contract()}), {basis: 'accrual', from: '2026-10', to: '2026-10'});
  assert.deepEqual(view.settled.totals, {salesYen: 1780000, costYen: 0, profitYen: 1780000});
  const cp = view.contractProduction;
  assert.deepEqual(cp.actual, {commissionYen: 760000, companyPartYen: 720000, selfFeeYen: 300000, totalYen: 1780000, projectCount: 1});
  // 見込みも同じ考え方（会社に残る額。制作委託費を含む）
  assert.deepEqual(cp.prospective, {commissionYen: 760000, companyPartYen: 720000, selfFeeYen: 300000, totalYen: 1780000, projectCount: 1, uncheckedCount: 1,
    prospectiveCount: 0});
  assert.deepEqual(cp.projects.map((p) => [p.projectId, p.state, p.closingMonth, p.actual?.totalYen ?? null, p.prospective?.totalYen ?? null]),
    [[1, 'closed', '2026-10', 1780000, null], [2, 'open', null, null, 1780000], [3, 'closed', '2026-11', 260000, null]]);
  assert.ok(view.notes.includes('受託制作の締める前の分（見込み）1件は、利益額に入れていません'), JSON.stringify(view.notes));
});

test('FR-ACCT-PROFIT-018 FR-ACCT-PROFIT-021 見てよい案件だけを数え（ほかの案件の締めは入れない）、出せない案件は件数と理由、材料の無い案件は数えない', () => {
  const blocked = {...summary(2, 'open', null), blocked: {part: 'keep', state: 'unentered', reasons: ['terms']}};
  const none = {...summary(4, 'no_records', null), blocked: {part: 'keep', state: 'unentered', reasons: ['no_money_records']}};
  const view = buildCompanyProfit(records({projects: [project(1), project(2), project(4)], contractProduction: contractCompany([summary(1, 'closed', closing('2026-10', 720000)),
    summary(3, 'closed', closing('2026-10', 720000)), blocked, none])}), {basis: 'accrual', includeCompany: false});
  // 案件3 は見てよい案件に無い（利益額にも段にも入らない）
  assert.deepEqual(view.settled.totals.salesYen, 1780000);
  assert.deepEqual(view.contractProduction.projects.map((p) => p.projectId), [1, 2, 4]);
  assert.deepEqual([view.contractProduction.blocked, view.contractProduction.noRecordsCount], [{projectCount: 1, reasons: [{reason: 'terms', count: 1}]}, 1]);
  assert.equal(view.contractProduction.scope, 'permitted_projects');
  assert.ok(view.notes.includes('受託制作の案件 1件は、会社の取り分を出せず、見込みにも入れていません（0円で埋めていません）'));
});

test('FR-ACCT-PROFIT-022 受託制作の案件が無い記録（会社の受託の段が無い）の利益額は、入れる前と同じで段を返さない', () => {
  for (const basis of ['accrual', 'cash']) {
    const plain = buildCompanyProfit(withReceipt(), {basis});
    assert.deepEqual(buildCompanyProfit(withReceipt({contractProduction: null}), {basis}), plain);
    assert.equal(Object.hasOwn(plain, 'contractProduction'), false);
  }
});

test('FR-ACCT-PROFIT-022 費目の表（items。凡例）は受託制作の案件の有無によらず同じで、受託制作の確定の3費目・入金の未確定の1費目・売上明細の除外の1費目を並べる（値の行は増えない）', () => {
  const keys = (view) => view.items.map((i) => i.key);
  const without = buildCompanyProfit(records({projects: [project(1, {earningType: 'own_investment', rateBps: 10000})]}), {basis: 'accrual'});
  const withContract = buildCompanyProfit(records({contractProduction: contract()}), {basis: 'accrual'});
  assert.deepEqual(keys(without), keys(withContract));
  for (const key of ['contract_closed_commission', 'contract_closed_company_part', 'contract_closed_self_fee', 'contract_closed_cash', 'contract_sale_lines', 'contract_project_expense', 'contract_project_expense_amount_differs']) {
    assert.ok(keys(without).includes(key), key);
  }
  assert.deepEqual([without.unsettled, without.excluded, without.settled.totals], [[], [], {salesYen: 0, costYen: 0, profitYen: 0}]);
});

test('FR-ACCT-PROFIT-018 締めの記録の額を読めない案件（会社に残る額が3つの和と合わない・締めた日時を読めない・欠けた締めの記録）は、件数と理由を実績の側に出し、注記も出す', () => {
  const unreadable = {...summary(2, 'closed', null), closingBlocked: {part: 'keep', state: 'unavailable', reasons: ['mismatch']}};
  const incomplete = {...summary(1, 'closed', closing('2026-10', 720000)), incompleteClosings: [2]};
  const unknownAt = {...summary(3, 'closed', null), closingBlocked: {part: 'keep', state: 'unavailable', reasons: ['closed_at']}};
  const view = buildCompanyProfit(records({contractProduction: contractCompany([incomplete, unreadable, unknownAt])}), {basis: 'accrual'});
  assert.deepEqual(view.contractProduction.actualBlocked, {projectCount: 3,
    reasons: [{reason: 'closed_at', count: 1}, {reason: 'incomplete_closing', count: 1}, {reason: 'mismatch', count: 1}]});
  assert.equal(view.settled.totals.salesYen, 1780000, '読めた締め（案件1 の締め1）だけ');
  assert.ok(view.notes.some((n) => n.startsWith('受託制作の案件 3件は、締めの記録に読めない額か欠けた記録があります（closed_at 1件・incomplete_closing 1件・mismatch 1件）')),
    JSON.stringify(view.notes));
});

test('FR-ACCT-PROFIT-016 FR-ACCT-PROFIT-026 受託制作の案件の制作費の請求の売上明細は、締めた案件も締める前の案件も計上の利益額に数えず（売上明細×受託費率を数えない）、外した額は除外の行と注記に出る。締めた案件は締めの記録の額だけ、締める前は見込み。入金は入金×率のまま', () => {
  // 案件1（2026-10 に締めた。会社に残る額 178万）に、締めたあとの 2026-11 の制作費の請求 1,026万（総製作費 950万＋外の制作委託費 76万）の売上明細と、同じ額の入金。
  // 案件2（締める前。見込み 178万）にも 2026-11 の売上明細 500万。2026-12-03 から、締める前の売上明細×8%（40万）も利益額に数えない（要確認16 の仮置き）
  const saleLines = [{projectId: 1, month: '2026-11', exTaxYen: 10260000, partnerId: 7}, {projectId: 2, month: '2026-11', exTaxYen: 5000000, partnerId: 7}];
  const receipts = {settled: [{projectId: 1, month: '2026-11', exTaxYen: 10260000, partnerId: 7}], unsettled: []};
  const recs = records({projects: [project(1), project(2)], saleLines, receipts, contractProduction: contractCompany([summary(1, 'closed', closing('2026-10', 720000)),
    summary(2, 'open', null, {commissionYen: 760000, selfFeeYen: 300000, companyPartYen: 720000, keepYen: 1780000})])});
  const accrual = buildCompanyProfit(recs, {basis: 'accrual'});
  // 10月: 締めの 178万。11月: 0（案件1 の 1,026万×8% ＝ 820,800 も、案件2 の 500万×8% ＝ 40万も数えない）
  assert.deepEqual([accrual.months, accrual.settled.profitYen], [['2026-10', '2026-11'], [1780000, 0]]);
  assert.deepEqual(accrual.byProject.map((p) => [p.projectId, p.profitYen]), [[1, 1780000]]);
  const excluded = accrual.excluded.find((r) => r.key === 'contract_sale_lines');
  assert.deepEqual([excluded.amounts, excluded.total, excluded.projectIds, excluded.amountKind, excluded.side, excluded.label],
    [[0, 15260000], 15260000, [1, 2], 'before_rate', 'sales', '売上明細（受託制作の案件）']);
  assert.ok(accrual.notes.some((n) => n.startsWith('受託制作の案件 2件の売上明細（受け取る制作費の請求）は、預り金で売上でないので、計上の利益額に入れていません')),
    JSON.stringify(accrual.notes));
  // 締める前の案件2 の制作委託費 76万は見込みにだけ出る（利益額に入らない）
  assert.deepEqual([accrual.contractProduction.prospective.commissionYen, accrual.contractProduction.prospective.projectCount], [760000, 1]);
  // 入金: 1,026万×8% ＝ 820,800（11月）。締めた案件の会社の取り分と自社のフィーは未確定。除外の行は出ない
  const cash = buildCompanyProfit(recs, {basis: 'cash'});
  assert.deepEqual([cash.settled.totals.profitYen, cash.excluded.some((r) => r.key === 'contract_sale_lines')], [820800, false]);
  assert.equal(cash.unsettled.find((r) => r.key === 'contract_closed_cash').total, 1020000);
  // 読めない締め・欠けた締めの案件の売上明細も数えない（締めの記録がある。制作委託費を推測で数えない）
  for (const over of [{closing: null, closingBlocked: {part: 'keep', state: 'unavailable', reasons: ['closed_at']}}, {closing: null, incompleteClosings: [1]}]) {
    const blocked = records({projects: [project(1)], saleLines: saleLines.slice(0, 1), contractProduction: contractCompany([{...summary(1, 'open', null), ...over}])});
    assert.equal(buildCompanyProfit(blocked, {basis: 'accrual'}).settled.totals.profitYen, 0, JSON.stringify(over));
  }
  // 受託制作の案件でない案件（自社出資）の売上明細は、いままでどおり売上明細×率で数える
  const own = records({projects: [project(1), project(3, {earningType: 'own_investment', rateBps: 10000})],
    saleLines: [...saleLines.slice(0, 1), {projectId: 3, month: '2026-11', exTaxYen: 300000, partnerId: 7}], contractProduction: contractCompany([summary(1, 'closed', closing('2026-10', 720000))])});
  assert.deepEqual(buildCompanyProfit(own, {basis: 'accrual'}).byProject.map((p) => [p.projectId, p.profitYen]), [[1, 1780000], [3, 300000]]);
});

test('FR-ACCT-PROFIT-030 受託制作の案件の経費は、費用区分（制作費・宣伝費・その他・未整備）によらず利益額から引かず除外の行に出し、件数と額を注記に出す。受託制作でない案件の経費は変えない', () => {
  // 案件1（受託制作。締めた）: 宣伝費 30万・その他 5万・費用区分なし 1万（計上 2026-11）。宣伝費は 11/20 に税込 33万を払い、その他は 2万だけ払った（分割）。
  // 案件3（自社出資。受託制作でない）: その他 7万（2026-11）。受託制作の段は案件1 だけ
  const expenses = [
    {id: 1, projectId: 1, month: '2026-11', exTax: 300000, incTax: 330000, voidedOn: null, kind: 'promotion', bearer: null},
    {id: 2, projectId: 1, month: '2026-11', exTax: 50000, incTax: 55000, voidedOn: null, kind: 'other', bearer: null},
    {id: 3, projectId: 1, month: '2026-11', exTax: 10000, incTax: 11000, voidedOn: null, kind: 'unclassified', bearer: null},
    {id: 4, projectId: 3, month: '2026-11', exTax: 70000, incTax: 77000, voidedOn: null, kind: 'other', bearer: null},
  ];
  const expensePayments = [{id: 1, expenseId: 1, paidOn: '2026-11-20', amount: 330000, reversesId: null, withheld: null},
    {id: 2, expenseId: 2, paidOn: '2026-11-25', amount: 20000, reversesId: null, withheld: null}];
  const recs = records({projects: [project(1), project(3, {earningType: 'own_investment', rateBps: 10000})], expenses, expensePayments,
    contractProduction: contractCompany([summary(1, 'closed', closing('2026-10', 720000))])});
  const accrual = buildCompanyProfit(recs, {basis: 'accrual'});
  // 計上: 案件1 は締めの 178万だけ（経費 36万を引かない）。案件3 のその他 7万は確定の経費のまま
  assert.deepEqual(accrual.byProject.map((p) => [p.projectId, p.salesYen, p.costYen, p.profitYen]), [[1, 1780000, 0, 1780000], [3, 0, 70000, -70000]]);
  const excluded = accrual.excluded.find((r) => r.key === 'contract_project_expense');
  assert.deepEqual([excluded.label, excluded.total, excluded.projectIds, excluded.status], ['受託制作の案件の経費（制作費以外）', 360000, [1], 'excluded']);
  assert.equal(accrual.unsettled.some((r) => r.projectIds.includes(1)), false, '受託制作の案件の経費を未確定（宣伝費 負担者未登録・費用区分未整備）にも出さない');
  assert.ok(accrual.notes.includes('受託制作の案件 1件の経費（経費 3件・税別 360,000円）は、会社の PL と同じく費用区分によらず利益額から引いていません（除外の行）'), JSON.stringify(accrual.notes));
  // 入金: 払い切った宣伝費 30万（税別）と、税込額と違う額の出金 2万（税込）を除外の行へ。案件3 は未払なので入金の経費に出ない
  const cash = buildCompanyProfit(recs, {basis: 'cash'});
  assert.deepEqual(cash.excluded.filter((r) => r.key.startsWith('contract_project_expense')).map((r) => [r.key, r.total]),
    [['contract_project_expense', 300000], ['contract_project_expense_amount_differs', 20000]]);
  assert.equal(cash.unsettled.some((r) => r.key === 'expense_amount_differs'), false);
  assert.ok(cash.notes.includes('受託制作の案件 1件の経費（出金 1件・税別 300,000円・税込額と違う額の出金 1件・税込 20,000円）は、会社の PL と同じく費用区分によらず利益額から引いていません（除外の行）'), JSON.stringify(cash.notes));
  // 受託制作の段が無い記録（受託制作の案件が無い組織）では、同じ経費の費目は変わらない（宣伝費は負担者未登録の未確定、その他は確定）
  const plain = buildCompanyProfit(records({projects: [project(1, {earningType: 'own_investment', rateBps: 10000})], expenses: expenses.slice(0, 2), expensePayments}), {basis: 'accrual'});
  assert.deepEqual([plain.settled.totals.costYen, plain.unsettled.find((r) => r.key === 'promotion_unregistered').total, plain.excluded], [50000, 300000, []]);
});
