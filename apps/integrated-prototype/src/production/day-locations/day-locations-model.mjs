// 撮影日の詳細に出すロケ地（会社ルートの plans/2026-11-23-location-scout.md の手順7）。DB の行 → 撮影日のロケ地ごとの形と、印刷（A4 縦・白黒）の HTML。
// ロケ地ごとに、その日のシーン・地点と写真（手順3）・駐車場・手書きの線・配置図（手順5a）・喫煙・その日の部屋割り（手順5b）・その日の道路使用（手順6）をまとめる。
// 配置図・部屋割り・道路使用の読み方は、それぞれの工程の純関数（layoutsFromRows・roomDaysView・requestView）をそのまま使い、編集の画面と同じ数え方にする。
// DB・DOM に触れない。今日は引数で受け取る
import {LAYOUT_SCALE, SMOKING, equipmentMarks, kindLabel, layoutsFromRows, wireKind, zoneLabel} from '../location-layouts/layout-model.mjs';
import {occupants, roomDaysView} from '../location-layouts/room-assignment-model.mjs';
import {pointsByLocation} from '../location-points-model.mjs';
import {requestView} from '../road-use/road-use-model.mjs';

const byLocation = (rows, key) => rows.filter((r) => r.location_key === key);
// 道路使用は地点の番号の順（地点の無い依頼は最後）
const pointNo = (rows, key) => { const row = rows.find((p) => p.point_key === key); return row ? Number(row.point_no) : Number.MAX_SAFE_INTEGER; };

// 絵の JSON（手書きの線・配線・道路使用の線とスクショの手書き）を1行ずつ読む。読めない・形が違う行は null（その絵だけを外し、一覧は落とさない）
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const pair = (p) => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]);
function parsed(text, ok) {
  try { const value = JSON.parse(text); return ok(value) ? value : null; } catch { return null; }
}
const isStrokes = (v) => Array.isArray(v) && v.every((s) => s && typeof s === 'object' && Array.isArray(s.points) && s.points.every((p) => p && finite(p.x) && finite(p.y)));
const isWire = (v) => Array.isArray(v) && v.length >= 2 && v.every(pair);
const isLines = (v) => Array.isArray(v) && v.every((line) => Array.isArray(line) && line.every(pair));

// 撮影日のロケ地。src は day-locations-store.mjs の readDayLocationSources の形。撮影日が無ければ null
export function dayLocationsView(src, {today = null} = {}) {
  if (!src.day) return null;
  const day = {id: Number(src.day.id), date: src.day.shoot_date, unit: src.day.unit, label: src.day.label};
  const scenes = [...src.dayScenes].sort((a, b) => Number(a.sequence_order) - Number(b.sequence_order) || Number(a.scene_id) - Number(b.scene_id));
  const locationOf = new Map(src.locations.map((l) => [l.key, l]));
  const order = [...new Set(scenes.map((s) => s.location_key).filter((key) => key != null && locationOf.has(key)))];
  const points = pointsByLocation(src.points, src.pointPhotos);
  const problems = new Map(order.map((key) => [key, []]));
  const note = (key, text) => problems.get(key)?.push(text);
  const wires = [...src.wires].sort((a, b) => Number(a.wire_no) - Number(b.wire_no)).filter((w) => {
    if (parsed(w.points_json, isWire)) return true;
    note(w.location_key, `配線${Number(w.wire_no)}を読めない`);
    return false;
  });
  const layouts = new Map(layoutsFromRows({heads: src.layoutHeads, zones: src.zones, equipment: src.equipment, wires, photos: src.layoutPhotos}).map((l) => [l.locationKey, l]));
  const versionOf = new Map((src.versions || []).map((v) => [Number(v.application_id), v]));
  const officeOf = new Map((src.offices || []).map((o) => [Number(o.id), o]));
  const locations = order.map((key) => {
    const row = locationOf.get(key), layout = layouts.get(key) ?? null, here = scenes.filter((s) => s.location_key === key);
    const planRow = src.plans.find((p) => p.location_key === key);
    const plan = planRow ? parsed(planRow.strokes_json, isStrokes) : [];
    if (plan == null) problems.get(key).unshift('手書きの線を読めない');
    const rooms = roomDaysView({days: [src.day], dayScenes: here.map((s) => ({day_id: day.id, scene_id: s.scene_id})), appearances: src.appearances, characters: src.characters,
      calls: src.calls, tierVersion: src.tierVersion, tiers: src.tiers, heads: byLocation(src.roomHeads, key), rows: byLocation(src.roomRows, key),
      layoutVersion: layout ? layout.version : null, zones: byLocation(src.zones, key), productionVersion: src.productionVersion}, key);
    const pointList = points.get(key) || [];
    const pointRows = byLocation(src.points, key);
    const roadUse = byLocation(src.requests, key)
      .filter((r) => r.state !== 'withdrawn' && r.starts_on <= day.date && (r.ends_on ?? r.starts_on) >= day.date)
      .sort((a, b) => pointNo(pointRows, a.point_key) - pointNo(pointRows, b.point_key) || a.starts_on.localeCompare(b.starts_on) || a.request_key.localeCompare(b.request_key))
      .map((raw) => {
        const where = pointRows.find((p) => p.point_key === raw.point_key)?.name || '地点なし';
        let r = raw;
        if (r.lines_json != null && !parsed(r.lines_json, isLines)) { note(key, `道路使用（${where}）の線を読めない`); r = {...r, lines_json: null}; }
        if (r.sketch_strokes_json != null && !parsed(r.sketch_strokes_json, Array.isArray)) { note(key, `道路使用（${where}）の手書きを読めない`); r = {...r, sketch_strokes_json: null, sketch_document_id: null}; }
        const latest = r.application_id == null ? null : versionOf.get(Number(r.application_id)) ?? null;
        return requestView(r, {point: pointRows.find((p) => p.point_key === r.point_key) ?? null, location: row,
          application: latest ? {...latest, id: r.application_id} : null, office: latest ? officeOf.get(Number(latest.office_id)) ?? null : null, today,
          details: (src.requestDetails || []).find((d) => d.request_key === r.request_key) ?? null});
      });
    return {
      key, name: row.name, address: row.address ?? null, floor: row.floor ?? null, greenRoom: row.green_room ?? null, facilities: row.facilities ?? null,
      contact: row.contact ?? null, note: row.note ?? null,
      scenes: here.map((s) => ({sceneId: Number(s.scene_id), sceneNo: s.scene_no, order: Number(s.sequence_order)})),
      parkings: byLocation(src.parkings, key).sort((a, b) => Number(a.parking_no) - Number(b.parking_no))
        .map((p) => ({no: Number(p.parking_no), name: p.name, address: p.address ?? null, mapUrl: p.map_url ?? null, note: p.note ?? null})),
      points: pointList, plan: plan ?? [], layout, smoking: layout?.smoking ?? 'unverified', rooms, roadUse, problems: problems.get(key),
    };
  });
  const unplaced = scenes.filter((s) => s.location_key == null || !locationOf.has(s.location_key)).map((s) => ({sceneId: Number(s.scene_id), sceneNo: s.scene_no}));
  return {day, locations, unplaced};
}

// 部屋割りの状態の札（確定・未確定・確定のあとに変わった・未作成）と要確認の数
export function roomStatus(day) {
  const a = day?.assignment;
  const label = !a ? '未作成' : a.stale ? '確定のあとに変わった' : a.confirmedAt ? '確定' : '未確定';
  return {label, alerts: Number(day?.alerts ?? 0)};
}

// 部屋の表: 定員のある控室ごとに入る人、最後に部屋の決まっていない人（いれば）。rooms は roomDaysView の形（その日の1日だけ）
export function roomListRows(rooms) {
  const day = rooms?.days?.[0];
  if (!day) return [];
  const rows = day.assignment?.rows || [];
  const list = rooms.zones.filter((z) => z.kind === 'green_room' && Number.isSafeInteger(z.capacity) && z.capacity >= 1).sort((a, b) => a.no - b.no)
    .map((z) => ({room: z.name, capacity: z.capacity, who: occupants(rows, day.people, z.key)}));
  const usable = new Set(rooms.zones.filter((z) => z.kind === 'green_room' && Number.isSafeInteger(z.capacity) && z.capacity >= 1).map((z) => z.key));
  const placed = new Set(rows.filter((r) => r.zoneKey != null && usable.has(r.zoneKey)).map((r) => r.characterKey));
  const rest = day.people.filter((p) => !placed.has(p.key)).map((p) => p.actorName || p.name);
  return rest.length ? [...list, {room: null, capacity: null, who: rest}] : list;
}

const esc = (value) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const W = 640, H = 360;
const sx = (v) => (v * W) / LAYOUT_SCALE, sy = (v) => (v * H) / LAYOUT_SCALE;

// 印刷の配置図（白黒の SVG の文字列）。画面の配置図（LocationLayout.jsx）と同じ決まり（区画の名前・備品の印・配線の線の形・手書きの下地）で描き、
// 紙では押せないので、控室にはその日に入る人を書き添える。配置図も手書きも無ければ null
export function layoutFigureSvg(location) {
  const zones = location.layout?.zones || [], wires = location.layout?.wires || [], strokes = (location.plan || []).filter((s) => s.tool !== 'erase' && s.points?.length);
  if (!zones.length && !wires.length && !strokes.length) return null;
  const day = location.rooms?.days?.[0], rows = day?.assignment?.rows || [];
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(location.name)}の配置図">`,
    `<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff" stroke="#111111"/>`];
  for (const s of strokes) parts.push(`<polyline points="${s.points.map((p) => `${p.x * W},${p.y * H}`).join(' ')}" fill="none" stroke="#cfc8ba" stroke-width="${Math.max(1, (s.width || 0) * W)}" stroke-linecap="round" stroke-linejoin="round"/>`);
  for (const z of zones) {
    const x = sx(z.x), y = sy(z.y);
    parts.push(`<rect x="${x}" y="${y}" width="${sx(z.w)}" height="${sy(z.h)}" fill="#ffffff" stroke="#111111" stroke-width="1"/>`);
    parts.push(`<text x="${x + 4}" y="${y + 14}" font-size="12" fill="#111111">${esc(zoneLabel(z))}</text>`);
    const who = z.kind === 'green_room' && day ? occupants(rows, day.people, z.key) : [];
    if (who.length) parts.push(`<text x="${x + 4}" y="${y + 28}" font-size="10" fill="#111111">${esc(who.join('・'))}</text>`);
    else if (!String(z.name ?? '').includes(kindLabel(z.kind))) parts.push(`<text x="${x + 4}" y="${y + 28}" font-size="10" fill="#6b655c">${esc(kindLabel(z.kind))}</text>`);
    const {marks, more} = equipmentMarks(z);
    for (const m of marks) parts.push(`<rect x="${sx(m.x)}" y="${sy(m.y)}" width="${sx(m.size)}" height="${sx(m.size)}" fill="#111111"/>`);
    if (more > 0) parts.push(`<text x="${sx(z.x + z.w) - 4}" y="${sy(z.y + z.h) - 4}" font-size="10" text-anchor="end" fill="#111111">＋${more}</text>`);
  }
  for (const w of wires) {
    const dash = wireKind(w.kind).dash;
    parts.push(`<polyline points="${w.points.map(([x, y]) => `${sx(x)},${sy(y)}`).join(' ')}" fill="none" stroke="#111111" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`);
  }
  parts.push('</svg>');
  return parts.join('');
}

const md = (date) => (date ? `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}` : '');
const span = (a, b) => (b && b !== a ? `${md(a)}〜${md(b)}` : md(a));
const clockText = (value) => (value ? String(value).replace(/^0/, '') : '');

// 撮影日のロケ地の印刷（日々スケに添える紙。A4 縦・白黒。ロケ地ごとに1枚）
export function dayLocationsPrintHtml({title, day, locations, unplaced = [], generatedAt = new Date()}) {
  const stamp = new Date(generatedAt.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
  const sections = locations.map((l) => {
    const status = roomStatus(l.rooms?.days?.[0]);
    const figure = layoutFigureSvg(l);
    const roomRows = roomListRows(l.rooms).map((r) => `<tr><td>${r.room == null ? '部屋なし' : esc(r.room)}</td><td class="right">${r.capacity ?? ''}</td><td>${esc(r.who.join('・'))}</td></tr>`).join('');
    const parkings = l.parkings.map((p) => `<li>${esc(p.name || '駐車場')}${p.address ? ` ${esc(p.address)}` : ''}${p.note ? `（${esc(p.note)}）` : ''}</li>`).join('');
    const roads = l.roadUse.map((r) => `<li>${esc(r.point?.name || '地点なし')} ${esc(span(r.startsOn, r.endsOn))} ${esc(clockText(r.startTime))}〜${esc(clockText(r.endTime))} ${esc(r.stateLabel)}${r.application ? ` 申請 ${esc(r.application.stateLabel)}` : ''}${r.unmeasured.length ? ` 寸法 未確認 ${r.unmeasured.length}` : ''}</li>`).join('');
    const points = l.points.map((p, i) => `<li>${i + 1} ${esc(p.name || '地点')}${p.photos.length ? ` 写真 ${p.photos.length}` : ''}</li>`).join('');
    const notes = (l.problems || []).map((text) => `<p class="problem">要確認 ${esc(text)}</p>`).join('');
    return `<section><header><h1>${esc(l.name)}</h1><p class="meta"><span>${esc(md(day.date))} ${esc(day.unit)}</span><span>S#${esc(l.scenes.map((s) => s.sceneNo).join('・'))}</span>`
      + `${l.address ? `<span>${esc(l.address)}</span>` : ''}${l.floor ? `<span>${esc(l.floor)}</span>` : ''}<span>喫煙 ${esc(SMOKING[l.smoking] ?? SMOKING.unverified)}</span></p></header>${notes}`
      + (figure ? `<div class="figure">${figure}</div><p class="legend">電源 ── ／ 映像 ‒ ‒ ／ 音声 ··· ／ ■ 備品</p>` : '<p class="empty">配置図なし</p>')
      + `<h2>部屋割り <span class="tag">${esc(status.label)}</span>${status.alerts ? ` <b>要確認 ${status.alerts}</b>` : ''}</h2>`
      + (roomRows ? `<table><thead><tr><th>部屋</th><th class="right">定員</th><th>入る人</th></tr></thead><tbody>${roomRows}</tbody></table>` : '<p class="empty">出る人なし</p>')
      + `<div class="cols"><div><h2>駐車場</h2>${parkings ? `<ul>${parkings}</ul>` : '<p class="empty">なし</p>'}</div>`
      + `<div><h2>地点</h2>${points ? `<ul>${points}</ul>` : '<p class="empty">なし</p>'}</div></div>`
      + `<h2>道路使用</h2>${roads ? `<ul>${roads}</ul>` : '<p class="empty">なし</p>'}`
      + `<footer>${esc(title)} ／ 出力 ${esc(stamp)}</footer></section>`;
  }).join('');
  const rest = unplaced.length ? `<p class="rest">ロケ地なし S#${esc(unplaced.map((s) => s.sceneNo).join('・'))}</p>` : '';
  return '<!doctype html><html lang="ja"><head><meta charset="utf-8">'
    + `<title>${esc(title)}</title><style>`
    + '@page{size:A4 portrait;margin:10mm}*{box-sizing:border-box}html,body{background:#ffffff;color:#111111}'
    + 'body{margin:0;font:11px/1.45 "Noto Sans JP","Yu Gothic","Hiragino Sans",sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}'
    + 'section{padding:8mm;break-after:page}section:last-of-type{break-after:auto}'
    + 'header{border-bottom:2px solid #111111;margin-bottom:3mm;padding-bottom:2mm}h1{font-size:18px;margin:0 0 1mm}h2{font-size:13px;margin:3mm 0 1mm}'
    + '.meta{display:flex;flex-wrap:wrap;gap:1mm 5mm;margin:0}.figure svg{display:block;width:100%;height:auto}.legend{margin:1mm 0 0;font-size:9px}'
    + 'table{width:100%;border-collapse:collapse}th,td{border:1px solid #111111;padding:1.2mm 1.6mm;text-align:left;vertical-align:top}th{border-bottom-width:2px}'
    + '.right{text-align:right;font-variant-numeric:tabular-nums}tr{break-inside:avoid}.tag{border:1px solid #111111;padding:0 1mm;font-weight:400;font-size:10px}'
    + 'ul{margin:0;padding-left:5mm}.cols{display:grid;grid-template-columns:1fr 1fr;gap:4mm}.empty{margin:0;color:#6b655c}footer{margin-top:3mm;font-size:9px}'
    + '.problem{margin:0 0 1mm;font-weight:700}.rest{margin:0;padding:0 8mm}.print-bar{padding:4mm 8mm}.print-bar button{font:inherit;padding:2mm 5mm}@media print{.print-bar{display:none}section{padding:0}}'
    + '</style></head><body><div class="print-bar"><button type="button" onclick="window.print()">印刷・PDF保存</button></div>'
    + rest + sections + '</body></html>';
}
