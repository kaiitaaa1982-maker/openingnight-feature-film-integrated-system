// ロケ地の下の駐車場（移行 0071。会社ルートの plans/2026-11-22-location-parking.md の手順2）。
// 制作の保存（PUT /api/production/:workId）で入れて GET /api/production で読み戻す・送らない保存と日々スケの取り込みで消えない・
// 入力の拒否と DB の制約を、SQLite と PostgreSQL の両方で確かめる（ON_TEST_DB）。地点名・住所・リンクは架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {foreignKeyViolations, openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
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
const P1 = {name: '架空第一駐車場', address: '架空県架空市駐車町1-1', mapUrl: 'https://example.invalid/maps/p1', note: '高さ2.1mまで・架空の料金'};
const P2 = {name: '架空第二駐車場', address: null, mapUrl: null, note: null};
const P3 = {name: '架空河川敷', address: '架空県架空市川辺2', mapUrl: 'https://example.invalid/maps/p3?q=%E6%9E%B6%E7%A9%BA', note: null};
const loc = (key, name, parkings) => ({key, name, ...(parkings === undefined ? {} : {parkings})});
const view = (parkings) => parkings.map(({name, address, mapUrl, note}) => ({name, address, mapUrl, note}));

async function setup(t) {
  const db = await openTestDb({t}), app = createApp({db, mode: 'local'});
  const cookie = await login(app, 'production@openingnight.invalid');
  let version = 0;
  const save = async (graph) => {
    const r = await request(app, cookie, '/production/1', 'PUT', graph, {'If-Match': String(version)});
    if (r.status === 200) version = r.data.version;
    return r;
  };
  const read = async () => (await request(app, cookie, '/production?workId=1')).data;
  const parkingsOf = async (key) => (await read()).locations.find((l) => l.key === key)?.parkings;
  return {db, app, cookie, save, read, parkingsOf, version: () => version};
}

test('駐車場2件を保存すると、入れた順の番号で読み戻せる（並べ替えも番号に出る）', async (t) => {
  const {db, save, read, parkingsOf} = await setup(t);
  const saved = await save({...empty(), locations: [loc('here', '架空ロケ地', [P1, P2]), loc('empty', '架空の空き地')]});
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const here = (await read()).locations.find((l) => l.key === 'here');
  assert.deepEqual(here.parkings, [{no: 1, ...P1}, {no: 2, ...P2}]);
  assert.equal(here.name, '架空ロケ地', 'ロケ地の今の項目はそのまま');
  assert.deepEqual(await parkingsOf('empty'), [], '駐車場の無いロケ地は空の並び');
  // 番号は並びの順で振り直す（名前や前の番号で並べない）
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [P3, P1])]})).status, 200);
  assert.deepEqual(await parkingsOf('here'), [{no: 1, ...P3}, {no: 2, ...P1}]);
  assert.deepEqual((await db.all("SELECT parking_no,name FROM production_location_parkings WHERE org_id=1 AND work_id=1 ORDER BY parking_no")).map((r) => [Number(r.parking_no), r.name]),
    [[1, P3.name], [2, P1.name]], '前の保存の行は残らない');
});

test('駐車場を送らないロケ地は今の駐車場を残し、[] を送ると0件、ロケ地を外すと駐車場も消える', async (t) => {
  const {db, save, read, parkingsOf} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('a', '架空ロケ地A', [P1, P2]), loc('b', '架空ロケ地B', [P3])]})).status, 200);
  // 駐車場を知らない画面の保存（parkings の無いロケ地）。ロケ地の項目を直しても駐車場は残る
  assert.equal((await save({...empty(), locations: [{...loc('a', '架空ロケ地A'), note: '直した'}, loc('b', '架空ロケ地B')]})).status, 200);
  assert.deepEqual(view(await parkingsOf('a')), [P1, P2]);
  assert.deepEqual(view(await parkingsOf('b')), [P3]);
  assert.equal((await read()).locations.find((l) => l.key === 'a').note, '直した');
  // 読み戻した形（番号つき）をそのまま送り返しても変わらない
  const roundTrip = (await read()).locations;
  assert.equal((await save({...empty(), locations: roundTrip})).status, 200);
  assert.deepEqual(view(await parkingsOf('a')), [P1, P2]);
  // 片方だけ [] を送る
  assert.equal((await save({...empty(), locations: [loc('a', '架空ロケ地A', []), loc('b', '架空ロケ地B')]})).status, 200);
  assert.deepEqual(await parkingsOf('a'), []);
  assert.deepEqual(view(await parkingsOf('b')), [P3], '送らない方は残る');
  // ロケ地 b を入力から外す
  assert.equal((await save({...empty(), locations: [loc('a', '架空ロケ地A')]})).status, 200);
  assert.deepEqual((await read()).locations.map((l) => l.key), ['a']);
  assert.equal((await db.get('SELECT COUNT(*) n FROM production_location_parkings WHERE org_id=1 AND work_id=1')).n, 0);
  // 外したロケ地を同じ識別子で足し直しても、前の駐車場は戻らない
  assert.equal((await save({...empty(), locations: [loc('a', '架空ロケ地A'), loc('b', '架空ロケ地B')]})).status, 200);
  assert.deepEqual(await parkingsOf('b'), []);
});

test('https:// で始まらないリンク・地点名なし・21件・形の違う入力は 422 で止め、何も書かない', async (t) => {
  const {db, save, parkingsOf, version} = await setup(t);
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', [P1])]})).status, 200);
  const before = version();
  const reject = async (parkings, why) => {
    const r = await save({...empty(), locations: [loc('here', '架空ロケ地', parkings)]});
    assert.equal(r.status, 422, `${why}: ${JSON.stringify(r.data)}`);
  };
  for (const mapUrl of ['http://example.invalid/maps/p1', 'javascript:alert(1)', 'HTTPS://example.invalid/', 'https://', 'https:// example.invalid/', 'example.invalid/maps', 'data:text/html,x', `https://example.invalid/${'a'.repeat(1000)}`])
    await reject([{...P1, mapUrl}], `リンク ${mapUrl.slice(0, 40)}`);
  await reject([{...P1, name: ''}], '地点名が空');
  await reject([{...P1, name: '   '}], '地点名が空白だけ');
  await reject([{address: '架空県'}], '地点名が無い');
  await reject([{...P1, name: 'x'.repeat(161)}], '地点名が長すぎる');
  await reject(Array.from({length: 21}, (_, n) => ({name: `架空駐車場${n + 1}`})), '21件');
  await reject({name: '架空'}, '並びでない');
  await reject(['架空駐車場'], '要素がオブジェクトでない');
  assert.equal(version(), before, '版は進まない');
  assert.deepEqual(view(await parkingsOf('here')), [P1], '断った保存は今の駐車場を変えない');
  // 上限ちょうど（20件）は通る
  assert.equal((await save({...empty(), locations: [loc('here', '架空ロケ地', Array.from({length: 20}, (_, n) => ({name: `架空駐車場${n + 1}`})))]})).status, 200);
  assert.equal(Number((await db.get('SELECT MAX(parking_no) n FROM production_location_parkings WHERE org_id=1 AND work_id=1')).n), 20);
});

test('日々スケを取り込み直しても、ロケ地に入れてあった駐車場は残る', async (t) => {
  const db = await openTestDb({t}), app = createApp({db, mode: 'local'});
  const source = JSON.parse(await readFile(new URL('../demo-fixtures/call-sheets/call-sheets-demo.json', import.meta.url), 'utf8'));
  const readPdf = async (name) => new TextEncoder().encode(`%PDF-1.4 架空 ${name}`);
  const call = createClient({app, cookie: await login(app, 'admin@openingnight.invalid')});
  const first = await importCallSheets(call, {...source, sheets: [source.sheets[0]]}, {readPdf});
  let production = await call('GET', `/production?workId=${first.workId}`);
  const locations = production.locations.map((l) => (l.key === 'park' ? {...l, parkings: [P1, P2]} : l));
  await call('PUT', `/production/${first.workId}`, {characters: production.characters, locations, sceneDetails: production.sceneDetails, appearances: production.appearances,
    looks: production.looks, sceneLooks: production.sceneLooks, daySlots: production.daySlots, calls: production.calls}, {'if-match': String(production.version)});

  const result = await importCallSheets(call, source, {readPdf});
  assert.equal(result.applied.length, source.sheets.length - 1, '残りの版を取り込んだ（制作の保存が走った）');
  production = await call('GET', `/production?workId=${first.workId}`);
  assert.deepEqual(view(production.locations.find((l) => l.key === 'park').parkings), [P1, P2]);
  assert.deepEqual(production.locations.find((l) => l.key === 'station').parkings, []);
});

// 画面と受け口を通らない書き込み（一括の取り込み・スクリプト）でも破れない約束は DB の制約が守る
test('DB はロケ地の無い駐車場・https:// で始まらないリンク・空の地点名・0番を断り、ロケ地を消すと駐車場も消える', async (t) => {
  const db = await openTestDb({t});
  await db.run("INSERT INTO production_locations(org_id,work_id,key,name) VALUES(1,1,'here','架空ロケ地')");
  const insert = (values) => db.run('INSERT INTO production_location_parkings(org_id,work_id,location_key,parking_no,name,address,map_url,note) VALUES(?,?,?,?,?,?,?,?)', values);
  await assert.rejects(insert([1, 1, 'missing', 1, '架空駐車場', null, null, null]), (e) => e.dbError?.kind === 'foreign_key');
  await assert.rejects(insert([1, 2, 'here', 1, '架空駐車場', null, null, null]), (e) => e.dbError?.kind === 'foreign_key', '別の作品のロケ地は指せない');
  for (const url of ['http://example.invalid/', 'javascript:alert(1)', 'https://'])
    await assert.rejects(insert([1, 1, 'here', 1, '架空駐車場', null, url, null]), (e) => e.dbError?.kind === 'check', url);
  await assert.rejects(insert([1, 1, 'here', 1, ' ', null, null, null]), (e) => e.dbError?.kind === 'check');
  await assert.rejects(insert([1, 1, 'here', 0, '架空駐車場', null, null, null]), (e) => e.dbError?.kind === 'check');
  await assert.rejects(insert([1, 1, 'here', 1, '架空駐車場', '', null, null]), (e) => e.dbError?.kind === 'check', '空の住所は NULL で持つ');
  assert.equal((await insert([1, 1, 'here', 1, '架空駐車場', '架空県', 'https://example.invalid/m', null])).changes, 1);
  await assert.rejects(insert([1, 1, 'here', 1, '架空駐車場2', null, null, null]), (e) => e.dbError?.kind === 'unique', '同じロケ地に同じ番号は2つ持てない');
  await db.run("DELETE FROM production_locations WHERE org_id=1 AND work_id=1 AND key='here'");
  assert.equal((await db.get('SELECT COUNT(*) n FROM production_location_parkings')).n, 0);
  assert.deepEqual(await foreignKeyViolations(db), []);
});
