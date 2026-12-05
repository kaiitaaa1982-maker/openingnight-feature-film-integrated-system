// 道路使用の依頼（移行 20261126T1949。会社ルートの plans/2026-11-23-location-scout.md の手順6・判断2・3）の、画面とサーバーで同じにする決まり。DB・DOM に触れない純関数。
// - 線: 地図の上で押した点を直線で結んだもの（道なりに吸い付けない）。DB は [[[緯度×100万,経度×100万],…],…]、受け口と画面は [[{lat,lng},…],…]（10進）
// - スクショの手書き: 見取り図（src/production-plans.mjs）と同じ形の画の並び。地図が読めないときの代わり
// - 寸法（歩道の幅・使う幅・長さ）: 現地で人が測った値だけを cm の整数で持つ。線から出す長さは「地図から（目安）」として別に出し、寸法の欄へは入れない
// - 申請の下書き: Claude Code（サービストークン）が作り、許可申請の draft の版として入れる（裁定 S1）。サービストークンは状態を draft より先へ進めない
import {latToE6, lngToE6, e6ToNumber, normalizePointPhotoInput} from '../location-points-model.mjs';
import {unknownFieldErrors} from '../../core/request-fields.mjs';
import {normalizeLocationPlans, PLAN_LIMITS} from '../../production-plans.mjs';
import {applyDeadline, dayNumber, PERMIT_STATES} from '../../preprod/permits/permit-model.mjs';

// 札（1〜5字。見た目の決まり §1）
export const ROAD_USE_STATES = Object.freeze({requested: '依頼中', drafted: '下書き済み', withdrawn: '取り下げ'});
export const ROAD_USE_LIMITS = Object.freeze({marks: 20, markLabel: 20, lines: 10, pointsPerLine: 100, linesJsonBytes: 60000, note: 1000, place: 300, documents: 8, documentBytes: 6_000_000, packageBytes: 10_000_000});
// 寸法の名前（欄の順。略図に書く3つ。brain の wiki/10_manual/road-use-permit.md の窓口の指示 3）
export const DIMENSIONS = Object.freeze([
  ['sidewalkWidthCm', '歩道の幅', 10000],
  ['useWidthCm', '使う幅', 10000],
  ['lengthCm', '長さ', 500000],
]);
// 申請の下書きに結べる書類（許可申請の書類の種類のうち、下書きで作るもの）と、受け取る形式
export const DRAFT_DOCUMENT_ROLES = Object.freeze(['application', 'sketch', 'map', 'other']);
export const DRAFT_DOCUMENT_TYPES = Object.freeze({
  'application/pdf': [0x25, 0x50, 0x44, 0x46],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': [0x50, 0x4b, 0x03, 0x04],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': [0x50, 0x4b, 0x03, 0x04],
  'image/png': [0x89, 0x50, 0x4e, 0x47],
  'image/jpeg': [0xff, 0xd8, 0xff],
});
// SVG は受け取らない（中に script やほかの先への読み込みを書けるため。線の図は受け口が描く line.svg を使い、書類には PDF か PNG にして結ぶ）
// 呼び出しの経路の印（identity.via。FR-CORE-DATA-066）のうち、サービストークン（AI）の呼び出し
export const SERVICE_TOKEN_VIA = 'service_token';
export const isServiceToken = (identity) => identity?.via === SERVICE_TOKEN_VIA;
export const AI_REQUEST_REFUSED = '依頼は人が出します（AI は下書きを入れるだけです）';
export const AI_STATE_REFUSED = 'AI は申請を準備の状態でしか入れられません。提出・許可は人が入れます';
// 下書きの提出先は、人が入れた提出先の id で選ぶ（受け取りまでの日数が申請の最終日を決めるので、AI は提出先を足さない）
export const OFFICE_ID_REQUIRED = '提出先は、許可申請の画面で人が入れた提出先の id（officeId）で選んでください';
// 結んだ申請を人が提出の段へ進めたあとは、線・日付を変えない（新しく依頼する）
export const APPLICATION_ADVANCED = '結んだ申請は提出の段へ進んでいます。線や日付を変えるときは、新しく依頼してください';

const fail = (message) => { throw new Error(message); };
// 本文の知らない欄は黙って捨てずに誤りにする（docs/rules/architecture.md「受け口の本文の知らない欄」）。誤りは unknownFields つきの Error（受け口が 400 にする）
const rejectUnknown = (raw, allowed, field = null, ignore = []) => {
  const errors = unknownFieldErrors(raw, allowed, {field, ignore});
  if (errors.length) throw Object.assign(new Error(`${errors.map((e) => e.field).join('・')} は${errors[0].message}`), {unknownFields: errors});
};
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
function text(value, label, max, required = false) {
  if (value != null && typeof value !== 'string') fail(`${label}を確認してください`);
  const s = (value || '').trim();
  if (s.length > max || (required && !s)) fail(`${label}を確認してください`);
  return s || null;
}
function date(value, label) {
  const s = text(value, label, 10, true);
  if (dayNumber(s) == null) fail(`${label}を確認してください`);
  return s;
}
// 時刻（H:MM・HH:MM）→ HH:MM。空は null
export function clock(value, label) {
  const s = text(value, label, 5);
  if (!s) return null;
  const match = /^(\d{1,2}):(\d\d)$/.exec(s);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) fail(`${label}を確認してください`);
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

// 寸法の m の文字（"2"・"2.5"・"2.05"）→ cm の整数。小数3桁以上・負・0 は読まない（丸めない）。空は null
export function metersToCm(value) {
  const s = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!s) return null;
  const match = /^(\d{1,4})(?:\.(\d{1,2}))?$/.exec(s);
  if (!match) return undefined;
  const cm = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  return cm > 0 ? cm : undefined;
}
// cm の整数 → m の文字（"2.5"。末尾の0は落とす）。無ければ空
export function cmToMeters(cm) {
  if (cm == null || !Number.isSafeInteger(Number(cm))) return '';
  const digits = String(Number(cm)).padStart(3, '0'), whole = String(Number(digits.slice(0, -2))), rest = digits.slice(-2).replace(/0+$/, '');
  return rest ? `${whole}.${rest}` : whole;
}

// 線の入力 [[{lat,lng},…],…] → DB の形 [[[latE6,lngE6],…],…]。空の並びは null（線なし）
export function normalizeLines(value) {
  if (value == null) return null;
  if (!Array.isArray(value)) fail('線を確認してください');
  if (value.length > ROAD_USE_LIMITS.lines) fail(`線は${ROAD_USE_LIMITS.lines}本までです`);
  const lines = value.map((line, index) => {
    if (!Array.isArray(line) || line.length < 2) fail(`線${index + 1}は2点以上にしてください`);
    if (line.length > ROAD_USE_LIMITS.pointsPerLine) fail(`線は1本${ROAD_USE_LIMITS.pointsPerLine}点までです`);
    return line.map((point) => {
      if (!isObject(point)) fail('線の点を確認してください');
      const lat = latToE6(point.lat), lng = lngToE6(point.lng);
      if (lat == null || lng == null) fail('線の点の緯度・経度を確認してください');
      return [lat, lng];
    });
  });
  if (!lines.length) return null;
  if (new TextEncoder().encode(JSON.stringify(lines)).byteLength > ROAD_USE_LIMITS.linesJsonBytes) fail('線が長すぎます。点を減らしてください');
  return lines;
}
// カメラと被写体の印（移行 20261202T0300。決まり H。brain の D-070 の3）。人が依頼の地図の上に置く。AI は推し量らない
export const MARK_KINDS = Object.freeze({camera: 'カメラ', subject: '被写体'});
export const MARK_FIELDS = Object.freeze(['kind', 'label', 'lat', 'lng', 'heading']);
// 本文の marks → [{kind, label, latE6, lngE6, heading}]。欄が無ければ undefined（直すときは今の印を残す）、空の並びは印なし
export function normalizeMarks(value) {
  if (value === undefined) return undefined;
  if (value === null) return [];
  if (!Array.isArray(value)) fail('カメラと被写体の印を確認してください');
  if (value.length > ROAD_USE_LIMITS.marks) fail(`印は${ROAD_USE_LIMITS.marks}個までです`);
  return value.map((mark, index) => {
    if (!isObject(mark)) fail(`印${index + 1}を確認してください`);
    rejectUnknown(mark, MARK_FIELDS, `marks.${index}`);
    if (!Object.hasOwn(MARK_KINDS, mark.kind)) fail(`印${index + 1}の種類は camera か subject です`);
    const label = text(mark.label, `印${index + 1}の名前`, ROAD_USE_LIMITS.markLabel, true);
    if (/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(label)) fail(`印${index + 1}の名前に読めない文字があります（改行は使えません）`);
    const latE6 = latToE6(mark.lat), lngE6 = lngToE6(mark.lng);
    if (latE6 == null || lngE6 == null) fail(`印${index + 1}の緯度・経度を確認してください`);
    let heading = null;
    if (mark.heading != null) {
      if (mark.kind !== 'camera') fail(`向きはカメラの印だけに付けます（印${index + 1}）`);
      if (!Number.isSafeInteger(mark.heading) || mark.heading < 0 || mark.heading > 359) fail(`印${index + 1}の向きは 0〜359 の整数（北が0・時計回り）です`);
      heading = mark.heading;
    }
    return {kind: mark.kind, label, latE6, lngE6, heading};
  });
}
// 撮影で車両を使うか・使うシーン（移行 20261202T0500。会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順3）。分からなければ未確認のまま
export const VEHICLE_USES = Object.freeze({unverified: '未確認', none: '使わない', use: '使う'});
export const VEHICLE_FIELDS = Object.freeze(['use', 'count', 'note']);
export const DETAIL_LIMITS = Object.freeze({vehicleCount: 50, vehicleNote: 40, scenes: 30, sceneNo: 20});
const LABEL_CONTROL = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;
// 本文の vehicles → {use, count, note}。欄が無ければ undefined（直すときは今の値を残す）、null は未確認
export function normalizeVehicles(value) {
  if (value === undefined) return undefined;
  if (value === null) return {use: 'unverified', count: null, note: null};
  if (!isObject(value)) fail('撮影で車両を使うかを確認してください');
  rejectUnknown(value, VEHICLE_FIELDS, 'vehicles');
  if (!Object.hasOwn(VEHICLE_USES, value.use)) fail('撮影で車両を使うかは unverified・none・use のどれかです');
  if (value.use !== 'use') {
    if (value.count != null || (value.note != null && value.note !== '')) fail('台数と一言は「使う」のときだけ入れます');
    return {use: value.use, count: null, note: null};
  }
  let count = null;
  if (value.count != null && value.count !== '') {
    if (!Number.isSafeInteger(value.count) || value.count < 1 || value.count > DETAIL_LIMITS.vehicleCount) fail(`車両の台数は 1〜${DETAIL_LIMITS.vehicleCount} の整数です`);
    count = value.count;
  }
  const note = text(value.note, '車両の一言', DETAIL_LIMITS.vehicleNote);
  if (note && LABEL_CONTROL.test(note)) fail('車両の一言に読めない文字があります（改行は使えません）');
  return {use: 'use', count, note: note || null};
}
// 本文の scenes → シーン番号の文字の並び（重なりは1つに）。欄が無ければ undefined（今のまま）、null は空。番号が香盤にあるかは受け口が確かめる
export function normalizeScenes(value) {
  if (value === undefined) return undefined;
  if (value === null) return [];
  if (!Array.isArray(value)) fail('使うシーンを確認してください');
  if (value.length > DETAIL_LIMITS.scenes) fail(`使うシーンは${DETAIL_LIMITS.scenes}までです`);
  const out = [];
  for (const raw of value) {
    const no = typeof raw === 'string' ? raw.trim() : '';
    if (!no || no.length > DETAIL_LIMITS.sceneNo || LABEL_CONTROL.test(no)) fail('使うシーンの番号を確認してください');
    if (!out.includes(no)) out.push(no);
  }
  return sortScenes(out);
}
// シーン番号は数の順（2 が 10 より前）にそろえる。選んだ順で「変わった」と見ないため
const SCENE_ORDER = new Intl.Collator('ja', {numeric: true});
export const sortScenes = (scenes) => [...scenes].sort(SCENE_ORDER.compare);
// DB の行（無ければ null）→ 受け口の形。行が無い依頼は未確認・シーンなし
export function detailsFromRow(row) {
  let scenes = [];
  try { const parsed = row?.scenes_json ? JSON.parse(row.scenes_json) : []; scenes = Array.isArray(parsed) ? sortScenes(parsed.filter((s) => typeof s === 'string')) : []; } catch { scenes = []; }
  return {vehicles: {use: row?.vehicle_use ?? 'unverified', count: row?.vehicle_count == null ? null : Number(row.vehicle_count), note: row?.vehicle_note ?? null}, scenes};
}
// 直した本文の値と今の値を合わせる（欄が無ければ今の値）。両方とも無ければ undefined（入れ直さない）
export function mergeDetails(currentRow, next) {
  if (next.vehicles === undefined && next.scenes === undefined) return undefined;
  const now = detailsFromRow(currentRow);
  return {vehicles: next.vehicles ?? now.vehicles, scenes: next.scenes ?? now.scenes};
}
export function detailsChanged(currentRow, merged) {
  if (merged === undefined) return false;
  return JSON.stringify(detailsFromRow(currentRow)) !== JSON.stringify(merged);
}
// 車両の一文（略図の撮影の概要と出す前の確かめに使う）
export function vehicleText(vehicles) {
  if (vehicles?.use === 'none') return '撮影で車両は使わない';
  if (vehicles?.use === 'use') return `撮影で車両を使う${vehicles.count || vehicles.note ? `（${[vehicles.count ? `${vehicles.count}台` : null, vehicles.note].filter(Boolean).join('。')}）` : ''}`;
  return null;
}

// 現場責任者（移行 20261204T0100。会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順6）。申請書の表紙の現場責任者の欄に入れる
export const LEAD_FIELDS = Object.freeze(['name', 'address', 'tel']);
export const LEAD_LIMITS = Object.freeze({name: 40, address: 200, tel: 30});
// 本文の lead → {name, address, tel}（空は null）。欄が無ければ undefined（直すときは今の値を残す）、null は全部空
export function normalizeLead(value) {
  if (value === undefined) return undefined;
  if (value === null) return {name: null, address: null, tel: null};
  if (!isObject(value)) fail('現場責任者を確認してください');
  rejectUnknown(value, LEAD_FIELDS, 'lead');
  const out = {name: text(value.name, '現場責任者の名前', LEAD_LIMITS.name), address: text(value.address, '現場責任者の住所', LEAD_LIMITS.address), tel: text(value.tel, '現場責任者の電話', LEAD_LIMITS.tel)};
  for (const [key, label] of [['name', '名前'], ['address', '住所'], ['tel', '電話']]) if (out[key] && LABEL_CONTROL.test(out[key])) fail(`現場責任者の${label}に読めない文字があります（改行は使えません）`);
  if (out.tel && !/^[0-9０-９+()（）\-－ー‐ ]+$/.test(out.tel)) fail('現場責任者の電話は数字と - だけで入れてください');
  return out;
}
export const leadFromRow = (row) => ({name: row?.lead_name ?? null, address: row?.lead_address ?? null, tel: row?.lead_tel ?? null});
// 直した本文と今の値を合わせる（欄が無ければ undefined。入れ直さない）
export const mergeLead = (currentRow, next) => (next === undefined ? undefined : next);
export const leadChanged = (currentRow, next) => next !== undefined && JSON.stringify(leadFromRow(currentRow)) !== JSON.stringify(next);
export const leadMissing = (lead) => !lead?.name || !lead?.address || !lead?.tel;

// DB の行 → 受け口の形
export const marksFromRows = (rows) => [...rows].sort((a, b) => Number(a.mark_no) - Number(b.mark_no))
  .map((row) => ({kind: row.kind, label: row.label, lat: e6ToNumber(row.lat_e6), lng: e6ToNumber(row.lng_e6), heading: row.heading_deg == null ? null : Number(row.heading_deg)}));
// 向き（度）→ 8方位の名前。無ければ null
const COMPASS = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
export const headingName = (heading) => (heading == null ? null : COMPASS[Math.floor(((heading + 22.5) % 360) / 45)]);
export const HEADING_CHOICES = Object.freeze(COMPASS.map((name, index) => ({name, heading: index * 45})));

// DB の形 → 受け口の形
export const linesFromJson = (json) => (json ? JSON.parse(json).map((line) => line.map(([lat, lng]) => ({lat: e6ToNumber(lat), lng: e6ToNumber(lng)}))) : []);

// スクショの上の手書きの画（見取り図と同じ判定を通す）。空は null
export function normalizeSketchStrokes(value) {
  if (value == null) return null;
  if (!Array.isArray(value)) fail('手書きの線を確認してください');
  if (!value.length) return null;
  const [plan] = normalizeLocationPlans([{location_key: 'sketch', strokes: value}], new Set(['sketch']));
  return plan.strokes;
}
export const SKETCH_LIMITS = PLAN_LIMITS;

// スクショの写真（地点の写真と同じ形式と大きさ）→ {fileName, mimeType, bytes}。無ければ null
export const SKETCH_IMAGE_FIELDS = Object.freeze(['fileName', 'mimeType', 'base64']);
export function normalizeSketchImage(value) {
  if (value == null) return null;
  if (!isObject(value)) fail('スクショを確認してください');
  rejectUnknown(value, SKETCH_IMAGE_FIELDS, 'sketchImage');
  const {fileName, mimeType, bytes} = normalizePointPhotoInput({...value, locationKey: 'sketch', pointKey: 'sketch'});
  return {fileName, mimeType, bytes};
}

// 寸法（cm の整数か null）
function dimension(value, label, max) {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isSafeInteger(n) || n < 1 || n > max) fail(`${label}は 1〜${max} cm の整数で入れてください`);
  return n;
}

// 依頼の本文の欄（新しい依頼は、このほかに地点の locationKey・pointKey を受ける）
export const REQUEST_FIELDS = Object.freeze(['lines', 'sketchStrokes', 'sketchImage', 'startsOn', 'endsOn', 'startTime', 'endTime', 'note', 'marks', 'vehicles', 'scenes', 'lead', ...DIMENSIONS.map(([key]) => key)]);
export const REQUEST_PLACE_FIELDS = Object.freeze(['locationKey', 'pointKey']);
// 依頼の本文 → DB の行の中身。hasSketchImage はスクショが既にある（または一緒に送る）か。withPlace は新しい依頼（地点の欄を受ける）
export function normalizeRequestInput(input, {hasSketchImage = false, withPlace = false} = {}) {
  if (!isObject(input)) fail('依頼を確認してください');
  rejectUnknown(input, withPlace ? [...REQUEST_FIELDS, ...REQUEST_PLACE_FIELDS] : REQUEST_FIELDS);
  const lines = normalizeLines(input.lines);
  const strokes = normalizeSketchStrokes(input.sketchStrokes);
  if (!lines && !strokes) fail('地図かスクショに線を引いてください');
  if (strokes && !hasSketchImage) fail('手書きの線はスクショの上に引いてください');
  const startsOn = date(input.startsOn, '使う日');
  const endsOn = input.endsOn ? date(input.endsOn, '使う日の終わり') : startsOn;
  if (endsOn < startsOn) fail('使う日の終わりは始めより後にしてください');
  const out = {lines, sketchStrokes: strokes, startsOn, endsOn, startTime: clock(input.startTime, '始めの時刻'), endTime: clock(input.endTime, '終わりの時刻'),
    note: text(input.note, 'メモ', ROAD_USE_LIMITS.note), marks: normalizeMarks(input.marks), vehicles: normalizeVehicles(input.vehicles), scenes: normalizeScenes(input.scenes), lead: normalizeLead(input.lead)};
  for (const [key, label, max] of DIMENSIONS) out[key] = dimension(input[key], label, max);
  return out;
}

// 印の並びが変わるか（next は normalizeMarks の結果。undefined なら今の印を残すので変わらない。currentRows は DB の印の行）
export function marksChanged(currentRows, next) {
  if (next === undefined) return false;
  const now = [...(currentRows || [])].sort((a, b) => Number(a.mark_no) - Number(b.mark_no))
    .map((r) => [r.kind, r.label, Number(r.lat_e6), Number(r.lng_e6), r.heading_deg == null ? null : Number(r.heading_deg)]);
  return JSON.stringify(now) !== JSON.stringify(next.map((m) => [m.kind, m.label, m.latE6, m.lngE6, m.heading]));
}
// 下書きのあとに直したとき、依頼中へ戻すか（線・スクショ・日付・時刻・カメラと被写体の印が変わった。寸法とメモだけなら戻さない）。
// 印は略図に描くので、変われば申請書を作り直す（currentMarks は DB の印の行）。車両と使うシーンも略図と台本の抜粋に入るので同じ（currentDetails は DB の行か null）
export function changesShape(row, next, newSketch = false, currentMarks = [], currentDetails = null, currentLead = null) {
  // 現場責任者は申請書の表紙に入るので、変われば作り直す
  if (newSketch || marksChanged(currentMarks, next.marks) || detailsChanged(currentDetails, mergeDetails(currentDetails, next)) || leadChanged(currentLead, next.lead)) return true;
  const same = (a, b) => (a ?? null) === (b ?? null);
  return !(same(row.lines_json, next.lines ? JSON.stringify(next.lines) : null) && same(row.sketch_strokes_json, next.sketchStrokes ? JSON.stringify(next.sketchStrokes) : null)
    && same(row.starts_on, next.startsOn) && same(row.ends_on, next.endsOn) && same(row.start_time, next.startTime) && same(row.end_time, next.endTime));
}

// --- 線の長さ（地図から。目安） ---
const EARTH_M = 6371008.8;
const radians = (deg) => (deg * Math.PI) / 180;
// 2点の間の距離（m。大円の距離）
function meters(a, b) {
  const dLat = radians(b.lat - a.lat), dLng = radians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
}
// 線の長さの合計（m の整数。1m 未満は切り上げ）。線が無ければ null。地図で押した点の直線なので目安であり、略図の寸法には使わない
export function mapLengthMeters(lines) {
  if (!Array.isArray(lines) || !lines.length) return null;
  let sum = 0;
  for (const line of lines) for (let i = 1; i < line.length; i += 1) sum += meters(line[i - 1], line[i]);
  return Math.ceil(sum);
}

// --- 線の図（SVG。白い地に線と方位と縮尺だけ。Google の地図を使わない。略図の元にする） ---
const escapeXml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const NICE = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];
export const lineLabel = (index) => CIRCLED[index] || `(${index + 1})`;

// lines は受け口の形（10進）。title は地点の名前。点が1つも無ければ null
export function lineSvg(lines, {title = '', width = 800, height = 560} = {}) {
  const all = (lines || []).flat();
  if (!all.length) return null;
  const lat0 = all.reduce((s, p) => s + p.lat, 0) / all.length, lng0 = all.reduce((s, p) => s + p.lng, 0) / all.length;
  const kx = radians(1) * EARTH_M * Math.cos(radians(lat0)), ky = radians(1) * EARTH_M;
  const local = (p) => ({x: (p.lng - lng0) * kx, y: -(p.lat - lat0) * ky});
  const xy = all.map(local);
  const minX = Math.min(...xy.map((p) => p.x)), maxX = Math.max(...xy.map((p) => p.x)), minY = Math.min(...xy.map((p) => p.y)), maxY = Math.max(...xy.map((p) => p.y));
  const margin = 80, spanM = Math.max(maxX - minX, maxY - minY, 20);
  const scale = Math.min(width - margin * 2, height - margin * 2 - 40) / spanM;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const toPx = (p) => { const q = local(p); return [width / 2 + (q.x - cx) * scale, height / 2 + 20 + (q.y - cy) * scale]; };
  const fmt = (n) => n.toFixed(1);
  const bar = NICE.filter((m) => m * scale <= (width - margin * 2) / 3).at(-1) || NICE[0];
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Noto Sans JP, Yu Gothic, sans-serif">`,
    `<rect width="${width}" height="${height}" fill="#ffffff"/>`,
    `<text x="24" y="36" font-size="18" font-weight="700" fill="#111111">${escapeXml(title)}</text>`,
    `<text x="24" y="58" font-size="12" fill="#5e5850">地図から（目安）。寸法は現地で測る</text>`];
  // 点の無い線（startLine で始めたばかりの線）は飛ばす。区間の番号は lineOverlaySvg と同じく元の位置のまま
  (lines || []).forEach((line, index) => {
    if (!line.length) return;
    const pts = line.map(toPx);
    parts.push(`<polyline points="${pts.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' ')}" fill="none" stroke="#b3261e" stroke-width="8" stroke-linecap="square" stroke-linejoin="miter" opacity="0.85"/>`);
    const [sx, sy] = pts[0], [ex, ey] = pts.at(-1);
    parts.push(`<circle cx="${fmt(sx)}" cy="${fmt(sy)}" r="5" fill="#111111"/><circle cx="${fmt(ex)}" cy="${fmt(ey)}" r="5" fill="#111111"/>`);
    parts.push(`<text x="${fmt(sx + 10)}" y="${fmt(sy - 10)}" font-size="20" font-weight="700" fill="#111111">${lineLabel(index)}</text>`);
  });
  // 方位（上が北）と縮尺
  parts.push(`<g transform="translate(${width - 48},${margin})"><path d="M0 -24 L10 8 L0 2 L-10 8 Z" fill="#111111"/><text x="0" y="28" font-size="14" text-anchor="middle" fill="#111111">N</text></g>`);
  const barPx = bar * scale, by = height - 32;
  parts.push(`<g><line x1="24" y1="${by}" x2="${fmt(24 + barPx)}" y2="${by}" stroke="#111111" stroke-width="3"/>`
    + `<line x1="24" y1="${by - 6}" x2="24" y2="${by + 6}" stroke="#111111" stroke-width="2"/><line x1="${fmt(24 + barPx)}" y1="${by - 6}" x2="${fmt(24 + barPx)}" y2="${by + 6}" stroke="#111111" stroke-width="2"/>`
    + `<text x="${fmt(24 + barPx + 8)}" y="${by + 5}" font-size="13" fill="#111111">${bar}m</text></g>`);
  parts.push('</svg>');
  return parts.join('');
}

// --- 地図の絵の上の線（画面だけ。Maps Static API。2026-11-29 代表「道感がない」「マップのどこを使うかが分かるように」） ---
// 地図の絵へ送るのは線の座標（と、そこから出した中心・大きさ）だけ。地点の名前・住所・題は送らない（brain の D-005 の 2026-11-24 の継続許可「道路使用の範囲の線」）。
// 線は絵の側（path=）に描かせ、区間の番号・端の点・方位・縮尺は同じ中心と大きさから計算した透明な SVG を上に重ねる（Static API の印の字は1字なので ①… を描けない）。
// 書類へ出す線の図（line.svg）は白い地の lineSvg のまま
export const LINE_MAP_SIZE = Object.freeze({width: 640, height: 448}); // Static API の無料の大きさの上限は 640×640（scale=2 で 2 倍の画素）
export const LINE_MAP_URL_LIMIT = 12000; // Google の上限は 16384 字。余裕をみる
const TILE = 256, MAX_ZOOM = 19, MIN_ZOOM = 3, MAP_MARGIN = 56;
// Web メルカトル（大きさ 0 の世界の画素。0〜256）
const worldX = (lng) => ((lng + 180) / 360) * TILE;
const worldY = (lat) => { const s = Math.sin(radians(Math.max(-85, Math.min(85, lat)))); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE; };
const latOfWorldY = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / TILE))) * 180) / Math.PI;
const fixed6 = (n) => Number(n.toFixed(6));

// 線を全部収める中心と大きさ（ズーム）。点が無ければ null。toPx は絵の左上からの画素（論理の画素。scale=2 でも同じ）
// zoomOut は線を収める大きさから引く段（一式の2の航空写真は2段広く。会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順5）
export function lineMapView(lines, {width = LINE_MAP_SIZE.width, height = LINE_MAP_SIZE.height, margin = MAP_MARGIN, zoomOut = 0} = {}) {
  const all = (lines || []).flat();
  if (!all.length) return null;
  const xs = all.map((p) => worldX(p.lng)), ys = all.map((p) => worldY(p.lat));
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const fit = Math.min((width - margin * 2) / Math.max(maxX - minX, 1e-12), (height - margin * 2) / Math.max(maxY - minY, 1e-12));
  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.floor(Math.log2(fit))) - Math.max(0, zoomOut));
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, k = 2 ** zoom;
  const center = {lat: fixed6(latOfWorldY(cy)), lng: fixed6((cx / TILE) * 360 - 180)};
  // 中心は6桁に丸めて送るので、画素も丸めた中心から出す（絵と重ねた番号がずれない）
  const ox = worldX(center.lng), oy = worldY(center.lat);
  const toPx = (p) => [width / 2 + (worldX(p.lng) - ox) * k, height / 2 + (worldY(p.lat) - oy) * k];
  const metersPerPx = (2 * Math.PI * 6378137 * Math.cos(radians(center.lat))) / (TILE * k);
  return {center, zoom, width, height, toPx, metersPerPx};
}

// Google のエンコードしたポリライン（path=enc:…）。点の多い線でも URL を短くする
export function encodePolyline(points) {
  let out = '', lastLat = 0, lastLng = 0;
  const put = (delta) => { let v = delta < 0 ? ~(delta << 1) : delta << 1; while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } out += String.fromCharCode(v + 63); };
  for (const p of points) {
    const lat = Math.round(p.lat * 1e5), lng = Math.round(p.lng * 1e5);
    put(lat - lastLat); put(lng - lastLng);
    lastLat = lat; lastLng = lng;
  }
  return out;
}

// 地図の絵の URL → {url, view} か {url: null, reason}（no_key・no_line・too_long）。
// 既定は航空写真に道路名を重ねた絵（hybrid。2026-11-29 代表「実際の航空写真のなかで、どこを撮影するかのメモが必要」）。店などの印は消す。
// 線は白い縁（太い白の path）の上に赤い path を重ね、写真の上でも見えるようにする
// 地図の絵の種類（一式の2と3。会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順5）
// - line: 画面と書類の線の図（いままでどおり。航空写真に道路名、線を収める大きさ）
// - aerial: 一式の2「航空写真」。線を収める大きさより2段広い
// - sketch: 一式の3「略図」の下地。道路の形と名前だけの白黒の地図（建物・店・駅の印なし）で、線を収める大きさ
export const LINE_MAP_KINDS = Object.freeze({
  line: {maptype: 'hybrid', zoomOut: 0, styles: []},
  aerial: {maptype: 'hybrid', zoomOut: 2, styles: []},
  sketch: {maptype: 'roadmap', zoomOut: 0, styles: ['saturation:-100', 'feature:landscape|color:0xffffff', 'feature:administrative|visibility:off',
    'feature:road|element:geometry.fill|color:0xf3f1ec', 'feature:road|element:geometry.stroke|color:0x6b655c', 'feature:road|element:labels.text.fill|color:0x111111',
    'feature:water|color:0xcfc8ba']},
});
export function lineStaticMapUrl({key, lines, width = LINE_MAP_SIZE.width, height = LINE_MAP_SIZE.height, kind = 'line'} = {}) {
  if (!key) return {url: null, reason: 'no_key'};
  const look = LINE_MAP_KINDS[kind] ?? LINE_MAP_KINDS.line;
  const view = lineMapView(lines, {width, height, zoomOut: look.zoomOut});
  if (!view) return {url: null, reason: 'no_line'};
  const params = new URLSearchParams({size: `${width}x${height}`, scale: '2', center: `${view.center.lat},${view.center.lng}`, zoom: String(view.zoom),
    maptype: look.maptype, language: 'ja', region: 'JP'});
  for (const style of ['feature:poi|visibility:off', 'feature:transit|element:labels.icon|visibility:off', ...look.styles.map((s) => (s.startsWith('feature:') ? s : `feature:all|${s}`))]) params.append('style', style);
  for (const line of lines) {
    if (!line.length) continue;
    const enc = encodePolyline(line);
    params.append('path', `color:0xffffffff|weight:10|enc:${enc}`);
    params.append('path', `color:0xb3261eff|weight:6|enc:${enc}`);
  }
  params.append('key', key);
  const url = `https://maps.googleapis.com/maps/api/staticmap?${params}`;
  return url.length <= LINE_MAP_URL_LIMIT ? {url, view} : {url: null, reason: 'too_long'};
}

// 地図の絵に重ねる透明な SVG（区間の番号・端の点・方位・縮尺）。下の端は Google のロゴと出典が出るので空ける
export function lineOverlaySvg(lines, view) {
  if (!view) return null;
  const {width, height} = view;
  return [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Noto Sans JP, Yu Gothic, sans-serif">`,
    ...overlayParts(lines, view), '</svg>'].join('');
}

// 縮尺の棒（地図の絵の幅の 1/4 以下の切りのよい長さ）。5m〜5km に収まり、8 画素以上のときだけ {meters, px}。広すぎる地図では null。略図の PDF も同じ棒を描く
export function scaleBar(view) {
  if (!view) return null;
  const meters = NICE.filter((m) => m / view.metersPerPx <= view.width / 4).at(-1);
  const px = meters ? meters / view.metersPerPx : 0;
  return px >= 8 ? {meters, px} : null;
}

// 重ねる中身（区間の番号・端の点・方位・縮尺）。画面の透明な SVG と書類の線の図で同じものを使う
function overlayParts(lines, view) {
  const {width, height, toPx} = view;
  const fmt = (n) => n.toFixed(1);
  const parts = [];
  (lines || []).forEach((line, index) => {
    if (!line.length) return;
    const [sx, sy] = toPx(line[0]), [ex, ey] = toPx(line.at(-1));
    parts.push(`<circle cx="${fmt(sx)}" cy="${fmt(sy)}" r="5" fill="#111111" stroke="#ffffff" stroke-width="2"/><circle cx="${fmt(ex)}" cy="${fmt(ey)}" r="5" fill="#111111" stroke="#ffffff" stroke-width="2"/>`);
    const lx = Math.min(width - 30, Math.max(4, sx + 8)), ly = Math.min(height - 40, Math.max(4, sy - 30));
    parts.push(`<g transform="translate(${fmt(lx)},${fmt(ly)})"><rect width="26" height="26" fill="#ffffff" stroke="#111111" stroke-width="1.5"/>`
      + `<text x="13" y="19" font-size="18" font-weight="700" text-anchor="middle" fill="#111111">${lineLabel(index)}</text></g>`);
  });
  parts.push(`<g transform="translate(${width - 28},14)"><rect x="-16" y="-4" width="32" height="50" fill="#ffffff" stroke="#111111" stroke-width="1"/>`
    + '<path d="M0 0 L9 26 L0 20 L-9 26 Z" fill="#111111"/><text x="0" y="42" font-size="12" font-weight="700" text-anchor="middle" fill="#111111">N</text></g>');
  const {meters: bar, px: barPx} = scaleBar(view) || {meters: 0, px: 0};
  if (barPx) parts.push(`<g transform="translate(12,12)"><rect width="${fmt(barPx + 60)}" height="28" fill="#ffffff" stroke="#111111" stroke-width="1"/>`
    + `<line x1="8" y1="18" x2="${fmt(8 + barPx)}" y2="18" stroke="#111111" stroke-width="3"/>`
    + `<line x1="8" y1="11" x2="8" y2="22" stroke="#111111" stroke-width="2"/><line x1="${fmt(8 + barPx)}" y1="11" x2="${fmt(8 + barPx)}" y2="22" stroke="#111111" stroke-width="2"/>`
    + `<text x="${fmt(barPx + 14)}" y="22" font-size="12" fill="#111111">${bar}m</text></g>`);
  return parts;
}

// --- 書類の線の図（略図の下地。Google の航空写真に道路名を重ねた絵の上。2026-11-29 代表の問い4・5 の答え） ---
// 上に題、真ん中に地図の絵（Maps Static API の hybrid。サーバー用の鍵でサーバーが取り、data: で埋め込む）と区間の番号・方位・縮尺、
// 下に「地図から（目安）。寸法は現地で測る」と出典「地図・画像 ©Google」（絵に元から出るロゴと著作権の表示は消さない）
export const LINE_MAP_ATTRIBUTION = '地図・画像 ©Google';
export const LINE_MAP_IMAGE_TYPES = Object.freeze(['image/png', 'image/jpeg']);
export const LINE_MAP_IMAGE_MAX_BYTES = 4_000_000;
const HEAD = 48, FOOT = 28;
// image は {mimeType, base64}、view は lineStaticMapUrl が返した view。どちらかが無ければ null（呼ぶ側は白い地の lineSvg にする）
export function lineMapSvg(lines, {title = '', image = null, view = null} = {}) {
  if (!image || !view || !LINE_MAP_IMAGE_TYPES.includes(image.mimeType) || !/^[A-Za-z0-9+/]+=*$/.test(image.base64 || '')) return null;
  const {width, height} = view, total = HEAD + height + FOOT;
  return [`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${width} ${total}" width="${width}" height="${total}" font-family="Noto Sans JP, Yu Gothic, sans-serif">`,
    `<rect width="${width}" height="${total}" fill="#ffffff"/>`,
    `<text x="12" y="30" font-size="16" font-weight="700" fill="#111111">${escapeXml(title)}</text>`,
    `<image x="0" y="${HEAD}" width="${width}" height="${height}" preserveAspectRatio="none" href="data:${image.mimeType};base64,${image.base64}" xlink:href="data:${image.mimeType};base64,${image.base64}"/>`,
    `<g transform="translate(0,${HEAD})">`, ...overlayParts(lines, view), '</g>',
    `<rect x="0" y="${HEAD}" width="${width}" height="${height}" fill="none" stroke="#111111" stroke-width="1"/>`,
    `<text x="12" y="${HEAD + height + 19}" font-size="11" fill="#5e5850">地図から（目安）。寸法は現地で測る</text>`,
    `<text x="${width - 12}" y="${HEAD + height + 19}" font-size="11" text-anchor="end" fill="#111111">${escapeXml(LINE_MAP_ATTRIBUTION)}</text>`,
    '</svg>'].join('');
}

// --- 読み出しの形 ---

// DB の行と地点・ロケ地・申請の最新の版・提出先の設定から、画面と AI が読む1件を作る。today は 'YYYY-MM-DD'
export function requestView(row, {point = null, location = null, application = null, office = null, today = null, holidays = [], marks = [], details = null, lead: leadRow = null} = {}) {
  const lines = linesFromJson(row.lines_json);
  const strokes = row.sketch_strokes_json ? JSON.parse(row.sketch_strokes_json) : [];
  const lead = office?.lead_business_days ?? null;
  // 1件の日付が読めなくても一覧ごと落とさない（その行の最終日だけを空にし、deadlineError で知らせる）
  let deadline = {pickupBy: null, applyBy: null}, deadlineError = false;
  try { deadline = applyDeadline({useOn: row.starts_on, leadBusinessDays: lead, holidays}); } catch { deadlineError = true; }
  const {pickupBy, applyBy} = deadline;
  const dims = Object.fromEntries(DIMENSIONS.map(([key]) => [key, row[{sidewalkWidthCm: 'sidewalk_width_cm', useWidthCm: 'use_width_cm', lengthCm: 'length_cm'}[key]] ?? null]));
  const unmeasured = DIMENSIONS.filter(([key]) => dims[key] == null).map(([, label]) => label);
  return {
    key: row.request_key, workId: Number(row.work_id), version: Number(row.version), state: row.state, stateLabel: ROAD_USE_STATES[row.state],
    locationKey: row.location_key, pointKey: row.point_key,
    point: point ? {name: point.name, lat: e6ToNumber(point.lat_e6), lng: e6ToNumber(point.lng_e6), mapUrl: point.map_url ?? null, note: point.note ?? null} : null,
    pointMissing: !point,
    location: location ? {name: location.name, address: location.address ?? null} : null,
    lines, sketch: row.sketch_document_id == null ? null : {documentId: Number(row.sketch_document_id), strokes},
    startsOn: row.starts_on, endsOn: row.ends_on, startTime: row.start_time ?? null, endTime: row.end_time ?? null, note: row.note ?? null,
    ...dims, unmeasured, mapLengthM: mapLengthMeters(lines), marks: marksFromRows(marks), ...detailsFromRow(details), lead: leadFromRow(leadRow),
    place: placeText(point, location),
    application: application ? {id: Number(application.id), versionNo: Number(application.version_no), state: application.state, stateLabel: PERMIT_STATES[application.state],
      officeId: Number(application.office_id), officeName: office?.name ?? null, leadBusinessDays: lead, place: application.place} : null,
    // 結んだ申請を人が準備より先（提出・許可・差戻・取下・済み）へ進めたか。進めたあとは線・日付を直せない（新しく依頼する）
    applicationAdvanced: Boolean(application && application.state !== 'draft'),
    pickupBy, applyBy, deadlineError, today,
    requestedBy: Number(row.requested_by), createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

// 申請の場所の欄の下書き（ロケ地の住所と地点の名前）。番地までの住所かは人と check_docs.py が確かめる（決まり F）
export function placeText(point, location) {
  const address = location?.address?.trim();
  const name = point?.name?.trim();
  if (address && name) return `${address}（${name}）`;
  return address || name || null;
}

// 依頼の一覧の並び: 依頼中 → 下書き済み → 取り下げ、それぞれ使う日の早い順
const STATE_ORDER = {requested: 0, drafted: 1, withdrawn: 2};
export const sortRequests = (list) => [...list].sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.startsOn.localeCompare(b.startsOn) || a.key.localeCompare(b.key));

// --- 下書きの登録（Claude Code が呼ぶ） ---

export const DRAFT_FIELDS = Object.freeze(['officeId', 'place', 'startsOn', 'endsOn', 'note', 'documents']);
export const DRAFT_DOCUMENT_FIELDS = Object.freeze(['role', 'fileName', 'mimeType', 'base64']);
function documentInput(raw, index) {
  if (!isObject(raw)) fail(`書類${index + 1}を確認してください`);
  rejectUnknown(raw, DRAFT_DOCUMENT_FIELDS, `documents.${index}`);
  if (!DRAFT_DOCUMENT_ROLES.includes(raw.role)) fail(`書類${index + 1}の種類は ${DRAFT_DOCUMENT_ROLES.join('・')} のどれかです`);
  const fileName = text(raw.fileName, `書類${index + 1}の名前`, 240, true);
  if (!Object.hasOwn(DRAFT_DOCUMENT_TYPES, raw.mimeType)) fail(`書類${index + 1}の形式は PDF・Word・パワポ・PNG・JPEG だけです`);
  if (typeof raw.base64 !== 'string' || !raw.base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw.base64)) fail(`書類${index + 1}の中身を読めません`);
  const size = Math.floor((raw.base64.length * 3) / 4) - (raw.base64.endsWith('==') ? 2 : raw.base64.endsWith('=') ? 1 : 0);
  if (size <= 0 || size > ROAD_USE_LIMITS.documentBytes) fail(`書類${index + 1}は 6MB までです`);
  const binary = atob(raw.base64), bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  if (!DRAFT_DOCUMENT_TYPES[raw.mimeType].every((byte, i) => bytes[i] === byte)) fail(`書類${index + 1}の中身が形式と合いません`);
  return {role: raw.role, fileName, mimeType: raw.mimeType, bytes};
}

// 下書きの本文 → {officeId, place, startsOn, endsOn, note, documents}。state は受けない（いつも draft）。提出先は id だけ（名前で足さない）
export function normalizeDraftInput(input) {
  if (!isObject(input)) fail('下書きを確認してください');
  if (input.state != null && input.state !== 'draft') fail(AI_STATE_REFUSED);
  if (input.officeName != null) fail(OFFICE_ID_REQUIRED);
  rejectUnknown(input, DRAFT_FIELDS, null, ['state', 'officeName']);
  const officeId = typeof input.officeId === 'number' || (typeof input.officeId === 'string' && /^\d+$/.test(input.officeId)) ? Number(input.officeId) : null;
  if (!Number.isSafeInteger(officeId) || officeId <= 0) fail(OFFICE_ID_REQUIRED);
  const startsOn = date(input.startsOn, '使う日');
  const endsOn = input.endsOn ? date(input.endsOn, '使う日の終わり') : startsOn;
  if (endsOn < startsOn) fail('使う日の終わりは始めより後にしてください');
  const documents = input.documents == null ? [] : Array.isArray(input.documents) ? input.documents : fail('書類を確認してください');
  if (documents.length > ROAD_USE_LIMITS.documents) fail(`書類は1回に${ROAD_USE_LIMITS.documents}つまでです`);
  return {officeId, place: text(input.place, '場所', ROAD_USE_LIMITS.place, true), startsOn, endsOn, note: text(input.note, 'メモ', 2000),
    documents: documents.map(documentInput)};
}

// 画面の「申請の下書きを作る」の本文（会社ルートの plans/2026-11-30-demo-real-parity.md の手順4。AI を使わず、人が提出先と場所を選んで準備の版を作る。書類は付けない）。
// view は保存済みの依頼（依頼中だけ）、choice は {officeId（選んだ提出先の id の文字）, place（場所の欄）}。誤りは problem に1文で返し、body は null
export function humanDraftBody(view, {officeId = '', place = ''} = {}) {
  if (!view || view.state !== 'requested') return {body: null, problem: '依頼中の依頼だけ下書きを作れます'};
  const office = String(officeId ?? '').trim();
  if (!/^\d+$/.test(office) || !Number.isSafeInteger(Number(office)) || Number(office) <= 0) return {body: null, problem: '提出先を選んでください'};
  const where = String(place ?? '').trim();
  if (!where) return {body: null, problem: '場所を入れてください'};
  if (where.length > ROAD_USE_LIMITS.place) return {body: null, problem: `場所は${ROAD_USE_LIMITS.place}字までです`};
  return {body: {officeId: Number(office), place: where, startsOn: view.startsOn, endsOn: view.endsOn || view.startsOn}, problem: null};
}

// --- 画面の編集（どれも新しい形を返す） ---

const dimText = (view, key) => cmToMeters(view?.[key]);
// 依頼の1件 → 画面の編集の形（寸法は m の文字）。view が無ければ新しい依頼
export function editorFrom(view = null) {
  return {
    key: view?.key ?? null, version: view?.version ?? 0, state: view?.state ?? null,
    lines: view ? view.lines.map((line) => line.map((p) => ({...p}))) : [], active: 0,
    sketchStrokes: view?.sketch?.strokes ?? [], sketchDocumentId: view?.sketch?.documentId ?? null, sketchImage: null,
    startsOn: view?.startsOn ?? '', endsOn: view?.endsOn ?? '', startTime: view?.startTime ?? '', endTime: view?.endTime ?? '', note: view?.note ?? '',
    sidewalkWidth: dimText(view, 'sidewalkWidthCm'), useWidth: dimText(view, 'useWidthCm'), length: dimText(view, 'lengthCm'),
    marks: (view?.marks ?? []).map((mark) => ({...mark})),
    vehicleUse: view?.vehicles?.use ?? 'unverified', vehicleCount: view?.vehicles?.count == null ? '' : String(view.vehicles.count), vehicleNote: view?.vehicles?.note ?? '',
    scenes: [...(view?.scenes ?? [])],
    leadName: view?.lead?.name ?? '', leadAddress: view?.lead?.address ?? '', leadTel: view?.lead?.tel ?? '',
  };
}
// 地図を押した所に印を足す（名前は種類と番号。人が S12 などに直す）。上限を超えたら足さない
export function addMark(editor, kind, lat, lng) {
  if (!Object.hasOwn(MARK_KINDS, kind) || editor.marks.length >= ROAD_USE_LIMITS.marks) return editor;
  const count = editor.marks.filter((mark) => mark.kind === kind).length + 1;
  return {...editor, marks: [...editor.marks, {kind, label: `${MARK_KINDS[kind]}${count}`, lat, lng, heading: null}]};
}
// 印の名前・向きを直す（向きはカメラだけ）
export function updateMark(editor, index, patch) {
  return {...editor, marks: editor.marks.map((mark, at) => {
    if (at !== index) return mark;
    const next = {...mark, ...patch};
    return next.kind === 'camera' ? next : {...next, heading: null};
  })};
}
export const removeMark = (editor, index) => ({...editor, marks: editor.marks.filter((_, at) => at !== index)});
// 地図を押した点を、いまの線の最後に足す（線が無ければ1本目を作る）
export function addVertex(editor, lat, lng) {
  const lines = editor.lines.map((line) => [...line]);
  const active = Math.min(editor.active, Math.max(lines.length - 1, 0));
  if (!lines.length) lines.push([]);
  if (lines[active].length >= ROAD_USE_LIMITS.pointsPerLine) return editor;
  lines[active].push({lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6))});
  return {...editor, lines, active};
}
// 次に押す点から新しい線にする（いまの線が2点に満たなければ作らない）
export function startLine(editor) {
  const last = editor.lines.at(-1);
  if (!last || last.length < 2 || editor.lines.length >= ROAD_USE_LIMITS.lines) return editor;
  return {...editor, lines: [...editor.lines, []], active: editor.lines.length};
}
// 線の点を引っ張って動かす（地図の点の印を引っ張ったとき。会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順4）
export function moveVertex(editor, lineIndex, pointIndex, lat, lng) {
  if (!editor.lines[lineIndex]?.[pointIndex]) return editor;
  const lines = editor.lines.map((line, at) => (at === lineIndex ? line.map((p, n) => (n === pointIndex ? {lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6))} : p)) : line));
  return {...editor, lines};
}
// いまの線を終える（Enter・ダブルクリック）。ダブルクリックで同じ所に続けて足された点（約1m 以内）を1つにしてから、次に押す点を新しい線にする
const SAME_POINT_E6 = 10;
export function finishLine(editor) {
  const active = Math.min(editor.active, Math.max(editor.lines.length - 1, 0));
  const line = editor.lines[active];
  if (!line) return editor;
  // 座標は小数6桁の整数（latToE6・lngToE6。地点と同じ読み方）で比べる。読めない点は残す
  const far = (a, b, toE6) => { const x = toE6(a), y = toE6(b); return x == null || y == null || Math.abs(x - y) > SAME_POINT_E6; };
  const kept = line.filter((p, n) => n === 0 || far(p.lat, line[n - 1].lat, latToE6) || far(p.lng, line[n - 1].lng, lngToE6));
  const lines = editor.lines.map((l, at) => (at === active ? kept : l));
  return startLine({...editor, lines, active});
}
// 地図の上に出す1行の案内（いまの道具で次にすること）
export function mapHint(editor, placing) {
  if (placing === 'camera' || placing === 'subject') return `${MARK_KINDS[placing]}：地図を押して置く。向きと名前は下の表で直す`;
  const line = editor.lines[Math.min(editor.active, Math.max(editor.lines.length - 1, 0))] || [];
  if (!line.length) return '線：道路を使う範囲の始まりを押す';
  if (line.length === 1) return '線：終わりの所を押す（曲がる所は途中を押す）';
  return '線：点を引っ張ると動かせる。Enter かダブルクリックで線を終え、次の区間を引ける';
}
// 最後に足した点を戻す（空になった線は消す）
export function undoVertex(editor) {
  const lines = editor.lines.map((line) => [...line]);
  while (lines.length && !lines.at(-1).length) lines.pop();
  if (!lines.length) return {...editor, lines: [], active: 0};
  lines.at(-1).pop();
  if (!lines.at(-1).length) lines.pop();
  return {...editor, lines, active: Math.max(lines.length - 1, 0)};
}
export const clearLines = (editor) => ({...editor, lines: [], active: 0});
export const pointCount = (editor) => editor.lines.reduce((n, line) => n + line.length, 0);

// 寸法の欄の誤り（m の数字・小数2桁まで）
export const dimensionProblem = (value) => (metersToCm(value) === undefined ? 'm の数字（小数2桁まで）' : null);
// 寸法の欄が未確認（空）か
export const isUnmeasured = (value) => metersToCm(value) == null;

// 画面の編集の形 → 受け口の本文。送れないときは {problem}
export function editorBody(editor, {locationKey, pointKey} = {}) {
  const lines = editor.lines.filter((line) => line.length);
  if (lines.some((line) => line.length < 2)) return {problem: '線は2点以上にしてください'};
  if (!lines.length && !editor.sketchStrokes.length) return {problem: '地図かスクショに線を引いてください'};
  if (!editor.startsOn) return {problem: '使う日を入れてください'};
  const dims = {};
  for (const [field, key] of [['sidewalkWidth', 'sidewalkWidthCm'], ['useWidth', 'useWidthCm'], ['length', 'lengthCm']]) {
    const cm = metersToCm(editor[field]);
    if (cm === undefined) return {problem: '寸法は m の数字（小数2桁まで）で入れてください'};
    dims[key] = cm;
  }
  const body = {lines, sketchStrokes: editor.sketchStrokes.length ? editor.sketchStrokes : null, startsOn: editor.startsOn, endsOn: editor.endsOn || editor.startsOn,
    startTime: editor.startTime || null, endTime: editor.endTime || null, note: editor.note || null, ...dims};
  if (editor.marks?.some((mark) => !String(mark.label ?? '').trim())) return {problem: 'カメラと被写体の印に名前を入れてください'};
  body.marks = (editor.marks ?? []).map(({kind, label, lat, lng, heading}) => ({kind, label: String(label).trim(), lat, lng, heading: kind === 'camera' ? heading ?? null : null}));
  const use = editor.vehicleUse ?? 'unverified';
  const count = String(editor.vehicleCount ?? '').trim();
  if (use === 'use' && count && (!/^\d{1,2}$/.test(count) || Number(count) < 1 || Number(count) > DETAIL_LIMITS.vehicleCount)) return {problem: `車両の台数は 1〜${DETAIL_LIMITS.vehicleCount} の数字で入れてください`};
  body.vehicles = use === 'use' ? {use, count: count ? Number(count) : null, note: String(editor.vehicleNote ?? '').trim() || null} : {use, count: null, note: null};
  body.scenes = [...(editor.scenes ?? [])];
  body.lead = {name: String(editor.leadName ?? '').trim() || null, address: String(editor.leadAddress ?? '').trim() || null, tel: String(editor.leadTel ?? '').trim() || null};
  if (editor.sketchImage) body.sketchImage = editor.sketchImage;
  if (!editor.key) Object.assign(body, {locationKey, pointKey});
  return {body};
}
