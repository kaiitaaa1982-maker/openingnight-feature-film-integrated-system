// 香盤の役の整理（src/production/role-cleanup-model.mjs）の試験。架空の役とシーンだけを使う。
import test from 'node:test';
import assert from 'node:assert/strict';
import {ROLE_CLEANUP_LANGUAGE, applyRoleCleanup, parseRoleCleanup, previewRoleCleanup} from '../src/production/role-cleanup-model.mjs';

const graph = () => ({
  characters: [
    {key: 'a', name: 'アオイ', short_name: 'ア', actor_name: '架空一郎', note: null},
    {key: 'role:アオイ', name: 'アオイ', short_name: null, actor_name: null, note: null},
    {key: 'role:第1話', name: '第1話', short_name: null, actor_name: null, note: null},
    {key: 'b', name: 'ボタン', short_name: 'ボ', actor_name: null, note: null},
  ],
  appearances: [
    {scene_id: 1, character_key: 'a'},
    {scene_id: 1, character_key: 'role:アオイ'},
    {scene_id: 2, character_key: 'role:アオイ'},
    {scene_id: 3, character_key: 'role:第1話'},
    {scene_id: 3, character_key: 'b'},
  ],
  calls: [
    {day_id: 10, character_key: 'a', call_time: '2099-01-01T08:00', ready_time: null, wrap_time: null, note: '残す'},
    {day_id: 10, character_key: 'role:アオイ', call_time: '2099-01-01T07:00', ready_time: null, wrap_time: null, note: '重なるので捨てる'},
    {day_id: 11, character_key: 'role:アオイ', call_time: '2099-01-02T09:00', ready_time: null, wrap_time: null, note: '移す'},
    {day_id: 11, character_key: 'role:第1話', call_time: null, ready_time: null, wrap_time: null, note: null},
  ],
  looks: [
    {key: 'look-1', character_key: 'role:アオイ', label: '1'},
    {key: 'look-2', character_key: 'role:第1話', label: '1'},
  ],
  sceneLooks: [
    {scene_id: 2, look_key: 'look-1'},
    {scene_id: 3, look_key: 'look-2'},
  ],
  transitionMarks: [
    {day_id: 10, scene_id: 2, continuous: false, prep_keys: ['role:アオイ', 'a']},
    {day_id: 10, scene_id: 3, continuous: false, prep_keys: ['role:第1話']},
    {day_id: 11, scene_id: 3, continuous: true, prep_keys: ['role:第1話', 'b']},
  ],
  sceneDetails: [{scene_id: 1}, {scene_id: 2}, {scene_id: 3}],
  locations: [],
  daySlots: [],
});

const plan = (actions) => JSON.stringify({language: ROLE_CLEANUP_LANGUAGE, workId: 7, actions});

test('FR-PROD-SCHED-129 案を読み、作品に無い役・2回扱う役・自分へのまとめ・消える役へのまとめを誤りにする', () => {
  const {characters} = graph();
  const ok = parseRoleCleanup(plan([{kind: 'merge', key: 'role:アオイ', into: 'a'}, {kind: 'delete', key: 'role:第1話'}]), {characters, workId: 7});
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.actions, [{kind: 'merge', key: 'role:アオイ', into: 'a'}, {kind: 'delete', key: 'role:第1話'}]);

  const cases = [
    [plan([{kind: 'delete', key: 'zz'}]), /この作品にありません/],
    [plan([{kind: 'delete', key: 'b'}, {kind: 'merge', key: 'b', into: 'a'}]), /2回扱って/],
    [plan([{kind: 'merge', key: 'a', into: 'a'}]), /自分へは/],
    [plan([{kind: 'merge', key: 'role:アオイ', into: 'b'}, {kind: 'delete', key: 'b'}]), /まとめる先の役 b も整理の対象/],
    [plan([{kind: 'rename', key: 'a'}]), /kind は delete か merge/],
    [plan([]), /1件以上/],
    [JSON.stringify({language: 'x/1', actions: [{kind: 'delete', key: 'b'}]}), /language は role-cleanup\/1/],
    [JSON.stringify({language: ROLE_CLEANUP_LANGUAGE, workId: 8, actions: [{kind: 'delete', key: 'b'}]}), /別の作品/],
    ['{', /JSON として読めません/],
  ];
  for (const [input, pattern] of cases) {
    const r = parseRoleCleanup(input, {characters, workId: 7});
    assert.ok(r.problems.some((p) => pattern.test(p)), `${input} → ${r.problems.join(' / ')}`);
    assert.deepEqual(r.actions, [], '誤りがあれば何も当てない');
  }
});

test('FR-PROD-SCHED-130 まとめると出演・入り時間・衣装・準備の印が移り、移した先にすでにあるものは移した先を残す', () => {
  const before = graph();
  const after = applyRoleCleanup(before, [{kind: 'merge', key: 'role:アオイ', into: 'a'}]);
  assert.deepEqual(after.characters.map((c) => c.key), ['a', 'role:第1話', 'b']);
  assert.deepEqual(after.appearances.filter((x) => x.character_key === 'a').map((x) => x.scene_id).sort(), [1, 2]);
  assert.equal(after.appearances.some((x) => x.character_key === 'role:アオイ'), false);
  assert.equal(after.appearances.length, 4, 'シーン1の重なりは1件にする');
  const callsA = after.calls.filter((c) => c.character_key === 'a');
  assert.deepEqual(callsA.map((c) => [c.day_id, c.note]).sort(), [[10, '残す'], [11, '移す']]);
  assert.deepEqual(after.looks.find((l) => l.key === 'look-1'), {key: 'look-1', character_key: 'a', label: '1'});
  assert.deepEqual(after.sceneLooks.find((s) => s.look_key === 'look-1'), {scene_id: 2, look_key: 'look-1'});
  assert.deepEqual(after.transitionMarks.find((m) => m.scene_id === 2 && m.day_id === 10).prep_keys, ['a']);
  assert.equal(before.characters.length, 4, '元の graph は変えない');
  assert.equal(before.appearances.length, 5);
});

test('FR-PROD-SCHED-131 出演ごと削除すると役の出演・入り時間・衣装・準備の印が消え、印は連続が無ければ行ごと消える', () => {
  const after = applyRoleCleanup(graph(), [{kind: 'delete', key: 'role:第1話'}]);
  assert.equal(after.characters.some((c) => c.key === 'role:第1話'), false);
  assert.equal(after.appearances.some((x) => x.character_key === 'role:第1話'), false);
  assert.equal(after.appearances.some((x) => x.scene_id === 3 && x.character_key === 'b'), true, 'ほかの役の出演は残す');
  assert.equal(after.calls.some((c) => c.character_key === 'role:第1話'), false);
  assert.equal(after.looks.some((l) => l.key === 'look-2'), false);
  assert.equal(after.sceneLooks.some((s) => s.look_key === 'look-2'), false);
  assert.equal(after.transitionMarks.some((m) => m.day_id === 10 && m.scene_id === 3), false, '準備の役だけの印は消える');
  assert.deepEqual(after.transitionMarks.find((m) => m.day_id === 11).prep_keys, ['b'], '連続の印は残し、消えた役だけ外す');
});

test('FR-PROD-SCHED-132 当てる前の数（出演・すでにある出演・入り時間・衣装・準備の印）を役ごとに返す', () => {
  const rows = previewRoleCleanup(graph(), [{kind: 'merge', key: 'role:アオイ', into: 'a'}, {kind: 'delete', key: 'role:第1話'}]);
  assert.deepEqual(rows[0], {kind: 'merge', key: 'role:アオイ', into: 'a', name: 'アオイ', intoName: 'アオイ', appearances: 2, alreadyThere: 1, calls: 2, looks: 1, prepMarks: 1});
  assert.deepEqual(rows[1], {kind: 'delete', key: 'role:第1話', name: '第1話', intoName: null, appearances: 1, alreadyThere: 0, calls: 1, looks: 1, prepMarks: 2});
});
