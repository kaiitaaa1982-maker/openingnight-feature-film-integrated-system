// 撮影日の詳細に出すロケ地の受け口（会社ルートの plans/2026-11-23-location-scout.md の手順7）。
// 撮影日を開くと、その日に使うロケ地ごとに配置図・その日の部屋割り・地点と写真・駐車場・喫煙・その日の道路使用が1回で返ること、
// ロケ地の数によらず DB を読む回数が同じこと（ロケ地ごとに回さない）、見られるのは制作のデータを読める人だけであることを、
// SQLite と PostgreSQL の両方で確かめる（ON_TEST_DB）。名前・住所・日付は架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';

async function login(app, email) {
  const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}
const sender = (app, cookie) => async (path, method = 'GET', payload, headers = {}) => {
  const response = await app.request(`/api${path}`, {method, headers: {cookie, ...(payload ? {'content-type': 'application/json'} : {}), ...headers}, body: payload ? JSON.stringify(payload) : undefined});
  return {status: response.status, data: await response.json()};
};
const DAY = 821, OTHER_DAY = 822;
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const LINE = [{lat: 35.0, lng: 139.0}, {lat: 35.001, lng: 139.0}];
const graph = () => ({
  characters: [{key: 'hana', name: '役 春', actor_name: '架空 花子'}, {key: 'ichi', name: '役 夏', actor_name: '架空 一郎'}, {key: 'goro', name: '役 霧', actor_name: '架空 五郎'}],
  locations: [
    {key: 'studio', name: '架空スタジオ', address: '架空県架空市1-1', parkings: [{name: '架空P', address: '架空県架空市1-3', note: '2台'}],
      points: [{key: 'gate', name: '正門', lat: 35.0, lng: 139.0}, {key: 'back', name: '裏口'}]},
    {key: 'hall', name: '架空公民館', address: '架空県架空市2-2'},
    {key: 'unused', name: '架空倉庫'},
  ],
  // 撮影日 DAY は 931（スタジオ）・932（公民館）・933（スタジオ）、OTHER_DAY は 934（公民館）だけ
  sceneDetails: [{scene_id: 931, location_key: 'studio'}, {scene_id: 932, location_key: 'hall'}, {scene_id: 933, location_key: 'studio'}, {scene_id: 934, location_key: 'hall'}],
  appearances: [{scene_id: 931, character_key: 'hana'}, {scene_id: 933, character_key: 'ichi'}, {scene_id: 932, character_key: 'goro'}, {scene_id: 934, character_key: 'goro'}],
  looks: [], sceneLooks: [], daySlots: [],
  calls: [{day_id: DAY, character_key: 'hana', call_time: '2026-12-05T07:30'}, {day_id: DAY, character_key: 'ichi', call_time: '2026-12-05T08:00'}],
});
const zone = (name, capacity, x, kind = 'green_room') => ({kind, name, x, y: 5000, w: 2000, h: 3000, capacity, equipment: []});

async function setup(t) {
  const db = await openTestDb({t});
  for (const [id, no] of [[931, '1'], [932, '2'], [933, '3'], [934, '4']]) await db.run('INSERT INTO scenes(id,org_id,project_id,work_id,scene_no,synopsis) VALUES(?,1,1,1,?,?)', [id, no, '架空']);
  for (const [id, date] of [[DAY, '2026-12-05'], [OTHER_DAY, '2026-12-06']]) await db.run('INSERT INTO shooting_days(id,org_id,project_id,work_id,shoot_date,unit,label,created_by) VALUES(?,1,1,1,?,?,?,1)', [id, date, 'A班', `${date}の撮影`]);
  await db.run('INSERT INTO day_scene_assignments(org_id,work_id,shooting_day_id,scene_id,sequence_order) VALUES(1,1,?,931,1),(1,1,?,932,2),(1,1,?,933,3),(1,1,?,934,1)', [DAY, DAY, DAY, OTHER_DAY]);
  // DB を読む回数を数える（受け口の読み取りがロケ地の数で増えないことを見る）
  const calls = {n: 0};
  const counted = new Proxy(db, {get(target, name) {
    const value = target[name];
    if (typeof value !== 'function') return value;
    return (...args) => { if (['all', 'get', 'readBatch'].includes(name)) calls.n += 1; return value.apply(target, args); };
  }});
  const app = createApp({db: counted, mode: 'local'});
  const production = sender(app, await login(app, 'production@openingnight.invalid'));
  const saved = await production('/production/1', 'PUT', graph(), {'If-Match': '0'});
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const read = (dayId = DAY) => production(`/production/1/shooting-days/${dayId}/locations`);
  return {db, app, production, read, calls};
}

test('撮影日を開くと、その日に使うロケ地がシーンの順に並び、各ロケ地にその日のシーン・地点と写真・駐車場・配置図・喫煙・その日の部屋割り・その日の道路使用が付く', async (t) => {
  const {production, read} = await setup(t);
  // 地点の写真・配置図（控室2つ・喫煙 有・喫煙所）・格と部屋割り（花子だけ部屋に入れる）
  const photo = await production('/production/1/location-points/photos', 'POST', {locationKey: 'studio', pointKey: 'gate', fileName: '正門.jpg', mimeType: 'image/jpeg',
    base64: Buffer.concat([JPEG, Buffer.from('架空の写真')]).toString('base64')});
  assert.equal(photo.status, 201, JSON.stringify(photo.data));
  assert.equal((await production('/production/1/location-layouts/studio', 'PUT', {smoking: 'yes', wires: [{kind: 'video', points: [[100, 100], [4000, 100]]}],
    zones: [zone('控室A', 1, 0), zone('控室B', 2, 2500), zone('喫煙所', null, 5000, 'smoking')]}, {'If-Match': '0'})).status, 200);
  assert.equal((await production('/production/1/character-tiers', 'PUT', {tiers: [{characterKey: 'hana', tier: 'lead'}, {characterKey: 'ichi', tier: 'supporting'}]}, {'If-Match': '0'})).status, 200);
  const rooms = (await production('/production/1/room-assignments?locationKey=studio')).data;
  const rows = [{characterKey: 'hana', zoneKey: 'z1', rules: 'R1', source: 'auto', reason: null}, {characterKey: 'ichi', zoneKey: null, rules: null, source: 'manual', reason: null}];
  const put = await production(`/production/1/room-assignments/${DAY}/studio`, 'PUT', {rows, productionVersion: rooms.productionVersion}, {'If-Match': '0'});
  assert.equal(put.status, 200, JSON.stringify(put.data));
  // 道路使用: 撮影日の当日・日をまたぐ・別の日・取り下げ
  const ask = (pointKey, startsOn, endsOn) => production('/production/1/road-use-requests', 'POST', {locationKey: 'studio', pointKey, lines: [LINE], startsOn, endsOn, startTime: '9:00', endTime: '12:00'});
  const onDay = await production('/production/1/road-use-requests', 'POST', {locationKey: 'studio', pointKey: 'gate', lines: [LINE], startsOn: '2026-12-05', endsOn: '2026-12-05', startTime: '9:00', endTime: '12:00', vehicles: {use: 'none'}});
  assert.equal(onDay.status, 201, JSON.stringify(onDay.data));
  assert.equal((await ask('back', '2026-12-04', '2026-12-06')).status, 201);
  assert.equal((await ask('gate', '2026-12-06', '2026-12-06')).status, 201);
  const gone = await ask('back', '2026-12-05', '2026-12-05');
  assert.equal((await production(`/production/1/road-use-requests/${gone.data.key}/withdraw`, 'POST', {}, {'If-Match': '1'})).status, 200);

  const {status, data} = await read();
  assert.equal(status, 200, JSON.stringify(data));
  assert.deepEqual(data.day, {id: DAY, date: '2026-12-05', unit: 'A班', label: '2026-12-05の撮影'});
  assert.deepEqual(data.locations.map((l) => [l.key, l.scenes.map((s) => s.sceneNo)]), [['studio', ['1', '3']], ['hall', ['2']]], '使わないロケ地（倉庫）は出ない');
  const [studio, hall] = data.locations;
  assert.deepEqual(studio.points.map((p) => [p.name, p.photos.length]), [['正門', 1], ['裏口', 0]]);
  assert.deepEqual(studio.parkings.map((p) => [p.name, p.note]), [['架空P', '2台']]);
  assert.deepEqual([studio.smoking, studio.layout.zones.map((z) => z.name), studio.layout.wires.map((w) => w.kind)], ['yes', ['控室A', '控室B', '喫煙所'], ['video']]);
  const day = studio.rooms.days[0];
  assert.deepEqual([studio.rooms.days.length, day.dayId, day.people.map((p) => p.key)], [1, DAY, ['hana', 'ichi']], 'その日の分だけで、公民館の五郎は入らない');
  assert.deepEqual([day.assignment.version, day.assignment.confirmedAt, day.alerts], [1, null, 1], '一郎の部屋が決まっていないので要確認1');
  assert.deepEqual(studio.roadUse.map((r) => [r.pointKey, r.startsOn, r.endsOn, r.stateLabel]), [['gate', '2026-12-05', '2026-12-05', '依頼中'], ['back', '2026-12-04', '2026-12-06', '依頼中']],
    '別の日と取り下げは出ない');
  assert.deepEqual(studio.roadUse.map((r) => r.vehicles.use), ['none', 'unverified'], '道路使用の車両も依頼の画面と同じに読む（FR-PROD-SCOUT-018）');
  assert.deepEqual([hall.layout, hall.smoking, hall.roadUse, hall.rooms.days[0].people.map((p) => p.key), hall.rooms.days[0].assignment], [null, 'unverified', [], ['goro'], null]);
  assert.deepEqual(data.unplaced, []);
});

test('DB を読む回数はロケ地の数によらない（ロケ地が2つの日も1つの日も同じ回数）', async (t) => {
  const {read, calls} = await setup(t);
  calls.n = 0;
  assert.equal((await read(DAY)).data.locations.length, 2);
  const two = calls.n;
  calls.n = 0;
  assert.equal((await read(OTHER_DAY)).data.locations.length, 1);
  assert.equal(calls.n, two);
});

test('見られるのは制作のデータを読める人だけ。別の組織は 403、無い撮影日は 404、番号の形が違えば 400', async (t) => {
  const {app, read} = await setup(t);
  const outsider = sender(app, await login(app, 'outsider@other.invalid'));
  const refused = await outsider(`/production/1/shooting-days/${DAY}/locations`);
  assert.deepEqual([refused.status, refused.data.error], [403, '作品への権限がありません']);
  const missing = await read(999999);
  assert.deepEqual([missing.status, missing.data.error], [404, '撮影日がありません']);
  assert.equal((await read('abc')).status, 400);
});

test('道路使用は、撮影日の前から始まり撮影日に終わる依頼を出し、撮影日の前日に終わる依頼は出さない（境界の両側）', async (t) => {
  const {production, read} = await setup(t);
  const ask = (pointKey, startsOn, endsOn) => production('/production/1/road-use-requests', 'POST', {locationKey: 'studio', pointKey, lines: [LINE], startsOn, endsOn, startTime: '9:00', endTime: '12:00'});
  assert.equal((await ask('gate', '2026-12-03', '2026-12-05')).status, 201);
  assert.equal((await ask('back', '2026-12-03', '2026-12-04')).status, 201);
  const studio = (await read()).data.locations.find((l) => l.key === 'studio');
  assert.deepEqual(studio.roadUse.map((r) => [r.pointKey, r.startsOn, r.endsOn]), [['gate', '2026-12-03', '2026-12-05']]);
});

test('読めない配線の行が DB にあっても撮影日の画面は 200 で、その配線だけを外して「配線1を読めない」と知らせる', async (t) => {
  const {db, production, read} = await setup(t);
  assert.equal((await production('/production/1/location-layouts/studio', 'PUT', {smoking: 'unverified', zones: [zone('控室A', 1, 0)],
    wires: [{kind: 'video', points: [[100, 100], [4000, 100]]}, {kind: 'power', points: [[100, 900], [4000, 900]]}]}, {'If-Match': '0'})).status, 200);
  await db.run("UPDATE production_location_wires SET points_json='[[100,100],[4000' WHERE org_id=1 AND work_id=1 AND location_key='studio' AND wire_no=1");
  const {status, data} = await read();
  assert.equal(status, 200, JSON.stringify(data));
  const studio = data.locations.find((l) => l.key === 'studio');
  assert.deepEqual([studio.layout.wires.map((w) => w.no), studio.problems], [[2], ['配線1を読めない']]);
});
