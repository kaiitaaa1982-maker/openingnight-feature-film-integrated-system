// 住所 → 寄る先（Google Maps JavaScript API の Geocoder）。地点の地図（PointsMap.jsx）と道路使用の地図（road-use/RoadUseMap.jsx）が使う。
// 答えの読み方と送る文字の決まりは純関数 map-search-model.mjs（会社ルートの plans/2026-11-23-location-scout.md の手順11）。
// Google が答えない・例外・10秒で答えが無いときも知らせの形（geocodeOutcome）で返す。
// 見つかった住所は開いている間だけ覚えて使い回す（同じ住所を何度も Google へ送らない）
import {geocodeOutcome} from './map-search-model.mjs';

const GEOCODE_TIMEOUT_MS = 10000;
const found = new Map();
const plainResults = (results) => (results || []).map((r) => ({lat: r.geometry?.location?.lat?.(), lng: r.geometry?.location?.lng?.(), label: r.formatted_address || null}));

export function geocode(maps, text) {
  if (found.has(text)) return Promise.resolve(found.get(text));
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(geocodeOutcome('TIMEOUT')), GEOCODE_TIMEOUT_MS);
    const done = (outcome) => { clearTimeout(timer); if (outcome.ok) found.set(text, outcome); resolve(outcome); };
    try {
      new maps.Geocoder().geocode({address: text, region: 'JP'}, (results, status) => done(geocodeOutcome(status, plainResults(results))));
    } catch {
      done(geocodeOutcome('ERROR'));
    }
  });
}
