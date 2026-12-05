// 撮影の切り替えの所要時間（src/production/transition-model.mjs）。データは架空。
// 期待値は brain の wiki/10_manual/shooting-transition-times.md の決まりと、計画の手計算から取る。
import test from 'node:test';
import assert from 'node:assert/strict';
import {checkTransitions, projectWrap, transitionNeed, DEFAULT_TRANSITION_RULES, TransitionInputError} from '../src/production/transition-model.mjs';

const t = (clock) => `2026-12-03T${clock}`;
const scene = (id, start, end, dayNight, locationKey, cast, extra = {}) => ({id, start: t(start), end: t(end), dayNight, locationKey, cast, looks: {}, continuous: false, prepKeys: [], ...extra});
// 架空の1日（計画 plans/2026-11-24-shooting-transitions.md の事実4と同じ並び）。hana だけ準備の時間を持つ
const day = {
  scenes: [
    scene(3, '08:30', '09:30', 'D', 'house', ['taro', 'jiro']),
    scene(4, '09:35', '10:30', 'D', 'house', ['taro', 'hana'], {looks: {hana: 'casual'}}),
    scene(7, '10:45', '11:30', 'D', 'house', ['hana'], {looks: {hana: 'apron'}}),
    scene(10, '12:45', '13:30', 'D', 'river', ['taro']),
    scene(11, '13:40', '14:30', 'D', 'river', ['taro', 'hana'], {looks: {hana: 'apron'}}),
    scene(12, '17:00', '18:00', 'N', 'river', ['taro', 'hana'], {looks: {hana: 'apron'}, prepKeys: ['hana']}),
    scene(13, '18:10', '18:40', 'N', 'river', ['taro'], {continuous: true}),
  ],
  meals: [{start: t('11:30'), end: t('12:30')}],
};
const prep = {hana: {min: 15, max: 30}};
const row = (g) => `${g.fromId}>${g.toId} ${g.available} ${g.min}-${g.max ?? '∞'} ${g.verdict}`;

test('FR-PROD-SCHED-111 架空の1日で、シーンの間ごとの空き・要る分・判定が手計算と一致する', () => {
  assert.deepEqual(checkTransitions(day, {prep}).map(row), [
    '3>4 5 5-5 ok',
    '4>7 15 15-30 max_push',
    '7>10 15 30-∞ short',
    '10>11 10 5-5 ok',
    '11>12 150 15-30 ok',
    '12>13 10 0-0 ok',
  ]);
  const move = checkTransitions(day, {prep})[2];
  assert.equal(move.shortBy, 15);
  assert.equal(move.gap, 75);
  assert.equal(move.mealMinutes, 60);
});

test('FR-PROD-SCHED-112 切り替えが重なったら足さずに長い方だけを取る', () => {
  // 衣装替え 15 と hana の準備 15〜30 とシーン替え 5 が重なる → 15〜30
  const need = transitionNeed(day.scenes[1], day.scenes[2], {prep});
  assert.deepEqual(need.hits.map((h) => h.kind).sort(), ['cast_prep', 'look_change', 'scene_change']);
  assert.equal(need.min, 15);
  assert.equal(need.max, 30);
});

test('FR-PROD-SCHED-113 前のシーンに出ていない人の準備は数えず、続けて出て準備が要る人だけ数える', () => {
  // S#3→S#4: hana は S#3 に出ていない → 裏で準備するのでシーン替えの 5 だけ
  assert.deepEqual(transitionNeed(day.scenes[0], day.scenes[1], {prep}).hits.map((h) => h.kind), ['scene_change']);
  // 準備の印が付いていても、前のシーン（S#10）に出ていなければ数えない
  const entering = {...day.scenes[4], prepKeys: ['hana']};
  assert.deepEqual(transitionNeed(day.scenes[3], entering, {prep}).hits.map((h) => h.kind), ['scene_change']);
  // 続けて出ていても、衣装が変わらず準備の印も無ければ数えない
  const same = scene(5, '10:40', '11:00', 'D', 'house', ['taro', 'hana'], {looks: {hana: 'casual'}});
  assert.deepEqual(transitionNeed(day.scenes[1], same, {prep}).hits.map((h) => h.kind), ['scene_change']);
  // 準備の印があれば、衣装が同じでも数える
  const marked = {...same, prepKeys: ['hana']};
  const need = transitionNeed(day.scenes[1], marked, {prep});
  assert.deepEqual([need.min, need.max], [15, 30]);
});

test('FR-PROD-SCHED-114 連続した流れは0分、男優だけのシーン替えは5分、昼から夜は15分', () => {
  assert.deepEqual(transitionNeed(day.scenes[5], day.scenes[6], {prep}).hits.map((h) => [h.kind, h.min]), [['continuous', 0]]);
  const notContinuous = {...day.scenes[6], continuous: false};
  assert.deepEqual([transitionNeed(day.scenes[5], notContinuous, {prep}).min], [5]);
  // 太郎だけの昼のシーンから、同じ場所の太郎だけの夜のシーンへ → 昼→夜の 15（シーン替えの 5 より長い）
  const night = scene(14, '17:00', '17:30', 'N', 'river', ['taro']);
  const dn = transitionNeed(day.scenes[3], night, {prep});
  assert.deepEqual([dn.hits.map((h) => h.kind).sort(), dn.min, dn.max], [['day_to_night', 'scene_change'], 15, 15]);
});

test('FR-PROD-SCHED-115 ロケ地の移動は昼食の間に済ませず、上限が未定なら最大を出さない', () => {
  const need = transitionNeed(day.scenes[2], day.scenes[3], {prep});
  assert.deepEqual(need.hits.map((h) => h.kind), ['location_move']);
  assert.equal(need.min, 30);
  assert.equal(need.max, null);
  // 昼食の帯が無ければ、同じ並びで空きは 75 分になり足りる
  const noMeal = checkTransitions({...day, meals: []}, {prep})[2];
  assert.equal(noMeal.available, 75);
  assert.equal(noMeal.verdict, 'ok');
});

test('FR-PROD-SCHED-116 ロケ地が分からないシーンは移動を推し量らず、印を立てる', () => {
  const unknown = {...day.scenes[3], locationKey: null};
  const need = transitionNeed(day.scenes[2], unknown, {prep});
  assert.equal(need.locationUnknown, true);
  assert.deepEqual(need.hits.map((h) => h.kind), ['scene_change']);
});

test('FR-PROD-SCHED-117 準備の分が未確定か載っていない人は決まりの幅で見積もり、未確定の印を付ける', () => {
  const need = transitionNeed(day.scenes[1], day.scenes[2], {prep: {hana: {min: null, max: null}}});
  const own = need.hits.find((h) => h.kind === 'cast_prep');
  assert.deepEqual([own.min, own.max, own.unverified], [15, 30, true]);
  // 準備の分が載っていない人も未確定として同じ幅で見積もる
  const absent = transitionNeed(day.scenes[1], day.scenes[2], {prep: {}});
  assert.deepEqual([absent.min, absent.max, absent.unverified], [15, 30, true]);
  // 準備の時間を取らないと決めた人（0分）は、衣装替えの 15 だけ
  const none = transitionNeed(day.scenes[1], day.scenes[2], {prep: {hana: {min: 0, max: 0}}});
  assert.deepEqual([none.min, none.max, none.unverified], [15, 15, false]);
  // 最大を省いた人は最小と同じではなく、誤りとして止める
  assert.throws(() => transitionNeed(day.scenes[1], day.scenes[2], {prep: {hana: {min: 20}}}), (e) => e instanceof TransitionInputError && e.field === 'prep.hana.max');
});

test('FR-PROD-SCHED-118 撮了の見込みは押した分だけ後ろへずらし、夜を待つ時間で吸収する', () => {
  const low = projectWrap(day, {prep});
  assert.deepEqual(low.pushes.map((p) => `${p.id}:${p.push}`), ['3:0', '4:0', '7:0', '10:15', '11:10', '12:0', '13:0']);
  assert.equal(low.end, t('18:40'));
  // 最大で見ると移動の上限が未定なので出さない
  assert.deepEqual([projectWrap(day, {prep, side: 'max'}).end, projectWrap(day, {prep, side: 'max'}).reason], [null, 'open_max']);
});

test('FR-PROD-SCHED-119 実績の時刻といまの時刻があれば、それを起点に見込み直す', () => {
  // S#3 が 9:50 に終わった（20分押し）。いまは 9:50
  const late = {...day, scenes: day.scenes.map((s) => (s.id === 3 ? {...s, actualStart: t('08:30'), actualEnd: t('09:50')} : s))};
  const r = projectWrap(late, {prep, now: t('09:50')});
  // S#4 は 9:50＋シーン替え5 → 9:55（20分押し）、S#7 は 10:50＋準備15 → 11:05（20分押し）
  assert.deepEqual(r.pushes.slice(0, 3).map((p) => `${p.id}:${p.push}`), ['3:20', '4:20', '7:20']);
  assert.equal(r.end, t('18:40'));
  // いまの時刻が予定より後なら、まだ始まっていないシーンはいまから
  const onTime = {...day, scenes: day.scenes.map((s) => (s.id === 3 ? {...s, actualStart: t('08:30'), actualEnd: t('09:30')} : s))};
  const now = projectWrap(onTime, {prep, now: t('10:00')});
  assert.deepEqual(now.pushes.slice(0, 2).map((p) => `${p.id}:${p.push}`), ['3:0', '4:25']); // S#4 の予定 9:35 → 10:00
});

test('時刻の無いシーンがあれば判定と見込みを出さない', () => {
  const blank = {...day, scenes: [day.scenes[0], {...day.scenes[1], start: null, end: null}]};
  assert.equal(checkTransitions(blank, {prep})[0].verdict, 'unknown');
  assert.deepEqual([projectWrap(blank, {prep}).end, projectWrap(blank, {prep}).reason], [null, 'no_time']);
});

test('既定の決まりは brain の手引きの値と一致する', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(DEFAULT_TRANSITION_RULES)), {
    continuous: {min: 0, max: 0}, scene_change: {min: 5, max: 5}, look_change: {min: 15, max: 15},
    day_to_night: {min: 15, max: 15}, cast_prep: {min: 15, max: 30}, location_move: {min: 30, max: null},
  });
});

test('FR-PROD-SCHED-115 食事の帯が空きに一部だけ重なれば、重なった分だけ除く', () => {
  const two = (meals) => ({scenes: [scene(1, '10:00', '11:00', 'D', 'house', ['taro']), scene(2, '12:00', '13:00', 'D', 'river', ['taro'])], meals});
  // 空き 11:00〜12:00 に食事 11:30〜12:30 が30分重なる → 使えるのは30分。移動の30分にちょうど足りる
  const half = checkTransitions(two([{start: t('11:30'), end: t('12:30')}]), {prep})[0];
  assert.deepEqual([half.gap, half.mealMinutes, half.available, half.verdict], [60, 30, 30, 'ok']);
  // 31分重なれば1分足りない
  const more = checkTransitions(two([{start: t('11:29'), end: t('12:30')}]), {prep})[0];
  assert.deepEqual([more.available, more.verdict, more.shortBy], [29, 'short', 1]);
  // 帯の終わりが次の始まりとちょうど同じでも、その帯は空きに入る
  const edge = checkTransitions(two([{start: t('11:00'), end: t('12:00')}]), {prep})[0];
  assert.deepEqual([edge.mealMinutes, edge.available, edge.verdict], [60, 0, 'short']);
});

test('FR-PROD-SCHED-119 実績で押したあとの食事は、押した時刻より後に残る分だけを除く', () => {
  const base = (actualEnd) => ({
    scenes: [{...scene(1, '10:00', '11:30', 'D', 'house', ['taro']), actualStart: t('10:00'), actualEnd: t(actualEnd)}, scene(2, '13:45', '14:45', 'D', 'house', ['taro'])],
    meals: [{start: t('11:30'), end: t('12:30')}],
  });
  // 13:00 に終わった: 食事は終わっているので 13:05 に準備が済み、予定の 13:45 に間に合う
  const after = projectWrap(base('13:00'), {prep});
  assert.deepEqual([after.pushes[1].push, after.end], [0, t('14:45')]);
  // 12:00 に終わった（食事の最中）: 残りの食事のあと 12:30＋5 で、やはり押さない
  const during = projectWrap(base('12:00'), {prep});
  assert.equal(during.pushes[1].push, 0);
  // 予定より早く終わっても、次は予定より早く始めない
  const early = projectWrap({...base('11:00'), scenes: [{...base('11:00').scenes[0], actualEnd: t('11:00')}, base('11:00').scenes[1]]}, {prep});
  assert.deepEqual(early.pushes.map((p) => p.push), [-30, 0]);
});

test('FR-PROD-SCHED-119 撮影中（実績の始まりだけある）のシーンは、いまより前に終わらせない', () => {
  const shooting = {scenes: [{...scene(1, '09:00', '10:00', 'D', 'house', ['taro']), actualStart: t('09:00')}, scene(2, '10:05', '10:30', 'D', 'house', ['taro'])], meals: []};
  // いま 11:00。S1 はまだ撮影中なので 11:00 より前には終わらない → S2 は 11:05 から（60分押し）
  const r = projectWrap(shooting, {prep, now: t('11:00')});
  assert.deepEqual(r.pushes.map((p) => `${p.id}:${p.push}`), ['1:0', '2:60']);
  assert.equal(r.end, t('11:30'));
});

test('FR-PROD-SCHED-116 ロケ地が分からず移動なら足りない間は、足りるとせず不明の判定にする', () => {
  const r = checkTransitions({scenes: [scene(1, '10:00', '11:00', 'D', null, ['taro']), scene(2, '11:10', '12:00', 'D', 'river', ['taro'])]}, {prep})[0];
  assert.deepEqual([r.locationUnknown, r.available, r.verdict], [true, 10, 'location_unknown']);
  // 移動の30分があっても足りる空きなら、不明の印だけ付けて足りるとする
  const wide = checkTransitions({scenes: [scene(1, '10:00', '11:00', 'D', 'house', ['taro']), scene(2, '11:40', '12:00', 'D', null, ['taro'])]}, {prep})[0];
  assert.deepEqual([wide.locationUnknown, wide.verdict], [true, 'ok']);
  // 見込みには、移動を数えていないシーンを並べる
  assert.deepEqual(projectWrap({scenes: [scene(1, '10:00', '11:00', 'D', 'house', ['taro']), scene(2, '11:40', '12:00', 'D', null, ['taro'])]}, {prep}).locationUnknown, [2]);
});

test('FR-PROD-SCHED-113 衣装が片方のシーンにしか書かれていなければ、衣装替えとみない', () => {
  const noLook = {...day.scenes[2], looks: {}};
  assert.deepEqual(transitionNeed(day.scenes[1], noLook, {prep}).hits.map((h) => h.kind), ['scene_change']);
});

test('FR-PROD-SCHED-118 移動の無い日は、切り替えを最大で見た撮了も出す', () => {
  const house = {...day, scenes: day.scenes.slice(0, 3), meals: []};
  // S#4→S#7 は 15〜30。最大なら S#7 は 10:30＋30＝11:00 から（15分押し）、撮了 11:45
  const r = projectWrap(house, {prep, side: 'max'});
  assert.deepEqual([r.pushes.map((p) => p.push), r.end], [[0, 0, 15], t('11:45')]);
});

test('FR-PROD-SCHED-120 読めない値は推し量らず、どの欄が悪いかを返して止める', () => {
  const two = (meals, extra = {}) => ({scenes: [scene(1, '10:00', '11:00', 'D', 'house', ['taro']), scene(2, '11:10', '12:00', 'D', 'house', ['taro'], extra)], meals});
  const fieldOf = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof TransitionInputError); return e.field; } return 'no_error'; };
  assert.equal(fieldOf(() => checkTransitions(two([{start: t('11:05'), end: t('10:30')}]), {prep})), 'meals[0].end');
  assert.equal(fieldOf(() => checkTransitions(two([]), {prep: {taro: {min: 'abc', max: 'x'}}})), 'prep.taro.min');
  assert.equal(fieldOf(() => checkTransitions(two([]), {prep: {taro: {min: 30, max: 15}}})), 'prep.taro.max');
  assert.equal(fieldOf(() => checkTransitions(two([]), {prep: {taro: {min: 1.5, max: 2}}})), 'prep.taro.min');
  assert.equal(fieldOf(() => checkTransitions({scenes: [scene(1, '10:00', '09:00', 'D', 'house', [])]}, {prep})), 'scenes[0].end');
  assert.equal(fieldOf(() => projectWrap(two([]), {prep, now: 'garbage'})), 'now');
  assert.equal(fieldOf(() => projectWrap(two([]), {prep, now: '2026-02-30T10:00'})), 'now');
  assert.equal(fieldOf(() => checkTransitions(two([]), {rules: {scene_change: {min: 5, max: 5}}})), 'rules.continuous');
});

test('シーンが無い日は見込みを出さず、理由を返す', () => {
  assert.deepEqual(projectWrap({scenes: []}, {prep}), {end: null, reason: 'no_scenes', pushes: [], locationUnknown: []});
});

test('日をまたぐシーンでも、時刻を分に直して押しを数える', () => {
  const late = {scenes: [scene(1, '23:00', '23:50', 'N', 'river', ['taro']), {...scene(2, '23:55', '00:30', 'N', 'river', ['taro']), start: '2026-12-03T23:55', end: '2026-12-04T00:30'}]};
  const r = checkTransitions(late, {prep})[0];
  assert.deepEqual([r.available, r.verdict], [5, 'ok']);
  assert.equal(projectWrap(late, {prep}).end, '2026-12-04T00:30');
});
