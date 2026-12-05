// 撮影日の詳細に出すロケ地（会社ルートの plans/2026-11-23-location-scout.md の手順7）の純関数。
// 撮影日に使うロケ地ごとの配置図・その日の部屋割り・地点と写真・駐車場・喫煙・その日の道路使用を1つの形にまとめること、
// 印刷（A4 縦・白黒）に配置図と部屋の表が入ることを確かめる。期待値は計画の手順7の受け入れ基準から作る。名前・住所は架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {dayLocationsPrintHtml, dayLocationsView, layoutFigureSvg, roomListRows, roomStatus} from '../src/production/day-locations/day-locations-model.mjs';

const DAY = {id: 7, shoot_date: '2026-12-05', unit: 'A班', label: '架空の1日目'};
const zone = (location_key, zone_key, zone_no, kind, name, capacity, x = 0) => ({location_key, zone_key, zone_no, kind, name, capacity, x_e4: x, y_e4: 0, w_e4: 2000, h_e4: 2000, note: null});
const request = (key, location_key, point_key, starts_on, ends_on, state = 'requested', application_id = null) => ({
  org_id: 1, work_id: 1, request_key: key, location_key, point_key, version: 1, state, lines_json: '[[[35000000,139000000],[35001000,139000000]]]', sketch_document_id: null,
  sketch_strokes_json: null, starts_on, ends_on, start_time: '09:00', end_time: '12:00', sidewalk_width_cm: null, use_width_cm: 250, length_cm: null, note: null,
  application_id, requested_by: 1, created_at: '2026-11-20 00:00:00', updated_by: 1, updated_at: '2026-11-20 00:00:00',
});
const source = (patch = {}) => ({
  day: DAY,
  // 順1・3 が 架空スタジオ、順2 が 架空公民館、順4 はロケ地なし
  dayScenes: [
    {scene_id: 11, sequence_order: 1, scene_no: '1', location_key: 'studio'}, {scene_id: 12, sequence_order: 2, scene_no: '2', location_key: 'hall'},
    {scene_id: 13, sequence_order: 3, scene_no: '3', location_key: 'studio'}, {scene_id: 14, sequence_order: 4, scene_no: '4', location_key: null},
  ],
  locations: [
    {key: 'hall', name: '架空公民館', address: '架空県架空市2-2', floor: null, green_room: null, parking: null, facilities: null, contact: null, note: null},
    {key: 'studio', name: '架空スタジオ', address: '架空県架空市1-1', floor: '2階', green_room: null, parking: null, facilities: null, contact: null, note: null},
  ],
  parkings: [{location_key: 'studio', parking_no: 1, name: '架空P', address: '架空県架空市1-3', map_url: null, note: '2台'}],
  points: [{location_key: 'studio', point_key: 'gate', point_no: 1, name: '正門', lat_e6: 35000000, lng_e6: 139000000, map_url: null, note: null},
    {location_key: 'studio', point_key: 'back', point_no: 2, name: '裏口', lat_e6: null, lng_e6: null, map_url: null, note: null}],
  pointPhotos: [{location_key: 'studio', point_key: 'gate', photo_no: 1, document_id: 51, file_name: '正門.jpg'}],
  plans: [{location_key: 'studio', strokes_json: JSON.stringify([{tool: 'pen', width: 0.004, points: [{x: 0.1, y: 0.1}, {x: 0.5, y: 0.1}]}])}],
  layoutHeads: [{location_key: 'studio', version: 3, smoking: 'yes'}],
  zones: [zone('studio', 'z1', 1, 'green_room', '控室A', 1), zone('studio', 'z2', 2, 'green_room', '控室B', 2, 2500), zone('studio', 'z3', 3, 'smoking', '喫煙所', null, 5000)],
  equipment: [{location_key: 'studio', zone_key: 'z1', equipment_key: 'e1', equipment_no: 1, name: '姿見', quantity: 1, note: null}],
  wires: [{location_key: 'studio', wire_no: 1, kind: 'video', points_json: '[[100,100],[4000,100]]'}],
  layoutPhotos: [],
  appearances: [{scene_id: 11, character_key: 'hana'}, {scene_id: 13, character_key: 'ichi'}, {scene_id: 13, character_key: 'jiro'}, {scene_id: 12, character_key: 'goro'}],
  characters: [{key: 'goro', name: '役 霧', actor_name: '架空 五郎'}, {key: 'hana', name: '役 春', actor_name: '架空 花子'}, {key: 'ichi', name: '役 夏', actor_name: '架空 一郎'}, {key: 'jiro', name: '役 秋', actor_name: '架空 次郎'}],
  calls: [{day_id: 7, character_key: 'hana', call_time: '2026-12-05T07:30'}, {day_id: 7, character_key: 'ichi', call_time: '2026-12-05T08:00'}, {day_id: 7, character_key: 'jiro', call_time: '2026-12-05T08:10'}],
  tierVersion: 1,
  tiers: [{character_key: 'hana', tier: 'lead'}, {character_key: 'ichi', tier: 'supporting'}, {character_key: 'jiro', tier: 'supporting'}],
  roomHeads: [{location_key: 'studio', day_id: 7, version: 2, confirmed_at: null, confirmed_inputs: null, confirmed_name: null}],
  roomRows: [
    {location_key: 'studio', day_id: 7, character_key: 'hana', row_no: 1, zone_key: 'z1', rules: 'R1', source: 'auto', reason: null},
    {location_key: 'studio', day_id: 7, character_key: 'ichi', row_no: 2, zone_key: 'z2', rules: 'R2・R5', source: 'auto', reason: null},
    {location_key: 'studio', day_id: 7, character_key: 'jiro', row_no: 3, zone_key: null, rules: null, source: 'manual', reason: null},
  ],
  productionVersion: 9,
  requests: [
    request('r-on', 'studio', 'gate', '2026-12-05', '2026-12-05', 'drafted', 31),
    request('r-span', 'studio', 'back', '2026-12-04', '2026-12-06'),
    request('r-other-day', 'studio', 'gate', '2026-12-06', '2026-12-06'),
    request('r-withdrawn', 'studio', 'gate', '2026-12-05', '2026-12-05', 'withdrawn'),
    request('r-hall', 'hall', 'none', '2026-12-05', '2026-12-05'),
  ],
  versions: [{application_id: 31, version_no: 2, office_id: 4, place: '架空県架空市1-1（正門）', state: 'submitted'}],
  offices: [{id: 4, name: '架空警察署', lead_business_days: 1}],
  ...patch,
});

test('撮影日のロケ地は、その日のシーンの順（最初に出る順）に並び、各ロケ地にその日のシーンが付く。ロケ地の無いシーンは別に出る', () => {
  const view = dayLocationsView(source(), {today: '2026-11-24'});
  assert.deepEqual(view.day, {id: 7, date: '2026-12-05', unit: 'A班', label: '架空の1日目'});
  assert.deepEqual(view.locations.map((l) => [l.key, l.name, l.scenes.map((s) => s.sceneNo)]), [['studio', '架空スタジオ', ['1', '3']], ['hall', '架空公民館', ['2']]]);
  assert.deepEqual(view.unplaced, [{sceneId: 14, sceneNo: '4'}]);
});

test('撮影日が無ければ null を返す（受け口は有無を見せず 404 にする）', () => {
  assert.equal(dayLocationsView(source({day: null}), {today: '2026-11-24'}), null);
});

test('ロケ地ごとに、地点と写真・駐車場・手書きの線・配置図（区画・配線・備品）・喫煙が付く。配置図の無いロケ地は layout が null で喫煙は未確認', () => {
  const [studio, hall] = dayLocationsView(source(), {today: '2026-11-24'}).locations;
  assert.deepEqual(studio.points.map((p) => [p.key, p.name, p.lat, p.photos.map((ph) => ph.documentId)]), [['gate', '正門', 35, [51]], ['back', '裏口', null, []]]);
  assert.deepEqual(studio.parkings, [{no: 1, name: '架空P', address: '架空県架空市1-3', mapUrl: null, note: '2台'}]);
  assert.equal(studio.plan.length, 1);
  assert.deepEqual([studio.layout.version, studio.layout.zones.map((z) => z.name), studio.layout.wires.map((w) => w.kind), studio.layout.zones[0].equipment.map((e) => e.name)],
    [3, ['控室A', '控室B', '喫煙所'], ['video'], ['姿見']]);
  assert.equal(studio.smoking, 'yes');
  assert.deepEqual([hall.layout, hall.smoking, hall.points, hall.parkings, hall.plan], [null, 'unverified', [], [], []]);
});

test('部屋割りはその日の分だけで、出る人はその日にそのロケ地のシーンに出る役（R6）。部屋の決まっていない人は要確認に数える', () => {
  const [studio, hall] = dayLocationsView(source(), {today: '2026-11-24'}).locations;
  assert.deepEqual(studio.rooms.days.map((d) => d.dayId), [7]);
  const day = studio.rooms.days[0];
  assert.deepEqual(day.people.map((p) => p.key), ['hana', 'ichi', 'jiro'], '公民館に出る五郎は入らない');
  assert.equal(day.assignment.version, 2);
  assert.equal(day.alerts, 1, '次郎の部屋が決まっていない');
  assert.deepEqual(hall.rooms.days[0].people.map((p) => p.key), ['goro']);
  assert.equal(hall.rooms.days[0].assignment, null);
  assert.deepEqual(roomStatus(day), {label: '未確定', alerts: 1});
  assert.deepEqual(roomStatus(hall.rooms.days[0]), {label: '未作成', alerts: 0});
  assert.deepEqual(roomStatus({assignment: {confirmedAt: '2026-12-01 01:02:03', stale: false}, alerts: 0}), {label: '確定', alerts: 0});
  assert.deepEqual(roomStatus({assignment: {confirmedAt: '2026-12-01 01:02:03', stale: true}, alerts: 1}), {label: '確定のあとに変わった', alerts: 1});
});

test('部屋の表は控室ごとに入る人を並べ、部屋の決まっていない人を最後の行に出す（定員の無い控室・メイクルーム・喫煙所は部屋にしない）', () => {
  const [studio] = dayLocationsView(source(), {today: '2026-11-24'}).locations;
  assert.deepEqual(roomListRows(studio.rooms), [
    {room: '控室A', capacity: 1, who: ['架空 花子']},
    {room: '控室B', capacity: 2, who: ['架空 一郎']},
    {room: null, capacity: null, who: ['架空 次郎']},
  ]);
  const none = {...studio.rooms, days: [{...studio.rooms.days[0], assignment: null}]};
  assert.deepEqual(roomListRows(none).at(-1), {room: null, capacity: null, who: ['架空 花子', '架空 一郎', '架空 次郎']}, '部屋割りが無ければ全員が部屋なし');
});

test('道路使用はそのロケ地の地点で、撮影日が使う日の間（初日・最終日を含む）に入る依頼だけ。取り下げは出さない。結んだ申請の状態（提出など）が付く', () => {
  const [studio, hall] = dayLocationsView(source(), {today: '2026-11-24'}).locations;
  assert.deepEqual(studio.roadUse.map((r) => [r.key, r.pointKey, r.stateLabel, r.application?.stateLabel ?? null, r.unmeasured.length]),
    [['r-on', 'gate', '下書き済み', '提出', 2], ['r-span', 'back', '依頼中', null, 2]]);
  assert.equal(studio.roadUse[0].point.name, '正門');
  assert.deepEqual(hall.roadUse.map((r) => [r.key, r.pointMissing]), [['r-hall', true]]);
});

test('印刷の配置図は白黒の SVG で、区画の名前と控室に入る人・配線の線の形・備品の印を描く（赤を使わない）', () => {
  const [studio] = dayLocationsView(source(), {today: '2026-11-24'}).locations;
  const svg = layoutFigureSvg(studio);
  assert.match(svg, /^<svg [^>]*viewBox="0 0 640 360"/);
  assert.match(svg, /控室A 1人/);
  assert.match(svg, /架空 花子/, '控室に入る人を図の中に書く');
  assert.match(svg, /stroke-dasharray="14 7"/, '映像の配線は長い破線');
  assert.equal(/#b3261e|red/i.test(svg), false);
  assert.equal(layoutFigureSvg({layout: null, plan: [], rooms: {zones: [], days: []}}), null, '配置図も手書きも無ければ描かない');
});

test('印刷は A4 縦で、ロケ地ごとに配置図と部屋の表（部屋・定員・入る人）と駐車場・喫煙・道路使用を1枚に入れる。名前は HTML として逃がす', () => {
  const view = dayLocationsView(source({locations: source().locations.map((l) => (l.key === 'hall' ? {...l, name: '<架空>公民館'} : l))}), {today: '2026-11-24'});
  const html = dayLocationsPrintHtml({title: '架空の作品 ロケ地', ...view, generatedAt: new Date('2026-11-24T00:00:00Z')});
  assert.match(html, /@page\{size:A4 portrait/);
  assert.equal((html.match(/<section/g) || []).length, 2, 'ロケ地ごとに1枚');
  assert.match(html, /<svg /);
  assert.match(html, /<th>部屋<\/th><th class="right">定員<\/th><th>入る人<\/th>/);
  assert.match(html, /<td>控室A<\/td><td class="right">1<\/td><td>架空 花子<\/td>/);
  assert.match(html, /<td>部屋なし<\/td><td class="right"><\/td><td>架空 次郎<\/td>/);
  assert.match(html, /要確認 1/);
  assert.match(html, /喫煙 有/);
  assert.match(html, /架空P/);
  assert.match(html, /正門.*下書き済み.*提出/s);
  assert.match(html, /&lt;架空&gt;公民館/);
  assert.equal(html.includes('<架空>'), false);
  assert.equal(/#b3261e|color:red/i.test(html), false, '白黒');
});

test('読めない絵の行（手書きの線・配線・道路使用の線とスクショの手書き）が1つあっても落ちず、その絵だけを外してロケ地に「読めない」の知らせを付ける', () => {
  const broken = source({
    plans: [{location_key: 'studio', strokes_json: '[{"tool":"pen","points":[{"x":0.1'}],
    wires: [{location_key: 'studio', wire_no: 1, kind: 'video', points_json: '[[100,100],[4000'}, {location_key: 'studio', wire_no: 2, kind: 'power', points_json: '[[1,2],[3,4]]'},
      {location_key: 'studio', wire_no: 3, kind: 'audio', points_json: '[["a","b"]]'}],
    requests: [{...source().requests[0], lines_json: '[[[35000000,'}, {...source().requests[1], sketch_strokes_json: '{"x":1}', sketch_document_id: 9}],
  });
  const [studio, hall] = dayLocationsView(broken, {today: '2026-11-24'}).locations;
  assert.deepEqual(studio.plan, []);
  assert.deepEqual(studio.layout.wires.map((w) => w.no), [2], '読める配線だけ残る');
  assert.deepEqual(studio.roadUse.map((r) => [r.key, r.lines, r.sketch]), [['r-on', [], null], ['r-span', studio.roadUse[1].lines, null]]);
  assert.equal(studio.roadUse[1].lines.length, 1, '線は読めるので残る');
  assert.deepEqual(studio.problems, ['手書きの線を読めない', '配線1を読めない', '配線3を読めない', '道路使用（正門）の線を読めない', '道路使用（裏口）の手書きを読めない']);
  assert.deepEqual(hall.problems, []);
  const html = dayLocationsPrintHtml({title: '架空', ...dayLocationsView(broken, {today: '2026-11-24'})});
  assert.match(html, /要確認 配線1を読めない/);
});
