// ロケハンの画面の4つの段と、地点の道路使用の札（会社ルートの plans/2026-11-23-location-scout.md の手順10・モックの案B）
import test from 'node:test';
import assert from 'node:assert/strict';
import {legacyTabStep, roadTag, roadTagsByPoint, scoutStep, stepCounts, SCOUT_STEPS} from '../src/production/location-scouts/scout-steps-model.mjs';

const req = (patch = {}) => ({key: 'r1', state: 'requested', locationKey: 'L1', pointKey: 'P1', unmeasured: [], application: null, ...patch});
const app = (state, id = 7) => ({id, state});

test('段は 地点 → 回る順 → 道路使用 → 許可申請 の4つの順に並ぶ', () => {
  assert.deepEqual(SCOUT_STEPS.map((s) => s.label), ['地点', '回る順', '道路使用', '許可申請']);
});

test('段の指定が無いときは、地点が無ければ「地点」、あれば「回る順」を開く', () => {
  assert.equal(scoutStep(null, {hasPoints: false}), 'points');
  assert.equal(scoutStep(null, {hasPoints: true}), 'route');
  assert.equal(scoutStep('road', {hasPoints: false}), 'road');
});

test('許可申請と知らない値は画面の中の段にしない（別の画面へ移る段のため）', () => {
  assert.equal(scoutStep('permit', {hasPoints: true}), 'route');
  assert.equal(scoutStep('x', {hasPoints: false}), 'points');
});

test('香盤・日々スケの古いタブのロケ地マップは地点、ロケハンは回る順へ移し、ほかのタブは移さない', () => {
  assert.equal(legacyTabStep('location'), 'points');
  assert.equal(legacyTabStep('scout'), 'route');
  assert.equal(legacyTabStep('kouban'), null);
  assert.equal(legacyTabStep(null), null);
});

test('依頼が無い地点・取り下げだけの地点の札は「＋ 依頼」', () => {
  assert.deepEqual(roadTag([]), {kind: 'none', label: '＋ 依頼', red: false, permitId: null, requestKey: null, more: 0});
  assert.equal(roadTag([req({state: 'withdrawn'})]).kind, 'none');
});

test('申請の無い依頼は「依頼中」、申請があれば申請の状態を札にし、押すとその申請を開く', () => {
  assert.deepEqual(roadTag([req()]), {kind: 'request', label: '依頼中', red: false, permitId: null, requestKey: 'r1', more: 0});
  const tag = roadTag([req({state: 'drafted', application: app('submitted', 9)})]);
  assert.equal(tag.label, '提出');
  assert.equal(tag.permitId, 9);
  assert.equal(tag.red, false);
});

test('赤の札は差戻だけで、ほかの依頼より先に出し、残りの件数を数える', () => {
  const tag = roadTag([req({key: 'a', application: app('permitted', 1), state: 'drafted'}), req({key: 'b', state: 'drafted', application: app('returned', 2)}), req({key: 'c', state: 'withdrawn'})]);
  assert.equal(tag.label, '差戻');
  assert.equal(tag.red, true);
  assert.equal(tag.permitId, 2);
  assert.equal(tag.more, 1);
  assert.equal(roadTag([req({application: app('permitted')})]).red, false);
});

test('札は地点ごとに分け、別のロケ地の同じ地点の識別子を混ぜない', () => {
  const tags = roadTagsByPoint([req({key: 'a', locationKey: 'L1', pointKey: 'P1'}), req({key: 'b', locationKey: 'L2', pointKey: 'P1', state: 'drafted', application: app('draft')})]);
  assert.equal(tags.size, 2);
  assert.equal(tags.get('L1\u0000P1').label, '依頼中');
  assert.equal(tags.get('L2\u0000P1').label, '準備');
});

test('段の件数: 地点の数と座標なし、ロケハンの数、取り下げを除いた依頼と未測定、申請の状態ごとの数', () => {
  const locations = [{points: [{lat: 35.1, lng: 139.1}, {lat: null, lng: null}]}, {points: [{lat: 35.2, lng: 139.2}]}, {}];
  const requests = [
    req({key: 'a', unmeasured: ['歩道の幅'], application: null}),
    req({key: 'b', state: 'drafted', application: app('draft')}),
    req({key: 'c', state: 'drafted', application: app('submitted')}),
    req({key: 'd', state: 'withdrawn', application: app('withdrawn')}),
  ];
  const counts = stepCounts({locations, scouts: [{}, {}], requests});
  assert.equal(counts.points, '3か所・座標なし 1');
  assert.equal(counts.route, '2件');
  assert.equal(counts.road, '依頼 3・未測定 1');
  assert.equal(counts.permit, '準備 1・提出 1');
  assert.deepEqual(counts.alert, {points: true, road: true, permit: false});
});

test('段の件数: 何も無いときは「なし」、まだ読めていないときは「—」', () => {
  assert.deepEqual(stepCounts({locations: [], scouts: [], requests: []}), {points: 'なし', route: 'なし', road: 'なし', permit: 'なし', alert: {points: false, road: false, permit: false}});
  const loading = stepCounts({locations: [], scouts: null, requests: null});
  assert.equal(loading.route, '—');
  assert.equal(loading.road, '—');
  assert.equal(loading.permit, '—');
});

test('差戻の申請があるときは許可申請の段の件数を赤の印にする', () => {
  assert.equal(stepCounts({requests: [req({state: 'drafted', application: app('returned')})]}).alert.permit, true);
});

test('Object.prototype の名前のタブ（constructor・toString）は段に読み替えない', () => {
  assert.equal(legacyTabStep('constructor'), null);
  assert.equal(legacyTabStep('toString'), null);
  assert.equal(legacyTabStep(undefined), null);
});

test('地点の分からない依頼はどの地点の札にも入れない', () => {
  const tags = roadTagsByPoint([req({key: 'x', locationKey: null, pointKey: null}), req({key: 'y'})]);
  assert.deepEqual([...tags.keys()], ['L1\u0000P1']);
});

test('全部が取り下げなら「＋ 依頼」、取り下げを除いた件数から1を引いた数を「ほか」に出す', () => {
  assert.equal(roadTag([req({state: 'withdrawn'}), req({key: 'b', state: 'withdrawn'})]).kind, 'none');
  assert.equal(roadTag([req({key: 'a'}), req({key: 'b'}), req({key: 'c', state: 'withdrawn'})]).more, 1);
  assert.equal(roadTag(null).kind, 'none');
});

test('座標が 0 の地点は座標ありと数え、緯度か経度の片方が無い地点は座標なしと数える', () => {
  const counts = stepCounts({locations: [{points: [{lat: 0, lng: 0}, {lat: 35, lng: null}]}], scouts: [], requests: []});
  assert.equal(counts.points, '2か所・座標なし 1');
});
