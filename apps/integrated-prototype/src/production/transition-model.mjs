// 撮影の切り替えの所要時間（会社ルートの plans/2026-11-24-shooting-transitions.md の手順3）。AI を使わない純関数。
// 決まりの中身と当て方の正本は brain の wiki/10_manual/shooting-transition-times.md。分の値は引数の rules で受け取る。
// 時刻は 'YYYY-MM-DDTHH:MM' の文字列（call-sheet-check.mjs と同じ）。分は整数。
//
// シーン（1日の並びの順）: {id, start, end, actualStart?, actualEnd?, dayNight, locationKey, cast: [役], looks: {役: 衣装・メイクのキー},
//   continuous: 前のシーンから続く流れか, prepKeys: [シーン替えで準備が要る役]}
// 食事の帯: [{start, end}]。予定の時刻に固定し、押しても動かさない（要件の要確認 20）。
// 準備の分（役ごと）: {役: {min, max}}。{min: 0, max: 0} は準備の時間を取らない人。載っていない役と min が null の役は未確定で、
//   決まりの cast_prep の幅で見積もり、unverified の印を付ける（手引きの「決まっていない人は決まりの幅で見積もる」）。
// 読めない値（形の違う時刻・終わりが始まりより前の帯やシーン・負や小数の分・最大が最小より小さい分）は推し量らず、TransitionInputError で止める。

export const TRANSITION_KINDS = Object.freeze({
  continuous: '連続',
  scene_change: 'シーン替え',
  look_change: '衣装替え',
  day_to_night: '昼→夜',
  cast_prep: '準備',
  location_move: '移動',
});

// brain の手引きの値（代表、2026-11-24）。max が null は上限が決まっていない（距離で延びる分が未定）。
export const DEFAULT_TRANSITION_RULES = Object.freeze({
  continuous: Object.freeze({min: 0, max: 0}),
  scene_change: Object.freeze({min: 5, max: 5}),
  look_change: Object.freeze({min: 15, max: 15}),
  day_to_night: Object.freeze({min: 15, max: 15}),
  cast_prep: Object.freeze({min: 15, max: 30}),
  location_move: Object.freeze({min: 30, max: null}),
});

export class TransitionInputError extends Error {
  constructor(field, message) {
    super(`${field}: ${message}`);
    this.name = 'TransitionInputError';
    this.field = field;
  }
}

// 'YYYY-MM-DDTHH:MM' → 1970-01-01 からの分。null・undefined は null、形が違えば止める
export function toMinutes(value, field = '時刻') {
  if (value == null) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new TransitionInputError(field, `${JSON.stringify(value)} は YYYY-MM-DDTHH:MM にする`);
  const year = Number(value.slice(0, 4)), month = Number(value.slice(5, 7)), date = Number(value.slice(8, 10));
  const hour = Number(value.slice(11, 13)), minute = Number(value.slice(14, 16));
  const utc = Date.UTC(year, month - 1, date);
  if (new Date(utc).getUTCDate() !== date || hour > 23 || minute > 59) throw new TransitionInputError(field, `${value} は実在しない日時`);
  return utc / 60000 + hour * 60 + minute;
}

export function fromMinutes(minutes) {
  if (minutes == null) return null;
  return new Date(minutes * 60000).toISOString().slice(0, 16);
}

const isMinutes = (value) => Number.isInteger(value) && value >= 0;

function checkRange(field, range, {allowOpenMax = false, allowNullMin = false} = {}) {
  if (!range || typeof range !== 'object') throw new TransitionInputError(field, '{min, max} にする');
  if (range.min == null && allowNullMin) return;
  if (!isMinutes(range.min)) throw new TransitionInputError(`${field}.min`, '0 以上の整数の分にする');
  if (range.max == null) { if (allowOpenMax) return; throw new TransitionInputError(`${field}.max`, '0 以上の整数の分にする'); }
  if (!isMinutes(range.max)) throw new TransitionInputError(`${field}.max`, '0 以上の整数の分にする');
  if (range.max < range.min) throw new TransitionInputError(`${field}.max`, `最大 ${range.max} が最小 ${range.min} より小さい`);
}

function checkOptions({rules = DEFAULT_TRANSITION_RULES, prep = {}} = {}) {
  for (const kind of Object.keys(TRANSITION_KINDS)) checkRange(`rules.${kind}`, rules[kind], {allowOpenMax: kind === 'location_move'});
  for (const [key, range] of Object.entries(prep)) {
    if (range && range.min == null && range.max != null) throw new TransitionInputError(`prep.${key}.min`, '最大だけを入れない（未確定なら両方を空にする）');
    checkRange(`prep.${key}`, range, {allowNullMin: true});
  }
  return {rules, prep};
}

// 食事の帯を分に直し、始まりの順に並べる
function readMeals(meals = []) {
  return meals.map((meal, index) => {
    const start = toMinutes(meal.start, `meals[${index}].start`), end = toMinutes(meal.end, `meals[${index}].end`);
    if (start == null || end == null) throw new TransitionInputError(`meals[${index}]`, '始まりと終わりを入れる');
    if (end <= start) throw new TransitionInputError(`meals[${index}].end`, '終わりが始まりより前か同じ');
    return {start, end};
  }).sort((a, b) => a.start - b.start);
}

function readScene(scene, index) {
  const field = `scenes[${index}]`;
  const read = (name) => toMinutes(scene[name] ?? null, `${field}.${name}`);
  const out = {...scene, startMin: read('start'), endMin: read('end'), actualStartMin: read('actualStart'), actualEndMin: read('actualEnd')};
  if (out.startMin != null && out.endMin != null && out.endMin <= out.startMin) throw new TransitionInputError(`${field}.end`, '終わりが始まりより前か同じ');
  if (out.actualStartMin != null && out.actualEndMin != null && out.actualEndMin <= out.actualStartMin) throw new TransitionInputError(`${field}.actualEnd`, '実績の終わりが実績の始まりより前か同じ');
  return out;
}

// [from, to) に重なる食事の分（帯の一部だけ重なれば、その分だけ）
function mealOverlap(meals, from, to) {
  return meals.reduce((sum, meal) => sum + Math.max(0, Math.min(meal.end, to) - Math.max(meal.start, from)), 0);
}

// from から、食事の帯を除いて minutes 分の作業が済む時刻。切り替えは食事の間に済ませない（要件の要確認 20）
function readyAfter(meals, from, minutes) {
  let at = from, left = minutes;
  for (const meal of meals) {
    if (meal.end <= at) continue;
    if (meal.start >= at + left) break;
    left -= Math.max(0, meal.start - at);
    at = meal.end;
  }
  return at + left;
}

const rule = (rules, kind) => ({kind, label: TRANSITION_KINDS[kind], min: rules[kind].min, max: rules[kind].max});

function need(prev, next, {rules, prep}) {
  const hits = [];
  const locationUnknown = !prev.locationKey || !next.locationKey;
  const moved = !locationUnknown && prev.locationKey !== next.locationKey;
  if (moved) hits.push(rule(rules, 'location_move'));
  if (prev.dayNight === 'D' && next.dayNight === 'N') hits.push(rule(rules, 'day_to_night'));
  if (!moved) hits.push(rule(rules, next.continuous ? 'continuous' : 'scene_change'));
  const prevCast = new Set(prev.cast || []);
  for (const key of new Set(next.cast || [])) {
    if (!prevCast.has(key)) continue; // 前のシーンに出ていない人は裏で準備する
    const lookChanged = Boolean(prev.looks?.[key] && next.looks?.[key] && prev.looks[key] !== next.looks[key]);
    if (!lookChanged && !(next.prepKeys || []).includes(key)) continue;
    if (lookChanged) hits.push({...rule(rules, 'look_change'), characterKey: key});
    const own = prep[key];
    const base = rule(rules, 'cast_prep');
    if (own?.min == null) hits.push({...base, characterKey: key, unverified: true});
    else if (own.max > 0) hits.push({...base, min: own.min, max: own.max, characterKey: key});
  }
  const min = Math.max(...hits.map((h) => h.min));
  const max = hits.some((h) => h.max == null) ? null : Math.max(...hits.map((h) => h.max));
  return {hits, min, max, locationUnknown, unverified: hits.some((h) => h.unverified)};
}

// 2つのシーンの間に要る切り替え。重なれば長い方だけ（代表、2026-11-24）。
// ロケ地が片方でも分からなければ、移動を推し量らずに locationUnknown を立てる。
export function transitionNeed(prev, next, options = {}) {
  return need(prev, next, checkOptions(options));
}

// 1日分のシーンの間ごとの判定（予定の時刻で見る。実績から見込み直すのは projectWrap）。
// verdict: ok（足りる）・max_push（最小なら足りるが最大なら押す）・short（足りない）・unknown（時刻が無い）・
//   location_unknown（ロケ地が分からず、移動なら足りない）
export function checkTransitions(day, options = {}) {
  const opts = checkOptions(options);
  const scenes = (day.scenes || []).map(readScene), meals = readMeals(day.meals);
  const moveMin = opts.rules.location_move.min;
  const gaps = [];
  for (let i = 1; i < scenes.length; i += 1) {
    const prev = scenes[i - 1], next = scenes[i];
    const n = need(prev, next, opts);
    const base = {fromId: prev.id, toId: next.id, ...n};
    if (prev.endMin == null || next.startMin == null) { gaps.push({...base, gap: null, mealMinutes: 0, available: null, verdict: 'unknown', shortBy: null}); continue; }
    const gap = next.startMin - prev.endMin;
    const mealMinutes = mealOverlap(meals, prev.endMin, next.startMin);
    const available = gap - mealMinutes;
    let verdict = available < n.min ? 'short' : n.max != null && available < n.max ? 'max_push' : 'ok';
    if (n.locationUnknown && verdict !== 'short' && available < moveMin) verdict = 'location_unknown';
    gaps.push({...base, gap, mealMinutes, available, verdict, shortBy: verdict === 'short' ? n.min - available : null});
  }
  return gaps;
}

// 撮了の見込み。予定より早くは始めず、押した分だけ後ろへずらす。実績の時刻があれば使い、now より前に始まっていないシーンは now からにする。
// 撮影中（実績の始まりだけある）のシーンは、予定の長さで終わるとみて、now より前には終わらせない。
// side は 'min'（切り替えを最小で見る）か 'max'。最大が決まらない切り替えがあれば end は null（reason: 'open_max'）。
// locationUnknown には、ロケ地が分からず移動を数えていないシーンの id を並べる。
export function projectWrap(day, {side = 'min', now = null, ...options} = {}) {
  if (side !== 'min' && side !== 'max') throw new TransitionInputError('side', "'min' か 'max' にする");
  const opts = checkOptions(options);
  const scenes = (day.scenes || []).map(readScene), meals = readMeals(day.meals);
  const nowMin = toMinutes(now, 'now');
  const pushes = [], locationUnknown = [];
  if (!scenes.length) return {end: null, reason: 'no_scenes', pushes, locationUnknown};
  let cur = null, prev = null;
  for (const scene of scenes) {
    const {startMin: start, endMin: end, actualStartMin, actualEndMin} = scene;
    if (actualEndMin != null) {
      pushes.push({id: scene.id, push: end == null ? null : actualEndMin - end});
      cur = actualEndMin; prev = scene; continue;
    }
    if (start == null || end == null) return {end: null, reason: 'no_time', pushes, locationUnknown};
    let projected;
    if (actualStartMin != null) projected = actualStartMin;
    else {
      projected = start;
      if (prev && cur != null) {
        const n = need(prev, scene, opts);
        if (n.locationUnknown) locationUnknown.push(scene.id);
        const minutes = side === 'max' ? n.max : n.min;
        if (minutes == null) return {end: null, reason: 'open_max', pushes, locationUnknown};
        projected = Math.max(start, readyAfter(meals, cur, minutes));
      }
      if (nowMin != null) projected = Math.max(projected, nowMin);
    }
    pushes.push({id: scene.id, push: projected - start});
    cur = projected + (end - start);
    if (actualStartMin != null && nowMin != null) cur = Math.max(cur, nowMin);
    prev = scene;
  }
  return {end: fromMinutes(cur), reason: null, pushes, locationUnknown};
}

// 決まりの版の行（種類ごとの最新の版。shooting_transition_rule_versions）→ 計算に渡す rules。行の無い種類は既定値で埋め、
// どの種類が組織の版か既定値かを sources に返す（既定値は brain の手引きの値で、組織が決めた値ではない）。
export function rulesFromVersions(rows = []) {
  const rules = {}, sources = {};
  for (const kind of Object.keys(TRANSITION_KINDS)) {
    const row = rows.find((r) => r.kind === kind);
    rules[kind] = row ? {min: row.min_minutes, max: row.max_minutes ?? null} : {...DEFAULT_TRANSITION_RULES[kind]};
    sources[kind] = row ? {versionNo: row.version_no, note: row.note ?? null, createdAt: row.created_at} : null;
  }
  checkOptions({rules});
  return {rules, sources};
}

// 役ごとの準備の分の行（役ごとの最新の版。production_character_prep_versions）→ 計算に渡す prep
export function prepFromVersions(rows = []) {
  const prep = {};
  for (const row of rows) prep[row.character_key] = {min: row.prep_min_minutes ?? null, max: row.prep_max_minutes ?? null};
  checkOptions({prep});
  return prep;
}
