// 日程案の空き日の入力の決まり（src/production/schedule-input/availability-model.mjs）。
// 期待値は要件 docs/requirements/production/schedule-commit.md の FR-PROD-SCHED-077 から手で書いた（触っていない名前は未指定のまま、推測で埋めない）
import test from 'node:test';
import assert from 'node:assert/strict';
import {availabilityState, fillUnset, setAvailable, toggleDate, unsetNames} from '../src/production/schedule-input/availability-model.mjs';

const dates = ['2026-12-01', '2026-12-02'];

test('FR-PROD-SCHED-077 名前ごとの状態は、触っていなければ未指定、空の一覧はどの日も不可、候補日を全部含めば全日空き', () => {
  assert.equal(availabilityState(undefined, dates), 'unset');
  assert.equal(availabilityState([], dates), 'none');
  assert.equal(availabilityState(['2026-11-30'], dates), 'none', '候補日から外した日だけなら、いまの候補日ではどの日も不可');
  assert.equal(availabilityState(['2026-12-02', '2026-12-01'], dates), 'all');
  assert.equal(availabilityState(['2026-12-01'], dates), 'some');
});

test('FR-PROD-SCHED-077 どの日も不可・全日空きは名前ごとの明示で、未指定の名前を勝手に埋めない', () => {
  let av = {cast: {}, locations: {}};
  av = setAvailable(av, 'cast', '架空花', []);
  assert.deepEqual(av.cast, {架空花: []}, 'どの日も不可は空の一覧（日程案の受け口が明示として受ける）');
  av = setAvailable(av, 'cast', '架空海', dates);
  assert.deepEqual(av.cast.架空海, dates);
  av = toggleDate(av, 'cast', '架空海', '2026-12-01', false);
  assert.deepEqual(av.cast.架空海, ['2026-12-02']);
  av = toggleDate(av, 'locations', '架空駅', '2026-12-02', true);
  assert.deepEqual(av.locations, {架空駅: ['2026-12-02']});
  // 未指定を出す。触っていない名前だけが残る
  const entities = {cast: ['架空花', '架空海', '架空空'], locations: ['架空駅', '架空港']};
  assert.deepEqual(unsetNames(av, entities), [{group: 'cast', name: '架空空'}, {group: 'locations', name: '架空港'}]);
  // 人が押したときだけ、未指定の名前を全日空きにする。指定済み（どの日も不可・一部の日）は変えない
  const filled = fillUnset(av, 'cast', entities.cast, dates);
  assert.deepEqual(filled.cast, {架空花: [], 架空海: ['2026-12-02'], 架空空: dates});
  assert.deepEqual(filled.locations, av.locations, 'ほかの組は変えない');
  assert.deepEqual(unsetNames(filled, entities), [{group: 'locations', name: '架空港'}]);
});
