// 部屋割りの割り振り（会社ルートの plans/2026-11-23-location-scout.md の手順5b・「部屋割りの基準」R1〜R7）の純関数。
// 期待値は計画の基準の表と、計画の受け入れ基準（架空の俳優5人・控室3部屋）から作る。名前は架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assignRooms, assignmentChecks, callMinutes, changedTiers, dayPeople, editFromSheet, normalizeRoomAssignment, normalizeTiers, occupants, reconcileWithProposal, roomInputsKey, roomSheetRows, roomsOf,
} from '../src/production/location-layouts/room-assignment-model.mjs';

const at = (hhmm) => `2026-12-05T${hhmm}`;
const person = (key, tier, call = '08:00', name = `架空 ${key}`) => ({key, name, actorName: null, tier, callTime: call == null ? null : at(call)});
let x = 0;
const room = (key, capacity, name = key, kind = 'green_room') => ({key, no: Number(key.replace(/\D/g, '')) || 1, kind, name, capacity, x: (x += 1100) % 9000, y: 0, w: 1000, h: 1000});
const makeup = (patch = {}) => ({key: 'm9', no: 9, kind: 'makeup_room', name: 'メイク', capacity: null, x: 0, y: 8000, w: 1000, h: 1000, ...patch});
const plan = (people, zones) => {
  const r = assignRooms({people, zones});
  return {...r, by: Object.fromEntries(r.rows.map((row) => [row.characterKey, [row.zoneKey, row.rules]])), why: Object.fromEntries(r.unassignable.map((u) => [u.characterKey, u.reason]))};
};

test('計画の受け入れ: 架空の俳優5人・控室3部屋（1人・2人・2人）で、主演は1人部屋（R1）、準主演は相部屋へ（R4）、脇役は入りの近い人と相部屋（R2・R5）、格の無い人は割り振らない（R3）', () => {
  const people = [person('hanako', 'lead', '07:30'), person('ichiro', 'second_lead', '08:00'), person('jiro', 'supporting', '08:10'), person('sanko', 'supporting', '09:00'), person('shiro', null, '08:00')];
  const r = plan(people, [room('z1', 1, '控室A'), room('z2', 2, '控室B'), room('z3', 2, '控室C'), makeup()]);
  assert.deepEqual(r.by, {hanako: ['z1', 'R1'], ichiro: ['z2', 'R4・R5'], jiro: ['z2', 'R2・R5'], sanko: ['z3', 'R2'], shiro: [null, 'R3']});
  assert.deepEqual(r.unassignable, [{characterKey: 'shiro', reason: 'tier_missing', rules: 'R3'}]);
  assert.equal(r.stopped, false);
  assert.deepEqual(r.notices, [], 'メイクルームが別にあれば R7 の知らせは無い');
  assert.deepEqual(r.rows.map((row) => row.source), ['auto', 'auto', 'auto', 'auto', 'auto']);
});

test('R1: 主演は定員1の控室に1人ずつ。主演が2人なら1人部屋を2つ使い、入りの早い主演から番号の若い部屋へ', () => {
  const r = plan([person('b', 'lead', '09:00'), person('a', 'lead', '08:00')], [room('z1', 1), room('z2', 1), room('z3', 2)]);
  assert.deepEqual(r.by, {a: ['z1', 'R1'], b: ['z2', 'R1']});
});

test('R4: 主演が1人部屋に入れないときは割り振りを止め、誰も部屋に入れず、主演は「主演が1人部屋に入れない」・ほかの人は「止めた」で知らせる（1人部屋の数ちょうどは通る）', () => {
  const exact = plan([person('a', 'lead'), person('b', 'supporting')], [room('z1', 1), room('z2', 2)]);
  assert.deepEqual([exact.stopped, exact.by.a], [false, ['z1', 'R1']]);
  const over = plan([person('a', 'lead'), person('b', 'lead', '09:00'), person('c', 'supporting')], [room('z1', 1), room('z2', 2)]);
  assert.equal(over.stopped, true);
  assert.deepEqual(over.by, {a: [null, 'R1・R4'], b: [null, 'R1・R4'], c: [null, 'R4']});
  assert.deepEqual(over.why, {a: 'lead_no_single', b: 'lead_no_single', c: 'stopped'});
  assert.deepEqual(over.notices.filter((x) => x.code === 'lead_stop').map((x) => [x.rule, x.alert, x.message]), [['R4', true, '主演2人に1人部屋1室。割り振りを止めた']],
    '止めた理由（主演の人数と1人部屋の数）を画面の知らせに出す');
  assert.deepEqual(exact.notices.filter((x) => x.code === 'lead_stop'), [], '止めないときは出さない');
  const none = plan([person('a', 'lead')], [room('z2', 2)]);
  assert.deepEqual([none.stopped, none.why.a], [true, 'lead_no_single'], '定員2の部屋は1人部屋に数えない（1人部屋＝定員1。仮決め）');
});

test('R8・R4: 準主演は主演の次に残った1人部屋へ（R8）。1人部屋が足りなければ入りの遅い準主演から相部屋へ回る（R4）', () => {
  const r = plan([person('lead1', 'lead', '07:00'), person('s1', 'second_lead', '08:00'), person('s2', 'second_lead', '09:00'), person('w1', 'supporting', '09:10')],
    [room('z1', 1), room('z2', 1), room('z3', 2)]);
  assert.deepEqual(r.by, {lead1: ['z1', 'R1'], s1: ['z2', 'R8'], s2: ['z3', 'R4・R5'], w1: ['z3', 'R2・R5']});
});

test('R2・R5: 脇役は入りの近い人どうしで2人ずつ相部屋。定員3の部屋でも2人まで（R2）。同じ入りなら役の識別子の順', () => {
  const people = [person('d', 'supporting', '10:00'), person('a', 'supporting', '08:00'), person('c', 'supporting', '09:55'), person('b', 'supporting', '08:20')];
  const r = plan(people, [room('z1', 3), room('z2', 2)]);
  assert.deepEqual(r.by, {a: ['z1', 'R2・R5'], b: ['z1', 'R2・R5'], c: ['z2', 'R2・R5'], d: ['z2', 'R2・R5']});
  const tie = plan([person('k3', 'supporting', '08:00'), person('k1', 'supporting', '08:00'), person('k2', 'supporting', '08:00')], [room('z1', 2), room('z2', 2)]);
  assert.deepEqual(tie.by, {k1: ['z1', 'R2・R5'], k2: ['z1', 'R2・R5'], k3: ['z2', 'R2']}, '同じ入りは識別子の順。余った1人は1人で相部屋に入る');
});

test('R5: 相手は入りの差が最も小さい人（順に並べた隣とは限らない）。差が同じなら入りの早い人', () => {
  const r = plan([person('a', 'second_lead', '08:00'), person('b', 'supporting', '07:30'), person('c', 'supporting', '08:30'), person('d', 'supporting', '08:05')], [room('z2', 2), room('z3', 2)]);
  assert.deepEqual(r.by.a, ['z2', 'R4・R5']);
  assert.deepEqual(r.by.d, ['z2', 'R2・R5'], '08:00 に最も近い 08:05');
  const even = plan([person('a', 'second_lead', '08:00'), person('b', 'supporting', '07:30'), person('c', 'supporting', '08:30')], [room('z2', 2), room('z3', 2)]);
  assert.deepEqual(even.by.b, ['z2', 'R2・R5'], '差が同じ30分なら入りの早い人');
});

test('R5: 入りの無い人は推し量らず、同じ格の最後に回して組み、要確認（入りが無い）に出す', () => {
  const r = plan([person('a', 'supporting', null), person('b', 'supporting', '09:00'), person('c', 'supporting', '08:00'), person('d', 'supporting', '12:00')], [room('z1', 2), room('z2', 2)]);
  assert.deepEqual(r.by, {c: ['z1', 'R2・R5'], b: ['z1', 'R2・R5'], d: ['z2', 'R2'], a: ['z2', 'R2']});
  assert.deepEqual(r.notices.filter((n) => n.code === 'call_missing').map((n) => [n.characterKey, n.rule, n.alert]), [['a', 'R10', true]]);
});

test('部屋が足りないとき（R10）: 定員ちょうどは全員入り、1人多いと最後の組の人が「部屋が足りない」（R10）。余った1人部屋があれば1人で入る（R10）', () => {
  const exact = plan([person('a', 'supporting', '08:00'), person('b', 'supporting', '08:10')], [room('z1', 2)]);
  assert.deepEqual(exact.unassignable, []);
  const over = plan([person('a', 'supporting', '08:00'), person('b', 'supporting', '08:10'), person('c', 'supporting', '09:00')], [room('z1', 2)]);
  assert.deepEqual(over.by.c, [null, 'R10']);
  assert.deepEqual(over.why, {c: 'no_room'});
  const spare = plan([person('a', 'supporting', '08:00'), person('b', 'supporting', '08:10'), person('c', 'supporting', '09:00')], [room('z1', 2), room('z2', 1)]);
  assert.deepEqual([spare.by.c, spare.unassignable], [['z2', 'R10'], []]);
});

test('R9: その他は脇役のあとに2人の相部屋（R9）。部屋が足りないときに外れるのは、準主演・脇役より後の「その他」', () => {
  const r = plan([person('o1', 'other', '07:00'), person('o2', 'other', '07:05'), person('w1', 'supporting', '09:00'), person('w2', 'supporting', '09:30')], [room('z1', 2)]);
  assert.deepEqual(r.by, {o1: [null, 'R10'], o2: [null, 'R10'], w1: ['z1', 'R2・R5'], w2: ['z1', 'R2・R5']});
  assert.deepEqual(r.why, {o1: 'no_room', o2: 'no_room'});
  const both = plan([person('o1', 'other', '07:00'), person('o2', 'other', '07:05'), person('o3', 'other', null)], [room('z1', 2), room('z2', 2)]);
  assert.deepEqual(both.by, {o1: ['z1', 'R9・R5'], o2: ['z1', 'R9・R5'], o3: ['z2', 'R9']});
});

test('部屋が無い: 控室が1つも無いと、格のある人は全員「部屋が足りない」（主演がいれば止める）。定員の無い控室は使わず「定員が未設定」を要確認にする', () => {
  const r = plan([person('a', 'supporting'), person('b', 'other')], []);
  assert.deepEqual(r.why, {a: 'no_room', b: 'no_room'});
  const lead = plan([person('a', 'lead')], [room('z1', null)]);
  assert.deepEqual([lead.stopped, lead.why.a], [true, 'lead_no_single']);
  assert.deepEqual(lead.notices.map((n) => [n.code, n.rule, n.alert]), [['capacity_missing', 'R10', true], ['no_makeup', 'R7', false], ['lead_stop', 'R4', true]]);
});

test('R7: メイクルームが無い・メイクルームの枠が控室の枠と重なるときは、割り振りは出したまま知らせる（赤の要確認には数えない）', () => {
  const people = [person('a', 'lead')];
  const none = plan(people, [room('z1', 1)]);
  assert.deepEqual([none.by.a, none.notices.map((n) => [n.code, n.rule, n.alert])], [['z1', 'R1'], [['no_makeup', 'R7', false]]]);
  const green = {key: 'z1', no: 1, kind: 'green_room', name: '控室A', capacity: 1, x: 0, y: 0, w: 2000, h: 2000};
  const over = plan(people, [green, makeup({x: 1000, y: 1000})]);
  assert.deepEqual(over.notices.map((n) => [n.code, n.message]), [['makeup_overlap', 'メイクが控室Aと重なる']]);
  const touching = plan(people, [green, makeup({x: 2000, y: 0})]);
  assert.deepEqual(touching.notices, [], '辺が接するだけは重ならない');
});

test('R6: 出る人はその日にそのロケ地のシーンに出演する役だけ。入りはその日の入り（production_calls）で、無ければ null', () => {
  const characters = [{key: 'a', name: '役A', actor_name: '架空 一'}, {key: 'b', name: '役B'}, {key: 'c', name: '役C'}];
  const people = dayPeople({
    dayId: 7, sceneIds: [1, 2], sceneLocations: new Map([[1, 'here'], [2, 'there'], [3, 'here']]),
    appearances: [{scene_id: 1, character_key: 'a'}, {scene_id: 2, character_key: 'b'}, {scene_id: 3, character_key: 'c'}, {scene_id: 1, character_key: 'b'}],
    calls: [{day_id: 7, character_key: 'a', call_time: at('08:00')}, {day_id: 8, character_key: 'b', call_time: at('09:00')}], characters, tiers: new Map([['a', 'lead']]),
  }, 'here');
  assert.deepEqual(people, [{key: 'a', name: '役A', actorName: '架空 一', tier: 'lead', callTime: at('08:00')}, {key: 'b', name: '役B', actorName: null, tier: null, callTime: null}]);
});

test('同じ入力からはいつも同じ案（人の並びを入れ替えても結果は同じ）', () => {
  const people = [person('a', 'lead', '07:00'), person('b', 'second_lead', '08:00'), person('c', 'supporting', '08:00'), person('d', 'supporting', '08:00'), person('e', 'other', '10:00')];
  const zones = [room('z1', 1), room('z2', 2), room('z3', 2), makeup()];
  assert.deepEqual(assignRooms({people: [...people].reverse(), zones}).rows.sort((p, q) => (p.characterKey < q.characterKey ? -1 : 1)), assignRooms({people, zones}).rows);
});

test('いまの部屋割りの要確認: 格が未設定・部屋が決まっていない・定員を超える・消えた区画・この日に出ない役を、人ごとに1つ数える', () => {
  const people = [person('a', 'lead'), person('b', null), person('c', 'supporting'), person('d', 'supporting'), person('e', 'supporting')];
  const zones = [room('z1', 1), room('z2', 2), makeup()];
  const rows = [
    {characterKey: 'a', zoneKey: 'z1'}, {characterKey: 'b', zoneKey: 'z2'}, {characterKey: 'c', zoneKey: 'z2'}, {characterKey: 'd', zoneKey: 'z2'},
    {characterKey: 'e', zoneKey: 'gone'}, {characterKey: 'x', zoneKey: 'z1'},
  ];
  const {items, alerts} = assignmentChecks({people, zones, rows});
  assert.deepEqual(items.map((i) => [i.code, i.characterKey ?? i.zoneKey]), [['over_capacity', 'z2'], ['tier_missing', 'b'], ['zone_missing', 'e'], ['not_appearing', 'x']]);
  assert.equal(alerts, 4);
  const fine = assignmentChecks({people: [person('a', 'lead')], zones, rows: [{characterKey: 'a', zoneKey: 'z1'}]});
  assert.deepEqual([fine.items, fine.alerts], [[], 0]);
  const reasons = assignmentChecks({people: [person('a', 'supporting')], zones, rows: [{characterKey: 'a', zoneKey: null}], reasons: new Map([['a', 'no_room']])});
  assert.deepEqual(reasons.items.map((i) => i.message), ['架空 aの部屋が足りない']);
});

test('保存の本文の判定: 出ない役・控室でない区画・定員を超える・基準の番号の形（R1〜R10）・2行の理由は断る。定員ちょうどは通る', () => {
  const people = [person('a', 'lead'), person('b', 'supporting'), person('c', 'supporting')];
  const zones = [room('z1', 1), room('z2', 2), makeup()];
  const ok = normalizeRoomAssignment({rows: [
    {characterKey: 'a', zoneKey: 'z1', rules: 'R1', source: 'auto'}, {characterKey: 'b', zoneKey: 'z2', rules: 'R2・R5', source: 'auto'},
    {characterKey: 'c', zoneKey: 'z2', rules: null, source: 'manual', reason: ' 事務所の希望 '},
  ], confirm: true}, {people, zones});
  assert.deepEqual(ok, {confirm: true, rows: [
    {character_key: 'a', row_no: 1, zone_key: 'z1', rules: 'R1', source: 'auto', reason: null},
    {character_key: 'b', row_no: 2, zone_key: 'z2', rules: 'R2・R5', source: 'auto', reason: null},
    {character_key: 'c', row_no: 3, zone_key: 'z2', rules: null, source: 'manual', reason: '事務所の希望'},
  ]});
  const bad = (rows, message) => assert.throws(() => normalizeRoomAssignment({rows}, {people, zones}), {message});
  bad([{characterKey: 'zz', zoneKey: null, source: 'auto'}], 'この日にこのロケ地に出ない役です（読み直してください）');
  bad([{characterKey: 'a', zoneKey: 'm9', source: 'manual'}], '部屋は定員のある控室から選んでください（配置図を読み直してください）');
  bad([{characterKey: 'a', zoneKey: 'z1', source: 'manual'}, {characterKey: 'b', zoneKey: 'z1', source: 'manual'}], 'z1は定員1人です');
  bad([{characterKey: 'a', zoneKey: 'z1', rules: 'R0', source: 'auto'}], '基準の番号を確認してください');
  assert.equal(normalizeRoomAssignment({rows: [{characterKey: 'a', zoneKey: 'z1', rules: 'R10', source: 'auto'}]}, {people, zones}).rows[0].rules, 'R10');
  bad([{characterKey: 'a', zoneKey: 'z1', rules: 'R11', source: 'auto'}], '基準の番号を確認してください');
  bad([{characterKey: 'a', zoneKey: 'z1', source: 'manual', reason: '一行目\n二行目'}], '直した理由は1行200字までです');
  bad([{characterKey: 'a', zoneKey: 'z1', source: 'manual', reason: 'あ'.repeat(201)}], '直した理由は1行200字までです');
  assert.equal(normalizeRoomAssignment({rows: [{characterKey: 'a', zoneKey: 'z1', source: 'manual', reason: 'あ'.repeat(200)}]}, {people, zones}).rows[0].reason.length, 200);
  bad([{characterKey: 'a', zoneKey: null, source: 'auto'}, {characterKey: 'a', zoneKey: null, source: 'auto'}], '同じ役が2回あります');
});

test('格の本文の判定: 4つの格と外す（null）だけ。無い役は断る', () => {
  assert.deepEqual(normalizeTiers({tiers: [{characterKey: 'a', tier: 'lead'}, {characterKey: 'b', tier: null}]}, {characterKeys: ['a', 'b']}),
    [{character_key: 'a', tier: 'lead'}, {character_key: 'b', tier: null}]);
  assert.throws(() => normalizeTiers({tiers: [{characterKey: 'a', tier: 'star'}]}, {characterKeys: ['a']}), {message: '格は 主演・準主演・脇役・その他 のどれかです'});
  assert.throws(() => normalizeTiers({tiers: [{characterKey: 'z', tier: 'lead'}]}, {characterKeys: ['a']}), {message: '役が保存されていません（読み直してください）'});
});

test('画面の表: 部屋を変えた行は人の直し（manual）になって基準の番号が外れ、理由を残せる。格を変えると、変えた格だけを送る', () => {
  const people = [person('a', 'lead', '07:30'), person('b', null, '08:00')];
  const zones = [room('z1', 1, '控室A'), room('z2', 2, '控室B')];
  const draftRows = [{characterKey: 'a', zoneKey: 'z1', rules: 'R1', source: 'auto', reason: null}, {characterKey: 'b', zoneKey: null, rules: 'R3', source: 'auto', reason: null}];
  const rows = roomSheetRows({people, zones, draftRows});
  assert.deepEqual(rows.map((r) => [r.who, r.tier, r.room, r.roomName, r.rules, r.call, r.source]), [['架空 a', 'lead', 'z1', '控室A', 'R1', '7:30', ''], ['架空 b', '', '', '', 'R3', '8:00', '']]);
  const edited = editFromSheet({rows: [rows[0], {...rows[1], tier: 'supporting', room: 'z2', reason: '空き部屋'}], draftRows});
  assert.deepEqual(edited.rows, [draftRows[0], {characterKey: 'b', zoneKey: 'z2', rules: null, source: 'manual', reason: '空き部屋'}]);
  assert.deepEqual(changedTiers(edited.tiers, new Map([['a', 'lead']])), [{characterKey: 'b', tier: 'supporting'}]);
  assert.deepEqual(occupants(edited.rows, people, 'z2'), ['架空 b']);
});

test('入りの読み取り: 形の違う値は読まない（推し量らない）', () => {
  assert.equal(callMinutes('2026-12-05T08:30') - callMinutes('2026-12-05T08:00'), 30);
  assert.equal(callMinutes('2026-12-06T00:10') - callMinutes('2026-12-05T23:50'), 20, '日をまたぐ入りも差で比べる');
  assert.deepEqual([callMinutes('8:30'), callMinutes(null), callMinutes('2026-12-05 08:30')], [null, null, null]);
  assert.deepEqual(roomsOf([room('z1', 1), room('z2', 2)]).singles.map((z) => z.key), ['z1']);
});

test('入りの無い人の要確認（R10）は、割り振りの案と、いまの部屋割りの要確認で同じ人を数える（相部屋に入った人だけ）', () => {
  const people = [person('a', 'supporting', null), person('b', 'supporting', '09:00'), person('c', 'supporting', null)];
  const zones = [room('z1', 2), room('z2', 1)];
  const r = assignRooms({people, zones});
  const fromPlan = r.notices.filter((n) => n.code === 'call_missing').map((n) => n.characterKey);
  const fromChecks = assignmentChecks({people, zones, rows: r.rows}).items.filter((i) => i.code === 'call_missing').map((i) => i.characterKey);
  assert.deepEqual(r.by ?? Object.fromEntries(r.rows.map((x) => [x.characterKey, [x.zoneKey, x.rules]])), {a: ['z1', 'R2'], b: ['z1', 'R2'], c: ['z2', 'R10']});
  assert.deepEqual([fromPlan, fromChecks], [['a'], ['a']], '1人で入った c は相部屋の組み合わせが無いので数えない');
});

test('保存のとき、システムの案と同じ行だけを auto（番号つき）で残し、ほかの行は人の直し（manual・番号なし）にする。auto の行の理由は捨てる', () => {
  const proposal = [{characterKey: 'a', zoneKey: 'z1', rules: 'R1'}, {characterKey: 'b', zoneKey: 'z2', rules: 'R2・R5'}, {characterKey: 'c', zoneKey: null, rules: 'R3'}];
  const rows = [
    {character_key: 'a', row_no: 1, zone_key: 'z1', rules: 'R1', source: 'auto', reason: '捨てる'},
    {character_key: 'b', row_no: 2, zone_key: 'z2', rules: 'R1', source: 'auto', reason: null},
    {character_key: 'c', row_no: 3, zone_key: 'z2', rules: 'R3', source: 'auto', reason: '空き'},
  ];
  assert.deepEqual(reconcileWithProposal(rows, proposal), [
    {character_key: 'a', row_no: 1, zone_key: 'z1', rules: 'R1', source: 'auto', reason: null},
    {character_key: 'b', row_no: 2, zone_key: 'z2', rules: null, source: 'manual', reason: null},
    {character_key: 'c', row_no: 3, zone_key: 'z2', rules: null, source: 'manual', reason: '空き'},
  ]);
});

test('確定の時点の入力の指紋: 格・入り・出る人・控室と定員が変わると変わり、並びや控室でない区画では変わらない', () => {
  const people = [person('a', 'lead', '07:00'), person('b', 'supporting', '08:00')];
  const zones = [room('z1', 1), room('z2', 2), makeup()];
  const key = roomInputsKey({people, zones});
  assert.match(key, /^[0-9a-f]{16}$/);
  assert.equal(roomInputsKey({people: [...people].reverse(), zones: [makeup(), ...zones].slice(1)}), key);
  assert.equal(roomInputsKey({people, zones: zones.filter((z) => z.kind === 'green_room')}), key, 'メイクルームは割り振りの入力でない');
  assert.notEqual(roomInputsKey({people: [person('a', 'second_lead', '07:00'), people[1]], zones}), key, '格');
  assert.notEqual(roomInputsKey({people: [person('a', 'lead', '07:10'), people[1]], zones}), key, '入り');
  assert.notEqual(roomInputsKey({people: people.slice(0, 1), zones}), key, '出る人');
  assert.notEqual(roomInputsKey({people, zones: [room('z1', 1), room('z2', 3)]}), key, '定員');
});

test('確定のあとに入力が変わった部屋割りは「確定のあとに変わった」を要確認に数える', () => {
  const people = [person('a', 'lead')], zones = [room('z1', 1), makeup()];
  const rows = [{characterKey: 'a', zoneKey: 'z1'}];
  assert.equal(assignmentChecks({people, zones, rows}).alerts, 0);
  const stale = assignmentChecks({people, zones, rows, stale: true});
  assert.deepEqual([stale.alerts, stale.items.map((i) => i.message)], [1, ['確定のあとに変わった']]);
});
