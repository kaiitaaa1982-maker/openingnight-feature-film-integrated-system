// ロケハン香盤の受け口と表（移行 20261126T1946。会社ルートの plans/2026-11-23-location-scout.md の手順4）。
// 足す・読む・版で止める直し・消す・権限・入力の拒否と DB の制約、制作の保存（地点を消して入れ直す）とのかみ合わせを、SQLite と PostgreSQL の両方で確かめる（ON_TEST_DB）。
// 地点・時刻・名前は架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {foreignKeyViolations, openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {D1_INLINE_VALUE_BYTES, D1_MAX_STATEMENTS} from '../src/d1-limits.mjs';
import {createLocationScout} from '../src/production/production-store.mjs';

async function login(app, email) {
  const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}
async function call(app, cookie, path, method = 'GET', payload, headers = {}) {
  const response = await app.request(`/api${path}`, {method, headers: {cookie, ...(payload ? {'content-type': 'application/json'} : {}), ...headers}, body: payload ? JSON.stringify(payload) : undefined});
  return {status: response.status, data: await response.json()};
}
const empty = () => ({characters: [], locations: [], sceneDetails: [], appearances: [], looks: [], sceneLooks: [], daySlots: [], calls: []});
const POINTS = [
  {key: 'corner', name: '架空商店街の角', mapUrl: 'https://www.google.com/maps/@35.6812362,139.7671248,17z'},
  {key: 'rear', name: '架空ビル 裏口'},
  {key: 'park', name: '架空公園 東口', lat: 35.69, lng: 139.70},
];
const location = (points = POINTS, patch = {}) => ({key: 'here', name: '架空ロケ地', ...patch, points});
const stop = (pointKey, patch = {}) => ({locationKey: 'here', pointKey, stayMinutes: 30, travelMinutes: null, travelSource: null, note: null, ...patch});
const scout = (patch = {}) => ({date: '2026-12-03', departTime: '8:30', departPlace: '制作部（架空）', firstTravelMinutes: 30, members: '監督・撮影・制作', note: null,
  stops: [stop('corner', {travelMinutes: 12, travelSource: 'map'}), stop('rear', {stayMinutes: 40, travelMinutes: 15})], ...patch});

async function setup(t, email = 'production@openingnight.invalid') {
  const db = await openTestDb({t}), app = createApp({db, mode: 'local'});
  const cookie = await login(app, email);
  let version = 0;
  const saveProduction = async (graph) => {
    const r = await call(app, cookie, '/production/1', 'PUT', graph, {'If-Match': String(version)});
    if (r.status === 200) version = r.data.version;
    return r;
  };
  const list = async () => (await call(app, cookie, '/production/1/location-scouts')).data.scouts;
  return {db, app, cookie, saveProduction, list,
    create: (body) => call(app, cookie, '/production/1/location-scouts', 'POST', body),
    update: (key, ver, body) => call(app, cookie, `/production/1/location-scouts/${key}`, 'PUT', body, ver == null ? {} : {'If-Match': String(ver)}),
    remove: (key, ver) => call(app, cookie, `/production/1/location-scouts/${key}`, 'DELETE', undefined, ver == null ? {} : {'If-Match': String(ver)})};
}

test('ロケハンを足して読み戻せる（時刻は HH:MM にそろい、最後の地点の移動は持たない。到着の時刻は持たない）', async (t) => {
  const {db, saveProduction, create, list} = await setup(t);
  assert.equal((await saveProduction({...empty(), locations: [location()]})).status, 200);
  const created = await create(scout({stops: [stop('corner', {travelMinutes: 12, travelSource: 'map'}), stop('rear', {stayMinutes: 40, travelMinutes: 15, travelSource: 'manual'})]}));
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.version, 1);
  assert.match(created.data.key, /^[0-9a-f-]{36}$/);
  const [read] = await list();
  assert.deepEqual(read, {key: created.data.key, version: 1, date: '2026-12-03', departTime: '08:30', departPlace: '制作部（架空）', firstTravelMinutes: 30, members: '監督・撮影・制作', note: null,
    stops: [
      {no: 1, locationKey: 'here', pointKey: 'corner', stayMinutes: 30, travelMinutes: 12, travelSource: 'map', note: null},
      {no: 2, locationKey: 'here', pointKey: 'rear', stayMinutes: 40, travelMinutes: null, travelSource: null, note: null},
    ]});
  const columns = (await db.all("SELECT * FROM production_location_scout_stops WHERE org_id=1 AND work_id=1 ORDER BY stop_no"))[0];
  assert.equal(Object.hasOwn(columns, 'arrive_time'), false, '到着の時刻の列は無い');
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('直す・消すは If-Match の版で止める（無ければ 428、古ければ 409、無いロケハンは 404）。直すと版が1つ進み、地点は入れ直す', async (t) => {
  const {saveProduction, create, update, remove, list} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const {data: {key}} = await create(scout());
  assert.equal((await update(key, null, scout())).status, 428);
  const updated = await update(key, 1, scout({members: '監督', stops: [stop('park'), stop('corner')]}));
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal(updated.data.version, 2);
  const [read] = await list();
  assert.deepEqual([read.version, read.members, read.stops.map((s) => [s.no, s.pointKey])], [2, '監督', [[1, 'park'], [2, 'corner']]]);
  const stale = await update(key, 1, scout());
  assert.equal(stale.status, 409);
  assert.equal(stale.data.error, 'ほかの人が先にこのロケハンを直しました。読み直してください');
  assert.equal((await remove(key, 1)).status, 409, '古い版では消せない');
  assert.equal((await update('no-such-scout', 1, scout())).status, 404);
  assert.equal((await remove(key, 2)).status, 200);
  assert.deepEqual(await list(), []);
  assert.equal((await remove(key, 2)).status, 404);
});

test('入力の拒否: 無い地点（保存していない地点・別のロケ地）・分の範囲・30か所を超える・日付は 422 で、何も書かない', async (t) => {
  const {saveProduction, create, list} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const reject = async (body, pattern) => { const r = await create(body); assert.equal(r.status, 422, JSON.stringify(r.data)); assert.match(r.data.error, pattern); };
  await reject(scout({stops: [stop('unsaved')]}), /地点1: 地点がありません/);
  await reject(scout({stops: [{...stop('corner'), locationKey: 'elsewhere'}]}), /地点1: 地点がありません/);
  await reject(scout({stops: [stop('corner', {stayMinutes: 721})]}), /地点1の滞在/);
  await reject(scout({firstTravelMinutes: -1}), /最初の移動/);
  await reject(scout({stops: Array.from({length: 31}, () => stop('corner'))}), /30か所まで/);
  await reject(scout({date: '2026-13-01'}), /日付/);
  await reject(scout({departTime: '8時半'}), /出発の時刻/);
  assert.deepEqual(await list(), []);
  assert.equal((await create(scout({stops: Array.from({length: 30}, () => stop('corner'))}))).status, 201, '30か所ちょうどは通る');
});

test('権限: 読めるのは制作のデータを読める人、書けるのは制作の保存と同じ人。別の組織の人は有無を見せず 403', async (t) => {
  const {db, app, cookie, saveProduction, create} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const {data: {key}} = await create(scout());
  assert.equal((await call(app, cookie, '/production/1/location-scouts')).data.canWrite, true);
  // 制作担当の所属を「編集」にすると、制作のデータは読めるが書けない（制作の保存と同じ決まり）
  await db.run("UPDATE project_memberships SET permission='edit' WHERE org_id=1 AND project_id=1 AND user_id=3");
  const reader = await call(app, cookie, '/production/1/location-scouts');
  assert.equal(reader.status, 200);
  assert.equal(reader.data.canWrite, false);
  assert.equal((await call(app, cookie, '/production?workId=1')).status, 200);
  assert.equal((await call(app, cookie, '/production/1/location-scouts', 'POST', scout())).status, 403);
  assert.equal((await call(app, cookie, `/production/1/location-scouts/${key}`, 'PUT', scout(), {'If-Match': '1'})).status, 403);
  assert.equal((await call(app, cookie, `/production/1/location-scouts/${key}`, 'DELETE', undefined, {'If-Match': '1'})).status, 403);
  const outsider = await login(app, 'outsider@other.invalid');
  assert.equal((await call(app, outsider, '/production/1/location-scouts')).status, 403);
  assert.equal((await call(app, outsider, '/production/1/location-scouts', 'POST', scout())).status, 403);
  assert.equal((await call(app, outsider, `/production/1/location-scouts/${key}`, 'DELETE', undefined, {'If-Match': '1'})).status, 403);
  const rows = await db.all('SELECT version FROM production_location_scouts WHERE org_id=1 AND work_id=1');
  assert.deepEqual(rows.map((r) => Number(r.version)), [1], '403 では何も書かない');
});

test('制作の保存とのかみ合わせ: 地点を送らない保存・並べ替え・ほかの欄の直しでロケハンの地点は残る。使っている地点を消す保存は 422 で何も変えない', async (t) => {
  const {db, saveProduction, create, list} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const {data: {key}} = await create(scout());
  const before = (await list())[0];
  // 地点を送らない保存（日々スケの取り込みと同じ形）
  assert.equal((await saveProduction({...empty(), locations: [{key: 'here', name: '架空ロケ地'}]})).status, 200);
  // 地点の並べ替えとロケ地の住所の直し
  assert.equal((await saveProduction({...empty(), locations: [location([POINTS[2], POINTS[1], POINTS[0]], {address: '架空県架空市1-1'})]})).status, 200);
  // ロケハンが使っていない地点（park）を消す保存は通る
  assert.equal((await saveProduction({...empty(), locations: [location([POINTS[0], POINTS[1]])]})).status, 200);
  assert.deepEqual((await list())[0], before, 'ロケハンは版も地点もそのまま');
  // 使っている地点（rear）を消す保存は断る
  const blocked = await saveProduction({...empty(), locations: [location([POINTS[0]])]});
  assert.equal(blocked.status, 422, JSON.stringify(blocked.data));
  assert.match(blocked.data.error, /ロケハンで使っている地点は消せません（2026-12-03の地点2）/);
  const blockedLocation = await saveProduction({...empty(), locations: []});
  assert.equal(blockedLocation.status, 422, 'ロケ地ごと消す保存も断る');
  const points = await db.all("SELECT point_key FROM production_location_points WHERE org_id=1 AND work_id=1 ORDER BY point_no");
  assert.deepEqual(points.map((p) => p.point_key), ['corner', 'rear'], '断った保存は何も変えない');
  assert.deepEqual((await list())[0].stops.map((s) => s.pointKey), ['corner', 'rear']);
  assert.equal((await list())[0].key, key);
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('制作の保存の batch: 読んだあとにロケハンの地点が足された・直されたら止める（409）。黙って古い行に戻さない', async (t) => {
  const {db, app, cookie, saveProduction, create, update, list} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const {data: {key}} = await create(scout());
  // 制作の保存が地点の行を読んだあと・batch の前にロケハンが直された場合を、DB の batch を1回だけ差し込んで作る
  const original = db.batch.bind(db);
  let injected = false;
  db.batch = async (statements) => {
    if (!injected && statements.some((s) => /DELETE FROM production_location_points WHERE/.test(s.sql))) {
      injected = true;
      db.batch = original;
      assert.equal((await update(key, 1, scout({stops: [stop('park'), stop('corner'), stop('rear')]}))).status, 200);
    }
    return original(statements);
  };
  const r = await call(app, cookie, '/production/1', 'PUT', {...empty(), locations: [location(POINTS, {address: '架空県架空市2-2'})]}, {'If-Match': '1'});
  db.batch = original;
  assert.equal(injected, true);
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.deepEqual((await list())[0].stops.map((s) => s.pointKey), ['park', 'corner', 'rear'], 'あとから直したロケハンが残る');
});

test('DB の制約: 地点の参照（ロケハンが使う地点は消せない）・移動の分と出所は両方あるか両方無いか・出所の語・分の範囲・日付と時刻の形', async (t) => {
  const {db, saveProduction, create} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const {data: {key}} = await create(scout());
  const rejects = async (sql, params, kind) => assert.rejects(db.run(sql, params), (e) => e.dbError?.kind === kind);
  await rejects('DELETE FROM production_location_points WHERE org_id=1 AND work_id=1 AND point_key=?', ['corner'], 'foreign_key');
  const insert = 'INSERT INTO production_location_scout_stops(org_id,work_id,scout_key,stop_no,location_key,point_key,stay_minutes,travel_minutes,travel_source) VALUES(1,1,?,?,?,?,?,?,?)';
  await rejects(insert, [key, 9, 'here', 'missing', 10, null, null], 'foreign_key');
  await rejects(insert, [key, 9, 'here', 'park', 10, 5, null], 'check');
  await rejects(insert, [key, 9, 'here', 'park', 10, null, 'map'], 'check');
  await rejects(insert, [key, 9, 'here', 'park', 10, 5, 'guess'], 'check');
  await rejects(insert, [key, 9, 'here', 'park', 721, null, null], 'check');
  await rejects(insert, [key, 0, 'here', 'park', 10, null, null], 'check');
  const head = 'INSERT INTO production_location_scouts(org_id,work_id,scout_key,version,scout_date,depart_time,created_by,updated_by) VALUES(1,1,?,1,?,?,1,1)';
  await rejects(head, ['x1', '2026-13-01', null], 'check');
  await rejects(head, ['x2', '２０２６-12-01', null], 'check');
  await rejects(head, ['x3', '2026-12-01', '24:00'], 'check');
  await rejects(head, ['x4', '2026-12-01', '8:30'], 'check');
  await db.run(head, ['x5', '2026-12-01', '23:59']);
  // ロケハンを消すと地点の行も消える（地点そのものは残る）
  await db.run('DELETE FROM production_location_scouts WHERE org_id=1 AND work_id=1 AND scout_key=?', [key]);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM production_location_scout_stops WHERE org_id=1 AND work_id=1')).n), 0);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM production_location_points WHERE org_id=1 AND work_id=1')).n), 3);
});

test('制作の保存の batch: 読んだあとに足されたロケハンの地点の行は消さない（地点への参照が保存を止め 409。どちらのロケハンも地点はそのまま）', async (t) => {
  const {db, app, cookie, saveProduction, create, list} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  await create(scout());
  const original = db.batch.bind(db);
  let added = null;
  db.batch = async (statements) => {
    if (!added && statements.some((s) => /DELETE FROM production_location_points WHERE/.test(s.sql))) {
      db.batch = original;
      added = await create(scout({date: '2026-12-05', stops: [stop('park'), stop('rear')]}));
      assert.equal(added.status, 201);
    }
    return original(statements);
  };
  const r = await call(app, cookie, '/production/1', 'PUT', {...empty(), locations: [location(POINTS, {address: '架空県架空市3-3'})]}, {'If-Match': '1'});
  db.batch = original;
  assert.equal(r.status, 409, JSON.stringify(r.data));
  const after = await list();
  assert.deepEqual(after.map((s) => [s.date, s.stops.map((x) => x.pointKey)]), [['2026-12-03', ['corner', 'rear']], ['2026-12-05', ['park', 'rear']]], 'あとから足したロケハンの地点も残る');
  assert.equal((await saveProduction({...empty(), locations: [location(POINTS, {address: '架空県架空市3-3'})]})).status, 200, '読み直した保存は通る');
  assert.deepEqual((await list()).map((s) => s.stops.map((x) => x.pointKey)), [['corner', 'rear'], ['park', 'rear']]);
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('同じ版のロケハンを同時に直すと、通るのは1つだけで、残るのは通った側の地点', {concurrency: false}, async (t) => {
  const {saveProduction, create, update, list} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const {data: {key}} = await create(scout());
  const bodies = [scout({members: 'A', stops: [stop('park')]}), scout({members: 'B', stops: [stop('rear'), stop('corner')]})];
  const results = await Promise.all(bodies.map((body) => update(key, 1, body)));
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [200, 409]);
  const winner = bodies[results.findIndex((r) => r.status === 200)];
  const [read] = await list();
  assert.deepEqual([read.version, read.members, read.stops.map((s) => s.pointKey)], [2, winner.members, winner.stops.map((s) => s.pointKey)]);
});

test('制作の保存とロケハンの直しを同時に送っても、ロケハンの直しが通ったならその地点が残る（古い地点に戻らない）', {concurrency: false}, async (t) => {
  const {app, cookie, saveProduction, create, update, list} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const {data: {key}} = await create(scout());
  const edited = scout({stops: [stop('park'), stop('corner')]});
  const [production, scoutSave] = await Promise.all([
    call(app, cookie, '/production/1', 'PUT', {...empty(), locations: [location(POINTS, {address: '架空県架空市4-4'})]}, {'If-Match': '1'}),
    update(key, 1, edited),
  ]);
  assert.ok([200, 409].includes(production.status), JSON.stringify(production.data));
  assert.ok([200, 409].includes(scoutSave.status), JSON.stringify(scoutSave.data));
  const [read] = await list();
  if (scoutSave.status === 200) assert.deepEqual(read.stops.map((s) => s.pointKey), ['park', 'corner']);
  else assert.deepEqual(read.stops.map((s) => s.pointKey), ['corner', 'rear']);
});

test('上限（1作品100回×30か所・メモは500字）でも、制作の保存の文の数は D1 の上限（500）以下・1つの値は 128KB 未満で、ロケハンの地点はそのまま残る', async (t) => {
  const {db, saveProduction, list} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const note = 'メ'.repeat(500);
  for (let n = 0; n < 100; n += 1) {
    await createLocationScout(db, {orgId: 1, workId: 1, userId: 3, scoutKey: `scout-${String(n).padStart(3, '0')}`, scout: {date: '2026-12-03', departTime: '08:30', departPlace: null,
      firstTravelMinutes: 30, members: null, note: null,
      stops: Array.from({length: 30}, (_, i) => ({no: i + 1, locationKey: 'here', pointKey: POINTS[i % 3].key, stayMinutes: 720, travelMinutes: i === 29 ? null : 720, travelSource: i === 29 ? null : 'manual', note}))}});
  }
  db.maxBatchStatements = D1_MAX_STATEMENTS;
  const original = db.batch.bind(db);
  const seen = [];
  db.batch = async (statements) => { seen.push(statements); return original(statements); };
  const r = await saveProduction({...empty(), locations: [location(POINTS, {address: '架空県架空市5-5'})]});
  db.batch = original;
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(D1_MAX_STATEMENTS, 500);
  const [batch] = seen;
  assert.ok(batch.length <= D1_MAX_STATEMENTS, `文の数 ${batch.length}`);
  const scoutPart = batch.filter((s) => /production_location_scout/.test(s.sql)).length;
  assert.ok(scoutPart <= 2 + Math.ceil((3000 * 1700) / (96 * 1024)), `ロケハンの分の文の数 ${scoutPart}（ロケハンの数によらず、地点の行の JSON の分け数で決まる）`);
  const largest = Math.max(...batch.flatMap((s) => (s.params || []).filter((v) => typeof v === 'string').map((v) => new TextEncoder().encode(v).byteLength)));
  assert.ok(largest < D1_INLINE_VALUE_BYTES, `1つの値 ${largest} バイト`);
  const scouts = await list();
  assert.equal(scouts.length, 100);
  assert.equal(scouts.reduce((n, s) => n + s.stops.length, 0), 3000);
  assert.deepEqual(scouts[99].stops[29], {no: 30, locationKey: 'here', pointKey: 'park', stayMinutes: 720, travelMinutes: null, travelSource: null, note});
});

test('ロケハンの本文と地点の行の知らない欄は 400 で、欄の名前（地点の行は stops.番号.欄）を返し、ロケハンを書かない', async (t) => {
  const {saveProduction, create, update, list} = await setup(t);
  assert.equal((await saveProduction({...empty(), locations: [location()]})).status, 200);
  const top = await create(scout({vehicle: '架空のワゴン'}));
  assert.equal(top.status, 400, JSON.stringify(top.data));
  assert.deepEqual(top.data.details.map((e) => e.field), ['vehicle']);
  const row = await create(scout({stops: [stop('corner', {stayMinute: 30})]}));
  assert.equal(row.status, 400, JSON.stringify(row.data));
  assert.deepEqual(row.data.details.map((e) => [e.field, e.allowed]), [['stops.0.stayMinute', ['locationKey', 'pointKey', 'stayMinutes', 'travelMinutes', 'travelSource', 'note']]]);
  assert.deepEqual(await list(), []);
  const created = await create(scout());
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const edited = await update(created.data.key, created.data.version, scout({note: '直した', arrive: '9:00'}));
  assert.equal(edited.status, 400, JSON.stringify(edited.data));
  assert.deepEqual(edited.data.details.map((e) => e.field), ['arrive']);
  assert.deepEqual((await list()).map((s) => [s.version, s.note]), [[created.data.version, null]], '直しは書かない');
});
