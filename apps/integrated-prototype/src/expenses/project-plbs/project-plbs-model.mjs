// 案件の PL・BS（会社ルートの plans/2026-11-28-production-money-line.md の手順10）の純関数。要件は docs/requirements/expenses/project-plbs.md の
// FR-EXP-PLBS-001〜014・018〜020。制作を受託した案件の PL（受け取る制作費・実費・個人へ払う取り分・会社に残る額）と BS（案件の現預金・未収・仮払・
// 未払の実費・未払の取り分・純資産・説明のつかない差額）を、お金の1枚の純関数（buildProjectMoney）の値と、いまの条件の版から読むたびに出す（保存しない）。
// 額は取り分の額（remainder-amounts-model の remainderAmounts）と締めの記録（remainder-close-model の closingsFromRows の1つ）の値を写し、
// 残金・行き先の額・会社に残る額の式を書き直さない。足し引きは money-remainder.mjs の関数を呼ぶ（docs/rules/money.md の「同じ式は1か所の関数で」）。
// 材料の無い行は額を出さず状態（未接続・締め前・会社の口座・未入力など）を返し、0円で埋めない。DB・時刻・環境変数を読まない（docs/rules/architecture.md）
import {PL_BS_HEADING} from '../../reports/pl-bs-model.mjs';
import {companyKeepYen, differenceYen, noExTaxUnknown, receivedProductionYen, sumShareYen} from '../project-money/money-remainder.mjs';

// 見出し（いまの作品別と会社の PL・BS と同じ語。FR-EXP-PLBS-002）
export const PROJECT_PLBS_HEADING = PL_BS_HEADING;
// セルの状態。amount は額がある。no_budget 予算書が無い・draft_budget 確定版が無い・undetermined 未確定（税抜が不明の実費の行）・unentered 未入力・
// over 分けない（超過）・unconnected 未接続（つなぐ記録の形が無い）・before_close 締め前・incomplete 記録の欠け（締めの記録はあるが、行の揃った記録が1つも無い）・
// not_held 会社の口座（案件の現預金を持たない）・unavailable 出せない（材料の食い違い・安全な整数を超えた）・not_recorded 締めの記録に無い
export const CELL_STATES = Object.freeze(['amount', 'no_budget', 'draft_budget', 'undetermined', 'unentered', 'over', 'unconnected', 'before_close', 'incomplete',
  'not_held', 'unavailable', 'not_recorded']);
// 未接続の理由（FR-EXP-PLBS-011〜013）。口座 未入力・口座の行と案件の結びが無い・受託の入金を案件に結ぶ記録が無い・仮払を案件の実費に結ぶ記録が無い・
// 実費の行の支払の記録が無い・渡したの記録が無い
export const UNCONNECTED_REASONS = Object.freeze(['account_unentered', 'account_not_linked', 'receipts_not_linked', 'advances_not_linked', 'payments_not_linked',
  'handed_not_linked']);
// つなぐ材料（計画の手順11・12 と出金・入金の計画で入る記録から、受け口が渡す額。渡さなければ未接続）。案件の口座の現預金・未収の制作費・仮払・
// 未払の実費・最新の締めの行き先のうち渡した額。どれも {yen}（整数の円）。渡した額は計画の手順12 から受け口が渡す（渡すの記録が無ければ渡さない）。
// 渡した額だけは {yen: null, unresolved: true, reasons}（reasons は reclose 締め直しの差が決まっていない・mismatch 渡した経費の額か支払先が締めの行と違う。
// 無ければ reclose）も受ける
export const CONNECTION_KEYS = Object.freeze(['cash', 'receivable', 'advance', 'unpaidActual', 'handed']);
// 渡した額を出せない理由（remainder-payout-model の handView の bs.reasons）
const HANDED_UNRESOLVED = Object.freeze(['reclose', 'mismatch']);
// PL の行（純額 → 総額の順）。sub は内訳の行（上の行の中身。足し引きに入れない）
export const PL_ROWS = Object.freeze([
  {key: 'commission', part: 'net'}, {key: 'selfFee', part: 'net'}, {key: 'companyPart', part: 'net'}, {key: 'keep', part: 'net'},
  {key: 'received', part: 'gross'}, {key: 'budget', part: 'gross', sub: true}, {key: 'commissionOutside', part: 'gross', sub: true},
  {key: 'actual', part: 'gross'}, {key: 'externalFee', part: 'gross', sub: true}, {key: 'paidPerson', part: 'gross'}, {key: 'paidPool', part: 'gross'},
  {key: 'keepGross', part: 'gross'}, {key: 'diff', part: 'gross'},
].map(Object.freeze));
// BS の節と行（縦1列。FR-EXP-PLBS-010）
export const BS_SECTIONS = Object.freeze([
  {key: 'asset', rows: ['cash', 'receivable', 'advance']},
  {key: 'liability', rows: ['unpaidActual', 'unpaidShares']},
  {key: 'equity', rows: ['keep']},
].map(Object.freeze));

const RANGE_ERROR = /安全な整数/;
const DESTINATION_KINDS = Object.freeze(['company', 'person', 'pool']);

const blank = (state, reasons = []) => ({state, yen: null, reasons});
// 額を出せないわけを1つの考え方で決める（FR-EXP-PLBS-009・019）: 入力が整数の円でない（記録の欠けた値・NaN・null）は not_integer、
// 和や差が安全な整数を超えたら overflow、整数どうしで式が合わない（純額と総額）は mismatch。どれもその行だけを「出せない」にし、投げない
const NOT_INTEGER = Object.freeze(['not_integer']);
// 額のセル。整数の円でなければ額にせず「出せない」
const amount = (yen) => (Number.isSafeInteger(yen) ? {state: 'amount', yen: yen === 0 ? 0 : yen, reasons: []} : blank('unavailable', NOT_INTEGER));
const NOT_INTEGER_ERROR = /整数の円/;
// 金額の関数を呼ぶ。安全な整数を超えた・整数の円でない値を渡した、の2つだけを「出せない」に替え、ほかの誤りは投げ直す（式の誤りを隠さない）
function attempt(fn) {
  try {
    return {ok: true, value: fn()};
  } catch (error) {
    if (RANGE_ERROR.test(error.message)) return {ok: false, cell: blank('unavailable', ['overflow'])};
    if (NOT_INTEGER_ERROR.test(error.message)) return {ok: false, cell: blank('unavailable', NOT_INTEGER)};
    throw error;
  }
}
// 足し引きの結果を額のセルにする
function computed(fn) {
  const result = attempt(fn);
  return result.ok ? amount(result.value) : result.cell;
}
// 額を出せない理由の語から状態を決める（予算書が無い → 確定版が無い → 税抜が不明 → 出せない → 未入力 の順に強い）
function missingCell(reasons) {
  if (reasons.includes('no_budget')) return blank('no_budget', reasons);
  if (reasons.includes('draft_budget')) return blank('draft_budget', reasons);
  if (reasons.includes('tax_unknown')) return blank('undetermined', reasons);
  if (reasons.some((r) => r === 'overflow' || r === 'mismatch' || r === 'not_integer')) return blank('unavailable', reasons);
  return blank('unentered', reasons);
}
const termsReason = (terms) => (!terms ? 'terms' : terms.complete === false ? 'terms_incomplete' : 'fee_placement');

// つないだ材料を読む。知らない名前は投げる（受け口の組み立ての誤りで、利用者の入力ではない）。null は渡さなかったのと同じ（未接続）。
// 額は確かめずにそのまま返し、行ごとに connectedCell が確かめる（整数の円でない・負の額はその行を「出せない」。FR-EXP-PLBS-019）
function readConnections(connections) {
  const out = {};
  for (const [key, value] of Object.entries(connections ?? {})) {
    if (!CONNECTION_KEYS.includes(key)) throw new Error(`知らないつなぐ材料です: ${key}`);
    if (value === null || value === undefined) continue;
    out[key] = value?.yen;
    // 渡した額は、締め直したあとに前の締めの渡すが生きているあいだ・渡した経費が締めの行と合わないあいだ、受け取り手ごとの過不足と食い違いを和で隠さないよう
    // 「出せない」にする印（理由の並び）を持てる（FR-EXP-PLBS-021）
    if (key === 'handed' && value?.unresolved === true) {
      const reasons = Array.isArray(value.reasons) && value.reasons.length ? value.reasons : ['reclose'];
      const unknown = reasons.filter((reason) => !HANDED_UNRESOLVED.includes(reason));
      if (unknown.length) throw new Error(`知らない渡した額の理由です: ${unknown.join(',')}`);
      out.handedUnresolved = reasons.map((reason) => `handed_${reason}`);
    }
  }
  return out;
}
// つないだ材料の額（整数の円でなければ not_integer、負の額は negative で「出せない」。渡していなければ未接続）
function connectedCell(connections, key, reason) {
  if (!Object.hasOwn(connections, key)) return blank('unconnected', [reason]);
  const yen = connections[key];
  if (!Number.isSafeInteger(yen)) return blank('unavailable', NOT_INTEGER);
  if (yen < 0) return blank('unavailable', ['negative']);
  return amount(yen);
}

// いまの列（読むたびの額。FR-EXP-PLBS-004〜008）。a は取り分の額（buildProjectMoney の amounts）、r は残金の材料（同じ remainder）
function nowCells({a, r, terms}) {
  const budgetReasons = r.kind === 'none' ? ['no_budget'] : r.kind !== 'remainder' ? ['draft_budget'] : [];
  const placement = a.commission.placement ?? null;
  const commission = a.commission.state === 'entered' ? amount(a.commission.yen) : missingCell(a.commission.missing);
  const own = r.ownShare ?? {};
  const selfFee = Number.isSafeInteger(own.selfFeeYen) ? amount(own.selfFeeYen) : missingCell(own.missing?.length ? own.missing : ['self_fee']);

  // 行き先の額が残金とちょうど合い、どの行も種類が分かるときだけ、種類ごとの和を出す（合わなければ未入力。端数や差をどの行にも寄せない）
  const kindsKnown = a.state !== 'ready' || a.destinations.every((d) => DESTINATION_KINDS.includes(d.kind));
  const settled = a.state === 'ready' && kindsKnown && a.leftYen === 0 && a.destinations.every((d) => d.yen !== null);
  const unsettled = a.state === 'unavailable' ? a.missing : [kindsKnown ? 'allocation' : 'destinations'];
  const kindSum = (kind) => {
    if (a.state === 'over') return blank('over');
    if (!settled) return missingCell(unsettled);
    return computed(() => sumShareYen(a.destinations.filter((d) => d.kind === kind).map((d) => d.yen)));
  };
  let companyPart;
  if (a.state === 'over') {
    const deficit = a.deficit;
    // 超過を会社のほかの人（個人・発注元）も負う形は、その分の受け取り方が決まっていない（remainder-share の要確認7）ので、会社の負担も出さない（FR-EXP-PLBS-008）
    if (deficit?.state === 'entered') {
      companyPart = deficit.rows.some((row) => row.bearer !== 'company' && row.yen !== 0) ? missingCell(['deficit_collection'])
        : computed(() => -sumShareYen(deficit.rows.filter((row) => row.bearer === 'company').map((row) => row.yen)));
    } else companyPart = deficit?.state === 'unreadable' ? blank('unavailable', ['deficit_unreadable']) : missingCell(['deficit']);
  } else companyPart = kindSum('company');

  const keepOf = (pick) => {
    if (a.keep.state === 'entered') return amount(pick(a.keep));
    if (a.keep.state === 'unavailable') return blank('unavailable', a.keep.missing);
    return missingCell(a.state === 'unavailable' ? a.missing : a.keep.missing);
  };
  let received;
  if (budgetReasons.length) received = missingCell(budgetReasons);
  else if (!placement) received = missingCell([termsReason(terms)]);
  else if (placement === 'outside' && a.commission.state !== 'entered') received = missingCell(a.commission.missing);
  else received = computed(() => receivedProductionYen({budgetExTaxYen: r.budgetExTaxYen, commissionYen: placement === 'outside' ? a.commission.yen : null,
    commissionInside: placement === 'inside'}));

  const taxKnown = noExTaxUnknown(r.exTaxUnknownCount) && Number.isSafeInteger(r.actualExTaxYen);
  const actual = taxKnown ? amount(r.actualExTaxYen)
    : {...missingCell(['tax_unknown']), count: Number.isSafeInteger(r.exTaxUnknownCount) ? r.exTaxUnknownCount : null,
      incTaxYen: Number.isSafeInteger(r.exTaxUnknownIncTaxYen) ? r.exTaxUnknownIncTaxYen : null};
  // 外へ払うプロデューサーフィー（実費の行に入った額として数える内訳。FR-EXP-PLBS-005）。外の受け手のフィーの行が無ければ行を出さない
  const external = (a.fees ?? []).filter((f) => f.partySide === 'external');
  const externalFee = !external.length ? null
    : external.every((f) => Number.isSafeInteger(f.feeYen)) ? computed(() => sumShareYen(external.map((f) => f.feeYen))) : missingCell(['fee']);
  const keep = keepOf((k) => k.yen);
  return {
    commission, selfFee, companyPart, keep, received,
    budget: budgetReasons.length ? missingCell(budgetReasons) : amount(r.budgetExTaxYen),
    commissionOutside: placement === 'outside' ? commission : blank('not_recorded'),
    actual, externalFee: externalFee ?? blank('not_recorded'), paidPerson: kindSum('person'), paidPool: kindSum('pool'),
    keepGross: keepOf((k) => k.grossYen),
    diff: a.keep.state === 'entered' ? computed(() => differenceYen(a.keep.yen, a.keep.grossYen)) : keep,
    meta: {placement, externalFee: externalFee !== null, pool: a.destinations.some((d) => d.kind === 'pool'), over: a.state === 'over'},
  };
}

// 締めの列の総額の会社に残る額。記録の値から同じ関数（companyKeepYen）で出し、記録の会社に残る額（純額）と差0円を確かめる。
// わけは上の1つの考え方（not_integer・overflow・mismatch）
function closingKeepGross(c, {inside, person, pool}) {
  for (const cell of [person, pool]) if (cell.state !== 'amount') return cell;
  const values = [c.budgetExTaxYen, c.actualExTaxYen, c.commissionYen, c.selfFeeYen, c.companyPartYen, c.companyKeepYen];
  if (!values.every((value) => Number.isSafeInteger(value))) return blank('unavailable', NOT_INTEGER);
  const paid = attempt(() => sumShareYen([person.yen, pool.yen]));
  if (!paid.ok) return paid.cell;
  const keep = attempt(() => companyKeepYen({budgetExTaxYen: c.budgetExTaxYen, actualExTaxYen: c.actualExTaxYen, commissionYen: c.commissionYen,
    commissionInside: inside, selfFeeYen: c.selfFeeYen, companyYen: c.companyPartYen, paidOutYen: paid.value}));
  if (!keep.ok) return keep.cell;
  return keep.value.netYen === c.companyKeepYen && keep.value.grossYen === keep.value.netYen ? amount(keep.value.grossYen) : blank('unavailable', ['mismatch']);
}

// 締めの列（最新の締めの記録の値を写す。FR-EXP-PLBS-009）。記録の値が欠けていても投げず、その行だけを「出せない」にする
function closingCells(c, {terms, nowExternalFee}) {
  const inside = c.feePlacement === 'inside';
  const over = Number.isSafeInteger(c.remainderYen) && c.remainderYen < 0;
  const sumOf = (kind) => computed(() => sumShareYen(c.lines.filter((l) => l.kind === kind).map((l) => l.yen)));
  const person = sumOf('person');
  const pool = sumOf('pool');
  const keepGross = closingKeepGross(c, {inside, person, pool});
  return {
    commission: amount(c.commissionYen), selfFee: amount(c.selfFeeYen), companyPart: amount(c.companyPartYen), keep: amount(c.companyKeepYen),
    received: computed(() => receivedProductionYen({budgetExTaxYen: c.budgetExTaxYen, commissionYen: c.commissionYen, commissionInside: inside})),
    budget: amount(c.budgetExTaxYen), commissionOutside: inside ? blank('not_recorded') : amount(c.commissionYen), actual: amount(c.actualExTaxYen),
    // 外へ払うフィーの内訳は締めの記録に無い。締めの条件の版がいまの版と同じときだけ、いまの版の額を出す
    externalFee: terms && terms.versionNo === c.termsVersionNo && nowExternalFee ? nowExternalFee : blank('not_recorded'),
    paidPerson: over ? blank('over') : person, paidPool: over ? blank('over') : pool, keepGross,
    diff: keepGross.state === 'amount' ? computed(() => differenceYen(c.companyKeepYen, keepGross.yen)) : keepGross,
    meta: {placement: c.feePlacement ?? null, pool: c.lines.some((l) => l.kind === 'pool'), over},
  };
}

// 未払の取り分（FR-EXP-PLBS-013・019）。締めの記録が無ければ締め前。あれば決めた額（個人とプールの行の和）を添え、渡したの記録が入るまで未接続。
// 渡した額は、整数の円でない・負の額・決めた額を超える・決めた額が 0円なのに渡した額がある・締め直したあとに前の締めの渡すが生きている
// （handed_reclose。受け取り手ごとの過不足を和で隠さない）・渡した経費の額か支払先が締めの行と違う（handed_mismatch）、ならその行を「出せない」（理由つき）。
// 渡す行が無く渡した額も無ければ 0円
// 締めの記録はあるのに行の揃った記録が1つも無い（欠けた記録だけ）ときは、締め前と言わずに記録の欠け（FR-EXP-PLBS-020）
function unpaidSharesOf({latest, closedNow, incomplete, connections}) {
  if (!latest) return {cell: incomplete.length ? blank('incomplete', ['incomplete_closing']) : blank('before_close'), decided: null};
  const cell = computed(() => sumShareYen(latest.lines.filter((l) => l.kind === 'person' || l.kind === 'pool').map((l) => l.yen)));
  const decided = {closingNo: latest.closingNo, current: closedNow, cell};
  if (cell.state !== 'amount') return {cell, decided};
  if (!Object.hasOwn(connections, 'handed')) return {cell: cell.yen === 0 ? amount(0) : blank('unconnected', ['handed_not_linked']), decided};
  if (connections.handedUnresolved) return {cell: blank('unavailable', connections.handedUnresolved), decided};
  const handed = connections.handed;
  if (!Number.isSafeInteger(handed)) return {cell: blank('unavailable', NOT_INTEGER), decided};
  if (handed < 0) return {cell: blank('unavailable', ['negative']), decided};
  if (cell.yen === 0) return {cell: blank('unavailable', ['handed_without_decided']), decided};
  if (handed > cell.yen) return {cell: blank('unavailable', ['handed_over_decided']), decided};
  return {cell: computed(() => differenceYen(cell.yen, handed)), decided};
}

// BS（FR-EXP-PLBS-010〜014・019・020）。keep は PL のいまの列の会社に残る額（純資産）、latest は最新の締めの記録（無ければ null）、
// incomplete は欠けた締めの記録の番号
function balanceSheet({terms, keep, latest, closedNow, incomplete, connections}) {
  const usable = terms && terms.complete !== false ? terms : null;
  const account = usable?.receivingAccount ?? null;
  const shares = unpaidSharesOf({latest, closedNow, incomplete, connections});
  const cells = {
    cash: account === 'company_account' ? blank('not_held', ['company_account'])
      : account === 'project_account' ? connectedCell(connections, 'cash', 'account_not_linked') : blank('unconnected', ['account_unentered']),
    receivable: connectedCell(connections, 'receivable', 'receipts_not_linked'),
    advance: connectedCell(connections, 'advance', 'advances_not_linked'),
    unpaidActual: connectedCell(connections, 'unpaidActual', 'payments_not_linked'),
    unpaidShares: shares.cell,
    keep,
  };
  const sections = BS_SECTIONS.map((s) => ({key: s.key, rows: s.rows.map((key) => ({key, cell: cells[key]}))}));
  // 説明のつかない差額: すべての行に額があり、最新の締めといまの材料が同じで（締めのあとに材料が変わったあいだは、未払の取り分は締めの額・純資産は
  // いまの額で基準が食い違う。決め直し前 not_reclosed）、欠けた締めの記録が無いときだけ（資産 − 負債 − 純資産）。
  // 出せないときは、止めている行の数を状態ごとに返し、行を省いて出さない
  const reasons = [...(latest && !closedNow ? ['not_reclosed'] : []), ...(incomplete.length ? ['incomplete_closing'] : [])];
  const blocking = sections.flatMap((s) => s.rows).filter((row) => row.cell.state !== 'amount');
  let difference;
  if (blocking.length || reasons.length) {
    const blockers = {};
    for (const row of blocking) blockers[row.cell.state] = (blockers[row.cell.state] ?? 0) + 1;
    difference = {state: 'blocked', yen: null, reasons, blockers};
  } else {
    const yenOf = (key) => sections.find((s) => s.key === key).rows.map((row) => row.cell.yen);
    difference = {...computed(() => differenceYen(sumShareYen(yenOf('asset')), sumShareYen(yenOf('liability')), ...yenOf('equity'))), blockers: {}};
  }
  return {account, sections, difference, decided: shares.decided};
}

// 案件の PL・BS の全部。
//   money: buildProjectMoney の値（remainder・amounts・close を使う。型「受託制作」でない案件は amounts が null で、PL・BS を出さない。FR-EXP-PLBS-001）
//   terms: いまの条件の版（termsVersionsFromRows の1つ。無ければ null。受け取る口座と版の番号を読む）
//   connections: つないだ材料（CONNECTION_KEYS。いまは受け口が渡さず、どれも未接続）
// columns は PL の列（最新の締めといまの材料が同じなら締めの列だけ、違えば締めといま、締めが無ければいま。FR-EXP-PLBS-006）。
// issues は欠けた締めの記録（incomplete_closing。行の数が記録の数と合わない。FR-EXP-PLBS-020）
export function projectPlBs({money, terms = null, connections = {}}) {
  if (!money) throw new Error('案件の PL・BS にはお金の1枚の値が要ります');
  const linked = readConnections(connections);
  const a = money.amounts;
  if (!a) return {heading: PROJECT_PLBS_HEADING, applicable: false, columns: [], flags: null, headline: null, pl: null, bs: null, issues: []};
  const r = money.remainder;
  const now = nowCells({a, r, terms});
  const latest = money.close?.latest ?? null;
  const closedNow = Boolean(latest) && money.close.state === 'closed';
  const incomplete = (money.close?.closings ?? []).filter((c) => c.complete === false).map((c) => c.closingNo);
  const closing = latest ? closingCells(latest, {terms, nowExternalFee: now.meta.externalFee ? now.externalFee : null}) : null;

  const flags = {prospective: Boolean(a.prospective), unchecked: Boolean(a.unchecked || a.contractStale)};
  const closingColumn = latest && {key: 'closing', closingNo: latest.closingNo, closedAt: latest.closedAt, current: closedNow};
  const columns = !latest ? [{key: 'now'}] : closedNow ? [closingColumn] : [closingColumn, {key: 'now'}];
  // 行を出すかどうか（制作委託費（外）・外へ払うフィー・プールは、当てはまる列があるときだけ）
  const shown = (key) => {
    if (key === 'commissionOutside') return now.meta.placement === 'outside' || closing?.meta.placement === 'outside';
    if (key === 'externalFee') return now.meta.externalFee;
    if (key === 'paidPool') return now.meta.pool || Boolean(closing?.meta.pool);
    return true;
  };
  const rows = PL_ROWS.filter((row) => shown(row.key)).map((row) => ({key: row.key, part: row.part, sub: Boolean(row.sub),
    cells: {now: now[row.key], ...(closing ? {closing: closing[row.key]} : {})}}));
  const headline = closedNow ? {column: 'closing', cell: closing.keep, closing: null}
    : {column: 'now', cell: now.keep, closing: latest ? {closingNo: latest.closingNo, cell: closing.keep} : null};
  return {
    heading: PROJECT_PLBS_HEADING, applicable: true, columns, flags, headline,
    issues: incomplete.length ? [{kind: 'incomplete_closing', closingNos: incomplete}] : [],
    // 超過（会社の行を「会社の負担」と読む）は列ごと。締めの列は締めの残金、いまの列はいまの取り分の額で決める
    pl: {over: {now: now.meta.over, closing: closing ? closing.meta.over : null}, placement: {now: now.meta.placement, closing: closing ? closing.meta.placement : null}, rows},
    bs: balanceSheet({terms, keep: now.keep, latest, closedNow, incomplete, connections: linked}),
  };
}
