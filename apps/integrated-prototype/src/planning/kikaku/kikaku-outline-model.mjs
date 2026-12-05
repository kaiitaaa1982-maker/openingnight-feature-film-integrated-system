// 企画の骨子の判定と組み立て（純関数。会社ルートの plans/2026-11-23-kikaku-outline.md、要件 docs/requirements/planning/kikaku-outline.md）。
// 骨子は6節の箇条書き。節ごとに版を足すだけで上書きしない。行は AI の下書き／人が確かめた の印と、「次」の節だけ済みの印を持つ。
// 金額は行の文字として持つだけで、数として読まない（数字の正本は試算の版）
import {unknownFieldErrors} from '../../core/request-fields.mjs';

export const OUTLINE_SECTIONS = Object.freeze([
  {code: 'logline', label: 'ひとこと'},
  {code: 'deal', label: '座組とお金'},
  {code: 'team', label: '体制'},
  {code: 'direction', label: '方向'},
  {code: 'recoup', label: '回収'},
  {code: 'next', label: '次'},
]);
export const OUTLINE_LINE_STATES = Object.freeze(['ai_draft', 'human_confirmed']);
export const MAX_OUTLINE_LINES = 30;
export const MAX_OUTLINE_BODY = 500;
export const OUTLINE_FIELDS = Object.freeze(['expectedRevision', 'lines']);
export const OUTLINE_LINE_FIELDS = Object.freeze(['body', 'state', 'done']);
export const OUTLINE_DONE_FIELDS = Object.freeze(['expectedRevision', 'position', 'done']);

const SECTION_CODES = new Set(OUTLINE_SECTIONS.map((s) => s.code));
export const isOutlineSection = (code) => typeof code === 'string' && SECTION_CODES.has(code);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isRevision = (v) => Number.isSafeInteger(v) && v >= 0;

// 節の版を足す本文: {expectedRevision, lines: [{body, state?, done?}]}。state を省くと AI の下書き（事実と同じ）。
// done は「次」の節の行だけ true にできる。行の並びは送った順（1から）
export function normalizeOutlineInput(raw, section) {
  const errors = [];
  if (!isOutlineSection(section)) return {ok: false, errors: [{field: 'section', message: `節は ${OUTLINE_SECTIONS.map((s) => s.label).join('・')} のどれかです`}], value: null};
  if (!isObject(raw)) return {ok: false, errors: [{field: 'body', message: '本文を JSON のオブジェクトで送ってください'}], value: null};
  errors.push(...unknownFieldErrors(raw, OUTLINE_FIELDS));
  if (!isRevision(raw.expectedRevision)) errors.push({field: 'expectedRevision', message: '読んだ版の番号（0 以上の整数）を送ってください'});
  if (!Array.isArray(raw.lines)) errors.push({field: 'lines', message: '行を配列で送ってください'});
  const lines = [];
  if (Array.isArray(raw.lines)) {
    if (raw.lines.length > MAX_OUTLINE_LINES) errors.push({field: 'lines', message: `行は1つの節に${MAX_OUTLINE_LINES}行までです`});
    raw.lines.slice(0, MAX_OUTLINE_LINES).forEach((line, i) => {
      const at = `lines.${i}`;
      if (!isObject(line)) { errors.push({field: at, message: '行は {body, state, done} の形です'}); return; }
      errors.push(...unknownFieldErrors(line, OUTLINE_LINE_FIELDS, {field: at}));
      const body = typeof line.body === 'string' ? line.body.trim() : '';
      if (!body || body.length > MAX_OUTLINE_BODY) errors.push({field: `${at}.body`, message: `行を1〜${MAX_OUTLINE_BODY}字で書いてください`});
      const state = line.state === undefined ? 'ai_draft' : line.state;
      if (!OUTLINE_LINE_STATES.includes(state)) errors.push({field: `${at}.state`, message: '印は ai_draft（AI の下書き）か human_confirmed（人が確かめた）です'});
      if (line.done !== undefined && typeof line.done !== 'boolean') errors.push({field: `${at}.done`, message: '済みは true か false です'});
      if (line.done === true && section !== 'next') errors.push({field: `${at}.done`, message: '済みを付けられるのは「次」の節の行だけです'});
      lines.push({position: i + 1, body, state, done: line.done === true});
    });
  }
  return {ok: errors.length === 0, errors, value: errors.length ? null : {expectedRevision: raw.expectedRevision, lines}};
}

// 済みの付け外しの本文: {expectedRevision, position, done}。読んだ版の上でだけ付け外す
export function normalizeDoneInput(raw) {
  if (!isObject(raw)) return {ok: false, errors: [{field: 'body', message: '本文を JSON のオブジェクトで送ってください'}], value: null};
  const errors = [...unknownFieldErrors(raw, OUTLINE_DONE_FIELDS)];
  if (!Number.isSafeInteger(raw.expectedRevision) || raw.expectedRevision < 1) errors.push({field: 'expectedRevision', message: '読んだ版の番号（1 以上の整数）を送ってください'});
  if (!Number.isSafeInteger(raw.position) || raw.position < 1 || raw.position > MAX_OUTLINE_LINES) errors.push({field: 'position', message: `行の番号（1〜${MAX_OUTLINE_LINES}）を送ってください`});
  if (typeof raw.done !== 'boolean') errors.push({field: 'done', message: '済みは true か false です'});
  return {ok: errors.length === 0, errors, value: errors.length ? null : {expectedRevision: raw.expectedRevision, position: raw.position, done: raw.done}};
}

// いまの行から、1行の済みだけを変えた次の版の行（行が無ければ null）。ほかの行・印は変えない
export function toggledLines(lines, position, done) {
  if (!lines.some((l) => l.position === position)) return null;
  return lines.map((l) => (l.position === position ? {...l, done} : {...l}));
}

// DB の行（各節の最新の版と、その版の行）から、6節の並びの骨子を組み立てる。版の無い節は revision 0・行なし
export function outlineView(versions, lines) {
  const sections = OUTLINE_SECTIONS.map(({code, label}) => {
    const v = versions.find((x) => x.section === code) ?? null;
    const own = v ? lines.filter((l) => Number(l.version_id) === Number(v.id)).sort((a, b) => Number(a.position) - Number(b.position)) : [];
    return {code, label, revision: v ? Number(v.revision) : 0, updatedAt: v?.created_at ?? null,
      lines: own.map((l) => ({position: Number(l.position), body: l.body, state: l.state, done: Number(l.done) === 1}))};
  });
  const next = sections.find((s) => s.code === 'next');
  return {sections, remaining: next.lines.filter((l) => !l.done).length};
}

// 画面の「直す」の結果から、送る行を作る。もとの行と本文が同じなら印と済みを残し、本文を直した行と新しい行は
// 人が確かめた にする（人が書いた行）。confirmed に入れた位置の AI の下書きは 人が確かめた にする。空の行は送らない
export function editedLines(original, drafts) {
  return drafts.filter((d) => typeof d.body === 'string' && d.body.trim()).map((d) => {
    const before = d.from == null ? null : original.find((l) => l.position === d.from) ?? null;
    const same = before && before.body === d.body.trim();
    return {body: d.body.trim(), state: same && !d.confirmed ? before.state : 'human_confirmed', done: same ? before.done : Boolean(before?.done)};
  });
}
