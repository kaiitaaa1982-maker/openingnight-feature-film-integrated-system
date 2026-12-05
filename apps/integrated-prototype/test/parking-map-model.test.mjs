// 駐車場マップの紙（会社ルートの plans/2026-11-28-parking-map-and-road-use-flow.md の手順4）
import test from 'node:test';
import assert from 'node:assert/strict';
import {LOCATION_MARK, STATIC_URL_LIMIT, VAN_RULE, locationPlace, markerPlace, parkingMapPrintHtml, parkingMapRows, parkingMark, parkingSpec, staticMapUrl} from '../src/production/parking-map-model.mjs';
import {parkingQrSvgs} from '../src/production/parking-qr.mjs';

const location = (parkings, patch = {}) => ({name: '架空ロケ地', address: '架空県架空市架空町1-2-3', points: [], parkings, ...patch});
const P = (patch = {}) => ({name: '架空パーキング', address: '架空県架空市架空町2-1', mapUrl: null, note: null, ...patch});

test('FR-PROD-SCOUT-002 地図の印は 1〜9 が数字、10 から A（20件目は K）。0・21・小数は印なし。ロケ地は L', () => {
  assert.deepEqual([1, 9, 10, 20].map(parkingMark), ['1', '9', 'A', 'K']);
  assert.deepEqual([0, 21, 1.5, null].map(parkingMark), [null, null, null, null]);
  assert.equal(LOCATION_MARK, 'L');
});

test('FR-PROD-SCOUT-002 印の場所は地図のリンクの座標を住所より先に使い、住所は連絡先と区切りの | を除く。どちらも無ければ null', () => {
  assert.equal(markerPlace({mapUrl: 'https://www.google.com/maps/place/x/@35.1,139.2,17z', address: '架空町'}), '35.1,139.2');
  assert.equal(markerPlace({mapUrl: 'https://maps.app.goo.gl/abc', address: '架空町 1|2 03-1234-5678'}), '架空町 1 2');
  assert.equal(markerPlace({mapUrl: null, address: '  '}), null);
});

test('FR-PROD-SCOUT-002 ロケ地の印はロケ地の住所、無ければ座標のある最初の地点、どちらも無ければ null', () => {
  assert.equal(locationPlace(location([])), '架空県架空市架空町1-2-3');
  assert.equal(locationPlace(location([], {address: null, points: [{lat: null, lng: null}, {lat: 35.5, lng: 139.5}]})), '35.5,139.5');
  assert.equal(locationPlace(location([], {address: null})), null);
});

test('FR-PROD-SCOUT-003 メモはスキルの形（料金・最大・高さ・枠・徒歩・確認）を項目に分け、形に合わない文は rest に残す', () => {
  const spec = parkingSpec('料金: 30分 200円 / 最大: 24時間 1,200円 / 高さ: 2.1m / 枠: 5.0m×2.5m / 徒歩: 4分 / 確認: 2026-11-28 / 入口は北側');
  assert.deepEqual([spec.fee, spec.max, spec.height, spec.slot, spec.walk, spec.checked, spec.rest], ['30分 200円', '24時間 1,200円', '2.1m', '5.0m×2.5m', '4分', '2026-11-28', '入口は北側']);
  assert.equal(parkingSpec('平置き 安い').rest, '平置き 安い');
  assert.equal(parkingSpec(null).fee, '');
});

test('FR-PROD-SCOUT-002 地図の絵の URL は鍵があり印の場所が1つ以上あるときだけ作り、ロケ地を赤の L・駐車場を黒の番号で置く', () => {
  const rows = parkingMapRows(location([P(), P({address: null})]));
  const {url} = staticMapUrl({key: 'fake-key', location: location([]), rows});
  const params = new URL(url).searchParams;
  assert.equal(new URL(url).origin + new URL(url).pathname, 'https://maps.googleapis.com/maps/api/staticmap');
  assert.deepEqual(params.getAll('markers'), ['color:0xb3261e|label:L|架空県架空市架空町1-2-3', 'color:0x111111|label:1|架空県架空市架空町2-1']);
  assert.equal(params.get('key'), 'fake-key');
  assert.deepEqual(staticMapUrl({key: null, location: location([]), rows}), {url: null, reason: 'no_key'});
  assert.deepEqual(staticMapUrl({key: 'k', location: location([]), rows: parkingMapRows(location([P({address: null})]))}), {url: null, reason: 'no_place'});
  assert.deepEqual(staticMapUrl({key: 'k', location: location([], {address: 'あ'.repeat(2000)}), rows}), {url: null, reason: 'too_long'}, 'ロケ地の印だけで上限を超えると絵を出さない');
});

test('FR-PROD-SCOUT-003 FR-PROD-SCOUT-004 紙は名前・住所・料金・高さ・枠・徒歩と QR を出し、無い値は「未確認」、地図の絵が無いときは理由を書く。文字は逃がす', () => {
  const rows = parkingMapRows(location([P({name: '<架空>', note: '料金: 200円 / 高さ: 平置き'}), P({name: '架空B', mapUrl: null, address: null})]));
  const html = parkingMapPrintHtml({title: '架空作品', location: location([]), rows, map: {url: null, reason: 'no_key'}, qr: {1: '<svg id="q1"></svg>'}});
  assert.match(html, /&lt;架空&gt;/);
  assert.match(html, /<svg id="q1"><\/svg>/);
  assert.match(html, /地図の絵なし（地図の鍵が未設定）/);
  assert.match(html, /リンクなし/);
  assert.ok(html.includes(VAN_RULE));
  assert.equal((html.match(/未確認/g) || []).length, 6, '1件目の枠・徒歩と、2件目の料金・高さ・枠・徒歩');
});

test('FR-PROD-SCOUT-002 地図の絵があるときは img と凡例（L ロケ地 ／ 印 駐車場）を出す', () => {
  const rows = parkingMapRows(location([P()]));
  const html = parkingMapPrintHtml({title: 't', location: location([]), rows, map: {url: 'https://maps.googleapis.com/maps/api/staticmap?a=1&b=2'}});
  assert.match(html, /<img src="https:\/\/maps\.googleapis\.com\/maps\/api\/staticmap\?a=1&amp;b=2"/);
  assert.match(html, /L ロケ地 ／ 1 駐車場/);
});

test('FR-PROD-SCOUT-004 QR はリンクのある行だけ SVG で作り、読むと同じ Google マップの URL（qrcode の形を確かめる）', async () => {
  const rows = parkingMapRows(location([P(), P({address: null})]));
  const svgs = await parkingQrSvgs(rows);
  assert.deepEqual(Object.keys(svgs), ['1']);
  assert.match(svgs[1], /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svgs[1], /stroke="#111111"/);
  assert.equal(rows[0].href, 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('架空県架空市架空町2-1'));
});

test('FR-PROD-SCOUT-004 QR の行き先は https:// のリンク、無ければ連絡先を除いた住所の検索。https:// でないリンクは出さない', async () => {
  const {parkingQrHref} = await import('../src/production/parking-map-model.mjs');
  assert.equal(parkingQrHref(P({mapUrl: 'https://example.invalid/p'})), 'https://example.invalid/p');
  assert.equal(parkingQrHref(P({address: '架空町1-2 03-1234-5678 a@b.invalid'})), 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('架空町1-2'));
  assert.equal(parkingQrHref(P({mapUrl: 'http://example.invalid/p'})), null);
  assert.equal(parkingQrHref(P({address: ''})), null);
});

test('FR-PROD-SCOUT-001 紙の「印刷・PDF保存」はインラインの onclick を持たない（CSP の script-src に unsafe-inline が無い）', () => {
  const html = parkingMapPrintHtml({title: 't', location: location([]), rows: parkingMapRows(location([P()])), map: {url: null, reason: 'no_key'}});
  assert.doesNotMatch(html, /onclick=/);
  assert.match(html, /<button type="button" id="print-paper">印刷・PDF保存<\/button>/);
});

test('FR-PROD-SCOUT-002 地図の絵の URL が上限を超えるときは、住所の長い駐車場から印を外して上限（12000字）に収め、外した番号を返して紙に「地図に印なし」と出す', () => {
  const rows = parkingMapRows(location(Array.from({length: 20}, (_, i) => P({address: `架空県架空市架空町${i + 1}-1`.padEnd(30 + (i === 4 ? 60 : 0), '番地')}))));
  const full = staticMapUrl({key: 'k', location: location([]), rows});
  assert.deepEqual(full.omitted, [], '30字前後の住所の20件は全部載る');
  const long = parkingMapRows(location(Array.from({length: 20}, (_, i) => P({address: 'あ'.repeat(i === 2 ? 480 : 470)}))));
  const map = staticMapUrl({key: 'k', location: location([]), rows: long});
  assert.ok(map.url.length <= STATIC_URL_LIMIT, String(map.url.length));
  assert.equal(map.omitted[0], 3, '一番長い住所の行から外す');
  assert.equal(new URL(map.url).searchParams.getAll('markers').length, 1 + 20 - map.omitted.length);
  const html = parkingMapPrintHtml({title: 't', location: location([]), rows: long, map});
  assert.equal((html.match(/地図に印なし/g) || []).length, map.omitted.length);
  assert.doesNotMatch(html.match(/<figcaption>.*?<\/figcaption>/)[0], new RegExp(`・${rows[2].mark}・`));
});

test('FR-PROD-SCOUT-003 メモは改行でも項目を分ける', () => {
  const spec = parkingSpec('料金: 1\n最大: 2');
  assert.deepEqual([spec.fee, spec.max], ['1', '2']);
});

test('FR-PROD-SCOUT-003 表のセルは全角の括弧の前だけを出し、括弧の中は名前の下の小さい文字に回す。括弧の無い値・括弧で始まる値はそのまま', async () => {
  const {splitNote} = await import('../src/production/parking-map-model.mjs');
  assert.deepEqual(splitNote('800円（8-20時 30分200円 → 24時間最大800円が上限）'), {head: '800円', detail: '8-20時 30分200円 → 24時間最大800円が上限'});
  assert.deepEqual(splitNote('2.1m'), {head: '2.1m', detail: ''});
  assert.deepEqual(splitNote('（説明だけ）'), {head: '（説明だけ）', detail: ''});
  assert.deepEqual(splitNote(null), {head: '', detail: ''});
  const rows = parkingMapRows(location([P({note: '料金: 800円（夜は100円） / 高さ: 平置き（写真で確認） / 枠: 未確認（車両制限は全長5m） / 徒歩: 8分（550m）'})]));
  const html = parkingMapPrintHtml({title: 't', location: location([]), rows, map: {url: null, reason: 'no_key'}});
  const cells = [...html.matchAll(/<td>([^<]*)<\/td>/g)].map((m) => m[1]);
  assert.deepEqual(cells.slice(0, 4), ['800円', '平置き', '未確認', '8分']);
  assert.match(html, /<small>料金: 夜は100円 ／ 高さ: 写真で確認 ／ 枠: 車両制限は全長5m ／ 徒歩: 550m<\/small>/);
});
