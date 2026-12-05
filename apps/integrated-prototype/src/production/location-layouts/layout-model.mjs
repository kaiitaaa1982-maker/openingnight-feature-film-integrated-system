// ロケ地の配置図（区画・配線・備品）と喫煙スペース（移行 20261126T1947。会社ルートの plans/2026-11-23-location-scout.md の手順5a・判断6・6b・7）の、画面とサーバーで同じにする決まり。
// 上限・入力の判定・DB の行との行き来・喫煙所の知らせ・画面の編集（区画を置く・動かす・配線を引く・備品の表）を純関数で置く。DB・DOM に触れない。
// 座標は見取り図（src/ProductionLocationPlan.jsx と同じ 16:9 の下地）の上の 0〜10000 の整数（1万分率）。小数は持たない。
import {POINT_PHOTO_MAX_BYTES, POINT_PHOTO_TYPES, hasImageSignature} from '../location-points-model.mjs';
import {unknownFieldErrors} from '../../core/request-fields.mjs';

export const LAYOUT_SCALE = 10000;
export const LAYOUT_LIMITS = Object.freeze({
  zones: 40, equipmentPerZone: 30, equipmentPerLocation: 200, wires: 60, wirePoints: 100, photosPerZone: 20,
  zoneName: 40, zoneNote: 500, equipmentName: 80, equipmentNote: 200, quantity: 9999, capacity: 20, key: 40, minZoneSize: 200,
});
// 区画の種類（決まった10個）。short は図の上に名前が無いときの短い名前
export const ZONE_KINDS = Object.freeze([
  {value: 'director_base', label: '演出ベース', short: '演出'},
  {value: 'sound_base', label: '録音ベース', short: '録音'},
  {value: 'camera_gear', label: '撮影部の機材置き場', short: '撮影 機材'},
  {value: 'lighting_gear', label: '照明部の機材置き場', short: '照明 機材'},
  {value: 'gear_room', label: '機材部屋', short: '機材部屋'},
  {value: 'production_base', label: '制作ベース', short: '制作ベース'},
  {value: 'green_room', label: '控室', short: '控室'},
  {value: 'makeup_room', label: 'メイクルーム', short: 'メイク'},
  {value: 'smoking', label: '喫煙所', short: '喫煙所'},
  {value: 'other', label: 'その他', short: 'その他'},
]);
const KIND_SET = new Set(ZONE_KINDS.map((k) => k.value));
// 定員（人）を持てる区画（部屋割りの手順5b が使う部屋）。DB の CHECK と同じ
export const ROOM_KINDS = Object.freeze(['green_room', 'makeup_room']);
export const kindLabel = (kind) => ZONE_KINDS.find((k) => k.value === kind)?.label ?? '';
export const WIRE_KINDS = Object.freeze([
  {value: 'power', label: '電源', dash: ''},
  {value: 'video', label: '映像', dash: '14 7'},
  {value: 'audio', label: '音声', dash: '3 6'},
]);
const WIRE_SET = new Set(WIRE_KINDS.map((k) => k.value));
export const wireKind = (kind) => WIRE_KINDS.find((k) => k.value === kind) || WIRE_KINDS[0];
// 喫煙スペースの有無（既定は未確認。推し量って埋めない）
export const SMOKING = Object.freeze({yes: '有', no: '無', unverified: '未確認'});

const fail = (message) => { throw Error(message); };
export const LAYOUT_FIELDS = Object.freeze(['smoking', 'zones', 'wires']);
export const ZONE_FIELDS = Object.freeze(['key', 'kind', 'name', 'x', 'y', 'w', 'h', 'capacity', 'note', 'equipment']);
export const EQUIPMENT_FIELDS = Object.freeze(['key', 'name', 'quantity', 'note']);
export const WIRE_FIELDS = Object.freeze(['kind', 'points']);
export const LAYOUT_PHOTO_FIELDS = Object.freeze(['zoneKey', 'equipmentKey', 'fileName', 'mimeType', 'base64']);
// 本文の知らない欄は黙って捨てずに誤りにする（docs/rules/architecture.md「受け口の本文の知らない欄」）。誤りは unknownFields つきの Error（受け口が 400 にする）
const rejectUnknown = (raw, allowed, field = null) => {
  const errors = unknownFieldErrors(raw, allowed, {field});
  if (errors.length) throw Object.assign(new Error(`${errors.map((e) => e.field).join('・')} は${errors[0].message}`), {unknownFields: errors});
};
const text = (value) => (typeof value === 'string' ? value.trim() : '');
const blank = (value) => value == null || (typeof value === 'string' && value.trim() === '');
function field(value, label, max, required = false) {
  if (value != null && typeof value !== 'string') fail(`${label}を確認してください`);
  const s = text(value);
  if (required && !s) fail(`${label}を入れてください`);
  if (s.length > max) fail(`${label}は${max}字までです`);
  return s || null;
}
function int(value, label, min, max) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) fail(`${label}は${min}〜${max}の整数です`);
  return value;
}
const keyOk = (key) => typeof key === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(key);
// 保存済みと送られた識別子のどれとも違う識別子（z1・z2…／e1・e2…）
function newKey(prefix, taken) {
  let max = 0;
  for (const key of taken) { const m = new RegExp(`^${prefix}(\\d+)$`).exec(key); if (m) max = Math.max(max, Number(m[1])); }
  return `${prefix}${max + 1}`;
}
// 識別子は、保存済みのもの（この配置図で前に振ったもの）か空（新しい行）だけを受ける。新しい行には誰とも重ならない識別子を振る（消した区画の写真を付けない）
function keysFor(list, prefix, saved, label) {
  const given = list.map((item) => (blank(item?.key) ? null : item.key));
  for (const key of given) if (key != null && (!keyOk(key) || !saved.has(key))) fail(`${label}の識別子を確認してください（読み直してください）`);
  const used = given.filter(Boolean);
  if (new Set(used).size !== used.length) fail(`${label}の識別子が重複しています`);
  const taken = [...saved, ...used];
  return given.map((key) => { if (key) return key; const next = newKey(prefix, taken); taken.push(next); return next; });
}

// 配置図の本文 → DB の行。誤りは Error（受け口が 422 にする）。savedZoneKeys・savedEquipmentKeys はこのロケ地の保存済みの識別子
export function normalizeLayout(input, {savedZoneKeys = [], savedEquipmentKeys = []} = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('配置図を確認してください');
  rejectUnknown(input, LAYOUT_FIELDS);
  const smoking = input.smoking == null ? 'unverified' : input.smoking;
  if (!Object.hasOwn(SMOKING, smoking)) fail('喫煙スペースは 有・無・未確認 のどれかです');
  const zonesIn = input.zones ?? [], wiresIn = input.wires ?? [];
  if (!Array.isArray(zonesIn) || !Array.isArray(wiresIn)) fail('配置図を確認してください');
  if (zonesIn.length > LAYOUT_LIMITS.zones) fail(`区画は1つのロケ地に${LAYOUT_LIMITS.zones}個までです`);
  if (wiresIn.length > LAYOUT_LIMITS.wires) fail(`配線は1つのロケ地に${LAYOUT_LIMITS.wires}本までです`);
  zonesIn.forEach((z, index) => {
    if (!z || typeof z !== 'object' || Array.isArray(z)) fail('区画を確認してください');
    rejectUnknown(z, ZONE_FIELDS, `zones.${index}`);
  });
  wiresIn.forEach((wire, index) => rejectUnknown(wire, WIRE_FIELDS, `wires.${index}`));
  const zoneKeys = keysFor(zonesIn, 'z', new Set(savedZoneKeys), '区画');
  const equipmentIn = zonesIn.flatMap((z, zoneIndex) => {
    const list = z.equipment ?? [];
    if (!Array.isArray(list)) fail('備品を確認してください');
    if (list.length > LAYOUT_LIMITS.equipmentPerZone) fail(`備品は1つの区画に${LAYOUT_LIMITS.equipmentPerZone}行までです`);
    list.forEach((e, n) => {
      if (!e || typeof e !== 'object' || Array.isArray(e)) fail('備品を確認してください');
      rejectUnknown(e, EQUIPMENT_FIELDS, `zones.${zoneIndex}.equipment.${n}`);
    });
    return list;
  });
  if (equipmentIn.length > LAYOUT_LIMITS.equipmentPerLocation) fail(`備品は1つのロケ地に${LAYOUT_LIMITS.equipmentPerLocation}行までです`);
  const equipmentKeys = keysFor(equipmentIn, 'e', new Set(savedEquipmentKeys), '備品');
  let e = 0;
  const zones = [], equipment = [];
  zonesIn.forEach((z, index) => {
    if (!KIND_SET.has(z.kind)) fail('区画の種類を確認してください');
    const x = int(z.x, '区画の位置', 0, LAYOUT_SCALE - 1), y = int(z.y, '区画の位置', 0, LAYOUT_SCALE - 1);
    const w = int(z.w, '区画の幅', LAYOUT_LIMITS.minZoneSize, LAYOUT_SCALE), h = int(z.h, '区画の高さ', LAYOUT_LIMITS.minZoneSize, LAYOUT_SCALE);
    if (x + w > LAYOUT_SCALE || y + h > LAYOUT_SCALE) fail('区画が図の外にはみ出しています');
    const capacity = z.capacity == null || z.capacity === '' ? null : int(z.capacity, '定員', 1, LAYOUT_LIMITS.capacity);
    if (capacity != null && !ROOM_KINDS.includes(z.kind)) fail('定員は控室とメイクルームだけに入れます');
    zones.push({zone_key: zoneKeys[index], zone_no: index + 1, kind: z.kind, name: field(z.name, '区画の名前', LAYOUT_LIMITS.zoneName, true),
      x_e4: x, y_e4: y, w_e4: w, h_e4: h, capacity, note: field(z.note, '区画のメモ', LAYOUT_LIMITS.zoneNote)});
    (z.equipment ?? []).forEach((item, n) => {
      equipment.push({zone_key: zoneKeys[index], equipment_key: equipmentKeys[e], equipment_no: n + 1, name: field(item.name, '備品の名前', LAYOUT_LIMITS.equipmentName, true),
        quantity: int(item.quantity, '備品の数', 1, LAYOUT_LIMITS.quantity), note: field(item.note, '備品のメモ', LAYOUT_LIMITS.equipmentNote)});
      e += 1;
    });
  });
  const wires = wiresIn.map((wire, index) => {
    if (!wire || typeof wire !== 'object' || !WIRE_SET.has(wire.kind)) fail('配線の種類は 電源・映像・音声 のどれかです');
    const points = wire.points;
    if (!Array.isArray(points) || points.length < 2 || points.length > LAYOUT_LIMITS.wirePoints) fail(`配線の点は2〜${LAYOUT_LIMITS.wirePoints}個です`);
    const pairs = points.map((p) => { if (!Array.isArray(p) || p.length !== 2) fail('配線の点を確認してください'); return [int(p[0], '配線の点', 0, LAYOUT_SCALE), int(p[1], '配線の点', 0, LAYOUT_SCALE)]; });
    return {wire_no: index + 1, kind: wire.kind, points_json: JSON.stringify(pairs)};
  });
  return {smoking, zones, equipment, wires};
}

// 配置図の保存で区画と備品を入れ直したあと、入れ直す写真の結び付き（残る区画・備品を指すものだけ）
export function keptLayoutPhotos(photoRows, normalized) {
  const zones = new Set(normalized.zones.map((z) => z.zone_key)), items = new Set(normalized.equipment.map((x) => x.equipment_key));
  return photoRows.filter((r) => (r.zone_key != null ? zones.has(r.zone_key) : items.has(r.equipment_key)));
}

// DB の行 → ロケ地ごとの配置図（受け口が返す形）。配置図の頭が無いロケ地は返さない（画面は emptyLayout を使う）
export function layoutsFromRows({heads = [], zones = [], equipment = [], wires = [], photos = []}) {
  const photo = (r) => ({documentId: Number(r.document_id), no: Number(r.photo_no), fileName: r.file_name ?? null});
  const id = (...parts) => parts.join('\u0000');
  const zonePhotos = new Map(), images = new Map();
  for (const r of photos) {
    if (r.zone_key != null) { const k = id(r.location_key, r.zone_key); if (!zonePhotos.has(k)) zonePhotos.set(k, []); zonePhotos.get(k).push(photo(r)); }
    else images.set(id(r.location_key, r.equipment_key), photo(r));
  }
  const items = new Map();
  for (const r of equipment) {
    const k = id(r.location_key, r.zone_key);
    if (!items.has(k)) items.set(k, []);
    items.get(k).push({key: r.equipment_key, no: Number(r.equipment_no), name: r.name, quantity: Number(r.quantity), note: r.note ?? null, image: images.get(id(r.location_key, r.equipment_key)) ?? null});
  }
  const out = new Map(heads.map((h) => [h.location_key, {locationKey: h.location_key, version: Number(h.version), smoking: h.smoking, zones: [], wires: []}]));
  for (const r of zones) {
    const layout = out.get(r.location_key);
    if (!layout) continue;
    layout.zones.push({key: r.zone_key, no: Number(r.zone_no), kind: r.kind, name: r.name, x: Number(r.x_e4), y: Number(r.y_e4), w: Number(r.w_e4), h: Number(r.h_e4),
      capacity: r.capacity == null ? null : Number(r.capacity), note: r.note ?? null,
      photos: (zonePhotos.get(id(r.location_key, r.zone_key)) || []).sort((a, b) => a.no - b.no),
      equipment: (items.get(id(r.location_key, r.zone_key)) || []).sort((a, b) => a.no - b.no)});
  }
  for (const r of wires) out.get(r.location_key)?.wires.push({no: Number(r.wire_no), kind: r.kind, points: JSON.parse(r.points_json)});
  for (const layout of out.values()) { layout.zones.sort((a, b) => a.no - b.no); layout.wires.sort((a, b) => a.no - b.no); }
  return [...out.values()];
}
export const emptyLayout = (locationKey) => ({locationKey, version: 0, smoking: 'unverified', zones: [], wires: []});

// 喫煙スペースと喫煙所の区画が食い違うときの知らせ（文字の札。色に頼らない）
export function smokingWarnings(smoking, zones = []) {
  const has = zones.some((z) => z.kind === 'smoking');
  if (smoking === 'yes' && !has) return ['喫煙所の区画なし'];
  if (smoking === 'no' && has) return ['喫煙 無なのに喫煙所あり'];
  return [];
}
// 図の上の区画の名前（「控室A 1人」）
export const zoneLabel = (zone) => `${text(zone?.name) || ZONE_KINDS.find((k) => k.value === zone?.kind)?.short || ''}${zone?.capacity ? ` ${zone.capacity}人` : ''}`;

// 写真を足す本文 → {zoneKey|equipmentKey, fileName, mimeType, bytes}。誤りは Error（受け口が 400 にする）。形式と大きさは地点の写真と同じ
export function normalizeLayoutPhotoInput(input) {
  rejectUnknown(input, LAYOUT_PHOTO_FIELDS);
  const zoneKey = blank(input?.zoneKey) ? null : input.zoneKey, equipmentKey = blank(input?.equipmentKey) ? null : input.equipmentKey;
  if ((zoneKey == null) === (equipmentKey == null)) fail('写真を結ぶ区画か備品のどちらか1つを選んでください');
  for (const key of [zoneKey, equipmentKey]) if (key != null && !keyOk(key)) fail('写真を結ぶ先を確認してください');
  const fileName = field(input?.fileName, 'ファイル名', 240, true);
  if (!POINT_PHOTO_TYPES.includes(input?.mimeType)) fail('写真は JPEG・PNG・WebP だけです');
  if (typeof input.base64 !== 'string' || !input.base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64)) fail('写真の中身を読めません');
  const size = Math.floor(input.base64.length * 3 / 4) - (input.base64.endsWith('==') ? 2 : input.base64.endsWith('=') ? 1 : 0);
  if (size <= 0 || size > POINT_PHOTO_MAX_BYTES) fail('写真は 6MB までです');
  const binary = atob(input.base64), bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  if (!hasImageSignature(bytes, input.mimeType)) fail('写真の中身が JPEG・PNG・WebP ではありません');
  return {zoneKey, equipmentKey, fileName, mimeType: input.mimeType, bytes};
}

// --- 画面の編集（どれも新しい下書きを返す。下書きの区画・備品は uid で見分け、保存のときに外す） ---

const clamp = (v, min, max) => Math.min(max, Math.max(min, Math.round(v)));
// 2点（どちらの向きでも）→ 図の中に収めた長方形。小さすぎれば null
export function rectFrom(a, b) {
  const x1 = clamp(Math.min(a.x, b.x), 0, LAYOUT_SCALE), y1 = clamp(Math.min(a.y, b.y), 0, LAYOUT_SCALE);
  const x2 = clamp(Math.max(a.x, b.x), 0, LAYOUT_SCALE), y2 = clamp(Math.max(a.y, b.y), 0, LAYOUT_SCALE);
  if (x2 - x1 < LAYOUT_LIMITS.minZoneSize || y2 - y1 < LAYOUT_LIMITS.minZoneSize) return null;
  return {x: Math.min(x1, LAYOUT_SCALE - LAYOUT_LIMITS.minZoneSize), y: Math.min(y1, LAYOUT_SCALE - LAYOUT_LIMITS.minZoneSize), w: x2 - x1, h: y2 - y1};
}
// 新しい区画の名前。控室は A・B…と順に、ほかは種類の名前
export function nextZoneName(zones, kind) {
  if (kind !== 'green_room') return kindLabel(kind);
  const used = new Set(zones.filter((z) => z.kind === 'green_room').map((z) => z.name));
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') if (!used.has(`控室${letter}`)) return `控室${letter}`;
  return '控室';
}
export function addZone(draft, rect, kind, uid) {
  if (draft.zones.length >= LAYOUT_LIMITS.zones || !rect) return draft;
  const zone = {uid, key: null, kind, name: nextZoneName(draft.zones, kind), ...rect, capacity: kind === 'green_room' ? 1 : null, note: null, photos: [], equipment: []};
  return {...draft, zones: [...draft.zones, zone]};
}
export function editZone(draft, uid, patch) {
  return {...draft, zones: draft.zones.map((z) => {
    if (z.uid !== uid) return z;
    const next = {...z, ...patch};
    if (!ROOM_KINDS.includes(next.kind)) next.capacity = null;
    return next;
  })};
}
export const removeZone = (draft, uid) => ({...draft, zones: draft.zones.filter((z) => z.uid !== uid)});
// 区画を動かす（図の外に出さない）
export function moveZone(zone, dx, dy) {
  return {...zone, x: clamp(zone.x + dx, 0, LAYOUT_SCALE - zone.w), y: clamp(zone.y + dy, 0, LAYOUT_SCALE - zone.h)};
}
// 区画の右下の角を動かす（小さすぎない・図の外に出さない）
export function resizeZone(zone, w, h) {
  return {...zone, w: clamp(w, LAYOUT_LIMITS.minZoneSize, LAYOUT_SCALE - zone.x), h: clamp(h, LAYOUT_LIMITS.minZoneSize, LAYOUT_SCALE - zone.y)};
}

// 指でなぞった点の並び → 配線の点（近すぎる点を落とし、多ければ間引く。両端は残す）。2点に満たなければ null
export function wirePoints(raw, max = LAYOUT_LIMITS.wirePoints) {
  const pts = [];
  for (const p of raw) {
    const q = [clamp(p.x, 0, LAYOUT_SCALE), clamp(p.y, 0, LAYOUT_SCALE)], last = pts.at(-1);
    if (!last || Math.abs(q[0] - last[0]) + Math.abs(q[1] - last[1]) >= 60) pts.push(q);
  }
  // なぞり終えた点は必ず残す（近すぎれば、その前の点と置き換える）
  const end = raw.at(-1);
  if (end && pts.length) {
    const q = [clamp(end.x, 0, LAYOUT_SCALE), clamp(end.y, 0, LAYOUT_SCALE)], last = pts.at(-1);
    const near = Math.abs(q[0] - last[0]) + Math.abs(q[1] - last[1]) < 60;
    if (near && pts.length > 1) pts[pts.length - 1] = q;
    else if (!near) pts.push(q);
  }
  if (pts.length < 2) return null;
  if (pts.length <= max) return pts;
  const out = [];
  for (let i = 0; i < max; i += 1) out.push(pts[Math.round((i * (pts.length - 1)) / (max - 1))]);
  return out;
}
export function addWire(draft, kind, points) {
  if (!points || draft.wires.length >= LAYOUT_LIMITS.wires) return draft;
  return {...draft, wires: [...draft.wires, {kind, points}]};
}
export const removeWire = (draft, index) => ({...draft, wires: draft.wires.filter((_, i) => i !== index)});

// 備品の表（共通の表）の行と、表で直した行 → 区画の備品
export const equipmentSheetRows = (zone) => (zone?.equipment || []).map((item) => ({id: item.uid, name: item.name ?? '', quantity: item.quantity ?? null, note: item.note ?? '', image: item.image ? '有' : ''}));
export function editEquipmentFromSheet(draft, zoneUid, rows, makeUid) {
  return {...draft, zones: draft.zones.map((z) => {
    if (z.uid !== zoneUid) return z;
    const byUid = new Map((z.equipment || []).map((item) => [item.uid, item]));
    const equipment = rows.filter((row) => !(blank(row.name) && blank(row.quantity) && blank(row.note))).map((row) => {
      const prev = byUid.get(row.id);
      return {...(prev || {uid: row.id || makeUid(), key: null, image: null}), name: row.name ?? '', quantity: row.quantity === '' ? null : row.quantity ?? null, note: blank(row.note) ? null : String(row.note)};
    });
    return {...z, equipment};
  })};
}

// 図の上の備品の印（区画の右下に、行ごとに小さい四角。多いときは数）
export function equipmentMarks(zone, size = 180, gap = 60, max = 6) {
  const items = zone?.equipment || [];
  const shown = Math.min(items.length, max);
  const marks = [];
  for (let i = 0; i < shown; i += 1) {
    const x = zone.x + zone.w - gap - (i + 1) * size - i * (gap / 2), y = zone.y + zone.h - gap - size;
    if (x < zone.x + gap) break;
    marks.push({x, y, size});
  }
  return {marks, more: items.length - marks.length};
}

// 画面の下書き（読んだ配置図に uid を付けたもの）→ 保存の本文
export function layoutPayload(draft) {
  return {
    smoking: draft.smoking,
    zones: draft.zones.map((z) => ({key: z.key ?? null, kind: z.kind, name: z.name, x: z.x, y: z.y, w: z.w, h: z.h, capacity: z.capacity ?? null, note: z.note ?? null,
      equipment: (z.equipment || []).map((item) => ({key: item.key ?? null, name: item.name, quantity: item.quantity, note: item.note ?? null}))})),
    wires: draft.wires.map((w) => ({kind: w.kind, points: w.points})),
  };
}
// 保存の前に画面で示す誤り（サーバーと同じ判定）。無ければ null
export function layoutProblem(draft, saved = {}) {
  try { normalizeLayout(layoutPayload(draft), saved); return null; } catch (error) { return error.message; }
}
// 読んだ配置図 → 画面の下書き（区画・備品に uid を付ける）
export function layoutDraft(layout, makeUid) {
  return {...layout, zones: layout.zones.map((z) => ({...z, uid: makeUid(), equipment: (z.equipment || []).map((item) => ({...item, uid: makeUid()}))}))};
}
// 写真を足した・外したあと（配置図の版が進む）、読み直した配置図の写真と画像と版を、未保存の下書きに当てる（下書きの区画・備品の直しは残す）。
// 下書きで消した区画・まだ保存していない区画には当てない
export function withSavedPhotos(draft, layout) {
  const zones = new Map(layout.zones.map((z) => [z.key, z]));
  const images = new Map(layout.zones.flatMap((z) => z.equipment.map((item) => [item.key, item.image])));
  return {...draft, version: layout.version, zones: draft.zones.map((z) => (z.key == null || !zones.has(z.key) ? z : {
    ...z, photos: zones.get(z.key).photos, equipment: (z.equipment || []).map((item) => (item.key == null || !images.has(item.key) ? item : {...item, image: images.get(item.key)})),
  }))};
}
// 写真・画像を足した・外したあと、読み直した配置図をどう当てるか。受け口の返した版（version）と読んだ版が同じときだけ、写真を未保存の下書きに当てる（merge）。
// 違えば、間にほかの人の保存が入っている。古い下書きのまま版だけ新しくすると次の保存で相手の直しを黙って上書きするので、全部を読み直す（reload）。
// 未保存の直しがあったなら lostChanges で知らせる
export function afterPhotoChange({base, draft, layout, version}) {
  if (layout && Number(layout.version) === Number(version)) return {action: 'merge', base: withSavedPhotos(base, layout), draft: withSavedPhotos(draft, layout)};
  return {action: 'reload', lostChanges: JSON.stringify(layoutPayload(draft)) !== JSON.stringify(layoutPayload(base))};
}
// 配置図に中身があるか（区画・配線・部屋割りのどれかがある、または喫煙の有無を確かめてある）。備品と写真は区画に付くので区画で数える
export const layoutHasContent = (head) => Number(head?.zones) > 0 || Number(head?.wires) > 0 || Number(head?.rooms) > 0 || (head?.smoking != null && head.smoking !== 'unverified');
// 制作の保存で外すロケ地のうち、配置図に中身があるもの（ロケ地の key）。制作の保存はこれがあれば 422 で断る（黙って配置図を消さない）
export const layoutBlockedLocations = (heads, keptLocations) => heads.filter((h) => !keptLocations.has(h.location_key) && layoutHasContent(h)).map((h) => h.location_key);
