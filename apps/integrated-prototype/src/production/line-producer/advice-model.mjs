// 進言（ラインプロデューサーから企画側のプロデューサーへ）の入力の読み取りと、固定する結果の形（純関数）。
// 要件 docs/requirements/production/line-producer-outlook.md の FR-PROD-LPO-040〜043。見通しの数は送られた値を信じず、受け口が計算し直した結果を固定する。
import {unknownFieldErrors} from '../../core/request-fields.mjs';
import {MAX_ROW_DELTA_YEN, SIGNALS} from './outlook-model.mjs';

export const ADVICE_FIELDS = Object.freeze(['budgetVersionNo', 'revisionNo', 'ideas', 'body']);
export const IDEA_FIELDS = Object.freeze(['text', 'touchesContent']);
export const MAX_IDEAS = 20;
// 固定する結果の大きさ（UTF-8 のバイト）。D1 の1つの値の上限（128KB）より小さく、表の CHECK（120000文字）より小さい
export const MAX_RESULT_BYTES = 120000;
export const MAX_DELTA_YEN = MAX_ROW_DELTA_YEN;

// 進言に固定できない（大きすぎる）ときの誤り。受け口はこの種類のときだけ、文をそのまま 413 で返す（ほかの例外の文は応答に出さない）
export class SnapshotLimitError extends Error {}

const problem = (where, message) => ({where, message});
const isBlank = (value) => value == null || String(value).trim() === '';

function positive(value) {
  const number = typeof value === 'number' ? value : /^\d+$/.test(String(value ?? '').trim()) ? Number(String(value).trim()) : NaN;
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

// 進言の本文 {budgetVersionNo, revisionNo, ideas: [{text, touchesContent}], body?} を読む。工夫の案ごとに「作品の中身に触れる」の真偽が必須
export function normalizeAdviceInput(raw) {
  const problems = [];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {advice: null, problems: [problem('', '本文の形（オブジェクト）を確かめてください')]};
  for (const error of unknownFieldErrors(raw, ADVICE_FIELDS)) problems.push(problem(error.field, error.message));
  const budgetVersionNo = positive(raw.budgetVersionNo);
  if (budgetVersionNo == null) problems.push(problem('budgetVersionNo', '予算書の版の番号を確かめてください'));
  const revisionNo = positive(raw.revisionNo);
  if (revisionNo == null) problems.push(problem('revisionNo', '稿の番号を確かめてください'));
  const ideas = [];
  if (raw.ideas != null) {
    if (!Array.isArray(raw.ideas)) problems.push(problem('ideas', '工夫の案は配列で入れてください'));
    else if (raw.ideas.length > MAX_IDEAS) problems.push(problem('ideas', `工夫の案は${MAX_IDEAS}までにしてください`));
    else raw.ideas.forEach((idea, index) => {
      const where = `ideas[${index}]`;
      if (idea === null || typeof idea !== 'object' || Array.isArray(idea)) { problems.push(problem(where, '工夫の案の形（オブジェクト）を確かめてください')); return; }
      for (const error of unknownFieldErrors(idea, IDEA_FIELDS, {field: where})) problems.push(problem(error.field, error.message));
      const text = typeof idea.text === 'string' ? idea.text.trim() : '';
      if (!text || text.length > 300) problems.push(problem(`${where}.text`, '工夫の案の文は1〜300文字で入れてください'));
      if (typeof idea.touchesContent !== 'boolean') problems.push(problem(`${where}.touchesContent`, '工夫の案が作品の中身に触れるかどうか（true か false）を選んでください'));
      ideas.push({text, touchesContent: idea.touchesContent === true});
    });
  }
  let body = null;
  if (!isBlank(raw.body)) {
    if (typeof raw.body !== 'string') problems.push(problem('body', '本文は文字で入れてください'));
    else if (raw.body.trim().length > 4000) problems.push(problem('body', '本文は4000文字までにしてください'));
    else body = raw.body.trim();
  }
  // 案も本文も来なかったときだけ「どちらかを」と言う。来たが断った（21件・4001文字・配列でない）ときは、その断りだけを返す
  const noIdeasGiven = raw.ideas == null || (Array.isArray(raw.ideas) && raw.ideas.length === 0);
  if (noIdeasGiven && isBlank(raw.body)) problems.push(problem('ideas', '工夫の案か本文のどちらかを入れてください'));
  return {advice: problems.length ? null : {budgetVersionNo, revisionNo, ideas, body}, problems};
}

// 固定する結果。印のある行（固定でない行）だけを持ち、予算書の行の全部は持たない（行は予算書の版から引ける）
export function snapshotResult({work, revision, baseRevision, budgetVersion, dayMinutes, outlook, drivers, effects}) {
  const snapshot = {
    work, revision, baseRevision: baseRevision ?? null, budgetVersion, dayMinutes: dayMinutes ?? null,
    signal: outlook.signal, signalLabel: SIGNALS[outlook.signal], incomplete: outlook.incomplete,
    totals: outlook.totals, categories: outlook.categories, topRows: outlook.topRows, unknownList: outlook.unknownList,
    markedRows: outlook.rows.filter((r) => r.status !== 'fixed'),
    drivers, effects,
  };
  if (new TextEncoder().encode(JSON.stringify(snapshot)).length > MAX_RESULT_BYTES) throw new SnapshotLimitError('進言に固定する結果が大きすぎます（印のある行を減らしてください）');
  if (Math.abs(outlook.totals.deltaYen) > MAX_DELTA_YEN) throw new SnapshotLimitError('総額の差が大きすぎて、進言に固定できません（±1兆円まで。印と予算書の額を確かめてください）');
  return snapshot;
}

const parse = (text, fallback) => { try { return JSON.parse(text); } catch { return fallback; } };

// 一覧の1行。結果の全部（result）は持たず、一覧に要る稿・信号・差額・工夫の案の数だけを返す。信号・差額・案は予算書を読める人にだけ返す
export function adviceListView(row, {showResult = false, authorName = null} = {}) {
  const base = {id: Number(row.id), workId: Number(row.work_id), revisionId: Number(row.revision_id), createdAt: row.created_at, authorName};
  if (!showResult) return base;
  const ideas = parse(row.ideas_json, []);
  return {
    ...base, revisionNo: row.revision_no == null ? null : Number(row.revision_no), revisionLabel: row.revision_label ?? null,
    signal: row.signal, signalLabel: SIGNALS[row.signal], incomplete: Number(row.incomplete) === 1,
    deltaYen: row.delta_yen == null ? null : Number(row.delta_yen), ideaCount: ideas.length, touchesContent: ideas.some((idea) => idea.touchesContent === true),
  };
}

// 応答の1件。信号・差額・結果は予算書を読める人にだけ返す（受け口が showResult で決める）。読めない人には、いつ誰が出したかだけ返す
export function adviceView(row, {showResult = false, authorName = null} = {}) {
  const base = {id: Number(row.id), workId: Number(row.work_id), revisionId: Number(row.revision_id), createdAt: row.created_at, authorName};
  if (!showResult) return base;
  return {
    ...base, budgetVersionId: Number(row.budget_version_id), baseRevisionId: row.base_revision_id == null ? null : Number(row.base_revision_id),
    dayMinutes: row.day_minutes == null ? null : Number(row.day_minutes), signal: row.signal, signalLabel: SIGNALS[row.signal], incomplete: Number(row.incomplete) === 1,
    deltaYen: row.delta_yen == null ? null : Number(row.delta_yen), ideas: parse(row.ideas_json, []), body: row.body ?? null, result: parse(row.result_json, null),
  };
}
