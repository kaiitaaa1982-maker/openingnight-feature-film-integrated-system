// 道路使用の申請書の定型文（会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順2・問い1）を、組織の行から読み、選んだ定型文で文章を組み立てる純関数。
// - 種類は3つ: 目的（表紙の撮影の概要）・方法・略図の注意事項。組織ごとに画面で足す・止める（行を足すだけ。止めるのも版を1つ足す）
// - 最初から入っている文（BUILTIN_PHRASES）は表に行が無くても使える。止めると表に止めた版が入る
// - 選んだ定型文はそのまま書類に入り、AI（あれば）は残りの文だけを書く。足す文も書類の文と同じ決まり（決まり A の語・長さ・改行なし）で確かめる
import {TEXT_LIMITS, stopWordsIn} from './road-use-application-model.mjs';

export const PHRASE_KINDS = Object.freeze({purpose: '目的（撮影の概要）', method: '方法', note: '略図の注意事項'});
// 1つの定型文の長さ（目的は区間の番号を後ろに足すので、目的の上限より短くする）
export const PHRASE_LIMITS = Object.freeze({purpose: TEXT_LIMITS.purpose - 20, method: 100, note: TEXT_LIMITS.note});
// 組織の使える定型文の数の上限（画面に並べられる数）
export const PHRASE_MAX_ACTIVE = 40;
// 足した定型文の番号はこの次から（1〜100 は最初から入っている文の番号にとっておく）
export const FIRST_ADDED_NO = 101;

// 目的の定型文の中の作品名の印。書類では作品名に置き換え、作品名を入れられないとき（無い・長い・決まり A の語）は「「〔作品名〕」」ごと除く
export const TITLE_TOKEN = '〔作品名〕';
// 最初から入っている文（代表 2026-12-02 の計画の問い1。目的は「映画の撮影のため」に作品名を入れた形。いままでの決まった文と同じ）
export const BUILTIN_PHRASES = Object.freeze([
  {no: 1, kind: 'purpose', text: '映画「〔作品名〕」の撮影のため'},
  {no: 2, kind: 'method', text: 'カメラ・三脚を使用しての撮影'},
  {no: 3, kind: 'method', text: '通行人・車両は誘導員が誘導する'},
  {no: 4, kind: 'method', text: '路上に車両を停めない'},
  {no: 5, kind: 'note', text: '機材車は道路に停めず、駐車場に停める'},
].map(Object.freeze));

const fail = (message) => { const error = new Error(message); error.name = 'RoadUseFieldError'; throw error; };
const CONTROL = /[\n\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const PHRASE_FIELDS = Object.freeze(['kind', 'text']);

// 足す定型文の本文の検査。{kind, text} を返す。誤りは1文で投げる（受け口は 422）
export function normalizePhraseInput(input) {
  if (!isObject(input)) fail('本文を確認してください');
  const unknown = Object.keys(input).filter((key) => !PHRASE_FIELDS.includes(key));
  if (unknown.length) {
    const error = new Error(`受け付ける欄は ${PHRASE_FIELDS.join('・')} です（${unknown.join('・')}）`);
    error.unknownFields = unknown;
    throw error;
  }
  if (!Object.hasOwn(PHRASE_KINDS, input.kind)) fail('定型文の種類を選んでください');
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (!text) fail('定型文を入れてください');
  const max = PHRASE_LIMITS[input.kind];
  if (text.length > max) fail(`${PHRASE_KINDS[input.kind]}の定型文は${max}字までです`);
  if (CONTROL.test(text)) fail('定型文に読めない文字があります（改行は使えません）');
  const words = stopWordsIn(text);
  if (words.length) fail(`定型文に窓口が嫌う書き方（${words.join('・')}）があります。「誘導する」と書きます`);
  return {kind: input.kind, text};
}

// 表の行（org の全部の版）→ いま使える定型文 [{no, kind, text, builtin}]。番号の最新の版が止めた版なら外す
export function activePhrases(rows) {
  const latest = new Map();
  for (const row of rows || []) {
    const no = Number(row.phrase_no), version = Number(row.version);
    const seen = latest.get(no);
    if (!seen || version > seen.version) latest.set(no, {version, active: Number(row.active) === 1, kind: row.kind, text: row.text});
  }
  const out = [];
  for (const phrase of BUILTIN_PHRASES) if (!latest.has(phrase.no)) out.push({no: phrase.no, kind: phrase.kind, text: phrase.text, builtin: true});
  for (const [no, row] of latest) if (row.active) out.push({no, kind: row.kind, text: row.text, builtin: no < FIRST_ADDED_NO});
  return out.sort((a, b) => a.no - b.no);
}

// 止める定型文の次の版（最初から入っている文で行が無ければ 1）。使えない番号なら null
export function stopVersion(rows, no) {
  const mine = (rows || []).filter((row) => Number(row.phrase_no) === no);
  if (!mine.length) return BUILTIN_PHRASES.some((p) => p.no === no) ? {version: 1, ...BUILTIN_PHRASES.find((p) => p.no === no)} : null;
  const top = mine.reduce((a, b) => (Number(b.version) > Number(a.version) ? b : a));
  return Number(top.active) === 1 ? {version: Number(top.version) + 1, kind: top.kind, text: top.text} : null;
}

// 選んだ定型文の番号の並び（画面から）を読む。{purpose: 番号|null, method: [番号], notes: [番号]}。使えない番号・種類の違う番号は誤り
export function pickPhrases(raw, phrases) {
  if (raw == null) return null;
  if (!isObject(raw)) fail('定型文の選び方を確認してください');
  const unknown = Object.keys(raw).filter((key) => !['purpose', 'method', 'notes'].includes(key));
  if (unknown.length) fail(`定型文の欄は purpose・method・notes だけです（${unknown.join('・')}）`);
  const byNo = new Map(phrases.map((p) => [p.no, p]));
  const one = (no, kind) => {
    const phrase = Number.isSafeInteger(no) ? byNo.get(no) : null;
    if (!phrase || phrase.kind !== kind) fail('選んだ定型文が見つかりません（止められたかもしれません）。開き直してください');
    return phrase.text;
  };
  const many = (list, kind) => {
    if (list == null) return [];
    if (!Array.isArray(list) || list.length > PHRASE_MAX_ACTIVE) fail('定型文の選び方を確認してください');
    return [...new Set(list)].map((no) => one(no, kind));
  };
  return {purpose: raw.purpose == null ? null : one(raw.purpose, 'purpose'), method: many(raw.method, 'method'), notes: many(raw.notes, 'note')};
}

// 方法の文をつなぐ（「。」で区切る。終わりに「。」が無ければ足す）
const sentence = (text) => (/[。．.]$/.test(text) ? text : `${text}。`);
export const joinMethod = (parts) => parts.filter(Boolean).map(sentence).join('');

// 選んだ定型文と、残りの文（AI の文か決まった文）を合わせて書類の文章にする。sections は区間の番号の文字（①② など。1本なら空）
// - 目的: 定型文を選べば定型文（区間があれば「（撮影区間 ①②）」を足す）、無ければ残りの文の目的
// - 方法: 定型文を順に、そのあとに残りの文の方法（定型文と同じ文は重ねない）
// - 注意事項: 定型文、そのあとに残りの文の注意事項（同じ文は重ねず、上限まで）
// title は書類に入れてよい作品名（無ければ null）
export function composeTexts(picked, rest, {sections = '', title = null} = {}) {
  if (!picked) return rest;
  const purpose = picked.purpose ? `${withTitle(picked.purpose, title)}${sections ? `（撮影区間 ${sections}）` : ''}` : rest.purpose;
  const fixed = joinMethod(picked.method);
  const extra = String(rest.method ?? '').trim();
  // 残りの方法は、定型文と同じ文を除いて足す。足すと上限を超えるなら足さない（定型文だけで書類にする）
  const own = sentences(extra).filter((s) => !sentences(fixed).includes(s));
  const added = own.length ? `${fixed}${own.map(sentence).join('')}` : fixed;
  const method = picked.method.length ? (added.length <= TEXT_LIMITS.method ? added : fixed) : extra;
  const notes = [...new Set([...picked.notes, ...(rest.notes || [])])].slice(0, TEXT_LIMITS.notes);
  return {purpose, method, notes};
}
const sentences = (text) => String(text ?? '').split(/[。．.]/).map((s) => s.trim()).filter(Boolean);
export const withTitle = (text, title) => (title ? text.split(TITLE_TOKEN).join(title) : text.split(`「${TITLE_TOKEN}」`).join('').split(TITLE_TOKEN).join(''));

// 選んだ定型文だけで書類の枠に収まるか（AI を呼ぶ前に確かめる。収まらなければ1文で投げる）
export function checkPickedFits(picked) {
  if (!picked) return;
  const method = joinMethod(picked.method);
  if (method.length > TEXT_LIMITS.method) fail(`選んだ方法の定型文が合わせて${method.length}字で、${TEXT_LIMITS.method}字を超えます。選ぶ文を減らしてください`);
  if (picked.notes.length > TEXT_LIMITS.notes) fail(`選んだ注意事項の定型文が${picked.notes.length}つで、${TEXT_LIMITS.notes}つを超えます。選ぶ文を減らしてください`);
}

// AI に残りの方法を書かせるとき、書ける字数（定型文のあとに足して上限に収まる数）
export const methodRoom = (picked) => Math.max(0, TEXT_LIMITS.method - joinMethod(picked?.method || []).length);

// 重複を見るときの形（全角・半角と空白の違いを同じとみる）
export const phraseKey = (text) => String(text ?? '').normalize('NFKC').replace(/\s+/g, '');

// --- 画面の選び方（RoadUsePhrases.jsx） ---
// いま使える定型文 → 最初に選んでおく形（目的は最初の1つ、方法と注意事項は全部）
export const defaultPicks = (phrases) => ({
  purpose: phrases.find((p) => p.kind === 'purpose')?.no ?? null,
  method: phrases.filter((p) => p.kind === 'method').map((p) => p.no),
  notes: phrases.filter((p) => p.kind === 'note').map((p) => p.no),
});
// 開いたあとに足された文（前に見た番号に無いもの）を選んだ形に足す。目的は変えない
export function withNewPhrases(picks, phrases, seen) {
  const fresh = phrases.filter((p) => !seen.has(p.no));
  if (!fresh.length) return picks;
  return {...picks, method: [...picks.method, ...fresh.filter((p) => p.kind === 'method').map((p) => p.no)],
    notes: [...picks.notes, ...fresh.filter((p) => p.kind === 'note').map((p) => p.no)]};
}
// 選んだ方法の字数と注意事項の数が書類の枠を超えるときの文（無ければ空）
export function picksOverflow(picks, phrases) {
  const text = (no) => phrases.find((p) => p.no === no)?.text;
  const method = joinMethod(picks.method.map(text).filter(Boolean));
  const notes = picks.notes.filter((no) => text(no) != null).length;
  return [method.length > TEXT_LIMITS.method && `選んだ方法の定型文が合わせて${method.length}字で、${TEXT_LIMITS.method}字を超えます`,
    notes > TEXT_LIMITS.notes && `選んだ注意事項の定型文が${notes}つで、${TEXT_LIMITS.notes}つを超えます`].filter(Boolean);
}
// 選んだ形 → 受け口の本文の phrases（使えない番号は落とす）
export function picksBody(picks, phrases) {
  const has = (no, kind) => phrases.some((p) => p.no === no && p.kind === kind);
  return {purpose: has(picks.purpose, 'purpose') ? picks.purpose : null,
    method: picks.method.filter((no) => has(no, 'method')), notes: picks.notes.filter((no) => has(no, 'note'))};
}
