// ロケ香盤の画面が使う計算と読み取り（純関数。画面の部品から切り離して試験する）。要件 FR-PROD-LPO-050。
// 稿の JSON ファイルの読み取り、一覧の絞り込みと並び、稿の差分の印、予算書の行の印の差分、進言の入力の確かめ。
// 金額・数量は受け口が計算した整数をそのまま表示する（ここで金額を計算しない）。

const NF = new Intl.NumberFormat('ja-JP');
export const yenText = (value) => (value == null ? '—' : `${value < 0 ? '−' : ''}${NF.format(Math.abs(value))}`);
export const signedYenText = (value) => (value == null ? '—' : value === 0 ? '±0' : `${value > 0 ? '+' : '−'}${NF.format(Math.abs(value))}`);
export const signedQty = (value) => (value == null ? '—' : value === 0 ? '±0' : `${value > 0 ? '+' : '−'}${Math.abs(value)}`);
export const monthDay = (date) => (date ? `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}` : '—');
export const slashDate = (date) => String(date ?? '').slice(0, 10).replaceAll('-', '/');

export const DAY_NIGHT_FILTERS = Object.freeze([{id: '', label: 'すべて'}, {id: 'D', label: '昼'}, {id: 'N', label: '夜'}, {id: 'DN', label: '昼夜'}]);
export const SIGNAL_CLASS = Object.freeze({ok: '', within_contingency: '', over: 'lp-over', unknown: 'lp-miss'});
export const BASIS_LABEL = Object.freeze({ratio: '基準稿との比', qty: '予算書の想定量との比べ'});

// ---- 稿のファイル ----
// 受け口の本文の上限（共通の 512000 バイト＝500KB。app.mjs）に合わせる。ファイルをそのまま送るので、これを超えると 413 になる
export const MAX_FILE_BYTES = 512000;
// 選んだファイルの文字を、稿の本文（オブジェクト）として読む。読めなければ、直し方のわかる文を返す
export function readRevisionText(text) {
  const source = String(text ?? '').replace(/^﻿/, '');
  if (!source.trim()) return {ok: false, message: 'ファイルが空です。台本の稿の JSON ファイルを選んでください'};
  let body;
  try { body = JSON.parse(source); } catch { return {ok: false, message: 'JSON として読めません。台本の稿の JSON ファイル（label と scenes を持つもの）を選んでください'}; }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return {ok: false, message: '稿の形（label と scenes を持つオブジェクト）ではありません'};
  return {ok: true, body};
}

// 前の稿とシーン数が大きく違うとき（差し込みだけのファイル・途中までのファイルかもしれない）の警告。登録は止めない。
// 見通しは台本の量の比で動くので、シーンが足りない稿は予算が減って見える。整数の百分率で比べる
export const SCENE_COUNT_GAP_PERCENT = 30;
export function sceneCountWarning(previousCount, nextCount) {
  if (!Number.isInteger(previousCount) || previousCount <= 0 || !Number.isInteger(nextCount)) return null;
  if (Math.abs(nextCount - previousCount) * 100 <= previousCount * SCENE_COUNT_GAP_PERCENT) return null;
  return `前の稿は${previousCount}シーン、この稿は${nextCount}シーンで、大きく違います。差し込みだけのファイルや、途中までのファイルではありませんか。見通しは台本の量の比で動くので、シーンが足りないと予算が減って見えます`;
}

// 検査・登録の 400 の応答（details.problems）を、通知の表（行・列・内容）の形にする
export function problemRows(error) {
  const list = error?.details?.problems;
  if (!Array.isArray(list)) return [];
  return list.map((p) => ({column: p?.where || null, message: String(p?.message ?? '')}));
}

// ---- 一覧 ----
// 稿の差分（受け口の diff）から、今の稿の S# ごとの印（追加・変更）と、消えた場面を作る
export function sceneMarks(diff) {
  const marks = new Map();
  if (!diff) return {marks, removed: []};
  for (const scene of diff.added) marks.set(scene.sceneNo, {kind: 'added', was: {}, changes: []});
  for (const change of diff.changed) {
    const was = {};
    for (const c of change.changes) if (c.field === 'location' || c.field === 'dayNight') was[c.field] = c.from;
    marks.set(change.sceneNo, {kind: 'changed', was, changes: change.changes, renumbered: change.renumbered, fromSceneNo: change.fromSceneNo, suspected: change.suspected});
  }
  return {marks, removed: diff.removed};
}

const numberOf = (sceneNo) => { const m = /^(\d+)/.exec(String(sceneNo)); return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER; };
const compareSceneNo = (a, b) => numberOf(a) - numberOf(b) || String(a).localeCompare(String(b), 'ja');

// rows: sheet.rows。filters: {dayNight, role, marked, sort('day'|'no')}。marks は sceneMarks の marks
export function visibleRows(rows, filters, marks) {
  const out = rows.filter((row) => (!filters.dayNight || row.dayNight === filters.dayNight)
    && (!filters.role || row.cast.some((c) => c.role === filters.role))
    && (!filters.marked || marks.has(row.sceneNo)));
  const dateKey = (row) => row.shootDates[0] ?? '9999-99-99';
  return [...out].sort(filters.sort === 'day'
    ? (a, b) => dateKey(a).localeCompare(dateKey(b)) || a.ord - b.ord
    : (a, b) => compareSceneNo(a.sceneNo, b.sceneNo) || a.ord - b.ord);
}

// 稿の中身の数（見出しの下に出す）
export function sheetCounts(rows) {
  const minutes = rows.reduce((sum, row) => sum + (row.estimatedMinutes ?? 0), 0);
  return {scenes: rows.length, minutes, nights: rows.filter((r) => r.dayNight === 'N' || r.dayNight === 'DN').length,
    locations: new Set(rows.filter((r) => r.location).map((r) => r.location)).size, withoutMinutes: rows.filter((r) => r.estimatedMinutes == null).length};
}

// 小道具の未手配の数（状態が「未割当」「手配中」のもの。状態の語は sheet の byState の鍵）
export const OPEN_PROP_STATES = Object.freeze(['unassigned', 'arranging']);
export const openPropCount = (props) => OPEN_PROP_STATES.reduce((sum, key) => sum + (props.byState?.[key] ?? 0), 0);

// ---- 見通し ----
// 数を出せなかった行を、理由ごとにまとめる
export function groupUnknown(unknownList) {
  const groups = new Map();
  for (const row of unknownList || []) groups.set(row.reason, [...(groups.get(row.reason) || []), row]);
  return [...groups.entries()].map(([reason, rows]) => ({reason, rows}));
}

// 棒・メーターの幅（0〜100 の整数）。額を整数のまま BigInt で割る（小数・丸めを通さない）。
// 0 より大きい額は 1 未満でも 1 にして棒が消えないようにし、全体が0以下なら増える額があるだけで 100 にする
export function percentOf(part, whole) {
  if (!Number.isSafeInteger(part) || part <= 0) return 0;
  if (!Number.isSafeInteger(whole) || whole <= 0) return 100;
  return Math.min(100, Math.max(1, Number((BigInt(part) * 100n) / BigInt(whole))));
}

// 予備費の使い方（メーターの幅は 0〜100）。数を出せない行が残るときは、残りを言わない
export function contingencyUse(totals) {
  const delta = Math.max(0, totals.deltaYen);
  const contingency = totals.contingencyYen;
  const percent = percentOf(delta, contingency);
  return {percent, over: delta > contingency, overYen: Math.max(0, delta - contingency), leftYen: totals.contingencyLeftYen, unknown: totals.unknownRows > 0};
}

// 区分ごとの行（outlook.rows を区分で分ける）
export const rowsOfCategory = (rows, code) => rows.filter((row) => row.categoryCode === code);

// ---- 予算書の行の印 ----
const markKey = (categoryCode, lineNo) => `${categoryCode}\u0001${lineNo}`;
export const markOf = (marks, categoryCode, lineNo) => (marks || []).find((m) => markKey(m.categoryCode, m.lineNo) === markKey(categoryCode, lineNo)) ?? null;

// drafts: {鍵: {driver, basis}}（画面で直した行だけ）。いまの印と違う行だけを、送る形にして返す。
// 駆動量を選んだのに比べ方が空の行は problems に入れ、送らない（受け口の誤りになる前に画面で知らせる）
export function markChanges(marks, drafts) {
  const changes = [];
  const problems = [];
  for (const [key, draft] of Object.entries(drafts || {})) {
    const [categoryCode, lineNoText] = key.split('\u0001');
    const lineNo = Number(lineNoText);
    const current = markOf(marks, categoryCode, lineNo);
    const driver = draft.driver || 'fixed';
    const basis = driver === 'fixed' ? null : draft.basis || null;
    if (driver !== 'fixed' && !basis) { problems.push({categoryCode, lineNo, message: '比べ方を選んでください'}); continue; }
    const same = (current?.driver ?? 'fixed') === driver && (current?.basis ?? null) === basis;
    if (!same) changes.push(driver === 'fixed' ? {categoryCode, lineNo, driver} : {categoryCode, lineNo, driver, basis});
  }
  return {changes, problems};
}
export const draftKey = markKey;

// 1日の撮影分（分）の入力。空は null、全角の数字も読む。範囲（30〜1440）の外・整数でない値は ok:false
export function readDayMinutesInput(text) {
  const raw = String(text ?? '').normalize('NFKC').trim();
  if (raw === '') return {ok: true, value: null};
  if (!/^\d+$/.test(raw)) return {ok: false, message: '1日の撮影分は、整数（分）で入れてください'};
  const value = Number(raw);
  if (value < 30 || value > 1440) return {ok: false, message: '1日の撮影分は30〜1440分の間で入れてください'};
  return {ok: true, value};
}

// ---- 進言 ----
export const MAX_IDEAS = 20;
export const blankIdea = () => ({text: '', touchesContent: ''});
export const blankAdviceDraft = () => ({ideas: [blankIdea()], body: ''});
// 工夫の案の入力（touchesContent は '' | 'yes' | 'no'）。送る形と、画面に出す問題を返す。空の案は捨てる
export function adviceDraft({ideas, body}) {
  const problems = [];
  const kept = [];
  ideas.forEach((idea, index) => {
    const text = idea.text.trim();
    if (!text && !idea.touchesContent) return;
    if (!text) { problems.push({index, message: '工夫の案の文を入れてください'}); return; }
    if (text.length > 300) { problems.push({index, message: '工夫の案の文は300文字までにしてください'}); return; }
    if (!idea.touchesContent) { problems.push({index, message: '作品の中身に触れるかどうかを選んでください'}); return; }
    kept.push({text, touchesContent: idea.touchesContent === 'yes'});
  });
  const trimmed = body.trim();
  if (trimmed.length > 4000) problems.push({index: null, message: '本文は4000文字までにしてください'});
  if (kept.length === 0 && !trimmed && problems.length === 0) problems.push({index: null, message: '工夫の案か本文のどちらかを入れてください'});
  return {ideas: kept, body: trimmed || undefined, problems};
}
