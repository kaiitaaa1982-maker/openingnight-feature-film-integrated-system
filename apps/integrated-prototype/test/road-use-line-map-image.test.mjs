// 書類の線の図の地図の絵を取る口（src/production/road-use/line-map-image.mjs）と、書類の線の図（road-use-model.mjs の lineMapSvg）。
// 本物の Google には頼まない（fetch を差し替える）。座標は架空
import test from 'node:test';
import assert from 'node:assert/strict';
import {createLineMapImagePort} from '../src/production/road-use/line-map-image.mjs';
import {LINE_MAP_IMAGE_MAX_BYTES, lineMapSvg, lineMapView} from '../src/production/road-use/road-use-model.mjs';

const KEY = 'AIzaFAKEserverKey0000000000';
const LINE = [{lat: 35.0, lng: 139.0}, {lat: 35.001, lng: 139.0}];
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7]);
const reply = (status, type, bytes = PNG, headers = {}) => async () => new Response(bytes, {status, headers: {'content-type': type, ...headers}});

test('口: 鍵の形が合わなければ作らない。取れたら base64 と中心・大きさ、頼む URL は航空写真に道路名で線の座標だけ', async () => {
  assert.equal(createLineMapImagePort(''), null);
  assert.equal(createLineMapImagePort('短い'), null);
  const urls = [];
  const port = createLineMapImagePort(KEY, {fetchImpl: async (url, init) => { urls.push(url); assert.equal(init.redirect, 'manual'); return reply(200, 'image/png')(); }});
  const got = await port([LINE]);
  assert.equal(got.image.mimeType, 'image/png');
  assert.equal(got.image.base64, Buffer.from(PNG).toString('base64'));
  assert.equal(got.view.zoom, lineMapView([LINE]).zoom);
  const q = new URL(urls[0]);
  assert.equal(q.searchParams.get('maptype'), 'hybrid');
  assert.equal(q.searchParams.get('key'), KEY);
  assert.deepEqual([...new Set(q.searchParams.keys())].sort(), ['center', 'key', 'language', 'maptype', 'path', 'region', 'scale', 'size', 'style', 'zoom']);
});

test('口: 失敗は投げずに理由を返し、理由に URL・鍵を入れない', async () => {
  const reason = async (fetchImpl) => (await createLineMapImagePort(KEY, {fetchImpl})([LINE])).reason;
  assert.equal(await reason(reply(403, 'text/plain')), 'status_403');
  assert.equal(await reason(reply(200, 'text/html')), 'not_image');
  assert.equal(await reason(reply(200, 'image/png', new Uint8Array(0))), 'empty');
  assert.equal(await reason(reply(200, 'image/png', PNG, {'content-length': String(LINE_MAP_IMAGE_MAX_BYTES + 1)})), 'too_large');
  assert.equal(await reason(reply(200, 'image/png', new Uint8Array(LINE_MAP_IMAGE_MAX_BYTES + 1))), 'too_large');
  assert.equal(await reason(reply(302, 'text/html', PNG, {location: 'https://example.invalid/'})), 'status_302', '転送は追わない');
  // content-length の無い流れでも、上限を超えたところで読むのをやめる
  let pulled = 0;
  const endless = new ReadableStream({pull(controller) { pulled += 1; controller.enqueue(new Uint8Array(1_000_000)); }});
  assert.equal(await reason(async () => new Response(endless, {status: 200, headers: {'content-type': 'image/png'}})), 'too_large');
  assert.ok(pulled <= 6, `上限の少し先で止まる（${pulled} 回）`);
  assert.equal(await reason(async (url) => { throw new Error(`failed ${url}`); }), 'fetch_failed');
  assert.equal(await reason(async (url, {signal}) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error(url))))), 'fetch_failed');
  assert.equal((await createLineMapImagePort(KEY, {fetchImpl: reply(200, 'image/png')})([])).reason, 'no_line');
});

test('書類の線の図: 題・地図の絵・番号・方位・縮尺・目安の注記・出典。絵の形が合わなければ null', () => {
  const view = lineMapView([LINE]);
  const image = {mimeType: 'image/jpeg', base64: 'AAAA'};
  const svg = lineMapSvg([LINE], {title: '架空<通り>&角', image, view});
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /架空&lt;通り&gt;&amp;角/);
  assert.match(svg, /href="data:image\/jpeg;base64,AAAA"/);
  for (const want of ['①', '>N<', '地図から（目安）。寸法は現地で測る', '地図・画像 ©Google']) assert.ok(svg.includes(want), want);
  assert.match(svg, /viewBox="0 0 640 524"/, '題 48 + 絵 448 + 下 28');
  assert.equal(lineMapSvg([LINE], {image: {mimeType: 'image/svg+xml', base64: 'AAAA'}, view}), null, 'SVG の絵は埋めない');
  assert.equal(lineMapSvg([LINE], {image: {mimeType: 'image/png', base64: 'AA"onload="x'}, view}), null, 'base64 でない文字は埋めない');
  assert.equal(lineMapSvg([LINE], {image, view: null}), null);
});
