// ロケ地の下の地点と写真（移行 20261126T1945。会社ルートの plans/2026-11-23-location-scout.md の手順3）。
// 制作の保存（PUT /api/production/:workId）で地点を入れて GET /api/production で読み戻す・送らない保存と日々スケの取り込みで消えない・
// 写真を上げて地点に結ぶ・外す・見る・権限・入力の拒否と DB の制約を、SQLite と PostgreSQL の両方で確かめる（ON_TEST_DB）。地点・リンク・写真は架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {foreignKeyViolations, openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {registerSourceDocument} from '../src/source-documents/source-documents-store.mjs';
import {createClient, importCallSheets} from '../scripts/import-call-sheets.mjs';

async function login(app, email) {
  const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}
async function request(app, cookie, path, method = 'GET', payload, headers = {}) {
  const response = await app.request(`/api${path}`, {method, headers: {cookie, ...(payload ? {'content-type': 'application/json'} : {}), ...headers}, body: payload ? JSON.stringify(payload) : undefined});
  return {status: response.status, data: await response.json()};
}
const empty = () => ({characters: [], locations: [], sceneDetails: [], appearances: [], looks: [], sceneLooks: [], daySlots: [], calls: []});
// リンクから座標を読める地点と、読めない地点（短いリンク）
const A = {key: 'corner', name: '架空商店街の角', mapUrl: 'https://www.google.com/maps/@35.6812362,139.7671248,17z', note: '夕方は逆光'};
const B = {key: 'rear', name: '架空ビル 裏口', mapUrl: 'https://maps.app.goo.gl/AbCdEfGhIjKlMnOp9'};
const loc = (key, name, points) => ({key, name, ...(points === undefined ? {} : {points})});
const view = (points) => points.map(({key, name, lat, lng, mapUrl, note}) => ({key, name, lat, lng, mapUrl, note}));
// 中身は JPEG の印（FF D8 FF）のあとに架空の文字（受け口は先頭のバイトで形式を確かめる）
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const photo = (text, patch = {}) => ({locationKey: 'here', pointKey: 'corner', fileName: `${text}.jpg`, mimeType: 'image/jpeg', base64: Buffer.concat([JPEG, Buffer.from(`架空の写真 ${text}`)]).toString('base64'), ...patch});

async function setup(t, email = 'production@openingnight.invalid') {
  const db = await openTestDb({t}), app = createApp({db, mode: 'local'});
  const cookie = await login(app, email);
  let version = 0;
  const save = async (graph) => {
    const r = await request(app, cookie, '/production/1', 'PUT', graph, {'If-Match': String(version)});
    if (r.status === 200) version = r.data.version;
    return r;
  };
  const read = async () => (await request(app, cookie, '/production?workId=1')).data;
  const pointsOf = async (key) => (await read()).locations.find((l) => l.key === key)?.points;
  // 写真を足す・外すは制作の版を進める（応答の version を追う。画面も同じく保存済みの版を進める）
  const track = (r) => { if (r.status < 300 && Number.isSafeInteger(r.data.version)) version = r.data.version; return r; };
  const addPhoto = async (body) => track(await request(app, cookie, '/production/1/location-points/photos', 'POST', body));
  const removePhoto = async (documentId, locationKey, pointKey) => track(await request(app, cookie, `/production/1/location-points/photos/${documentId}?${new URLSearchParams({locationKey, pointKey})}`, 'DELETE'));
  return {db, app, cookie, save, read, pointsOf, addPhoto, removePhoto, version: () => version};
}

test('地点2件（リンクから座標を読めるものと読めないもの）を保存して読み戻せる', async (t) => {
  const {db, save, read} = await setup(t);
  const saved = await save({...empty(), locations: [loc('here', '架空ロケ地', [A, B])]});
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const here = (await read()).locations.find((l) => l.key === 'here');
  assert.deepEqual(view(here.points), [
    {key: 'corner', name: A.name, lat: 35.681236, lng: 139.767125, mapUrl: A.mapUrl, note: A.note},
    {key: 'rear', name: B.name, lat: null, lng: null, mapUrl: B.mapUrl, note: null},
  ]);
  assert.deepEqual(here.points.map((p) => [p.no, p.photos]), [[1, []], [2, []]]);
  assert.deepEqual(here.parkings, [], '駐車場はそのまま');
  const rows = await db.all('SELECT point_key,lat_e6,lng_e6 FROM production_location_points WHERE org_id=1 AND work_id=1 ORDER BY point_no');
  assert.deepEqual(rows.map((r) => [r.point_key, r.lat_e6 == null ? null : Number(r.lat_e6), r.lng_e6 == null ? null : Number(r.lng_e6)]),
    [['corner', 35681236, 139767125], ['rear', null, null]], '座標は100万倍の整数で持つ');
});

test('https:// で始まらないリンク・地点名なし・緯度だけ・51件は 422 で止め、何も書かない', async (t) => {
  const {save, pointsOf, version} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [A])]})).status, 200);
  const before = version();
  const reject = async (points, why) => {
    const r = await save({...empty(), locations: [loc('here', '架空ロケ地', points)]});
    assert.equal(r.status, 422, `${why}: ${JSON.stringify(r.data)}`);
  };
  for (const mapUrl of ['http://www.google.com/maps/@35,139,17z', 'javascript:alert(1)', 'https://', `https://example.invalid/${'a'.repeat(2000)}`]) await reject([{...A, mapUrl}], mapUrl.slice(0, 40));
  await reject([{...A, name: ''}], '地点名が空');
  await reject([{...A, lat: 35.5}], '緯度だけ');
  await reject([{...A, lat: 95, lng: 139}], '緯度が範囲外');
  await reject(Array.from({length: 51}, (_, n) => ({name: `架空地点${n}`})), '51件');
  await reject({name: '架空'}, '並びでない');
  assert.equal(version(), before, '版は進まない');
  assert.deepEqual(view(await pointsOf('here')).map((p) => p.key), ['corner'], '断った保存は今の地点を変えない');
});

test('写真を上げて地点に結ぶと読み戻しに出て、中身を見られ、外すと消える（原本は残る）', async (t) => {
  const {db, app, cookie, save, pointsOf, addPhoto} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [A, B])]})).status, 200);
  const first = await addPhoto(photo('一枚目'));
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal(first.data.photoNo, 1);
  const second = await addPhoto(photo('二枚目'));
  assert.equal(second.data.photoNo, 2);
  const corner = (await pointsOf('here')).find((p) => p.key === 'corner');
  assert.deepEqual(corner.photos, [{documentId: first.data.documentId, no: 1, fileName: '一枚目.jpg'}, {documentId: second.data.documentId, no: 2, fileName: '二枚目.jpg'}]);
  const document = await db.get('SELECT kind,storage FROM source_documents WHERE org_id=1 AND id=?', [first.data.documentId]);
  assert.deepEqual([document.kind, document.storage], ['image', 'inline'], '写真は共通の原本の表に置く');
  const shown = await request(app, cookie, `/production/1/location-points/photos/${first.data.documentId}`);
  assert.equal(shown.status, 200);
  assert.equal(Buffer.from(shown.data.base64, 'base64').subarray(3).toString(), '架空の写真 一枚目');
  assert.equal(shown.data.mimeType, 'image/jpeg');
  assert.equal((await addPhoto(photo('一枚目'))).status, 409, '同じ写真を同じ地点に2回は結べない');
  const removed = await request(app, cookie, `/production/1/location-points/photos/${first.data.documentId}?locationKey=here&pointKey=corner`, 'DELETE');
  assert.equal(removed.status, 200);
  assert.deepEqual((await pointsOf('here')).find((p) => p.key === 'corner').photos.map((p) => p.documentId), [second.data.documentId]);
  assert.equal((await request(app, cookie, `/production/1/location-points/photos/${first.data.documentId}?locationKey=here&pointKey=corner`, 'DELETE')).status, 404);
  assert.equal((await request(app, cookie, `/production/1/location-points/photos/${first.data.documentId}`)).status, 404, '外した写真はこの作品から見えない');
  assert.equal((await db.get('SELECT COUNT(*) n FROM source_documents WHERE org_id=1 AND id=?', [first.data.documentId])).n, 1, '原本は消えない');
});

test('写真の誤り: 保存していない地点・PDF・壊れた中身・別の作品の原本は止める', async (t) => {
  const {app, cookie, save, addPhoto} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [A])]})).status, 200);
  assert.equal((await addPhoto(photo('x', {pointKey: 'nope'}))).status, 404);
  assert.equal((await addPhoto(photo('x', {locationKey: 'nope'}))).status, 404);
  assert.equal((await addPhoto(photo('x', {mimeType: 'application/pdf'}))).status, 400);
  assert.equal((await addPhoto(photo('x', {base64: '***'}))).status, 400);
  assert.equal((await request(app, cookie, '/production/abc/location-points/photos', 'POST', photo('x'))).status, 400);
  assert.equal((await addPhoto(photo('x', {mimeType: 'image/png'}))).status, 400, 'PNG と申告して中身が JPEG なら止める');
  assert.equal((await addPhoto({...photo('x'), base64: Buffer.from('架空の写真 印なし').toString('base64')})).status, 400, '画像の印の無い中身は止める');
  // 結んでいない原本の ID は見せない（別の業務の原本を地点の受け口から読ませない）
  assert.equal((await request(app, cookie, '/production/1/location-points/photos/999999')).status, 404);
});

test('写真の中身が、組織に既にある写真でない原本（契約書など）と同じなら地点に結ばず、その原本の有無も ID も返さない。応答に duplicate を載せない', async (t) => {
  const {db, app, cookie, save, addPhoto, pointsOf} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [A])]})).status, 200);
  const secret = Buffer.concat([JPEG, Buffer.from('架空の契約書の写し')]);
  const contract = await registerSourceDocument(db, {orgId: 1, userId: 1, kind: 'contract', fileName: '架空の契約書.jpg', mediaType: 'image/jpeg', receivedOn: '2026-11-24', bytes: new Uint8Array(secret)});
  const r = await addPhoto({...photo('x'), base64: secret.toString('base64')});
  assert.equal(r.status, 400, JSON.stringify(r.data));
  assert.equal(r.data.error, '写真を受け取れませんでした。別の写真を選んでください');
  assert.equal(JSON.stringify(r.data).includes(String(contract.id)), false, '原本の ID を返さない');
  assert.deepEqual((await pointsOf('here'))[0].photos, []);
  assert.equal((await request(app, cookie, `/production/1/location-points/photos/${contract.id}`)).status, 404);
  const ok = await addPhoto(photo('ふつう'));
  assert.equal(ok.status, 201);
  assert.equal(Object.hasOwn(ok.data, 'duplicate'), false);
});

test('地点や駐車場を送らない保存・並べ替え・ほかの欄の直しでは写真が残り、地点を外すと写真の結び付きも消える', async (t) => {
  const {db, save, read, pointsOf, addPhoto} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [A, B])]})).status, 200);
  const added = await addPhoto(photo('残る'));
  assert.equal(added.status, 201);
  // 地点を知らない画面の保存（points の無いロケ地）
  assert.equal((await save({...empty(), locations: [{...loc('here', '架空ロケ地'), note: '直した'}]})).status, 200);
  assert.deepEqual((await pointsOf('here')).map((p) => [p.key, p.photos.length]), [['corner', 1], ['rear', 0]]);
  // 読み戻した形をそのまま送り返す・並べ替える
  const points = (await read()).locations.find((l) => l.key === 'here').points;
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [points[1], points[0]])]})).status, 200);
  assert.deepEqual((await pointsOf('here')).map((p) => [p.key, p.no, p.photos.map((x) => x.documentId)]), [['rear', 1, []], ['corner', 2, [added.data.documentId]]]);
  // 写真のある地点を外す
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [B])]})).status, 200);
  assert.equal((await db.get('SELECT COUNT(*) n FROM production_location_point_photos WHERE org_id=1 AND work_id=1')).n, 0);
  // 同じ識別子で地点を足し直しても、前の写真は戻らない
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [B, A])]})).status, 200);
  assert.deepEqual((await pointsOf('here')).find((p) => p.key === 'corner').photos, []);
  // [] を送ると0件
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [])]})).status, 200);
  assert.deepEqual(await pointsOf('here'), []);
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('読んだあとに写真が足された保存は 409 で止め、足した写真を消さない', async (t) => {
  const {db, app, cookie, save, addPhoto, version} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [A])]})).status, 200);
  // 保存の受け口が写真を読んだあと・batch の前に、別の要求が写真を足した形を、batch の手前で足して再現する
  const batch = db.batch.bind(db);
  let injected = false;
  db.batch = async (statements) => {
    if (!injected && statements.some((s) => /DELETE FROM production_location_point_photos WHERE org_id=\? AND work_id=\?$/.test(s.sql))) {
      injected = true;
      const r = await addPhoto(photo('割り込み'));
      assert.equal(r.status, 201);
    }
    return batch(statements);
  };
  const r = await request(app, cookie, '/production/1', 'PUT', {...empty(), locations: [loc('here', '架空ロケ地', [A])]}, {'If-Match': String(version())});
  db.batch = batch;
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal((await db.get('SELECT COUNT(*) n FROM production_location_point_photos WHERE org_id=1 AND work_id=1')).n, 1);
});

test('写真を足す・外す・見るのは制作のデータと同じ人だけ。別の組織の人は有無を見せず 403', async (t) => {
  const {app, save} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [A])]})).status, 200);
  const outsider = await login(app, 'outsider@other.invalid');
  const posted = await request(app, outsider, '/production/1/location-points/photos', 'POST', photo('x'));
  assert.equal(posted.status, 403, JSON.stringify(posted.data));
  assert.equal((await request(app, outsider, '/production/1/location-points/photos/1?locationKey=here&pointKey=corner', 'DELETE')).status, 403);
  assert.equal((await request(app, outsider, '/production/1/location-points/photos/1')).status, 403);
});

test('日々スケを取り込み直しても、ロケ地に入れてあった地点と写真は残る', async (t) => {
  const db = await openTestDb({t}), app = createApp({db, mode: 'local'});
  const source = JSON.parse(await readFile(new URL('../demo-fixtures/call-sheets/call-sheets-demo.json', import.meta.url), 'utf8'));
  const readPdf = async (name) => new TextEncoder().encode(`%PDF-1.4 架空 ${name}`);
  const cookie = await login(app, 'admin@openingnight.invalid');
  const call = createClient({app, cookie});
  const first = await importCallSheets(call, {...source, sheets: [source.sheets[0]]}, {readPdf});
  let production = await call('GET', `/production?workId=${first.workId}`);
  const locations = production.locations.map((l) => (l.key === 'park' ? {...l, points: [A]} : l));
  await call('PUT', `/production/${first.workId}`, {characters: production.characters, locations, sceneDetails: production.sceneDetails, appearances: production.appearances,
    looks: production.looks, sceneLooks: production.sceneLooks, daySlots: production.daySlots, calls: production.calls}, {'if-match': String(production.version)});
  const added = await request(app, cookie, `/production/${first.workId}/location-points/photos`, 'POST', photo('日々スケ', {locationKey: 'park'}));
  assert.equal(added.status, 201, JSON.stringify(added.data));

  const result = await importCallSheets(call, source, {readPdf});
  assert.equal(result.applied.length, source.sheets.length - 1);
  production = await call('GET', `/production?workId=${first.workId}`);
  const park = production.locations.find((l) => l.key === 'park');
  assert.deepEqual(park.points.map((p) => [p.key, p.photos.map((x) => x.documentId)]), [['corner', [added.data.documentId]]]);
});

// 画面と受け口を通らない書き込みでも破れない約束は DB の制約が守る
test('DB はロケ地の無い地点・緯度だけ・範囲外・https でないリンク・地点の無い写真・別の組織の原本を断り、ロケ地を消すと地点と写真も消える', async (t) => {
  const db = await openTestDb({t});
  await db.run("INSERT INTO production_locations(org_id,work_id,key,name) VALUES(1,1,'here','架空ロケ地')");
  const insert = (values) => db.run('INSERT INTO production_location_points(org_id,work_id,location_key,point_key,point_no,name,lat_e6,lng_e6,map_url,note) VALUES(?,?,?,?,?,?,?,?,?,?)', values);
  await assert.rejects(insert([1, 1, 'missing', 'a', 1, '架空', null, null, null, null]), (e) => e.dbError?.kind === 'foreign_key');
  await assert.rejects(insert([1, 1, 'here', 'a', 1, '架空', 35000000, null, null, null]), (e) => e.dbError?.kind === 'check', '緯度だけ');
  await assert.rejects(insert([1, 1, 'here', 'a', 1, '架空', 90000001, 0, null, null]), (e) => e.dbError?.kind === 'check', '緯度の範囲外');
  await assert.rejects(insert([1, 1, 'here', 'a', 1, '架空', 0, -180000001, null, null]), (e) => e.dbError?.kind === 'check', '経度の範囲外');
  await assert.rejects(insert([1, 1, 'here', 'a', 1, '架空', null, null, 'http://example.invalid/', null]), (e) => e.dbError?.kind === 'check');
  await assert.rejects(insert([1, 1, 'here', 'a', 0, '架空', null, null, null, null]), (e) => e.dbError?.kind === 'check');
  await assert.rejects(insert([1, 1, 'here', 'a', 1, ' ', null, null, null, null]), (e) => e.dbError?.kind === 'check');
  assert.equal((await insert([1, 1, 'here', 'a', 1, '架空', 90000000, -180000000, 'https://www.google.com/maps/@90,-180,17z', null])).changes, 1, '境界ちょうどは通る');
  await assert.rejects(insert([1, 1, 'here', 'b', 1, '架空2', null, null, null, null]), (e) => e.dbError?.kind === 'unique', '同じロケ地に同じ番号は2つ持てない');
  const doc = await db.get("INSERT INTO source_documents(org_id,kind,file_name,media_type,byte_length,sha256,storage,content_base64,received_on,received_by) VALUES(1,'image','架空.jpg','image/jpeg',3,?,'inline','QUJD','2026-11-24',1) RETURNING id", ['a'.repeat(64)]);
  const photoInsert = (values) => db.run('INSERT INTO production_location_point_photos(org_id,work_id,location_key,point_key,photo_no,document_id,created_by) VALUES(?,?,?,?,?,?,?)', values);
  await assert.rejects(photoInsert([1, 1, 'here', 'missing', 1, doc.id, 1]), (e) => e.dbError?.kind === 'foreign_key', '地点の無い写真');
  await assert.rejects(photoInsert([1, 1, 'here', 'a', 1, 999999, 1]), (e) => e.dbError?.kind === 'foreign_key', '原本の無い写真');
  assert.equal((await photoInsert([1, 1, 'here', 'a', 1, doc.id, 1])).changes, 1);
  await assert.rejects(photoInsert([1, 1, 'here', 'a', 2, doc.id, 1]), (e) => e.dbError?.kind === 'unique', '同じ地点に同じ原本は2つ結べない');
  await db.run("DELETE FROM production_locations WHERE org_id=1 AND work_id=1 AND key='here'");
  assert.equal((await db.get('SELECT COUNT(*) n FROM production_location_points')).n, 0);
  assert.equal((await db.get('SELECT COUNT(*) n FROM production_location_point_photos')).n, 0);
  assert.equal((await db.get('SELECT COUNT(*) n FROM source_documents WHERE id=?', [doc.id])).n, 1);
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('ふつうの大きさの写真（1MB を超える JPEG）を受け口が受け取る（本文の上限 512KB で断らない）', async (t) => {
  const {save, addPhoto} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [A])]})).status, 200);
  const big = Buffer.concat([JPEG, Buffer.alloc(1_200_000, 7)]);
  const response = await addPhoto(photo('大きい', {base64: big.toString('base64')}));
  assert.equal(response.status, 201, JSON.stringify(response.data));
  const tooBig = Buffer.concat([JPEG, Buffer.alloc(6_000_001, 7)]);
  assert.equal((await addPhoto(photo('大きすぎ', {base64: tooBig.toString('base64')}))).status, 400, '6MB を超えたら止める');
});

test('識別子の無い新しい地点に、保存済みの地点の識別子を振らない（消した地点の写真が付かない）', async (t) => {
  const {save, pointsOf, addPhoto} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [{name: '架空1'}, {name: '架空2'}, {name: '架空3'}])]})).status, 200);
  assert.deepEqual((await pointsOf('here')).map((p) => p.key), ['p1', 'p2', 'p3']);
  const added = await addPhoto(photo('p3の写真', {pointKey: 'p3'}));
  assert.equal(added.status, 201, JSON.stringify(added.data));
  // p3 を消し、識別子の無い新しい地点を足す
  const saved = await save({...empty(), locations: [loc('here', '架空ロケ地', [{key: 'p1', name: '架空1'}, {key: 'p2', name: '架空2'}, {name: '新規'}])]});
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const points = await pointsOf('here');
  assert.notEqual(points[2].key, 'p3', '消した地点の識別子を使い回している');
  assert.deepEqual(points.map((p) => [p.name, p.photos.length]), [['架空1', 0], ['架空2', 0], ['新規', 0]]);
});

test('読んだあとに写真が別の地点へ移された（件数と原本の ID の和が同じ）保存も 409 で止め、移した結び付きを戻さない', async (t) => {
  const {db, app, cookie, save, addPhoto, removePhoto, version} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [A, B])]})).status, 200);
  const added = await addPhoto(photo('移す'));
  assert.equal(added.status, 201);
  const before = version();
  const batch = db.batch.bind(db);
  let injected = false;
  db.batch = async (statements) => {
    if (!injected && statements.some((s) => /DELETE FROM production_location_point_photos WHERE org_id=\? AND work_id=\?$/.test(s.sql))) {
      injected = true;
      assert.equal((await removePhoto(added.data.documentId, 'here', 'corner')).status, 200);
      assert.equal((await addPhoto(photo('移す', {pointKey: 'rear'}))).status, 201);
    }
    return batch(statements);
  };
  const r = await request(app, cookie, '/production/1', 'PUT', {...empty(), locations: [loc('here', '架空ロケ地', [A, B])]}, {'If-Match': String(before)});
  db.batch = batch;
  assert.equal(r.status, 409, JSON.stringify(r.data));
  const links = await db.all('SELECT point_key,document_id FROM production_location_point_photos WHERE org_id=1 AND work_id=1');
  assert.deepEqual(links.map((l) => [l.point_key, Number(l.document_id)]), [['rear', added.data.documentId]]);
});

test('座標を消して保存した地点は、リンクがあっても座標を空のまま持つ（座標の欄を送らないときだけリンクから読む）', async (t) => {
  const {save, pointsOf} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [A])]})).status, 200);
  assert.deepEqual((await pointsOf('here')).map((p) => [p.lat, p.lng]), [[35.681236, 139.767125]], '座標の欄が無ければリンクから読む');
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [{...A, lat: null, lng: null}])]})).status, 200);
  assert.deepEqual((await pointsOf('here')).map((p) => [p.lat, p.lng, p.mapUrl]), [[null, null, A.mapUrl]]);
  // 読み戻した形（座標が null）を送り返しても空のまま
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', await pointsOf('here'))]})).status, 200);
  assert.deepEqual((await pointsOf('here')).map((p) => [p.lat, p.lng]), [[null, null]]);
});

test('写真を結ぶ直前に地点が消された（保存と重なった）ときは 500 でなく 404 を返す', async (t) => {
  const {db, save, addPhoto} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [A])]})).status, 200);
  const batch = db.batch.bind(db);
  db.batch = async (statements) => {
    if (statements.some((s) => /^INSERT INTO production_location_point_photos\(org_id,work_id,location_key,point_key,photo_no,document_id,created_by\)/.test(s.sql)))
      await db.run("DELETE FROM production_location_points WHERE org_id=1 AND work_id=1 AND location_key='here' AND point_key='corner'");
    return batch(statements);
  };
  const r = await addPhoto(photo('消えた地点'));
  db.batch = batch;
  assert.equal(r.status, 404, JSON.stringify(r.data));
  assert.match(r.data.error, /地点/);
});

test('同じ中身の写真が先に SVG の形式で記録されていても、写真を返す mimeType は元の形式にせず application/octet-stream に倒す（FR-CORE-DATA-069）', async (t) => {
  const {db, app, cookie, save, addPhoto} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [A])]})).status, 200);
  const bytes = Buffer.concat([JPEG, Buffer.from('架空の写真 形式の記録')]);
  await registerSourceDocument(db, {orgId: 1, userId: 1, kind: 'image', fileName: '架空.svg', mediaType: 'image/svg+xml', receivedOn: '2026-11-24', bytes: new Uint8Array(bytes)});
  const added = await addPhoto({...photo('x'), base64: bytes.toString('base64')});
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const shown = await request(app, cookie, `/production/1/location-points/photos/${added.data.documentId}`);
  assert.equal(shown.status, 200);
  assert.equal(shown.data.mimeType, 'application/octet-stream');
  assert.equal(shown.data.base64, bytes.toString('base64'), '中身のバイト列は変えない');
  const normal = await addPhoto(photo('ふつう'));
  assert.equal((await request(app, cookie, `/production/1/location-points/photos/${normal.data.documentId}`)).data.mimeType, 'image/jpeg');
});

test('写真を足す本文の知らない欄（打ち間違いの caption）は 400 で、欄の名前と受け付ける欄を返し、写真の結び付きも原本も書かない', async (t) => {
  const {db, save, addPhoto} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [A, B])]})).status, 200);
  const before = Number((await db.get('SELECT COUNT(*) AS n FROM source_documents WHERE org_id=1')).n);
  const r = await addPhoto(photo('一枚目', {caption: '架空の説明'}));
  assert.equal(r.status, 400, JSON.stringify(r.data));
  assert.deepEqual(r.data.details.map((e) => [e.field, e.allowed]), [['caption', ['locationKey', 'pointKey', 'fileName', 'mimeType', 'base64']]]);
  assert.match(r.data.error, /caption/);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM production_location_point_photos WHERE org_id=1')).n), 0);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM source_documents WHERE org_id=1')).n), before);
});
