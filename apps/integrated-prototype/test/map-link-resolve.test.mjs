// Google マップの短いリンクを開いて座標を読む口（src/production/map-link-resolve.mjs）と受け口 POST /api/production/1/map-link。
// 外へは出ず、飛び先の見出しを返す架空の fetch で確かめる。リンクは架空のもの
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {createMapLinkResolver} from '../src/production/map-link-resolve.mjs';
import {identityForEmail} from '../src/session-org.mjs';

const SHORT = 'https://maps.app.goo.gl/AbCdEfGhIjKlMnOp9';
const PLACE = 'https://www.google.com/maps/place/%E6%9E%B6%E7%A9%BA/@35.6812362,139.7671248,17z/data=!3m1!4b1';
// 飛び先の表（url → Location の見出し。無ければ 200 で見出しなし）と、呼ばれた順
function fakeFetch(hops, {fail = false} = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({url, redirect: init.redirect, method: init.method});
    if (fail) throw new TypeError('架空の通信の失敗');
    const location = hops[url];
    return {status: location ? 302 : 200, headers: new Headers(location ? {location} : {}), body: null};
  };
  return {fetchImpl, calls};
}

test('FR-PROD-SCOUT-025 短いリンクは飛び先の見出しだけを読み（redirect は manual）、Google の場所の座標を返す', async () => {
  const {fetchImpl, calls} = fakeFetch({[SHORT]: PLACE});
  const found = await createMapLinkResolver({fetchImpl})(SHORT);
  assert.deepEqual(found, {latE6: 35681236, lngE6: 139767125, url: PLACE});
  assert.deepEqual(calls, [{url: SHORT, redirect: 'manual', method: 'GET'}]);
});

test('FR-PROD-SCOUT-025 2回目の飛び先で座標が出ればそれを返し、3回飛んでも座標が無ければ no_coords', async () => {
  const mid = 'https://goo.gl/maps/AbCd';
  const two = fakeFetch({[SHORT]: mid, [mid]: PLACE});
  assert.equal((await createMapLinkResolver({fetchImpl: two.fetchImpl})(SHORT)).latE6, 35681236);
  const a = 'https://www.google.com/maps/place/a', b = 'https://www.google.com/maps/place/b', c = 'https://www.google.com/maps/place/c';
  const loop = fakeFetch({[SHORT]: a, [a]: b, [b]: c, [c]: PLACE});
  assert.deepEqual(await createMapLinkResolver({fetchImpl: loop.fetchImpl})(SHORT), {reason: 'no_coords'});
  assert.equal(loop.calls.length, 3, '3回で止める');
});

test('FR-PROD-SCOUT-025 Google の外・http・短いリンクでないものは開かず、失敗と見出しなしは理由の語で返す', async () => {
  const off = fakeFetch({[SHORT]: 'https://example.invalid/maps/@35.6,139.7,17z'});
  assert.deepEqual(await createMapLinkResolver({fetchImpl: off.fetchImpl})(SHORT), {reason: 'off_site'});
  for (const host of ['sites.google.com', 'docs.google.com', 'google.xyz', 'www.google.com:8443']) {
    const other = fakeFetch({[SHORT]: `https://${host}/maps/place/a`});
    assert.deepEqual(await createMapLinkResolver({fetchImpl: other.fetchImpl})(SHORT), {reason: 'off_site'}, host);
    assert.equal(other.calls.length, 1, `${host} へは飛ばない`);
  }
  const back = 'https://www.google.com/maps/@35.6812362,139.7671248,17z';
  const consent = fakeFetch({[SHORT]: `https://consent.google.com/m?continue=${encodeURIComponent(back)}&gl=JP`});
  assert.deepEqual(await createMapLinkResolver({fetchImpl: consent.fetchImpl})(SHORT), {latE6: 35681236, lngE6: 139767125, url: back}, '同意の画面は開かずに戻り先を読む');
  assert.equal(consent.calls.length, 1);
  const consentOff = fakeFetch({[SHORT]: `https://consent.google.com/m?continue=${encodeURIComponent('https://example.invalid/@35,139,17z')}`});
  assert.deepEqual(await createMapLinkResolver({fetchImpl: consentOff.fetchImpl})(SHORT), {reason: 'off_site'});
  const plain = fakeFetch({[SHORT]: 'http://www.google.com/maps/@35.6,139.7,17z'});
  assert.deepEqual(await createMapLinkResolver({fetchImpl: plain.fetchImpl})(SHORT), {reason: 'off_site'}, 'http の飛び先へは行かない');
  const none = fakeFetch({});
  const resolve = createMapLinkResolver({fetchImpl: none.fetchImpl});
  assert.deepEqual(await resolve('https://example.invalid/x'), {reason: 'not_short'});
  assert.deepEqual(await resolve('http://maps.app.goo.gl/AbCd'), {reason: 'not_short'});
  assert.deepEqual(await resolve('https://maps.app.goo.gl:8443/AbCd'), {reason: 'not_short'}, 'ポートつきは開かない');
  assert.deepEqual(await resolve('https://user:pw@maps.app.goo.gl/AbCd'), {reason: 'not_short'}, '資格情報つきは開かない');
  assert.deepEqual(await resolve('https://goo.gl/AbCd'), {reason: 'not_short'}, 'goo.gl は /maps/ の下だけ');
  assert.equal(none.calls.length, 0, '短いリンクでなければ外へ出ない');
  assert.deepEqual(await resolve(SHORT), {reason: 'no_redirect'});
  const broken = fakeFetch({}, {fail: true});
  assert.deepEqual(await createMapLinkResolver({fetchImpl: broken.fetchImpl})(SHORT), {reason: 'failed'});
  assert.equal(createMapLinkResolver({fetchImpl: null}), null);
});

async function login(app, email) {
  const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}
const post = async (app, cookie, body) => {
  const response = await app.request('/api/production/1/map-link', {method: 'POST', headers: {cookie, 'content-type': 'application/json'}, body: JSON.stringify(body)});
  return {status: response.status, data: await response.json()};
};

test('FR-PROD-SCOUT-025 受け口は座標を10進で返し、知らない欄は 400、座標が無い・外へ飛ぶは 422、失敗は 502、口が無ければ 503', async (t) => {
  const db = await openTestDb({t});
  const {fetchImpl} = fakeFetch({[SHORT]: PLACE, 'https://maps.app.goo.gl/Off': 'https://example.invalid/'});
  const app = createApp({db, mode: 'local', resolveMapLink: createMapLinkResolver({fetchImpl})});
  const cookie = await login(app, 'production@openingnight.invalid');
  assert.deepEqual(await post(app, cookie, {url: SHORT}), {status: 200, data: {ok: true, lat: 35.681236, lng: 139.767125, url: PLACE}});
  const extra = await post(app, cookie, {url: SHORT, name: '架空の地点'});
  assert.equal(extra.status, 400);
  const off = await post(app, cookie, {url: 'https://maps.app.goo.gl/Off'});
  assert.equal(off.status, 422);
  assert.equal(off.data.error, 'Google マップの外へ飛ぶリンクです');
  assert.equal((await post(app, cookie, {url: 'https://maps.app.goo.gl/None'})).status, 422);
  const failing = createApp({db, mode: 'local', resolveMapLink: createMapLinkResolver({fetchImpl: fakeFetch({}, {fail: true}).fetchImpl})});
  assert.equal((await post(failing, await login(failing, 'production@openingnight.invalid'), {url: SHORT})).status, 502);
  const outsider = await login(app, 'outsider@other.invalid');
  assert.equal((await post(app, outsider, {url: SHORT})).status, 403, '作品の制作を直せない人は開かせられない');
  const without = createApp({db, mode: 'local'});
  assert.equal((await post(without, await login(without, 'production@openingnight.invalid'), {url: SHORT})).status, 503);
});

test('FR-PROD-SCOUT-025 AI（サービストークン）は短いリンクを開かせられない（書き込みの許可の一覧に無い道は 403。外へは出ない）', async (t) => {
  const db = await openTestDb({t});
  const {fetchImpl, calls} = fakeFetch({[SHORT]: PLACE});
  const identity = await identityForEmail(db, 'admin@openingnight.invalid', '', Date.now());
  const asOf = (marks) => createApp({db, mode: 'worker', resolveMapLink: createMapLinkResolver({fetchImpl}), authenticate: async () => ({...identity, ...marks})});
  const send = (app) => app.request('/api/production/1/map-link', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({url: SHORT})});
  assert.equal((await send(asOf({via: 'service_token', auth_kind: 'service_token'}))).status, 403);
  assert.equal(calls.length, 0, 'AI の道では開かない');
  assert.equal((await send(asOf({via: 'access', auth_kind: 'person'}))).status, 200, '人の管理者は開ける');
  assert.equal(calls.length, 1);
});
