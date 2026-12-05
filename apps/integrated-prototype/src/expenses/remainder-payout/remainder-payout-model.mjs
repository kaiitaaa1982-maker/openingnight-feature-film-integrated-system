// 渡す（個人へ払う残金の取り分を、経費の行として今の出金予定・支払に乗せる）の純関数。会社ルートの plans/2026-11-28-production-money-line.md の手順12、
// 代表の裁定 2026-11-28（brain の D-064 決定1。源泉と所得の区分は D-025・D-037 決定1 で「確定前」）。要件は docs/requirements/expenses/remainder-share.md の
// FR-EXP-REMAIN-035〜037・047〜052。表は移行 20261204T0608 の remainder_payouts（締めの記録の個人の行と経費の行の1対1の結び）。
// 渡したかは保存しない。結んだ経費の行・請求書の明細・会計の版・出金・取消から、読むたびに導く（要件の要確認13 の「出金から導く」）。
// 締め直し（次の締めの記録）のあとは、前の締めで渡した・出金予定の額と、いまの締めの額の過不足を出し、黙って消さない（要確認12 の仮置き: 引き継がず差を示す）。
// 額の足し引きは money-remainder.mjs の関数を呼ぶ（docs/rules/money.md の「同じ式は1か所の関数で」）。DB・時刻・環境変数を読まない（docs/rules/architecture.md）
import {unknownFieldErrors} from '../../core/request-fields.mjs';
import {differenceYen, sumShareYen} from '../project-money/money-remainder.mjs';
import {termsAccess} from '../remainder-terms/remainder-terms-model.mjs';

// 渡すの本文（POST …/remainder-payouts）と、取消の本文（POST …/remainder-payouts/cancel）の欄
export const PAYOUT_FIELDS = Object.freeze(['closingNo', 'lineSeq']);
export const CANCEL_FIELDS = Object.freeze(['closingNo', 'lineSeq', 'payoutNo']);
// 締めの個人の行の渡すの状態。todo 渡す前・unready 経費で整える（請求書の日付・費用区分・源泉をまだ入れていない）・withholding 源泉 確定前・
// scheduled 出金予定・partial 一部を出金・paid 渡した・blocked 前の締めでこの受け取り手へ渡した（出金予定の）分があり、差を決めるまで渡せない・
// mismatch 結んだ経費（置き換えの取消はその先）の税抜か支払先が締めの行と違う（置き換えで額か支払先が変わった。出金しても渡したと言わず、人が直すまで止める）
export const PAYOUT_STATES = Object.freeze(['todo', 'unready', 'withholding', 'scheduled', 'partial', 'paid', 'blocked', 'mismatch']);
// 渡せないわけ（当たったものをすべて返す）
export const PAYOUT_PROBLEMS = Object.freeze([
  'no_closing', // 締めの記録が無い
  'incomplete_closing', // 行の欠けた締めの記録がある（アプリを通さない書き込みでしか起きない）
  'not_latest', // 画面が見ていた締めが最新でない
  'reclose', // 締めたあとに材料（実費・予算書・条件・契約）が変わった。決め直してから渡す
  'no_line', // 締めの記録にその行が無い
  'not_person', // 個人の行でない・額が 0円（会社・プール・超過の負担の行は経費で払わない）
  'handed', // 生きている渡すが、もうある（2回渡せない）
  'earlier_payout', // 前の締めで、同じ受け取り手へ渡した（出金予定の）分がある
]);
// 取消できないわけ
export const CANCEL_PROBLEMS = Object.freeze(['no_payout', 'cancelled', 'paid']);
// 経費の行の費目の自由文（会計の費用区分は経費の側で人が選ぶ。ここでは決めない）
export const PAYOUT_CATEGORY = '残金の取り分';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isInt = (value, min) => Number.isSafeInteger(value) && value >= min;
const num = (value) => (value === null || value === undefined ? null : Number(value));

function readFields(raw, fields) {
  const errors = [];
  const src = isObject(raw) ? raw : {};
  if (!isObject(raw)) errors.push({field: '', message: '本文を JSON のオブジェクトで送ってください'});
  errors.push(...unknownFieldErrors(src, fields));
  const value = {};
  for (const field of fields) {
    if (!isInt(src[field], 1)) errors.push({field, message: '画面が見ていた番号を読めません。読み直してください'});
    else value[field] = src[field];
  }
  return {ok: errors.length === 0, value, errors};
}
// 渡すの本文を読む。返り値: {ok, value: {closingNo, lineSeq}, errors: [{field, message}]}
export const normalizePayoutInput = (raw) => readFields(raw, PAYOUT_FIELDS);
// 取消の本文を読む。返り値: {ok, value: {closingNo, lineSeq, payoutNo}, errors}
export const normalizeCancelInput = (raw) => readFields(raw, CANCEL_FIELDS);

// 渡す・取消を書けるのは、締めと同じく管理者の人のログインだけ（FR-EXP-REMAIN-034。AI の書き込みの許可の一覧に載せない）。読めるのはお金の1枚と同じ
export const payoutAccess = termsAccess;

// store の行（expenses-store の readRemainderPayoutRecords の値）から、経費の行ごとの事実を組み立てる。
// handedYen は渡した額（出金の額＋控除した源泉。取消の出金は負の額で入っているので足すだけ）。liveCount は取り消していない出金の数
export function expenseFactsFromRows({expenses = [], details = [], invoices = [], accounting = [], payments = [], voids = []} = {}) {
  const facts = new Map();
  for (const e of expenses) {
    facts.set(Number(e.id), {id: Number(e.id), partnerId: num(e.partner_id), workId: num(e.work_id), incurredOn: e.incurred_on, accountingMonth: e.accounting_month,
      exTaxYen: num(e.actual_ex_tax), taxYen: num(e.tax_amount), incTaxYen: num(e.actual_inc_tax), detailed: false, dueOn: null, accounting: null,
      payments: [], handedYen: 0, liveCount: 0, void: null});
  }
  for (const d of details) {
    const f = facts.get(Number(d.expense_id));
    if (f) f.detailed = true;
  }
  // 請求書の版・会計の版は版の昇順で並ぶので、最後の行が最新
  for (const v of invoices) { const f = facts.get(Number(v.expense_id)); if (f) f.dueOn = Number(v.active) === 1 ? v.due_on : null; }
  for (const a of accounting) {
    const f = facts.get(Number(a.expense_id));
    if (f) f.accounting = {versionNo: Number(a.version_no), active: Number(a.active) === 1, state: a.withholding_state, withholdingYen: num(a.withholding_yen)};
  }
  for (const p of payments) {
    const f = facts.get(Number(p.expense_id));
    if (f) f.payments.push({id: Number(p.id), paidOn: p.paid_on, amountYen: num(p.amount_yen), withheldYen: num(p.withheld_yen), reversesId: num(p.reverses_id)});
  }
  for (const f of facts.values()) {
    f.handedYen = sumShareYen(f.payments.flatMap((p) => [p.amountYen, p.withheldYen ?? 0]));
    const reversed = new Set(f.payments.map((p) => p.reversesId).filter((id) => id !== null));
    f.liveCount = f.payments.filter((p) => p.reversesId === null && !reversed.has(p.id)).length;
  }
  for (const v of voids) {
    const f = facts.get(Number(v.expense_id));
    if (f) f.void = {voidedOn: v.voided_on, replacementId: num(v.replacement_expense_id)};
  }
  return facts;
}

// 結んだ経費の、いまの経費（置き換えの取消をたどった先）と、たどった経費の ID の並び（chain）。
// DB のトリガー remainder_payouts_live・_expense と同じ読み: 結んだ経費から置き換えの取消をたどった鎖に、置き換えなしの取消が1つでもあれば dead
// （渡すは生きていない。同じ行にまた渡せる）。取消は経費ごとに1つなので鎖は1本の列。鎖の途中の経費が読めない（missing）・輪になった記録（同じ経費に戻る）は、
// 生きているとみていまの経費を持たない（渡したと決めつけず、2回目の渡すも出さない。トリガーも置き換えなしの取消が無ければ生きているとみる）
export function currentExpense(facts, expenseId) {
  const chain = [];
  const seen = new Set();
  let id = expenseId;
  while (!seen.has(id)) {
    seen.add(id);
    chain.push(id);
    const f = facts.get(id);
    if (!f) return {dead: false, missing: true, fact: null, chain};
    if (!f.void) return {dead: false, missing: false, fact: f, chain};
    if (f.void.replacementId === null) return {dead: true, missing: false, fact: f, chain};
    id = f.void.replacementId;
  }
  return {dead: false, missing: true, fact: null, chain};
}

// いまの経費が締めの行に合うか（税抜が行の額・支払先が行の受け取り手。渡すで起こした経費は DB が合わせるが、経費の側の取消と置き換えで額か支払先が変わりうる）
const matchesLine = (fact, line) => fact.exTaxYen === line.yen && fact.partnerId === line.partnerId;

// いまの経費の事実から、渡すの状態（PAYOUT_STATES の todo・blocked 以外）。経費の行が読めなければ unready に倒す（渡したと決めつけない）。
// line（締めの行）を渡すと、いまの経費の税抜か支払先が行と違えば、出金の額によらず mismatch（FR-EXP-REMAIN-049）
export function payoutStateOf(fact, line = null) {
  if (fact && line && !matchesLine(fact, line)) return 'mismatch';
  if (!fact || !fact.detailed || !fact.accounting || !fact.accounting.active) return 'unready';
  if (fact.accounting.state !== 'confirmed') return 'withholding';
  if (Number.isSafeInteger(fact.incTaxYen) && fact.handedYen >= fact.incTaxYen && fact.incTaxYen > 0) return 'paid';
  return fact.handedYen > 0 ? 'partial' : 'scheduled';
}

// 渡すの結びの並び（store の行を数にしたもの）
export function payoutsFromRows(rows = []) {
  return rows.map((p) => ({closingNo: Number(p.closing_no), lineSeq: Number(p.line_seq), payoutNo: Number(p.payout_no), expenseId: Number(p.expense_id),
    createdBy: Number(p.created_by), createdAt: p.created_at}));
}

// 結び1つの読み方（いまの経費・生きているか・状態・渡した額・出金予定日・まだ出していない額）。line は結んだ締めの行（無ければ額と支払先を照らさない）
function payoutView(payout, facts, line = null) {
  const current = currentExpense(facts, payout.expenseId);
  const fact = current.fact;
  const live = !current.dead;
  const state = live ? payoutStateOf(fact, line) : null;
  const handedYen = fact ? fact.handedYen : 0;
  const incTaxYen = fact?.incTaxYen ?? null;
  return {...payout, live, state, currentExpenseId: fact?.id ?? null, detailed: Boolean(fact?.detailed), dueOn: fact?.dueOn ?? null, handedYen, incTaxYen,
    liveCount: fact?.liveCount ?? 0, pendingYen: live && Number.isSafeInteger(incTaxYen) && incTaxYen > handedYen ? differenceYen(incTaxYen, handedYen) : 0};
}

// お金の1枚の「渡す」の節（FR-EXP-REMAIN-035・036・049・050）。
//   closings: remainder-close-model の closingsFromRows の値（全部の締めの記録。行つき）
//   closeState: お金の1枚の締めの状態（none・closed・changed。remainder-close-model の closeView の state）
//   payouts: payoutsFromRows の値、facts: expenseFactsFromRows の値、partnerNames: 取引先の ID → 名前（画面に出す受け取り手の名前。無ければ null）
// 返り値: state（none 締めが無い・open 渡すがある）、closingNo（いまの締め）、lines（いまの締めの個人の行ごとの状態）、pool（プールの行。渡し方は未決）、
// earlier（前の締めで渡した・出金予定の受け取り手ごとの過不足）、progress（渡した行の数 / 個人の行の数）、complete（渡し終わった）、step（鎖の「渡す」の段）、
// bs（案件の BS の渡した額。記録が無ければ null。前の締めの渡すが生きているあいだは unresolved）
export function handView({closings = [], closeState = 'none', payouts = [], facts = new Map(), partnerNames = new Map()} = {}) {
  const nameOf = (partnerId) => (partnerId === null ? null : partnerNames.get(partnerId) ?? null);
  const latest = [...closings].reverse().find((c) => c.complete) ?? null;
  const incomplete = closings.filter((c) => !c.complete).map((c) => c.closingNo);
  if (!latest) {
    return {state: 'none', closingNo: null, closeState, incomplete, lines: [], pool: [], earlier: [], progress: {done: 0, total: 0}, complete: false,
      step: 'todo', bs: null};
  }
  const lineOf = new Map(closings.flatMap((c) => c.lines.map((l) => [`${c.closingNo}:${l.seq}`, l])));
  const views = payouts.map((p) => payoutView(p, facts, lineOf.get(`${p.closingNo}:${p.lineSeq}`) ?? null));
  // 前の締めの、生きている渡す（受け取り手ごと）
  const earlierLive = views.filter((v) => v.closingNo < latest.closingNo && v.live);
  // 払う行は残金の締めの個人の行だけ（超過の締めの個人・発注元の行は負担で、払う行でない）
  const over = !(Number.isSafeInteger(latest.remainderYen) && latest.remainderYen >= 0);
  const persons = over ? [] : latest.lines.filter((l) => l.kind === 'person' && Number.isSafeInteger(l.yen) && l.yen > 0);
  const decidedOf = (partnerId) => sumShareYen(persons.filter((l) => l.partnerId === partnerId).map((l) => l.yen));
  const earlierPartners = [...new Set(earlierLive.map((v) => lineOf.get(`${v.closingNo}:${v.lineSeq}`)?.partnerId ?? null))];
  const earlier = earlierPartners.map((partnerId) => {
    const own = earlierLive.filter((v) => (lineOf.get(`${v.closingNo}:${v.lineSeq}`)?.partnerId ?? null) === partnerId);
    const handedYen = sumShareYen(own.map((v) => v.handedYen));
    const pendingYen = sumShareYen(own.map((v) => v.pendingYen));
    const decidedYen = partnerId === null ? 0 : decidedOf(partnerId);
    const diffYen = differenceYen(decidedYen, handedYen, pendingYen);
    const kind = handedYen > decidedYen ? 'over_paid' : diffYen < 0 ? 'over_scheduled' : diffYen > 0 ? 'short' : 'even';
    return {partnerId, partnerName: nameOf(partnerId), closingNos: [...new Set(own.map((v) => v.closingNo))], handedYen, pendingYen, decidedYen, diffYen, kind,
      payouts: own.map((v) => ({closingNo: v.closingNo, lineSeq: v.lineSeq, payoutNo: v.payoutNo, expenseId: v.currentExpenseId, state: v.state,
        handedYen: v.handedYen, pendingYen: v.pendingYen, dueOn: v.dueOn, cancellable: v.liveCount === 0 && v.handedYen === 0}))};
  });
  const blockedPartners = new Set(earlier.map((e) => e.partnerId));
  const lines = persons.map((l) => {
    const own = views.filter((v) => v.closingNo === latest.closingNo && v.lineSeq === l.seq);
    const live = own.find((v) => v.live) ?? null;
    const base = {closingNo: latest.closingNo, lineSeq: l.seq, destinationSeq: l.destinationSeq, partnerId: l.partnerId, partnerName: nameOf(l.partnerId), role: l.role, legalForm: l.legalForm, yen: l.yen,
      nextPayoutNo: own.reduce((max, v) => Math.max(max, v.payoutNo), 0) + 1, withholding: 'pending'};
    if (live) {
      return {...base, state: live.state, payoutNo: live.payoutNo, expenseId: live.currentExpenseId, handedYen: live.handedYen, pendingYen: live.pendingYen,
        dueOn: live.dueOn, cancellable: live.liveCount === 0 && live.handedYen === 0};
    }
    return {...base, state: blockedPartners.has(l.partnerId) ? 'blocked' : 'todo', payoutNo: null, expenseId: null, handedYen: 0, pendingYen: 0, dueOn: null,
      cancellable: false};
  });
  const pool = (over ? [] : latest.lines.filter((l) => l.kind === 'pool')).map((l) => ({seq: l.seq, yen: l.yen, poolHolding: l.poolHolding, poolTarget: l.poolTarget,
    poolWorkId: l.poolWorkId}));
  const done = lines.filter((l) => l.state === 'paid').length;
  // 渡し終わった: いまの締めといまの材料が同じで、残る行が会社の行と渡した個人の行だけ（プールの渡し方・超過を個人や発注元が負う分の受け取り方は未決なので、
  // あれば渡し終わらない）で、前の締めの差も無い
  const unsettled = latest.lines.filter((l) => l.kind !== 'company' && !(l.kind === 'person' && !over));
  const complete = closeState === 'closed' && !incomplete.length && done === lines.length && !unsettled.length && !earlier.length;
  // 結んだ経費の額か支払先が締めの行と違う行（置き換えで変わった）は、人が直すまで止める
  const mismatched = lines.some((l) => l.state === 'mismatch');
  const step = earlier.length || mismatched ? 'stop' : complete ? 'done' : 'todo';
  // 案件の BS へ渡す渡した額（FR-EXP-PLBS-013・019・021）。いまの締めに結びが1つも無ければ記録なし（null。0 を渡さない取り決め）。
  // 前の締めの渡すが生きている（reclose）・結んだ経費が行と合わない（mismatch）あいだは、受け取り手ごとの過不足と食い違いを足し引きで隠さないよう
  // unresolved にし、理由（reasons）を添える
  const ownViews = views.filter((v) => v.closingNo === latest.closingNo);
  const reasons = [...(earlier.length ? ['reclose'] : []), ...(mismatched ? ['mismatch'] : [])];
  const bs = reasons.length ? {yen: null, unresolved: true, reasons}
    : ownViews.length ? {yen: sumShareYen(ownViews.map((v) => v.handedYen)), unresolved: false} : null;
  return {state: 'open', closingNo: latest.closingNo, closeState, incomplete, lines, pool, earlier, progress: {done, total: lines.length}, complete, step, bs};
}

// 渡せないわけ（FR-EXP-REMAIN-047・050・052。当たったものをすべて返す）。hand は handView の値、input は normalizePayoutInput の value
export function payoutProblems({hand, input}) {
  if (!hand || hand.state === 'none') return [{kind: 'no_closing'}];
  const out = [];
  if (hand.incomplete.length) out.push({kind: 'incomplete_closing', closingNos: hand.incomplete});
  if (input.closingNo !== hand.closingNo) { out.push({kind: 'not_latest', closingNo: hand.closingNo}); return out; }
  if (hand.closeState !== 'closed') out.push({kind: 'reclose'});
  const line = hand.lines.find((l) => l.lineSeq === input.lineSeq) ?? null;
  if (!line) {
    out.push({kind: hand.pool.some((p) => p.seq === input.lineSeq) ? 'not_person' : 'no_line', lineSeq: input.lineSeq});
    return out;
  }
  if (line.state === 'blocked') {
    const e = hand.earlier.find((x) => x.partnerId === line.partnerId);
    out.push({kind: 'earlier_payout', lineSeq: line.lineSeq, closingNos: e.closingNos, handedYen: e.handedYen, pendingYen: e.pendingYen, decidedYen: e.decidedYen,
      diffYen: e.diffYen, diffKind: e.kind});
  } else if (line.state !== 'todo') out.push({kind: 'handed', lineSeq: line.lineSeq, payoutNo: line.payoutNo, state: line.state});
  return out;
}

// 渡すで起こす経費の行の値（FR-EXP-REMAIN-048）。line は handView の lines の1つ、today は日本時間の日付（YYYY-MM-DD。受け口が渡す）、id は経費の次の ID。
// 作品は付けず（案件の取り分）、支払先は行の受け取り手、税抜は行の額。消費税は足さない（作り手への支払に消費税を足すかは契約ごとで、既定は未確認・
// 確かめるまで足さない。brain の D-036 の Q16）。請求書の日付・費用区分・税区分・源泉の区分は経費の側で人が入れる（源泉と所得の区分は確定前。推測で埋めない）
export function payoutExpense({line, today, id}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today ?? '')) throw new Error('渡す日を YYYY-MM-DD で渡します');
  if (!Number.isSafeInteger(line?.yen) || line.yen <= 0) throw new Error('渡す額が整数の円ではありません');
  return {id, workId: null, partnerId: line.partnerId, incurredOn: today, accountingMonth: today.slice(0, 7), category: PAYOUT_CATEGORY,
    description: `${PAYOUT_CATEGORY}（締め${line.closingNo}）`, exTaxYen: line.yen, taxYen: 0, incTaxYen: line.yen};
}

// 取消できないわけ（FR-EXP-REMAIN-051）と、取り消す結び。いまの締めの行・前の締めの結びのどちらも取り消せる。出金が残っていれば取り消さない
// （経費の出金の取消を先にする。DB の expense_void_paid も断る）。返り値: {problems, payout}
export function cancelTarget({payouts = [], facts = new Map(), input}) {
  const payout = payouts.find((p) => p.closingNo === input.closingNo && p.lineSeq === input.lineSeq && p.payoutNo === input.payoutNo) ?? null;
  if (!payout) return {problems: [{kind: 'no_payout'}], payout: null};
  const view = payoutView(payout, facts);
  if (!view.live) return {problems: [{kind: 'cancelled'}], payout: view};
  if (view.liveCount > 0 || view.handedYen !== 0) return {problems: [{kind: 'paid', handedYen: view.handedYen}], payout: view};
  return {problems: [], payout: view};
}
