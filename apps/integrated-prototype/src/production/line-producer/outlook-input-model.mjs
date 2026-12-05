// 見通しの入力（予算書の行の印・基準稿と1日の撮影分の設定）の読み取り（純関数）。FR-PROD-LPO-031・032。
// 印は予算書の版に属する行にだけ付けられる。知らない欄・知らない値・同じ行の重複は、全部まとめて誤りとして返す。
import {unknownFieldErrors} from '../../core/request-fields.mjs';
import {BUDGET_CATEGORIES} from '../../planning/budget/budget-model.mjs';
import {BASES, MARK_DRIVERS} from './outlook-model.mjs';
import {readDayMinutes, DAY_MINUTES_RANGE} from './route-helpers.mjs';

export const MARKS_FIELDS = Object.freeze(['budgetVersionNo', 'marks']);
export const MARK_FIELDS = Object.freeze(['categoryCode', 'lineNo', 'driver', 'basis']);
export const SETTING_FIELDS = Object.freeze(['budgetVersionNo', 'baseRevisionNo', 'dayMinutes']);
export const MAX_MARKS_PER_REQUEST = 300;

const problem = (where, message) => ({where, message});
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const CATEGORY_CODES = new Set(BUDGET_CATEGORIES.map((c) => c.code));

export function positiveNumber(value) {
  const number = typeof value === 'number' ? value : /^\d+$/.test(String(value ?? '').trim()) ? Number(String(value).trim()) : NaN;
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

// {budgetVersionNo, marks:[{categoryCode, lineNo, driver, basis?}]}。lineKeys: 予算書の版の行の「区分\u0001行番号」の集合
export function normalizeMarksInput(raw, lineKeys) {
  const problems = [];
  if (!isObject(raw)) return {input: null, problems: [problem('', '本文の形（オブジェクト）を確かめてください')]};
  for (const error of unknownFieldErrors(raw, MARKS_FIELDS)) problems.push(problem(error.field, error.message));
  const budgetVersionNo = positiveNumber(raw.budgetVersionNo);
  if (budgetVersionNo == null) problems.push(problem('budgetVersionNo', '予算書の版の番号を確かめてください'));
  const marks = [];
  if (!Array.isArray(raw.marks) || raw.marks.length === 0) problems.push(problem('marks', '印は1つ以上の配列で入れてください'));
  else if (raw.marks.length > MAX_MARKS_PER_REQUEST) problems.push(problem('marks', `1回に付けられる印は${MAX_MARKS_PER_REQUEST}までです`));
  else {
    const seen = new Set();
    raw.marks.forEach((mark, index) => {
      const where = `marks[${index}]`;
      if (!isObject(mark)) { problems.push(problem(where, '印の形（オブジェクト）を確かめてください')); return; }
      for (const error of unknownFieldErrors(mark, MARK_FIELDS, {field: where})) problems.push(problem(error.field, error.message));
      const categoryCode = typeof mark.categoryCode === 'string' ? mark.categoryCode.trim() : '';
      const lineNo = positiveNumber(mark.lineNo);
      let ok = true;
      if (!CATEGORY_CODES.has(categoryCode)) { problems.push(problem(`${where}.categoryCode`, '費目の区分（A〜K）を確かめてください')); ok = false; }
      if (lineNo == null) { problems.push(problem(`${where}.lineNo`, '行の番号を確かめてください')); ok = false; }
      if (ok) {
        const key = `${categoryCode}\u0001${lineNo}`;
        if (!lineKeys.has(key)) problems.push(problem(where, `予算書の版に ${categoryCode}-${lineNo} の行がありません`));
        else if (seen.has(key)) problems.push(problem(where, `${categoryCode}-${lineNo} の印が重複しています`));
        seen.add(key);
      }
      if (!MARK_DRIVERS.includes(mark.driver)) problems.push(problem(`${where}.driver`, `量の種類を確かめてください（${MARK_DRIVERS.join('・')}）`));
      const fixed = mark.driver === 'fixed';
      const basisGiven = mark.basis != null && String(mark.basis).trim() !== '';
      if (fixed && basisGiven) problems.push(problem(`${where}.basis`, '印を外す（fixed）ときは、比べ方を入れません'));
      if (!fixed && MARK_DRIVERS.includes(mark.driver) && !Object.hasOwn(BASES, mark.basis)) problems.push(problem(`${where}.basis`, `比べ方を選んでください（${Object.keys(BASES).join('・')}）`));
      marks.push({categoryCode, lineNo, driver: mark.driver, basis: fixed ? null : mark.basis});
    });
  }
  return {input: problems.length ? null : {budgetVersionNo, marks}, problems};
}

// {budgetVersionNo, baseRevisionNo?, dayMinutes?}。どちらも空の保存は断る（前の値を残す決まりなので、空の行は意味を持たない）
export function normalizeSettingInput(raw) {
  const problems = [];
  if (!isObject(raw)) return {input: null, problems: [problem('', '本文の形（オブジェクト）を確かめてください')]};
  for (const error of unknownFieldErrors(raw, SETTING_FIELDS)) problems.push(problem(error.field, error.message));
  const budgetVersionNo = positiveNumber(raw.budgetVersionNo);
  if (budgetVersionNo == null) problems.push(problem('budgetVersionNo', '予算書の版の番号を確かめてください'));
  let baseRevisionNo = null;
  if (raw.baseRevisionNo != null && String(raw.baseRevisionNo).trim() !== '') {
    baseRevisionNo = positiveNumber(raw.baseRevisionNo);
    if (baseRevisionNo == null) problems.push(problem('baseRevisionNo', '基準稿の番号を確かめてください'));
  }
  let dayMinutes = null;
  if (raw.dayMinutes != null && String(raw.dayMinutes).trim() !== '') {
    dayMinutes = readDayMinutes(raw.dayMinutes);
    if (dayMinutes === undefined) { problems.push(problem('dayMinutes', `1日の撮影分は${DAY_MINUTES_RANGE.min}〜${DAY_MINUTES_RANGE.max}の整数（分）で入れてください`)); dayMinutes = null; }
  }
  if (baseRevisionNo == null && dayMinutes == null && !problems.some((p) => p.where === 'baseRevisionNo' || p.where === 'dayMinutes')) {
    problems.push(problem('baseRevisionNo', '基準稿か1日の撮影分のどちらかを入れてください'));
  }
  return {input: problems.length ? null : {budgetVersionNo, baseRevisionNo, dayMinutes}, problems};
}
