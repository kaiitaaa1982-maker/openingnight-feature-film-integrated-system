// 会社の受託の段の純関数（src/expenses/project-plbs/contract-company-model.mjs。会社ルートの plans/2026-11-28-production-money-line.md の手順11）を、
// 案件の PL・BS の正解表（test/fixtures/project-plbs/cases.json。src を読まずに要件の式から手で出した額）の場合ごとに通して確かめる。
// 期待値は正解表の PL の純額の4行（締めの列・いまの列）から取り、ここでは計算しない。数字・名前はすべて架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProjectMoney} from '../src/expenses/project-money/project-money-model.mjs';
import {projectPlBs} from '../src/expenses/project-plbs/project-plbs-model.mjs';
import {NO_RECORDS_REASON, contractCompany, contractCompanyFromRecords, contractProjectSummary, jstMonthOfClosedAt} from '../src/expenses/project-plbs/contract-company-model.mjs';
import {PLBS_CASES, plbsInput} from './project-plbs-fixture.mjs';

const PARTS = ['commission', 'selfFee', 'companyPart', 'keep'];
const YEN = {commission: 'commissionYen', selfFee: 'selfFeeYen', companyPart: 'companyPartYen', keep: 'keepYen'};
const summaryOf = (entry, i = 0) => {
  const {money, terms} = plbsInput(entry);
  return contractProjectSummary({projectId: i + 1, code: `FICT-CC-${String(i + 1).padStart(2, '0')}`, title: entry.name, plbs: projectPlBs({money: buildProjectMoney(money), terms})});
};
const applicable = PLBS_CASES.cases.filter((c) => c.expected.pl);
const numbers = (row) => PARTS.every((key) => Number.isSafeInteger(row?.[key]));
const yenOf = (row) => Object.fromEntries(PARTS.map((key) => [YEN[key], row[key]]));
const consistent = (row) => row.commission + row.selfFee + row.companyPart === row.keep;

test('FR-ACCT-PROFIT-015 締めた日時（UTC で残る）は日本時間の月で数え、日本時間の月の境目（UTC の 15時）の両側で月が分かれ、読めない日時は null', () => {
  assert.equal(jstMonthOfClosedAt('2026-11-30 14:59:59'), '2026-11');
  assert.equal(jstMonthOfClosedAt('2026-11-30 15:00:00'), '2026-12');
  assert.equal(jstMonthOfClosedAt('2026-12-31T15:00:00Z'), '2027-01');
  assert.equal(jstMonthOfClosedAt('2026-12-01T00:00:00+09:00'), '2026-12');
  assert.equal(jstMonthOfClosedAt('2026-11-30T23:59:59+09:00'), '2026-11');
  for (const value of [null, undefined, '', '2026-11', '2026-11-30', 'abc', '2026-13-01 00:00:00']) assert.equal(jstMonthOfClosedAt(value), null, String(value));
  // 無い日付・時刻は繰り上げずに読めない（2026-02-30 を 3月2日に、24:00 を翌日にしない）。うるう日はある年だけ
  for (const value of ['2026-02-30 00:00:00', '2026-02-29 00:00:00', '2026-04-31 10:00:00', '2026-11-30 24:00:00', '2026-11-30 23:60:00', '2026-11-30 23:59:60',
    '2026-00-10 00:00:00', '2026-11-00 00:00:00', '2026-11-30T10:00:00+15:00', '2026-11-30T10:00:00+09:60']) assert.equal(jstMonthOfClosedAt(value), null, value);
  assert.equal(jstMonthOfClosedAt('2028-02-29 00:00:00'), '2028-02');
  assert.equal(jstMonthOfClosedAt('2026-02-28 23:59:59'), '2026-03', '月末の 15時以降（UTC）は日本時間の翌月');
  assert.equal(jstMonthOfClosedAt('2026-11-30 23:59:59.999'), '2026-12');
  assert.equal(jstMonthOfClosedAt('2026-12-01T08:59:59+09:00'), '2026-12');
  assert.equal(jstMonthOfClosedAt('2026-11-30T15:00:00-00:00'), '2026-12');
});

test('FR-ACCT-PROFIT-015 正解表のどの場合も、実績は締めの列の4つの額・見込みはいまの列（締めのあとに動いたらいま−締め）で、額の無い列は0円で埋めずに出せない', () => {
  for (const [i, entry] of applicable.entries()) {
    const s = summaryOf(entry, i);
    const {now, closing} = entry.expected.pl;
    const columns = entry.expected.columns;
    const state = !columns.some((c) => c.startsWith('closing')) ? 'open' : columns.includes('now') ? 'changed' : 'closed';
    assert.equal(s.state, state, entry.name);
    // 実績: 締めの列の4つが額で、会社に残る額＝3つの和のときだけ
    if (closing && numbers(closing) && consistent(closing)) {
      assert.deepEqual({...s.closing, closingNo: undefined, closedAt: undefined, month: undefined}, {...yenOf(closing), closingNo: undefined, closedAt: undefined, month: undefined}, entry.name);
      assert.equal(s.closing.month, '2026-11', entry.name);
      assert.equal(s.closingBlocked, null, entry.name);
    } else {
      assert.equal(s.closing, null, entry.name);
      if (closing) assert.ok(s.closingBlocked, `${entry.name}: 締めの列を出せないわけ`);
    }
    // 見込み
    if (state === 'closed') assert.deepEqual([s.prospective, s.blocked], [null, null], entry.name);
    else if (numbers(now) && consistent(now) && (state === 'open' || s.closing)) {
      const want = state === 'open' ? yenOf(now) : Object.fromEntries(PARTS.map((key) => [YEN[key], now[key] - closing[key]]));
      assert.deepEqual(s.prospective, want, entry.name);
      assert.equal(s.blocked, null, entry.name);
    } else {
      assert.equal(s.prospective, null, entry.name);
      assert.ok(s.blocked && s.blocked.state !== 'amount', `${entry.name}: 見込みを出せないわけ`);
    }
    assert.deepEqual(s.flags, entry.expected.flags, entry.name);
  }
});

test('FR-ACCT-PROFIT-015 性質: 会社の段の実績は案件ごとの締めの額の和、実績＋見込みはいまの列の和、並びを変えても同じで、月ごとの和は全部の和', () => {
  const summaries = applicable.map((entry, i) => summaryOf(entry, i));
  const company = contractCompany(summaries);
  const sum = (rows, key) => rows.reduce((n, r) => n + r[key], 0);
  const closed = applicable.filter((e) => e.expected.pl.closing && numbers(e.expected.pl.closing) && consistent(e.expected.pl.closing)).map((e) => e.expected.pl.closing);
  assert.deepEqual(company.actual.total, Object.fromEntries(PARTS.map((key) => [YEN[key], sum(closed, key)])));
  assert.equal(company.actual.projectCount, closed.length);
  assert.ok(closed.length >= 5, '締めた場合が少なすぎる');
  // 月ごとの和は全部の和（正解表の締めはどれも 2026-11-30 03:00 UTC → 日本時間 2026-11）
  assert.deepEqual(company.actual.byMonth.map((r) => r.month), ['2026-11']);
  assert.equal(company.actual.byMonth[0].keepYen, company.actual.total.keepYen);
  // 実績＋見込み＝見込みを出せた案件のいまの列と、締めたままの案件の締めの列の和
  const nowOf = (s, entry) => (s.state === 'closed' ? entry.expected.pl.closing : entry.expected.pl.now);
  const full = summaries.map((s, i) => ({s, entry: applicable[i]})).filter(({s}) => (s.state === 'closed' && s.closing) || (s.prospective && (s.state === 'open' || s.closing)));
  for (const key of PARTS) {
    const fromActualAndProspective = sum(full.map(({s}) => ({v: (s.closing?.[YEN[key]] ?? 0) + (s.prospective?.[YEN[key]] ?? 0)})), 'v');
    assert.equal(fromActualAndProspective, sum(full.map(({s, entry}) => nowOf(s, entry)), key), key);
  }
  // 並びによらない
  const reversed = contractCompany([...summaries].reverse());
  assert.deepEqual(reversed, company);
  // 未確認・見込みの札の数
  assert.equal(company.prospective.uncheckedCount, summaries.filter((s) => s.prospective && s.flags.unchecked).length);
  assert.equal(company.prospective.prospectiveCount, summaries.filter((s) => s.prospective && s.flags.prospective).length);
  assert.ok(company.prospective.uncheckedCount >= 1 && company.prospective.prospectiveCount >= 1);
  // 出せない案件は件数と理由で（0円で埋めない）
  assert.equal(company.blocked.prospective.projectCount, summaries.filter((s) => s.blocked).length);
  assert.equal(company.blocked.prospective.reasons.reduce((n, r) => n + r.count, 0) >= company.blocked.prospective.projectCount, true);
  assert.equal(company.blocked.actual.projectCount, 1, '会社に残る額が3つの和と合わない締めの記録（正解表の「締めの記録の会社に残る額が…合わない」）');
  assert.deepEqual(company.blocked.actual.reasons, [{reason: 'mismatch', count: 1}]);
});

test('FR-ACCT-PROFIT-020 お金の材料の無い案件は額を出さず件数だけで、額を出せない案件の数にも見込みにも入れない。受託制作でない案件の PL・BS は渡せない', () => {
  const none = contractProjectSummary({projectId: 9, code: 'FICT-CC-9', title: '材料なし（架空）', hasMoneyRecords: false});
  assert.deepEqual([none.state, none.closing, none.prospective, none.blocked.reasons], ['no_records', null, null, [NO_RECORDS_REASON]]);
  const company = contractCompany([none, summaryOf(applicable[0])]);
  assert.deepEqual([company.noRecordsCount, company.blocked.prospective.projectCount, company.prospective.projectCount, company.actual.projectCount], [1, 0, 1, 0]);
  const other = PLBS_CASES.cases.find((c) => c.name.startsWith('シナリオ18'));
  const {money, terms} = plbsInput(other);
  assert.throws(() => contractProjectSummary({projectId: 1, plbs: projectPlBs({money: buildProjectMoney(money), terms})}), /受託制作の案件の PL・BS ではありません/);
});

test('FR-ACCT-PROFIT-015 締めた日時を読めない締めの記録は、実績に入れず「出せない」で数える（締めた月を推測で決めない）', () => {
  const entry = applicable.find((e) => e.expected.columns.length === 1 && e.expected.columns[0] === 'closing:1');
  const {money, terms} = plbsInput(entry);
  const built = buildProjectMoney({...money, closings: money.closings.map((c) => ({...c, closedAt: 'いつか'}))});
  const s = contractProjectSummary({projectId: 1, code: 'FICT-CC-1', plbs: projectPlBs({money: built, terms})});
  assert.deepEqual([s.closing, s.closingBlocked?.reasons], [null, ['closed_at']]);
  assert.equal(contractCompany([s]).actual.projectCount, 0);
});

test('FR-ACCT-PROFIT-015 材料を組み立てられない案件（予算書の確定の記録が版を指さない）は、会社の段の全体を止めずにその案件だけを「出せない」にし、締めの記録があれば実績の側にも数える', () => {
  const project = (id, code) => ({id, code, title: `${code}（架空）`});
  const terms = (projectId) => ({project_id: projectId, version_no: 1, fee_placement: 'outside', deficit_bearing: 'company_all', contract_check: 'checked',
    party_count: 0, fee_count: 0, destination_count: 0, contract_version_no: 1});
  const records = {
    projects: [project(1, 'FICT-CC-A'), project(2, 'FICT-CC-B'), project(3, 'FICT-CC-C')],
    // 案件1: 確定の記録が版の番号 9 を指すのに、版は 1 だけ（アプリを通さない書き込みでしか起きない）。締めの記録もある
    budgetVersions: [{project_id: 1, id: 11, version_no: 1, management_fee_yen: 0, contingency_yen: 0, tax_rate_bps: 1000}],
    budgetFixes: [{project_id: 1, seq: 1, action: 'fix', version_no: 9}],
    budgetLines: [], contracts: [], actualLines: [], actualVoids: [], actualChecks: [],
    termsVersions: [terms(1), terms(2)], termsParties: [], termsFees: [], termsDestinations: [],
    closings: [{project_id: 1, closing_no: 1}], closingLines: [],
  };
  const company = contractCompanyFromRecords(records);
  const byCode = Object.fromEntries(company.projects.map((p) => [p.code, p]));
  assert.deepEqual([byCode['FICT-CC-A'].state, byCode['FICT-CC-A'].blocked.reasons, byCode['FICT-CC-A'].closingBlocked.reasons],
    ['unreadable', ['budget_fix_without_version'], ['budget_fix_without_version']]);
  assert.deepEqual([byCode['FICT-CC-B'].state, byCode['FICT-CC-C'].state], ['open', 'no_records']);
  assert.deepEqual([company.blocked.prospective.reasons.find((r) => r.reason === 'budget_fix_without_version'), company.blocked.actual],
    [{reason: 'budget_fix_without_version', count: 1}, {projectCount: 1, reasons: [{reason: 'budget_fix_without_version', count: 1}]}]);
  // 締めの記録の無い案件は、実績の側に数えない
  const noClosing = contractCompanyFromRecords({...records, closings: []});
  assert.deepEqual([noClosing.projects.find((p) => p.code === 'FICT-CC-A').closingBlocked, noClosing.blocked.actual.projectCount], [null, 0]);
});
