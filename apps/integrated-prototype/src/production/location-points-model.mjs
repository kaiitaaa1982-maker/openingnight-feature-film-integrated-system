// ロケ地の下の地点（移行 20261126T1945。会社ルートの plans/2026-11-23-location-scout.md の手順3）の、画面とサーバーで同じにする決まり。
// 上限・入力の判定・Google マップのリンクからの座標の読み取りは、サーバーの保存（src/production.mjs）もここから読む。DB・DOM に触れない。
// 1件は {key, no, name, lat, lng, mapUrl, note, photos}。並び順が番号（1から）。key は保存をまたいで変わらない識別子。
// 座標は DB では100万倍の整数（lat_e6・lng_e6）で持ち、受け口と画面では10進の数（小数6桁まで）で渡す。読めない座標は空のまま（推し量って埋めない）。
import {isParkingMapUrl} from './location-parkings-model.mjs';

export const POINT_LIMITS = Object.freeze({perLocation: 50, key: 80, name: 160, mapUrl: 2000, note: 1000, photosPerPoint: 30});
// 写真の形式と大きさ（撮影の記録と同じ。受け口の本文の上限 8MB に base64 で収まる大きさ。画面は長い辺 2560px に縮めてから送る）
export const POINT_PHOTO_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);
export const POINT_PHOTO_MAX_BYTES = 6_000_000;
// 写真として受け取れなかったとき（同じ中身の写真でない原本が組織にある）の文。原本の有無を言わない
export const PHOTO_REFUSED = '写真を受け取れませんでした。別の写真を選んでください';

const text = (value) => (typeof value === 'string' ? value.trim() : '');

// 地図のリンクとして受けるか（駐車場と同じ。https:// だけ）
export const isPointMapUrl = (value) => isParkingMapUrl(value);

// 10進の文字（"35.6812362"・"-0.5"）→ 100万倍の整数。小数7桁目で四捨五入（0 から遠ざける）。読めなければ null。範囲は max 度まで
const DECIMAL = /^([+-]?)(\d{1,3})(?:\.(\d{1,15}))?$/;
export function degreesToE6(value, max) {
  let source = value;
  if (typeof source === 'number') {
    if (!Number.isFinite(source)) return null;
    // 数は toFixed で1回だけ小数6桁に丸める（7桁に寄せてから丸め直すと、…4999 が繰り上がる）
    source = source.toFixed(6);
  }
  const match = DECIMAL.exec(text(source));
  if (!match) return null;
  const [, sign, whole, fraction = ''] = match;
  let magnitude = Number(`${whole}${fraction.slice(0, 6).padEnd(6, '0')}`);
  if (fraction.length > 6 && fraction[6] >= '5') magnitude += 1;
  const limit = Number(`${max}000000`);
  if (magnitude > limit) return null;
  return sign === '-' && magnitude !== 0 ? -magnitude : magnitude;
}
export const latToE6 = (value) => degreesToE6(value, 90);
export const lngToE6 = (value) => degreesToE6(value, 180);

// 100万倍の整数 → 10進の文字（小数6桁。末尾の0は落とす）。値が無ければ空
export function e6ToText(e6) {
  if (e6 == null || !Number.isSafeInteger(Number(e6))) return '';
  const n = Number(e6), digits = String(Math.abs(n)).padStart(7, '0');
  const whole = digits.slice(0, -6), fraction = digits.slice(-6).replace(/0+$/, '');
  return `${n < 0 ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}
export const e6ToNumber = (e6) => (e6 == null ? null : Number(e6ToText(e6)));

// "35.68, 139.76" の形の1組。読めなければ null
function pairFrom(value) {
  const match = /^\s*([+-]?\d{1,3}(?:\.\d{1,15})?)\s*,\s*([+-]?\d{1,3}(?:\.\d{1,15})?)\s*$/.exec(String(value ?? ''));
  if (!match) return null;
  const latE6 = latToE6(match[1]), lngE6 = lngToE6(match[2]);
  return latE6 == null || lngE6 == null ? null : {latE6, lngE6};
}

// Google マップのリンクの持ち主か（google.com・google.co.jp などの /maps と、maps.google.*）。短いリンクは含めない
const isGoogleMapsUrl = (url) => (/(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(url.hostname) && (url.hostname.startsWith('maps.') || url.pathname.startsWith('/maps')));
// 手元で開けない短いリンク（開くと別の URL に飛ぶ）。座標は読まない
export const isShortMapUrl = (value) => {
  try { return ['maps.app.goo.gl', 'goo.gl'].includes(new URL(text(value)).hostname); } catch { return false; }
};

// Google マップのリンクから座標を読む → {latE6, lngE6} か null。
// 読む形（強い順）: 地点の印 !3d<緯度>!4d<経度> → 問い合わせの q=・query=・ll=・center=・destination= の「緯度,経度」 → 地図の中心 @<緯度>,<経度>。
// 短いリンク（maps.app.goo.gl・goo.gl）と、Google マップでないリンクは読まない（null）。q= が場所の名前のときも読まない
export function coordsFromMapUrl(value) {
  const s = text(value);
  if (!isPointMapUrl(s)) return null;
  let url;
  try { url = new URL(s); } catch { return null; }
  if (!isGoogleMapsUrl(url)) return null;
  let decoded;
  try { decoded = decodeURIComponent(url.pathname + url.search + url.hash); } catch { decoded = url.pathname + url.search + url.hash; }
  const pin = /!3d([+-]?\d{1,3}(?:\.\d{1,15})?)!4d([+-]?\d{1,3}(?:\.\d{1,15})?)/.exec(decoded);
  if (pin) {
    const found = pairFrom(`${pin[1]},${pin[2]}`);
    if (found) return found;
  }
  for (const name of ['q', 'query', 'll', 'center', 'destination']) {
    const found = pairFrom(url.searchParams.get(name));
    if (found) return found;
  }
  const center = /@([+-]?\d{1,3}(?:\.\d{1,15})?),([+-]?\d{1,3}(?:\.\d{1,15})?)(?:[,/z]|$)/.exec(decoded);
  return center ? pairFrom(`${center[1]},${center[2]}`) : null;
}

// 座標の地図の検索（新しいタブで開く）。座標が無ければ保存したリンク（https:// のときだけ）。どちらも無ければ null
export function pointMapHref(point) {
  if (point?.lat != null && point?.lng != null) return `https://www.google.com/maps/search/?api=1&query=${point.lat},${point.lng}`;
  const link = text(point?.mapUrl);
  return link && isPointMapUrl(link) ? link : null;
}

// 地点の札（1〜4字）。座標が無ければ「座標なし」（赤）、写真が無ければ「写真なし」、両方あれば無し
export function pointTag(point) {
  if (point?.lat == null || point?.lng == null) return {label: '座標なし', alert: true};
  if (!Array.isArray(point?.photos) || !point.photos.length) return {label: '写真なし', alert: false};
  return null;
}

// --- サーバーの保存の入力（src/production.mjs の normalizeProduction から呼ぶ） ---

const fail = (message) => { throw new Error(message); };
function field(value, label, max, required = false) {
  if (value == null || value === '') { if (required) fail(`${label}を入力してください`); return null; }
  if (typeof value !== 'string') fail(`${label}を確認してください`);
  const s = value.trim();
  if (!s) { if (required) fail(`${label}を入力してください`); return null; }
  if (s.length > max) fail(`${label}は${max}字までです`);
  return s;
}
const blank = (value) => value == null || value === '';
const pointKeyOk = (value) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= POINT_LIMITS.key && !/[\u0000-\u001f\u007f]/.test(value);

// 識別子の無い地点に振る識別子（p と数の形のうち、いちばん大きい数の次。消した地点の識別子を詰めて使い回さない）
export function newPointKey(used) {
  let max = 0;
  for (const key of used) {
    const match = /^p(\d{1,9})$/.exec(String(key ?? ''));
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `p${max + 1}`;
}

// ロケ地1件の points → DB の行（{location_key, point_key, point_no, name, lat_e6, lng_e6, map_url, note}）。誤りは Error（受け口が 422 にする）。
// 座標の欄（lat・lng）が無い地点だけ、Google マップのリンクから読む（読めなければ空）。欄があって null なら空のまま（人が消した座標を戻さない）。緯度だけ・経度だけは誤り。
// savedKeys はこのロケ地の保存済みの地点の識別子。識別子の無い地点には、これと送られた識別子のどれとも違う識別子を振る（消した地点の写真を付けない）
export function normalizePoints(value, locationKey, savedKeys = []) {
  if (!Array.isArray(value)) fail('地点を確認してください');
  if (value.length > POINT_LIMITS.perLocation) fail(`地点は1つのロケ地に${POINT_LIMITS.perLocation}件までです`);
  const given = value.map((p) => (p && typeof p === 'object' && !Array.isArray(p) && !blank(p.key) ? p.key : null));
  for (const key of given) if (key != null && !pointKeyOk(key)) fail('地点の識別子を確認してください');
  const used = given.filter(Boolean).map((key) => key.trim());
  if (new Set(used).size !== used.length) fail('地点の識別子が重複しています');
  const taken = [...savedKeys, ...used];
  return value.map((p, index) => {
    if (!p || typeof p !== 'object' || Array.isArray(p)) fail('地点を確認してください');
    let key = given[index]?.trim();
    if (!key) { key = newPointKey(taken); taken.push(key); }
    const mapUrl = field(p.mapUrl, '地点の地図のリンク', POINT_LIMITS.mapUrl);
    if (mapUrl && !isPointMapUrl(mapUrl)) fail('地点の地図のリンクは https:// で始まるものだけです');
    let latE6 = null, lngE6 = null;
    const sent = Object.hasOwn(p, 'lat') || Object.hasOwn(p, 'lng');
    if (sent && !(blank(p.lat) && blank(p.lng))) {
      if (blank(p.lat) || blank(p.lng)) fail('地点の座標は緯度と経度の両方を入れてください');
      latE6 = latToE6(p.lat); lngE6 = lngToE6(p.lng);
      if (latE6 == null) fail('地点の緯度は -90〜90 の数です');
      if (lngE6 == null) fail('地点の経度は -180〜180 の数です');
    } else if (!sent && mapUrl) {
      const found = coordsFromMapUrl(mapUrl);
      if (found) ({latE6, lngE6} = found);
    }
    return {location_key: locationKey, point_key: key, point_no: index + 1, name: field(p.name, '地点名', POINT_LIMITS.name, true),
      lat_e6: latE6, lng_e6: lngE6, map_url: mapUrl, note: field(p.note, '地点のメモ', POINT_LIMITS.note)};
  });
}

// DB の行（地点と写真）→ ロケ地ごとの地点の並び（受け口が返す形）
export function pointsByLocation(pointRows, photoRows = []) {
  const photos = new Map();
  for (const row of photoRows) {
    const id = `${row.location_key}\u0000${row.point_key}`;
    if (!photos.has(id)) photos.set(id, []);
    photos.get(id).push({documentId: Number(row.document_id), no: Number(row.photo_no), fileName: row.file_name ?? null});
  }
  const map = new Map();
  for (const row of pointRows) {
    if (!map.has(row.location_key)) map.set(row.location_key, []);
    const list = (photos.get(`${row.location_key}\u0000${row.point_key}`) || []).sort((a, b) => a.no - b.no);
    map.get(row.location_key).push({key: row.point_key, no: Number(row.point_no), name: row.name, lat: e6ToNumber(row.lat_e6), lng: e6ToNumber(row.lng_e6),
      mapUrl: row.map_url ?? null, note: row.note ?? null, photos: list});
  }
  for (const list of map.values()) list.sort((a, b) => a.no - b.no);
  return map;
}

// 中身の先頭のバイトが、申告した形式の印と合うか（JPEG は FF D8 FF、PNG は 89 50 4E 47 0D 0A 1A 0A、WebP は RIFF….WEBP）
const SIGNATURES = Object.freeze({'image/jpeg': [[0, [0xff, 0xd8, 0xff]]], 'image/png': [[0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]]], 'image/webp': [[0, [0x52, 0x49, 0x46, 0x46]], [8, [0x57, 0x45, 0x42, 0x50]]]});
export function hasImageSignature(bytes, mimeType) {
  const parts = SIGNATURES[mimeType];
  return Boolean(parts) && parts.every(([offset, sig]) => bytes.length >= offset + sig.length && sig.every((byte, i) => bytes[offset + i] === byte));
}

// 写真を足す本文 → {locationKey, pointKey, fileName, mimeType, bytes}。誤りは Error（受け口が 400 にする）
// 写真を足す本文の欄（知らない欄の誤りは受け口が出す。このファイルは制作の保存〈production.mjs〉も使うので、共通の部品をここで import しない）
export const POINT_PHOTO_FIELDS = Object.freeze(['locationKey', 'pointKey', 'fileName', 'mimeType', 'base64']);
export function normalizePointPhotoInput(input) {
  const locationKey = field(input?.locationKey, 'ロケ地', 320, true);
  const pointKey = field(input?.pointKey, '地点', POINT_LIMITS.key, true);
  const fileName = field(input?.fileName, 'ファイル名', 240, true);
  if (!POINT_PHOTO_TYPES.includes(input?.mimeType)) fail('写真は JPEG・PNG・WebP だけです');
  if (typeof input.base64 !== 'string' || !input.base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64)) fail('写真の中身を読めません');
  const size = Math.floor(input.base64.length * 3 / 4) - (input.base64.endsWith('==') ? 2 : input.base64.endsWith('=') ? 1 : 0);
  if (size <= 0 || size > POINT_PHOTO_MAX_BYTES) fail('写真は 6MB までです');
  const binary = atob(input.base64), bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  if (!hasImageSignature(bytes, input.mimeType)) fail('写真の中身が JPEG・PNG・WebP ではありません');
  return {locationKey, pointKey, fileName, mimeType: input.mimeType, bytes};
}

// --- 画面の編集（どれも新しい並びを返し、番号を並び順で振り直す） ---

const numbered = (list) => list.map((point, index) => ({...point, no: index + 1}));
export const pointsOf = (location) => (Array.isArray(location?.points) ? location.points : []);
// 画面は、保存済みの地点の識別子も used に渡す（画面で消した地点の識別子を新しい地点に使うと、その写真が付いてしまう）
export const addPoint = (list, patch = {}, used = []) => numbered([...list, {key: newPointKey([...used, ...list.map((p) => p.key)]), name: '', lat: null, lng: null, mapUrl: null, note: null, photos: [], ...patch}]);
const blankToNull = (patch) => Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, value === '' ? null : value]));
export const editPoint = (list, index, patch) => numbered(list.map((point, i) => (i === index ? {...point, ...blankToNull(patch)} : point)));
export const removePoint = (list, index) => numbered(list.filter((_, i) => i !== index));
export function movePoint(list, index, delta) {
  const to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return numbered(list);
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return numbered(next);
}

// リンクを貼ったときの直し: リンクから座標が読めて、座標がまだ無ければ座標も入れる
// リンクを貼ると、座標の読めるリンクならピンをその場所へ置く（座標があっても置き直す。代表 2026-12-03「URL を拾ってきてはめ込む」が分かりにくかった。
// 会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順2）。読めないリンクは座標を変えない
export function pastePointLink(list, index, link) {
  const found = coordsFromMapUrl(link);
  const coords = found ? {lat: e6ToNumber(found.latE6), lng: e6ToNumber(found.lngE6)} : {};
  return editPoint(list, index, {mapUrl: link, ...coords});
}
// 貼ったリンクの読み取りの結果（画面の1行）。kind: empty・ok・short（短いリンク。サーバーで開いて読む）・place（場所の名前だけ）・other（Google マップでない）
// pasted は貼った直後（「置きました」）。保存済みの地点を開いたときはリンクの座標を示すだけ
export function mapLinkStatus(value, {pasted = false} = {}) {
  const s = text(value);
  if (!s) return {kind: 'empty', message: 'Google マップで場所を開き、「共有」のリンクを貼ると、地図にピンが立ちます'};
  const found = coordsFromMapUrl(s);
  if (found) {
    const at = `${e6ToNumber(found.latE6)}, ${e6ToNumber(found.lngE6)}`;
    return {kind: 'ok', message: pasted ? `座標を読み取りました（${at}）。地図のピンをその場所に置きました` : `リンクの座標は ${at}`};
  }
  if (isShortMapUrl(s)) return {kind: 'short', message: '短いリンクです。開いて座標を読んでいます…'};
  let url = null;
  try { url = new URL(s); } catch { url = null; }
  if (url && isGoogleMapsUrl(url)) return {kind: 'place', message: '場所の名前だけのリンクで、座標が入っていません。Google マップでピンを長押し（PC は右クリック）して出る座標のリンクを貼ってください'};
  return {kind: 'other', message: 'Google マップのリンクではありません'};
}

// 地図でピンを置いた・動かしたときの直し（地図の部品から10進の数が来る）。小数6桁に寄せる
export function placePoint(list, index, lat, lng) {
  const latE6 = latToE6(lat), lngE6 = lngToE6(lng);
  if (latE6 == null || lngE6 == null) return numbered(list);
  return editPoint(list, index, {lat: e6ToNumber(latE6), lng: e6ToNumber(lngE6)});
}

// 座標の欄の文字（"35.681236, 139.767125"）→ 直し。空なら座標を消す。読めなければ null（画面が誤りを出す）
export function coordsPatch(value) {
  if (!text(value)) return {lat: null, lng: null};
  const found = pairFrom(value);
  return found ? {lat: e6ToNumber(found.latE6), lng: e6ToNumber(found.lngE6)} : null;
}
export const coordsText = (point) => (point?.lat != null && point?.lng != null ? `${point.lat}, ${point.lng}` : '');

// 保存の前に画面で示す誤り（サーバーも同じ判定で 422 にする）。{index, field, message} の並び。field は name・mapUrl・note・row
export function pointProblems(list) {
  const problems = [];
  list.forEach((point, index) => {
    if (index >= POINT_LIMITS.perLocation) problems.push({index, field: 'row', message: `${POINT_LIMITS.perLocation}件まで`});
    if (!text(point?.name)) problems.push({index, field: 'name', message: '地点名が要る'});
    for (const key of ['name', 'mapUrl', 'note']) {
      if (text(point?.[key]).length > POINT_LIMITS[key]) problems.push({index, field: key, message: `${POINT_LIMITS[key]}字まで`});
    }
    const link = text(point?.mapUrl);
    if (link && link.length <= POINT_LIMITS.mapUrl && !isPointMapUrl(link)) problems.push({index, field: 'mapUrl', message: 'https:// だけ'});
  });
  return problems;
}

// 写真を足した・外したあとの地点の写真の並びを、ロケ地の並び（保存済みの写し・画面の編集中の写しの両方）に当てる。
// 写真は制作の保存とは別に受け口で書くので、未保存の件数に数えないよう両方の写しを同じに直す
export function withPointPhotos(locations, locationKey, pointKey, photosOf) {
  return (locations || []).map((location) => (location.key !== locationKey ? location : {
    ...location, points: pointsOf(location).map((point) => (point.key !== pointKey ? point : {...point, photos: photosOf(Array.isArray(point.photos) ? point.photos : [])})),
  }));
}

// 地図の設定（GET /api/production/map-config）で渡すブラウザ用の鍵の形。形に合わない値は渡さない（地図を出さない）
export const isMapsBrowserKey = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{20,100}$/.test(value);

// 道路使用の依頼を開いている間に出すロケ地（開いたロケ地だけ）と、開いた・閉じたの知らせを受けたあとの値
// （会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順1）。閉じた知らせは、開いていたロケ地からのときだけ戻す
export const focusedLocations = (locations, roadFocus) => (roadFocus ? locations.filter((location) => location.key === roadFocus) : locations);
export const nextRoadFocus = (now, locationKey, opened) => (opened ? locationKey : (now === locationKey ? null : now));
