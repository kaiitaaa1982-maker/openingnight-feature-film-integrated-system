// 取り分の額の正解表（test/fixtures/remainder-amounts/cases.json）を、お金の1枚の純関数の入力（DB の行の形）に読み替え、
// 結果から正解表と同じ形を抜き出す。期待値は正解表だけが持つ（ここでは計算しない）。数字・名前はすべて架空
import {readFileSync} from 'node:fs';
import {ownShareOf, termsVersionsFromRows} from '../src/expenses/remainder-terms/remainder-terms-model.mjs';

export const AMOUNT_CASES = JSON.parse(readFileSync(new URL('./fixtures/remainder-amounts/cases.json', import.meta.url), 'utf8'));

// 案件の材料（正解表の base に、案件ごとの上書きを重ねる。terms は欄ごとに重ね、null なら条件の版が無い）
export function caseMaterial(entry) {
  const base = AMOUNT_CASES.base;
  const terms = entry.terms === null ? null : {...base.terms, ...(entry.terms ?? {})};
  if (terms && entry.terms?.deficitShares) terms.parties = terms.parties.map((p, i) => ({...p, deficitShareBps: entry.terms.deficitShares[i]}));
  return {budget: entry.budget ?? base.budget, actual: entry.actual ?? base.actual, contract: entry.contract ?? base.contract, partners: base.partners, terms};
}

// 条件の版を、store が読む行の形（remainder_terms_* の行）にする。受け取り手の法人か個人かは、その版の時点の型を store がつないだ値の形
export function termsRecords(terms) {
  if (!terms) return {versions: [], parties: [], fees: [], destinations: []};
  const parties = terms.parties.map((p, i) => ({version_no: 1, seq: i + 1, side: p.side, partner_id: p.partnerId ?? null, legal_form_seq: p.legalForm ? 1 : null,
    legal_form: p.legalForm ?? null, role: p.role ?? null, deficit_share_bps: p.deficitShareBps ?? null}));
  const fees = terms.fees.map((f, i) => ({version_no: 1, seq: i + 1, party_seq: f.partySeq, fee_yen: f.feeYen ?? null}));
  const destinations = terms.destinations.map((d, i) => ({version_no: 1, seq: i + 1, kind: d.kind, party_seq: d.partySeq ?? null, share_bps: d.shareBps ?? null,
    amount_yen: d.amountYen ?? null, pool_holding: d.poolHolding ?? null, pool_target: d.poolTarget ?? null, pool_work_id: d.poolWorkId ?? null}));
  const versions = [{version_no: 1, fee_placement: terms.feePlacement ?? null, receiving_account: null, deficit_bearing: terms.deficitBearing ?? null,
    source_document_id: terms.contractChecked ? 1 : null, contract_check: terms.contractChecked ? 'checked' : 'unchecked', contract_version_no: 1, party_count: parties.length,
    fee_count: fees.length, destination_count: destinations.length, created_by: 1, created_at: '2026-10-20 00:00:00'}];
  return {versions, parties, fees, destinations};
}

// buildProjectMoney の入力（型「受託制作」の案件。作品は1つ。実費の税は税抜の 10% を整数の円に切り捨てた額。税込＝税抜＋税）
export function amountsInput(entry) {
  const m = caseMaterial(entry);
  const versions = [{versionNo: 1, managementFeeYen: m.budget.managementFeeYen, contingencyYen: m.budget.contingencyYen, taxRateBps: 1000}];
  const fixes = m.budget.fixed ? [{seq: 1, action: 'fix', versionNo: 1}] : [];
  const budgetLines = m.budget.lines.map(([categoryCode, amountExTaxYen]) => ({categoryCode, amountExTaxYen}));
  const lines = m.actual.map((line, i) => {
    const taxYen = line.exTaxYen === null ? null : Number(BigInt(line.exTaxYen) / 10n);
    return {id: i + 1, work_id: 101, entry_key: `ra-${i + 1}`, spent_on: `2026-10-${String(i + 1).padStart(2, '0')}`, category_code: i ? 'F' : 'B',
      payee_partner_id: null, payee_name: `架空の支払先${i + 1}`, description: null, inc_tax_yen: line.exTaxYen === null ? line.incTaxYen : line.exTaxYen + taxYen,
      ex_tax_yen: line.exTaxYen, tax_yen: taxYen, source_document_id: null, shooting_day_id: null, entry_method: 'human', ai_read_json: null, created_by: 1,
      created_at: '2026-10-01 00:00:00'};
  });
  const checks = m.actual.flatMap((line, i) => (line.checked ? [{line_id: i + 1, checked_by: 1, checked_at: '2026-10-10 00:00:00'}] : []));
  const partnerNames = new Map(Object.entries(m.partners).map(([id, name]) => [Number(id), name]));
  const terms = termsVersionsFromRows(termsRecords(m.terms), {partnerNames}).at(-1) ?? null;
  const contract = {versionNo: 1, markupBps: m.contract.markupBps, feeYen: m.contract.feeYen, complete: true};
  return {versions, fixes, budgetLines, works: [{id: 101, code: 'FICT-RA-1', title: '架空の作品'}], lines, voids: [], checks,
    ownShare: ownShareOf({terms, contract}), contractProduction: true, terms, contract};
}

// 結果から正解表と同じ形を抜き出す
export function comparableAmounts(view) {
  const a = view.amounts;
  return {
    remainderYen: view.remainder.yen, state: a.state, missing: a.missing, method: a.method, destinations: a.destinations.map((d) => d.yen), leftYen: a.leftYen,
    keep: {state: a.keep.state, yen: a.keep.yen, grossYen: a.keep.grossYen, missing: a.keep.missing},
    deficit: a.deficit && {state: a.deficit.state, bearing: a.deficit.bearing, overYen: a.deficit.overYen, rows: a.deficit.rows.map((row) => [row.bearer, row.yen]),
      missing: a.deficit.missing},
    prospective: a.prospective, unchecked: a.unchecked,
    commission: {state: a.commission.state, yen: a.commission.yen, managementFeeDiffYen: a.commission.managementFeeDiffYen},
    alloc: view.chain.find((step) => step.key === 'alloc').state, now: view.now,
  };
}
