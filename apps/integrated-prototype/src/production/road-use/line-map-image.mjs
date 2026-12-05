// 書類の線の図に埋め込む地図の絵（Maps Static API の航空写真に道路名）を、サーバー用の鍵でサーバーが取る口（2026-11-29 代表の問い4・5 の答え）。
// 鍵は GOOGLE_MAPS_SERVER_KEY（代表が Google Cloud で Maps Static API だけに絞って作り、Cloudflare の secret に入れる。core の runbooks/21）。
// 送るのは lineStaticMapUrl が作る URL（線の座標・中心・大きさ・表示の設定）だけ。地点名・住所は送らない（brain の D-005 の 2026-11-24 の継続許可と 2026-11-29 の記録）。
// 失敗しても投げず {reason} を返し、受け口は白い地の線の図に戻す。鍵と URL は応答・ログ・誤りの文に出さない
import {LINE_MAP_IMAGE_MAX_BYTES, LINE_MAP_IMAGE_TYPES, lineStaticMapUrl} from './road-use-model.mjs';
import {isMapsBrowserKey} from '../location-points-model.mjs';

const TIMEOUT_MS = 8000;

// 本体を読みながら大きさを数え、上限を超えたら読むのをやめる（content-length の無い応答でも全部を溜めない）。超えたら null
async function readCapped(response, max) {
  if (!response.body?.getReader) { const bytes = new Uint8Array(await response.arrayBuffer()); return bytes.length > max ? null : bytes; }
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  return bytes;
}

function toBase64(bytes) {
  let out = '';
  for (let index = 0; index < bytes.length; index += 0x8000) out += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(out);
}

// → (lines, {kind}) => Promise<{image: {mimeType, base64}, view} | {reason}>。kind は road-use-model.mjs の LINE_MAP_KINDS（既定 line）。鍵の形が合わなければ null（口を作らない）
export function createLineMapImagePort(key, {fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS} = {}) {
  if (!isMapsBrowserKey(key) || typeof fetchImpl !== 'function') return null;
  return async function lineMapImage(lines, {kind = 'line'} = {}) {
    const built = lineStaticMapUrl({key, lines, kind});
    if (!built.url) return {reason: built.reason};
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(built.url, {signal: controller.signal, redirect: 'manual'});
      // 転送（3xx）は追わない（鍵つきの URL をほかへ渡さない。Workers の fetch は redirect: 'error' を受けないので manual にして断る）
      if (!response.ok) return {reason: `status_${response.status}`};
      const mimeType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!LINE_MAP_IMAGE_TYPES.includes(mimeType)) return {reason: 'not_image'};
      const declared = Number(response.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > LINE_MAP_IMAGE_MAX_BYTES) return {reason: 'too_large'};
      const bytes = await readCapped(response, LINE_MAP_IMAGE_MAX_BYTES);
      if (!bytes) return {reason: 'too_large'};
      if (!bytes.length) return {reason: 'empty'};
      return {image: {mimeType, base64: toBase64(bytes)}, view: built.view};
    } catch {
      // 通信の失敗・時間切れは白い地へ戻す予想した失敗。誤りの文には URL（鍵）が入りうるので受け止めて捨てる
      return {reason: 'fetch_failed'};
    } finally {
      clearTimeout(timer);
    }
  };
}
