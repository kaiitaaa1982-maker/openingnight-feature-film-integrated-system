// 駐車場マップの紙（A4 縦・白黒）。ロケ地と駐車場に印を付けた Google の地図の絵（Maps Static API）・駐車場の表・Google マップを開く QR コード。
// 会社ルートの plans/2026-11-28-parking-map-and-road-use-flow.md の手順4。純関数（QR の絵は parking-qr.mjs が作って渡す）。試験は test/parking-map-model.test.mjs
// 地図の絵へ送るのはロケ地と駐車場の住所か座標だけ（brain の D-005 の 2026-11-24 の継続許可「住所の検索語」）。鍵が無ければ絵を出さず、表と QR だけ
import {coordsFromMapUrl, e6ToText} from './location-points-model.mjs';
import {addressMapHref, isParkingMapUrl, parkingsOf} from './location-parkings-model.mjs';
import {stripContacts} from './map-search-model.mjs';

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

// 地図の印の字。Static API の印の字は1字（0〜9・A〜Z）なので、1〜9 は数字、10 からは A・B…（20件まで K）。ロケ地は L
export const LOCATION_MARK = 'L';
export function parkingMark(no) {
  const n = Number(no);
  if (!Number.isInteger(n) || n < 1 || n > 20) return null;
  return n <= 9 ? String(n) : String.fromCharCode(65 + n - 10);
}

// 地図の印を置く場所: 地図のリンクから読めた座標 → 住所（連絡先らしい部分を除く）。どちらも無ければ null（地図に印を出さず、表には出す）
export function markerPlace({mapUrl, address} = {}) {
  const coords = coordsFromMapUrl(mapUrl);
  if (coords) return `${e6ToText(coords.latE6)},${e6ToText(coords.lngE6)}`;
  const place = stripContacts(text(address)).replace(/[|]/g, ' ').replace(/[\s　]+/g, ' ').trim();
  return place || null;
}

// ロケ地の印の場所: ロケ地の住所 → 座標のある最初の地点
export function locationPlace(location) {
  const byAddress = markerPlace({address: location?.address});
  if (byAddress) return byAddress;
  const point = (location?.points || []).find((p) => p?.lat != null && p?.lng != null);
  return point ? `${point.lat},${point.lng}` : null;
}

// メモの「料金: … / 最大: … / 高さ: … / 枠: … / 台数: … / 営業: … / 徒歩: … / 出典: … / 確認: …」（スキル「ロケ地の駐車場を探す」の形）を読む。
// 形に合わない文は rest に残す。入っていない項目は空（紙では「未確認」）
const SPEC_KEYS = Object.freeze({料金: 'fee', 最大: 'max', 高さ: 'height', 枠: 'slot', 台数: 'count', 営業: 'hours', 徒歩: 'walk', 出典: 'source', 確認: 'checked'});
export function parkingSpec(note) {
  const spec = {fee: '', max: '', height: '', slot: '', count: '', hours: '', walk: '', source: '', checked: '', rest: ''};
  const rest = [];
  for (const part of text(note).split(/\s+\/\s+|\r?\n+/)) {
    const m = /^([^:：]{1,4})[:：]\s*(.*)$/s.exec(part.trim());
    const key = m && SPEC_KEYS[m[1].trim()];
    if (key && !spec[key]) spec[key] = m[2].trim();
    else if (part.trim()) rest.push(part.trim());
  }
  spec.rest = rest.join(' / ');
  return spec;
}

// QR の行き先: https:// の地図のリンク、無ければ連絡先らしい部分を除いた住所の地図の検索（画面の「地図」と同じ順。入っていても https:// でないリンクなら出さない）
export function parkingQrHref(parking) {
  const link = text(parking?.mapUrl);
  if (link) return isParkingMapUrl(link) ? link : null;
  return addressMapHref(stripContacts(text(parking?.address)).replace(/[\s　]+/g, ' ').trim());
}

// 紙の行。番号は並び順、印の字・印の場所・QR に入れる先（Google マップ）・メモの項目
export function parkingMapRows(location) {
  return parkingsOf(location).map((parking, index) => {
    const no = index + 1;
    return {no, mark: parkingMark(no), name: text(parking.name), address: text(parking.address), place: markerPlace(parking), href: parkingQrHref(parking), ...parkingSpec(parking.note)};
  });
}

// Static API の URL の長さの上限（Google は 16384 字。余裕をみる）
export const STATIC_URL_LIMIT = 12000;

// 地図の絵の URL → {url, omitted} か {url: null, reason}。鍵が無い・印を置ける場所が1つも無い、なら絵を出さない。
// 長すぎるときは、住所の長い駐車場から印を外して収め（外した番号は omitted。紙の表に「地図に印なし」）、1つも載らなければ too_long
export function staticMapUrl({key, location, rows}) {
  if (!key) return {url: null, reason: 'no_key'};
  const placed = rows.filter((row) => row.place && row.mark);
  if (!placed.length) return {url: null, reason: 'no_place'};
  const home = locationPlace(location);
  const build = (list) => {
    const params = new URLSearchParams({size: '640x420', scale: '2', language: 'ja', region: 'JP', maptype: 'roadmap'});
    if (home) params.append('markers', `color:0xb3261e|label:${LOCATION_MARK}|${home}`);
    for (const row of list) params.append('markers', `color:0x111111|label:${row.mark}|${row.place}`);
    params.append('key', key);
    return `https://maps.googleapis.com/maps/api/staticmap?${params}`;
  };
  const byLength = [...placed].sort((a, b) => b.place.length - a.place.length || b.no - a.no);
  const omitted = [];
  let kept = placed;
  while (kept.length) {
    const url = build(kept);
    if (url.length <= STATIC_URL_LIMIT) return {url, omitted};
    omitted.push(byLength[omitted.length].no);
    kept = placed.filter((row) => !omitted.includes(row.no));
  }
  return {url: null, reason: 'too_long'};
}

const MAP_REASONS = Object.freeze({
  no_key: '地図の絵なし（地図の鍵が未設定）。QR コードから Google マップで開けます',
  no_place: '地図の絵なし（駐車場の住所も地図のリンクも無い）',
  too_long: '地図の絵なし（住所が長すぎて地図に載せられない）。QR コードから開けます',
});
export const mapReasonText = (reason) => MAP_REASONS[reason] || '';

// ハイエースの条件（スキル「ロケ地の駐車場を探す」と計画の決めたこと）
export const VAN_RULE = 'ロングのハイエース（標準ルーフ・全高 1.98m）が入る: 高さ制限 2.0m 以上か平置き、枠 長さ 5.0m 以上・幅 1.8m 以上';

const cell = (value) => (text(value) ? esc(value) : '<span class="faint">未確認</span>');

// 表のセルには全角の括弧「（」の前だけを出し、括弧の中の説明は名前の下の小さい文字に回す（代表 2026-11-29）。
// 括弧で始まる値・括弧の無い値は、そのまま表に出す
export function splitNote(value) {
  const s = text(value);
  const at = s.indexOf('（');
  if (at <= 0) return {head: s, detail: ''};
  const head = s.slice(0, at).trim();
  const detail = s.slice(at + 1).replace(/）\s*$/, '').trim();
  return {head, detail};
}
const DETAIL_FIELDS = Object.freeze([['fee', '料金'], ['height', '高さ'], ['slot', '枠'], ['walk', '徒歩']]);

// 印刷の HTML。qr は 番号 → SVG の文字（parking-qr.mjs が作る。無い番号は「リンクなし」）
export function parkingMapPrintHtml({title, location, rows, map, qr = {}, generatedAt = new Date()}) {
  const onMap = (row) => Boolean(map?.url && row.place && row.mark && !(map.omitted || []).includes(row.no));
  const stamp = new Date(generatedAt.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
  const body = rows.map((row) => {
    const split = Object.fromEntries(DETAIL_FIELDS.map(([field]) => [field, splitNote(row[field])]));
    const details = DETAIL_FIELDS.filter(([field]) => split[field].detail).map(([field, label]) => `${label}: ${esc(split[field].detail)}`);
    const extra = [...details, row.hours && `営業 ${esc(row.hours)}`, row.count && `台数 ${esc(row.count)}`, row.checked && `確認 ${esc(row.checked)}`, row.rest && esc(row.rest)].filter(Boolean).join(' ／ ');
    return `<tr><td class="mark">${esc(row.mark ?? row.no)}</td>`
      + `<td><b>${esc(row.name || `駐車場${row.no}`)}</b><br>${row.address ? esc(row.address) : '<span class="faint">住所なし</span>'}${!map?.url || onMap(row) ? '' : '<br><span class="faint">地図に印なし</span>'}`
      + `${extra ? `<small>${extra}</small>` : ''}</td>`
      + `<td>${cell(split.fee.head)}${row.max ? `<br>最大 ${esc(row.max)}` : ''}</td><td>${cell(split.height.head)}</td><td>${cell(split.slot.head)}</td><td>${cell(split.walk.head)}</td>`
      + `<td class="qr">${qr[row.no] || '<span class="faint">リンクなし</span>'}</td></tr>`;
  }).join('');
  const figure = map?.url
    ? `<figure><img src="${esc(map.url)}" alt="${esc(location?.name || '')}の駐車場の地図" width="640" height="420"><figcaption>${LOCATION_MARK} ロケ地 ／ ${rows.filter(onMap).map((r) => esc(r.mark)).join('・')} 駐車場（表の印）</figcaption></figure>`
    : `<p class="nomap">${esc(mapReasonText(map?.reason))}</p>`;
  return '<!doctype html><html lang="ja"><head><meta charset="utf-8">'
    + `<title>${esc(title)}</title><style>`
    + '@page{size:A4 portrait;margin:10mm}*{box-sizing:border-box}html,body{background:#ffffff;color:#111111}'
    + 'body{margin:0;font:11px/1.45 "Noto Sans JP","Yu Gothic","Hiragino Sans",sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}'
    + 'main{padding:8mm}header{border-bottom:2px solid #111111;margin-bottom:3mm;padding-bottom:2mm}h1{font-size:18px;margin:0 0 1mm}.meta{margin:0}'
    + 'figure{margin:0 0 3mm}figure img{display:block;width:100%;height:auto;border:1px solid #111111}figcaption{font-size:9px;margin-top:1mm}'
    + '.nomap{border:1px solid #111111;padding:3mm;margin:0 0 3mm}.rule{margin:0 0 2mm;font-size:10px}'
    + 'table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid #111111;padding:1.2mm 1.6mm;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{border-bottom-width:2px}'
    + 'tr{break-inside:avoid}.mark{text-align:center;font-weight:700;font-size:14px}.qr svg{display:block;width:17mm;height:17mm}td small{display:block;margin-top:1mm;font-size:9px}.faint{color:#6b655c}'
    + 'footer{margin-top:3mm;font-size:9px}'
    + '.print-bar{padding:4mm 8mm}.print-bar button{font:inherit;padding:2mm 5mm}@media print{.print-bar{display:none}main{padding:0}}'
    + '</style></head><body><div class="print-bar"><button type="button" id="print-paper">印刷・PDF保存</button></div><main>'
    + `<header><h1>${esc(location?.name || '')} 駐車場マップ</h1><p class="meta">${esc(text(location?.address))}</p></header>`
    + figure + `<p class="rule">${esc(VAN_RULE)}</p>`
    + '<table aria-label="駐車場"><colgroup><col style="width:9mm"><col><col style="width:22mm"><col style="width:17mm"><col style="width:20mm"><col style="width:14mm"><col style="width:21mm"></colgroup>'
    + '<thead><tr><th>印</th><th>名前・住所</th><th>料金</th><th>高さ</th><th>枠</th><th>徒歩</th><th>QR</th></tr></thead>'
    + `<tbody>${body}</tbody></table><footer>${esc(title)} ／ 出力 ${esc(stamp)}</footer></main></body></html>`;
}
