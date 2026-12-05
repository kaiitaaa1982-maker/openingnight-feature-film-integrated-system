// Google マップの短いリンク（maps.app.goo.gl・goo.gl。スマホの「共有」で出る）を開いて飛び先を読み、座標を返す口
// （会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順2・問い4）。地点名・住所は送らない（送るのは人が貼ったリンクだけ）。
// 飛び先（Location の見出し）だけを読み、中身は読まない。Google の持ち物の場所へ3回まで飛ぶ。座標は location-points-model.mjs の coordsFromMapUrl で読む
import {coordsFromMapUrl, isShortMapUrl} from './location-points-model.mjs';

const TIMEOUT_MS = 8000;
const MAX_HOPS = 3;
// 飛んでよい所は名前の決め打ち（Google の地図の場所と、同意の画面）。利用者が中身を置ける Google のサービス（sites・docs など）へは飛ばない
const ALLOWED_HOSTS = new Set(['maps.app.goo.gl', 'goo.gl', 'www.google.com', 'maps.google.com', 'google.com', 'www.google.co.jp', 'maps.google.co.jp', 'google.co.jp', 'consent.google.com']);
// https・既定のポート・資格情報なし・決め打ちの名前のときだけ開く
const plainHttps = (url) => url.protocol === 'https:' && url.port === '' && url.username === '' && url.password === '';
const allowedNext = (url) => plainHttps(url) && ALLOWED_HOSTS.has(url.hostname);
// 最初のリンクは maps.app.goo.gl か、goo.gl の /maps/ の下だけ（goo.gl のほかの道は地図でない飛び先）
function firstLink(link) {
  if (!isShortMapUrl(link)) return null;
  let url;
  try { url = new URL(String(link).trim()); } catch { return null; }
  if (!plainHttps(url)) return null;
  if (url.hostname === 'goo.gl' && !url.pathname.startsWith('/maps/')) return null;
  return url.href;
}

// → (url) => Promise<{latE6, lngE6, url} | {reason}>。reason は not_short・no_redirect・off_site・no_coords・failed
export function createMapLinkResolver({fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS} = {}) {
  if (typeof fetchImpl !== 'function') return null;
  return async function resolveMapLink(link) {
    let current = firstLink(link);
    if (!current) return {reason: 'not_short'};
    for (let hop = 0; hop < MAX_HOPS; hop += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let location;
      try {
        const response = await fetchImpl(current, {method: 'GET', redirect: 'manual', signal: controller.signal});
        location = response.headers.get('location');
        try { await response.body?.cancel?.(); } catch { /* 中身は読まない */ }
      } catch {
        return {reason: 'failed'};
      } finally {
        clearTimeout(timer);
      }
      if (!location) return {reason: 'no_redirect'};
      let next;
      try { next = new URL(location, current); } catch { return {reason: 'failed'}; }
      if (!allowedNext(next)) return {reason: 'off_site'};
      // 地域によっては Google の同意の画面へ飛ぶ。開かずに、戻り先（continue=）を次の飛び先として読む
      if (next.hostname === 'consent.google.com') {
        const back = next.searchParams.get('continue');
        if (!back) return {reason: 'no_coords'};
        try { next = new URL(back); } catch { return {reason: 'failed'}; }
        if (!allowedNext(next) || next.hostname === 'consent.google.com') return {reason: 'off_site'};
      }
      const found = coordsFromMapUrl(next.href);
      if (found) return {...found, url: next.href};
      current = next.href;
    }
    return {reason: 'no_coords'};
  };
}
