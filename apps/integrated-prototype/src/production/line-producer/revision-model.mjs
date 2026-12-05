// 台本の稿（改稿）の入力の読み取りと、応答の形（純関数。表は読まない）。要件 docs/requirements/production/line-producer-outlook.md の FR-PROD-LPO-001・002。
// 稿のシーンは、台本の JSON と同じ形 {sceneNo, dayNight, location, synopsis, cast, estimatedMinutes, pageEighths}。知らない欄は黙って捨てず、誤りにする。
import {unknownFieldErrors} from '../../core/request-fields.mjs';

export const REVISION_FIELDS = Object.freeze(['label', 'receivedOn', 'note', 'sourceDocumentId', 'scenes']);
export const SCENE_FIELDS = Object.freeze(['sceneNo', 'dayNight', 'location', 'synopsis', 'cast', 'estimatedMinutes', 'pageEighths']);
export const MAX_SCENES = 500;
export const MAX_ROLES_PER_SCENE = 60;
export const DAY_NIGHT = Object.freeze({D: '昼', N: '夜', DN: '昼夜'});
// 夜に数える昼夜区分（夜シーン数の駆動量）
export const NIGHT_CODES = Object.freeze(['N', 'DN']);

const problem = (where, message) => ({where, message});
const isBlank = (value) => value == null || String(value).trim() === '';

function textOrNull(value, max, where, problems, label) {
  if (isBlank(value)) return null;
  if (typeof value !== 'string' && typeof value !== 'number') { problems.push(problem(where, `${label}は文字で入れてください`)); return null; }
  const text = String(value).trim();
  if (text.length > max) { problems.push(problem(where, `${label}は${max}文字までにしてください`)); return null; }
  return text;
}

function positiveInt(value, max, where, problems, label) {
  if (isBlank(value)) return null;
  const number = typeof value === 'number' ? value : /^\d+$/.test(String(value).trim()) ? Number(String(value).trim()) : NaN;
  if (!Number.isSafeInteger(number) || number < 1 || number > max) { problems.push(problem(where, `${label}は1〜${max}の整数か空にしてください`)); return null; }
  return number;
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

function readScene(raw, index, seen, problems) {
  const where = `scenes[${index}]`;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) { problems.push(problem(where, 'シーンの形（オブジェクト）を確かめてください')); return null; }
  for (const error of unknownFieldErrors(raw, SCENE_FIELDS, {field: where})) problems.push(problem(error.field, error.message));
  // 全角・半角の書き分け（「１２」と「12」）で、稿どうしの差分が全部「消えた＋足された」にならないよう、S# は NFKC で揃えて持つ
  const sceneNo = textOrNull(raw.sceneNo, 80, `${where}.sceneNo`, problems, 'シーン番号')?.normalize('NFKC').trim() ?? null;
  if (!sceneNo) {
    if (isBlank(raw.sceneNo)) problems.push(problem(`${where}.sceneNo`, 'シーン番号が空です'));
    return null;
  }
  if (seen.has(sceneNo)) problems.push(problem(`${where}.sceneNo`, `シーン番号が重複しています: ${sceneNo}`));
  seen.add(sceneNo);
  const label = `シーン ${sceneNo}`;
  let dayNight = null;
  if (!isBlank(raw.dayNight)) {
    dayNight = String(raw.dayNight).trim().toUpperCase();
    if (!DAY_NIGHT[dayNight]) { problems.push(problem(`${where}.dayNight`, `${label}の昼夜は D・N・DN のどれかにしてください`)); dayNight = null; }
  }
  const cast = [];
  if (raw.cast != null) {
    if (!Array.isArray(raw.cast)) problems.push(problem(`${where}.cast`, `${label}の出演（cast）は配列で入れてください`));
    else {
      raw.cast.forEach((name, castIndex) => {
        const role = textOrNull(name, 120, `${where}.cast[${castIndex}]`, problems, '役の名前');
        if (role == null) { if (isBlank(name)) problems.push(problem(`${where}.cast[${castIndex}]`, `${label}に名前の空の役があります`)); return; }
        if (!cast.includes(role)) cast.push(role);
      });
      if (cast.length > MAX_ROLES_PER_SCENE) problems.push(problem(`${where}.cast`, `${label}の役は${MAX_ROLES_PER_SCENE}人までにしてください`));
    }
  }
  return {
    sceneNo, dayNight,
    location: textOrNull(raw.location, 300, `${where}.location`, problems, '場所'),
    synopsis: textOrNull(raw.synopsis, 1000, `${where}.synopsis`, problems, 'あらすじ'),
    cast,
    estimatedMinutes: positiveInt(raw.estimatedMinutes, 10000, `${where}.estimatedMinutes`, problems, '尺（分）'),
    pageEighths: positiveInt(raw.pageEighths, 100000, `${where}.pageEighths`, problems, '頁（8分の1頁）'),
  };
}

// 稿の登録の本文を読む。誤りは全部を problems（{where, message}）に集める。revision は problems が空のときだけ使う
export function normalizeRevisionInput(raw) {
  const problems = [];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {revision: null, problems: [problem('', '本文の形（オブジェクト）を確かめてください')]};
  for (const error of unknownFieldErrors(raw, REVISION_FIELDS)) problems.push(problem(error.field, error.message));
  const label = textOrNull(raw.label, 100, 'label', problems, 'ラベル');
  if (!label && isBlank(raw.label)) problems.push(problem('label', '稿のラベル（例「決定稿＋差し込み」）を入れてください'));
  let receivedOn = null;
  if (!isBlank(raw.receivedOn)) {
    receivedOn = String(raw.receivedOn).trim();
    if (!validDate(receivedOn)) { problems.push(problem('receivedOn', '受け取った日を YYYY-MM-DD で入れてください')); receivedOn = null; }
  }
  const note = textOrNull(raw.note, 1000, 'note', problems, 'メモ');
  let sourceDocumentId = null;
  if (!isBlank(raw.sourceDocumentId)) {
    const id = typeof raw.sourceDocumentId === 'number' ? raw.sourceDocumentId : /^\d+$/.test(String(raw.sourceDocumentId)) ? Number(raw.sourceDocumentId) : NaN;
    if (!Number.isSafeInteger(id) || id < 1) problems.push(problem('sourceDocumentId', '原本の番号を確かめてください'));
    else sourceDocumentId = id;
  }
  const scenes = [];
  if (!Array.isArray(raw.scenes) || raw.scenes.length === 0) problems.push(problem('scenes', 'シーンを1つ以上、配列で入れてください'));
  else if (raw.scenes.length > MAX_SCENES) problems.push(problem('scenes', `シーンは${MAX_SCENES}までにしてください`));
  else {
    const seen = new Set();
    raw.scenes.forEach((scene, index) => { const read = readScene(scene, index, seen, problems); if (read) scenes.push(read); });
  }
  return {revision: problems.length ? null : {label, receivedOn, note, sourceDocumentId, scenes}, problems};
}

// 登録した行（稿の頭・シーン・役）から、応答と計算で使う形のシーンを組む
export function scenesFromRows(sceneRows, roleRows) {
  const roles = new Map();
  for (const row of roleRows || []) roles.set(Number(row.scene_id), [...(roles.get(Number(row.scene_id)) || []), {ord: Number(row.ord), name: row.role_name}]);
  return (sceneRows || []).map((row) => ({
    id: Number(row.id), revisionId: Number(row.revision_id), ord: Number(row.ord), sceneNo: row.scene_no, dayNight: row.day_night ?? null,
    location: row.location ?? null, synopsis: row.synopsis ?? null,
    cast: (roles.get(Number(row.id)) || []).sort((a, b) => a.ord - b.ord).map((r) => r.name),
    estimatedMinutes: row.estimated_minutes == null ? null : Number(row.estimated_minutes),
    pageEighths: row.page_eighths == null ? null : Number(row.page_eighths),
  })).sort((a, b) => a.ord - b.ord);
}

export const revisionView = (row, {sceneCount} = {}) => ({
  id: Number(row.id), revisionNo: Number(row.revision_no), label: row.label, receivedOn: row.received_on ?? null, note: row.note ?? null,
  sourceDocumentId: row.source_document_id == null ? null : Number(row.source_document_id), sceneCount: sceneCount ?? Number(row.scene_count), createdAt: row.created_at,
});
