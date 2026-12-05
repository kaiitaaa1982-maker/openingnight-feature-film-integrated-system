// ロケハン香盤の決まり（移行 20261126T1946。会社ルートの plans/2026-11-23-location-scout.md の手順4・判断4。画面は ScoutSchedule.jsx、受け口は scout-routes.mjs）。
// 人が地点を並べ、出発の時刻と各地点の滞在を入れる。地点の間の移動の分は地図（Routes API）が出し、人が直せる（出所は map・manual）。
// 到着と出発の時刻は持たず、出発＋最初の移動＋滞在＋移動から毎回導く。分が1つでも未定なら、そこから先の時刻は「未定」（推し量って埋めない）。
// 時刻は出発の日の 0:00 からの分で数え、日をまたいでも数え続ける（1440 以上は「翌」）。引数だけから結果を決める純関数。
import {unknownFieldErrors} from '../../core/request-fields.mjs';

export const SCOUT_LIMITS = Object.freeze({stops: 30, perWork: 100, minutes: 720, key: 64, place: 160, members: 500, note: 1000, stopNote: 500});
export const TRAVEL_SOURCES = Object.freeze(['map', 'manual']);
export const SCOUT_FIELDS = Object.freeze(['date', 'departTime', 'departPlace', 'firstTravelMinutes', 'members', 'note', 'stops']);
export const SCOUT_STOP_FIELDS = Object.freeze(['locationKey', 'pointKey', 'stayMinutes', 'travelMinutes', 'travelSource', 'note']);
// 本文の知らない欄は黙って捨てずに誤りにする（docs/rules/architecture.md「受け口の本文の知らない欄」）。誤りは unknownFields つきの Error（受け口が 400 にする）
const rejectUnknown = (raw, allowed, field = null) => {
  const errors = unknownFieldErrors(raw, allowed, {field});
  if (errors.length) throw Object.assign(new Error(`${errors.map((e) => e.field).join('・')} は${errors[0].message}`), {unknownFields: errors});
};
export const TRAVEL_SOURCE_LABELS = Object.freeze({map: '地図', manual: '手'});

// 地点の参照（ロケ地の key と地点の識別子）を1つの文字にする。表計算の候補の値にも使う（タブ・改行を含まない区切り）
const SEP = '\u001f';
export const pointRef = (locationKey, pointKey) => `${locationKey ?? ''}${SEP}${pointKey ?? ''}`;
export const splitPointRef = (ref) => { const [locationKey = '', pointKey = ''] = String(ref ?? '').split(SEP); return {locationKey, pointKey}; };
const refOf = (stop) => pointRef(stop?.locationKey, stop?.pointKey);

// 'H:MM'・'HH:MM'（全角も）→ 分。空は null、読めないものは NaN
export function parseClock(value) {
  if (value == null) return null;
  const text = String(value).normalize('NFKC').trim();
  if (!text) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (!match) return Number.NaN;
  const hours = Number(match[1]), minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : Number.NaN;
}
const clockValue = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

// 分 → '9:00'・'翌1:10'・'2日後1:05'。null は「未定」
export function clockText(minutes) {
  if (minutes == null || !Number.isFinite(minutes)) return '未定';
  const day = Math.floor(minutes / 1440), rest = minutes % 1440;
  const prefix = day === 0 ? '' : day === 1 ? '翌' : `${day}日後`;
  return `${prefix}${Math.floor(rest / 60)}:${String(rest % 60).padStart(2, '0')}`;
}

const text = (value, label, max) => {
  if (value != null && typeof value !== 'string') throw Error(`${label}を確認してください`);
  const s = (value || '').trim();
  if (s.length > max) throw Error(`${label}は${max}文字までです`);
  return s || null;
};
const minutes = (value, label) => {
  if (value == null || value === '') return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > SCOUT_LIMITS.minutes) throw Error(`${label}は0〜${SCOUT_LIMITS.minutes}分の整数で入れてください`);
  return value;
};
const isDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};

// 受け口と画面で同じ判定。pointRefs: 保存済みの地点の参照の集まり（無ければ地点の有無は見ない）。誤りは日本語の文で投げる
export function normalizeScout(input, {pointRefs = null} = {}) {
  if (!input || typeof input !== 'object') throw Error('ロケハンを確認してください');
  rejectUnknown(input, SCOUT_FIELDS);
  if (!isDate(input.date)) throw Error('日付を確認してください');
  const clock = parseClock(input.departTime);
  if (Number.isNaN(clock)) throw Error('出発の時刻は 8:30 の形で入れてください');
  const list = input.stops == null ? [] : input.stops;
  if (!Array.isArray(list)) throw Error('地点を確認してください');
  if (list.length > SCOUT_LIMITS.stops) throw Error(`地点は${SCOUT_LIMITS.stops}か所までです`);
  const stops = list.map((raw, index) => {
    const label = `地点${index + 1}`;
    if (!raw || typeof raw !== 'object') throw Error(`${label}を確認してください`);
    rejectUnknown(raw, SCOUT_STOP_FIELDS, `stops.${index}`);
    const locationKey = typeof raw.locationKey === 'string' ? raw.locationKey.trim() : '', pointKey = typeof raw.pointKey === 'string' ? raw.pointKey.trim() : '';
    if (!locationKey || !pointKey || locationKey.length > SCOUT_LIMITS.key * 2 || pointKey.length > 80) throw Error(`${label}: 地点を選んでください`);
    if (pointRefs && !pointRefs.has(pointRef(locationKey, pointKey))) throw Error(`${label}: 地点がありません。ロケハンの地点で保存してから選んでください`);
    // 最後の地点の移動も範囲と出所を確かめてから捨てる（次の地点が無いので持たない）
    const last = index === list.length - 1;
    const typed = minutes(raw.travelMinutes, `${label}の移動`);
    let source = null;
    if (typed != null) {
      source = raw.travelSource == null || raw.travelSource === '' ? 'manual' : raw.travelSource;
      if (!TRAVEL_SOURCES.includes(source)) throw Error(`${label}の移動の出所を確認してください`);
    }
    return {no: index + 1, locationKey, pointKey, stayMinutes: minutes(raw.stayMinutes, `${label}の滞在`), travelMinutes: last ? null : typed, travelSource: last ? null : source, note: text(raw.note, `${label}のメモ`, SCOUT_LIMITS.stopNote)};
  });
  return {
    date: input.date, departTime: clock == null ? null : clockValue(clock), departPlace: text(input.departPlace, '出発の場所', SCOUT_LIMITS.place),
    firstTravelMinutes: minutes(input.firstTravelMinutes, '最初の移動'), members: text(input.members, '同行', SCOUT_LIMITS.members), note: text(input.note, 'メモ', SCOUT_LIMITS.note), stops,
  };
}

// 画面の保存の前の確かめ（誤りの文の並び。無ければ []）
export function scoutProblems(draft, pointRefs = null) {
  try { normalizeScout(draft, {pointRefs}); return []; } catch (error) { return [error.message]; }
}

// 到着・出発の時刻の並びと合計。rows: {no, arrive, leave, travel, source}（分か null）
export function scoutTimeline({departTime, firstTravelMinutes, stops = []}) {
  const clock = parseClock(departTime);
  const start = clock == null || Number.isNaN(clock) ? null : clock;
  let at = start != null && firstTravelMinutes != null ? start + firstTravelMinutes : null;
  let stayMinutes = 0, travelMinutes = 0, unknownLegs = 0, unknownStays = 0;
  if (stops.length) { if (firstTravelMinutes == null) unknownLegs += 1; else travelMinutes += firstTravelMinutes; }
  const rows = stops.map((stop, index) => {
    const last = index === stops.length - 1;
    const arrive = at;
    if (stop.stayMinutes == null) unknownStays += 1; else stayMinutes += stop.stayMinutes;
    const leave = arrive != null && stop.stayMinutes != null ? arrive + stop.stayMinutes : null;
    const travel = last ? null : stop.travelMinutes ?? null;
    if (!last) { if (travel == null) unknownLegs += 1; else travelMinutes += travel; }
    at = !last && leave != null && travel != null ? leave + travel : null;
    return {no: index + 1, arrive, leave, travel, source: last || travel == null ? null : stop.travelSource ?? null};
  });
  const end = rows.length ? rows.at(-1).leave : null;
  return {rows, totals: {stayMinutes, travelMinutes, unknownLegs, unknownStays, end, spanMinutes: end != null && start != null ? end - start : null}};
}

// 地点の並びを替えたあとの形。つながり（この地点→次の地点）が別の地点へ変わった区間の移動を消し、1か所目が別の地点へ変われば最初の移動も消す。
// 前に次の地点が無かった（最後の行・地点を選ぶ前の行）区間は、打っている途中とみて残す（使うのは次の地点が並んでから）。行は id（画面の行の識別子）で見分ける
const BLANK = pointRef('', '');
const isSet = (ref) => ref != null && ref !== BLANK;
export function withStops(draft, nextStops) {
  const before = draft.stops || [];
  const nextOf = new Map(before.map((stop, index) => [stop.id, index < before.length - 1 ? refOf(before[index + 1]) : null]));
  const refById = new Map(before.map((stop) => [stop.id, refOf(stop)]));
  const stops = nextStops.map((stop, index) => {
    const next = index < nextStops.length - 1 ? refOf(nextStops[index + 1]) : null;
    const was = refById.get(stop.id), wasNext = nextOf.get(stop.id);
    const keep = !refById.has(stop.id) || ((was === refOf(stop) || !isSet(was)) && (wasNext === next || !isSet(wasNext)));
    return keep || (stop.travelMinutes == null && stop.travelSource == null) ? stop : {...stop, travelMinutes: null, travelSource: null};
  });
  const firstWas = before.length ? refOf(before[0]) : null;
  const firstKept = !isSet(firstWas) || (stops.length > 0 && firstWas === refOf(stops[0]));
  return {...draft, stops, firstTravelMinutes: firstKept ? draft.firstTravelMinutes ?? null : null};
}
export function moveStop(draft, index, delta) {
  const list = draft.stops || [], to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return draft;
  const next = list.slice();
  [next[index], next[to]] = [next[to], next[index]];
  return withStops(draft, next);
}
export const removeStop = (draft, index) => withStops(draft, (draft.stops || []).filter((_, i) => i !== index));

// 地図で移動の分を出す区間（両端の地点に座標があるもの）。手で直した区間は includeManual のときだけ
export function mapLegs(stops, coordsByRef, {includeManual = false} = {}) {
  const legs = [];
  for (let index = 0; index < stops.length - 1; index += 1) {
    if (!includeManual && stops[index].travelSource === 'manual') continue;
    const fromRef = refOf(stops[index]), toRef = refOf(stops[index + 1]);
    const from = coordsByRef.get(fromRef), to = coordsByRef.get(toRef);
    if (from?.lat != null && from?.lng != null && to?.lat != null && to?.lng != null) legs.push({index, fromRef, toRef, from: {lat: from.lat, lng: from.lng}, to: {lat: to.lat, lng: to.lng}});
  }
  return legs;
}
// 地図の結果（mapLegs の区間に minutes を足したもの。道が無ければ minutes は null）を入れる。null の区間は今の値のまま。
// 出している間に区間の地点（fromRef→toRef）が替わったら、その区間には入れない（古い区間の分を新しい区間に付けない）
export function withLegMinutes(stops, results) {
  const byIndex = new Map(results.filter((r) => Number.isSafeInteger(r.minutes) && r.minutes >= 0 && r.minutes <= SCOUT_LIMITS.minutes).map((r) => [r.index, r]));
  return stops.map((stop, index) => {
    const result = byIndex.get(index);
    const same = result && index < stops.length - 1 && refOf(stop) === result.fromRef && refOf(stops[index + 1]) === result.toRef;
    return same ? {...stop, travelMinutes: result.minutes, travelSource: 'map'} : stop;
  });
}

// 表計算（EditSheet）の行。地点は候補から選ぶ列（値は pointRef）、着・発・出所は読むだけ
export function stopSheetRows(draft) {
  const {rows} = scoutTimeline(draft);
  return (draft.stops || []).map((stop, index) => ({
    id: stop.id, point: refOf(stop) === SEP ? '' : refOf(stop), stay: stop.stayMinutes ?? null, travel: stop.travelMinutes ?? null,
    source: TRAVEL_SOURCE_LABELS[stop.travelSource] || '', arrive: clockText(rows[index].arrive), leave: clockText(rows[index].leave), note: stop.note || '',
  }));
}
// 表で直した行 → 地点の並び。移動の分を直した区間は出所を手にする。並び・行き先が変われば移動を消す（withStops）
export function editStopsFromSheet(draft, sheetRows) {
  const byId = new Map((draft.stops || []).map((stop) => [stop.id, stop]));
  const next = sheetRows.map((row) => {
    const prev = byId.get(row.id);
    const {locationKey, pointKey} = splitPointRef(row.point);
    const travel = row.travel == null || row.travel === '' ? null : row.travel;
    const changed = !prev || (prev.travelMinutes ?? null) !== travel;
    const travelSource = travel == null ? null : changed ? 'manual' : prev.travelSource ?? 'manual';
    return {id: row.id, locationKey, pointKey, stayMinutes: row.stay == null || row.stay === '' ? null : row.stay, travelMinutes: travel, travelSource, note: row.note ? String(row.note) : null};
  });
  return withStops(draft, next);
}

// 受け口の行 → 画面の形（日付・出発の順。地点は番号の順）
export function scoutsFromRows(scoutRows, stopRows) {
  const stops = new Map();
  for (const row of stopRows) {
    if (!stops.has(row.scout_key)) stops.set(row.scout_key, []);
    stops.get(row.scout_key).push({no: Number(row.stop_no), locationKey: row.location_key, pointKey: row.point_key, stayMinutes: row.stay_minutes == null ? null : Number(row.stay_minutes),
      travelMinutes: row.travel_minutes == null ? null : Number(row.travel_minutes), travelSource: row.travel_source ?? null, note: row.note ?? null});
  }
  return scoutRows.map((row) => ({
    key: row.scout_key, version: Number(row.version), date: row.scout_date, departTime: row.depart_time ?? null, departPlace: row.depart_place ?? null,
    firstTravelMinutes: row.first_travel_minutes == null ? null : Number(row.first_travel_minutes), members: row.members ?? null, note: row.note ?? null,
    stops: (stops.get(row.scout_key) || []).sort((a, b) => a.no - b.no),
  })).sort((a, b) => a.date.localeCompare(b.date) || (a.departTime ?? '99').localeCompare(b.departTime ?? '99') || a.key.localeCompare(b.key));
}

// 印刷の表（productionPrintHtml の1シート。A4 縦・黒1色）。pointLabel(ref) → 地点の名前
export function scoutPrintSheet(scout, pointLabel) {
  const {rows, totals} = scoutTimeline(scout);
  const clock = parseClock(scout.departTime);
  const depart = [clock == null ? '' : clockText(clock), scout.departPlace || ''].filter(Boolean).join(' ');
  const body = [
    {no: '', arrive: '', leave: clock == null ? '未定' : clockText(clock), point: `出発 ${scout.departPlace || ''}`.trim(), stay: '', travel: scout.stops.length ? scout.firstTravelMinutes ?? '未定' : '', source: scout.stops.length && scout.firstTravelMinutes != null ? '手' : '', note: ''},
    ...scout.stops.map((stop, index) => ({
      no: index + 1, arrive: clockText(rows[index].arrive), leave: clockText(rows[index].leave), point: pointLabel(refOf(stop)) || '（地点なし）',
      stay: stop.stayMinutes ?? '未定', travel: index === scout.stops.length - 1 ? '' : stop.travelMinutes ?? '未定', source: TRAVEL_SOURCE_LABELS[rows[index].source] || '', note: stop.note || '',
    })),
  ];
  return {
    name: 'ロケハン', title: `ロケハン香盤 ${scout.date}`,
    conditions: [['日', scout.date], ['出発', depart], ['同行', scout.members || '']],
    columns: [
      {key: 'no', label: '順', align: 'center'}, {key: 'arrive', label: '着'}, {key: 'leave', label: '発'}, {key: 'point', label: '地点', wrap: true},
      {key: 'stay', label: '滞在 分', type: 'int'}, {key: 'travel', label: '次まで 分', type: 'int'}, {key: 'source', label: '移動', align: 'center'}, {key: 'note', label: 'メモ', wrap: true},
    ],
    rows: body,
    totals: [{label: '合計', values: {point: `終わり ${clockText(totals.end)}`, stay: totals.stayMinutes, travel: totals.travelMinutes}}],
    notes: scout.note ? [scout.note] : [],
  };
}

// 制作の保存で消える地点を使っているロケハンの地点（日付・番号の順）。isKept(locationKey, pointKey) が残る地点を答える
export function scoutBlockedPoints(scoutRows, stopRows, isKept) {
  const dateOf = new Map(scoutRows.map((r) => [r.scout_key, r.scout_date]));
  return stopRows.filter((r) => !isKept(r.location_key, r.point_key))
    .map((r) => ({scoutKey: r.scout_key, date: dateOf.get(r.scout_key) ?? '', no: Number(r.stop_no), locationKey: r.location_key, pointKey: r.point_key}))
    .sort((a, b) => a.date.localeCompare(b.date) || a.scoutKey.localeCompare(b.scoutKey) || a.no - b.no);
}
