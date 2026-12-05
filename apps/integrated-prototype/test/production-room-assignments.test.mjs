// 役の格と部屋割り（移行 20261126T1948。会社ルートの plans/2026-11-23-location-scout.md の手順5b）の受け口と表。
// 出る人（R6）と入り・格の保存・割り振りの案を保存して確定・版の止め・入力の拒否・制作の保存と配置図とのかみ合わせ・同時の書き込みを、
// SQLite と PostgreSQL の両方で確かめる（ON_TEST_DB）。名前・日付は架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {foreignKeyViolations, openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {assignRooms} from '../src/production/location-layouts/room-assignment-model.mjs';

async function login(app, email) {
  const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}
async function call(app, cookie, path, method = 'GET', payload, headers = {}) {
  const response = await app.request(`/api${path}`, {method, headers: {cookie, ...(payload ? {'content-type': 'application/json'} : {}), ...headers}, body: payload ? JSON.stringify(payload) : undefined});
  return {status: response.status, data: await response.json()};
}
const DAY = 811, OTHER_DAY = 812;
// 架空の俳優5人（計画の受け入れの形）。花子は主演、一郎は準主演、次郎・三子は脇役、四郎は格を付けない
const CAST = [['hanako', '役 春', '架空 花子'], ['ichiro', '役 夏', '架空 一郎'], ['jiro', '役 秋', '架空 次郎'], ['sanko', '役 冬', '架空 三子'], ['shiro', '役 雪', '架空 四郎'], ['goro', '役 霧', '架空 五郎']];
const characters = () => CAST.map(([key, name, actor_name]) => ({key, name, actor_name}));
const calls = () => [['hanako', '07:30'], ['ichiro', '08:00'], ['jiro', '08:10'], ['sanko', '09:00'], ['shiro', '08:00']]
  .map(([character_key, hhmm]) => ({day_id: DAY, character_key, call_time: `2026-12-05T${hhmm}`}));
const graph = (patch = {}) => ({
  characters: characters(), locations: [{key: 'here', name: '架空スタジオ'}, {key: 'there', name: '架空公民館'}],
  sceneDetails: [{scene_id: 921, location_key: 'here'}, {scene_id: 922, location_key: 'here'}, {scene_id: 923, location_key: 'there'}],
  // 921 に花子・一郎・次郎、922 に三子・四郎（同じ日・同じロケ地）。923（別のロケ地）に五郎
  appearances: [['hanako', 921], ['ichiro', 921], ['jiro', 921], ['sanko', 922], ['shiro', 922], ['goro', 923]].map(([character_key, scene_id]) => ({scene_id, character_key})),
  looks: [], sceneLooks: [], daySlots: [], calls: calls(), ...patch,
});
const zone = (name, capacity, x, kind = 'green_room') => ({kind, name, x, y: 6000, w: 1500, h: 2000, capacity, equipment: []});
const ROOMS = () => [zone('控室A', 1, 0), zone('控室B', 2, 2000), zone('控室C', 2, 4000), zone('メイク', null, 6000, 'makeup_room'), zone('演出ベース', null, 8000, 'director_base')];
// 保存済みの配置図を直すときは、区画の識別子（z1〜z5）を付けて送る（識別子の無い区画は新しい区画になる）
const SAVED_ROOMS = () => ROOMS().map((z, i) => ({...z, key: `z${i + 1}`}));

async function setup(t, {email = 'production@openingnight.invalid', layout = true} = {}) {
  const db = await openTestDb({t});
  for (const [id, no] of [[921, '1'], [922, '2'], [923, '3']]) await db.run('INSERT INTO scenes(id,org_id,project_id,work_id,scene_no,synopsis) VALUES(?,1,1,1,?,?)', [id, no, '架空']);
  for (const [id, date] of [[DAY, '2026-12-05'], [OTHER_DAY, '2026-12-06']]) await db.run('INSERT INTO shooting_days(id,org_id,project_id,work_id,shoot_date,unit,label,created_by) VALUES(?,1,1,1,?,?,?,1)', [id, date, 'A班', `${date}の撮影`]);
  await db.run('INSERT INTO day_scene_assignments(org_id,work_id,shooting_day_id,scene_id,sequence_order) VALUES(1,1,?,921,1),(1,1,?,922,2),(1,1,?,923,1)', [DAY, DAY, OTHER_DAY]);
  const app = createApp({db, mode: 'local'});
  const cookie = await login(app, email);
  let version = 0;
  const saveProduction = async (g, headers) => {
    const r = await call(app, cookie, '/production/1', 'PUT', g, headers ?? {'If-Match': String(version)});
    if (r.status === 200) version = r.data.version;
    return r;
  };
  const putLayout = (ver, zones) => call(app, cookie, '/production/1/location-layouts/here', 'PUT', {smoking: 'unverified', zones, wires: []}, {'If-Match': String(ver)});
  const read = async (key = 'here') => (await call(app, cookie, `/production/1/room-assignments?locationKey=${key}`)).data;
  const putRooms = (ver, payload, dayId = DAY) => call(app, cookie, `/production/1/room-assignments/${dayId}/here`, 'PUT', payload, ver == null ? {} : {'If-Match': String(ver)});
  const putTiers = (ver, tiers) => call(app, cookie, '/production/1/character-tiers', 'PUT', {tiers}, ver == null ? {} : {'If-Match': String(ver)});
  const count = async (table) => Number((await db.get(`SELECT COUNT(*) AS n FROM ${table} WHERE org_id=1 AND work_id=1`)).n);
  if (email === 'production@openingnight.invalid') {
    assert.equal((await saveProduction(graph())).status, 200);
    if (layout) assert.equal((await putLayout(0, ROOMS())).status, 200);
  }
  return {db, app, cookie, saveProduction, putLayout, read, putRooms, putTiers, count};
}
const TIERS = [['hanako', 'lead'], ['ichiro', 'second_lead'], ['jiro', 'supporting'], ['sanko', 'supporting']].map(([characterKey, tier]) => ({characterKey, tier}));
const proposal = (view) => { const day = view.days.find((d) => d.dayId === DAY); return assignRooms({people: day.people, zones: view.zones}); };

test('出る人はその日にそのロケ地のシーンに出る役だけ（R6）。入りは日々スケの入りで、無い人は null。格はまだ付いていない', async (t) => {
  const {read} = await setup(t);
  const view = await read();
  assert.deepEqual(view.days.map((d) => [d.dayId, d.date]), [[DAY, '2026-12-05']], '別のロケ地だけの日は出ない');
  assert.deepEqual(view.days[0].people.map((p) => [p.key, p.actorName, p.tier, p.callTime]), [
    ['hanako', '架空 花子', null, '2026-12-05T07:30'], ['ichiro', '架空 一郎', null, '2026-12-05T08:00'], ['jiro', '架空 次郎', null, '2026-12-05T08:10'],
    ['sanko', '架空 三子', null, '2026-12-05T09:00'], ['shiro', '架空 四郎', null, '2026-12-05T08:00'],
  ]);
  assert.deepEqual([view.days[0].assignment, view.tierVersion, view.canWrite, view.zones.filter((z) => z.kind === 'green_room').map((z) => [z.key, z.capacity])],
    [null, 0, true, [['z1', 1], ['z2', 2], ['z3', 2]]]);
  assert.deepEqual((await read('there')).days.map((d) => [d.dayId, d.people.map((p) => p.key)]), [[OTHER_DAY, ['goro']]]);
});

test('計画の受け入れ: 格を付けて「割り振る」の案を保存すると1人ずつ当てた基準の番号が残る。要確認（格の無い人）が残る間は確定できず（422 と理由）、直すと確定でき、誰がいつ確定したかが残る', async (t) => {
  const {read, putRooms, putTiers, db} = await setup(t);
  const tiers = await putTiers(0, TIERS);
  assert.deepEqual([tiers.status, tiers.data.version], [200, 1]);
  const view = await read();
  assert.deepEqual(view.tiers, {hanako: 'lead', ichiro: 'second_lead', jiro: 'supporting', sanko: 'supporting'});
  const plan = proposal(view);
  assert.deepEqual(plan.unassignable, [{characterKey: 'shiro', reason: 'tier_missing', rules: 'R3'}]);
  const refused = await putRooms(0, {rows: plan.rows, confirm: true});
  assert.deepEqual([refused.status, refused.data.error, refused.data.details], [422, '要確認が残っているので確定できません', {alerts: ['架空 四郎の格が未設定']}]);
  const saved = await putRooms(0, {rows: plan.rows});
  assert.deepEqual([saved.status, saved.data], [200, {ok: true, version: 1, confirmed: false}], JSON.stringify(saved.data));
  let day = (await read()).days[0];
  assert.deepEqual(day.assignment.rows.map((r) => [r.characterKey, r.zoneKey, r.rules, r.source]), [
    ['hanako', 'z1', 'R1', 'auto'], ['ichiro', 'z2', 'R4・R5', 'auto'], ['jiro', 'z2', 'R2・R5', 'auto'], ['sanko', 'z3', 'R2', 'auto'], ['shiro', null, 'R3', 'auto'],
  ]);
  assert.equal(day.alerts, 1, '要確認は格の無い四郎の1件');
  assert.equal((await putTiers(1, [{characterKey: 'shiro', tier: 'other'}])).status, 200);
  const rows = plan.rows.map((r) => (r.characterKey === 'shiro' ? {...r, zoneKey: 'z3', rules: null, source: 'manual', reason: '空き（架空）'} : r));
  const confirmed = await putRooms(1, {rows, confirm: true});
  assert.deepEqual([confirmed.status, confirmed.data.confirmed], [200, true], JSON.stringify(confirmed.data));
  day = (await read()).days[0];
  assert.equal(day.assignment.version, 2);
  assert.equal(day.assignment.stale, false);
  assert.match(day.assignment.confirmedAt, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.equal(day.assignment.confirmedName, (await db.get("SELECT display_name FROM users WHERE email='production@openingnight.invalid'")).display_name);
  assert.equal(day.alerts, 0);
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('人が直した行は manual で理由を1行残せる。確定せずに保存すると確定の印は外れる。版は If-Match で止める（無ければ 428、古ければ 409）', async (t) => {
  const {read, putRooms, putTiers} = await setup(t);
  await putTiers(0, [...TIERS, {characterKey: 'shiro', tier: 'other'}]);
  const plan = proposal(await read());
  assert.equal((await putRooms(null, {rows: plan.rows})).status, 428);
  assert.equal((await putRooms(1, {rows: plan.rows})).status, 409, '新しい部屋割りに版1は古い');
  assert.equal((await putRooms(0, {rows: plan.rows, confirm: true})).status, 200);
  const rows = plan.rows.map((r) => (r.characterKey === 'shiro' ? {...r, zoneKey: 'z2', rules: null, source: 'manual', reason: '事務所の希望（架空）'} : r.characterKey === 'jiro' ? {...r, zoneKey: 'z3', rules: null, source: 'manual'} : r));
  assert.equal((await putRooms(0, {rows})).status, 409, '読んだ版より古い');
  const second = await putRooms(1, {rows});
  assert.deepEqual([second.status, second.data.version, second.data.confirmed], [200, 2, false]);
  const day = (await read()).days[0];
  assert.deepEqual(day.assignment.rows.find((r) => r.characterKey === 'shiro'), {characterKey: 'shiro', zoneKey: 'z2', rules: null, source: 'manual', reason: '事務所の希望（架空）'});
  assert.deepEqual([day.assignment.confirmedAt, day.assignment.confirmedName], [null, null]);
});

test('入力の拒否: 定員を超える・控室でない区画・この日に出ない役は 422、配置図が無い・この日にこのロケ地のシーンが無い・無い撮影日は 404 で、何も書かない', async (t) => {
  const {read, putRooms, count} = await setup(t);
  const people = (await read()).days[0].people;
  const row = (characterKey, zoneKey) => ({characterKey, zoneKey, rules: null, source: 'manual'});
  const over = await putRooms(0, {rows: [row('hanako', 'z1'), row('ichiro', 'z1')]});
  assert.deepEqual([over.status, over.data.error], [422, '控室Aは定員1人です']);
  assert.equal((await putRooms(0, {rows: [row('hanako', 'z4')]})).status, 422, 'メイクルームは部屋割りの部屋にしない');
  assert.equal((await putRooms(0, {rows: [row('goro', null)]})).status, 422, '五郎はこの日にこのロケ地に出ない');
  assert.equal((await putRooms(0, {rows: people.map((p) => row(p.key, null))}, OTHER_DAY)).status, 404);
  assert.equal((await putRooms(0, {rows: []}, 999)).status, 404);
  assert.equal(await count('production_room_assignments'), 0);
  const fresh = await setup(t, {layout: false});
  const none = await fresh.putRooms(0, {rows: []});
  assert.deepEqual([none.status, none.data.error], [404, '配置図がありません。先に控室を置いて配置図を保存してください']);
});

test('格の保存: 版で止め（無ければ 428、古ければ 409）、無い役は 422、null で外す。制作の保存で役を入れ直しても格と部屋割りは残る', async (t) => {
  const {read, putRooms, putTiers, saveProduction, count} = await setup(t);
  assert.equal((await putTiers(null, TIERS)).status, 428);
  assert.equal((await putTiers(0, [{characterKey: 'nobody', tier: 'lead'}])).status, 422);
  assert.equal((await putTiers(0, TIERS)).status, 200);
  assert.equal((await putTiers(0, TIERS)).status, 409);
  assert.equal((await putTiers(1, [{characterKey: 'sanko', tier: null}, {characterKey: 'shiro', tier: 'other'}])).status, 200);
  assert.deepEqual((await read()).tiers, {hanako: 'lead', ichiro: 'second_lead', jiro: 'supporting', shiro: 'other'});
  assert.equal((await putRooms(0, {rows: proposal(await read()).rows})).status, 200);
  assert.equal((await saveProduction(graph({calls: []}))).status, 200, '制作の保存（役・入りを消して入れ直す）は止まらない');
  const view = await read();
  assert.deepEqual([view.tiers.hanako, view.days[0].assignment.rows.length, await count('production_character_tiers')], ['lead', 5, 4]);
  assert.equal(view.days[0].people.find((p) => p.key === 'jiro').callTime, null, '入りを消せば入りは null（推し量らない）');
});

test('役が出なくなった・区画が配置図から消えたときは、部屋割りを消さずに要確認に数える', async (t) => {
  const {read, putRooms, putTiers, saveProduction, putLayout} = await setup(t);
  await putTiers(0, TIERS);
  await putRooms(0, {rows: proposal(await read()).rows});
  const g = graph();
  assert.equal((await saveProduction({...g, appearances: g.appearances.filter((a) => a.character_key !== 'jiro')})).status, 200);
  assert.equal((await read()).days[0].alerts, 2, '格の無い四郎と、出なくなった次郎');
  assert.equal((await putLayout(1, SAVED_ROOMS().filter((z) => z.name !== '控室C'))).status, 200);
  const day = (await read()).days[0];
  assert.deepEqual([day.alerts, day.assignment.rows.length], [3, 5], '消えた控室Cの三子も数える');
});

test('部屋割りの保存の batch: 読んだあとに配置図が直されたら 409（配置図の版の止め）で止め、部屋割りを作らない', async (t) => {
  const {db, read, putRooms, putTiers, putLayout, count} = await setup(t);
  await putTiers(0, TIERS);
  const plan = proposal(await read());
  const original = db.batch.bind(db);
  let edited = null;
  db.batch = async (statements) => {
    if (!edited && statements.some((s) => /production_room_assignment_rows/.test(s.sql))) {
      db.batch = original;
      edited = await putLayout(1, SAVED_ROOMS().map((z) => (z.name === '控室A' ? {...z, capacity: 2} : z)));
      assert.equal(edited.status, 200);
    }
    return original(statements);
  };
  const r = await putRooms(0, {rows: plan.rows});
  db.batch = original;
  assert.deepEqual([r.status, await count('production_room_assignments')], [409, 0]);
});

test('配置図に部屋割りがあれば、区画を全部外しても制作の保存でそのロケ地を外せない（422）。配置図を消すと部屋割りも消え、外せる', async (t) => {
  const {app, cookie, read, putRooms, putTiers, putLayout, saveProduction, count} = await setup(t);
  await putTiers(0, TIERS);
  await putRooms(0, {rows: proposal(await read()).rows});
  assert.equal((await putLayout(1, [])).status, 200);
  const g = graph(), keep = (key) => key !== 'here';
  const without = {...g, locations: g.locations.filter((l) => keep(l.key)), sceneDetails: g.sceneDetails.map((s) => (s.location_key === 'here' ? {...s, location_key: null} : s))};
  const refused = await saveProduction(without);
  assert.deepEqual([refused.status, refused.data.details], [422, {layoutBlocked: ['here']}]);
  assert.equal((await call(app, cookie, '/production/1/location-layouts/here', 'DELETE', undefined, {'If-Match': '2'})).status, 200);
  assert.deepEqual([await count('production_room_assignments'), await count('production_room_assignment_rows')], [0, 0]);
  assert.equal((await saveProduction(without)).status, 200);
});

test('制作の保存の batch: 読んだあとに、外すロケ地の空の配置図に部屋割りが作られたら 409 で止め、部屋割りを消さない', async (t) => {
  const {db, read, putRooms, saveProduction, putLayout, count} = await setup(t, {layout: false});
  // 区画の無い配置図（中身なし）。部屋割りは全員「部屋なし」で作れる
  assert.equal((await putLayout(0, [])).status, 200);
  const people = (await read()).days[0].people;
  const g = graph(), without = {...g, locations: g.locations.filter((l) => l.key !== 'here'), sceneDetails: g.sceneDetails.map((s) => (s.location_key === 'here' ? {...s, location_key: null} : s))};
  const original = db.batch.bind(db);
  let created = null;
  db.batch = async (statements) => {
    if (!created && statements.some((s) => /DELETE FROM production_locations WHERE/.test(s.sql))) {
      db.batch = original;
      created = await putRooms(0, {rows: people.map((p) => ({characterKey: p.key, zoneKey: null, rules: null, source: 'manual'}))});
      assert.equal(created.status, 200, JSON.stringify(created.data));
    }
    return original(statements);
  };
  const r = await saveProduction(without);
  db.batch = original;
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(await count('production_room_assignments'), 1, '作った部屋割りは残る');
});

test('同じ版の部屋割りを同時に直すと、通るのは1つだけで、残るのは通った側の行', {concurrency: false}, async (t) => {
  const {read, putRooms, putTiers} = await setup(t);
  await putTiers(0, TIERS);
  const plan = proposal(await read());
  await putRooms(0, {rows: plan.rows});
  const bodies = [
    {rows: plan.rows.map((r) => (r.characterKey === 'shiro' ? {...r, zoneKey: 'z3', rules: null, source: 'manual', reason: '甲'} : r))},
    {rows: plan.rows.map((r) => (r.characterKey === 'sanko' ? {...r, zoneKey: null, rules: null, source: 'manual', reason: '乙'} : r))},
  ];
  const results = await Promise.all(bodies.map((b) => putRooms(1, b)));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const winner = bodies[results.findIndex((r) => r.status === 200)];
  const day = (await read()).days[0];
  assert.deepEqual([day.assignment.version, day.assignment.rows.map((r) => [r.characterKey, r.zoneKey, r.reason])], [2, winner.rows.map((r) => [r.characterKey, r.zoneKey, r.reason ?? null])]);
});

test('同じ版の格を同時に直すと、通るのは1つだけ', {concurrency: false}, async (t) => {
  const {read, putTiers} = await setup(t);
  await putTiers(0, TIERS);
  const results = await Promise.all([putTiers(1, [{characterKey: 'shiro', tier: 'other'}]), putTiers(1, [{characterKey: 'shiro', tier: 'supporting'}])]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await read()).tiers.shiro, results[0].status === 200 ? 'other' : 'supporting');
});

test('部屋割りと格を読む・直すのは制作のデータと同じ人だけ。別の組織の人は 403', async (t) => {
  const {app, read, putTiers} = await setup(t);
  await putTiers(0, TIERS);
  const plan = proposal(await read());
  const outsider = await login(app, 'outsider@other.invalid');
  assert.equal((await call(app, outsider, '/production/1/room-assignments?locationKey=here')).status, 403);
  assert.equal((await call(app, outsider, `/production/1/room-assignments/${DAY}/here`, 'PUT', {rows: plan.rows}, {'If-Match': '0'})).status, 403);
  assert.equal((await call(app, outsider, '/production/1/character-tiers', 'PUT', {tiers: TIERS}, {'If-Match': '1'})).status, 403);
});

test('確定は要確認が0のときだけ。空の行で確定すると、出る人ぜんいんの「部屋が決まっていない」を理由に 422 で、何も書かない', async (t) => {
  const {putRooms, putTiers, count} = await setup(t);
  await putTiers(0, [...TIERS, {characterKey: 'shiro', tier: 'other'}]);
  const r = await putRooms(0, {rows: [], confirm: true});
  assert.equal(r.status, 422);
  assert.deepEqual(r.data.details.alerts, ['架空 花子', '架空 一郎', '架空 次郎', '架空 三子', '架空 四郎'].map((who) => `${who}の部屋が決まっていない`));
  assert.equal(await count('production_room_assignments'), 0);
});

test('確定のあとに格・入り・控室が変わると「確定のあとに変わった」を要確認に数え、確定のままに見せない。確定し直すと消える', async (t) => {
  const {read, putRooms, putTiers, saveProduction, putLayout} = await setup(t);
  await putTiers(0, [...TIERS, {characterKey: 'shiro', tier: 'other'}]);
  const plan = proposal(await read());
  assert.equal((await putRooms(0, {rows: plan.rows, confirm: true})).status, 200);
  const stale = async () => { const d = (await read()).days[0]; return [d.assignment.stale, d.alerts]; };
  assert.deepEqual(await stale(), [false, 0]);
  assert.equal((await putTiers(1, [{characterKey: 'sanko', tier: 'other'}])).status, 200);
  assert.deepEqual(await stale(), [true, 1], '格が変わった');
  assert.equal((await putRooms(1, {rows: proposal(await read()).rows, confirm: true})).status, 200);
  assert.deepEqual(await stale(), [false, 0]);
  assert.equal((await saveProduction(graph({calls: calls().map((c) => (c.character_key === 'jiro' ? {...c, call_time: '2026-12-05T10:00'} : c))}))).status, 200);
  assert.deepEqual(await stale(), [true, 1], '入りが変わった');
  assert.equal((await putRooms(2, {rows: proposal(await read()).rows, confirm: true})).status, 200);
  assert.equal((await putLayout(1, SAVED_ROOMS().map((z) => (z.name === '控室C' ? {...z, capacity: 3} : z)))).status, 200);
  assert.deepEqual(await stale(), [true, 1], '控室の定員が変わった');
});

test('保存のとき、サーバーが割り振りの案を作り直し、案と同じ行だけを auto で残す。番号を書き換えた auto の行は人の直し（manual・番号なし）になる', async (t) => {
  const {read, putRooms, putTiers} = await setup(t);
  await putTiers(0, TIERS);
  const plan = proposal(await read());
  const forged = plan.rows.map((r) => (r.characterKey === 'hanako' ? {...r, rules: 'R2'} : r.characterKey === 'sanko' ? {...r, zoneKey: null, rules: 'R10'} : r));
  assert.equal((await putRooms(0, {rows: forged})).status, 200);
  const rows = (await read()).days[0].assignment.rows;
  assert.deepEqual(rows.map((r) => [r.characterKey, r.zoneKey, r.rules, r.source]), [
    ['hanako', 'z1', null, 'manual'], ['ichiro', 'z2', 'R4・R5', 'auto'], ['jiro', 'z2', 'R2・R5', 'auto'], ['sanko', null, null, 'manual'], ['shiro', null, 'R3', 'auto'],
  ]);
});

test('制作の版で止める: 画面が読んだ制作の版が古ければ 409。保存の batch の間に制作の保存（出演の入れ替え）が入っても 409 で、出なくなった人の部屋割りを作らない', async (t) => {
  const {db, read, putRooms, putTiers, saveProduction, count} = await setup(t);
  await putTiers(0, TIERS);
  const view = await read();
  assert.equal(view.productionVersion, 1);
  const plan = proposal(view);
  assert.equal((await putRooms(0, {rows: plan.rows, productionVersion: 0})).status, 409, '読んだ制作の版が古い');
  const g = graph();
  const original = db.batch.bind(db);
  let changed = null;
  db.batch = async (statements) => {
    if (!changed && statements.some((s) => /production_room_assignment_rows/.test(s.sql))) {
      db.batch = original;
      changed = await saveProduction({...g, appearances: g.appearances.filter((a) => a.character_key !== 'jiro')});
      assert.equal(changed.status, 200, JSON.stringify(changed.data));
    }
    return original(statements);
  };
  const r = await putRooms(0, {rows: plan.rows, productionVersion: 1});
  db.batch = original;
  assert.deepEqual([r.status, await count('production_room_assignments')], [409, 0]);
});

test('制作の保存で消した役の格は消え、同じ識別子で足し直した役は格の無いまま（前の役の格を受け継がない）', async (t) => {
  const {read, putTiers, saveProduction, count} = await setup(t);
  await putTiers(0, [...TIERS, {characterKey: 'shiro', tier: 'other'}]);
  const g = graph();
  assert.equal((await saveProduction({...g, characters: g.characters.filter((c) => c.key !== 'shiro'), appearances: g.appearances.filter((a) => a.character_key !== 'shiro'),
    calls: g.calls.filter((c) => c.character_key !== 'shiro')})).status, 200);
  assert.equal(await count('production_character_tiers'), 4);
  assert.equal((await saveProduction(graph())).status, 200);
  assert.equal((await read()).days[0].people.find((p) => p.key === 'shiro').tier, null);
});

test('部屋割りと格の本文・行の知らない欄は 400 で、欄の名前（rows.番号.欄・tiers.番号.欄）を返し、何も書かない', async (t) => {
  const {read, putRooms, putTiers, count} = await setup(t);
  const view = await read();
  const rows = proposal(view).rows;
  const top = await putRooms(0, {rows, confirm: false, memo: '架空'});
  assert.equal(top.status, 400, JSON.stringify(top.data));
  assert.deepEqual(top.data.details.map((e) => e.field), ['memo']);
  const row = await putRooms(0, {rows: [{...rows[0], room: '控室A'}, ...rows.slice(1)]});
  assert.equal(row.status, 400, JSON.stringify(row.data));
  assert.deepEqual(row.data.details.map((e) => [e.field, e.allowed]), [['rows.0.room', ['characterKey', 'zoneKey', 'rules', 'source', 'reason']]]);
  assert.equal(await count('production_room_assignments'), 0);
  const tiers = await putTiers(0, [{characterKey: 'hanako', tier: 'lead', rank: 1}]);
  assert.equal(tiers.status, 400, JSON.stringify(tiers.data));
  assert.deepEqual(tiers.data.details.map((e) => [e.field, e.allowed]), [['tiers.0.rank', ['characterKey', 'tier']]]);
  assert.equal(await count('production_character_tiers'), 0);
});
