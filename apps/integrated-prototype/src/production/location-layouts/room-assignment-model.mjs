// 部屋割り（会社ルートの plans/2026-11-23-location-scout.md の手順5b・判断5・「部屋割りの基準」R1〜R10。移行 20261126T1948）の、画面とサーバーで同じにする決まり。
// 役の格・その日にそのロケ地に出る人（R6）・基準どおりの割り振りの案・いまの部屋割りの要確認・保存の本文の判定を純関数で置く。DB・DOM に触れない。
//
// 基準（上から順に当てる。番号は画面に「なぜこの部屋か」として出す。正本は手順9で brain の手順書へ移す）
//   R1 主演は1人部屋 / R2 脇役は2人で相部屋 / R3 格は人が付ける（未設定は割り振らない）/ R4 1人部屋が足りなければ準主演から相部屋へ。
//   主演が1人部屋に入れなければ止める / R5 相部屋は入り時間の近い人どうし / R6 その日に出る人だけ / R7 メイクルームと控室は別の区画
// 実装の読み替え（計画の R8〜R10。仮決め。手順8で代表が見直す）。番号は実際に起きたことに合わせる
//   - 部屋は「控室」（green_room）の区画で、定員のあるものだけ。1人部屋＝定員1の控室、相部屋＝定員2以上の控室（相部屋も2人まで。R2）
//   - R8 準主演は主演の次に残った1人部屋に入る。1人部屋が尽きて相部屋へ回った準主演は R4
//   - R9 その他は脇役のあとに、脇役と同じ2人の相部屋の組み方で入れる
//   - R10 相部屋が尽きたら、残った1人部屋に1人ずつ入れる。それも無ければ「部屋が足りない」（R10）。定員の無い控室は使わず要確認（R10）
//   - 入りで相手を選んだ相部屋の2人に R5 を足す
//   - R5 の組み方: 優先の順（準主演 → 脇役 → その他、同じ格は入りの早い順・入りが無い人は最後・同じなら役の識別子の順）に1人ずつ取り、
//     残る人のうち最も優先の格の人から、入りの差が最も小さい人を相手にする（同じ差なら入りの早い人、同じなら識別子の順）。
//     入りが無い人は相手を入りで選ばず、残りの先頭と組む（推し量らない。要確認に出す）
//   - R7 は区画の種類が違うので、「メイクルームが無い」「メイクルームの枠が控室の枠と重なる」を同じ区画とみなして知らせる（割り振りは出す）
import {unknownFieldErrors} from '../../core/request-fields.mjs';

export const TIERS = Object.freeze([
  {value: 'lead', label: '主演'},
  {value: 'second_lead', label: '準主演'},
  {value: 'supporting', label: '脇役'},
  {value: 'other', label: 'その他'},
]);
const TIER_RANK = Object.freeze({lead: 0, second_lead: 1, supporting: 2, other: 3});
export const tierLabel = (tier) => TIERS.find((t) => t.value === tier)?.label ?? '';
export const RULES = Object.freeze({
  R1: '主演は1人部屋', R2: '脇役は2人で相部屋', R3: '格は人が付ける（未設定は割り振らない）', R4: '1人部屋が足りなければ準主演から相部屋へ。主演が1人部屋に入れなければ止める',
  R5: '相部屋は入り時間の近い人どうし', R6: 'その日に出る人だけ', R7: 'メイクルームと控室は別の区画',
  R8: '準主演は主演の次に残った1人部屋', R9: 'その他は脇役のあとに2人の相部屋', R10: '相部屋が尽きたら残った1人部屋に1人ずつ。定員と入りの無いものは要確認',
});
// 割り振れない理由（要確認）と知らせ（R7。割り振りは出す）
export const REASONS = Object.freeze({
  tier_missing: '格が未設定', no_room: '部屋が足りない', lead_no_single: '主演が1人部屋に入れない', stopped: '止めた（主演が1人部屋に入れない）',
  call_missing: '入りが無い', zone_missing: '部屋が配置図に無い', over_capacity: '定員を超える', not_appearing: 'この日に出ない', unassigned: '部屋が決まっていない',
  capacity_missing: '定員が未設定', changed_after_confirm: '確定のあとに変わった', lead_stop: '割り振りを止めた',
});
export const ROOM_LIMITS = Object.freeze({people: 300, reason: 200});
export const ROOM_ASSIGNMENT_FIELDS = Object.freeze(['rows', 'confirm', 'productionVersion']);
export const ROOM_ROW_FIELDS = Object.freeze(['characterKey', 'zoneKey', 'rules', 'source', 'reason']);
export const TIER_FIELDS = Object.freeze(['tiers']);
export const TIER_ROW_FIELDS = Object.freeze(['characterKey', 'tier']);
const RULES_FORM = /^R(?:[1-9]|10)(・R(?:[1-9]|10))*$/;

const fail = (message) => { throw Error(message); };
// 本文の知らない欄は黙って捨てずに誤りにする（docs/rules/architecture.md「受け口の本文の知らない欄」）。誤りは unknownFields つきの Error（受け口が 400 にする）
const rejectUnknown = (raw, allowed, field = null) => {
  const errors = unknownFieldErrors(raw, allowed, {field});
  if (errors.length) throw Object.assign(new Error(`${errors.map((e) => e.field).join('・')} は${errors[0].message}`), {unknownFields: errors});
};
const cmpKey = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
// 入り（'YYYY-MM-DDTHH:MM'）→ 分。読めなければ null（推し量らない）
export function callMinutes(value) {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)$/.exec(String(value ?? ''));
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])) / 60000;
}
// 入りの早い順（入りが無い人は最後）、同じなら役の識別子の順
function byCall(a, b) {
  const x = callMinutes(a.callTime), y = callMinutes(b.callTime);
  if (x != null && y != null && x !== y) return x - y;
  if ((x == null) !== (y == null)) return x == null ? 1 : -1;
  return cmpKey(a.key, b.key);
}
const join = (...codes) => [...new Set(codes.filter(Boolean))].join('・');

// R6: その撮影日・そのロケ地に出る役（シーンの割り当て × シーンのロケ地 × 出演）。入りは日々スケの入り（production_calls.call_time）。
// sceneIds はその日に割り当てたシーン、sceneLocations は シーン→ロケ地、appearances は {scene_id, character_key}、calls は {day_id, character_key, call_time}
export function dayPeople({dayId, sceneIds = [], sceneLocations = new Map(), appearances = [], calls = [], characters = [], tiers = new Map()}, locationKey) {
  const scenes = new Set(sceneIds.map(Number).filter((id) => sceneLocations.get(id) === locationKey));
  const keys = new Set(appearances.filter((a) => scenes.has(Number(a.scene_id))).map((a) => a.character_key));
  const callOf = new Map(calls.filter((c) => Number(c.day_id) === Number(dayId)).map((c) => [c.character_key, c.call_time ?? null]));
  return characters.filter((c) => keys.has(c.key))
    .map((c) => ({key: c.key, name: c.name, actorName: c.actor_name ?? c.actorName ?? null, tier: tiers.get(c.key) ?? null, callTime: callOf.get(c.key) ?? null}))
    .sort((a, b) => cmpKey(a.key, b.key));
}

// 部屋（控室）と R7 の知らせ。zones は配置図の区画（layoutsFromRows の形）
export function roomsOf(zones = []) {
  const greens = zones.filter((z) => z.kind === 'green_room').sort((a, b) => a.no - b.no);
  const rooms = greens.filter((z) => Number.isSafeInteger(z.capacity) && z.capacity >= 1);
  const notices = [];
  for (const z of greens) if (!rooms.includes(z)) notices.push({code: 'capacity_missing', rule: 'R10', zoneKey: z.key, alert: true, message: `${z.name}の${REASONS.capacity_missing}`});
  const makeups = zones.filter((z) => z.kind === 'makeup_room');
  if (greens.length && !makeups.length) notices.push({code: 'no_makeup', rule: 'R7', alert: false, message: 'メイクルームが無い（控室で支度する）'});
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const m of makeups) for (const g of greens) if (overlap(m, g)) notices.push({code: 'makeup_overlap', rule: 'R7', zoneKey: m.key, alert: false, message: `${m.name}が${g.name}と重なる`});
  return {singles: rooms.filter((z) => z.capacity === 1), shared: rooms.filter((z) => z.capacity >= 2), rooms, notices};
}

// R1〜R7 で割り振りの案を作る。people は dayPeople の形、zones は配置図の区画。
// 返す形: {rows: [{characterKey, zoneKey|null, rules, source:'auto'}]（people の並び）, unassignable: [{characterKey, reason, rules}],
//          notices: [{code, rule, alert, message, characterKey?, zoneKey?}], stopped: bool}
export function assignRooms({people = [], zones = []}) {
  const {singles, shared, notices} = roomsOf(zones);
  const placed = new Map(), unassignable = [];
  const put = (person, zoneKey, rules) => placed.set(person.key, {zoneKey, rules});
  const refuse = (person, reason, rules) => { unassignable.push({characterKey: person.key, reason, rules}); put(person, null, rules); };
  const tiered = [], untiered = [];
  for (const p of people) (Object.hasOwn(TIER_RANK, p.tier ?? '') ? tiered : untiered).push(p);
  for (const p of [...untiered].sort(byCall)) refuse(p, 'tier_missing', 'R3');
  const group = (tier) => tiered.filter((p) => p.tier === tier).sort(byCall);
  const leads = group('lead');
  let stopped = false;
  if (leads.length > singles.length) {
    stopped = true;
    notices.push({code: 'lead_stop', rule: 'R4', alert: true, message: `主演${leads.length}人に1人部屋${singles.length}室。${REASONS.lead_stop}`});
    for (const p of leads) refuse(p, 'lead_no_single', 'R1・R4');
    for (const p of [...tiered].filter((p) => p.tier !== 'lead').sort((a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || byCall(a, b))) refuse(p, 'stopped', 'R4');
  } else {
    const freeSingles = [...singles];
    for (const p of leads) put(p, freeSingles.shift().key, 'R1');
    const overflow = [];
    for (const p of group('second_lead')) { if (freeSingles.length) put(p, freeSingles.shift().key, 'R8'); else overflow.push(p); }
    const base = (p) => ({second_lead: 'R4', supporting: 'R2', other: 'R9'})[p.tier];
    const rank = (p) => (p.tier === 'second_lead' ? 1 : TIER_RANK[p.tier]);
    const pool = [...overflow, ...group('supporting'), ...group('other')];
    const pairs = [];
    while (pool.length) {
      const first = pool.shift();
      if (!pool.length) { pairs.push({members: [first], byCall: false}); break; }
      const best = Math.min(...pool.map(rank)), candidates = pool.filter((p) => rank(p) === best);
      const t = callMinutes(first.callTime), timed = candidates.filter((p) => callMinutes(p.callTime) != null);
      let partner = candidates[0], matched = false;
      if (t != null && timed.length) {
        partner = timed.reduce((acc, p) => (Math.abs(callMinutes(p.callTime) - t) < Math.abs(callMinutes(acc.callTime) - t) ? p : acc));
        matched = true;
      }
      pool.splice(pool.indexOf(partner), 1);
      pairs.push({members: [first, partner], byCall: matched});
    }
    const freeShared = [...shared];
    for (const pair of pairs) {
      const room = freeShared.shift();
      if (room) { for (const p of pair.members) put(p, room.key, pair.byCall ? join(base(p), 'R5') : base(p)); continue; }
      for (const p of pair.members) { const single = freeSingles.shift(); if (single) put(p, single.key, 'R10'); else refuse(p, 'no_room', 'R10'); }
    }
  }
  const rows = people.map((p) => ({characterKey: p.key, zoneKey: placed.get(p.key)?.zoneKey ?? null, rules: placed.get(p.key)?.rules ?? null, source: 'auto', reason: null}));
  return {rows, unassignable, notices: [...notices, ...callMissingItems(people, rows)], stopped};
}

// 入りの無い人の要確認（R10）。案といまの部屋割りの両方で同じに数える: 部屋に2人以上いる（入りで相手を選べなかった）人だけ
function callMissingItems(people, rows) {
  const byKey = new Map(rows.map((r) => [r.characterKey, r])), counts = new Map();
  const appearing = new Set(people.map((p) => p.key));
  for (const r of rows) if (r.zoneKey != null && appearing.has(r.characterKey)) counts.set(r.zoneKey, (counts.get(r.zoneKey) || 0) + 1);
  return people.filter((p) => callMinutes(p.callTime) == null && (counts.get(byKey.get(p.key)?.zoneKey) || 0) > 1)
    .map((p) => ({code: 'call_missing', rule: 'R10', alert: true, characterKey: p.key, message: `${p.actorName || p.name}の${REASONS.call_missing}（相部屋の組み合わせを入りで選んでいない）`}));
}

// 割り振りの入力の指紋（確定のあとに変わったかを見る）。出る人・格・入りと、控室の識別子・定員だけから作る（並びによらない）。16桁の16進
export function roomInputsKey({people = [], zones = []}) {
  const text = JSON.stringify([
    people.map((p) => [p.key, p.tier ?? null, p.callTime ?? null]).sort((a, b) => cmpKey(a[0], b[0])),
    zones.filter((z) => z.kind === 'green_room').map((z) => [z.key, z.capacity ?? null]).sort((a, b) => cmpKey(a[0], b[0])),
  ]);
  let h1 = 0x811c9dc5, h2 = 5381;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = (Math.imul(h2, 33) + c) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

// 保存の行をシステムの案と比べる。案と同じ部屋・同じ番号の auto の行だけを auto のまま残し（理由は捨てる）、ほかは人の直し（manual・番号なし）にする。
// rows は normalizeRoomAssignment の行、proposal は assignRooms の rows
export function reconcileWithProposal(rows, proposal) {
  const auto = new Map(proposal.map((r) => [r.characterKey, r]));
  return rows.map((r) => {
    const p = auto.get(r.character_key);
    const same = r.source === 'auto' && p && (p.zoneKey ?? null) === r.zone_key && (p.rules ?? null) === r.rules;
    return same ? {...r, reason: null} : {...r, source: 'manual', rules: null};
  });
}

// いまの部屋割り（保存したもの・画面の下書き）の要確認と知らせ。人ごとに1つ（格が未設定を先に）。
// rows は {characterKey, zoneKey, rules, source, reason}。people はその日に出る人（R6）、zones は配置図の区画
// reasons は直前の割り振りの案の「割り振れない理由」（characterKey → 理由の code）。あれば「部屋が決まっていない」の代わりに出す
// stale は確定のあとに入力が変わった（受け口が確定の時点の指紋と比べる）。extra は直前の案の知らせ（割り振りを止めた など）
export function assignmentChecks({people = [], zones = [], rows = [], reasons = new Map(), stale = false, extra = []}) {
  const {rooms, notices} = roomsOf(zones);
  const items = [...(stale ? [{code: 'changed_after_confirm', rule: null, alert: true, message: REASONS.changed_after_confirm}] : []), ...extra, ...notices];
  const room = new Map(rooms.map((z) => [z.key, z])), known = new Set(zones.map((z) => z.key));
  const byKey = new Map(rows.map((r) => [r.characterKey, r])), appearing = new Set(people.map((p) => p.key));
  const counts = new Map();
  for (const r of rows) if (r.zoneKey != null && appearing.has(r.characterKey)) counts.set(r.zoneKey, (counts.get(r.zoneKey) || 0) + 1);
  for (const [zoneKey, n] of counts) {
    if (room.has(zoneKey) && n > room.get(zoneKey).capacity) items.push({code: 'over_capacity', rule: null, alert: true, zoneKey, message: `${room.get(zoneKey).name}は${REASONS.over_capacity}（${n}/${room.get(zoneKey).capacity}人）`});
  }
  for (const p of people) {
    const r = byKey.get(p.key), who = p.actorName || p.name;
    if (!Object.hasOwn(TIER_RANK, p.tier ?? '')) items.push({code: 'tier_missing', rule: 'R3', alert: true, characterKey: p.key, message: `${who}の${REASONS.tier_missing}`});
    else if (!r || r.zoneKey == null) {
      const code = reasons.get(p.key) ?? 'unassigned';
      items.push({code, rule: r?.rules ?? null, alert: true, characterKey: p.key, message: `${who}の${REASONS[code] ?? REASONS.unassigned}`});
    } else if (!known.has(r.zoneKey) || !room.has(r.zoneKey)) items.push({code: 'zone_missing', rule: null, alert: true, characterKey: p.key, message: `${who}の${REASONS.zone_missing}`});
  }
  const flagged = new Set(items.map((i) => i.characterKey).filter(Boolean));
  items.push(...callMissingItems(people, rows).filter((i) => !flagged.has(i.characterKey)));
  for (const r of rows) if (!appearing.has(r.characterKey)) items.push({code: 'not_appearing', rule: 'R6', alert: true, characterKey: r.characterKey, message: `${r.characterKey}は${REASONS.not_appearing}`});
  return {items, alerts: items.filter((i) => i.alert).length};
}

// 読んだ行（room-assignment-store.mjs の readRoomSources の形）→ 受け口と撮影日の画面が返す形（区画は配置図の受け口と同じ形の一部）。
// days は src.days の撮影日ごとに、出る人（R6）・保存した部屋割り・要確認の数（部屋割りが無ければ null）。確定のあとに入力が変わるか要確認が出れば stale
export function roomDaysView(src, locationKey) {
  const zones = src.zones.map((z) => ({key: z.zone_key, no: Number(z.zone_no), kind: z.kind, name: z.name, capacity: z.capacity == null ? null : Number(z.capacity),
    x: Number(z.x_e4), y: Number(z.y_e4), w: Number(z.w_e4), h: Number(z.h_e4)}));
  const tiers = new Map(src.tiers.map((t) => [t.character_key, t.tier]));
  const sceneLocations = new Map(src.dayScenes.map((s) => [Number(s.scene_id), locationKey]));
  const heads = new Map(src.heads.map((h) => [Number(h.day_id), h]));
  const days = src.days.map((d) => {
    const dayId = Number(d.id);
    const people = dayPeople({dayId, sceneIds: src.dayScenes.filter((s) => Number(s.day_id) === dayId).map((s) => Number(s.scene_id)), sceneLocations,
      appearances: src.appearances, calls: src.calls, characters: src.characters, tiers}, locationKey);
    const head = heads.get(dayId);
    const rows = src.rows.filter((r) => Number(r.day_id) === dayId).map((r) => ({characterKey: r.character_key, zoneKey: r.zone_key ?? null, rules: r.rules ?? null, source: r.source, reason: r.reason ?? null}));
    let assignment = null, alerts = null;
    if (head) {
      const base = assignmentChecks({people, zones, rows}).alerts;
      const stale = head.confirmed_inputs != null && (head.confirmed_inputs !== roomInputsKey({people, zones}) || base > 0);
      assignment = {version: Number(head.version), confirmedAt: head.confirmed_at ?? null, confirmedName: head.confirmed_name ?? null, stale, rows};
      alerts = base + (stale ? 1 : 0);
    }
    return {dayId, date: d.shoot_date, unit: d.unit, label: d.label, people, assignment, alerts};
  });
  return {zones, days, tiers: Object.fromEntries(tiers), tierVersion: src.tierVersion, layoutVersion: src.layoutVersion, productionVersion: src.productionVersion};
}

// 保存の本文 → DB の行。誤りは Error（受け口が 422 にする）。people はその日に出る人、zones は読んだ配置図の区画
export function normalizeRoomAssignment(input, {people = [], zones = []} = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('部屋割りを確認してください');
  rejectUnknown(input, ROOM_ASSIGNMENT_FIELDS);
  if (input.confirm != null && typeof input.confirm !== 'boolean') fail('確定を確認してください');
  const list = input.rows;
  if (!Array.isArray(list)) fail('部屋割りを確認してください');
  if (list.length > ROOM_LIMITS.people) fail(`部屋割りは${ROOM_LIMITS.people}人までです`);
  const appearing = new Set(people.map((p) => p.key));
  const {rooms} = roomsOf(zones), room = new Map(rooms.map((z) => [z.key, z]));
  const seen = new Set(), counts = new Map();
  const rows = list.map((r, index) => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) fail('部屋割りの行を確認してください');
    rejectUnknown(r, ROOM_ROW_FIELDS, `rows.${index}`);
    const characterKey = r.characterKey;
    if (typeof characterKey !== 'string' || !appearing.has(characterKey)) fail('この日にこのロケ地に出ない役です（読み直してください）');
    if (seen.has(characterKey)) fail('同じ役が2回あります');
    seen.add(characterKey);
    const zoneKey = r.zoneKey == null || r.zoneKey === '' ? null : r.zoneKey;
    if (zoneKey != null) {
      if (!room.has(zoneKey)) fail('部屋は定員のある控室から選んでください（配置図を読み直してください）');
      counts.set(zoneKey, (counts.get(zoneKey) || 0) + 1);
    }
    const rules = r.rules == null || r.rules === '' ? null : r.rules;
    if (rules != null && (typeof rules !== 'string' || !RULES_FORM.test(rules))) fail('基準の番号を確認してください');
    if (!['auto', 'manual'].includes(r.source)) fail('出どころを確認してください');
    if (r.reason != null && typeof r.reason !== 'string') fail('直した理由を確認してください');
    const reason = typeof r.reason === 'string' && r.reason.trim() ? r.reason.trim() : null;
    if (reason != null && (reason.length > ROOM_LIMITS.reason || /[\r\n]/.test(reason))) fail(`直した理由は1行${ROOM_LIMITS.reason}字までです`);
    return {character_key: characterKey, row_no: index + 1, zone_key: zoneKey, rules, source: r.source, reason};
  });
  for (const [zoneKey, n] of counts) if (n > room.get(zoneKey).capacity) fail(`${room.get(zoneKey).name}は定員${room.get(zoneKey).capacity}人です`);
  return {rows, confirm: input.confirm === true};
}

// 格の保存の本文 → 変える行。tier が null の行は格を外す。characterKeys は作品のいまの役
export function normalizeTiers(input, {characterKeys = []} = {}) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.tiers)) fail('格を確認してください');
  rejectUnknown(input, TIER_FIELDS);
  if (input.tiers.length > ROOM_LIMITS.people) fail(`格は${ROOM_LIMITS.people}人までです`);
  const known = new Set(characterKeys), seen = new Set();
  return input.tiers.map((t, index) => {
    if (t && typeof t === 'object') rejectUnknown(t, TIER_ROW_FIELDS, `tiers.${index}`);
    if (!t || typeof t !== 'object' || typeof t.characterKey !== 'string' || !known.has(t.characterKey)) fail('役が保存されていません（読み直してください）');
    if (seen.has(t.characterKey)) fail('同じ役が2回あります');
    seen.add(t.characterKey);
    if (t.tier != null && !Object.hasOwn(TIER_RANK, t.tier)) fail('格は 主演・準主演・脇役・その他 のどれかです');
    return {character_key: t.characterKey, tier: t.tier ?? null};
  });
}

// 画面: 人 × 格 × 部屋 × 基準 × 入り の表の行。draftRows は画面の下書きの部屋割り、tiers は下書きの格（Map）
export function roomSheetRows({people = [], zones = [], draftRows = [], tiers = new Map()}) {
  const byKey = new Map(draftRows.map((r) => [r.characterKey, r])), names = new Map(zones.map((z) => [z.key, z.name]));
  return people.map((p) => {
    const r = byKey.get(p.key), tier = tiers.has(p.key) ? tiers.get(p.key) : p.tier;
    return {id: p.key, who: p.actorName || p.name, role: p.name, tier: tier ?? '', room: r?.zoneKey ?? '', roomName: r?.zoneKey ? names.get(r.zoneKey) ?? '' : '',
      rules: r?.rules ?? '', call: callText(p.callTime), source: r?.source === 'manual' ? '手' : '', reason: r?.reason ?? ''};
  });
}
export const callText = (value) => { const m = /T(\d\d):(\d\d)$/.exec(String(value ?? '')); return m ? `${Number(m[1])}:${m[2]}` : ''; };

// 画面: 表で直したセル → 下書きの格と部屋割り。部屋を変えた行は manual にして基準の番号を外し、理由を残せる
export function editFromSheet({rows: sheetRows, draftRows = [], tiers = new Map()}) {
  const nextTiers = new Map(tiers), byKey = new Map(draftRows.map((r) => [r.characterKey, r]));
  const next = sheetRows.map((s) => {
    const before = byKey.get(s.id) || {characterKey: s.id, zoneKey: null, rules: null, source: 'auto', reason: null};
    nextTiers.set(s.id, s.tier === '' ? null : s.tier);
    const zoneKey = s.room === '' ? null : s.room;
    const changed = zoneKey !== before.zoneKey;
    const source = changed ? 'manual' : before.source;
    return {characterKey: s.id, zoneKey, rules: changed ? null : before.rules, source, reason: source === 'manual' ? (s.reason?.trim() || null) : null};
  });
  return {rows: next, tiers: nextTiers};
}
// 画面: 変えた格だけ（保存の本文）。saved は読んだ格（Map）
export const changedTiers = (tiers, saved) => [...tiers].filter(([key, tier]) => (saved.get(key) ?? null) !== (tier ?? null)).map(([characterKey, tier]) => ({characterKey, tier: tier ?? null}));
// 画面: 区画を押したときの、その日にその部屋に入る人
export const occupants = (rows, people, zoneKey) => {
  const who = new Map(people.map((p) => [p.key, p.actorName || p.name]));
  return rows.filter((r) => r.zoneKey === zoneKey && who.has(r.characterKey)).map((r) => who.get(r.characterKey));
};
