// 地点の地図の「住所で探す」と、開いたときの見え方（会社ルートの plans/2026-11-23-location-scout.md の手順11）
import test from 'node:test';
import assert from 'node:assert/strict';
import {stripContacts, geocodeQuery, initialMapView, geocodeOutcome, tapAction, SEARCH_LIMIT, SEARCH_FAILED} from '../src/production/map-search-model.mjs';

test('探す文字は前後と続く空白（全角を含む）をそろえ、空と長すぎる文字は送らない', () => {
  assert.equal(geocodeQuery('  東京都　架空区   1-2-3 '), '東京都 架空区 1-2-3');
  assert.equal(geocodeQuery(''), null);
  assert.equal(geocodeQuery('　 '), null);
  assert.equal(geocodeQuery(null), null);
  assert.equal(geocodeQuery('あ'.repeat(SEARCH_LIMIT)), 'あ'.repeat(SEARCH_LIMIT));
  assert.equal(geocodeQuery('あ'.repeat(SEARCH_LIMIT + 1)), null);
});

test('開いたときは、座標のある地点があればそれ、無ければロケ地の住所、それも無ければ日本の全体', () => {
  assert.deepEqual(initialMapView({points: [{lat: 35.1, lng: 139.1}], address: '架空市1-1'}), {kind: 'points'});
  assert.deepEqual(initialMapView({points: [{lat: null, lng: null}], address: ' 架空市1-1 '}), {kind: 'address', query: '架空市1-1'});
  assert.deepEqual(initialMapView({points: [], address: ''}), {kind: 'japan'});
  assert.deepEqual(initialMapView({}), {kind: 'japan'});
});

test('座標 0 は座標ありと読み、緯度か経度の片方だけの地点は座標なしと読む', () => {
  assert.deepEqual(initialMapView({points: [{lat: 0, lng: 0}], address: '架空市'}), {kind: 'points'});
  assert.deepEqual(initialMapView({points: [{lat: 35, lng: null}], address: '架空市'}), {kind: 'address', query: '架空市'});
});

test('見つかれば最初の候補へ寄り、見つからない・鍵が使えない・上限は、それぞれ直し方つきの知らせにする', () => {
  assert.deepEqual(geocodeOutcome('OK', [{lat: 35.68, lng: 139.76, label: '日本、架空市'}, {lat: 1, lng: 1}]), {ok: true, lat: 35.68, lng: 139.76, label: '日本、架空市'});
  assert.match(geocodeOutcome('ZERO_RESULTS', []).message, /見つかりません/);
  assert.match(geocodeOutcome('REQUEST_DENIED').message, /Geocoding API/);
  assert.match(geocodeOutcome('OVER_QUERY_LIMIT').message, /上限/);
  assert.equal(geocodeOutcome('UNKNOWN_ERROR').message, SEARCH_FAILED);
  assert.equal(geocodeOutcome('OK', []).ok, false, '候補が無い OK は寄らない');
  assert.equal(geocodeOutcome('OK', [{lat: 95, lng: 10}]).ok, false, '範囲外の緯度へは寄らない');
  assert.equal(geocodeOutcome('OK', [{lat: Number.NaN, lng: 10}]).ok, false);
});

test('地図を押すと、選んだ地点があればその地点を置き、無ければ新しい地点を足す。読むだけ・上限では何もしない', () => {
  assert.equal(tapAction({editable: true, selectedKey: 'p1'}), 'place');
  assert.equal(tapAction({editable: true, selectedKey: null}), 'add');
  assert.equal(tapAction({editable: true, selectedKey: null, full: true}), 'none');
  assert.equal(tapAction({editable: true, selectedKey: 'p1', full: true}), 'place');
  assert.equal(tapAction({editable: false, selectedKey: 'p1'}), 'none');
});

test('住所の欄に混じった電話番号とメールアドレスは Google へ送らない（番地の数字は残す）', () => {
  assert.equal(geocodeQuery('東京都架空区1-2-3 架空ビル 管理 090-1234-5678'), '東京都架空区1-2-3 架空ビル 管理');
  assert.equal(geocodeQuery('架空市4丁目5-6 03(1234)5678'), '架空市4丁目5-6');
  assert.equal(geocodeQuery('架空町7-8 連絡 kanri@example.invalid'), '架空町7-8 連絡');
  assert.equal(geocodeQuery('架空町 09012345678'), '架空町');
  assert.equal(geocodeQuery('090-1234-5678'), null, '連絡先だけなら送らない');
  assert.equal(stripContacts('架空区1-2-3').trim(), '架空区1-2-3');
  assert.equal(geocodeQuery('架空区10-20-300'), '架空区10-20-300', '0 で始まらない番地は残す');
});
