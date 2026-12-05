// 地図の移動の時間（Routes API の computeRoutes。会社ルートの plans/2026-11-23-location-scout.md の判断4）の頼み方と応答の読み方。
// 応答の見本 test/fixtures/routes-api/*.json は、公開の説明書の形（routes[].duration は秒に s を付けた文字・道が無ければ {}・誤りは error）に合わせて手で書いた架空のもの。
// 本物の呼び出しはこの試験では確かめない（外へ出ない。鍵も持たない）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {ROUTES_ENDPOINT, TRAVEL_FAILURE_TEXT, durationMinutes, routeMinutes, routeRequest} from '../src/production/location-scouts/travel-time-model.mjs';
import {legMinutes} from '../src/production/location-scouts/travel-time-client.mjs';

const fixture = async (name) => JSON.parse(await readFile(new URL(`./fixtures/routes-api/${name}.json`, import.meta.url), 'utf8'));
const FAKE_KEY = `FAKE${'x'.repeat(35)}`;

test('頼み方: computeRoutes に車（DRIVE）・渋滞を見ない形で、2点の緯度・経度と、所要時間だけを返す欄の指定を送る', () => {
  const {url, init} = routeRequest({key: FAKE_KEY, from: {lat: 35.681236, lng: 139.767125}, to: {lat: 35.6895, lng: 139.6917}});
  assert.equal(url, 'https://routes.googleapis.com/directions/v2:computeRoutes');
  assert.equal(ROUTES_ENDPOINT, url);
  assert.equal(init.method, 'POST');
  assert.deepEqual(init.headers, {'Content-Type': 'application/json', 'X-Goog-Api-Key': FAKE_KEY, 'X-Goog-FieldMask': 'routes.duration'});
  assert.deepEqual(JSON.parse(init.body), {
    origin: {location: {latLng: {latitude: 35.681236, longitude: 139.767125}}},
    destination: {location: {latLng: {latitude: 35.6895, longitude: 139.6917}}},
    travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE',
  });
  assert.equal(init.referrerPolicy, 'strict-origin', '鍵を画面の名前で絞れるように、オリジンだけを送る');
  assert.throws(() => routeRequest({key: '', from: {lat: 1, lng: 2}, to: {lat: 3, lng: 4}}), /鍵/);
  assert.throws(() => routeRequest({key: FAKE_KEY, from: {lat: null, lng: 2}, to: {lat: 3, lng: 4}}), /座標/);
});

test('所要時間の文字を分に読む: 秒を60で割って切り上げる（0秒は0分・60秒ちょうどは1分・61秒は2分）。形の違う文字は読まない', () => {
  assert.equal(durationMinutes('0s'), 0);
  assert.equal(durationMinutes('1s'), 1);
  assert.equal(durationMinutes('60s'), 1);
  assert.equal(durationMinutes('61s'), 2);
  assert.equal(durationMinutes('720s'), 12);
  assert.equal(durationMinutes('721.5s'), 13, '小数の秒も切り上げる');
  assert.equal(durationMinutes('120.000000001s'), 3);
  for (const bad of ['', '720', '12m', '-60s', 's', null, 720]) assert.equal(durationMinutes(bad), null, String(bad));
});

test('応答を読む: 道があれば分、道が無ければ null（no_route）、誤りは理由を返す（地図の API の文はそのまま画面に出さない）', async () => {
  assert.deepEqual(routeMinutes(await fixture('compute-routes-drive')), {minutes: 13});
  assert.deepEqual(routeMinutes({}), {minutes: null, reason: 'no_route'});
  assert.deepEqual(routeMinutes({routes: []}), {minutes: null, reason: 'no_route'});
  assert.deepEqual(routeMinutes({routes: [{duration: 'bad'}]}), {minutes: null, reason: 'unreadable'});
  assert.deepEqual(routeMinutes(await fixture('compute-routes-error')), {minutes: null, reason: 'denied'});
  assert.deepEqual(routeMinutes({error: {code: 429, status: 'RESOURCE_EXHAUSTED'}}), {minutes: null, reason: 'quota'});
  assert.deepEqual(routeMinutes({error: {code: 500}}), {minutes: null, reason: 'failed'});
  assert.deepEqual(routeMinutes(null), {minutes: null, reason: 'unreadable'});
});

test('呼び出しの部品: 渡した fetch に頼み方を渡し、応答を読んだ結果を返す。通信に失敗したら failed', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push([url, init.method]); return {ok: true, json: async () => fixture('compute-routes-drive')}; };
  assert.deepEqual(await legMinutes({key: FAKE_KEY, from: {lat: 35, lng: 139}, to: {lat: 35.1, lng: 139.1}, fetchImpl}), {minutes: 13});
  assert.deepEqual(calls, [[ROUTES_ENDPOINT, 'POST']]);
  const denied = async () => ({ok: false, status: 403, json: async () => fixture('compute-routes-error')});
  assert.deepEqual(await legMinutes({key: FAKE_KEY, from: {lat: 35, lng: 139}, to: {lat: 35.1, lng: 139.1}, fetchImpl: denied}), {minutes: null, reason: 'denied'});
  const offline = async () => { throw new TypeError('Failed to fetch'); };
  assert.deepEqual(await legMinutes({key: FAKE_KEY, from: {lat: 35, lng: 139}, to: {lat: 35.1, lng: 139.1}, fetchImpl: offline}), {minutes: null, reason: 'failed'});
});

test('応答を読む: 720分を超える所要時間（43201秒＝721分）は入れられないので too_long（黙って捨てない）。720分ちょうどは通る', () => {
  assert.deepEqual(routeMinutes({routes: [{duration: '43200s'}]}), {minutes: 720});
  assert.deepEqual(routeMinutes({routes: [{duration: '43201s'}]}), {minutes: null, reason: 'too_long'});
  assert.equal(typeof TRAVEL_FAILURE_TEXT.too_long, 'string');
});
