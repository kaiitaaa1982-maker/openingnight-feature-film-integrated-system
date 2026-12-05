// 撮影日の切り替えの確かめの画面（案B）の表示の計算（src/production/transition-view-model.mjs）。データは架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {transitionView, withMark} from '../src/production/transition-view-model.mjs';
import {DEFAULT_TRANSITION_RULES} from '../src/production/transition-model.mjs';

const t = (clock) => `2026-12-03T${clock}`;
// 計画の架空の1日（S#3・4・7 は家、S#10 は河川敷）。花は S#4 と S#7 で衣装が変わり、準備の分を持つ
const day = {id: 1, assignments: [
  {scene_id: 3, sequence_order: 1, planned_start: t('08:30'), planned_end: t('09:30')},
  {scene_id: 4, sequence_order: 2, planned_start: t('09:35'), planned_end: t('10:30')},
  {scene_id: 7, sequence_order: 3, planned_start: t('10:45'), planned_end: t('11:30')},
  {scene_id: 10, sequence_order: 4, planned_start: t('12:45'), planned_end: t('13:30')},
]};
const graph = {
  scenes: [{id: 3, scene_no: '3', day_night: 'D'}, {id: 4, scene_no: '4', day_night: 'D'}, {id: 7, scene_no: '7', day_night: 'D'}, {id: 10, scene_no: '10', day_night: 'D'}],
  sceneDetails: [{scene_id: 3, location_key: 'house'}, {scene_id: 4, location_key: 'house'}, {scene_id: 7, location_key: 'house'}, {scene_id: 10, location_key: 'river'}],
  appearances: [{scene_id: 3, character_key: 'taro'}, {scene_id: 4, character_key: 'taro'}, {scene_id: 4, character_key: 'hana'}, {scene_id: 7, character_key: 'hana'}, {scene_id: 10, character_key: 'taro'}],
  looks: [{key: 'casual', character_key: 'hana'}, {key: 'apron', character_key: 'hana'}],
  sceneLooks: [{scene_id: 4, look_key: 'casual'}, {scene_id: 7, look_key: 'apron'}],
  daySlots: [{day_id: 1, kind: 'meal', label: '昼食', planned_start: t('11:30'), planned_end: t('12:30')}],
  characters: [{key: 'taro', name: '太郎'}, {key: 'hana', name: '花'}],
  locations: [{key: 'house', name: '架空の一軒家'}, {key: 'river', name: '架空川の河川敷'}],
  transitionMarks: [],
  transitions: {rules: JSON.parse(JSON.stringify(DEFAULT_TRANSITION_RULES)), sources: {scene_change: null}, prep: {hana: {min: 15, max: 30}}},
};

test('FR-PROD-SCHED-126 並びのシーンの行のあいだに切り替えの行と食事の行を挟み、足りない間の数と撮了の見込みを出す', () => {
  const v = transitionView(day, graph);
  assert.deepEqual(v.rows.map((r) => (r.type === 'scene' ? `S${r.sceneNo}:${r.push}` : r.type === 'meal' ? `meal:${r.text}` : `gap:${r.available}/${r.need}/${r.verdict}`)), [
    'S3:0', 'gap:5/5/ok', 'S4:0', 'gap:15/15〜30/max_push', 'S7:0', 'meal:昼食 11:30〜12:30', 'gap:15/30〜/short', 'S10:15',
  ]);
  assert.equal(v.short, 1);
  assert.deepEqual([v.planned, v.wrapMin, v.wrapMax], ['13:30', '13:45', '未定']);
  assert.equal(v.rows.find((r) => r.type === 'gap' && r.verdict === 'max_push').kinds, 'シーン替え・衣装替え・準備');
  assert.equal(v.defaults, true);
  // 出演は名前で、場所はロケ地の名前で出す
  const s4 = v.rows.find((r) => r.sceneNo === '4');
  assert.deepEqual([s4.cast.map((c) => c.name), s4.location], [['花', '太郎'], '架空の一軒家']);
});

test('FR-PROD-SCHED-126 連続の印を付けたシーンは、シーン替えの代わりに連続（0分）で数える', () => {
  const marked = {...graph, transitionMarks: withMark([], 1, 4, {continuous: true})};
  const gap = transitionView(day, marked).rows.find((r) => r.type === 'gap');
  assert.deepEqual([gap.need, gap.kinds, gap.verdict], ['0', '連続', 'ok']);
});

test('FR-PROD-SCHED-126 読めない値があれば表を出さず、どの欄かを添えて知らせる', () => {
  const bad = {...graph, daySlots: [{day_id: 1, kind: 'meal', label: '昼食', planned_start: t('12:30'), planned_end: t('11:30')}]};
  const v = transitionView(day, bad);
  assert.deepEqual([v.rows, v.short], [[], 0]);
  assert.match(v.error, /meals\[0\]\.end/);
});

test('印は1シーン分だけ直し、連続も準備も無くなれば行を外す', () => {
  let marks = withMark([], 1, 4, {continuous: true});
  marks = withMark(marks, 1, 7, {prep_keys: ['hana']});
  assert.deepEqual(marks.map((m) => `${m.scene_id}:${m.continuous}:${m.prep_keys.join('+')}`), ['4:true:', '7:false:hana']);
  marks = withMark(marks, 1, 4, {continuous: false});
  assert.deepEqual(marks.map((m) => m.scene_id), [7]);
});
