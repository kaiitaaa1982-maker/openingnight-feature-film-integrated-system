// 道路使用の依頼の段の案内（会社ルートの plans/2026-11-28-parking-map-and-road-use-flow.md の手順5）
import test from 'node:test';
import assert from 'node:assert/strict';
import {GUIDE_STEPS, guideStep, hereTarget} from '../src/production/road-use/road-use-guide-model.mjs';

const line = [[{lat: 35.1, lng: 139.1}, {lat: 35.1005, lng: 139.1}]];
const view = (patch = {}) => ({state: 'requested', unmeasured: [], application: null, ...patch});

test('FR-PROD-SCOUT-005 段は 寄せる・線を引く・日と時刻・依頼する・申請書・寸法・提出 の7つで、どれにもすることの1文がある', () => {
  assert.deepEqual(GUIDE_STEPS.map((s) => s.label), ['寄せる', '線を引く', '日と時刻', '依頼する', '申請書', '寸法', '提出']);
  for (const s of GUIDE_STEPS) assert.ok(s.text.length > 10, s.label);
});

test('FR-PROD-SCOUT-005 新しい依頼: 座標の無い地点は「寄せる」、座標のある地点は「線を引く」から始まる', () => {
  assert.deepEqual(guideStep({editor: {lines: []}, point: {lat: null, lng: null}}), {no: 1, done: false});
  assert.deepEqual(guideStep({editor: {lines: []}, point: {lat: 35, lng: 139}}), {no: 2, done: false});
  assert.deepEqual(guideStep({editor: {lines: [[]]}, point: {lat: 35, lng: 139}}), {no: 2, done: false}, '点の無い線は線を引いていない');
});

test('FR-PROD-SCOUT-005 新しい依頼: 線かスクショの手書きがあれば「日と時刻」、使う日が入れば「依頼する」', () => {
  assert.equal(guideStep({editor: {lines: line}, point: {lat: 35, lng: 139}}).no, 3);
  assert.equal(guideStep({editor: {lines: [], sketchStrokes: [{points: [1]}]}, point: null}).no, 3);
  assert.equal(guideStep({editor: {lines: line, startsOn: ' '}, point: null}).no, 3);
  assert.equal(guideStep({editor: {lines: line, startsOn: '2026-12-10'}, point: null}).no, 4);
});

test('FR-PROD-SCOUT-005 出した依頼: 依頼中は「申請書」（人が画面で下書きを作るか Claude が作る）、下書き済みで寸法が未確認なら「寸法」、測ったら「提出」', () => {
  assert.equal(guideStep({view: view()}).no, 5);
  assert.equal(guideStep({view: view({state: 'drafted', unmeasured: ['歩道の幅'], application: {state: 'draft'}})}).no, 6);
  assert.deepEqual(guideStep({view: view({state: 'drafted', application: {state: 'draft'}})}), {no: 7, done: false});
});

test('FR-PROD-SCOUT-005 申請が提出・差戻なら「提出」の段のまま、許可・済みなら終わり', () => {
  assert.deepEqual(guideStep({view: view({state: 'drafted', application: {state: 'submitted'}})}), {no: 7, done: false});
  assert.deepEqual(guideStep({view: view({state: 'drafted', application: {state: 'returned'}})}), {no: 7, done: false});
  assert.deepEqual(guideStep({view: view({state: 'drafted', application: {state: 'permitted'}})}), {no: 7, done: true});
  assert.deepEqual(guideStep({view: view({state: 'drafted', application: {state: 'done'}})}), {no: 7, done: true});
});

test('FR-PROD-SCOUT-005 取り下げた依頼は、画面で直している値から段を決める', () => {
  assert.equal(guideStep({view: view({state: 'withdrawn'}), editor: {lines: line, startsOn: '2026-12-10'}}).no, 4);
});

test('FR-PROD-SCOUT-005 線の並びに空の値が混じっても止まらず、数でない座標は座標なしと数える', () => {
  assert.equal(guideStep({editor: {lines: [null, undefined]}, point: {lat: 35, lng: 139}}).no, 2);
  assert.equal(guideStep({editor: {lines: []}, point: {lat: '', lng: 139}}).no, 1);
  assert.equal(guideStep({editor: {lines: []}, point: {lat: 'x', lng: 'y'}}).no, 1);
});

test('FR-PROD-SCOUT-024 「次はここ」は1か所だけ: 新しい依頼は線 → 使う日 → 依頼する、保存した依頼は下の帯、許可・提出のあと・取り下げは出さない', () => {
  const point = {lat: 35, lng: 139};
  const line = [[{latE6: 35000000, lngE6: 139000000}, {latE6: 35000100, lngE6: 139000100}]];
  assert.equal(hereTarget({editor: {lines: []}, point}), 'line');
  assert.equal(hereTarget({editor: {lines: []}, point: {lat: null, lng: null}}), 'line', '座標の無い地点でも線の所（住所で寄せて引く）');
  assert.equal(hereTarget({editor: {lines: line}, point}), 'date');
  assert.equal(hereTarget({editor: {lines: line, startsOn: '2027-01-10'}, point}), 'submit');
  const view = {state: 'requested', unmeasured: [], application: null};
  assert.equal(hereTarget({view, editor: {lines: line}, point}), 'next');
  assert.equal(hereTarget({view: {...view, state: 'drafted', unmeasured: ['width'], application: {state: 'draft'}}, editor: {lines: line}, point}), 'next', '寸法');
  assert.equal(hereTarget({view: {...view, state: 'drafted', application: {state: 'draft'}}, editor: {lines: line}, point}), null, '提出（許可申請の画面へ）');
  assert.equal(hereTarget({view: {...view, state: 'drafted', application: {state: 'submitted'}}, editor: {lines: line}, point}), null);
  assert.equal(hereTarget({view: {...view, state: 'drafted', application: {state: 'permitted'}}, editor: {lines: line}, point}), null);
  assert.equal(hereTarget({view: {...view, state: 'withdrawn'}, editor: {lines: line}, point}), null);
});
