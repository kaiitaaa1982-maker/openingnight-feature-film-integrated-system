// 大きい原本を流して返す（会社ルートの plans/2026-11-22-source-viewer.md の手順4c。FR-CORE-DATA-073）。
// 境目より大きい原本は全部をメモリに読まず、置き場から流して返し、部分取得（Range）に応える。境目以下は今までどおり全部を読んで SHA-256 を照らす。
// 置き場はキーと範囲を受けて R2 の get と同じ形（size・checksums・uploaded・body）を返す差し替えで、全部を読む口（arrayBuffer）は呼ばれたら落とす。データは架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, writeFile, rm, utimes} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {registerSourceDocument} from '../src/source-documents/source-documents-store.mjs';
import {WHOLE_READ_MAX_BYTES, parseByteRange, checksumHex, largeObjectCheck} from '../src/source-documents/source-range-model.mjs';
import {businessDataPorts} from '../src/source-documents/business-data-bucket.mjs';
import {localBusinessDataPorts} from '../src/source-documents/business-data-local.mjs';

const BIG = WHOLE_READ_MAX_BYTES + 4099;
const hex = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hexBuffer = (text) => Uint8Array.from(text.match(/../g), (pair) => parseInt(pair, 16)).buffer;
// 架空の中身（種ごとに違うバイト列）
function fakeBytes(size, seed) {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + (i >> 9) + seed * 7) & 255;
  return bytes;
}

// 置き場の差し替え。objects: key → {bytes, sha256?: 置くときに渡した SHA-256（無ければ置き場は SHA-256 を持たない）}。
// 読んだキーと範囲・流した量・手放した数を残す。arrayBuffer（全部を読む口）は wholeReads に数える
function fakeStore() {
  const objects = new Map(), calls = [];
  const stats = {pulled: 0, cancelled: 0, wholeReads: 0};
  const readBusinessObject = async (key, options) => {
    calls.push({key, range: options?.range ?? null});
    const entry = objects.get(key);
    if (!entry) return null;
    const {bytes} = entry;
    const offset = options?.range?.offset ?? 0;
    const end = options?.range ? offset + options.range.length : bytes.length;
    let at = offset;
    const body = new ReadableStream({
      pull(controller) {
        if (at >= end) { controller.close(); return; }
        const n = Math.min(65536, end - at);
        controller.enqueue(bytes.slice(at, at + n));
        at += n;
        stats.pulled += n;
      },
      cancel() { stats.cancelled++; },
    }, {highWaterMark: 0});
    return {
      size: entry.size ?? bytes.length, checksums: entry.sha256 ? {sha256: hexBuffer(entry.sha256)} : {},
      body, arrayBuffer: async () => { stats.wholeReads++; return bytes.slice().buffer; },
    };
  };
  return {objects, calls, stats, readBusinessObject};
}

async function login(app, email) {
  const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}

async function setup(t, options = {}) {
  const db = await openTestDb({t});
  const store = fakeStore();
  const app = createApp({db, mode: 'local', readBusinessObject: store.readBusinessObject, ...options});
  const admin = await login(app, 'admin@openingnight.invalid');
  let seed = 0;
  // 置き場に置き、原本を external で記録する。r2Sha: 置き場が SHA-256 を持つか（「＋原本」で置いたものは持ち、ドライブの同期で置いたものは持たない）
  const place = async ({size = BIG, name = '架空の本編.webm', mediaType = 'video/webm', r2Sha = true, key = null} = {}) => {
    const bytes = fakeBytes(size, ++seed);
    const sha256 = hex(bytes);
    const location = key ?? `current/ORG/F04_プロダクション/架空/${seed}_${name}`;
    store.objects.set(location, {bytes, sha256: r2Sha ? sha256 : null});
    const row = await registerSourceDocument(db, {orgId: 1, userId: 1, kind: 'other', fileName: name, mediaType, receivedOn: '2026-11-26',
      external: {location, byteLength: size, sha256}});
    return {id: row.id ?? row.document?.id, bytes, sha256, location};
  };
  const get = (id, headers = {}, cookie = admin, path = `/api/source-documents/${id}/content`) => app.request(path, {headers: {cookie, ...headers}});
  return {db, app, admin, store, place, get};
}

test('FR-CORE-DATA-073 Range の見出しは1つの範囲だけを読み、形の違うものは全体に、大きさの外は 416 にする', () => {
  assert.deepEqual(parseByteRange('bytes=0-99', 1000), {start: 0, end: 99});
  assert.deepEqual(parseByteRange('bytes=990-', 1000), {start: 990, end: 999});
  assert.deepEqual(parseByteRange('bytes=900-5000', 1000), {start: 900, end: 999}, '終わりは大きさに詰める');
  assert.deepEqual(parseByteRange('bytes=-10', 1000), {start: 990, end: 999});
  assert.deepEqual(parseByteRange('bytes=-5000', 1000), {start: 0, end: 999});
  assert.deepEqual(parseByteRange('bytes=999-999', 1000), {start: 999, end: 999}, '最後の1バイトちょうど');
  assert.equal(parseByteRange('bytes=1000-', 1000), 'unsatisfiable', '大きさちょうどから先は外');
  assert.equal(parseByteRange('bytes=-0', 1000), 'unsatisfiable');
  for (const header of [null, '', 'items=0-1', 'bytes=0-1,5-6', 'bytes=5-1', 'bytes=-', 'bytes=a-b', 'bytes=1.5-2']) {
    assert.equal(parseByteRange(header, 1000), null, String(header));
  }
});

test('FR-CORE-DATA-073 大きい原本は、置き場の大きさが記録と違えば返さず、置き場の SHA-256 が記録と同じときだけ部分を返せる。SHA-256 が無ければ部分を返さない', () => {
  const document = {byte_length: 10, sha256: 'a'.repeat(64)};
  assert.equal(checksumHex(hexBuffer('a'.repeat(64))), 'a'.repeat(64));
  assert.equal(checksumHex(undefined), null);
  assert.deepEqual(largeObjectCheck({size: 11, checksums: {sha256: hexBuffer('a'.repeat(64))}}, document), {ok: false}, '大きさが違えば返さない');
  assert.deepEqual(largeObjectCheck({size: 11, checksums: {}}, document), {ok: false}, 'SHA-256 が無くても大きさが違えば返さない');
  assert.deepEqual(largeObjectCheck({size: 10, checksums: {sha256: hexBuffer('b'.repeat(64))}}, document), {ok: false}, '置き場の SHA-256 が違えば返さない');
  assert.deepEqual(largeObjectCheck({size: 10, checksums: {sha256: hexBuffer('a'.repeat(64))}}, document), {ok: true, verified: true});
  assert.deepEqual(largeObjectCheck({size: 10, checksums: {}, uploaded: new Date('2000-01-01T00:00:00Z')}, document), {ok: true, verified: false}, '置いた時刻では照らさない');
});

test('FR-CORE-DATA-073 境目より大きい原本は全部を読まずに流して返し、Range には 206 と Content-Range で範囲だけを置き場から読む', async (t) => {
  const f = await setup(t);
  const doc = await f.place();
  const whole = await f.get(doc.id);
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('content-type'), 'video/webm');
  assert.equal(whole.headers.get('cache-control'), 'private, no-store');
  assert.equal(whole.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(whole.headers.get('accept-ranges'), 'bytes');
  assert.equal(whole.headers.get('content-length'), String(BIG));
  assert.equal(hex(new Uint8Array(await whole.arrayBuffer())), doc.sha256, '中身はそのまま');
  assert.deepEqual(f.store.calls, [{key: doc.location, range: null}]);

  f.store.stats.pulled = 0;
  const part = await f.get(doc.id, {range: 'bytes=1000000-1000099'});
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 1000000-1000099/${BIG}`);
  assert.equal(part.headers.get('content-length'), '100');
  assert.equal(part.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(new Uint8Array(await part.arrayBuffer()), doc.bytes.slice(1000000, 1000100));
  assert.deepEqual(f.store.calls.at(-1), {key: doc.location, range: {offset: 1000000, length: 100}}, '置き場からは範囲だけを読む');
  assert.equal(f.store.stats.pulled, 100, '範囲の外は流さない');

  const tail = await f.get(doc.id, {range: 'bytes=-16'});
  assert.equal(tail.status, 206);
  assert.equal(tail.headers.get('content-range'), `bytes ${BIG - 16}-${BIG - 1}/${BIG}`);
  assert.deepEqual(new Uint8Array(await tail.arrayBuffer()), doc.bytes.slice(BIG - 16));

  const calls = f.store.calls.length;
  const outside = await f.get(doc.id, {range: `bytes=${BIG}-`});
  assert.equal(outside.status, 416);
  assert.equal(outside.headers.get('content-range'), `bytes */${BIG}`);
  assert.equal(f.store.calls.length, calls, '大きさの外は置き場を読まない');

  const saved = await f.get(doc.id, {range: 'bytes=0-9'}, f.admin, `/api/source-documents/${doc.id}/content?download=1`);
  assert.equal(saved.status, 206);
  assert.match(saved.headers.get('content-disposition'), /^attachment; /);
  assert.equal(f.store.stats.wholeReads, 0, '大きい原本は全部を読む口を使わない');
});

test('FR-CORE-DATA-073 大きい原本の大きさか置き場の SHA-256 が記録と違えば、全体も部分も 409 で返さず、読みかけを手放す', async (t) => {
  const f = await setup(t);
  const doc = await f.place();
  const stored = f.store.objects.get(doc.location);
  f.store.objects.set(doc.location, {...stored, sha256: hex(fakeBytes(8, 99))});
  for (const headers of [{}, {range: 'bytes=0-99'}]) assert.equal((await f.get(doc.id, headers)).status, 409, JSON.stringify(headers));
  f.store.objects.set(doc.location, {...stored, bytes: stored.bytes.slice(0, BIG - 1)});
  for (const headers of [{}, {range: 'bytes=0-99'}]) assert.equal((await f.get(doc.id, headers)).status, 409, JSON.stringify(headers));
  assert.equal(f.store.stats.cancelled, 4);
  assert.equal(f.store.stats.pulled, 0, '違うと分かった中身は流さない');
  f.store.objects.delete(doc.location);
  assert.equal((await f.get(doc.id, {range: 'bytes=0-99'})).status, 404);
});

test('FR-CORE-DATA-073 置き場が SHA-256 を持たない大きい原本は、Range を送っても部分を返さず 200 の全体を流しながら照らし、違えば最後まで渡さない', async (t) => {
  const f = await setup(t);
  const kept = await f.place({r2Sha: false});
  const asked = await f.get(kept.id, {range: 'bytes=10-19'});
  assert.equal(asked.status, 200, '部分は照らせないので全体を返す');
  assert.equal(asked.headers.get('accept-ranges'), 'none');
  assert.equal(asked.headers.get('content-range'), null);
  assert.equal(hex(new Uint8Array(await asked.arrayBuffer())), kept.sha256);
  assert.deepEqual(f.store.calls.slice(-2).map((call) => call.range), [{offset: 10, length: 10}, null]);
  assert.equal(f.store.stats.cancelled, 1, '読みかけの範囲は手放す');
  const whole = await f.get(kept.id);
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('accept-ranges'), 'none');
  assert.equal(hex(new Uint8Array(await whole.arrayBuffer())), kept.sha256);

  // 中身が違えば（大きさは同じ。ドライブの同期で同じキーが書き換わったなど）、流れが最後まで届かずに止まる
  const swapped = await f.place({r2Sha: false});
  f.store.objects.set(swapped.location, {...f.store.objects.get(swapped.location), bytes: fakeBytes(BIG, 77)});
  const broken = await f.get(swapped.id);
  assert.equal(broken.status, 200, '見出しは流し始める前に送る');
  await assert.rejects(broken.arrayBuffer(), '違う中身を最後まで渡さない');
  assert.equal(f.store.stats.wholeReads, 0);
});

test('FR-CORE-DATA-073 境目の1つ外（16,777,217 B）は流す経路に入り、全部を読む口を使わない', async (t) => {
  const f = await setup(t);
  const doc = await f.place({size: WHOLE_READ_MAX_BYTES + 1, name: '架空の境目の外.webm'});
  const part = await f.get(doc.id, {range: 'bytes=0-9'});
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 0-9/${WHOLE_READ_MAX_BYTES + 1}`);
  assert.deepEqual(f.store.calls, [{key: doc.location, range: {offset: 0, length: 10}}]);
  assert.equal(f.store.stats.wholeReads, 0);
});

test('FR-CORE-DATA-073 境目以下でも、置き場の大きさが記録と違えば中身を読まずに 409（記録が小さく実体が大きい原本でメモリを使い切らない）', async (t) => {
  const f = await setup(t);
  const small = await f.place({size: 1000, name: '架空の小さい.webm'});
  f.store.objects.set(small.location, {...f.store.objects.get(small.location), size: 1000 + 64 * 1024 * 1024});
  assert.equal((await f.get(small.id)).status, 409);
  const edge = await f.place({size: WHOLE_READ_MAX_BYTES, name: '架空の境目.webm'});
  f.store.objects.set(edge.location, {...f.store.objects.get(edge.location), size: WHOLE_READ_MAX_BYTES + 1});
  assert.equal((await f.get(edge.id, {range: 'bytes=0-9'})).status, 409, '境目ちょうどで大きさが違えば 409');
  assert.equal(f.store.stats.wholeReads, 0, '全部を読む口を呼ばない');
  assert.equal(f.store.stats.cancelled, 2, '読みかけを手放す');
});

test('FR-CORE-DATA-073 HEAD で大きい原本を開くと見出しだけを返し、置き場の読みを手放す', async (t) => {
  const f = await setup(t);
  const doc = await f.place();
  const head = await f.app.request(`/api/source-documents/${doc.id}/content`, {method: 'HEAD', headers: {cookie: f.admin}});
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(BIG));
  assert.equal(head.headers.get('accept-ranges'), 'bytes');
  assert.equal(await head.text(), '');
  assert.equal(f.store.stats.cancelled, 1);
  assert.equal(f.store.stats.pulled, 0, '中身は流さない');
});

test('FR-CORE-DATA-073 境目ちょうどの原本は今までどおり全部を読んで SHA-256 を照らし、Range はそのあとで範囲を切り出す。照らして違えば Range でも 409', async (t) => {
  const f = await setup(t);
  const doc = await f.place({size: WHOLE_READ_MAX_BYTES, name: '架空の境目.webm'});
  const part = await f.get(doc.id, {range: 'bytes=5-14'});
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 5-14/${WHOLE_READ_MAX_BYTES}`);
  assert.deepEqual(new Uint8Array(await part.arrayBuffer()), doc.bytes.slice(5, 15));
  assert.equal(f.store.stats.wholeReads, 1, '境目ちょうどは全部を読む');
  assert.deepEqual(f.store.calls.at(-1), {key: doc.location, range: null});
  const outside = await f.get(doc.id, {range: `bytes=${WHOLE_READ_MAX_BYTES}-`});
  assert.equal(outside.status, 416);
  assert.equal(outside.headers.get('content-range'), `bytes */${WHOLE_READ_MAX_BYTES}`);
  const ignored = await f.get(doc.id, {range: 'bytes=5-14', 'if-range': '"x"'});
  assert.equal(ignored.status, 200, 'If-Range は扱わないので全体');
  const stored = f.store.objects.get(doc.location);
  const changed = stored.bytes.slice();
  changed[0] ^= 1;
  f.store.objects.set(doc.location, {...stored, bytes: changed});
  assert.equal((await f.get(doc.id, {range: 'bytes=5-14'})).status, 409, '範囲の外が書き換わっていても返さない');
});

test('FR-CORE-DATA-073 FR-CORE-DATA-068 流す経路でも、デモの組織の断り・current/ の外のキー・権限・別の組織は置き場を読まずに断る', async (t) => {
  const refusal = 'デモの組織からは業務データの置き場を使えません。本番の組織に切り替えてください';
  const refused = await setup(t, {businessDataRefusal: refusal});
  const demo = await refused.place();
  const answer = await refused.get(demo.id, {range: 'bytes=0-99'});
  assert.equal(answer.status, 403);
  assert.equal((await answer.json()).error, refusal);
  assert.equal(refused.store.calls.length, 0);

  const f = await setup(t);
  const outsideKey = await f.place({key: 'archive/架空/本編.webm'});
  assert.equal((await f.get(outsideKey.id, {range: 'bytes=0-99'})).status, 400);
  const doc = await f.place();
  const production = await login(f.app, 'production@openingnight.invalid');
  assert.equal((await f.get(doc.id, {range: 'bytes=0-99'}, production)).status, 403);
  const outsider = await login(f.app, 'outsider@other.invalid');
  assert.notEqual((await f.get(doc.id, {range: 'bytes=0-99'}, outsider)).status, 206);
  assert.equal(f.store.calls.length, 0, '断った要求は置き場を読まない');
});

test('FR-CORE-DATA-073 企画の受け口も、結び付いた大きい原本を流して Range に応え、結び付いていない案件からは読めない', async (t) => {
  const f = await setup(t);
  const doc = await f.place({name: '架空の企画の映像.webm'});
  const json = (path, payload) => f.app.request(`/api${path}`, {method: 'POST', headers: {cookie: f.admin, 'content-type': 'application/json'}, body: JSON.stringify(payload)}).then((r) => r.json());
  const {id: project} = await json('/planning/kikaku/projects', {code: 'KK-STREAM', title: '架空の企画'});
  const {id: other} = await json('/planning/kikaku/projects', {code: 'KK-STREAM2', title: '架空の別の企画'});
  const linked = await f.app.request(`/api/planning/kikaku/${project}/documents/link`, {method: 'POST', headers: {cookie: f.admin, 'content-type': 'application/json'}, body: JSON.stringify({documentId: doc.id, kind: 'deck'})});
  assert.equal(linked.status, 201);
  const part = await f.get(doc.id, {range: 'bytes=100-199'}, f.admin, `/api/planning/kikaku/${project}/documents/${doc.id}/content`);
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 100-199/${BIG}`);
  assert.deepEqual(new Uint8Array(await part.arrayBuffer()), doc.bytes.slice(100, 200));
  assert.equal((await f.get(doc.id, {range: 'bytes=100-199'}, f.admin, `/api/planning/kikaku/${other}/documents/${doc.id}/content`)).status, 403);
  assert.equal(f.store.stats.wholeReads, 0);
});

test('FR-CORE-DATA-073 置き場の口は範囲を R2 の get へそのまま渡し、手元のフォルダは範囲だけを流して R2 と同じ形（大きさ・置いた時刻・SHA-256）を返す', async (t) => {
  const seen = [];
  const bucket = {get: async (...args) => { seen.push(args); return null; }};
  const {readBusinessObject} = businessDataPorts(bucket);
  await readBusinessObject('current/a.webm');
  await readBusinessObject('current/a.webm', {range: {offset: 5, length: 10}});
  assert.deepEqual(seen, [['current/a.webm'], ['current/a.webm', {range: {offset: 5, length: 10}}]]);

  const dir = await mkdtemp(join(tmpdir(), 'on-stream-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const bytes = fakeBytes(300000, 5);
  await mkdir(join(dir, 'current', '架空'), {recursive: true});
  await writeFile(join(dir, 'current', '架空', '本編.webm'), bytes);
  const placedAt = new Date('2026-11-20T00:00:00Z');
  await utimes(join(dir, 'current', '架空', '本編.webm'), placedAt, placedAt);
  const local = localBusinessDataPorts(dir);
  const object = await local.readBusinessObject('current/架空/本編.webm', {range: {offset: 1000, length: 50}});
  assert.equal(object.size, bytes.length, 'size は全体の大きさ');
  assert.equal(object.uploaded.getTime(), placedAt.getTime());
  assert.equal(checksumHex(object.checksums.sha256), hex(bytes));
  assert.deepEqual(new Uint8Array(await new Response(object.body).arrayBuffer()), bytes.slice(1000, 1050));
  assert.equal(await local.readBusinessObject('current/架空/無い.webm'), null);
});
