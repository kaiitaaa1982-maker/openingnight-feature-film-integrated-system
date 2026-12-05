// 締め（実費の確定の記録）の純関数（会社ルートの plans/2026-11-28-production-money-line.md の手順9。代表の裁定 2026-11-28〈brain の D-064〉と
// 2026-11-30 の承認〈要件の要確認2・4・5〉）。要件は docs/requirements/expenses/remainder-share.md の FR-EXP-REMAIN-030〜034・046、
// production-cost.md の FR-EXP-PCOST-030〜032 の型。表は移行 20261130T2211 の remainder_closings・remainder_closing_lines。
// 締められないわけ（closeProblems）・締めの記録の中身（closingRecord）・記録の読み方・いまの締めと読むたびの額が同じか・本文の読み取りを持つ。
// 額は取り分の額の純関数（src/expenses/project-money/remainder-amounts-model.mjs の remainderAmounts が buildProjectMoney の中で出した値）をそのまま写し、
// ここに式を書かない（docs/rules/money.md の「同じ式は1か所の関数で」）。DB・時刻・環境変数を読まない（docs/rules/architecture.md）
import {unknownFieldErrors} from '../../core/request-fields.mjs';
import {noExTaxUnknown} from '../project-money/money-remainder.mjs';
import {contractNewer, termsAccess} from '../remainder-terms/remainder-terms-model.mjs';

// 締めの本文の欄（docs/rules/architecture.md「受け口の本文の知らない欄」）。画面が見ていた最新の締めの番号と、画面が見ていた材料の版の番号と額
// （読み直して違えば何も書かずに 409）、「決める」と一緒に足す条件の版（要確認2 の (b)。無ければ省く）
export const CLOSE_FIELDS = Object.freeze(['previousClosingNo', 'budgetVersionNo', 'termsVersionNo', 'contractVersionNo', 'remainderYen', 'companyKeepYen', 'terms']);
// 画面が見ていた値と読み直した値を比べる欄（違えば 409。details.changed に欄の名前）
export const EXPECT_FIELDS = Object.freeze(['budgetVersionNo', 'termsVersionNo', 'contractVersionNo', 'remainderYen', 'companyKeepYen']);

// 締められないわけ（FR-EXP-REMAIN-031 の (1)〜(9) と、要確認4・5、会社に残る額・前の締めと同じ）。並びは画面の鎖の順
export const CLOSE_PROBLEMS = Object.freeze([
  'not_contract', // 型「受託制作」でない
  'no_budget', 'draft_budget', // (1) 予算書が無い・確定版が無い
  'unconfirmed', // (2) 実費に未確認の行
  'tax_unknown', // (3) 税抜が不明の実費の行
  'no_terms', 'own_share', // (4) 条件の版が無い（揃わない）・残金の式の項が決まらない
  'unchecked', 'contract_newer', // (5) 条件の版が未確認・確かめたあとに契約の版が足された（要確認5）
  'management_fee_diff', // 内のときの予算書の制作管理費と制作委託費の差（要確認4）
  'commission', // 制作委託費が未入力（会社に残る額を出せない）
  'allocation', 'no_destinations', // (6) 行き先の額の和が残金と合わない・残金があるのに行き先が0行
  'legal_form', // (7) 個人の行の受け取り手の法人か個人かが未確認
  'pool', // (8) プールの行の持ち方か送り先が未入力
  'deficit', // (9) 超過で赤字の負担が未入力か、選んだ形で額を読めない
  'deficit_collection', // 超過を個人・発注元が負う分の受け取り方が決まっていない（要確認7。会社に残る額を出せない）
  'keep_unavailable', // 会社に残る額が「出せない」（材料の食い違い・安全な整数を超えた）
  'keep_unentered', // 上のどれにも当たらずに会社に残る額が出ない（安全な側に倒す）
  'unchanged', // 最新の締めと同じ材料（締め直す記録を足さない）
  'incomplete_closing', // 行の欠けた締めの記録がある（アプリを通さない書き込みでしか起きない。次の締めは DB も断る）
]);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isInt = (value, min, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min && value <= max;
const num = (value) => (value === null || value === undefined ? null : Number(value));
const COMMISSION_MISSING = Object.freeze(['contract_version', 'contract_version_incomplete', 'contract_rate']);
const LEGAL_VERIFIED = Object.freeze(['corporation', 'individual']);

// 締めの本文（POST …/remainder-closings）を読む。返り値: {ok, value, errors:[{field, message}]}。terms は読まずに渡す（受け口が条件の版の読み取りで読む）
export function normalizeCloseInput(raw) {
  const errors = [];
  const src = isObject(raw) ? raw : {};
  if (!isObject(raw)) errors.push({field: '', message: '締めの本文を JSON のオブジェクトで送ってください'});
  errors.push(...unknownFieldErrors(src, CLOSE_FIELDS));
  const required = (field, min) => {
    const value = src[field];
    if (!isInt(value, min)) { errors.push({field, message: '画面が見ていた値を読めません。読み直してください'}); return null; }
    return value;
  };
  const nullable = (field, min) => {
    const value = src[field];
    if (value === null) return null;
    if (!isInt(value, min)) { errors.push({field, message: '画面が見ていた値を読めません。読み直してください'}); return null; }
    return value;
  };
  const previousClosingNo = required('previousClosingNo', 0);
  const budgetVersionNo = required('budgetVersionNo', 1);
  const termsVersionNo = required('termsVersionNo', 0);
  const contractVersionNo = nullable('contractVersionNo', 1);
  const remainderYen = nullable('remainderYen', Number.MIN_SAFE_INTEGER);
  const companyKeepYen = nullable('companyKeepYen', Number.MIN_SAFE_INTEGER);
  let terms = null;
  if (src.terms !== undefined && src.terms !== null) {
    if (!isObject(src.terms)) errors.push({field: 'terms', message: '一緒に足す条件の版をオブジェクトで送ってください'});
    else terms = src.terms;
  }
  return {ok: errors.length === 0, value: {previousClosingNo, budgetVersionNo, termsVersionNo, contractVersionNo, remainderYen, companyKeepYen, terms}, errors};
}

// 締めの記録を書けるのは、管理者の人のログインだけ（FR-EXP-REMAIN-034。条件を入れる人〈termsAccess〉と同じ狭い側に置いた。要確認16。
// AI の書き込みの許可の一覧に載せない）。読めるのは案件の「お金」の1枚と同じ（FR-EXP-REMAIN-038）。サービストークン（AI）の呼び出しは役割が管理者でも書けない
export const closeAccess = termsAccess;

// store の行から、案件の締めの記録の並びを組み立てる（番号の順。行は連番の順）。complete は行の数が記録の数と合うか
// （アプリは記録と行を1回の batch で書くので揃わない記録はできないが、アプリを通さない書き込みで欠けた記録が残りうる。欠けた記録は同じと読まない）
export function closingsFromRows({closings = [], lines = []} = {}) {
  return closings.map((c) => {
    const closingNo = Number(c.closing_no);
    const own = lines.filter((l) => Number(l.closing_no) === closingNo).sort((a, b) => Number(a.seq) - Number(b.seq)).map((l) => ({
      seq: Number(l.seq), kind: l.kind, destinationSeq: num(l.destination_seq), partySeq: num(l.party_seq), partnerId: num(l.partner_id), role: l.role ?? null,
      legalForm: l.legal_form ?? null, shareBps: num(l.share_bps), amountYen: num(l.amount_yen), poolHolding: l.pool_holding ?? null, poolTarget: l.pool_target ?? null,
      poolWorkId: num(l.pool_work_id), yen: num(l.yen)}));
    // 額は欠けた値（null）を 0 と読まない（Number(null) は 0）。欠けた額は null のまま返し、読む側（同じと読まない・案件の PL・BS は「出せない」）が扱う
    return {closingNo, budgetVersionNo: Number(c.budget_version_no), termsVersionNo: Number(c.terms_version_no), contractVersionNo: Number(c.contract_version_no),
      feePlacement: c.fee_placement, budgetExTaxYen: num(c.budget_ex_tax_yen), commissionYen: num(c.commission_yen), selfFeeYen: num(c.self_fee_yen),
      ownShareYen: num(c.own_share_yen), actualExTaxYen: num(c.actual_ex_tax_yen), actualLineCount: Number(c.actual_line_count),
      remainderYen: num(c.remainder_yen), companyPartYen: num(c.company_part_yen), companyKeepYen: num(c.company_keep_yen),
      closedBy: Number(c.closed_by), closedAt: c.closed_at, complete: own.length === Number(c.line_count), lines: own};
  });
}

// 締めの記録の中身（FR-EXP-REMAIN-030）。view は buildProjectMoney の値（budget・remainder・actual・amounts。条件の版 terms と契約の版 contract で出したもの）。
// 締められるとき（closeProblems が空か unchanged だけ）にだけ呼ぶ。額は view.amounts をそのまま写す（残金のときは行き先の行、超過のときは負担の行）
export function closingRecord({view, terms, contract}) {
  const a = view.amounts;
  const r = view.remainder;
  if (!a || !terms || !contract || a.keep?.state !== 'entered' || (a.state !== 'ready' && a.state !== 'over')) throw new Error('締められない材料です（先に closeProblems で確かめます）');
  const over = a.state === 'over';
  const lineOf = (seq, fields) => ({seq, destinationSeq: null, partySeq: null, partnerId: null, role: null, legalForm: null, shareBps: null, amountYen: null,
    poolHolding: null, poolTarget: null, poolWorkId: null, ...fields});
  const lines = over
    ? a.deficit.rows.map((row, i) => {
      const kind = row.bearer === 'client' ? 'client' : row.bearer === 'company' || row.partySide === 'self' ? 'company' : 'person';
      return lineOf(i + 1, {kind, destinationSeq: row.destinationSeq ?? null, partySeq: row.partySeq ?? null, shareBps: row.shareBps ?? null, yen: row.yen,
        ...(kind === 'person' ? {partnerId: row.partnerId, role: row.role ?? null, legalForm: row.legalForm ?? null} : {})});
    })
    : a.destinations.map((d, i) => lineOf(i + 1, {kind: d.kind, destinationSeq: d.seq, shareBps: d.shareBps ?? null, amountYen: d.amountYen ?? null, yen: d.yen,
      ...(d.kind === 'person' ? {partySeq: d.partySeq, partnerId: d.partnerId, role: d.role ?? null, legalForm: d.legalForm ?? null} : {}),
      ...(d.kind === 'pool' ? {poolHolding: d.poolHolding, poolTarget: d.poolTarget, poolWorkId: d.poolWorkId ?? null} : {})}));
  return {budgetVersionNo: view.budget.versionNo, termsVersionNo: terms.versionNo, contractVersionNo: contract.versionNo, feePlacement: terms.feePlacement,
    budgetExTaxYen: r.budgetExTaxYen, commissionYen: a.commission.yen, selfFeeYen: r.ownShare.selfFeeYen, ownShareYen: r.ownShare.yen, actualExTaxYen: r.actualExTaxYen,
    actualLineCount: view.actual.all.count, remainderYen: a.baseYen, companyPartYen: a.keep.companyYen, companyKeepYen: a.keep.yen, lines};
}

const RECORD_KEYS = Object.freeze(['budgetVersionNo', 'termsVersionNo', 'contractVersionNo', 'feePlacement', 'budgetExTaxYen', 'commissionYen', 'selfFeeYen', 'ownShareYen',
  'actualExTaxYen', 'actualLineCount', 'remainderYen', 'companyPartYen', 'companyKeepYen']);
const LINE_KEYS = Object.freeze(['kind', 'destinationSeq', 'partySeq', 'partnerId', 'role', 'legalForm', 'shareBps', 'amountYen', 'poolHolding', 'poolTarget', 'poolWorkId', 'yen']);
// 締めの記録と、いまの材料から出した中身が同じか（版の番号・額・行の種類と受け取り手と額）。欠けた記録は同じと読まない
export function sameClosing(closing, record) {
  if (!closing?.complete || !record) return false;
  return RECORD_KEYS.every((key) => closing[key] === record[key]) && closing.lines.length === record.lines.length
    && closing.lines.every((line, i) => LINE_KEYS.every((key) => line[key] === record.lines[i][key]));
}

// 締められないわけ（FR-EXP-REMAIN-031。当たったものをすべて返す）。view は buildProjectMoney の値（条件の版 terms と契約の版 contract で出したもの）、
// latest は最新の締めの記録（closingsFromRows の1つ。無ければ null）。返り値は [{kind, …}]。空なら締められる。
// 会社に残る額を出せないあいだも断る（締めの記録は会社に残る額を持つ。計画の手順9。超過を個人・発注元が負う分は受け取り方が決まっていないので断る。要確認7）
export function closeProblems({view, terms = null, contract = null, latest = null}) {
  const a = view.amounts;
  if (!a) return [{kind: 'not_contract'}];
  const r = view.remainder;
  const out = [];
  if (r.kind === 'none') out.push({kind: 'no_budget'});
  else if (r.kind !== 'remainder') out.push({kind: 'draft_budget'});
  // 未確認の行の数が確かに0と読めないとき（欠けた値・NaN）も断る側に倒す
  const unconfirmed = view.actual?.unconfirmed?.count;
  if (unconfirmed !== 0) out.push({kind: 'unconfirmed', count: Number.isSafeInteger(unconfirmed) ? unconfirmed : null});
  if (!noExTaxUnknown(r.exTaxUnknownCount)) out.push({kind: 'tax_unknown', count: Number.isSafeInteger(r.exTaxUnknownCount) ? r.exTaxUnknownCount : null});
  const usable = terms && terms.complete !== false ? terms : null;
  if (!usable) out.push({kind: 'no_terms'});
  else {
    const missing = (r.ownShare?.missing ?? []).filter((m) => m !== 'terms' && m !== 'terms_incomplete');
    if (r.ownShare?.state !== 'entered') out.push({kind: 'own_share', missing});
    if (!usable.contractChecked) out.push({kind: 'unchecked'});
    if (contractNewer({terms: usable, contract})) out.push({kind: 'contract_newer', termsContractVersionNo: usable.contractVersionNo ?? null, contractVersionNo: contract.versionNo});
  }
  if (a.commission?.managementFeeDiffYen) out.push({kind: 'management_fee_diff', diffYen: a.commission.managementFeeDiffYen});
  if (a.state === 'ready') {
    if (a.leftYen !== 0 || a.destinations.some((d) => d.yen === null)) out.push({kind: 'allocation', leftYen: a.leftYen});
    const legal = a.destinations.filter((d) => d.kind === 'person' && !LEGAL_VERIFIED.includes(d.legalForm)).map((d) => d.seq);
    if (legal.length) out.push({kind: 'legal_form', seqs: legal});
    const pool = a.destinations.filter((d) => d.kind === 'pool' && (d.poolHolding === null || d.poolTarget === null)).map((d) => d.seq);
    if (pool.length) out.push({kind: 'pool', seqs: pool});
  } else if (a.state === 'over') {
    if (a.deficit?.state !== 'entered') out.push({kind: 'deficit', state: a.deficit?.state ?? 'unentered'});
  } else {
    if (a.missing.includes('destinations')) out.push({kind: 'no_destinations'});
    if (a.missing.includes('overflow')) out.push({kind: 'keep_unavailable'});
  }
  const keep = a.keep;
  if (keep?.state === 'unavailable' && !out.some((p) => p.kind === 'keep_unavailable')) out.push({kind: 'keep_unavailable'});
  if (keep?.state === 'unentered') {
    const commission = keep.missing.filter((m) => COMMISSION_MISSING.includes(m));
    // 内のときは制作委託費が自社の取り分の項なので own_share に出ている
    if (commission.length && !out.some((p) => p.kind === 'own_share' && p.missing.some((m) => COMMISSION_MISSING.includes(m)))) out.push({kind: 'commission', missing: commission});
    if (keep.missing.includes('deficit_collection')) out.push({kind: 'deficit_collection'});
  }
  if (!out.length && keep?.state !== 'entered') out.push({kind: 'keep_unentered', missing: keep?.missing ?? []});
  if (!out.length && latest && sameClosing(latest, closingRecord({view, terms: usable, contract}))) out.push({kind: 'unchanged', closingNo: latest.closingNo});
  return out;
}

// お金の1枚の締めの節（FR-EXP-REMAIN-033・040）。closings は closingsFromRows の値。いまの締め（latest）は行の揃った最新の記録で、欠けた記録は使わない。
// state は none（締めが無い）・closed（いまの締めといまの材料が同じ）・changed（締めたあとに材料が変わった、か欠けた記録がある。前の記録は変わらず、
// 決め直すと次の記録を足す）。latestNo は番号の最大（次の締めはその次。DB が連番で受ける）。欠けた記録があれば次の締めを断る（incomplete_closing）。
// expect は「決める」で送り返す、画面が見ている値
export function closeView({view, terms = null, contract = null, closings = []}) {
  const latest = [...closings].reverse().find((c) => c.complete) ?? null;
  const broken = closings.filter((c) => !c.complete).map((c) => c.closingNo);
  const problems = [...(broken.length ? [{kind: 'incomplete_closing', closingNos: broken}] : []), ...closeProblems({view, terms, contract, latest})];
  const state = !closings.length ? 'none' : problems.length === 1 && problems[0].kind === 'unchanged' ? 'closed' : 'changed';
  const a = view.amounts;
  return {state, latestNo: closings.reduce((max, c) => Math.max(max, c.closingNo), 0), latest, count: closings.length, problems: state === 'closed' ? [] : problems,
    closings: closings.map(({lines, ...rest}) => ({...rest, lineCount: lines.length})),
    expect: {budgetVersionNo: view.budget.versionNo, termsVersionNo: terms?.versionNo ?? 0, contractVersionNo: contract?.versionNo ?? null,
      remainderYen: a?.remainderView?.yen ?? null, companyKeepYen: a?.keep?.state === 'entered' ? a.keep.yen : null}};
}

// 画面が見ていた値（本文）と、読み直した材料の値（closeView の expect）の違う欄
export function expectChanges(sent, current) {
  return EXPECT_FIELDS.filter((field) => (sent[field] ?? null) !== (current[field] ?? null));
}
