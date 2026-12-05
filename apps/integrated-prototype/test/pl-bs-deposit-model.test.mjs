// 受託制作の案件の制作費（請求の売上明細と入金）を会社の PL の売上から外し、会社 BS の「受託制作の預り金」に置く（会社ルートの
// plans/2026-11-28-production-money-line.md の手順11b。要件 docs/requirements/accounting/company-profit.md の FR-ACCT-PROFIT-022・024・025）。
// 純関数 buildPlBs（src/reports/pl-bs-model.mjs）と buildPlBsForBasis（入金の基準。pl-bs-cash-model.mjs）に、小さな架空の材料を渡して確かめる。
// 期待値は要件の式（預り金＝入金（税込）−締めて会社に残る額。売上・売掛金・未払消費税等に入れない）から下のコメントのとおり手で計算した。
// 受託制作の作品の無い材料（plain）と比べ、受託制作でない作品の値が変わらないことも確かめる。数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPlBs, DEFAULT_ACCOUNTS, checksOk} from '../src/reports/pl-bs-model.mjs';
import {buildPlBsForBasis} from '../src/reports/pl-bs-cash-model.mjs';
import {contractCompany} from '../src/expenses/project-plbs/contract-company-model.mjs';
import {HINT_COLUMNS} from '../src/pl-bs/pl-bs-view.mjs';
import {cellText} from '../src/ui/grid-model.mjs';

const ACCOUNTS = DEFAULT_ACCOUNTS.map((row, index) => ({...row, id: index + 1}));
const acc = (code) => ACCOUNTS.find((row) => row.code === code).id;

// 自社作品 A（案件1。公開 2026-10）: 売上 1,000（10月・税 100）、P&A 200（11月・税 20、11月に 220 を払った）。期間 2026-10〜12、BS の基準月 2026-12
const plainInput = () => ({
  from: '2026-10', to: '2026-12', asOf: '2026-12',
  fiscal: {fiscalStartMonth: 5, confirmed: true},
  profile: {selfPartnerId: null, openingMonth: null},
  accounts: ACCOUNTS,
  works: [{id: 1, code: 'A', title: '作品A（架空）', projectId: 1, committee: false, releaseMonth: '2026-10', releaseSource: 'window'}],
  saleLines: [{saleId: 1, workId: 1, month: '2026-10', amount: 1000, tax: 100, channelGroup: 'theatrical'}],
  expenses: [{id: 1, workId: 1, projectId: 1, month: '2026-11', category: 'P&A', accountId: acc('6100'), accountName: 'P&A', systemKey: 'promotion', section: 'sga',
    recognitionTiming: 'incurred_month', exTax: 200, tax: 20, incTax: 220}],
  expensePayments: [{id: 1, expenseId: 1, paidOn: '2026-11-20', amount: 220}],
  receipts: [],
  cashSide: {receiptAllocations: [], invoiceLines: [], expensePayments: [{id: 1, expenseId: 1, paidOn: '2026-11-20', amount: 220, reversesId: null, withheld: null}]},
});

// 受託制作の作品 C（案件2。型「受託制作」）。締め（案件2）: 制作委託費 76万・自社のフィー 30万・残金の会社分 72万 ＝ 会社に残る 178万
const closing = (month) => ({closingNo: 1, closedAt: null, month, commissionYen: 760000, selfFeeYen: 300000, companyPartYen: 720000, keepYen: 1780000});
const summary = (projectId, code, state, closingRow, prospective = null) => ({projectId, code, title: `${code}（架空）`, state, closing: closingRow, closingBlocked: null,
  prospective, blocked: null, flags: {prospective: false, unchecked: false}, incompleteClosings: []});
const KEEP = {commissionYen: 760000, selfFeeYen: 300000, companyPartYen: 720000, keepYen: 1780000};
const closed = (month = '2026-11') => contractCompany([summary(2, 'FICT-C', 'closed', closing(month))]);
const open = () => contractCompany([summary(2, 'FICT-C', 'open', null, KEEP)]);
const WORK_C = {id: 2, code: 'C', title: '受託作品C（架空）', projectId: 2, committee: false, contract: true, releaseMonth: null, releaseSource: null};

// 制作費の請求（総製作費 950万＋外の制作委託費 76万 ＝ 税抜 1,026万・税 102.6万・税込 1,128.6万）と、その入金
const FEE = {exTax: 10260000, tax: 1026000, inc: 11286000};
function withContract({contract = closed(), saleMonth = '2026-12', received = FEE.inc, receivedOn = '2026-12-15', reversedOn = null, extra = {}} = {}) {
  const input = plainInput();
  input.works = [...input.works, WORK_C];
  input.saleLines = [...input.saleLines, {saleId: 2, workId: 2, month: saleMonth, amount: FEE.exTax, tax: FEE.tax, channelGroup: 'other'}];
  if (received !== null) {
    input.receipts = [{receiptId: 1, invoiceId: 1, receivedOn, amount: received, weights: [{workId: 2, weight: FEE.inc}]},
      ...(reversedOn ? [{receiptId: 1, invoiceId: 1, receivedOn: reversedOn, amount: -received, weights: [{workId: 2, weight: FEE.inc}]}] : [])];
    input.cashSide = {...input.cashSide, receiptAllocations: [{receiptId: 1, invoiceId: 1, amount: received, receivedOn, reversedOn, invoiceIncTax: FEE.inc}],
      invoiceLines: [{invoiceId: 1, saleId: 2, exTax: FEE.exTax, incTax: FEE.inc, workId: 2, bps: 10000}]};
  }
  return {...input, contractProduction: contract, ...extra};
}

const SALES_NOTE = '受託制作の案件の作品の売上明細は、受け取る制作費（預り金）として売上に入れていません。売上に入るのは締めたときの会社に残る額（売上高の「受託制作」）だけです。';
const row = (report, key) => report.companyPl.rows.find((r) => r.key === key);
const bsRow = (report, key) => report.companyBs.rows.find((r) => r.key === key);
const hint = (report, key) => report.companyBs.hints.find((h) => h.key === key);
const work = (report, id) => report.workPl.find((w) => w.workId === id);
const balance = (report, id) => report.workBalances.find((w) => w.workId === id);

test('FR-ACCT-PROFIT-024 FR-ACCT-PROFIT-025 計上: 締めたあとに請求・入金した受託制作の制作費は売上に入らず、預り金＝入金 1,128.6万−締めの 178万＝950.6万で、売掛金・消費税・差額は変わらない', () => {
  const plain = buildPlBs(plainInput());
  const report = buildPlBs(withContract());
  // 売上高（自社作品）は A の 1,000 のまま（1,026万を足さない）。売上高（計）と当期純利益は受託制作の行の 178万（11月）だけ増える
  assert.deepEqual(row(report, 'own_sales').values, row(plain, 'own_sales').values);
  assert.equal(row(report, 'own_sales').values.period, 1000);
  assert.equal(row(report, 'sales:other'), undefined, '受託制作の作品の売上明細の流通の内訳の行も出さない');
  assert.deepEqual(row(report, 'contract_production').values, {'m:2026-10': 0, 'm:2026-11': 1780000, 'm:2026-12': 0, period: 1780000});
  for (const key of ['total:sales', 'netIncome']) assert.equal(row(report, key).values.period - row(plain, key).values.period, 1780000, key);
  // 作品別 PL: C の売上は 0、A は受託制作の作品が無いときと同じ
  assert.deepEqual([work(report, 2).period.sales, work(report, 2).period.revenue, work(report, 2).kindLabel], [0, 0, '受託制作の作品']);
  assert.deepEqual(work(report, 1), work(plain, 1));
  // BS: 現預金は入金の 1,128.6万だけ増え、預り金 950.6万、繰越利益剰余金 +178万。売掛金・未払消費税等・説明のつかない差額は変わらない
  const deposit = bsRow(report, 'contract_deposit');
  assert.deepEqual([deposit.section, deposit.label, deposit.accountCode, deposit.value, deposit.opening, deposit.origin], ['liability', '受託制作の預り金', null, 9506000, 0, 'unverified']);
  assert.equal(bsRow(report, 'cash').value - bsRow(plain, 'cash').value, 11286000);
  assert.equal(bsRow(report, 'retained_earnings').value - bsRow(plain, 'retained_earnings').value, 1780000);
  for (const key of ['receivable', 'consumption_tax']) assert.equal(bsRow(report, key).value, bsRow(plain, key).value, key);
  assert.equal(report.companyBs.difference, plain.companyBs.difference);
  // 手がかり: 締めた額の手がかりは無くなり（預り金で説明する）、実費の支払で減る分は額の無い「未接続」（取り分の渡すは預り金から引く。計画の手順12）。
  // 説明できない残りは変わらない
  assert.equal(hint(report, 'contractProduction'), undefined);
  const unconnected = hint(report, 'contractDepositUnconnected');
  assert.deepEqual([unconnected.value, unconnected.state], [null, 'unconnected']);
  assert.equal(unconnected.label, '受託制作の預り金が実費の支払で減る分（実費の支払を案件に結ぶ記録が無い）');
  assert.equal(report.companyBs.hints.at(-1).value, plain.companyBs.hints.at(-1).value);
  const column = HINT_COLUMNS.find((c) => c.key === 'value');
  assert.equal(cellText(column, column.value(unconnected)), '未接続', '画面と Excel の手がかりの額は「未接続」');
  // 参考: 請求で未入金のもの＝請求の税込 1,128.6万−入金 1,128.6万＝0
  assert.equal(report.companyBs.reference.find((r) => r.key === 'contract_invoice_unreceived').value, 0);
  // 作品別の残高: C の売掛金は期首残高だけ（0）、A は同じ
  assert.equal(balance(report, 2).receivable, 0);
  assert.deepEqual(balance(report, 1), balance(plain, 1));
  // 注記: だれにでも件数と額の無い一文、会社全体を見てよい人の注記に件数と額。照合はどれも差0
  assert.deepEqual(report.notes.filter((n) => n.includes('受託制作の案件の作品')), [SALES_NOTE]);
  assert.deepEqual(report.companyNotes.filter((n) => n.startsWith('外した受託制作')), ['外した受託制作の売上明細は 1件（税抜 10,260,000円）で、入金は会社BSの「受託制作の預り金」に置いています。']);
  assert.ok(checksOk(report.checks), JSON.stringify(report.checks.filter((c) => c.value !== 0)));
});

test('FR-ACCT-PROFIT-024 入金: 受託制作の作品への入金（税抜にした入金も、請求額と違う額の入金も）は入金ベースの売上・未確定の行に入れず、件数と額を注記に出す', () => {
  const plainCash = buildPlBsForBasis(plainInput(), 'cash');
  const report = buildPlBsForBasis(withContract(), 'cash');
  assert.deepEqual(row(report, 'own_sales').values, row(plainCash, 'own_sales').values);
  assert.equal(row(report, 'netIncome').values.period, row(plainCash, 'netIncome').values.period);
  assert.equal(row(report, 'contract_production:cash').values.period, 1780000);
  assert.deepEqual([work(report, 2).period.sales, work(report, 2).unsettled.inflow.period], [0, 0]);
  assert.ok(!report.unsettled.rows.some((u) => u.workId === 2));
  assert.deepEqual(report.notes.filter((n) => n.includes('受託制作の案件の作品')), ['受託制作の案件の作品への入金は、受け取る制作費（預り金）として入金ベースの売上に入れていません。']);
  assert.deepEqual(report.companyNotes.filter((n) => n.startsWith('外した受託制作')), ['外した受託制作の作品への入金は 1件（税抜 10,260,000円）で、会社BSの「受託制作の預り金」に置いています。']);
  // BS は計上と同じ（預り金 950.6万）
  assert.equal(bsRow(report, 'contract_deposit').value, 9506000);

  // 請求額と違う額の入金（1,100万。一部入金）: 税抜にできず、ふつうは未確定の行に出るが、受託制作の作品の分は預り金なので出さない
  const partial = buildPlBsForBasis(withContract({received: 11000000}), 'cash');
  assert.ok(!partial.unsettled.rows.some((u) => u.workId === 2));
  assert.equal(row(partial, 'unsettled:in').values.period, row(plainCash, 'unsettled:in').values.period);
  assert.equal(row(partial, 'netIncome').values.period, row(plainCash, 'netIncome').values.period);
  assert.deepEqual(partial.companyNotes.filter((n) => n.startsWith('外した受託制作')),
    ['外した受託制作の作品への入金は 請求額と違う額の 1件（税込 11,000,000円）で、会社BSの「受託制作の預り金」に置いています。']);
  // 預り金＝1,100万−178万＝922万、参考の未入金＝1,128.6万−1,100万＝28.6万
  assert.equal(bsRow(partial, 'contract_deposit').value, 9220000);
  assert.equal(partial.companyBs.reference.find((r) => r.key === 'contract_invoice_unreceived').value, 286000);
  // 計上の画面の注記（売上明細）は入金の画面に出さない
  assert.ok(![...report.notes, ...report.companyNotes].some((n) => n.startsWith('受託制作の案件の作品の売上明細') || n.startsWith('外した受託制作の売上明細')), JSON.stringify(report.notes));
  // BS は基準によらず計上の材料から作る（参考の未入金の行の前提も同じ。入金の画面の BS は計上の画面の BS と同じ）
  assert.deepEqual(partial.companyBs, buildPlBs(withContract({received: 11000000})).companyBs);
});

test('FR-ACCT-PROFIT-025 締める前の請求・入金は預り金に積むだけで、受託制作の行も利益も出ない。入金の取消は取消日の月に預り金を戻し、BS の基準月までの動きで出す', () => {
  const plain = buildPlBs(plainInput());
  // 10月に請求して10/15 に入金、11/10 に入金を取り消した。案件はまだ締めていない
  const input = withContract({contract: open(), saleMonth: '2026-10', receivedOn: '2026-10-15', reversedOn: '2026-11-10'});
  const report = buildPlBs(input);
  assert.equal(row(report, 'contract_production'), undefined);
  assert.equal(row(report, 'netIncome').values.period, row(plain, 'netIncome').values.period);
  assert.deepEqual(row(report, 'own_sales').values, row(plain, 'own_sales').values);
  // 基準月 2026-12: 入金 1,128.6万−取消 1,128.6万＝0。未入金の請求は参考に 1,128.6万
  assert.equal(bsRow(report, 'contract_deposit').value, 0);
  assert.equal(report.companyBs.reference.find((r) => r.key === 'contract_invoice_unreceived').value, 11286000);
  assert.equal(report.companyBs.difference, plain.companyBs.difference);
  // 基準月 2026-10: 取消の前なので 1,128.6万
  const october = buildPlBs({...input, asOf: '2026-10'});
  assert.equal(bsRow(october, 'contract_deposit').value, 11286000);
  assert.equal(october.companyBs.difference, buildPlBs({...plainInput(), asOf: '2026-10'}).companyBs.difference);
  assert.ok(checksOk(report.checks), JSON.stringify(report.checks.filter((c) => c.value !== 0)));
});

test('FR-ACCT-PROFIT-025 締めの振替が入金を上回る（請求・入金がまだ）と、預り金はマイナスのまま出て注記が出る。期首残高の科目があれば預り金の期首に入る', () => {
  const plain = buildPlBs(plainInput());
  const input = {...plainInput(), works: [...plainInput().works, WORK_C], contractProduction: closed('2026-10')};
  const report = buildPlBs(input);
  // 預り金＝0−178万（10月の締め）。0円にしない。差額は変わらない
  assert.equal(bsRow(report, 'contract_deposit').value, -1780000);
  assert.equal(report.companyBs.difference, plain.companyBs.difference);
  assert.deepEqual(report.companyNotes.filter((n) => n.includes('預り金がマイナス')),
    ['2026年12月末の受託制作の預り金がマイナス（-1,780,000円）です。締めて売上へ振り替えた額が、同じ案件の作品への請求の入金を上回っています（FICT-C 振り替え 1,780,000円・入金 0円）。請求・入金がまだ記録されていないか、入金がほかの作品の請求に結ばれています。']);
  assert.equal(report.companyBs.reference.find((r) => r.key === 'contract_invoice_unreceived').value, 0);
  // 期首残高（基準月 2026-09 の月末残高 500万）を、system_key が contract_deposit の科目で入れた組織: 預り金＝500万−178万＝322万
  const accounts = [...ACCOUNTS, {id: 900, code: '2450', name: '受託制作の預り金', section: 'liability', source: 'system', systemKey: 'contract_deposit', cashEffect: true, sortOrder: 2040}];
  const withOpening = buildPlBs({...input, accounts, profile: {selfPartnerId: null, openingMonth: '2026-09'},
    manual: [{id: 1, accountId: 900, month: '2026-09', kind: 'balance', amount: 5000000, tax: 0, workId: null, status: 'reviewed'}]});
  const deposit = bsRow(withOpening, 'contract_deposit');
  assert.deepEqual([deposit.opening, deposit.value, deposit.accountCode], [5000000, 3220000, '2450']);
});

test('FR-ACCT-PROFIT-022 FR-ACCT-PROFIT-025 受託制作の材料（締め・売上明細・入金）が計算の月に無ければ、預り金の行・手がかり・参考の行を足さず、PL・BS は1円も変わらない', () => {
  const plain = buildPlBs(plainInput());
  // 締めが 2027-01（期間と BS の基準月より後）だけ。受託制作の作品はあるが、売上明細・入金は無い
  const later = buildPlBs({...plainInput(), works: [...plainInput().works, WORK_C], contractProduction: contractCompany([summary(2, 'FICT-C', 'closed', closing('2027-01'))])});
  assert.deepEqual(later.companyBs, plain.companyBs);
  assert.deepEqual(later.companyPl, plain.companyPl);
  assert.deepEqual(later.notes, plain.notes);
  assert.deepEqual(later.companyNotes, plain.companyNotes);
  for (const basis of ['accrual', 'cash']) {
    const a = buildPlBsForBasis(plainInput(), basis);
    const b = buildPlBsForBasis({...plainInput(), contractProduction: null}, basis);
    assert.deepEqual(b, a, basis);
    assert.equal(a.companyBs.rows.some((r) => r.key === 'contract_deposit'), false);
  }
});

test('FR-ACCT-PROFIT-022 FR-ACCT-PROFIT-024 商品の配賦で受託制作の作品とほかの作品にまたがる売上明細は、受託制作の作品の分だけを外し、ほかの作品の分は売上・売掛金に入る', () => {
  const plain = buildPlBs(plainInput());
  const input = withContract({received: null, contract: open()});
  // 売上明細 3（11月・税抜 1,000・税 100）を商品の配賦で A に 600（税 60）、C に 400（税 40）
  input.saleLines = [...plainInput().saleLines, {saleId: 3, workId: 1, month: '2026-11', amount: 600, tax: 60, channelGroup: 'theatrical'},
    {saleId: 3, workId: 2, month: '2026-11', amount: 400, tax: 40, channelGroup: 'theatrical'}];
  const report = buildPlBs(input);
  assert.equal(row(report, 'own_sales').values.period - row(plain, 'own_sales').values.period, 600);
  assert.equal(work(report, 2).period.sales, 0);
  // 売掛金は A の分の税込 660 だけ増える。未払消費税等は 60 だけ。C の 440 は参考の未入金
  assert.equal(bsRow(report, 'receivable').value - bsRow(plain, 'receivable').value, 660);
  assert.equal(bsRow(report, 'consumption_tax').value - bsRow(plain, 'consumption_tax').value, 60);
  assert.equal(report.companyBs.reference.find((r) => r.key === 'contract_invoice_unreceived').value, 440);
  assert.deepEqual(report.notes.filter((n) => n.includes('受託制作の案件の作品')), [SALES_NOTE]);
  assert.deepEqual(report.companyNotes.filter((n) => n.startsWith('外した受託制作')), ['外した受託制作の売上明細は 1件（税抜 400円）で、入金は会社BSの「受託制作の預り金」に置いています。']);
  assert.ok(checksOk(report.checks), JSON.stringify(report.checks.filter((c) => c.value !== 0)));
});

// 受託制作の作品の経費（制作費 800万・税 80万。11/25 に 880万を払った）と、作品を付けない受託制作の案件の経費（その他 10万・税 1万。未払）
const contractExpenses = (input) => ({...input,
  expenses: [...input.expenses,
    {id: 2, workId: 2, projectId: 2, month: '2026-11', category: '制作費', accountId: acc('5300'), accountName: '制作費', systemKey: 'production_cost', section: 'cogs',
      recognitionTiming: 'release_month_once', exTax: 8000000, tax: 800000, incTax: 8800000},
    {id: 3, workId: null, projectId: 2, month: '2026-12', category: '雑費', accountId: acc('6150'), accountName: 'その他', systemKey: 'work_other_expense', section: 'sga',
      recognitionTiming: 'incurred_month', exTax: 100000, tax: 10000, incTax: 110000}],
  expensePayments: [...input.expensePayments, {id: 2, expenseId: 2, paidOn: '2026-11-25', amount: 8800000}],
  cashSide: {...input.cashSide, expensePayments: [...input.cashSide.expensePayments, {id: 2, expenseId: 2, paidOn: '2026-11-25', amount: 8800000, reversesId: null, withheld: null}]},
});

test('FR-ACCT-PROFIT-027 計上: 受託制作の作品（と作品を付けない受託制作の案件）の経費は会社の PL の費用・作品別 PL・仕入税額に入れず、外した件数と額を注記、税込の額を差額の手がかりに出す。預り金は減らさない', () => {
  const plain = buildPlBs(plainInput());
  const billed = buildPlBs(withContract());
  const report = buildPlBs(contractExpenses(withContract()));
  // PL: 費用・利益は経費を入れる前と同じ。作品別 PL の C にも経費は無い。A は変わらない
  for (const key of ['total:cogs', 'total:sga', 'netIncome']) assert.deepEqual(row(report, key).values, row(billed, key).values, key);
  assert.deepEqual([work(report, 2).period.cogs, work(report, 2).period.sga, work(report, 2).period.profit], [0, 0, 0]);
  assert.deepEqual(work(report, 1), work(plain, 1));
  // BS: 未払消費税等は仕入税額 81万を引かない。未払金は未払の 11万だけ増え、現預金は 880万減る。預り金は 950.6万のまま
  assert.equal(bsRow(report, 'consumption_tax').value, bsRow(billed, 'consumption_tax').value);
  assert.equal(bsRow(report, 'expense_payable').value - bsRow(billed, 'expense_payable').value, 110000);
  assert.equal(bsRow(report, 'cash').value - bsRow(billed, 'cash').value, -8800000);
  assert.equal(bsRow(report, 'contract_deposit').value, 9506000);
  // 差額は −(880万＋11万)＝−891万。手がかり「受託制作の作品の経費」で説明し、説明できない残りは変わらない
  assert.equal(report.companyBs.difference - billed.companyBs.difference, -8910000);
  assert.deepEqual(hint(report, 'contractExpenses'), {key: 'contractExpenses', label: '受託制作の作品の経費（会社のPLから外した税込の額。支払で預り金を減らしていない）', value: -8910000});
  assert.equal(report.companyBs.hints.at(-1).value, billed.companyBs.hints.at(-1).value);
  assert.ok(hint(report, 'contractDepositUnconnected'), '実費・取り分の支払の未接続の手がかりは残す');
  // 経費の費目の区分と参考の仮払消費税にも入れない
  assert.deepEqual(report.expenseClassification, billed.expenseClassification);
  assert.equal(report.companyBs.reference.find((r) => r.key === 'expense_input_tax').value, billed.companyBs.reference.find((r) => r.key === 'expense_input_tax').value);
  // 注記: 件数と額は会社の注記だけ
  assert.ok(report.notes.includes('受託制作の案件の作品の経費は、会社のPLの費用に入れていません（会社に残る額が実費を引いた額のため）。'), JSON.stringify(report.notes));
  assert.deepEqual(report.companyNotes.filter((n) => n.startsWith('外した受託制作の経費')),
    ['外した受託制作の経費は 2件（税抜 8,100,000円・仕入税額 810,000円）で、未払消費税等からも引いていません。支払で預り金は減らしていません（差額の手がかり）。']);
  assert.ok(checksOk(report.checks), JSON.stringify(report.checks.filter((c) => c.value !== 0)));
});

test('FR-ACCT-PROFIT-027 入金: 受託制作の作品の経費の出金（税抜にした出金も、税込額と違う額の出金も）は入金ベースの費用・未確定の行に入れず、件数と額を注記に出す', () => {
  const billedCash = buildPlBsForBasis(withContract(), 'cash');
  const input = contractExpenses(withContract());
  // 経費 4（受託制作の作品。税抜 100万・税込 110万）に 50万だけ払った（分割払い。税込額と違う額の出金）
  input.expenses.push({id: 4, workId: 2, projectId: 2, month: '2026-12', category: '機材', accountId: acc('5300'), accountName: '制作費', systemKey: 'production_cost', section: 'cogs',
    recognitionTiming: 'release_month_once', exTax: 1000000, tax: 100000, incTax: 1100000});
  input.cashSide.expensePayments.push({id: 4, expenseId: 4, paidOn: '2026-12-10', amount: 500000, reversesId: null, withheld: null});
  const report = buildPlBsForBasis(input, 'cash');
  assert.deepEqual(row(report, 'netIncome').values, row(billedCash, 'netIncome').values);
  assert.deepEqual(row(report, 'unsettled:out').values, row(billedCash, 'unsettled:out').values);
  assert.ok(!report.unsettled.rows.some((u) => u.kind === 'expense' && [2, 4].includes(u.expenseId)));
  assert.ok(report.notes.includes('受託制作の案件の作品の経費の出金は、会社のPLの費用に入れていません（会社に残る額が実費を引いた額のため）。'), JSON.stringify(report.notes));
  assert.ok(!report.notes.some((n) => n.startsWith('受託制作の案件の作品の経費は、')), '計上の注記は入金の画面に出さない');
  assert.deepEqual(report.companyNotes.filter((n) => n.startsWith('外した受託制作の経費')),
    ['外した受託制作の経費の出金は 1件（税抜 8,000,000円）・税込額と違う額の 1件（税込 500,000円）です。支払で預り金は減らしていません。']);
});

test('FR-ACCT-PROFIT-025 受託制作の作品に付けた期首の売掛金は、入金でまず回収し（残りを預り金に）、件数の照合が合い、回収した額を会社の注記に出す', () => {
  // 期首の基準月 2026-09。作品 C の期首の売掛金 200万（前からの請求）。10月に 1,128.6万を入金（締める前）
  const receivableAccount = ACCOUNTS.find((a) => a.systemKey === 'receivable').id;
  const opening = (input) => ({...input, profile: {selfPartnerId: null, openingMonth: '2026-09'},
    manual: [{id: 1, accountId: receivableAccount, month: '2026-09', kind: 'balance', amount: 2000000, tax: 0, workId: 2, status: 'reviewed'}]});
  const plainOpening = buildPlBs(opening({...plainInput(), works: [...plainInput().works, WORK_C]}));
  const report = buildPlBs(opening(withContract({contract: open(), saleMonth: '2026-10', receivedOn: '2026-10-15'})));
  // C の売掛金 200万−回収 200万＝0、預り金＝1,128.6万−200万＝928.6万。会社の売掛金は A の分だけ
  assert.equal(balance(report, 2).receivable, 0);
  assert.equal(bsRow(report, 'contract_deposit').value, 9286000);
  assert.equal(bsRow(report, 'receivable').value, bsRow(plainOpening, 'receivable').value - 2000000);
  assert.equal(report.companyBs.reference.find((r) => r.key === 'contract_invoice_unreceived').value, 2000000);
  assert.equal(report.companyBs.difference, plainOpening.companyBs.difference);
  assert.ok(report.companyNotes.includes('受託制作の作品への入金のうち 2,000,000円は、作品に付けた期首の売掛金の回収として売掛金から引き、預り金に入れていません。'), JSON.stringify(report.companyNotes));
  assert.ok(checksOk(report.checks), JSON.stringify(report.checks.filter((c) => c.value !== 0)));
  // 入金が期首の売掛金より少ない（50万）なら、全部を回収にあて、預り金は増えない
  const small = buildPlBs(opening(withContract({contract: open(), saleMonth: '2026-10', receivedOn: '2026-10-15', received: 500000})));
  assert.deepEqual([balance(small, 2).receivable, bsRow(small, 'contract_deposit').value], [1500000, 0]);
});

test('FR-ACCT-PROFIT-029 預り金は案件ごとに、同じ案件の作品への入金と締めの振り替えで数え、マイナスの注記は案件ごとの額と作品の無い案件を出す。委員会の契約のある受託制作の作品も受託制作として扱う', () => {
  // 案件2（作品 C。締め 11月）と案件3（作品なし。締め 11月）。どちらも入金なし → 預り金 −178万×2
  const contract = contractCompany([summary(2, 'FICT-C', 'closed', closing('2026-11')), summary(3, 'FICT-D', 'closed', closing('2026-11'))]);
  const report = buildPlBs(withContract({contract, received: null}));
  assert.equal(bsRow(report, 'contract_deposit').value, -3560000);
  assert.deepEqual(report.companyNotes.filter((n) => n.includes('預り金がマイナス')), ['2026年12月末の受託制作の預り金がマイナス（-3,560,000円）です。締めて売上へ振り替えた額が、同じ案件の作品への請求の入金を上回っています（FICT-C 振り替え 1,780,000円・入金 0円／FICT-D 振り替え 1,780,000円・入金 0円・作品なし）。請求・入金がまだ記録されていないか、入金がほかの作品の請求に結ばれています。']);
  // 入金のある案件2 は足りているので、注記に出るのは案件3 だけ（合計はなおマイナスでない: 950.6万−178万＝772.6万なら注記なし）
  const paid = buildPlBs(withContract({contract}));
  assert.equal(bsRow(paid, 'contract_deposit').value, 7726000);
  assert.equal(paid.companyNotes.some((n) => n.includes('預り金がマイナス')), false);
  // 委員会の契約のある受託制作の作品: 受託制作の作品として売上・委員会の取得額に入れず、注記を出す
  const plain = buildPlBs({...plainInput(), profile: {selfPartnerId: 1, openingMonth: null}});
  const both = withContract();
  both.works = both.works.map((w) => (w.id === 2 ? {...w, committee: true} : w));
  both.profile = {selfPartnerId: 1, openingMonth: null};
  both.committee = [{workId: 2, acquisitions: [{month: '2026-11', distribution: 5000, windowFee: 0, managerFee: 0, acquisition: 5000}], error: null, holdNote: null}];
  const committed = buildPlBs(both);
  assert.deepEqual([row(committed, 'own_sales').values.period, row(committed, 'committee_share').values.period], [row(plain, 'own_sales').values.period, 0]);
  assert.deepEqual([work(committed, 2).kind, work(committed, 2).kindLabel], ['own', '受託制作の作品']);
  assert.equal(bsRow(committed, 'contract_deposit').value, 9506000);
  assert.ok(committed.notes.some((n) => n.startsWith('受託制作の案件の作品 1件に製作委員会の契約がありますが、受託制作の作品として扱っています')), JSON.stringify(committed.notes));
});

test('FR-ACCT-PROFIT-024 FR-ACCT-PROFIT-025 境目: 同じ売上明細の請求が2通・請求より多い入金・複数回の一部入金・請求を結べない入金・締め直し・鍵の無い行・入金の取消の件数', () => {
  // 同じ売上明細を2通で請求して両方入金: 預り金は入金2回分（2×1,128.6万−178万）、未入金は −1,128.6万（入りすぎ）。売上明細は1件
  const twice = withContract();
  twice.receipts = [...twice.receipts, {receiptId: 2, invoiceId: 2, receivedOn: '2026-12-16', amount: FEE.inc, weights: [{workId: 2, weight: FEE.inc}]}];
  const dup = buildPlBs(twice);
  assert.deepEqual([bsRow(dup, 'contract_deposit').value, dup.companyBs.reference.find((r) => r.key === 'contract_invoice_unreceived').value], [20792000, -11286000]);
  assert.ok(dup.companyNotes.includes('外した受託制作の売上明細は 1件（税抜 10,260,000円）で、入金は会社BSの「受託制作の預り金」に置いています。'));
  // 請求より多い入金（1,200万）: 預り金 1,200万−178万、未入金 −71.4万。入金ベースは税抜にできない入金として件数と税込の額
  const over = buildPlBsForBasis(withContract({received: 12000000}), 'cash');
  assert.deepEqual([bsRow(over, 'contract_deposit').value, over.companyBs.reference.find((r) => r.key === 'contract_invoice_unreceived').value], [10220000, -714000]);
  assert.ok(over.companyNotes.includes('外した受託制作の作品への入金は 請求額と違う額の 1件（税込 12,000,000円）で、会社BSの「受託制作の預り金」に置いています。'), JSON.stringify(over.companyNotes));
  // 2回の一部入金（500万＋628.6万）: 預り金は和、入金ベースは2件
  const parts = withContract({received: 5000000});
  parts.receipts.push({receiptId: 3, invoiceId: 1, receivedOn: '2026-12-20', amount: 6286000, weights: [{workId: 2, weight: FEE.inc}]});
  parts.cashSide.receiptAllocations.push({receiptId: 3, invoiceId: 1, amount: 6286000, receivedOn: '2026-12-20', reversedOn: null, invoiceIncTax: FEE.inc});
  const split = buildPlBsForBasis(parts, 'cash');
  assert.equal(bsRow(split, 'contract_deposit').value, 9506000);
  assert.ok(split.companyNotes.includes('外した受託制作の作品への入金は 請求額と違う額の 2件（税込 11,286,000円）で、会社BSの「受託制作の預り金」に置いています。'), JSON.stringify(split.companyNotes));
  // 請求の作品を結べない入金（weights なし）は会社の分で、預り金に入れない（売掛金から引く。いままでと同じ）
  const loose = withContract({received: null});
  loose.receipts = [{receiptId: 9, invoiceId: 9, receivedOn: '2026-12-15', amount: 300000, weights: []}];
  const looseReport = buildPlBs(loose);
  assert.equal(bsRow(looseReport, 'contract_deposit').value, -1780000);
  assert.equal(bsRow(looseReport, 'receivable').value, bsRow(buildPlBs(withContract({received: null})), 'receivable').value - 300000);
  // 締め直し（最新の締めが 12月）: 11月末の預り金は振り替える前、12月末は振り替えたあと
  const reclosed = withContract({contract: closed('2026-12'), saleMonth: '2026-10', receivedOn: '2026-10-15'});
  assert.equal(bsRow(buildPlBs({...reclosed, asOf: '2026-11'}), 'contract_deposit').value, 11286000);
  assert.equal(bsRow(buildPlBs(reclosed), 'contract_deposit').value, 9506000);
  // 鍵の無い売上明細2行は2件に数える（1件に潰さない）。入金とその取消は 1件と取消 1件に分ける
  const keyless = withContract({received: null, contract: open()});
  keyless.saleLines = [...plainInput().saleLines, {workId: 2, month: '2026-12', amount: 300, tax: 30, channelGroup: 'other'}, {workId: 2, month: '2026-12', amount: 700, tax: 70, channelGroup: 'other'}];
  assert.ok(buildPlBs(keyless).companyNotes.includes('外した受託制作の売上明細は 2件（税抜 1,000円）で、入金は会社BSの「受託制作の預り金」に置いています。'));
  // 請求額と違う額の入金（1,100万）とその取消: 取消は「請求額と違う額の」件数に数えず、別に出す
  const differsReversed = buildPlBsForBasis(withContract({received: 11000000, receivedOn: '2026-12-05', reversedOn: '2026-12-20'}), 'cash');
  assert.ok(differsReversed.companyNotes.includes('外した受託制作の作品への入金は 請求額と違う額の 1件（税込 11,000,000円）・請求額と違う額の入金の取消 1件（税込 -11,000,000円）で、会社BSの「受託制作の預り金」に置いています。'),
    JSON.stringify(differsReversed.companyNotes));
  const reversed = buildPlBsForBasis(withContract({receivedOn: '2026-12-05', reversedOn: '2026-12-20'}), 'cash');
  assert.ok(reversed.companyNotes.includes('外した受託制作の作品への入金は 1件（税抜 10,260,000円）・取消 1件（税抜 -10,260,000円）で、会社BSの「受託制作の預り金」に置いています。'), JSON.stringify(reversed.companyNotes));
});

test('FR-ACCT-PROFIT-024 FR-ACCT-PROFIT-027 注記の一文（会社全体を見られない人にも返る notes）には件数と額を書かず、件数と額は会社の注記（companyNotes）だけに出す', () => {
  for (const basis of ['accrual', 'cash']) {
    const report = buildPlBsForBasis(contractExpenses(withContract()), basis);
    const contractNotes = report.notes.filter((n) => n.startsWith('受託制作の案件の作品'));
    assert.equal(contractNotes.length, 2, basis);
    for (const note of contractNotes) assert.doesNotMatch(note, /[0-9０-９]|円/, `${basis}: ${note}`);
    assert.equal(report.companyNotes.filter((n) => n.startsWith('外した受託制作')).length, 2, basis);
  }
});

// 取り分の渡す（個人L 48万円・消費税 0円の経費。作品を付けない受託制作の案件の経費。計画の手順12）。12月に渡し、取消を1月に置く
const payoutRow = (id, month, inc) => ({id, workId: null, projectId: 2, month, category: '残金の取り分', accountId: null, accountName: null, systemKey: null, section: null,
  recognitionTiming: null, exTax: inc, tax: 0, incTax: inc, remainderPayout: true});

test('FR-ACCT-PROFIT-025 FR-ACCT-PROFIT-027 取り分の渡す（48万円）は渡した月に預り金から未払へ振り替え（預り金 950.6万−48万＝902.6万）、会社の PL の費用・実費の経費の手がかりに入れず、差額は変わらない。取消は取消の月に戻す', () => {
  const base = buildPlBs(withContract());
  const handed = buildPlBs(withContract({extra: {expenses: [...plainInput().expenses, payoutRow(9, '2026-12', 480000)]}}));
  assert.equal(bsRow(handed, 'contract_deposit').value, 9506000 - 480000);
  assert.equal(bsRow(handed, 'contract_deposit').value - bsRow(base, 'contract_deposit').value, -480000);
  for (const key of ['total:cogs', 'total:sga', 'netIncome']) assert.deepEqual(row(handed, key).values, row(base, key).values, key);
  assert.equal(handed.companyBs.difference, base.companyBs.difference);
  assert.equal(hint(handed, 'contractExpenses'), undefined, '取り分の渡すは実費の経費の手がかりに入れない');
  assert.equal(handed.companyBs.hints.at(-1).value, base.companyBs.hints.at(-1).value);
  assert.deepEqual(handed.companyNotes.filter((n) => n.startsWith('取り分の渡す')),
    ['取り分の渡す（個人へ払う残金の取り分の経費）は 1件（税込 480,000円）で、会社のPLの費用に入れず、会社BSの「受託制作の預り金」から未払へ振り替えています。']);
  assert.ok(checksOk(handed.checks), JSON.stringify(handed.checks.filter((c) => c.value !== 0)));
  // BS の基準月より後（1月）に渡した分は、12月末の預り金から引かない
  const later = buildPlBs(withContract({extra: {expenses: [...plainInput().expenses, payoutRow(9, '2027-01', 480000)]}}));
  assert.equal(bsRow(later, 'contract_deposit').value, 9506000);
  // PL の範囲（10〜12月）の中でも、BS の基準月（11月）より後（12月）に渡した分は、11月末の預り金から引かず、結べない分の注記にも数えない
  const novemberBase = buildPlBs({...withContract({receivedOn: '2026-11-15'}), asOf: '2026-11'});
  const novemberHanded = buildPlBs({...withContract({receivedOn: '2026-11-15', extra: {expenses: [...plainInput().expenses, payoutRow(9, '2026-12', 480000),
    {...payoutRow(11, '2026-12', 120000), workId: 2, projectId: 99}]}}), asOf: '2026-11'});
  assert.ok(Number.isSafeInteger(bsRow(novemberBase, 'contract_deposit').value), '11月末の預り金がある');
  assert.equal(bsRow(novemberHanded, 'contract_deposit').value, bsRow(novemberBase, 'contract_deposit').value);
  assert.equal(novemberHanded.companyNotes.some((n) => n.startsWith('取り分の渡すの経費のうち')), false);
  // 12月に渡して12月に取り消した（取消の負の行）: 預り金は元のまま
  const voided = buildPlBs(withContract({extra: {expenses: [...plainInput().expenses, payoutRow(9, '2026-12', 480000), payoutRow(-9, '2026-12', -480000)]}}));
  assert.equal(bsRow(voided, 'contract_deposit').value, 9506000);
  assert.equal(voided.companyBs.difference, base.companyBs.difference);
  // 渡すでない受託制作の案件の経費（実費の経費）は、いままでどおり預り金を減らさず手がかりに出す
  const actual = buildPlBs(withContract({extra: {expenses: [...plainInput().expenses, {...payoutRow(10, '2026-12', 480000), remainderPayout: false}]}}));
  assert.equal(bsRow(actual, 'contract_deposit').value, 9506000);
  assert.equal(hint(actual, 'contractExpenses').value, -480000);
});

test('FR-ACCT-PROFIT-025 FR-ACCT-PROFIT-027 受託制作の作品の経費だが案件を受託制作の案件として読めない取り分の渡す（案件が受託制作の集合に無い・案件の ID が無い）は黙って落とさず、件数と税込を会社の注記に出し、預り金から引かない', () => {
  const base = buildPlBs(withContract());
  // 受託制作の作品（作品2）に付いた取り分の経費で、案件の ID が受託制作の案件（2）と食い違う記録。BS の基準月より後（1月）の分は数えない
  const onWork = (id, month, inc, projectId) => ({...payoutRow(id, month, inc), workId: 2, projectId});
  const unplaced = buildPlBs(withContract({extra: {expenses: [...plainInput().expenses, onWork(9, '2026-12', 480000, 99), onWork(11, '2026-12', 120000, null),
    onWork(12, '2027-01', 50000, 99)]}}));
  assert.equal(bsRow(unplaced, 'contract_deposit').value, bsRow(base, 'contract_deposit').value);
  assert.deepEqual(unplaced.companyNotes.filter((n) => n.startsWith('取り分の渡すの経費のうち')),
    ['取り分の渡すの経費のうち 2件（税込 600,000円）は、案件を受託制作の案件として読めず、「受託制作の預り金」から引いていません（その分は差額に出ます）。']);
  // 結べた分だけなら注記は出ない
  const placed = buildPlBs(withContract({extra: {expenses: [...plainInput().expenses, payoutRow(9, '2026-12', 480000)]}}));
  assert.equal(placed.companyNotes.some((n) => n.startsWith('取り分の渡すの経費のうち')), false);
});
