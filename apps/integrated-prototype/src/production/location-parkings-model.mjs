// ロケ地の下の駐車場（移行 0071。会社ルートの plans/2026-11-22-location-parking.md）の、画面とサーバーで同じにする決まり。
// 上限と地図のリンクの判定はサーバーの保存（src/production.mjs の normalizeParkings）もここから読む。
// 並び順が番号（1から）。1件は {no, name, address, mapUrl, note}。

export const PARKING_LIMITS = Object.freeze({perLocation: 20, name: 160, address: 500, mapUrl: 1000, note: 1000});

const text = (value) => (typeof value === 'string' ? value.trim() : '');

// 地図のリンクとして受けるか。https:// で始まり、空白・制御文字を含まず、ホストのある URL だけ（javascript: などを通さない。DB の CHECK も同じ）
export function isParkingMapUrl(value) {
  const s = text(value);
  if (!s.startsWith('https://') || /[\s\u0000-\u001f\u007f]/.test(s)) return false;
  try {
    const url = new URL(s);
    return url.protocol === 'https:' && Boolean(url.hostname);
  } catch {
    return false;
  }
}

// 住所から地図の検索を開くリンク（ロケ地の住所と同じ作り）
export const addressMapHref = (address) => (text(address) ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text(address))}` : null);

// 「地図」の行き先。リンクが入っていれば、https:// のときだけそのリンク。リンクが空で住所があれば地図の検索。どちらでもなければ出さない
export function parkingMapHref(parking) {
  const link = text(parking?.mapUrl);
  if (link) return isParkingMapUrl(link) ? link : null;
  return addressMapHref(parking?.address);
}

const numbered = (list) => list.map((parking, index) => ({...parking, no: index + 1}));
export const parkingsOf = (location) => (Array.isArray(location?.parkings) ? location.parkings : []);
export const emptyParking = () => ({name: '', address: '', mapUrl: '', note: ''});

// 足す・直す・消す・上下に動かす。どれも新しい並びを返し、番号を並び順で振り直す
export const addParking = (list) => numbered([...list, emptyParking()]);
// 空にした欄は null（読み戻した行と同じ形。打って消しただけの行を未保存の変更に数えない）
const blankToNull = (patch) => Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, value === '' ? null : value]));
export const editParking = (list, index, patch) => numbered(list.map((parking, i) => (i === index ? {...parking, ...blankToNull(patch)} : parking)));
export const removeParking = (list, index) => numbered(list.filter((_, i) => i !== index));
export function moveParking(list, index, delta) {
  const to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return numbered(list);
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return numbered(next);
}

// 保存の前に画面で示す誤り（サーバーも同じ所で 422 にする）。{index, field, message} の並び。field は name・address・mapUrl・note・row
export function parkingProblems(list) {
  const problems = [];
  list.forEach((parking, index) => {
    if (index >= PARKING_LIMITS.perLocation) problems.push({index, field: 'row', message: `${PARKING_LIMITS.perLocation}件まで`});
    if (!text(parking?.name)) problems.push({index, field: 'name', message: '地点名が要る'});
    for (const field of ['name', 'address', 'mapUrl', 'note']) {
      if (text(parking?.[field]).length > PARKING_LIMITS[field]) problems.push({index, field, message: `${PARKING_LIMITS[field]}字まで`});
    }
    const link = text(parking?.mapUrl);
    if (link && link.length <= PARKING_LIMITS.mapUrl && !isParkingMapUrl(link)) problems.push({index, field: 'mapUrl', message: 'https:// だけ'});
  });
  return problems;
}

// プリプロ・ノートに写す形（見るだけ）。保存済みの並びの番号を使い、無ければ並び順
export const parkingView = (location) => parkingsOf(location).map((parking, index) => ({
  no: Number(parking.no) || index + 1, name: text(parking.name), address: text(parking.address), href: parkingMapHref(parking),
}));

// ノートの「ロケ地の案内」に入れる文。保存したリンク（https:// のもの）だけを添える。駐車場が無ければ空
export function parkingGuideText(location) {
  return parkingsOf(location).map((parking, index) => {
    const link = isParkingMapUrl(parking.mapUrl) ? ` ${text(parking.mapUrl)}` : '';
    const address = text(parking.address) ? `（${text(parking.address)}）` : '';
    return `駐車場${Number(parking.no) || index + 1} ${text(parking.name)}${address}${link}`;
  }).join('／');
}
