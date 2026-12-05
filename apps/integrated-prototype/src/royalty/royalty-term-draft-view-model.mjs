// ロイヤリティの条件版の下書きの画面（一覧と承認の画面。段 B2）の論理（純関数。React・DB・受け口に触れない）。
// 会社ルートの plans/2026-11-23-deal-terms-language.md の「段 B2 の作り」。要件 docs/requirements/settlement/royalty-deal.md の FR-SETL-DEAL-028。
// - 一覧の行（契約・権利者・効く月・要確認の数・足した日）
// - 条件の表の行（欄・1回目・2回目・値・条項）。値は一致した欄なら読むだけの文字、割れた欄・読めない欄なら入力のセルの種類
// - 入力のセル → 承認と予行の本文（values・reason・unsupportedHandled。承認の受け口の欄だけ）
// - 承認できるまでに残っている物（値 n・書けない条件の扱い・版の理由）と、受け口の誤りを欄のそばに置く振り分け
// - 予行の表の行（月・売上・いまの版・この版・差）。額は受け口が返した値をそのまま並べ、ここでは計算しない
import {DRAFT_FIELDS, CLAUSE_FIELD, NOT_NULLABLE_FIELDS, APPROVE_FIELDS} from './royalty-term-draft-fields.mjs';
import {ROYALTY_DEAL_FIELDS} from './royalty-deal-fields.mjs';
import {CALC_METHODS, BASE_KINDS, TARGET_CHANNELS, rateText} from './royalty-model.mjs';
import {labelOf} from '../ui/labels.mjs';
import {int} from '../ui/format.mjs';

export const DRAFT_STATE_LABELS = Object.freeze({pending: '判定待ち', approved: '承認', returned: '差し戻し', all: 'すべて'});
export const DRAFT_STATE_FILTERS = Object.freeze(['pending', 'approved', 'returned', 'all']);
export const READ_LABELS = Object.freeze({first: '1回目', second: '2回目'});

// 表の「欄」の列の短い名前（1〜4字を目安）と、読み上げ・誤りの文に使う名前
export const SHORT_LABELS = Object.freeze({
  effectiveFrom: '効く月', 'terms.calcMethod': '計算', 'terms.baseKind': '基礎', 'terms.rate': '料率', 'terms.windowFeeRate': '窓口手数料',
  'terms.fixedAmount': '定額', 'terms.advance': '前払金', 'terms.minPayment': '下限', 'terms.channels': '流通', 'terms.expenseCategories': '控除',
  [CLAUSE_FIELD]: '根拠の条項',
});
export const fieldLabel = (field) => (field === CLAUSE_FIELD ? '根拠の条項' : ROYALTY_DEAL_FIELDS[field] ?? field);
const FIELD_KEYS = Object.keys(DRAFT_FIELDS);
const NOT_NULLABLE = new Set(NOT_NULLABLE_FIELDS);
// 書いていなくても表に出す欄（契約の条件として毎回見る欄）
const ALWAYS_SHOWN = new Set(['effectiveFrom', 'terms.calcMethod', 'terms.advance', 'terms.minPayment', 'terms.channels', CLAUSE_FIELD]);

// ---------- 値の表示（受け口の値は条件版の入力の形。率は bp、額は円） ----------

const yenText = (value) => `${int(value)}円`;
export function valueText(field, value) {
  const kind = DRAFT_FIELDS[field]?.kind;
  if (kind === 'channels') return Array.isArray(value) && value.length ? value.map((v) => labelOf('royaltyChannel', v)).join('・') : 'すべて';
  if (kind === 'categories') return Array.isArray(value) && value.length ? value.join('・') : 'なし';
  if (value === null || value === undefined) return 'なし';
  if (kind === 'calcMethod') return labelOf('royaltyCalcMethod', value);
  if (kind === 'baseKind') return labelOf('royaltyBaseKind', value);
  if (kind === 'rate') return rateText(value);
  if (kind === 'yen') return yenText(value);
  return String(value);
}

// 条件書（royalty-deal/1）の欄の原文と条項・ページ。書いていなければ null
function cited(deal, field) {
  if (!deal || field === CLAUSE_FIELD) return null;
  const [first, second] = field.split('.');
  const entry = second ? deal.terms?.[second] : deal[first];
  return entry ? {value: entry.value, clause: entry.clause ?? null, page: entry.page ?? null} : null;
}
const unreadOf = (deal, field) => (deal?.unread ?? []).find((entry) => entry.field === field) ?? null;
const citedText = (field, value) => {
  const kind = DRAFT_FIELDS[field]?.kind;
  if (kind === 'channels') return valueText(field, value);
  if (kind === 'calcMethod' || kind === 'baseKind') return valueText(field, value);
  return Array.isArray(value) ? value.join('・') : String(value);
};

// 1回目・2回目の列の文字。読めなかった欄は「読めず」、書いていない欄は「—」、書いた欄は契約書の表記（原文）
function readCell(deal, field, side) {
  if (field === CLAUSE_FIELD) {
    if (side?.state === 'unread') return {text: '読めず', muted: true};
    return side ? {text: String(side.value ?? '—'), muted: side.value == null} : {text: '同じ', muted: true};
  }
  if (unreadOf(deal, field)) return {text: '読めず', muted: true};
  const entry = cited(deal, field);
  return entry ? {text: citedText(field, entry.value), muted: false} : {text: '—', muted: true};
}

// ---------- 入力のセル ----------

// 入力のセルの種類: month（月を選ぶ）・select（候補から選ぶ）・text（契約書の表記のまま打つ）・channels（流通を選ぶ）
export function inputSpec(field) {
  const kind = DRAFT_FIELDS[field].kind;
  const nullable = !NOT_NULLABLE.has(field);
  if (kind === 'month') return {type: 'month', nullable};
  if (kind === 'calcMethod') return {type: 'select', nullable, options: CALC_METHODS.map((value) => ({value, label: labelOf('royaltyCalcMethod', value)}))};
  if (kind === 'baseKind') return {type: 'select', nullable, options: BASE_KINDS.map((value) => ({value, label: labelOf('royaltyBaseKind', value)}))};
  if (kind === 'channels') return {type: 'channels', nullable, noneLabel: 'すべて', options: TARGET_CHANNELS.map((value) => ({value, label: labelOf('royaltyChannel', value)}))};
  // 率・額・費目・条項は契約書と同じ表記の文字（読み取りは受け口が承認と同じ関数で行う。丸めない）
  return {type: 'text', nullable, noneLabel: 'なし', multiline: kind === 'clause'};
}
export const emptyCell = () => ({text: '', none: false, list: []});
// 費目は「、」「,」か改行で分けた名前の並び（名前の中の「・」は分けない）
const splitCategories = (text) => String(text ?? '').split(/[、,，\n]/).map((name) => name.trim()).filter(Boolean);

// セル1つ → 送る値。undefined はまだ入れていない（本文に載せない）。none は「なし」（null）
export function cellValue(field, cell = emptyCell()) {
  const spec = inputSpec(field);
  if (cell.none && spec.nullable) return null;
  if (spec.type === 'channels') return cell.list?.length ? TARGET_CHANNELS.filter((value) => cell.list.includes(value)) : undefined;
  if (DRAFT_FIELDS[field].kind === 'categories') {
    const names = splitCategories(cell.text);
    return names.length ? names : undefined;
  }
  const text = String(cell.text ?? '').trim();
  return text ? text : undefined;
}

// 承認と予行の本文。values は人が埋めた欄だけ、理由は書いたときだけ、書けない条件の扱いは選んだときだけ
export function approveBody({pending = [], cells = {}, reason = '', unsupportedHandled = false}) {
  const values = {};
  for (const field of pending) {
    const value = cellValue(field, cells[field]);
    if (value !== undefined) values[field] = value;
  }
  const body = {values};
  if (String(reason ?? '').trim()) body.reason = String(reason).trim();
  if (unsupportedHandled) body.unsupportedHandled = true;
  return body;
}
export const APPROVE_BODY_FIELDS = APPROVE_FIELDS;

// 承認できるまでに残っている物（ボタンの隣に出す）。空なら承認できる
// errorCount は予行の受け口が返した値の誤りの数（直すまで承認しても断られる）
// preview はいまの値の予行の状態（ready・loading・failed）。値がそろっていないときは ready を渡す
export function remaining({pending = [], cells = {}, unsupportedCount = 0, unsupportedHandled = false, reasonRequired = false, reason = '', errorCount = 0, preview = 'ready'}) {
  const left = [];
  const empty = pending.filter((field) => cellValue(field, cells[field]) === undefined).length;
  if (empty) left.push(`値 ${empty}`);
  if (errorCount) left.push(`値の誤り ${errorCount}`);
  else if (preview === 'failed') left.push('予行の誤り');
  if (preview === 'loading') left.push('予行の結果');
  if (unsupportedCount && !unsupportedHandled) left.push('書けない条件の扱い');
  if (reasonRequired && !String(reason ?? '').trim()) left.push('版の理由');
  return left;
}
// 予行を頼めるか（人が埋める値がそろった）
export const valuesComplete = ({pending = [], cells = {}}) => pending.every((field) => cellValue(field, cells[field]) !== undefined);

// ---------- 要確認と表の行 ----------

// 割れた欄（片方だけ読めなかった欄を含む）・読めない欄（2回とも読めなかった欄）・書けない条件の数
export function needCounts(draft) {
  const split = draft?.split?.length ?? 0;
  const unreadBoth = (draft?.needsPerson?.unread ?? []).filter((entry) => !(draft.split ?? []).some((s) => s.field === entry.field)).length;
  const unsupported = draft?.needsPerson?.unsupported?.length ?? 0;
  return {split, unread: unreadBoth, unsupported, total: split + unreadBoth + unsupported};
}

const clauseKey = (c) => `${c.clause}|${c.page}`;
function clausesOf(deals, field, split) {
  const list = [];
  const push = (entry) => { if (entry?.clause && entry.page && !list.some((c) => clauseKey(c) === clauseKey(entry))) list.push({clause: entry.clause, page: entry.page}); };
  if (split) { push(split.first); push(split.second); }
  for (const deal of deals) push(cited(deal, field));
  return list;
}

// 条件の表の行。detail は GET /api/royalty/term-drafts/:draftId の応答の draft（reads を含む）
export function conditionRows(draft) {
  const deals = [draft?.reads?.first?.deal, draft?.reads?.second?.deal];
  const pending = new Set(draft?.pending ?? []);
  const rows = [];
  for (const field of FIELD_KEYS) {
    const split = (draft.split ?? []).find((entry) => entry.field === field) ?? null;
    const unread = (draft.needsPerson?.unread ?? []).find((entry) => entry.field === field) ?? null;
    const isCited = deals.some((deal) => cited(deal, field) || unreadOf(deal, field));
    const agreed = Object.hasOwn(draft.agreed ?? {}, field);
    if (!pending.has(field) && !isCited && !ALWAYS_SHOWN.has(field)) continue;
    const state = pending.has(field) ? (split ? 'split' : 'unread') : 'agreed';
    const note = state === 'split' ? '割れた' : state === 'unread' ? (unread?.reads ?? []).map((r) => r.reason).join('／') : null;
    rows.push({
      field, label: SHORT_LABELS[field], name: fieldLabel(field), state, note,
      first: readCell(deals[0], field, field === CLAUSE_FIELD ? split?.first ?? null : null),
      second: readCell(deals[1], field, field === CLAUSE_FIELD ? split?.second ?? null : null),
      value: state === 'agreed' && agreed ? valueText(field, draft.agreed[field]) : null,
      input: state === 'agreed' ? null : inputSpec(field),
      clauses: field === CLAUSE_FIELD ? [] : clausesOf(deals, field, split),
    });
  }
  return rows;
}

// 書けない条件の行（条項・頁と要約。どちらの読みにあったか）
export const unsupportedRows = (draft) => (draft?.needsPerson?.unsupported ?? []).map((entry, index) => ({
  n: index + 1, summary: entry.summary, clause: entry.clause, page: entry.page, reads: (entry.reads ?? []).map((read) => READ_LABELS[read]).join('・'),
}));

// 受け口の誤り（details.errors の {field, message}）を置き場ごとに分ける。
// values.<欄>（人が埋めた欄）と <欄>（2回の読みで一致した欄）はその行のそば、reason は版の理由、unsupportedHandled は書けない条件のそば
export function placeErrors(errors = []) {
  const placed = {fields: {}, reason: [], unsupported: [], general: []};
  const put = (list, message) => { if (!list.includes(message)) list.push(message); };
  for (const error of errors ?? []) {
    const message = error?.message;
    if (!message) continue;
    const raw = String(error.field ?? '');
    const field = raw.startsWith('values.') ? raw.slice('values.'.length) : raw;
    if (Object.hasOwn(DRAFT_FIELDS, field)) put(placed.fields[field] ||= [], message);
    else if (raw === 'reason') put(placed.reason, message);
    else if (raw === 'unsupportedHandled') put(placed.unsupported, message);
    else put(placed.general, message);
  }
  return placed;
}
// api-client の ApiError から誤りの一覧と差し戻しの道
export function errorDetails(error) {
  const details = error?.details;
  const list = Array.isArray(details?.errors) ? details.errors : Array.isArray(details) ? details : [];
  return {errors: list, mustReturn: Boolean(details?.mustReturn)};
}

// ---------- 予行・判定・一覧 ----------

// 予行の表（架空の売上の型の12か月）。額は受け口の値のまま。額が出ない月は null（画面は「—」）
export function previewRows(preview) {
  const sample = preview?.sample;
  if (!sample) return null;
  const amount = (side) => (side && Number.isSafeInteger(side.royaltyYen) ? side.royaltyYen : null);
  return {
    months: sample.months.map((m, index) => ({n: index + 1, month: m.month, salesYen: m.after?.salesYen ?? m.before?.salesYen ?? null,
      beforeYen: amount(m.before), afterYen: amount(m.after), diffYen: Number.isSafeInteger(m.diffYen) ? m.diffYen : null})),
    totals: sample.totals, monthsCount: sample.months.length,
  };
}
export const signedText = (value) => (value === null || value === undefined ? '—' : `${value > 0 ? '+' : ''}${int(value)}`);

// 承認で人が埋めた値（判定の filled。送ったときの表記のまま）の表示。候補から選んだ値（計算の方法・基礎・流通）は名前に、null は「なし」（流通は「すべて」）
export function filledText(field, raw) {
  if (raw === undefined) return '—';
  const kind = DRAFT_FIELDS[field]?.kind;
  if (raw === null || ['calcMethod', 'baseKind', 'channels'].includes(kind)) return valueText(field, raw);
  return Array.isArray(raw) ? raw.join('・') : String(raw);
}

export function decisionView(decision) {
  if (!decision) return null;
  return {label: DRAFT_STATE_LABELS[decision.decision] ?? decision.decision, reason: decision.reason ?? null, who: decision.decidedByName ?? null,
    at: decision.decidedAt ?? null, versionNo: decision.versionNo ?? null, unsupportedHandled: Boolean(decision.unsupportedHandled), filled: decision.filled ?? {}};
}

// 一覧の行（GET /api/royalty/term-drafts の drafts）。効く月は一致したときだけ、割れていれば「—」
export const listRows = (drafts = []) => drafts.map((draft) => ({
  id: draft.id, agreement: [draft.agreement?.code, draft.agreement?.title].filter(Boolean).join(' '), holder: draft.agreement?.holderName ?? '—',
  effectiveFrom: draft.agreed?.effectiveFrom ?? '—', needs: needCounts(draft).total, state: DRAFT_STATE_LABELS[draft.state] ?? draft.state, createdAt: draft.createdAt,
}));

// 見る画面に渡す原本（条項の頁から開くときは startPage）。原本が無ければ null
export function sourceItem(source, page = null) {
  if (!source) return null;
  return {id: source.id, fileName: source.fileName, byteLength: source.byteLength, mediaType: source.mediaType, contentPath: source.contentPath,
    downloadHref: `/api${source.contentPath}?download=1`, startPage: Number.isSafeInteger(page) && page > 0 ? page : null};
}
