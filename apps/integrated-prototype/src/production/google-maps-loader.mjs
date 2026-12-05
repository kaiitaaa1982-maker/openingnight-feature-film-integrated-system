// 画面に埋め込む地図（Google Maps JavaScript API）の読み込み。鍵が無ければ何も読まない（画面は地図を出さず表だけにする）。
// 鍵は GET /api/production/map-config で受け取る（代表が Cloudflare の設定に入れる。コードとリポジトリには置かない）。
// 読み込む先は CSP で許した maps.googleapis.com だけ（src/cloud-security.mjs）。画面の部品から1回だけ読む
const CALLBACK = '__onOpeningNightMapsReady';
let pending = null;

export const mapsScriptUrl = (key) => `https://maps.googleapis.com/maps/api/js?${new URLSearchParams({key, v: 'weekly', callback: CALLBACK, language: 'ja', region: 'JP'})}`;

// → google.maps か null（鍵が無い）。読めなければ失敗を返し、次に呼ばれたら読み直す
export function loadGoogleMaps(key) {
  if (!key || typeof document === 'undefined') return Promise.resolve(null);
  if (globalThis.google?.maps?.Map) return Promise.resolve(globalThis.google.maps);
  if (pending) return pending;
  pending = new Promise((resolve, reject) => {
    globalThis[CALLBACK] = () => resolve(globalThis.google.maps);
    const script = document.createElement('script');
    script.src = mapsScriptUrl(key);
    script.async = true;
    script.onerror = () => { pending = null; script.remove(); reject(new Error('地図を読み込めません')); };
    document.head.appendChild(script);
  });
  return pending;
}

// 地図の設定（ブラウザ用の鍵）を1回だけ読む。読めなければ地図なし（null）として扱う
let config = null;
export function readMapsKey(request) {
  if (!config) config = request('/production/map-config').then((result) => result?.browserKey || null, () => { config = null; return null; });
  return config;
}
