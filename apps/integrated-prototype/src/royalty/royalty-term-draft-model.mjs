// ロイヤリティの条件版の下書き（2回の読みの突き合わせ）と、人の承認の入力の読み取り（純関数。DB に触れない）。
// 会社ルートの plans/2026-11-23-deal-terms-language.md の「段 B1 の作り」。要件 docs/requirements/settlement/royalty-deal.md の FR-SETL-DEAL-017〜。
// - 下書き: 条件書（royalty-deal/1）の独立した2回の読みを、それぞれ条件版を足す受け口の入力の形（normalizeTermInput の形。率は bp、額は円）にして欄ごとに比べる。
//   一致した欄だけを下書きの値にし、割れた欄（違う値・片方だけにある・片方が unread）は値を入れず、場所と2つの読みを残す。
//   unread と unsupported は2回の読みの和を「人が見る」に残す。どちらかの読みに形の誤り（problems）があれば何も書かない（受け口が 422）
// - 承認: 人が、割れた欄と読めなかった欄の値を、条件書と同じ表記の文字で埋める。読み取りは段 A と同じ（率は readRate〈percentToBps〉、額は readYen〈parseYen〉）で、丸めない。
//   一致した欄は直させない（違うなら差し戻す）。埋めたあとの組み合わせを条件書と同じ決まり（termRules）で見て、normalizeTermInput に通し、
//   前の版より後の月か・2版目からの理由（termAppendErrors）を確かめ直す。書けない条件（unsupported）があれば、版の外で扱うと明示しないと承認できない
import {ROYALTY_DEAL_FIELDS, ROYALTY_DEAL_LANGUAGE_ID} from './royalty-deal-language.mjs';
import {CLAUSE_FIELD, DRAFT_FIELDS, NOT_NULLABLE_FIELDS, APPROVE_FIELDS} from './royalty-term-draft-fields.mjs';
import {checkRoyaltyDeal, dealAgainstAgreement, clauseReferenceOf, readRate, readYen, termRules} from './royalty-deal-model.mjs';
import {normalizeTermInput, isMonth, CALC_METHODS, BASE_KINDS, TARGET_CHANNELS} from './royalty-model.mjs';
import {termAppendErrors} from './term-append-model.mjs';
import {unknownFieldErrors} from '../core/request-fields.mjs';
import {pathText, valueText} from '../languages/language-problems-model.mjs';

export const MAX_MODEL_LENGTH = 100;
export const MAX_REASON_LENGTH = 1000;
export {CLAUSE_FIELD, DRAFT_FIELDS, NOT_NULLABLE_FIELDS, APPROVE_FIELDS};
const FIELD_KEYS = Object.keys(DRAFT_FIELDS);
const labelOf = (field) => (field === CLAUSE_FIELD ? '根拠の条項' : ROYALTY_DEAL_FIELDS[field]);
const fieldPath = (field) => (field === CLAUSE_FIELD ? null : pathText(field.split('.')));
const NOT_NULLABLE = new Set(NOT_NULLABLE_FIELDS);
const INPUT_TO_FIELD = Object.freeze(Object.fromEntries(Object.entries(DRAFT_FIELDS).map(([field, spec]) => [spec.input, field])));

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const channelOrder = (list) => [...new Set(list)].sort((a, b) => TARGET_CHANNELS.indexOf(a) - TARGET_CHANNELS.indexOf(b));
const categoryOrder = (list) => [...new Set(list.map((value) => String(value).trim()))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// モデルの名前が同じか（前後の空白と大文字・小文字の違いは同じとみる。DB のトリガーと同じ見方。撮影の結果の2回の読みと同じ）
export const sameModel = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

// 欄の並びを揃えた JSON の文字（2つの条件書が同じ中身かを比べる）
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

// 経路の印 → 下書きの表の created_via
export function viaOf(identity) {
  if (identity?.auth_kind === 'person') return 'person';
  if (identity?.via === 'service_token' || identity?.auth_kind === 'service_token') return 'service_token';
  return 'unmarked';
}

// ---------- 下書きを足す本文 ----------

const DRAFT_BODY_FIELDS = Object.freeze(['first', 'second', 'sourceDocumentId']);
const READ_FIELDS = Object.freeze(['model', 'deal']);
const positiveId = (value) => ((typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)))
  && Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null);

// 本文: {first: {model, deal}, second: {model, deal}, sourceDocumentId?}。deal は条件書そのもの（確かめるのは checkDraftReads）。
// 返り値 {ok, errors: [{field, message}], value: {first, second, sourceDocumentId}}。2つのモデルの名前が同じなら誤り
export function normalizeDraftInput(raw) {
  const errors = [];
  if (!isObject(raw)) return {ok: false, errors: [{field: null, message: '本文は {first: {model, deal}, second: {model, deal}} の形の JSON で送ってください'}], value: null};
  errors.push(...unknownFieldErrors(raw, DRAFT_BODY_FIELDS));
  const read = (name) => {
    const src = raw[name];
    if (!isObject(src)) {
      errors.push({field: name, message: `${name === 'first' ? '1回目' : '2回目'}の読み（{model, deal}）がありません。2回の読みが要ります`});
      return null;
    }
    errors.push(...unknownFieldErrors(src, READ_FIELDS, {field: name}));
    const model = typeof src.model === 'string' ? src.model.trim() : '';
    if (!model || model.length > MAX_MODEL_LENGTH) errors.push({field: `${name}.model`, message: `読んだモデルの名前を1〜${MAX_MODEL_LENGTH}字で入れてください`});
    if (!isObject(src.deal)) errors.push({field: `${name}.deal`, message: `読んだ条件書（${ROYALTY_DEAL_LANGUAGE_ID} の JSON のオブジェクト）を入れてください`});
    return {model, deal: src.deal};
  };
  const first = read('first');
  const second = read('second');
  if (first?.model && second?.model && sameModel(first.model, second.model)) {
    errors.push({field: 'second.model', message: '2回目は1回目と別のモデルで読んでください（同じモデルの2回の読みは独立した読みではありません）'});
  }
  if (isObject(first?.deal) && isObject(second?.deal) && canonicalJson(first.deal) === canonicalJson(second.deal)) {
    errors.push({field: 'second.deal', message: '2つの条件書が同じ中身です（欄の並びを揃えると同じ JSON）。1回目の写しは独立した読みではないので、別のモデルで1回目を見ずに読み直してください'});
  }
  let sourceDocumentId = null;
  if (raw.sourceDocumentId !== undefined && raw.sourceDocumentId !== null) {
    sourceDocumentId = positiveId(raw.sourceDocumentId);
    if (sourceDocumentId === null) errors.push({field: 'sourceDocumentId', message: '契約書の原本の番号を確かめてください'});
  }
  return {ok: errors.length === 0, errors, value: errors.length ? null : {first, second, sourceDocumentId}};
}

// ---------- 2回の読みの突き合わせ ----------

// 条件書の欄の値を、条件版の入力の形で読む（problems が無い条件書だけを渡す）。返り値 {state: 'value'|'absent'|'unread', value, text, clause, page, reason}
function sideOf(document, field) {
  const unread = document.unread.find((entry) => entry.field === field);
  if (unread) return {state: 'unread', value: null, text: null, clause: null, page: null, reason: unread.reason};
  if (field === CLAUSE_FIELD) return {state: 'value', value: clauseReferenceOf(document), text: null, clause: null, page: null, reason: null};
  const [first, second] = field.split('.');
  const cited = second ? document.terms[second] : document[first];
  const spec = DRAFT_FIELDS[field];
  if (!cited) return {state: 'absent', value: spec.empty, text: null, clause: null, page: null, reason: null};
  const read = {
    month: (v) => v, calcMethod: (v) => v, baseKind: (v) => v,
    rate: (v) => readRate(v).bps, yen: (v) => readYen(v).yen,
    channels: (v) => channelOrder(v), categories: (v) => categoryOrder(v),
  }[spec.kind];
  return {state: 'value', value: read(cited.value), text: cited.value, clause: cited.clause, page: cited.page, reason: null};
}

// 2つの条件書（どちらも problems が無い）を欄ごとに比べる。
// 返り値 {agreed: {欄: 値}, split: [{field, label, path, first, second}], needsPerson: {unread: [{field, label, path, reads: [{read, reason}]}], unsupported: [{reads, clause, page, summary}]}, pending: [欄]}
// pending は承認で人が値を入れる欄（割れた欄と、どちらかの読みで読めなかった欄）
export function reconcileReads(firstDeal, secondDeal) {
  const agreed = {};
  const split = [];
  const unread = [];
  const pending = [];
  for (const field of FIELD_KEYS) {
    const first = sideOf(firstDeal, field);
    const second = sideOf(secondDeal, field);
    const reads = [['first', first], ['second', second]].filter(([, side]) => side.state === 'unread').map(([read, side]) => ({read, reason: side.reason}));
    if (reads.length) unread.push({field, label: labelOf(field), path: fieldPath(field), reads});
    if (first.state !== 'unread' && second.state !== 'unread' && sameValue(first.value, second.value)) { agreed[field] = first.value; continue; }
    pending.push(field);
    // 2回とも読めなかった欄は、割れていない（人が見るの unread だけに残す）
    if (reads.length < 2) split.push({field, label: labelOf(field), path: fieldPath(field), first, second});
  }
  const unsupported = [];
  for (const [read, document] of [['first', firstDeal], ['second', secondDeal]]) {
    for (const entry of document.unsupported) {
      const found = unsupported.find((u) => u.clause === entry.clause && u.page === entry.page && u.summary === entry.summary);
      if (found) found.reads.push(read);
      else unsupported.push({reads: [read], clause: entry.clause, page: entry.page, summary: entry.summary});
    }
  }
  return {agreed, split, needsPerson: {unread, unsupported}, pending};
}

// 下書きの表の JSON の列1つの上限（バイト）。クラウドの D1 は1つの値を128KBまでしか入れられない（royalty-routes.mjs の VALUE_BYTES と同じ余裕）。
// 表の CHECK（文字数 98304 まで）より先に、受け口がこの大きさで断る
export const DRAFT_JSON_MAX_BYTES = 96 * 1024;
// 下書きの行の JSON の列（一致した値・割れた欄・人が見るもの）と、上限を超えた列の名前の一覧
export function draftJsonColumns(reconciled) {
  const columns = {agreed: JSON.stringify(reconciled.agreed), split: JSON.stringify(reconciled.split), needsPerson: JSON.stringify(reconciled.needsPerson)};
  const bytes = (text) => new TextEncoder().encode(text).byteLength;
  return {columns, oversize: Object.entries(columns).filter(([, text]) => bytes(text) > DRAFT_JSON_MAX_BYTES).map(([name]) => name)};
}

// 承認で人が値を入れる欄（割れた欄と、どちらかの読みで読めなかった欄）を、下書きの行の割れた欄と人が見るものから導く（reconcileReads の pending と同じ）
export const pendingFields = (split, needsPerson) => FIELD_KEYS.filter((field) => split.some((s) => s.field === field) || needsPerson.unread.some((u) => u.field === field));

// 2回の読みを確かめて突き合わせる。agreement は loadAgreements の契約。
// どちらかの条件書に誤り（形・組み合わせ・読み取り・選んだ契約に照らした誤り。予行と同じ）があれば ok は偽で、読みごとの problems を返す（何も書かない）
export function checkDraftReads({agreement, first, second}) {
  const checked = {};
  for (const [name, read] of [['first', first], ['second', second]]) {
    const result = checkRoyaltyDeal(read.deal);
    const context = dealAgainstAgreement({agreement, document: read.deal});
    checked[name] = {problems: [...result.problems, ...context.problems], truncated: result.truncated};
  }
  const problems = {first: checked.first.problems, second: checked.second.problems};
  if (problems.first.length || problems.second.length) {
    return {ok: false, problems, truncated: {first: checked.first.truncated, second: checked.second.truncated}, reconciled: null};
  }
  return {ok: true, problems, truncated: null, reconciled: reconcileReads(first.deal, second.deal)};
}

// ---------- 判定（状態の導き方） ----------

// 下書きの状態。判定の行が無ければ判定待ち（pending）、あれば承認（approved）か差し戻し（returned）
export const draftState = (decision) => (decision ? decision.decision : 'pending');
export const DRAFT_STATES = Object.freeze(['pending', 'approved', 'returned']);

// ---------- 承認の本文 ----------

const RETURN_FIELDS = Object.freeze(['reason']);

function readReason(raw, errors, {required}) {
  if (raw === undefined || raw === null || raw === '') {
    if (required) errors.push({field: 'reason', message: '差し戻す理由を入れてください'});
    return null;
  }
  if (typeof raw !== 'string' || !raw.trim()) { errors.push({field: 'reason', message: '理由は文字で入れてください'}); return null; }
  const reason = raw.trim();
  if (reason.length > MAX_REASON_LENGTH) errors.push({field: 'reason', message: `理由は${MAX_REASON_LENGTH}文字以内です`});
  return reason;
}

// 差し戻しの本文: {reason}。理由が要る。返り値 {unknown: 知らない欄の誤り, errors, value: {reason}}
export function normalizeReturnInput(raw) {
  const src = isObject(raw) ? raw : {};
  const unknown = unknownFieldErrors(src, RETURN_FIELDS);
  const errors = [];
  const reason = readReason(src.reason, errors, {required: true});
  return {unknown, errors, value: {reason}};
}

// 承認の本文: {values?: {欄: 条件書と同じ表記の値}, reason?, unsupportedHandled?}。返り値 {unknown, errors, value}
export function normalizeApproveInput(raw) {
  const src = isObject(raw) ? raw : {};
  const unknown = unknownFieldErrors(src, APPROVE_FIELDS);
  const errors = [];
  let values = {};
  if (src.values !== undefined && src.values !== null) {
    if (isObject(src.values)) values = src.values;
    else errors.push({field: 'values', message: '埋める値は {欄の名前: 値} のオブジェクトで送ってください（例 {"terms.rate": "5%"}）'});
  }
  const reason = readReason(src.reason, errors, {required: false});
  let unsupportedHandled = false;
  if (src.unsupportedHandled !== undefined && src.unsupportedHandled !== null) {
    if (typeof src.unsupportedHandled === 'boolean') unsupportedHandled = src.unsupportedHandled;
    else errors.push({field: 'unsupportedHandled', message: 'unsupportedHandled は true か false で送ってください'});
  }
  return {unknown, errors, value: {values, reason, unsupportedHandled}};
}

// 人が埋めた値1つを読む。返り値 {ok, value} か {ok: false, message, allowed}
function readFilled(field, raw) {
  const spec = DRAFT_FIELDS[field];
  if (raw === null) {
    if (NOT_NULLABLE.has(field)) return {ok: false, message: `${labelOf(field)}は必ず入れます（null で省けません）`, allowed: null};
    return {ok: true, value: spec.empty};
  }
  const bad = (message, allowed = null) => ({ok: false, message, allowed});
  switch (spec.kind) {
    case 'month': return typeof raw === 'string' && isMonth(raw.trim()) ? {ok: true, value: raw.trim()} : bad(`効く月 ${valueText(raw)} は読めません`, '月 YYYY-MM（例 "2027-01"）');
    case 'calcMethod': return CALC_METHODS.includes(raw) ? {ok: true, value: raw} : bad(`計算の方法 ${valueText(raw)} は選べません`, CALC_METHODS.map((v) => JSON.stringify(v)).join('・'));
    case 'baseKind': return BASE_KINDS.includes(raw) ? {ok: true, value: raw} : bad(`基礎 ${valueText(raw)} は選べません`, `${BASE_KINDS.map((v) => JSON.stringify(v)).join('・')}、使わないなら null`);
    case 'rate': {
      if (typeof raw !== 'string') return bad('率は契約書の表記のまま文字で入れてください（例 "5%"）', '数字と小数点と % の率の文字（例 "5%"・"12.5％"）、無いなら null');
      const read = readRate(raw);
      return read.ok ? {ok: true, value: read.bps} : bad(read.message, '数字と小数点と % の率の文字（例 "5%"・"12.5％"）、無いなら null');
    }
    case 'yen': {
      if (typeof raw !== 'string') return bad('額は契約書の表記のまま文字で入れてください（例 "3,000,000円"）', '3桁ごとに区切った数字か区切りの無い数字に ¥・円 を付けた額の文字、無いなら null');
      const read = readYen(raw);
      return read.ok ? {ok: true, value: read.yen} : bad(read.message, '3桁ごとに区切った数字か区切りの無い数字に ¥・円 を付けた額の文字、無いなら null');
    }
    case 'channels':
      return Array.isArray(raw) && raw.length && raw.every((v) => TARGET_CHANNELS.includes(v)) ? {ok: true, value: channelOrder(raw)}
        : bad('対象の流通は一覧の名前の配列で入れてください', `${TARGET_CHANNELS.map((v) => JSON.stringify(v)).join('・')} の1つ以上の配列、絞らないなら null`);
    case 'categories':
      return Array.isArray(raw) && raw.length && raw.every((v) => typeof v === 'string' && v.trim() && v.trim().length <= 100) ? {ok: true, value: categoryOrder(raw)}
        : bad('控除する費目は、費目の名前（1〜100字）の配列で入れてください', '費目の名前の1つ以上の配列（例 ["宣伝費"]）、無いなら null');
    case 'clause':
      return typeof raw === 'string' && raw.trim() && raw.trim().length <= 500 ? {ok: true, value: raw.trim()} : bad('根拠の条項は1〜500字の文字で入れてください', '例 "「架空の監督契約書.pdf」第5条1項（3ページ。料率）"');
    default: return bad('読めない欄です');
  }
}

const isEmpty = (field, value) => sameValue(value, DRAFT_FIELDS[field].empty) || (Array.isArray(value) && !value.length);

// 承認の計画。draft: {agreed, needsPerson, pending}（下書きの行を読んだもの）、input: normalizeApproveInput の value、terms: 契約のいまの条件版（版の番号の順）。
// 返り値 {errors: [{field, message, allowed}], value: normalizeTermInput の value（誤りが無いとき）, filled: 人が埋めた値（欄 → 送られた値）}
export function planApproval({draft, input, terms}) {
  const errors = [];
  const pending = new Set(draft.pending);
  const parsed = {};
  for (const key of Object.keys(input.values)) {
    if (!Object.hasOwn(DRAFT_FIELDS, key)) {
      errors.push({field: `values.${key}`, message: '知らない欄です', allowed: [...draft.pending].join('・') || null});
    } else if (!pending.has(key)) {
      errors.push({field: `values.${key}`, message: `${labelOf(key)}は2回の読みが一致したので、承認では直しません。違うなら差し戻してください`, allowed: [...draft.pending].join('・') || null});
    }
  }
  for (const field of draft.pending) {
    if (!Object.hasOwn(input.values, field)) {
      errors.push({field: `values.${field}`, message: `${labelOf(field)}（${field}）は2回の読みで割れたか読めなかったので、契約書を見て値を入れてください`, allowed: null});
      continue;
    }
    const read = readFilled(field, input.values[field]);
    if (read.ok) parsed[field] = read.value;
    else errors.push({field: `values.${field}`, message: read.message, allowed: read.allowed});
  }
  if (draft.needsPerson.unsupported.length && input.unsupportedHandled !== true) {
    errors.push({field: 'unsupportedHandled', message: `この言語で書けない条件が ${draft.needsPerson.unsupported.length} 件あります。版の外で扱うと決めたら unsupportedHandled を true にして送ってください`, allowed: 'true'});
  }
  const filled = Object.fromEntries(draft.pending.filter((field) => Object.hasOwn(input.values, field)).map((field) => [field, input.values[field]]));
  if (errors.length) return {errors, value: null, filled, mustReturn: false};

  const merged = {...draft.agreed, ...parsed};
  // 誤りの欄が人の埋めた欄なら、その値を直せばよい。2回の読みで一致した欄なら承認では直せないので、差し戻して読み直す道を示す（agreed: true）
  const fieldError = (field, message) => (pending.has(field)
    ? {field: `values.${field}`, message, allowed: null}
    : {field, message: `${message}。${labelOf(field)}（${field}）は2回の読みで一致した値なので、承認では直せません。直すには差し戻して（POST /api/royalty/term-drafts/:draftId/return）、読み直した下書きを足してください`,
      allowed: null, agreed: true});
  const calcMethod = merged['terms.calcMethod'];
  const baseKind = merged['terms.baseKind'];
  // 埋めたあとの組み合わせ（条件書と同じ決まり。経費を引く基礎は費目を必ず。FR-SETL-ACCR-064）
  const {required, allowed} = termRules(calcMethod, calcMethod === 'rate' ? baseKind : null);
  const flagged = new Set();
  for (const field of FIELD_KEYS.filter((name) => name.startsWith('terms.') && name !== 'terms.calcMethod')) {
    if (!allowed.includes(field) && !isEmpty(field, merged[field])) {
      flagged.add(field);
      errors.push(fieldError(field, `計算の方法が ${calcMethod}${calcMethod === 'rate' ? `・基礎が ${baseKind}` : ''} のときは、${labelOf(field)}を書きません（null にします）`));
    }
    if (required.includes(field) && isEmpty(field, merged[field])) {
      flagged.add(field);
      errors.push(fieldError(field, `計算の方法が ${calcMethod}${calcMethod === 'rate' ? `・基礎が ${baseKind}` : ''} のときは、${labelOf(field)}を必ず入れます`));
    }
  }
  const normalized = normalizeTermInput({...Object.fromEntries(FIELD_KEYS.map((field) => [DRAFT_FIELDS[field].input, merged[field]])), reason: input.reason});
  for (const error of [...normalized.errors, ...termAppendErrors(terms, normalized.value, {valid: normalized.ok})]) {
    const field = INPUT_TO_FIELD[error.field];
    if (flagged.has(field)) continue;
    errors.push(field ? fieldError(field, error.message) : {field: error.field, message: error.message, allowed: null});
  }
  const mustReturn = errors.some((error) => error.agreed);
  return {errors, value: errors.length ? null : normalized.value, filled, mustReturn};
}

// ---------- 承認の画面の予行（何も書かない） ----------

// 予行の版に仮に付ける理由。予行は版を足さないので、2版目からの理由は額を変えない（承認では人の理由が要る）
export const PREVIEW_REASON = '承認の画面の予行';
// 人が入れた値で、承認と同じ読み取りと確かめ（割れた欄・読めなかった欄の値、組み合わせ、前の版より後の月）を通し、予行に使う条件版の入力を作る。
// 承認だけに要るもの（書けない条件を版の外で扱う明示・版の理由）は額を変えないので、予行では求めない。
// 返り値 {errors, value: normalizeTermInput の value（誤りが無いとき）, mustReturn}
export function planDraftPreview({draft, input, terms}) {
  const plan = planApproval({draft, input: {...input, unsupportedHandled: true, reason: input.reason ?? PREVIEW_REASON}, terms});
  return {errors: plan.errors, value: plan.value, mustReturn: plan.mustReturn};
}

// ---------- 契約書の原本を開く先 ----------

// 下書きに結んだ原本を、見る画面がどの受け口で読むか（画面の request が /api を前に付ける）。
// 作品の保管庫に置いた原本で中身が DB にあるものは保管庫の受け口（作品への権限で読める）、企画の原本に結んだものは企画の受け口（外の置き場も読める）、
// どちらでもないもの（保管庫に置いた外の置き場の原本）は共通の原本の受け口（管理者・編集者だけ。ほかは 403 の理由が見る画面に出る）
export function sourceContentPath({documentId, workId, projectId, inVault, inPlanning, external}) {
  const id = Number(documentId);
  if (inVault && !external) return `/preprod/works/${Number(workId)}/documents/${id}/content`;
  if (inPlanning) return `/planning/kikaku/${Number(projectId)}/documents/${id}/content`;
  return `/source-documents/${id}/content`;
}
