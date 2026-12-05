// 地点の地図の「住所で探す」と、地図を開いたときの見え方。純関数（Google の呼び出しは PointsMap.jsx）。
// 会社ルートの plans/2026-11-23-location-scout.md の手順11（代表 2026-11-28「住所をいれたら、そこがまずアップで表示されるところから開始してほしい」）。
// 住所の文字は Google（Geocoding API）へ送る（brain の D-005 の 2026-11-24 の継続許可「住所の検索語」）。試験は test/map-search-model.test.mjs
export const SEARCH_LIMIT = 200;
// 探した住所へ寄る大きさ（建物と道が見える）と、ロケ地の住所から開くときの大きさ
export const SEARCH_ZOOM = 18;
export const ADDRESS_ZOOM = 17;

// Google へ送らないもの: メールアドレスと電話番号らしい数字の並び（住所の欄に連絡先が混じっていても、住所の検索語の範囲を超えて送らない）
const EMAIL = /[^\s@]+@[^\s@]+/g;
const PHONE = /(?:\+?81[-\s]?|0)\d{1,4}[-\s(（]?\d{1,4}[-\s)）]?\d{3,4}|\d{10,11}/g;
export const stripContacts = (text) => String(text ?? '').replace(EMAIL, ' ').replace(PHONE, ' ');

// 探す文字。連絡先らしい部分を除き、前後と続く空白（全角を含む）を1つにし、空なら null。長すぎる文字は送らない（null）
export function geocodeQuery(text) {
  const query = stripContacts(text).replace(/[\s　]+/g, ' ').trim();
  if (!query || query.length > SEARCH_LIMIT) return null;
  return query;
}

const hasCoords = (p) => p && p.lat != null && p.lng != null && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng));

// 地図を開いたときの見え方: 座標のある地点があればそれを全部入れる、無ければロケ地の住所へ寄る、それも無ければ日本の全体
export function initialMapView({points = [], address = null} = {}) {
  if ((points || []).some(hasCoords)) return {kind: 'points'};
  const query = geocodeQuery(address);
  return query ? {kind: 'address', query} : {kind: 'japan'};
}

const MESSAGES = Object.freeze({
  ZERO_RESULTS: 'その住所は見つかりません。番地まで入れるか、近くの地名で探してください',
  REQUEST_DENIED: '地図の鍵が住所の検索に使えません。Geocoding API の設定を見直してください（手順書21）',
  OVER_QUERY_LIMIT: '住所の検索の上限に達しました。時間をおいて探すか、地図を動かして押してください',
  OVER_DAILY_LIMIT: '住所の検索の上限に達しました。時間をおいて探すか、地図を動かして押してください',
});
export const SEARCH_FAILED = '住所を探せませんでした。もう一度探すか、地図を動かして押してください';

// Google の答え（status と results。位置は {lat, lng} の数）→ 寄る先か、知らせ
export function geocodeOutcome(status, results = []) {
  const first = Array.isArray(results) ? results[0] : null;
  if (status === 'OK' && first && Number.isFinite(first.lat) && Number.isFinite(first.lng)
    && Math.abs(first.lat) <= 90 && Math.abs(first.lng) <= 180) {
    return {ok: true, lat: first.lat, lng: first.lng, label: first.label || null};
  }
  return {ok: false, message: MESSAGES[status] || SEARCH_FAILED};
}

// 地図を押したときにすること: 選んだ地点があればその地点を置く、無ければ（直せる表示で、上限の前なら）新しい地点を足す
export function tapAction({editable = false, selectedKey = null, full = false} = {}) {
  if (!editable) return 'none';
  if (selectedKey) return 'place';
  return full ? 'none' : 'add';
}
