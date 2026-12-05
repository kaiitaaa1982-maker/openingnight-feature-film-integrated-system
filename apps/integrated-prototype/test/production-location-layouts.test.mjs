// ロケ地の配置図（区画・配線・備品）と喫煙スペース（移行 20261126T1947。会社ルートの plans/2026-11-23-location-scout.md の手順5a）の受け口と表。
// 保存して読み戻す・版で止める・入力の拒否と DB の制約・区画の写真と備品の画像・制作の保存（ロケ地を消して入れ直す）とのかみ合わせ・
// 同時の書き込み・D1 の上限を、SQLite と PostgreSQL の両方で確かめる（ON_TEST_DB）。名前・写真は架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {foreignKeyViolations, openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {D1_INLINE_VALUE_BYTES, D1_MAX_STATEMENTS} from '../src/d1-limits.mjs';
import {registerSourceDocument} from '../src/source-documents/source-documents-store.mjs';
import {layoutPayload} from '../src/production/location-layouts/layout-model.mjs';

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
const here = (patch = {}) => ({key: 'here', name: '架空スタジオ', ...patch});
const there = (patch = {}) => ({key: 'there', name: '架空公民館', ...patch});
const zone = (patch = {}) => ({kind: 'green_room', name: '控室A', x: 0, y: 0, w: 2000, h: 1500, capacity: 1, note: null, equipment: [], ...patch});
const body = (patch = {}) => ({smoking: 'yes', zones: [
  zone({equipment: [{name: '姿見', quantity: 1}, {name: '椅子', quantity: 2, note: '折りたたみ'}]}),
  zone({kind: 'director_base', name: '演出ベース', x: 3000, capacity: null}),
  zone({kind: 'smoking', name: '喫煙所', x: 8000, y: 8000, capacity: null}),
], wires: [{kind: 'power', points: [[100, 100], [5000, 100], [5000, 3000]]}, {kind: 'video', points: [[0, 9000], [9000, 9000]]}], ...patch});
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const photo = (text, patch = {}) => ({fileName: `${text}.jpg`, mimeType: 'image/jpeg', base64: Buffer.concat([JPEG, Buffer.from(`架空の写真 ${text}`)]).toString('base64'), ...patch});

async function setup(t, email = 'production@openingnight.invalid') {
  const db = await openTestDb({t}), app = createApp({db, mode: 'local'});
  const cookie = await login(app, email);
  let version = 0;
  const saveProduction = async (graph, headers) => {
    const r = await call(app, cookie, '/production/1', 'PUT', graph, headers ?? {'If-Match': String(version)});
    if (r.status === 200) version = r.data.version;
    return r;
  };
  const layouts = async (query = '') => (await call(app, cookie, `/production/1/location-layouts${query}`)).data;
  const layoutOf = async (key = 'here') => (await layouts()).layouts.find((l) => l.locationKey === key);
  const put = (key, ver, payload) => call(app, cookie, `/production/1/location-layouts/${encodeURIComponent(key)}`, 'PUT', payload, ver == null ? {} : {'If-Match': String(ver)});
  const addPhoto = (key, ver, payload) => call(app, cookie, `/production/1/location-layouts/${encodeURIComponent(key)}/photos`, 'POST', payload, ver == null ? {} : {'If-Match': String(ver)});
  const removePhoto = (key, ver, documentId) => call(app, cookie, `/production/1/location-layouts/${encodeURIComponent(key)}/photos/${documentId}`, 'DELETE', undefined, ver == null ? {} : {'If-Match': String(ver)});
  const count = async (table) => Number((await db.get(`SELECT COUNT(*) AS n FROM ${table} WHERE org_id=1 AND work_id=1`)).n);
  return {db, app, cookie, saveProduction, layouts, layoutOf, put, addPhoto, removePhoto, count};
}

test('配置図（区画・定員・備品・配線・喫煙スペース）を保存して読み戻せる。新しい区画と備品に識別子が振られ、版は1から', async (t) => {
  const {saveProduction, put, layoutOf, layouts, db} = await setup(t);
  assert.equal((await saveProduction({...empty(), locations: [here(), there()]})).status, 200);
  const before = await layouts();
  assert.deepEqual([before.layouts, before.canWrite], [[], true], '保存前の配置図は無い（画面は喫煙 未確認の空の図を出す）');
  const saved = await put('here', 0, body());
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.version, 1);
  const read = await layoutOf();
  assert.equal(read.version, 1);
  assert.equal(read.smoking, 'yes');
  assert.deepEqual(read.zones.map((z) => [z.key, z.no, z.kind, z.name, z.capacity, z.x, z.y, z.w, z.h]),
    [['z1', 1, 'green_room', '控室A', 1, 0, 0, 2000, 1500], ['z2', 2, 'director_base', '演出ベース', null, 3000, 0, 2000, 1500], ['z3', 3, 'smoking', '喫煙所', null, 8000, 8000, 2000, 1500]]);
  assert.deepEqual(read.zones[0].equipment, [{key: 'e1', no: 1, name: '姿見', quantity: 1, note: null, image: null}, {key: 'e2', no: 2, name: '椅子', quantity: 2, note: '折りたたみ', image: null}]);
  assert.deepEqual(read.wires, [{no: 1, kind: 'power', points: [[100, 100], [5000, 100], [5000, 3000]]}, {no: 2, kind: 'video', points: [[0, 9000], [9000, 9000]]}]);
  assert.deepEqual((await layouts('?locationKey=there')).layouts, [], 'ロケ地で絞れる');
  const columns = await db.get('SELECT * FROM production_location_wires WHERE org_id=1 AND work_id=1 AND wire_no=1');
  assert.deepEqual(Object.keys(columns).filter((c) => /length|count|meter/.test(c)), [], '配線は長さ・本数を持たない（判断7）');
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('保存は If-Match の版で止める（無ければ 428、古ければ・新しい図が既にあれば 409）。直すと版が1つ進み、区画と備品の識別子は保存をまたいで変わらない', async (t) => {
  const {saveProduction, put, layoutOf} = await setup(t);
  await saveProduction({...empty(), locations: [here()]});
  assert.equal((await put('here', null, body())).status, 428);
  assert.equal((await put('here', 0, body())).status, 200);
  const again = await put('here', 0, body());
  assert.equal(again.status, 409, '版0（新しい図）を2回は作れない');
  const first = await layoutOf();
  // 読んだ形を、画面と同じく layoutPayload で送る形にしてから直す（読んだ形の no・photos・image は受け口が知らない欄として断る）
  const edited = layoutPayload(body({smoking: 'no', zones: [{...first.zones[1], name: '演出ベース（2F）'}, {...first.zones[0], equipment: [first.zones[0].equipment[1]]}]}));
  const updated = await put('here', 1, edited);
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal(updated.data.version, 2);
  const read = await layoutOf();
  assert.deepEqual(read.zones.map((z) => [z.key, z.no, z.name]), [['z2', 1, '演出ベース（2F）'], ['z1', 2, '控室A']]);
  assert.deepEqual(read.zones[1].equipment.map((e) => [e.key, e.no, e.name]), [['e2', 1, '椅子']]);
  const stale = await put('here', 1, body());
  assert.equal(stale.status, 409);
  assert.equal(stale.data.error, 'ほかの人が先にこの配置図を直しました。読み直してください');
  // 消した区画の識別子を新しい区画に使えない（新しい区画は空の識別子で送る）
  const reused = await put('here', 2, body({zones: [zone({key: 'z3'})]}));
  assert.equal(reused.status, 422);
  assert.match(reused.data.error, /区画の識別子/);
});

test('入力の拒否: 無いロケ地は 404、定員を控室・メイク以外に・備品の数0・1点の配線・喫煙の値の誤りは 422 で何も書かない', async (t) => {
  const {saveProduction, put, count} = await setup(t);
  await saveProduction({...empty(), locations: [here()]});
  assert.equal((await put('nowhere', 0, body())).status, 404);
  for (const [payload, pattern] of [
    [body({zones: [zone({kind: 'production_base', capacity: 3})]}), /控室とメイクルームだけ/],
    [body({zones: [zone({equipment: [{name: '椅子', quantity: 0}]})]}), /備品の数/],
    [body({wires: [{kind: 'audio', points: [[0, 0]]}]}), /配線の点/],
    [body({smoking: 'maybe'}), /有・無・未確認/],
  ]) {
    const r = await put('here', 0, payload);
    assert.equal(r.status, 422, JSON.stringify(r.data));
    assert.match(r.data.error, pattern);
  }
  assert.equal(await count('production_location_layouts'), 0);
});

test('DB は定員を控室・メイク以外に・数0の備品・はみ出す区画・区画も備品も指さない写真・知らない種類を断り、配置図を消すと区画・備品・配線も消える', async (t) => {
  const {db, saveProduction, put, count} = await setup(t);
  await saveProduction({...empty(), locations: [here()]});
  await put('here', 0, body());
  const rejects = async (sql, params, kind) => assert.rejects(db.run(sql, params), (e) => e.dbError?.kind === kind, sql);
  const zoneSql = 'INSERT INTO production_location_zones(org_id,work_id,location_key,zone_key,zone_no,kind,name,x_e4,y_e4,w_e4,h_e4,capacity) VALUES(1,1,?,?,?,?,?,?,?,?,?,?)';
  await rejects(zoneSql, ['here', 'z9', 9, 'director_base', '演出', 0, 0, 100, 100, 2], 'check');
  await rejects(zoneSql, ['here', 'z9', 9, 'kitchen', '台所', 0, 0, 100, 100, null], 'check');
  await rejects(zoneSql, ['here', 'z9', 9, 'other', 'はみ出し', 9500, 0, 600, 100, null], 'check');
  await rejects(zoneSql, ['nowhere', 'z9', 9, 'other', '頭なし', 0, 0, 100, 100, null], 'foreign_key');
  await rejects('INSERT INTO production_location_equipment(org_id,work_id,location_key,zone_key,equipment_key,equipment_no,name,quantity) VALUES(1,1,?,?,?,?,?,?)', ['here', 'z1', 'e9', 9, '椅子', 0], 'check');
  await rejects('INSERT INTO production_location_layout_photos(org_id,work_id,location_key,photo_no,zone_key,equipment_key,document_id,created_by) VALUES(1,1,?,?,?,?,?,3)', ['here', 9, null, null, 1], 'check');
  await rejects('INSERT INTO production_location_wires(org_id,work_id,location_key,wire_no,kind,points_json) VALUES(1,1,?,?,?,?)', ['here', 9, 'gas', '[[0,0],[1,1]]'], 'check');
  await rejects("UPDATE production_location_layouts SET smoking='maybe' WHERE org_id=1 AND work_id=1", [], 'check');
  await db.run("DELETE FROM production_location_layouts WHERE org_id=1 AND work_id=1 AND location_key='here'");
  for (const table of ['production_location_zones', 'production_location_equipment', 'production_location_wires']) assert.equal(await count(table), 0, table);
});

test('区画の写真と備品の画像を上げて結ぶ（版を If-Match で止め、1つ進める）。中身を見られ、外せる。備品の画像は1枚で、上げ直すと替わる', async (t) => {
  const {db, app, cookie, saveProduction, put, layoutOf, addPhoto, removePhoto} = await setup(t);
  await saveProduction({...empty(), locations: [here()]});
  await put('here', 0, body());
  assert.equal((await addPhoto('here', null, photo('控室', {zoneKey: 'z1'}))).status, 428);
  const first = await addPhoto('here', 1, photo('控室', {zoneKey: 'z1'}));
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal(first.data.version, 2);
  assert.equal((await addPhoto('here', 1, photo('古い版', {zoneKey: 'z1'}))).status, 409, '古い版では足せない');
  const image = await addPhoto('here', 2, photo('姿見', {equipmentKey: 'e1'}));
  assert.equal(image.status, 201, JSON.stringify(image.data));
  const replaced = await addPhoto('here', 3, photo('姿見2', {equipmentKey: 'e1'}));
  assert.equal(replaced.status, 201);
  assert.equal((await addPhoto('here', 4, photo('無い区画', {zoneKey: 'z9'}))).status, 404);
  const read = await layoutOf();
  assert.equal(read.version, 4);
  assert.deepEqual(read.zones[0].photos.map((p) => [p.documentId, p.fileName]), [[first.data.documentId, '控室.jpg']]);
  assert.deepEqual([read.zones[0].equipment[0].image?.documentId, read.zones[0].equipment[0].image?.fileName], [replaced.data.documentId, '姿見2.jpg']);
  const shown = await call(app, cookie, `/production/1/location-layouts/photos/${first.data.documentId}`);
  assert.equal(shown.status, 200);
  assert.equal(Buffer.from(shown.data.base64, 'base64').subarray(3).toString(), '架空の写真 控室');
  assert.equal((await call(app, cookie, `/production/1/location-layouts/photos/${image.data.documentId}`)).status, 404, '替えた前の画像はこの作品から見えない');
  assert.equal((await removePhoto('here', 3, first.data.documentId)).status, 409, '古い版では外せない');
  const removed = await removePhoto('here', 4, first.data.documentId);
  assert.deepEqual([removed.status, removed.data.version], [200, 5]);
  assert.deepEqual((await layoutOf()).zones[0].photos, []);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM source_documents WHERE org_id=1 AND id=?', [first.data.documentId])).n), 1, '原本は消えない');
});

test('配置図を直して保存しても、残る区画の写真と備品の画像はそのまま。区画や備品を消すと、その写真・画像の結び付きも消える', async (t) => {
  const {saveProduction, put, layoutOf, addPhoto, count} = await setup(t);
  await saveProduction({...empty(), locations: [here()]});
  await put('here', 0, body());
  await addPhoto('here', 1, photo('控室', {zoneKey: 'z1'}));
  await addPhoto('here', 2, photo('演出', {zoneKey: 'z2'}));
  await addPhoto('here', 3, photo('椅子', {equipmentKey: 'e2'}));
  const read = await layoutOf();
  const z1 = read.zones[0];
  const r = await put('here', 4, layoutPayload(body({zones: [{...z1, name: '控室A（和室）', equipment: [z1.equipment[1]]}]})));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const after = await layoutOf();
  assert.deepEqual(after.zones.map((z) => [z.key, z.name, z.photos.map((p) => p.fileName)]), [['z1', '控室A（和室）', ['控室.jpg']]]);
  assert.deepEqual(after.zones[0].equipment.map((e) => [e.key, e.image?.fileName]), [['e2', '椅子.jpg']]);
  assert.equal(await count('production_location_layout_photos'), 2);
});

const emptyBody = () => ({smoking: 'unverified', zones: [], wires: []});

test('制作の保存（ロケ地を消して入れ直す）では配置図は変わらない。中身（区画・配線・喫煙の有無）のある配置図のロケ地を外す保存は 422 で何も変えない', async (t) => {
  const {db, saveProduction, put, layoutOf, addPhoto, count} = await setup(t);
  await saveProduction({...empty(), locations: [here(), there()]});
  await put('here', 0, body());
  await put('there', 0, body({smoking: 'no', zones: [], wires: []}));
  await addPhoto('here', 1, photo('控室', {zoneKey: 'z1'}));
  const kept = await layoutOf();
  assert.equal((await saveProduction({...empty(), locations: [here({address: '架空県架空市1-1'}), there()]})).status, 200);
  assert.deepEqual(await layoutOf(), kept, '住所を直した保存で配置図は変わらない（版も同じ）');
  const refused = await saveProduction({...empty(), locations: [here()]});
  assert.equal(refused.status, 422, JSON.stringify(refused.data));
  assert.equal(refused.data.error, '配置図に記録があるロケ地は消せません（架空公民館）。先に配置図を消してください');
  const all = await saveProduction({...empty(), locations: []});
  assert.equal(all.status, 422);
  assert.match(all.data.error, /架空スタジオ・架空公民館/);
  assert.deepEqual([(await layoutOf('there')).smoking, await layoutOf()], ['no', kept], '断った保存は何も変えない');
  assert.equal(Number((await db.get("SELECT COUNT(*) AS n FROM production_locations WHERE org_id=1 AND work_id=1")).n), 2);
  assert.equal(await count('production_location_layout_photos'), 1);
});

test('配置図を消す（If-Match。無ければ 428、古ければ 409）と、区画・備品・配線・写真の結び付きも消え（原本は残る）、そのロケ地を外せる。空の配置図のロケ地はそのまま外せる', async (t) => {
  const {db, app, cookie, saveProduction, put, layoutOf, addPhoto, count} = await setup(t);
  await saveProduction({...empty(), locations: [here(), there()]});
  await put('here', 0, body());
  const added = await addPhoto('here', 1, photo('控室', {zoneKey: 'z1'}));
  await put('there', 0, emptyBody());
  const remove = (key, ver) => call(app, cookie, `/production/1/location-layouts/${key}`, 'DELETE', undefined, ver == null ? {} : {'If-Match': String(ver)});
  assert.equal((await remove('here', null)).status, 428);
  assert.equal((await remove('here', 1)).status, 409);
  const cleared = await remove('here', 2);
  assert.equal(cleared.status, 200, JSON.stringify(cleared.data));
  assert.equal(await layoutOf('here'), undefined);
  for (const table of ['production_location_zones', 'production_location_equipment', 'production_location_wires', 'production_location_layout_photos']) assert.equal(await count(table), 0, table);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM source_documents WHERE org_id=1 AND id=?', [added.data.documentId])).n), 1, '原本は消えない');
  assert.equal((await remove('here', 2)).status, 404, '消した配置図はもう無い');
  assert.equal((await saveProduction({...empty(), locations: []})).status, 200, '中身の無い配置図（there）と、消した配置図のロケ地は外せる');
  assert.equal(await count('production_location_layouts'), 0, '空の配置図はロケ地と一緒に消える');
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('制作の保存の batch: 読んだあとに、外すロケ地の配置図が作られたら 409 で止め、ロケ地も配置図も残す（読み直した保存は 422）', async (t) => {
  const {db, saveProduction, put, layoutOf} = await setup(t);
  await saveProduction({...empty(), locations: [here(), there()]});
  const original = db.batch.bind(db);
  let created = null;
  db.batch = async (statements) => {
    if (!created && statements.some((s) => /DELETE FROM production_locations WHERE/.test(s.sql))) {
      db.batch = original;
      created = await put('there', 0, body({zones: []}));
      assert.equal(created.status, 200, JSON.stringify(created.data));
    }
    return original(statements);
  };
  const r = await saveProduction({...empty(), locations: [here()]});
  db.batch = original;
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal((await layoutOf('there')).version, 1, '作った配置図は残る');
  assert.equal((await saveProduction({...empty(), locations: [here()]})).status, 422, '読み直した保存は、中身のある配置図を挙げて断る');
});

test('制作の保存の batch: 読んだあとに、外すロケ地の空の配置図が直されたら 409 で止め、直した配置図を消さない', async (t) => {
  const {db, saveProduction, put, layoutOf} = await setup(t);
  await saveProduction({...empty(), locations: [here(), there()]});
  await put('there', 0, emptyBody());
  const original = db.batch.bind(db);
  let edited = null;
  db.batch = async (statements) => {
    if (!edited && statements.some((s) => /DELETE FROM production_locations WHERE/.test(s.sql))) {
      db.batch = original;
      edited = await put('there', 1, body({smoking: 'no', zones: []}));
      assert.equal(edited.status, 200);
    }
    return original(statements);
  };
  const r = await saveProduction({...empty(), locations: [here()]});
  db.batch = original;
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.deepEqual([(await layoutOf('there')).version, (await layoutOf('there')).smoking], [2, 'no']);
});

test('配置図の保存の batch: 読んだあとにほかの人の保存が入ったら 409（版の止め）で止め、ほかの人の区画を残す', async (t) => {
  const {db, saveProduction, put, layoutOf} = await setup(t);
  await saveProduction({...empty(), locations: [here()]});
  await put('here', 0, body());
  const original = db.batch.bind(db);
  let other = null;
  db.batch = async (statements) => {
    if (!other && statements.some((s) => /production_location_zones/.test(s.sql))) {
      db.batch = original;
      other = await put('here', 1, body({zones: [zone({name: 'ほかの人の控室'})]}));
      assert.equal(other.status, 200);
    }
    return original(statements);
  };
  const r = await put('here', 1, body({zones: [zone({name: '古い版の控室'})]}));
  db.batch = original;
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(r.data.error, 'ほかの人が先にこの配置図を直しました。読み直してください');
  assert.deepEqual((await layoutOf()).zones.map((z) => z.name), ['ほかの人の控室']);
});

test('古い版で写真を上げると 409 で、原本の表に行を足さない', async (t) => {
  const {db, saveProduction, put, addPhoto} = await setup(t);
  await saveProduction({...empty(), locations: [here()]});
  await put('here', 0, body());
  await put('here', 1, body());
  const documents = async () => Number((await db.get('SELECT COUNT(*) AS n FROM source_documents WHERE org_id=1')).n);
  const before = await documents();
  const r = await addPhoto('here', 1, photo('古い版の写真', {zoneKey: 'z1'}));
  assert.equal(r.status, 409);
  assert.equal(await documents(), before, '版が古ければ原本を受け取らない');
});

test('写真の中身が、組織に既にある写真でない原本（契約書など）と同じなら結ばず、その原本の有無も ID も返さない。応答に duplicate を載せない', async (t) => {
  const {db, app, cookie, saveProduction, put, addPhoto, layoutOf, count} = await setup(t);
  await saveProduction({...empty(), locations: [here()]});
  await put('here', 0, body());
  const secret = Buffer.concat([JPEG, Buffer.from('架空の契約書の写し')]);
  const contract = await registerSourceDocument(db, {orgId: 1, userId: 1, kind: 'contract', fileName: '架空の契約書.jpg', mediaType: 'image/jpeg', receivedOn: '2026-11-24', bytes: new Uint8Array(secret)});
  const r = await addPhoto('here', 1, {zoneKey: 'z1', fileName: 'a.jpg', mimeType: 'image/jpeg', base64: secret.toString('base64')});
  assert.equal(r.status, 400, JSON.stringify(r.data));
  assert.equal(r.data.error, '写真を受け取れませんでした。別の写真を選んでください');
  assert.equal(JSON.stringify(r.data).includes(String(contract.id)), false, '原本の ID を返さない');
  assert.equal(await count('production_location_layout_photos'), 0);
  assert.equal((await layoutOf()).version, 1, '版も進めない');
  assert.equal((await call(app, cookie, `/production/1/location-layouts/photos/${contract.id}`)).status, 404);
  const ok = await addPhoto('here', 1, photo('ふつうの写真', {zoneKey: 'z1'}));
  assert.equal(ok.status, 201);
  assert.equal(Object.hasOwn(ok.data, 'duplicate'), false);
  // 写真として受け取った原本は、同じ中身をもう一度上げても（別の区画へ）結べる
  const again = await addPhoto('here', 2, photo('ふつうの写真', {zoneKey: 'z2'}));
  assert.equal(again.status, 201, JSON.stringify(again.data));
  assert.equal(again.data.documentId, ok.data.documentId);
});

test('配置図の保存の batch: 読んだあとにロケ地が外されたら 409 で止め、ロケ地の無い配置図を残さない', async (t) => {
  const {db, saveProduction, put, count} = await setup(t);
  await saveProduction({...empty(), locations: [here(), there()]});
  const original = db.batch.bind(db);
  let removed = null;
  db.batch = async (statements) => {
    if (!removed && statements.some((s) => /production_location_zones/.test(s.sql))) {
      db.batch = original;
      removed = await saveProduction({...empty(), locations: [here()]});
      assert.equal(removed.status, 200);
    }
    return original(statements);
  };
  const r = await put('there', 0, body());
  db.batch = original;
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(await count('production_location_layouts'), 0);
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('同じ版の配置図を同時に直すと、通るのは1つだけで、残るのは通った側の区画', {concurrency: false}, async (t) => {
  const {saveProduction, put, layoutOf} = await setup(t);
  await saveProduction({...empty(), locations: [here()]});
  await put('here', 0, body());
  const bodies = [body({zones: [zone({name: '控室X'})]}), body({zones: [zone({name: '控室Y'}), zone({name: '控室Z', x: 5000})]})];
  const results = await Promise.all(bodies.map((b) => put('here', 1, b)));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const winner = bodies[results.findIndex((r) => r.status === 200)];
  const read = await layoutOf();
  assert.deepEqual([read.version, read.zones.map((z) => z.name)], [2, winner.zones.map((z) => z.name)]);
});

test('制作の保存（ロケ地を外す）と、そのロケ地の配置図の保存を同時に送っても、ロケ地の無い配置図は残らない', {concurrency: false}, async (t) => {
  const {db, app, cookie, saveProduction, put, count} = await setup(t);
  await saveProduction({...empty(), locations: [here(), there()]});
  const [production, layout] = await Promise.all([
    call(app, cookie, '/production/1', 'PUT', {...empty(), locations: [here()]}, {'If-Match': '1'}),
    put('there', 0, body()),
  ]);
  assert.ok([200, 409, 422].includes(production.status), JSON.stringify(production.data), '制作の保存は、配置図が先に入っていれば 422・保存の途中で入れば 409');
  assert.ok([200, 404, 409].includes(layout.status), JSON.stringify(layout.data), '配置図の保存は、ロケ地が先に消えていれば 404・保存の途中で消えれば 409');
  const locations = (await db.all('SELECT key FROM production_locations WHERE org_id=1 AND work_id=1 ORDER BY key')).map((r) => r.key);
  const heads = (await db.all('SELECT location_key FROM production_location_layouts WHERE org_id=1 AND work_id=1')).map((r) => r.location_key);
  for (const key of heads) assert.ok(locations.includes(key), `ロケ地 ${key} の無い配置図が残った`);
  if (production.status === 200) assert.deepEqual(locations, ['here']);
  if (layout.status === 200 && production.status === 200) assert.equal(await count('production_location_layouts'), 0, '後から通った制作の保存が配置図も消す');
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('上限（区画40・備品200・配線60×100点・写真・メモは上限の字数）でも、配置図の保存の文の数は D1 の上限（500）以下・1つの値は 128KB 未満で、読み戻すと同じ', async (t) => {
  const {db, saveProduction, put, layoutOf, addPhoto} = await setup(t);
  await saveProduction({...empty(), locations: [here()]});
  const note = 'メ'.repeat(500), itemNote = 'モ'.repeat(200), name = '名'.repeat(80);
  const zones = Array.from({length: 40}, (_, i) => zone({kind: 'green_room', name: `控室${'名'.repeat(36)}${String(i).padStart(2, '0')}`, x: (i % 8) * 1250, y: Math.floor(i / 8) * 2000, w: 1250, h: 2000, capacity: 20, note,
    equipment: i < 10 ? Array.from({length: 20}, () => ({name, quantity: 9999, note: itemNote})) : []}));
  const wires = Array.from({length: 60}, (_, i) => ({kind: 'audio', points: Array.from({length: 100}, (_, j) => [10000 - j, 10000 - i])}));
  assert.equal((await put('here', 0, {smoking: 'yes', zones, wires})).status, 200);
  let version = 1;
  for (let n = 0; n < 20; n += 1) { const r = await addPhoto('here', version, photo(`写真${n}`, {zoneKey: `z${(n % 40) + 1}`})); assert.equal(r.status, 201); version = r.data.version; }
  db.maxBatchStatements = D1_MAX_STATEMENTS;
  const original = db.batch.bind(db), seen = [];
  db.batch = async (statements) => { seen.push(statements); return original(statements); };
  const read = await layoutOf();
  const r = await put('here', version, layoutPayload({smoking: 'yes', zones: read.zones, wires: read.wires}));
  db.batch = original;
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const [batch] = seen;
  assert.ok(batch.length <= D1_MAX_STATEMENTS, `文の数 ${batch.length}`);
  assert.ok(batch.length <= 30, `文の数 ${batch.length}（行の数によらず、JSON の分け数で決まる）`);
  const largest = Math.max(...batch.flatMap((s) => (s.params || []).filter((v) => typeof v === 'string').map((v) => new TextEncoder().encode(v).byteLength)));
  assert.ok(largest < D1_INLINE_VALUE_BYTES, `1つの値 ${largest} バイト`);
  const after = await layoutOf();
  assert.deepEqual({...after, version: 0}, {...read, version: 0});
  assert.equal(after.zones.reduce((n, z) => n + z.equipment.length, 0), 200);
  assert.equal(after.zones.reduce((n, z) => n + z.photos.length, 0), 20);
});

test('配置図を読む・直す・写真を結ぶのは制作のデータと同じ人だけ。別の組織の人は 403', async (t) => {
  const {app, saveProduction, put} = await setup(t);
  await saveProduction({...empty(), locations: [here()]});
  await put('here', 0, body());
  const outsider = await login(app, 'outsider@other.invalid');
  assert.equal((await call(app, outsider, '/production/1/location-layouts')).status, 403);
  assert.equal((await call(app, outsider, '/production/1/location-layouts/here', 'PUT', body(), {'If-Match': '1'})).status, 403);
  assert.equal((await call(app, outsider, '/production/1/location-layouts/here/photos', 'POST', photo('x', {zoneKey: 'z1'}), {'If-Match': '1'})).status, 403);
  assert.equal((await call(app, outsider, '/production/1/location-layouts/photos/1')).status, 403);
});

test('ふつうの大きさの区画の写真（1MB を超える JPEG）を受け口が受け取る（本文の上限 512KB で断らない）。6MB を超えたら止める', async (t) => {
  const {saveProduction, put, addPhoto} = await setup(t);
  await saveProduction({...empty(), locations: [here()]});
  await put('here', 0, body());
  const big = Buffer.concat([JPEG, Buffer.alloc(1_200_000, 7)]);
  const response = await addPhoto('here', 1, photo('大きい', {zoneKey: 'z1', base64: big.toString('base64')}));
  assert.equal(response.status, 201, JSON.stringify(response.data));
  const tooBig = Buffer.concat([JPEG, Buffer.alloc(6_000_001, 7)]);
  assert.equal((await addPhoto('here', 2, photo('大きすぎ', {zoneKey: 'z1', base64: tooBig.toString('base64')}))).status, 400);
});

test('配置図の本文・区画・備品・配線の知らない欄は 400 で、欄の名前（zones.番号.欄 など）を返し、配置図を書かない。写真の本文の知らない欄も 400', async (t) => {
  const {saveProduction, put, addPhoto, layoutOf, count} = await setup(t);
  await saveProduction({...empty(), locations: [here()]});
  const cases = [
    [body({smokng: 'yes'}), ['smokng']],
    [body({zones: [zone({capcity: 2})]}), ['zones.0.capcity']],
    [body({zones: [zone({equipment: [{name: '椅子', quantity: 1, qty: 2}]})]}), ['zones.0.equipment.0.qty']],
    [body({wires: [{kind: 'power', points: [[0, 0], [100, 100]], length: 3}]}), ['wires.0.length']],
  ];
  for (const [payload, fields] of cases) {
    const r = await put('here', 0, payload);
    assert.equal(r.status, 400, JSON.stringify(r.data));
    assert.deepEqual(r.data.details.map((e) => e.field), fields);
  }
  assert.equal(await layoutOf(), undefined, '配置図は作られない');
  assert.equal(await count('production_location_layouts'), 0);
  const saved = await put('here', 0, body());
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const layout = await layoutOf();
  const r = await addPhoto('here', layout.version, photo('控室', {zoneKey: layout.zones[0].key, caption: '架空の説明'}));
  assert.equal(r.status, 400, JSON.stringify(r.data));
  assert.deepEqual(r.data.details.map((e) => [e.field, e.allowed]), [['caption', ['zoneKey', 'equipmentKey', 'fileName', 'mimeType', 'base64']]]);
  assert.equal(await count('production_location_layout_photos'), 0);
});
