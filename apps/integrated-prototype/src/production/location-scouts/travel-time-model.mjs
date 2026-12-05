// 地点の間の車の移動の時間を、Google Maps の Routes API（computeRoutes）に頼む形と、応答の読み方（会社ルートの plans/2026-11-23-location-scout.md の判断4）。
// 呼ぶのは画面（ブラウザ用の鍵。代表が Google Cloud で使える画面の名前と API を絞る）。通信は travel-time-client.mjs が持ち、ここは純関数だけ。
// 渋滞は見ない（TRAFFIC_UNAWARE。出発の時刻を送らない）。返す欄は所要時間だけ（X-Goog-FieldMask）。分は秒を60で割って切り上げる。
import {SCOUT_LIMITS} from './scout-model.mjs';

export const ROUTES_ENDPOINT = 'https://routes.googleapis.com/directions/v2:computeRoutes';
export const ROUTES_FIELD_MASK = 'routes.duration';

const latLng = (point) => {
  if (!Number.isFinite(point?.lat) || !Number.isFinite(point?.lng)) throw Error('座標のない地点です');
  return {location: {latLng: {latitude: point.lat, longitude: point.lng}}};
};

export function routeRequest({key, from, to}) {
  if (typeof key !== 'string' || !key) throw Error('地図の鍵がありません');
  return {
    url: ROUTES_ENDPOINT,
    init: {
      method: 'POST', referrerPolicy: 'strict-origin',
      headers: {'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': ROUTES_FIELD_MASK},
      body: JSON.stringify({origin: latLng(from), destination: latLng(to), travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE'}),
    },
  };
}

// '721s'・'721.5s' → 分（切り上げ）。形の違う文字は null
export function durationMinutes(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d+)(?:\.(\d{1,9}))?s$/.exec(value);
  if (!match) return null;
  const seconds = Number(match[1]), fraction = match[2] && /[1-9]/.test(match[2]);
  const whole = Math.floor(seconds / 60), rest = seconds % 60;
  return whole + (rest > 0 || fraction ? 1 : 0);
}

// 応答 → {minutes} か {minutes: null, reason}。reason: no_route（道が無い）・unreadable・denied（鍵・API の制限）・quota・failed
export function routeMinutes(json) {
  if (!json || typeof json !== 'object') return {minutes: null, reason: 'unreadable'};
  if (json.error) {
    const code = Number(json.error.code);
    return {minutes: null, reason: code === 401 || code === 403 ? 'denied' : code === 429 ? 'quota' : 'failed'};
  }
  const routes = Array.isArray(json.routes) ? json.routes : [];
  if (!routes.length) return {minutes: null, reason: 'no_route'};
  const minutes = durationMinutes(routes[0]?.duration);
  if (minutes == null) return {minutes: null, reason: 'unreadable'};
  // ロケハンの移動は720分まで（scout-model.mjs の SCOUT_LIMITS と表の CHECK）。超える区間は入れずに知らせる
  return minutes > SCOUT_LIMITS.minutes ? {minutes: null, reason: 'too_long'} : {minutes};
}

export const TRAVEL_FAILURE_TEXT = Object.freeze({
  no_route: '車の道が見つからない区間', too_long: '720分を超える区間', unreadable: '地図の答えを読めない区間', denied: '地図の鍵が Routes API に使えない', quota: '地図の API の上限に当たった', failed: '地図の API に届かない',
});
