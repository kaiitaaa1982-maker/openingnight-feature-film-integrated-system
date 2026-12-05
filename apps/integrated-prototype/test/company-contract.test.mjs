// 会社の受託の段（会社ルートの plans/2026-11-28-production-money-line.md の手順11。要件 docs/requirements/accounting/company-profit.md の FR-ACCT-PROFIT-014〜022）を、
// 正解表（test/fixtures/company-contract/cases.json。src を読まずに計画の式と代表の裁定 R3 から手で計算した）の6案件を人が画面でするのと同じ受け口で入れて、
// 会社の PL・BS（/api/reports/pl-bs）・会社への利益額（/api/accounting/profit）・源泉別（…/profit/sources）・報酬と利益（/api/accounting/compensation）で確かめる。
// 締めた月は試験を流した日時の日本時間の月（M）。額は入れる前の応答との差で比べる（試験の DB にほかの記録があっても同じ）。数字・名前はすべて架空。
// ON_TEST_DB=pg で同じ試験が PostgreSQL で流れる
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createApp} from '../src/app.mjs';
import * as planning from '../src/planning/planning-store.mjs';
import {registerSourceDocument} from '../src/source-documents/source-documents-store.mjs';
import {openTestDb} from './test-db.mjs';
import {ensureExpenseDemoSettings} from '../scripts/seed-expense-support.mjs';

const CASES = JSON.parse(readFileSync(new URL('./fixtures/company-contract/cases.json', import.meta.url), 'utf8'));
const ADMIN = 1;
const PARTS = ['commissionYen', 'selfFeeYen', 'companyPartYen', 'keepYen'];

async function appWithLogin(db) {
  const app = createApp({db, mode: 'local'});
  const login = async (email) => {
    const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };
  const call = async (cookie, path, {method = 'GET', payload} = {}) => {
    const response = await app.request(`/api${path}`, {method, headers: {cookie, ...(payload ? {'content-type': 'application/json'} : {})}, body: payload ? JSON.stringify(payload) : undefined});
    const text = await response.text();
    const json = (response.headers.get('content-type') ?? '').includes('application/json');
    return {status: response.status, body: json ? JSON.parse(text) : text};
  };
  return {login, call};
}

const ok = (result, label) => {
  assert.ok(result.status >= 200 && result.status < 300, `${label}: ${result.status} ${JSON.stringify(result.body)}`);
  return result.body;
};
const actualLine = ([categoryCode, exTaxYen], i) => ({spentOn: `2026-10-${String(i + 1).padStart(2, '0')}`, categoryCode, payeeName: `架空の支払先${i + 1}`,
  incTaxYen: exTaxYen + exTaxYen / 10, exTaxYen, taxYen: exTaxYen / 10, entryMethod: 'human'});
// 締めた日時（UTC の 'YYYY-MM-DD HH:MM:SS'）の日本時間の月。src の関数を使わずに出す
const jstMonth = (closedAt) => new Date(Date.parse(`${String(closedAt).replace(' ', 'T')}${/Z|[+-]\d\d:?\d\d$/.test(closedAt) ? '' : 'Z'}`) + 9 * 3600 * 1000).toISOString().slice(0, 7);

async function addActual(call, admin, workId, rows, label) {
  if (!rows.length) return;
  const added = ok(await call(admin, `/expenses/works/${workId}/actual-lines`, {method: 'POST', payload: {lines: rows.map(actualLine)}}), `${label} 実費`);
  ok(await call(admin, `/expenses/works/${workId}/actual-lines/checks`, {method: 'POST', payload: {lineIds: added.lineIds}}), `${label} 確認`);
}

// 正解表の1案件を受け口で入れる（契約の版・予算書と確定・実費と確認・取引先・契約書の原本・条件の版・締め・締めたあとの実費）
async function seedProject(db, call, admin, spec) {
  const base = CASES.base;
  const projectId = await planning.createProject(db, 1, {code: spec.code, title: `${spec.code}（架空）`, projectType: 'contract_production', earningType: 'contract_work',
    baseAmountYen: null, revenueRateBps: null, counterpartyName: null, keyPerson: null, startedOn: null, planningFolder: null, note: null, stage: null}, {createdBy: ADMIN});
  const workId = Number((await db.get('INSERT INTO works(org_id,project_id,code,title) VALUES(1,?,?,?) RETURNING id', [projectId, `${spec.code}-W1`, '架空の作品'])).id);
  ok(await call(admin, `/planning/projects/${projectId}/contract-versions`, {method: 'POST', payload: {previousVersionNo: 0, ...base.contract}}), `${spec.code} 契約の版`);
  const budget = Object.hasOwn(spec, 'budget') ? spec.budget : base.budget;
  if (budget) {
    ok(await call(admin, `/planning/projects/${projectId}/budget/versions`, {method: 'POST', payload: {reason: '架空の版', managementFeeYen: budget.managementFeeYen,
      contingencyYen: budget.contingencyYen, lines: budget.lines.map(([categoryCode, name, amountExTaxYen]) => ({categoryCode, name, amountExTaxYen}))}}), `${spec.code} 予算書`);
    ok(await call(admin, `/planning/projects/${projectId}/budget/fixes`, {method: 'POST', payload: {action: 'fix', versionNo: 1, reason: '架空'}}), `${spec.code} 確定`);
  }
  await addActual(call, admin, workId, spec.actual ?? base.actual, spec.code);
  if (spec.terms !== null) {
    const terms = {...base.terms, ...(spec.terms ?? {})};
    const partnerIds = {};
    for (const p of terms.parties.filter((x) => x.partner)) {
      partnerIds[p.partner] = Number((await db.get('INSERT INTO partners(org_id,code,name) VALUES(1,?,?) RETURNING id', [`${spec.code}-${p.partner}`, `${spec.code}-${p.partner}（架空）`])).id);
    }
    const documentId = (await registerSourceDocument(db, {orgId: 1, userId: ADMIN, kind: 'contract', fileName: `${spec.code}-架空の契約書.pdf`, mediaType: 'application/pdf',
      receivedOn: '2026-10-01', bytes: new TextEncoder().encode(`架空の契約書 ${spec.code}`)})).id;
    ok(await call(admin, `/expenses/projects/${projectId}/remainder-terms/versions`, {method: 'POST', payload: {previousVersionNo: 0, sourceDocumentId: documentId,
      contractChecked: terms.contractChecked, feePlacement: terms.feePlacement, receivingAccount: terms.receivingAccount, deficitBearing: terms.deficitBearing,
      parties: terms.parties.map(({partner, ...p}) => (partner ? {...p, partnerId: partnerIds[partner]} : p)), fees: terms.fees, destinations: terms.destinations}}),
    `${spec.code} 条件の版`);
  }
  if (spec.close) {
    const money = ok(await call(admin, `/expenses/projects/${projectId}/money`), `${spec.code} お金`);
    ok(await call(admin, `/expenses/projects/${projectId}/remainder-closings`, {method: 'POST', payload: {previousClosingNo: money.close.latestNo, ...money.close.expect}}),
      `${spec.code} 締め`);
  }
  await addActual(call, admin, workId, spec.afterClose ?? [], `${spec.code} 締めたあと`);
  return {projectId, workId};
}

async function seedAll(db, call, admin) {
  const ids = {};
  for (const spec of CASES.projects) ids[spec.code] = (await seedProject(db, call, admin, spec)).projectId;
  // 締めた月（M）: 締めた案件の PL の締めの列の締めた日時の日本時間の月
  const closedAt = ok(await call(admin, `/expenses/projects/${ids['FICT-CC-1']}/plbs`), 'PL・BS').columns.find((c) => c.key === 'closing').closedAt;
  return {ids, month: jstMonth(closedAt)};
}

const pick = (row, keys = PARTS) => Object.fromEntries(keys.map((key) => [key, row[key]]));
const rowOf = (body, key) => body.companyPl.rows.find((row) => row.key === key);
const plbsOf = (call, cookie, month, basis) => call(cookie, `/reports/pl-bs?from=${month}&to=${month}&asOf=${month}&basis=${basis}`);

test('FR-ACCT-PROFIT-014 FR-ACCT-PROFIT-015 FR-ACCT-PROFIT-020 FR-ACCT-PROFIT-025 締めた案件の会社に残る額が会社の PL の売上高の受託制作の行に締めた月で入り、正解表と差0円で、締める前は見込み・材料の無い案件は件数で分かれる', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  // 締めた月（M）は入れたあとに決まるので、入れる前の応答は M を予想して読む（日本時間の今の月。M はそれ以後）
  const guess = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);
  const before = {accrual: ok(await plbsOf(call, admin, guess, 'accrual'), '前（計上）'), cash: ok(await plbsOf(call, admin, guess, 'cash'), '前（入金）')};
  assert.equal(before.accrual.contractProduction, undefined, '受託制作の案件が無い組織は会社の受託の段を出さない');
  const {ids, month} = await seedAll(db, call, admin);
  assert.equal(month, guess, '締めた月は試験を流した月');
  const want = CASES.expected.companyPl;

  const accrual = ok(await plbsOf(call, admin, month, 'accrual'), '計上');
  const row = rowOf(accrual, 'contract_production');
  assert.equal(row.section, 'sales');
  assert.equal(row.values.period, want.actual.keepYen);
  assert.deepEqual(['commission', 'selfFee', 'companyPart'].map((key) => rowOf(accrual, `contract_production:${key}`).values.period),
    [want.actual.commissionYen, want.actual.selfFeeYen, want.actual.companyPartYen]);
  // 当期純利益は会社に残る額だけ増え、照合は全部が差0
  const net = (body) => rowOf(body, 'netIncome').values.period;
  assert.equal(net(accrual) - net(before.accrual), want.netIncomeAccrualDeltaYen);
  assert.deepEqual(accrual.checks.filter((c) => c.value !== 0), []);
  assert.ok(accrual.checks.some((c) => c.item.startsWith('会社PLの受託制作（期間計）')));
  // BS（手順11b）: 繰越利益剰余金に入る額は受託制作の預り金から振り替える（請求・入金が無いのでマイナス）。説明のつかない差額・手がかりで説明できない残りは変わらない
  assert.equal(accrual.companyBs.rows.find((r) => r.key === 'contract_deposit').value, want.bsDepositYen);
  assert.equal(accrual.companyBs.difference, before.accrual.companyBs.difference);
  assert.equal(accrual.companyBs.hints.at(-1).value, before.accrual.companyBs.hints.at(-1).value);

  // 会社の受託の段（実績・見込み・額を出せない案件）
  const cp = accrual.contractProduction;
  assert.deepEqual({...pick(cp.actual.total), projectCount: cp.actual.projectCount}, want.actual);
  assert.deepEqual(pick(cp.actual.period), pick(want.actual));
  assert.deepEqual({...pick(cp.prospective.total), projectCount: cp.prospective.projectCount, uncheckedCount: cp.prospective.uncheckedCount,
    prospectiveCount: cp.prospective.prospectiveCount}, want.prospective);
  assert.deepEqual([cp.blocked.prospective.projectCount, cp.noRecordsCount], [want.blockedProspectiveCount, 1]);
  assert.equal(cp.inProfit, true);
  for (const spec of CASES.projects) {
    const p = cp.projects.find((x) => x.projectId === ids[spec.code]);
    assert.equal(p.state, spec.expected.state, spec.code);
    assert.deepEqual(p.closing ? pick(p.closing) : null, spec.expected.actual, `${spec.code} 実績`);
    assert.deepEqual(p.prospective ? pick(p.prospective) : null, spec.expected.prospective, `${spec.code} 見込み`);
    assert.equal(Boolean(p.blocked && p.state !== 'no_records'), Boolean(spec.expected.blocked), `${spec.code} 出せない`);
    if (spec.expected.unchecked) assert.equal(p.flags.unchecked, true, spec.code);
  }

  // 入金ベースは利益に入れず、未確定の行に出す
  const cash = ok(await plbsOf(call, admin, month, 'cash'), '入金');
  assert.equal(net(cash) - net(before.cash), want.netIncomeCashDeltaYen);
  assert.equal(rowOf(cash, 'contract_production'), undefined);
  const unsettled = rowOf(cash, 'contract_production:cash');
  assert.deepEqual([unsettled.values.period, unsettled.excluded, unsettled.origin], [want.actual.keepYen, true, 'unverified']);
  assert.equal(cash.contractProduction.inProfit, false);
  // 受託制作の注記は入金の側だけ（計上の注記は出ない）と、BS（基準によらない）の預り金のマイナスの注記
  const monthText = `${Number(month.slice(0, 4))}年${Number(month.slice(5, 7))}月`;
  assert.deepEqual(cash.notes.filter((n) => n.includes('受託制作')).map((n) => n.slice(0, 30)),
    ['受託制作の締めた案件の会社に残る額は、入金ベースでは利益に入', `${monthText}末の受託制作の預り金がマイナス（-3,820,000円）です。`.slice(0, 30)], '入金の注記だけ');
});

test('FR-ACCT-PROFIT-015 性質: 会社の受託の段の実績は案件の PL の締めの列の和、実績＋見込みはいまの列の和（4つの額とも差0円）', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const {ids, month} = await seedAll(db, call, admin);
  const cp = ok(await plbsOf(call, admin, month, 'accrual'), '会社の PL').contractProduction;
  const keyOf = {commissionYen: 'commission', selfFeeYen: 'selfFee', companyPartYen: 'companyPart', keepYen: 'keep'};
  const closingSum = Object.fromEntries(PARTS.map((k) => [k, 0]));
  const nowSum = Object.fromEntries(PARTS.map((k) => [k, 0]));
  for (const code of Object.keys(ids)) {
    const p = ok(await call(admin, `/expenses/projects/${ids[code]}/plbs`), code);
    const cell = (key, column) => p.pl?.rows.find((r) => r.key === key)?.cells[column];
    const hasClosing = p.columns?.some((c) => c.key === 'closing');
    for (const k of PARTS) {
      if (hasClosing) closingSum[k] += cell(keyOf[k], 'closing').yen;
      const now = p.applicable ? cell(keyOf[k], 'now') : null;
      if (now?.state === 'amount' && PARTS.every((x) => cell(keyOf[x], 'now').state === 'amount')) nowSum[k] += now.yen;
    }
  }
  assert.deepEqual(pick(cp.actual.total), closingSum);
  assert.deepEqual(Object.fromEntries(PARTS.map((k) => [k, cp.actual.total[k] + cp.prospective.total[k]])), nowSum);
});

test('FR-ACCT-PROFIT-016 FR-ACCT-PROFIT-017 FR-ACCT-PROFIT-018 計上の利益額は締めた案件の会社に残る額（制作委託費＋会社の取り分＋自社のフィー）だけ増え（制作委託費は1回だけ）、入金は未確定、締める前は見込みに分かれる', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const guess = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);
  const before = {accrual: ok(await call(admin, `/accounting/profit?basis=accrual&from=${guess}&to=${guess}`), '前'),
    cash: ok(await call(admin, `/accounting/profit?basis=cash&from=${guess}&to=${guess}`), '前（入金）')};
  assert.equal(before.accrual.contractProduction, undefined);
  const {ids, month} = await seedAll(db, call, admin);
  const want = CASES.expected.profit;
  const accrual = ok(await call(admin, `/accounting/profit?basis=accrual&from=${month}&to=${month}`), '計上');
  const total = (view, key) => view.settled.totals[key];
  assert.equal(total(accrual, 'salesYen') - total(before.accrual, 'salesYen'), want.accrualSalesDeltaYen);
  assert.equal(total(accrual, 'profitYen') - total(before.accrual, 'profitYen'), want.accrualProfitDeltaYen);
  // 制作委託費を1回だけ数える: 足した額＝会社の PL の受託制作の行（会社に残る額）。制作委託費を二重に足すと 382万＋228万になる
  const pl = ok(await plbsOf(call, admin, month, 'accrual'), '会社の PL').contractProduction.actual.total;
  assert.equal(want.accrualSalesDeltaYen, pl.keepYen);
  assert.notEqual(want.accrualSalesDeltaYen, pl.keepYen + pl.commissionYen);
  assert.deepEqual(Object.fromEntries(Object.keys(want.byProject).map((code) => [code, accrual.byProject.find((p) => p.projectId === ids[code]).profitYen])), want.byProject);
  assert.deepEqual(accrual.settled.profitYen, accrual.settled.salesYen.map((s, i) => s - accrual.settled.costYen[i]));
  // 費目の行: 確定の3費目（制作委託費は計上の基準ではこの1か所だけ）
  assert.deepEqual(['contract_closed_commission', 'contract_closed_company_part', 'contract_closed_self_fee'].map((key) => accrual.items.find((i) => i.key === key).status),
    ['settled', 'settled', 'settled']);
  const cp = accrual.contractProduction;
  assert.deepEqual({...cp.actual}, want.actual);
  assert.deepEqual({commissionYen: cp.prospective.commissionYen, companyPartYen: cp.prospective.companyPartYen, selfFeeYen: cp.prospective.selfFeeYen,
    totalYen: cp.prospective.totalYen, projectCount: cp.prospective.projectCount, uncheckedCount: cp.prospective.uncheckedCount}, want.prospective);
  assert.deepEqual([cp.blocked.projectCount, cp.noRecordsCount], [want.blockedCount, want.noRecordsCount]);
  assert.ok(accrual.notes.some((n) => n.startsWith(`受託制作の締める前の分（見込み）${want.prospective.projectCount}件`)), JSON.stringify(accrual.notes));
  // 入金: 利益額は変わらず、未確定の行に出る
  const cash = ok(await call(admin, `/accounting/profit?basis=cash&from=${month}&to=${month}`), '入金');
  assert.equal(total(cash, 'profitYen') - total(before.cash, 'profitYen'), want.cashProfitDeltaYen);
  assert.equal(cash.unsettled.find((r) => r.key === 'contract_closed_cash').total, want.cashUnsettledYen);
});

test('FR-ACCT-PROFIT-019 源泉1 制作受託の売上と粗利に締めた案件の会社に残る額が入り、会社への利益額との突き合わせの差は出ない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const {month} = await seedAll(db, call, admin);
  // 予実の月の設定の締めた月を M にする（源泉別の実績の窓は締めた月まで）
  await db.run("INSERT INTO yojitsu_choice_versions(org_id,choice_key,version_no,value_code,value_month,created_by) VALUES(1,'closed_month',1,NULL,?,1)", [`${month}-01`]);
  const want = CASES.expected.profit;
  const accrual = ok(await call(admin, `/accounting/profit/sources?basis=accrual&from=${month}&to=${month}`), '源泉（計上）');
  const s1 = accrual.sources.find((s) => s.source === 1);
  // 契約の版の節目（2026-05）は窓の外なので、源泉1の売上は締めた案件の分だけ
  assert.deepEqual([s1.status, s1.salesYen, s1.profitYen], ['connected', want.accrualSalesDeltaYen, want.accrualSalesDeltaYen]);
  assert.ok(s1.notes.some((n) => n.startsWith('売上には、締めた案件の制作委託費・残金の会社の取り分・自社のフィー')), JSON.stringify(s1.notes));
  assert.deepEqual([s1.detail.contractProduction.actual.totalYen, s1.detail.contractProduction.prospective.totalYen], [want.actual.totalYen, want.prospective.totalYen]);
  const r1 = accrual.reconciliation.rows.find((r) => r.source === 1);
  assert.deepEqual([r1.profitYen, r1.p1ProfitYen, r1.diffYen], [want.accrualSalesDeltaYen, want.accrualSalesDeltaYen, 0]);
  // 入金: 源泉1の粗利に入れず、未確定の行に出る
  const cash = ok(await call(admin, `/accounting/profit/sources?basis=cash&from=${month}&to=${month}`), '源泉（入金）');
  const c1 = cash.sources.find((s) => s.source === 1);
  assert.equal(c1.salesYen, 0);
  assert.equal(c1.unsettled.find((g) => g.key === 'contract_closed_cash').amountYen, want.cashUnsettledYen);
});

test('FR-ACCT-PROFIT-016 報酬と利益の画面の利益額（計上）は、締めた月に締めた案件の会社に残る額（制作委託費を含む）だけ増える', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const guess = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);
  const read = async (month) => ok(await call(admin, `/accounting/compensation?from=${month}&to=${month}`), '報酬と利益');
  const before = await read(guess);
  const {month} = await seedAll(db, call, admin);
  const after = await read(month);
  assert.equal(after.profit.amounts[0] - before.profit.amounts[0], CASES.expected.profit.accrualProfitDeltaYen);
  assert.equal(after.margin.amounts[0] - before.margin.amounts[0], CASES.expected.profit.accrualProfitDeltaYen);
});

// 制作費の請求と入金（請求明細は売上明細を必ず指すので、売上明細ができる。billing_invoice_lines.sale_id NOT NULL）。月は YYYY-MM。received が false なら入金しない
async function billProductionFee(db, {projectId, workId, month, exTax, tax, key, received = true}) {
  const partner = Number((await db.get('INSERT INTO partners(org_id,code,name) VALUES(1,?,?) RETURNING id', [`${key}-ORDERER`, `${key} の発注元（架空）`])).id);
  const report = Number((await db.get(`INSERT INTO report_imports(org_id,work_id,partner_id,report_key,kind,period_from,period_to,accounting_month,raw_text,content_hash,created_by,status,created_at)
    VALUES(1,?,?,?,'digital',?,?,?,'架空の請求の元',?,1,'active','2000-01-01 00:00:00') RETURNING id`, [workId, partner, key, `${month}-01`, `${month}-28`, month, `fictional-${key}`])).id);
  const sale = Number((await db.get(`INSERT INTO sale_lines(org_id,project_id,work_id,report_id,product_id,partner_id,sales_period_from,sales_period_to,accounting_month,description,amount_ex_tax,tax_amount,amount_inc_tax,source_row)
    VALUES(1,?,?,?,NULL,?,?,?,?,'架空の制作費',?,?,?,1) RETURNING id`, [projectId, workId, report, partner, `${month}-01`, `${month}-28`, month, exTax, tax, exTax + tax])).id);
  const invoice = Number((await db.get(`INSERT INTO billing_invoices(org_id,invoice_number,partner_id,invoice_date,due_date,source_amount_basis,amount_ex_tax,tax_amount,amount_inc_tax,snapshot_json,snapshot_hash,created_by)
    VALUES(1,?,?,?,?,'platform_net',?,?,?,'{}',?,1) RETURNING id`, [`INV-${key}`, partner, `${month}-01`, `${month}-28`, exTax, tax, exTax + tax, `fictional-${key}-invoice`])).id);
  await db.run(`INSERT INTO billing_invoice_lines(org_id,invoice_id,sale_id,report_id,project_id,work_id,product_id,partner_id,description,accounting_month,source_row,amount_ex_tax,tax_amount,amount_inc_tax)
    VALUES(1,?,?,?,?,?,NULL,?,'架空の制作費',?,1,?,?,?)`, [invoice, sale, report, projectId, workId, partner, month, exTax, tax, exTax + tax]);
  await db.run('INSERT INTO billing_invoice_line_works(org_id,invoice_id,sale_id,work_id,allocation_bps) VALUES(1,?,?,?,10000)', [invoice, sale, workId]);
  if (!received) return;
  const receipt = Number((await db.get('INSERT INTO billing_receipts(org_id,partner_id,reference,received_on,amount_yen,allocation_count,created_by) VALUES(1,?,?,?,?,1,1) RETURNING id',
    [partner, `RCPT-${key}`, `${month}-15`, exTax + tax])).id);
  await db.run('INSERT INTO billing_receipt_allocations(org_id,receipt_id,invoice_id,amount_yen) VALUES(1,?,?,?)', [receipt, invoice, exTax + tax]);
}

test('FR-ACCT-PROFIT-016 FR-ACCT-PROFIT-019 締めた受託制作の案件（950万・8%・外）の制作費 1,026万円を請求して入金しても、計上の利益額・報酬と利益・源泉1 は締めの記録の 178万円だけで、売上明細×受託費率（820,800円）を二重に数えない。入金は入金×率', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const guess = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);
  const profitOf = async (basis, month) => ok(await call(admin, `/accounting/profit?basis=${basis}&from=${month}&to=${month}`), `利益額（${basis}）`);
  const compensationOf = async (month) => ok(await call(admin, `/accounting/compensation?from=${month}&to=${month}`), '報酬と利益');
  const before = {accrual: await profitOf('accrual', guess), cash: await profitOf('cash', guess), compensation: await compensationOf(guess)};
  const spec = CASES.projects.find((p) => p.code === 'FICT-CC-1');
  const {projectId, workId} = await seedProject(db, call, admin, spec);
  const month = jstMonth(ok(await call(admin, `/expenses/projects/${projectId}/plbs`), 'PL・BS').columns.find((c) => c.key === 'closing').closedAt);
  // 締めたあとに、総製作費 950万＋外の制作委託費 76万＝1,026万（税抜）を同じ月に請求し、全額入金
  await billProductionFee(db, {projectId, workId, month, exTax: 10260000, tax: 1026000, key: 'FICT-CC-1-FEE'});
  const delta = (view, was) => view.settled.totals.profitYen - was.settled.totals.profitYen;
  const accrual = await profitOf('accrual', month);
  assert.equal(delta(accrual, before.accrual), 1780000, '計上の利益額は締めの記録の会社に残る額だけ（2,600,800 にならない）');
  assert.equal(accrual.byProject.find((p) => p.projectId === projectId).profitYen, 1780000);
  const excluded = accrual.excluded.find((r) => r.key === 'contract_sale_lines');
  assert.deepEqual([excluded.total, excluded.projectIds, excluded.amountKind], [10260000, [projectId], 'before_rate']);
  assert.ok(accrual.notes.some((n) => n.startsWith('受託制作の案件 1件の売上明細（受け取る制作費の請求）は、預り金で売上でないので')), JSON.stringify(accrual.notes));
  // 入金は入金×受託費率（1,026万×8%）のまま。会社の取り分と自社のフィーは未確定
  const cash = await profitOf('cash', month);
  assert.equal(delta(cash, before.cash), 820800);
  assert.equal(cash.unsettled.find((r) => r.key === 'contract_closed_cash').total, 1020000);
  // 報酬と利益の利益額（計上）も同じ形
  const compensation = await compensationOf(month);
  assert.equal(compensation.profit.amounts[0] - before.compensation.profit.amounts[0], 1780000);
  // 源泉1（計上）は締めの記録の 178万で、利益額との突き合わせの差は 0円（どちらも締めの記録で数える）
  await db.run("INSERT INTO yojitsu_choice_versions(org_id,choice_key,version_no,value_code,value_month,created_by) VALUES(1,'closed_month',1,NULL,?,1)", [`${month}-01`]);
  const sources = ok(await call(admin, `/accounting/profit/sources?basis=accrual&from=${month}&to=${month}`), '源泉（計上）');
  const s1 = sources.sources.find((s) => s.source === 1);
  assert.deepEqual([s1.salesYen, s1.profitYen], [1780000, 1780000]);
  const r1 = sources.reconciliation.rows.find((r) => r.source === 1);
  assert.deepEqual([r1.profitYen, r1.p1ProfitYen, r1.diffYen], [1780000, 1780000, 0]);
});

test('FR-ACCT-PROFIT-021 FR-ACCT-PROFIT-022 会社全体を見られない編集担当には会社の受託の段を返さず、利益額は財務の権限のある案件の分だけ。別の組織の会社の PL・利益額は1円も変わらない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const editor = await login('editor@openingnight.invalid');
  const production = await login('production@openingnight.invalid');
  const outsider = await login('outsider@other.invalid');
  const guess = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);
  const strip = ({dataAsOf, sourceHash, ...rest}) => rest;
  const foreign = async (month) => ({pl: strip(ok(await plbsOf(call, outsider, month, 'accrual'), '別の組織の PL')),
    profit: strip(ok(await call(outsider, `/accounting/profit?basis=accrual&from=${month}&to=${month}`), '別の組織の利益額'))});
  const foreignBefore = await foreign(guess);
  const {ids, month} = await seedAll(db, call, admin);
  // 受託制作の作品への制作費の請求・入金も入れる（別の組織の値は変わらない）
  await billProductionFee(db, {projectId: ids['FICT-CC-1'], workId: await workIdOf(db, ids['FICT-CC-1']), month, exTax: 10260000, tax: 1026000, key: 'FICT-CC-1-FOREIGN'});
  assert.deepEqual(await foreign(month), foreignBefore);
  assert.equal(foreignBefore.pl.contractProduction, undefined);
  // 編集担当: CC-1 だけに財務の権限（edit）。会社の PL は見られず（会社の受託の段も出ない）、利益額は CC-1 の分だけ
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(1,?,2,'edit')", [ids['FICT-CC-1']]);
  const pl = await plbsOf(call, editor, month, 'accrual');
  if (pl.status === 200) assert.deepEqual([pl.body.companyPl, pl.body.contractProduction], [null, undefined]);
  else assert.equal(pl.status, 403);
  const profit = ok(await call(editor, `/accounting/profit?basis=accrual&from=${month}&to=${month}`), '編集担当の利益額');
  assert.deepEqual(profit.contractProduction.projects.map((p) => p.code), ['FICT-CC-1']);
  assert.deepEqual([profit.contractProduction.actual.totalYen, profit.byProject.find((p) => p.projectId === ids['FICT-CC-1']).profitYen], [1780000, 1780000]);
  // 制作担当は 403
  assert.equal((await plbsOf(call, production, month, 'accrual')).status, 403);
  assert.equal((await call(production, `/accounting/profit?basis=accrual&from=${month}&to=${month}`)).status, 403);
});

const monthBefore = (month) => {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};
const bsValue = (body, key) => body.companyBs.rows.find((r) => r.key === key)?.value;
// 件数と額の無い一文（だれにでも返る notes）と、件数と額（会社全体を見てよい人だけの注記。受け口は会社全体を見てよい人の notes に足して返す）
const SALES_NOTE = '受託制作の案件の作品の売上明細は、受け取る制作費（預り金）として売上に入れていません。売上に入るのは締めたときの会社に残る額（売上高の「受託制作」）だけです。';
const DEPOSIT_NOTE = '外した受託制作の売上明細は 1件（税抜 10,260,000円）で、入金は会社BSの「受託制作の預り金」に置いています。';
async function workIdOf(db, projectId) {
  return Number((await db.get('SELECT id FROM works WHERE org_id=1 AND project_id=? ORDER BY id LIMIT 1', [projectId])).id);
}

test('FR-ACCT-PROFIT-022 FR-ACCT-PROFIT-024 FR-ACCT-PROFIT-025 締めた受託制作の案件（950万・8%・外）に 1,026万円を請求・入金し、受託制作でない作品に 50万円を請求すると、会社の PL の売上は受託でない作品の 50万円と受託制作の行の 178万円だけで、預り金は 950.6万円', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const editor = await login('editor@openingnight.invalid');
  const production = await login('production@openingnight.invalid');
  const guess = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);
  const before = {accrual: ok(await plbsOf(call, admin, guess, 'accrual'), '前（計上）'), cash: ok(await plbsOf(call, admin, guess, 'cash'), '前（入金）')};
  const {projectId, workId} = await seedProject(db, call, admin, CASES.projects.find((p) => p.code === 'FICT-CC-1'));
  const month = jstMonth(ok(await call(admin, `/expenses/projects/${projectId}/plbs`), 'PL・BS').columns.find((c) => c.key === 'closing').closedAt);
  assert.equal(month, guess);
  // 締めたあとに、総製作費 950万＋外の制作委託費 76万＝1,026万（税 102.6万・税込 1,128.6万）を請求して全額入金
  await billProductionFee(db, {projectId, workId, month, exTax: 10260000, tax: 1026000, key: 'FICT-CC-1-FEE'});
  // 受託制作でない作品（自社出資の案件）に 50万（税 5万）を請求（未入金）
  const ownProject = await planning.createProject(db, 1, {code: 'FICT-OWN-1', title: '自社出資の架空案件', projectType: 'production', earningType: 'own_investment',
    baseAmountYen: null, revenueRateBps: 10000, counterpartyName: null, keyPerson: null, startedOn: null, planningFolder: null, note: null, stage: null}, {createdBy: ADMIN});
  const ownWork = Number((await db.get('INSERT INTO works(org_id,project_id,code,title) VALUES(1,?,?,?) RETURNING id', [ownProject, 'FICT-OWN-1-W1', '架空の自社作品'])).id);
  await billProductionFee(db, {projectId: ownProject, workId: ownWork, month, exTax: 500000, tax: 50000, key: 'FICT-OWN-1-SALE', received: false});

  const accrual = ok(await plbsOf(call, admin, month, 'accrual'), '計上');
  const delta = (key) => rowOf(accrual, key).values.period - rowOf(before.accrual, key).values.period;
  // 売上高（自社作品）は受託でない作品の 50万だけ増える（1,026万は入らない）。当期純利益は 50万＋178万
  assert.equal(delta('own_sales'), 500000);
  assert.equal(rowOf(accrual, 'contract_production').values.period, 1780000);
  assert.equal(delta('netIncome'), 2280000);
  const workRow = (id) => accrual.workPl.find((w) => w.workId === id);
  assert.deepEqual([workRow(workId).period.sales, workRow(workId).kindLabel], [0, '受託制作の作品']);
  assert.deepEqual([workRow(ownWork).period.sales, workRow(ownWork).kindLabel], [500000, '自社作品']);
  // BS: 預り金＝入金 1,128.6万−締めの 178万＝950.6万。現預金 +1,128.6万。売掛金は受託でない作品の 55万、未払消費税等は 5万だけ増え、差額は変わらない
  const bsDelta = (key) => bsValue(accrual, key) - bsValue(before.accrual, key);
  assert.equal(bsValue(accrual, 'contract_deposit'), 9506000);
  assert.deepEqual([bsDelta('cash'), bsDelta('receivable'), bsDelta('consumption_tax'), bsDelta('retained_earnings')], [11286000, 550000, 50000, 2280000]);
  assert.equal(accrual.companyBs.difference, before.accrual.companyBs.difference);
  assert.deepEqual(accrual.companyBs.hints.filter((h) => h.key.startsWith('contract')).map((h) => [h.key, h.value, h.state]), [['contractDepositUnconnected', null, 'unconnected']]);
  assert.equal(accrual.companyBs.hints.at(-1).value, before.accrual.companyBs.hints.at(-1).value);
  assert.equal(accrual.companyBs.reference.find((r) => r.key === 'contract_invoice_unreceived').value, 0);
  assert.ok(accrual.notes.includes(SALES_NOTE) && accrual.notes.includes(DEPOSIT_NOTE), JSON.stringify(accrual.notes));
  assert.deepEqual(accrual.checks.filter((c) => c.value !== 0), []);
  // 入金: 受託制作の入金は売上にも未確定の行にも入らず、注記に件数と額。受託でない作品は未入金なので入金の売上は増えない
  const cash = ok(await plbsOf(call, admin, month, 'cash'), '入金');
  assert.equal(rowOf(cash, 'own_sales').values.period, rowOf(before.cash, 'own_sales').values.period);
  assert.equal(rowOf(cash, 'netIncome').values.period, rowOf(before.cash, 'netIncome').values.period);
  assert.ok(!cash.unsettled.rows.some((u) => u.workId === workId));
  assert.ok(cash.notes.includes('外した受託制作の作品への入金は 1件（税抜 10,260,000円）で、会社BSの「受託制作の預り金」に置いています。'), JSON.stringify(cash.notes));
  assert.ok(!cash.notes.includes(DEPOSIT_NOTE) && !cash.notes.includes(SALES_NOTE));
  // 権限: 受託制作の案件だけに財務の権限がある編集担当は、作品別 PL で受託制作の作品の売上 0円と注記を見て、会社の PL・BS は見ない。制作担当は 403
  await db.run("INSERT INTO project_memberships(org_id,project_id,user_id,permission) VALUES(1,?,2,'edit')", [projectId]);
  const scoped = ok(await plbsOf(call, editor, month, 'accrual'), '編集担当');
  assert.deepEqual([scoped.companyPl, scoped.companyBs, scoped.workPl.find((w) => w.workId === workId)?.period.sales], [null, null, 0]);
  assert.equal(scoped.workPl.some((w) => w.workId === ownWork), false, '財務の権限の無い作品は出ない');
  // 範囲を絞った編集担当の注記は件数と額の無い一文だけ（会社全体の件数と額を出さない）
  assert.ok(scoped.notes.includes(SALES_NOTE), JSON.stringify(scoped.notes));
  assert.ok(!scoped.notes.some((n) => n.startsWith('外した受託制作') || n.includes('10,260,000') || n.includes('預り金がマイナス')), JSON.stringify(scoped.notes));
  assert.equal((await plbsOf(call, production, month, 'accrual')).status, 403);
});

test('FR-ACCT-PROFIT-024 FR-ACCT-PROFIT-025 FR-ACCT-PROFIT-026 締める前の月に 1,026万円を請求・入金すると、その月の会社の PL の売上と利益額は増えず預り金に 1,128.6万円。締めた月に受託制作の行 178万円が入り、預り金は 950.6万円、前の月の利益額は動かない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const month = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);
  const prev = monthBefore(month);
  const profitOf = async (basis, m) => ok(await call(admin, `/accounting/profit?basis=${basis}&from=${m}&to=${m}`), `利益額（${basis} ${m}）`);
  const before = {prev: ok(await plbsOf(call, admin, prev, 'accrual'), '前（前の月）'), now: ok(await plbsOf(call, admin, month, 'accrual'), '前（今月）'),
    profitPrev: await profitOf('accrual', prev), cashPrev: await profitOf('cash', prev), profitNow: await profitOf('accrual', month)};
  const spec = CASES.projects.find((p) => p.code === 'FICT-CC-1');
  const {projectId, workId} = await seedProject(db, call, admin, {...spec, close: false});
  await billProductionFee(db, {projectId, workId, month: prev, exTax: 10260000, tax: 1026000, key: 'FICT-CC-1-EARLY'});

  // 前の月（締める前）: 売上・当期純利益は変わらず、受託制作の行も無い。預り金 1,128.6万、現預金 +1,128.6万、差額は変わらない
  const early = ok(await plbsOf(call, admin, prev, 'accrual'), '前の月');
  for (const key of ['own_sales', 'netIncome']) assert.equal(rowOf(early, key).values.period, rowOf(before.prev, key).values.period, key);
  assert.equal(rowOf(early, 'contract_production'), undefined);
  assert.equal(bsValue(early, 'contract_deposit'), 11286000);
  assert.equal(bsValue(early, 'cash') - bsValue(before.prev, 'cash'), 11286000);
  assert.equal(early.companyBs.difference, before.prev.companyBs.difference);
  // 利益額（計上）は増えず、外した売上明細は除外の行と注記。締める前の制作委託費 76万は見込み。入金の利益額は 1,026万×8%＝820,800
  const profitEarly = await profitOf('accrual', prev);
  assert.equal(profitEarly.settled.totals.profitYen - before.profitPrev.settled.totals.profitYen, 0);
  assert.equal(profitEarly.excluded.find((r) => r.key === 'contract_sale_lines').total, 10260000);
  assert.deepEqual([profitEarly.contractProduction.prospective.commissionYen, profitEarly.contractProduction.prospective.totalYen], [760000, 1780000]);
  assert.equal((await profitOf('cash', prev)).settled.totals.profitYen - before.cashPrev.settled.totals.profitYen, 820800);

  // 今月に締める
  const money = ok(await call(admin, `/expenses/projects/${projectId}/money`), 'お金');
  ok(await call(admin, `/expenses/projects/${projectId}/remainder-closings`, {method: 'POST', payload: {previousClosingNo: money.close.latestNo, ...money.close.expect}}), '締め');
  const closed = ok(await plbsOf(call, admin, month, 'accrual'), '今月');
  assert.equal(rowOf(closed, 'contract_production').values.period, 1780000);
  assert.equal(rowOf(closed, 'netIncome').values.period - rowOf(before.now, 'netIncome').values.period, 1780000);
  assert.equal(rowOf(closed, 'own_sales').values.period, rowOf(before.now, 'own_sales').values.period);
  assert.equal(bsValue(closed, 'contract_deposit'), 9506000);
  assert.equal(closed.companyBs.difference, before.now.companyBs.difference);
  // 利益額（計上）は締めた月に 178万だけ増え、前の月の額は締めても動かない
  assert.equal((await profitOf('accrual', month)).settled.totals.profitYen - before.profitNow.settled.totals.profitYen, 1780000);
  assert.equal((await profitOf('accrual', prev)).settled.totals.profitYen - before.profitPrev.settled.totals.profitYen, 0);
});

test('FR-ACCT-PROFIT-024 FR-ACCT-PROFIT-025 受託制作の作品に 1,026万円を請求して入金がまだなら、売掛金・預り金に入れず、参考の未入金の行に税込 1,128.6万円を出す', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const month = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);
  const before = ok(await plbsOf(call, admin, month, 'accrual'), '前');
  const {projectId, workId} = await seedProject(db, call, admin, {...CASES.projects.find((p) => p.code === 'FICT-CC-1'), close: false});
  await billProductionFee(db, {projectId, workId, month, exTax: 10260000, tax: 1026000, key: 'FICT-CC-1-UNPAID', received: false});
  const after = ok(await plbsOf(call, admin, month, 'accrual'), '後');
  assert.deepEqual([bsValue(after, 'receivable') - bsValue(before, 'receivable'), bsValue(after, 'contract_deposit'), bsValue(after, 'cash') - bsValue(before, 'cash')], [0, 0, 0]);
  assert.equal(after.companyBs.reference.find((r) => r.key === 'contract_invoice_unreceived').value, 11286000);
  assert.equal(after.companyBs.difference, before.companyBs.difference);
});

// 経費（販売の経費の表）と出金を直接入れる（受託制作の作品の経費が会社の PL から外れることを確かめる。架空の値）
async function addExpense(db, {projectId, workId, month, exTax, tax, paid}) {
  const id = Number((await db.get(`INSERT INTO expenses(org_id,project_id,work_id,incurred_on,accounting_month,category,description,actual_ex_tax,tax_amount,actual_inc_tax)
    VALUES(1,?,?,?,?,'架空の費目','架空の経費',?,?,?) RETURNING id`, [projectId, workId, `${month}-05`, month, exTax, tax, exTax + tax])).id);
  if (paid) await db.run("INSERT INTO expense_payments(org_id,expense_id,paid_on,amount_yen,method,created_by) VALUES(1,?,?,?,'transfer',1)", [id, `${month}-10`, exTax + tax]);
  return id;
}

test('FR-ACCT-PROFIT-027 受託制作の作品の経費（実費 800万・税 80万を払った）と作品を付けない案件の経費（10万・税 1万、未払）は会社の PL の費用・仕入税額に入らず、現預金は 880万減り、預り金は減らさず、差額は手がかりで説明する（受け入れシナリオ15）', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const month = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);
  const before = {accrual: ok(await plbsOf(call, admin, month, 'accrual'), '前（計上）'), cash: ok(await plbsOf(call, admin, month, 'cash'), '前（入金）')};
  const {projectId, workId} = await seedProject(db, call, admin, CASES.projects.find((p) => p.code === 'FICT-CC-1'));
  const closed = ok(await plbsOf(call, admin, month, 'accrual'), '締めたあと');
  await addExpense(db, {projectId, workId, month, exTax: 8000000, tax: 800000, paid: true});
  await addExpense(db, {projectId, workId: null, month, exTax: 100000, tax: 10000, paid: false});
  const accrual = ok(await plbsOf(call, admin, month, 'accrual'), '計上');
  // PL: 経費を入れても当期純利益・費用は締めたあとと同じ（会社に残る額 178万だけ増えた）
  for (const key of ['total:cogs', 'total:sga', 'netIncome']) assert.equal(rowOf(accrual, key).values.period, rowOf(closed, key).values.period, key);
  assert.equal(rowOf(accrual, 'netIncome').values.period - rowOf(before.accrual, 'netIncome').values.period, 1780000);
  assert.deepEqual([accrual.workPl.find((w) => w.workId === workId).period.cogs, accrual.workPl.find((w) => w.workId === workId).period.sga], [0, 0]);
  // BS: 未払消費税等は変わらず、未払の 11万（未払金と締め日未整備分の和）が増え、現預金 −880万、預り金は締めの振り替えの −178万のまま。差額 −891万は手がかりで説明する
  const delta = (key) => (bsValue(accrual, key) ?? 0) - (bsValue(closed, key) ?? 0);
  assert.deepEqual([delta('consumption_tax'), delta('expense_payable') + delta('expense_unready_payable'), delta('cash'), bsValue(accrual, 'contract_deposit')], [0, 110000, -8800000, -1780000]);
  assert.equal(accrual.companyBs.difference - closed.companyBs.difference, -8910000);
  assert.equal(accrual.companyBs.hints.find((h) => h.key === 'contractExpenses').value, -8910000);
  assert.equal(accrual.companyBs.hints.at(-1).value, before.accrual.companyBs.hints.at(-1).value);
  assert.ok(accrual.notes.includes('外した受託制作の経費は 2件（税抜 8,100,000円・仕入税額 810,000円）で、未払消費税等からも引いていません。支払で預り金は減らしていません（差額の手がかり）。'),
    JSON.stringify(accrual.notes));
  assert.deepEqual(accrual.checks.filter((c) => c.value !== 0), []);
  // 入金: 出金も費用に入らず、件数と額だけ
  const cash = ok(await plbsOf(call, admin, month, 'cash'), '入金');
  assert.equal(rowOf(cash, 'netIncome').values.period, rowOf(before.cash, 'netIncome').values.period);
  assert.ok(cash.notes.includes('外した受託制作の経費の出金は 1件（税抜 8,000,000円）です。支払で預り金は減らしていません。'), JSON.stringify(cash.notes));
});

test('FR-ACCT-PROFIT-025 FR-ACCT-PROFIT-027 取り分の渡す（個人L 48万円・消費税 0円）は会社の PL の費用に入れず、渡した月に受託制作の預り金から未払へ振り替え、出金で未払と現預金が減り、説明のつかない差額は変わらない（要確認19 の取り分の分）', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const {projectId} = await seedProject(db, call, admin, CASES.projects.find((p) => p.code === 'FICT-CC-1'));
  const closed = ok(await plbsOf(call, admin, month, 'accrual'), '締めたあと');
  // 締め1 の個人L の行（48万円）を渡す（経費の行が1つ起きる）
  const line = ok(await call(admin, `/expenses/projects/${projectId}/money`), 'お金').hand.lines[0];
  assert.deepEqual([line.yen, line.state], [480000, 'todo']);
  const handed = ok(await call(admin, `/expenses/projects/${projectId}/remainder-payouts`, {method: 'POST', payload: {closingNo: 1, lineSeq: line.lineSeq}}), '渡す');
  const accrual = ok(await plbsOf(call, admin, month, 'accrual'), '渡したあと');
  const delta = (body, key) => (bsValue(body, key) ?? 0) - (bsValue(closed, key) ?? 0);
  // PL: 当期純利益・費用は変わらない（取り分は実費ではなく締めた残金からの支払で、会社に残る額はすでに取り分を引いた額）
  for (const key of ['total:cogs', 'total:sga', 'netIncome']) assert.equal(rowOf(accrual, key).values.period, rowOf(closed, key).values.period, key);
  // BS: 預り金 −48万（未払へ振り替え）、未払 ＋48万、現預金と未払消費税等は変わらない。差額も手がかりの残りも変わらない
  assert.deepEqual([delta(accrual, 'contract_deposit'), delta(accrual, 'expense_payable') + delta(accrual, 'expense_unready_payable'), delta(accrual, 'cash'),
    delta(accrual, 'consumption_tax')], [-480000, 480000, 0, 0]);
  assert.equal(accrual.companyBs.difference, closed.companyBs.difference);
  assert.equal(accrual.companyBs.hints.at(-1).value, closed.companyBs.hints.at(-1).value);
  assert.equal(accrual.companyBs.hints.find((h) => h.key === 'contractExpenses'), undefined, '取り分の渡すは実費の経費の手がかりに入れない');
  assert.ok(accrual.notes.includes('取り分の渡す（個人へ払う残金の取り分の経費）は 1件（税込 480,000円）で、会社のPLの費用に入れず、会社BSの「受託制作の預り金」から未払へ振り替えています。'),
    JSON.stringify(accrual.notes));
  // 経費の側で整えて源泉を確かめ、全額を出金する: 現預金 −48万、未払は元に戻り、預り金は −48万のまま。差額は変わらない
  const post = async (path, payload) => ok(await call(admin, path, {method: 'POST', payload}), path);
  const settings = await ensureExpenseDemoSettings(db, 1, post);
  const reason = '架空の経費の整備';
  await post(`/expenses/${handed.expenseId}/repair`, {reason, expectedExpenseVersion: 1, details: {recorded_on: null},
    invoice: {code: 'FICT-CC-1-PAYOUT', invoice_on: today, closing_on: today, due_on: today, expectedVersion: 0, reason},
    accounting: {category_version_id: settings.categories.work_other_expense, tax_category_version_id: settings.taxes.OUT,
      withholding_category_version_id: settings.withholding.NONE, withholding_state: 'confirmed', withholding_yen: 0, expectedVersion: 0, reason}});
  await post('/expense-payments', {expenseId: handed.expenseId, expectedVersion: 1, paidOn: today, amountYen: 480000, withheldYen: 0, method: 'transfer',
    cashAccountClassVersionId: settings.classes['1100'], reason});
  const paid = ok(await plbsOf(call, admin, month, 'accrual'), '出金のあと');
  assert.deepEqual([delta(paid, 'contract_deposit'), delta(paid, 'expense_payable') + delta(paid, 'expense_unready_payable'), delta(paid, 'cash')], [-480000, 0, -480000]);
  assert.equal(paid.companyBs.difference, closed.companyBs.difference);
  for (const key of ['total:cogs', 'total:sga', 'netIncome']) assert.equal(rowOf(paid, key).values.period, rowOf(closed, key).values.period, key);
  // 入金の基準: 取り分の出金も費用に入れず、件数と額を注記に出す
  const cash = ok(await plbsOf(call, admin, month, 'cash'), '入金');
  assert.ok(cash.notes.includes('取り分の渡す（個人へ払う残金の取り分の経費）の出金は 1件（480,000円）で、会社のPLの費用に入れていません（取り分は締めた残金から払う額のため）。'),
    JSON.stringify(cash.notes));
});

test('FR-ACCT-PROFIT-025 FR-ACCT-PROFIT-027 取り分の経費を取消と置き換えで直すと、置き換えた経費も取り分の経費として預り金から振り替え（費用に入れず）、出金しても説明のつかない差額は変わらない。入金の基準の会社 BS も同じ預り金', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const {projectId} = await seedProject(db, call, admin, CASES.projects.find((p) => p.code === 'FICT-CC-1'));
  const closed = {accrual: ok(await plbsOf(call, admin, month, 'accrual'), '締めたあと'), cash: ok(await plbsOf(call, admin, month, 'cash'), '締めたあと（入金）')};
  const line = ok(await call(admin, `/expenses/projects/${projectId}/money`), 'お金').hand.lines[0];
  const handed = ok(await call(admin, `/expenses/projects/${projectId}/remainder-payouts`, {method: 'POST', payload: {closingNo: 1, lineSeq: line.lineSeq}}), '渡す');
  const post = async (path, payload) => ok(await call(admin, path, {method: 'POST', payload}), path);
  const settings = await ensureExpenseDemoSettings(db, 1, post);
  const reason = '架空の経費の整備';
  const accounting = {category_version_id: settings.categories.work_other_expense, tax_category_version_id: settings.taxes.OUT,
    withholding_category_version_id: settings.withholding.NONE, withholding_state: 'confirmed', withholding_yen: 0, expectedVersion: 0, reason};
  await post(`/expenses/${handed.expenseId}/repair`, {reason, expectedExpenseVersion: 1, details: {recorded_on: null},
    invoice: {code: 'FICT-CC-1-PAYOUT', invoice_on: today, closing_on: today, due_on: today, expectedVersion: 0, reason}, accounting});
  // 経費の側で取消と置き換えで直す（同じ額・同じ支払先）
  const replaced = await post(`/expenses/${handed.expenseId}/correct`, {project_id: projectId, work_id: null, partner_id: line.partnerId, incurred_on: today,
    accounting_month: month, category: '残金の取り分', description: '残金の取り分（締め1・架空の直し）', actual_ex_tax: 480000, tax_amount: 0, actual_inc_tax: 480000,
    reason, expectedVersion: 1, expectedAccountingVersion: 1, voided_on: today, accounting});
  const corrected = ok(await plbsOf(call, admin, month, 'accrual'), '直したあと');
  const delta = (body, key, base = closed.accrual) => (bsValue(body, key) ?? 0) - (bsValue(base, key) ?? 0);
  // 置き換えた経費も取り分の経費: 費用に入れず、預り金 −48万・未払 ＋48万のまま。差額は変わらない（元の経費の ID だけを見ると、置き換えた経費が費用と未払に入って差額が動く）
  for (const key of ['total:cogs', 'total:sga', 'netIncome']) assert.equal(rowOf(corrected, key).values.period, rowOf(closed.accrual, key).values.period, key);
  assert.deepEqual([delta(corrected, 'contract_deposit'), delta(corrected, 'expense_payable') + delta(corrected, 'expense_unready_payable'), delta(corrected, 'cash')],
    [-480000, 480000, 0]);
  assert.equal(corrected.companyBs.difference, closed.accrual.companyBs.difference);
  assert.equal(corrected.companyBs.hints.find((h) => h.key === 'contractExpenses'), undefined, '取り分の経費は実費の経費の手がかりに入れない');
  // 置き換えた経費で全額を出金する: 現預金 −48万、未払は元に戻る。差額は変わらない
  await post('/expense-payments', {expenseId: replaced.id, expectedVersion: 1, paidOn: today, amountYen: 480000, withheldYen: 0, method: 'transfer',
    cashAccountClassVersionId: settings.classes['1100'], reason});
  const paid = ok(await plbsOf(call, admin, month, 'accrual'), '出金のあと');
  assert.deepEqual([delta(paid, 'contract_deposit'), delta(paid, 'expense_payable') + delta(paid, 'expense_unready_payable'), delta(paid, 'cash')], [-480000, 0, -480000]);
  assert.equal(paid.companyBs.difference, closed.accrual.companyBs.difference);
  // 入金の基準: 会社 BS は計上の基準と同じ（入金の基準の PL の売上明細が税込 0円の形でも、預り金の取り分の減算は 0円にならない）
  const cash = ok(await plbsOf(call, admin, month, 'cash'), '出金のあと（入金）');
  assert.deepEqual([delta(cash, 'contract_deposit', closed.cash), bsValue(cash, 'contract_deposit'), cash.companyBs.difference],
    [-480000, bsValue(paid, 'contract_deposit'), paid.companyBs.difference]);
});

// 費目「宣伝費」を費用区分の宣伝費（system_key promotion）に対応させる（架空の会計の準備。test/profit-db-fixture.mjs と同じ形）
async function promotionCategory(db) {
  const by = [1, '架空の会計の準備'];
  const found = await db.get("SELECT id FROM gl_accounts WHERE org_id=1 AND system_key='promotion'");
  const account = found ? Number(found.id) : Number((await db.get(`INSERT INTO gl_accounts(org_id,code,name,section,source,system_key,cash_effect,sort_order,created_by)
    VALUES(1,'6100','広告宣伝費（作品）','sga','system','promotion',1,100,1) RETURNING id`)).id);
  const cls = Number((await db.get(`INSERT INTO gl_account_class_versions(org_id,created_by,reason,account_id,version_no,active,normal_side,balance_class,settlement_role)
    VALUES(1,?,?,?,(SELECT COALESCE(MAX(version_no),0)+1 FROM gl_account_class_versions WHERE org_id=1 AND account_id=?),1,'debit','none',NULL) RETURNING id`, [...by, account, account])).id);
  const category = Number((await db.get("INSERT INTO expense_categories(org_id,created_by,reason,code) VALUES(1,?,?,'FICT-PROMOTION') RETURNING id", by)).id);
  const version = Number((await db.get(`INSERT INTO expense_category_versions(org_id,created_by,reason,category_id,version_no,active,name,account_class_version_id,recognition_timing)
    VALUES(1,?,?,?,1,1,'宣伝費',?,'incurred_month') RETURNING id`, [...by, category, cls])).id);
  await db.run("INSERT INTO expense_category_alias_versions(org_id,created_by,reason,alias_text,version_no,category_version_id,active) VALUES(1,?,?,'宣伝費',1,?,1)", [...by, version]);
}

test('FR-ACCT-PROFIT-027 FR-ACCT-PROFIT-030 費用区分「宣伝費」の経費も、受託制作の作品の経費なら会社の PL からも会社への利益額からも同じように外れ（外した額が一致）、受託制作でない作品の宣伝費はどちらも変わらない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  await promotionCategory(db);
  const month = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);
  const {projectId, workId} = await seedProject(db, call, admin, CASES.projects.find((p) => p.code === 'FICT-CC-1'));
  const ownProject = await planning.createProject(db, 1, {code: 'FICT-OWN-2', title: '自社出資の架空案件2', projectType: 'production', earningType: 'own_investment',
    baseAmountYen: null, revenueRateBps: 10000, counterpartyName: null, keyPerson: null, startedOn: null, planningFolder: null, note: null, stage: null}, {createdBy: ADMIN});
  const ownWork = Number((await db.get('INSERT INTO works(org_id,project_id,code,title) VALUES(1,?,?,?) RETURNING id', [ownProject, 'FICT-OWN-2-W1', '架空の自社作品2'])).id);
  const read = async () => ({pl: ok(await plbsOf(call, admin, month, 'accrual'), '会社の PL'), profit: ok(await call(admin, `/accounting/profit?basis=accrual&from=${month}&to=${month}`), '利益額')});
  const before = await read();
  // 受託制作の作品に宣伝費 50万（税 5万）、受託制作でない作品に宣伝費 3万（税 3千）。どちらも費目「宣伝費」（費用区分の宣伝費）
  const add = async (project, work, exTax, tax) => db.run(`INSERT INTO expenses(org_id,project_id,work_id,incurred_on,accounting_month,category,description,actual_ex_tax,tax_amount,actual_inc_tax)
    VALUES(1,?,?,?,?,'宣伝費','架空の宣伝費',?,?,?)`, [project, work, `${month}-05`, month, exTax, tax, exTax + tax]);
  await add(projectId, workId, 500000, 50000);
  await add(ownProject, ownWork, 30000, 3000);
  const after = await read();
  // 会社の PL: 広告宣伝費は受託でない作品の 3万だけ増える。外した受託制作の経費は 50万（注記）
  assert.equal(rowOf(after.pl, 'promotion').values.period - rowOf(before.pl, 'promotion').values.period, 30000);
  assert.ok(after.pl.notes.includes('外した受託制作の経費は 1件（税抜 500,000円・仕入税額 50,000円）で、未払消費税等からも引いていません。支払で預り金は減らしていません（差額の手がかり）。'),
    JSON.stringify(after.pl.notes));
  // 会社への利益額: 受託制作の案件の宣伝費 50万は除外の行（利益額は変わらない）。受託でない作品の宣伝費 3万は、いままでどおり負担者未登録の未確定
  const excluded = after.profit.excluded.find((r) => r.key === 'contract_project_expense');
  assert.deepEqual([excluded.total, excluded.projectIds], [500000, [projectId]]);
  assert.equal(after.profit.settled.totals.profitYen, before.profit.settled.totals.profitYen, '宣伝費を入れても利益額は変わらない（受託制作の案件の宣伝費は引かず、受託でない作品の宣伝費は未確定）');
  assert.equal(rowOf(after.pl, 'netIncome').values.period - rowOf(before.pl, 'netIncome').values.period, -30000, '会社の PL は受託でない作品の宣伝費 3万だけ引く');
  assert.equal(after.profit.unsettled.find((r) => r.key === 'promotion_unregistered').total, 30000);
  assert.ok(after.profit.notes.includes('受託制作の案件 1件の経費（経費 1件・税別 500,000円）は、会社の PL と同じく費用区分によらず利益額から引いていません（除外の行）'), JSON.stringify(after.profit.notes));
  // 両者が一致: 会社の PL が外した経費（税抜）と、利益額の除外の行の額が同じ
  const plExcluded = Number(/外した受託制作の経費は \d+件（税抜 ([\d,]+)円/.exec(after.pl.notes.find((n) => n.startsWith('外した受託制作の経費は')))[1].replaceAll(',', ''));
  assert.equal(plExcluded, excluded.total);
});

test('FR-ACCT-PROFIT-029 受託制作の案件の決め方は案件の型だけで、会社の PL・BS と会社への利益額が同じ案件の集合を数える（製作委員会の契約のある受託制作の作品も受託制作）', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const before = ok(await plbsOf(call, admin, new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7), 'accrual'), '前');
  const {ids, month} = await seedAll(db, call, admin);
  const cc1 = ids['FICT-CC-1'];
  const cc1Work = await workIdOf(db, cc1);
  await billProductionFee(db, {projectId: cc1, workId: cc1Work, month, exTax: 10260000, tax: 1026000, key: 'FICT-CC-1-COMM'});
  // CC-1 の作品に製作委員会の契約（架空）を足す
  const intake = Number((await db.get(`INSERT INTO rights_intake_cases(org_id,project_id,work_id,case_code,title,intake_type,created_by)
    VALUES(1,?,?,'FICT-CC-1-I','架空の委員会','committee',1) RETURNING id`, [cc1, cc1Work])).id);
  const doc = Number((await db.get("INSERT INTO rights_intake_documents(org_id,intake_case_id,title,reference) VALUES(1,?,'架空の委員会契約','FICT-CC-1-DOC') RETURNING id", [intake])).id);
  await db.run(`INSERT INTO committee_contracts(org_id,project_id,work_id,intake_case_id,document_id,contract_code,title,created_by)
    VALUES(1,?,?,?,?,'FICT-CC-1-COMM','架空の委員会',1)`, [cc1, cc1Work, intake, doc]);
  const pl = ok(await plbsOf(call, admin, month, 'accrual'), '会社の PL');
  const profit = ok(await call(admin, `/accounting/profit?basis=accrual&from=${month}&to=${month}`), '利益額');
  // PL・BS: 受託制作の作品として扱う（自社作品の売上にも委員会の取得額にも入らず、預り金に入る）
  assert.equal(rowOf(pl, 'own_sales').values.period, rowOf(before, 'own_sales').values.period);
  assert.equal(rowOf(pl, 'committee_share').values.period, rowOf(before, 'committee_share').values.period);
  assert.ok(pl.notes.some((n) => n.startsWith('受託制作の案件の作品 1件に製作委員会の契約がありますが、受託制作の作品として扱っています')), JSON.stringify(pl.notes));
  // 会社の PL の受託制作の作品の案件と、利益額の受託制作の案件（会社の受託の段）が同じ集合。利益額も CC-1 の売上明細を除外の行に出す
  const projectOfWork = new Map((await db.all('SELECT id, project_id FROM works WHERE org_id=1')).map((r) => [Number(r.id), Number(r.project_id)]));
  const plSet = [...new Set(pl.workPl.filter((w) => w.kindLabel === '受託制作の作品').map((w) => projectOfWork.get(w.workId)))].sort((a, b) => a - b);
  const profitSet = profit.contractProduction.projects.map((p) => p.projectId).sort((a, b) => a - b);
  assert.deepEqual(plSet, profitSet);
  assert.deepEqual(plSet, Object.values(ids).sort((a, b) => a - b));
  assert.deepEqual(profit.excluded.find((r) => r.key === 'contract_sale_lines').projectIds, [cc1]);
  // 預り金は CC-1 の入金 1,128.6万から、締めた3案件の振り替え 382万を引いた額（同じ案件の集合で数える）
  assert.equal(bsValue(pl, 'contract_deposit'), 11286000 - 3820000);
});

test('FR-ACCT-PROFIT-025 受託制作の預り金の期首残高を入れる科目（system_key contract_deposit）は、画面と受け口からは作れない（初期の科目に無く、科目を足す受け口は手入力の科目だけ）。手入力の額は管理者だけ', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const editor = await login('editor@openingnight.invalid');
  await call(admin, '/pl-bs/accounts/defaults', {method: 'POST', payload: {}});
  const added = await call(admin, '/pl-bs/accounts', {method: 'POST', payload: {code: '2450', name: '受託制作の預り金', section: 'liability', systemKey: 'contract_deposit'}});
  const settings = ok(await call(admin, '/pl-bs/settings'), '設定');
  assert.equal(settings.accounts.some((a) => a.systemKey === 'contract_deposit'), false, `作れてしまった（${added.status}）`);
  assert.equal((await call(editor, '/pl-bs/manual', {method: 'POST', payload: {entries: [{accountCode: '2450', month: '2026-09', amountYen: 100, basis: 'x'}]}})).status, 403);
});

// DB の入口の呼び出しを数える（all・get・run は1本、batch・readBatch は文の数。test/profit-routes.test.mjs と同じ数え方）
function countingDb(db) {
  const counter = {n: 0};
  const proxy = new Proxy(db, {get(target, prop) {
    const value = Reflect.get(target, prop);
    if (typeof value !== 'function') return value;
    if (['all', 'get', 'run'].includes(prop)) return (...args) => { counter.n += 1; return value.apply(target, args); };
    if (['readBatch', 'batch'].includes(prop)) return (statements, ...rest) => { counter.n += statements.length; return value.call(target, statements, ...rest); };
    return value.bind(target);
  }});
  return {db: proxy, counter};
}

test('FR-ACCT-PROFIT-012 受託制作のお金の材料がある組織でも、利益額と源泉別の受け口の SQL は10本以内で、受託制作の案件の数によらない', async (t) => {
  const raw = await openTestDb({t});
  const {db, counter} = countingDb(raw);
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const measure = async (path) => {
    await call(admin, '/session');
    const before = counter.n;
    const res = await call(admin, path);
    assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
    return counter.n - before;
  };
  const {month} = await seedAll(raw, call, admin);
  await raw.run("INSERT INTO yojitsu_choice_versions(org_id,choice_key,version_no,value_code,value_month,created_by) VALUES(1,'closed_month',1,NULL,?,1)", [`${month}-01`]);
  const session = await measure('/session');
  const paths = [`/accounting/profit?basis=accrual&from=${month}&to=${month}`, `/accounting/profit/sources?basis=accrual&from=${month}&to=${month}`];
  // 受託制作のお金の材料は組織の事実の文にまとめて読む（UNION ALL）ので、利益額も源泉別も10文（認証を除く）のまま
  const before = [];
  for (const path of paths) before.push(await measure(path) - session);
  assert.deepEqual(before, [10, 10]);
  // 材料のある受託制作の案件をもう1つ足しても本数は同じ（N+1 無し）
  await seedProject(raw, call, admin, {...CASES.projects.find((p) => p.code === 'FICT-CC-3'), code: 'FICT-CC-7'});
  for (const [i, path] of paths.entries()) assert.equal(await measure(path) - session, before[i], path);
});

// 応答に出してよいキー（会社の受託の段の案件ごと。取引先の ID・役・法人か個人か・名前は、締めたままかを比べるのに読むが応答に出さない）
const PL_PROJECT_KEYS = ['projectId', 'code', 'title', 'state', 'closing', 'closingBlocked', 'prospective', 'blocked', 'flags', 'incompleteClosings'];
const PL_CLOSING_KEYS = ['closingNo', 'closedAt', 'month', 'commissionYen', 'selfFeeYen', 'companyPartYen', 'keepYen'];
const YEN_KEYS = ['commissionYen', 'selfFeeYen', 'companyPartYen', 'keepYen'];
const BLOCKED_KEYS = ['part', 'state', 'reasons'];
const PROFIT_PROJECT_KEYS = ['projectId', 'code', 'title', 'state', 'closingMonth', 'actual', 'prospective', 'blocked', 'actualBlocked', 'flags'];
const PROFIT_YEN_KEYS = ['commissionYen', 'companyPartYen', 'selfFeeYen', 'totalYen'];

test('FR-ACCT-PROFIT-014 FR-ACCT-PROFIT-017 会社の PL と利益額の会社の受託の段の応答は、許可した欄だけを返し、取り分の受け取り手の取引先・役・法人か個人か・名前を出さない', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const {month} = await seedAll(db, call, admin);
  const keysOf = (value) => (value === null ? null : Object.keys(value).sort());
  const pl = ok(await plbsOf(call, admin, month, 'accrual'), '会社の PL').contractProduction;
  for (const p of pl.projects) {
    assert.deepEqual(keysOf(p), [...PL_PROJECT_KEYS].sort(), p.code);
    if (p.closing) assert.deepEqual(keysOf(p.closing), [...PL_CLOSING_KEYS].sort(), p.code);
    if (p.prospective) assert.deepEqual(keysOf(p.prospective), [...YEN_KEYS].sort(), p.code);
    for (const b of [p.blocked, p.closingBlocked]) if (b) assert.deepEqual(keysOf(b), [...BLOCKED_KEYS].sort(), p.code);
    assert.deepEqual(keysOf(p.flags), ['prospective', 'unchecked']);
  }
  const profit = ok(await call(admin, `/accounting/profit?basis=accrual&from=${month}&to=${month}`), '利益額').contractProduction;
  for (const p of profit.projects) {
    assert.deepEqual(keysOf(p), [...PROFIT_PROJECT_KEYS].sort(), p.code);
    for (const part of [p.actual, p.prospective]) if (part) assert.deepEqual(keysOf(part), [...PROFIT_YEN_KEYS].sort(), p.code);
  }
  // 受け取り手の取引先の名前・コード・役・法人か個人かの語は、どちらの応答にも出ない
  const text = JSON.stringify({pl, profit});
  for (const word of ['FICT-CC-1-L', 'FICT-CC-1-P（架空）', 'line_producer', 'producer', 'individual', 'corporation', 'partnerId', 'legalForm']) {
    assert.ok(!text.includes(word), `${word} が応答に出た`);
  }
});

test('FR-ACCT-PROFIT-015 FR-ACCT-PROFIT-018 締めの記録の額を読めない案件（締めた日時を読めない・欠けた締めの記録）は、利益額と源泉1 から黙って消えず、件数と理由と注記が出る', async (t) => {
  const db = await openTestDb({t});
  const {login, call} = await appWithLogin(db);
  const admin = await login('admin@openingnight.invalid');
  const {ids, month} = await seedAll(db, call, admin);
  await db.run("INSERT INTO yojitsu_choice_versions(org_id,choice_key,version_no,value_code,value_month,created_by) VALUES(1,'closed_month',1,NULL,?,1)", [`${month}-01`]);
  const COLUMNS = ['project_id', 'budget_version_no', 'terms_version_no', 'contract_version_no', 'fee_placement', 'budget_ex_tax_yen', 'commission_yen', 'self_fee_yen',
    'own_share_yen', 'actual_ex_tax_yen', 'actual_line_count', 'remainder_yen', 'company_part_yen', 'company_keep_yen', 'line_count', 'closed_by'];
  const copyClosing = async (projectId, {lineCount, closedAt}) => {
    const row = await db.get(`SELECT ${COLUMNS.join(',')} FROM remainder_closings WHERE org_id=1 AND project_id=? AND closing_no=1`, [projectId]);
    await db.run(`INSERT INTO remainder_closings(org_id,closing_no,${COLUMNS.join(',')},closed_at) VALUES(1,2,${COLUMNS.map(() => '?').join(',')},?)`,
      [...COLUMNS.map((c) => (c === 'line_count' ? lineCount : row[c])), closedAt]);
  };
  // アプリを通さない書き込み: CC-1 に行の欠けた締め2（行の数だけ多く、行は入れない）、CC-4 に締めた日時の無い日付（2026-02-30）の締め2（行は締め1 と同じ）
  const lineCountOf = async (projectId) => Number((await db.get('SELECT line_count FROM remainder_closings WHERE org_id=1 AND project_id=? AND closing_no=1', [projectId])).line_count);
  await copyClosing(ids['FICT-CC-1'], {lineCount: (await lineCountOf(ids['FICT-CC-1'])) + 1, closedAt: '2026-12-01 00:00:00'});
  const cc4lines = await db.all('SELECT * FROM remainder_closing_lines WHERE org_id=1 AND project_id=? AND closing_no=1 ORDER BY seq', [ids['FICT-CC-4']]);
  await copyClosing(ids['FICT-CC-4'], {lineCount: cc4lines.length, closedAt: '2026-02-30 00:00:00'});
  const LINE_COLUMNS = ['seq', 'kind', 'destination_seq', 'party_seq', 'partner_id', 'role', 'legal_form', 'share_bps', 'amount_yen', 'pool_holding', 'pool_target', 'pool_work_id', 'yen'];
  for (const line of cc4lines) {
    await db.run(`INSERT INTO remainder_closing_lines(org_id,project_id,closing_no,${LINE_COLUMNS.join(',')}) VALUES(1,?,2,${LINE_COLUMNS.map(() => '?').join(',')})`,
      [ids['FICT-CC-4'], ...LINE_COLUMNS.map((c) => line[c])]);
  }
  const profit = ok(await call(admin, `/accounting/profit?basis=accrual&from=${month}&to=${month}`), '利益額');
  const cp = profit.contractProduction;
  // CC-4 は締め2（日時を読めない）が最新なので実績に入らない。CC-1 は締め1 を数えるが、欠けた締めの記録があることを出す
  assert.deepEqual(cp.actualBlocked, {projectCount: 2, reasons: [{reason: 'closed_at', count: 1}, {reason: 'incomplete_closing', count: 1}]});
  assert.deepEqual(cp.projects.filter((p) => p.actualBlocked).map((p) => [p.code, p.actualBlocked]), [['FICT-CC-1', ['incomplete_closing']], ['FICT-CC-4', ['closed_at']]]);
  assert.equal(cp.actual.totalYen, 1780000 + 1780000, 'CC-4 の 26万は実績に入らない（0円で埋めない）');
  assert.ok(profit.notes.some((n) => n.startsWith('受託制作の案件 2件は、締めの記録に読めない額か欠けた記録があります')), JSON.stringify(profit.notes));
  const sources = ok(await call(admin, `/accounting/profit/sources?basis=accrual&from=${month}&to=${month}`), '源泉別');
  const s1 = sources.sources.find((s) => s.source === 1);
  assert.equal(s1.salesYen, 3560000);
  assert.ok(s1.notes.some((n) => n.startsWith('受託制作の案件 2件は、締めの記録に読めない額か欠けた記録があります')), JSON.stringify(s1.notes));
});
