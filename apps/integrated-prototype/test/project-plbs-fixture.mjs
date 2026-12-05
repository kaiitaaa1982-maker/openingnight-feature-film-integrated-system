// 案件の PL・BS の正解表（test/fixtures/project-plbs/cases.json）を、お金の1枚の純関数の入力（DB の行の形）に読み替え、
// 案件の PL・BS の結果から正解表と同じ形を抜き出す。期待値は正解表だけが持つ（ここでは計算しない）。数字・名前はすべて架空
import {readFileSync} from 'node:fs';
import {ownShareOf, termsVersionsFromRows} from '../src/expenses/remainder-terms/remainder-terms-model.mjs';
import {closingsFromRows} from '../src/expenses/remainder-close/remainder-close-model.mjs';

export const PLBS_CASES = JSON.parse(readFileSync(new URL('./fixtures/project-plbs/cases.json', import.meta.url), 'utf8'));

// 案件の材料（正解表の base に、案件ごとの上書きを重ねる。terms は欄ごとに重ね、null なら条件の版が無い。budget が null なら予算書の版が無い）
export function caseMaterial(entry) {
  const base = PLBS_CASES.base;
  const pick = (key) => (Object.hasOwn(entry, key) ? entry[key] : base[key]);
  const terms = entry.terms === null ? null : {...base.terms, ...(entry.terms ?? {})};
  return {budget: pick('budget'), actual: pick('actual'), contract: {...base.contract, ...(entry.contract ?? {})}, partners: base.partners, terms,
    closings: (entry.closings ?? base.closings).map((name) => PLBS_CASES.closingRecords[name]), connections: pick('connections'),
    contractProduction: pick('contractProduction')};
}

// 条件の版を、store が読む行の形（remainder_terms_* の行）にする。版の番号は terms.versionNo（それより前の版は持たない）
export function termsRecords(terms) {
  if (!terms) return {versions: [], parties: [], fees: [], destinations: []};
  const v = terms.versionNo;
  const parties = terms.parties.map((p, i) => ({version_no: v, seq: i + 1, side: p.side, partner_id: p.partnerId ?? null, legal_form_seq: p.legalForm ? 1 : null,
    legal_form: p.legalForm ?? null, role: p.role ?? null, deficit_share_bps: p.deficitShareBps ?? null}));
  const fees = terms.fees.map((f, i) => ({version_no: v, seq: i + 1, party_seq: f.partySeq, fee_yen: f.feeYen ?? null}));
  const destinations = terms.destinations.map((d, i) => ({version_no: v, seq: i + 1, kind: d.kind, party_seq: d.partySeq ?? null, share_bps: d.shareBps ?? null,
    amount_yen: d.amountYen ?? null, pool_holding: d.poolHolding ?? null, pool_target: d.poolTarget ?? null, pool_work_id: d.poolWorkId ?? null}));
  const versions = [{version_no: v, fee_placement: terms.feePlacement ?? null, receiving_account: terms.receivingAccount ?? null,
    deficit_bearing: terms.deficitBearing ?? null, source_document_id: terms.contractChecked ? 1 : null, contract_check: terms.contractChecked ? 'checked' : 'unchecked',
    contract_version_no: 1, party_count: parties.length, fee_count: fees.length, destination_count: destinations.length, created_by: 1, created_at: '2026-10-20 00:00:00'}];
  return {versions, parties, fees, destinations};
}

// 締めの記録を、store が読む行の形（remainder_closings・remainder_closing_lines の行）にする
export function closingRows(records) {
  const closings = records.map((c) => ({closing_no: c.closingNo, budget_version_no: c.budgetVersionNo, terms_version_no: c.termsVersionNo,
    contract_version_no: c.contractVersionNo, fee_placement: c.feePlacement, budget_ex_tax_yen: c.budgetExTaxYen, commission_yen: c.commissionYen,
    self_fee_yen: c.selfFeeYen, own_share_yen: c.ownShareYen, actual_ex_tax_yen: c.actualExTaxYen, actual_line_count: c.actualLineCount, remainder_yen: c.remainderYen,
    company_part_yen: c.companyPartYen, company_keep_yen: c.companyKeepYen, closed_by: 1, closed_at: c.closedAt, line_count: c.lines.length}));
  const lines = records.flatMap((c) => c.lines.map((l, i) => ({closing_no: c.closingNo, seq: i + 1, kind: l.kind, destination_seq: l.destinationSeq ?? null,
    party_seq: l.partySeq ?? null, partner_id: l.partnerId ?? null, role: l.role ?? null, legal_form: l.legalForm ?? null, share_bps: l.shareBps ?? null,
    amount_yen: l.amountYen ?? null, pool_holding: l.poolHolding ?? null, pool_target: l.poolTarget ?? null, pool_work_id: l.poolWorkId ?? null, yen: l.yen})));
  return {closings, lines};
}

// buildProjectMoney の入力（作品は1つ。実費の税は税抜の 10% を整数の円に切り捨てた額。税込＝税抜＋税）と、案件の PL・BS に渡す条件の版・つないだ材料
export function plbsInput(entry) {
  const m = caseMaterial(entry);
  const versions = m.budget ? [{versionNo: 1, managementFeeYen: m.budget.managementFeeYen, contingencyYen: m.budget.contingencyYen, taxRateBps: 1000}] : [];
  const fixes = m.budget?.fixed ? [{seq: 1, action: 'fix', versionNo: 1}] : [];
  const budgetLines = m.budget ? m.budget.lines.map(([categoryCode, amountExTaxYen]) => ({categoryCode, amountExTaxYen})) : [];
  const lines = m.actual.map((line, i) => {
    const taxYen = line.exTaxYen === null ? null : Number(BigInt(line.exTaxYen) / 10n);
    return {id: i + 1, work_id: 101, entry_key: `pb-${i + 1}`, spent_on: `2026-10-${String(i + 1).padStart(2, '0')}`, category_code: i ? 'F' : 'B',
      payee_partner_id: null, payee_name: `架空の支払先${i + 1}`, description: null, inc_tax_yen: line.exTaxYen === null ? line.incTaxYen : line.exTaxYen + taxYen,
      ex_tax_yen: line.exTaxYen, tax_yen: taxYen, source_document_id: null, shooting_day_id: null, entry_method: 'human', ai_read_json: null, created_by: 1,
      created_at: '2026-10-01 00:00:00'};
  });
  const checks = m.actual.flatMap((line, i) => (line.checked ? [{line_id: i + 1, checked_by: 1, checked_at: '2026-10-10 00:00:00'}] : []));
  const partnerNames = new Map(Object.entries(m.partners).map(([id, name]) => [Number(id), name]));
  const terms = termsVersionsFromRows(termsRecords(m.terms), {partnerNames}).at(-1) ?? null;
  const contract = {versionNo: 1, markupBps: m.contract.markupBps, feeYen: m.contract.feeYen, complete: true};
  const money = {versions, fixes, budgetLines, works: [{id: 101, code: 'FICT-PB-1', title: '架空の作品'}], lines, voids: [], checks,
    ownShare: ownShareOf({terms, contract}), contractProduction: m.contractProduction, terms, contract, closings: closingsFromRows(closingRows(m.closings))};
  return {money, terms, connections: m.connections};
}

// セルを正解表の形にする（額は数、未接続は「unconnected:理由」、ほかは状態の語）
export const compactCell = (cell) => (cell.state === 'amount' ? cell.yen : cell.state === 'unconnected' ? `unconnected:${cell.reasons[0]}` : cell.state);

// 案件の PL・BS の結果から正解表と同じ形を抜き出す
export function comparablePlBs(result) {
  if (!result.applicable) return {applicable: false};
  const column = (key) => Object.fromEntries(result.pl.rows.filter((row) => row.cells[key]).map((row) => [row.key, compactCell(row.cells[key])]));
  const hasClosing = result.pl.rows.some((row) => row.cells.closing);
  const now = result.columns.find((c) => c.key === 'now');
  const cells = Object.fromEntries(result.bs.sections.flatMap((s) => s.rows).map((row) => [row.key, compactCell(row.cell)]));
  const d = result.bs.difference;
  return {
    columns: result.columns.map((c) => (c.key === 'closing' ? `closing:${c.closingNo}` : 'now')),
    flags: {prospective: result.flags.prospective, unchecked: result.flags.unchecked},
    headline: {column: result.headline.column, cell: compactCell(result.headline.cell),
      closing: result.headline.closing && {closingNo: result.headline.closing.closingNo, cell: compactCell(result.headline.closing.cell)}},
    pl: {placement: {now: result.pl.placement.now, ...(hasClosing ? {closing: result.pl.placement.closing} : {})}, now: column('now'),
      ...(hasClosing ? {closing: column('closing')} : {})},
    bs: {...cells, difference: d.state === 'amount' ? d.yen : d.state, blockers: d.blockers,
      ...(d.state === 'blocked' && d.reasons.length ? {differenceReasons: d.reasons} : {}),
      decided: result.bs.decided && {closingNo: result.bs.decided.closingNo, current: result.bs.decided.current, cell: compactCell(result.bs.decided.cell)}},
  };
}
