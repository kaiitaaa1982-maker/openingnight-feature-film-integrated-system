// 画面に埋め込む地図（Google Maps JavaScript API。会社ルートの plans/2026-11-23-location-scout.md の S2）の、安全の見出しと鍵の渡し方。
// 試験は鍵を持たない（架空の形の値だけ）。本物の鍵はリポジトリに置かない（代表が Cloudflare の設定に入れる）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {CONTENT_SECURITY_POLICY, GOOGLE_MAPS_HOSTS, GOOGLE_ROUTES_HOST, REFERRER_POLICY} from '../src/cloud-security.mjs';
import {createApp} from '../src/app.mjs';
import {openTestDb} from './test-db.mjs';
import {isMapsBrowserKey} from '../src/production/location-points-model.mjs';

const directives = (policy) => new Map(policy.split(';').map((part) => part.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));

test('CSP は地図の2つの先（maps.googleapis.com・maps.gstatic.com）を読み込み・画像・通信に、移動の時間の先（routes.googleapis.com）を通信にだけ足す', () => {
  const policy = directives(CONTENT_SECURITY_POLICY);
  assert.deepEqual(GOOGLE_MAPS_HOSTS, ['https://maps.googleapis.com', 'https://maps.gstatic.com']);
  assert.deepEqual(policy.get('script-src'), ["'self'", ...GOOGLE_MAPS_HOSTS]);
  assert.deepEqual(policy.get('img-src'), ["'self'", 'data:', ...GOOGLE_MAPS_HOSTS]);
  assert.equal(GOOGLE_ROUTES_HOST, 'https://routes.googleapis.com');
  assert.deepEqual(policy.get('connect-src'), ["'self'", 'https://maps.googleapis.com', 'https://routes.googleapis.com']);
  assert.equal(policy.get('script-src').includes(GOOGLE_ROUTES_HOST), false, '移動の時間の先から読み込まない');
  // ほかの決まりは前と同じ（地図のために緩めない）
  assert.deepEqual(policy.get('default-src'), ["'self'"]);
  assert.deepEqual(policy.get('style-src'), ["'self'", "'unsafe-inline'"]);
  assert.deepEqual(policy.get('frame-src'), ['https://player.vimeo.com']);
  assert.deepEqual(policy.get('frame-ancestors'), ["'none'"]);
  assert.deepEqual(policy.get('base-uri'), ["'none'"]);
  assert.deepEqual(policy.get('object-src'), ["'none'"]);
  assert.equal(policy.has('font-src'), false, '地図の書体（fonts.gstatic.com）は足さない');
  assert.doesNotMatch(CONTENT_SECURITY_POLICY, /\*|unsafe-eval|blob:|http:\/\//, 'ワイルドカード・eval・blob・http を足さない');
  assert.equal(REFERRER_POLICY, 'strict-origin', '別のサイトへはオリジンだけを送る（鍵を画面の名前で絞るため）');
});

test('本番の Worker と手元のサーバーは、同じ CSP と参照元の決まりを使う（別の値を直書きしない）', async () => {
  for (const file of ['../src/cloud-worker.mjs', '../src/server.mjs']) {
    const text = await readFile(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /default-src/, `${file} に CSP を直書きしない`);
    assert.doesNotMatch(text, /no-referrer/, `${file} に参照元の決まりを直書きしない`);
    assert.match(text, /CONTENT_SECURITY_POLICY/);
    assert.match(text, /REFERRER_POLICY/);
  }
});

test('地図の設定: 鍵が無ければ null（画面は地図を出さない）、形の合う鍵だけを渡し、形の合わない値は渡さない', async (t) => {
  const db = await openTestDb({t});
  const login = async (app) => (await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: 'production@openingnight.invalid'})})).headers.get('set-cookie').split(';')[0];
  const read = async (mapsBrowserKey) => {
    const app = createApp({db, mode: 'local', ...(mapsBrowserKey === undefined ? {} : {mapsBrowserKey})});
    const response = await app.request('/api/production/map-config', {headers: {cookie: await login(app)}});
    assert.equal(response.status, 200);
    return (await response.json()).browserKey;
  };
  const fake = `FAKE${'x'.repeat(35)}`;
  assert.equal(await read(undefined), null);
  assert.equal(await read(''), null);
  assert.equal(await read(fake), fake);
  assert.equal(await read('FAKE key with spaces and ; marks"'), null);
  assert.equal(await read('short'), null);
  assert.equal(isMapsBrowserKey(fake), true);
  assert.equal(isMapsBrowserKey(null), false);
});
