// ロケ地の地点の決まり（src/production/location-points-model.mjs。移行 20261126T1945。会社ルートの plans/2026-11-23-location-scout.md の手順3）。
// Google マップのリンクから座標を読む形ごとと読まない形、座標の整数への読み替え、入力の判定、画面の編集を確かめる。リンクと座標は架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  POINT_LIMITS, addPoint, coordsFromMapUrl, coordsPatch, coordsText, degreesToE6, e6ToText, editPoint, isShortMapUrl, latToE6, lngToE6, movePoint,
  newPointKey, normalizePointPhotoInput, normalizePoints, pastePointLink, placePoint, pointMapHref, pointProblems, pointTag, pointsByLocation, removePoint,
  focusedLocations, mapLinkStatus, nextRoadFocus,
} from '../src/production/location-points-model.mjs';

test('10進の緯度・経度を100万倍の整数に読み、小数7桁目で四捨五入する（負の値は0から遠ざける）', () => {
  assert.equal(latToE6('35.6812362'), 35681236);
  assert.equal(latToE6('35.6812365'), 35681237);
  assert.equal(latToE6('-35.6812365'), -35681237);
  assert.equal(lngToE6('139.7671248'), 139767125);
  assert.equal(latToE6('35'), 35000000);
  assert.equal(latToE6('-0.0000004'), 0, '0 は符号を持たない');
  assert.equal(latToE6(35.5), 35500000, '数でも受ける');
  assert.equal(lngToE6(-139.767125), -139767125);
  assert.equal(latToE6('90'), 90000000, '境界ちょうどは通る');
  assert.equal(latToE6('90.000001'), null, '境界を1つ越えると読まない');
  assert.equal(lngToE6('180'), 180000000);
  assert.equal(lngToE6('-180.0000001'), -180000000, '7桁目で丸めて境界に収まる');
  assert.equal(lngToE6('180.0000005'), null);
  for (const bad of ['', 'abc', '35,68', '1e3', '35.', '.5', '35.6.1', Infinity, NaN, null, undefined]) assert.equal(degreesToE6(bad, 90), null, String(bad));
});

test('100万倍の整数を10進の文字に戻す（末尾の0を落とす）', () => {
  assert.equal(e6ToText(35681236), '35.681236');
  assert.equal(e6ToText(-139767125), '-139.767125');
  assert.equal(e6ToText(35000000), '35');
  assert.equal(e6ToText(-500000), '-0.5');
  assert.equal(e6ToText(7), '0.000007');
  assert.equal(e6ToText(null), '');
});

test('Google マップのリンクから座標を読む: 地点の印 !3d!4d・q=・query=・ll=・地図の中心 @', () => {
  const expect = {latE6: 35681236, lngE6: 139767125};
  assert.deepEqual(coordsFromMapUrl('https://www.google.com/maps/place/%E6%9E%B6%E7%A9%BA/@35.6800000,139.7600000,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d35.6812362!4d139.7671248'), expect, '地点の印を中心より先に読む');
  assert.deepEqual(coordsFromMapUrl('https://www.google.com/maps/@35.6812362,139.7671248,17z'), expect);
  assert.deepEqual(coordsFromMapUrl('https://www.google.com/maps/@35.6812362,139.7671248'), expect, 'ズームの無い中心');
  assert.deepEqual(coordsFromMapUrl('https://www.google.com/maps?q=35.6812362,139.7671248'), expect);
  assert.deepEqual(coordsFromMapUrl('https://maps.google.com/?q=35.6812362%2C139.7671248'), expect, '符号にしたコンマ');
  assert.deepEqual(coordsFromMapUrl('https://www.google.com/maps/search/?api=1&query=35.6812362,139.7671248'), expect);
  assert.deepEqual(coordsFromMapUrl('https://maps.google.com/maps?ll=35.6812362,139.7671248&z=16'), expect);
  assert.deepEqual(coordsFromMapUrl('https://www.google.co.jp/maps?q=-35.5,-139.25'), {latE6: -35500000, lngE6: -139250000}, '国のドメインと負の座標');
  assert.deepEqual(coordsFromMapUrl('https://www.google.com/maps/dir/?api=1&destination=35.6812362,139.7671248'), expect);
});

test('座標を読まないリンク: 短いリンク・Google マップでない・場所の名前の q=・範囲外・https でない', () => {
  for (const url of [
    'https://maps.app.goo.gl/AbCdEfGhIjKlMnOp9', 'https://goo.gl/maps/AbCdEfGhIjK',
    'https://example.invalid/maps/@35.6812362,139.7671248,17z', 'https://www.google.com/search?q=35.68,139.76', 'https://notgoogle.com/maps?q=35.68,139.76',
    'https://www.google.com/maps?q=%E6%9E%B6%E7%A9%BA%E9%A7%85', 'https://www.google.com/maps/@95.0,139.0,17z', 'https://www.google.com/maps?q=35.68,190.1',
    'http://www.google.com/maps/@35.6812362,139.7671248,17z', 'javascript:alert(1)', '', null,
  ]) assert.equal(coordsFromMapUrl(url), null, String(url));
  assert.equal(isShortMapUrl('https://maps.app.goo.gl/AbCdEfGhIjKlMnOp9'), true);
  assert.equal(isShortMapUrl('https://www.google.com/maps/@35,139,17z'), false);
});

test('保存の入力: 並び順で番号、識別子は保ち無ければ振る、座標はリンクから補う（送った座標が先）', () => {
  const rows = normalizePoints([
    {key: 'corner', name: ' 架空商店街の角 ', lat: '35.6812362', lng: 139.7671248, mapUrl: null, note: '夕方は逆光'},
    {name: '架空公園 東口', mapUrl: 'https://www.google.com/maps/@35.1,139.2,17z'},
    {name: '架空ビル 裏口', mapUrl: 'https://maps.app.goo.gl/AbCdEfGhIjKlMnOp9'},
    {key: 'p2', name: '架空の橋', lat: 1, lng: 2, mapUrl: 'https://www.google.com/maps/@35.1,139.2,17z'},
  ], 'here');
  assert.deepEqual(rows.map((r) => [r.point_key, r.point_no, r.name, r.lat_e6, r.lng_e6]), [
    ['corner', 1, '架空商店街の角', 35681236, 139767125],
    ['p3', 2, '架空公園 東口', 35100000, 139200000],
    ['p4', 3, '架空ビル 裏口', null, null],
    ['p2', 4, '架空の橋', 1000000, 2000000],
  ]);
  assert.equal(rows[0].location_key, 'here');
  assert.equal(rows[0].note, '夕方は逆光');
  assert.equal(rows[2].map_url, 'https://maps.app.goo.gl/AbCdEfGhIjKlMnOp9', '短いリンクは残し、座標は空のまま');
});

test('保存の入力の誤り: 地点名なし・https でないリンク・緯度だけ・範囲外・51件・識別子の重複', () => {
  const reject = (points, pattern) => assert.throws(() => normalizePoints(points, 'here'), pattern);
  reject([{name: ''}], /地点名/);
  reject([{name: '架空', mapUrl: 'http://www.google.com/maps'}], /https:\/\//);
  reject([{name: '架空', mapUrl: 'javascript:alert(1)'}], /https:\/\//);
  reject([{name: '架空', lat: '35.6'}], /両方/);
  reject([{name: '架空', lat: '91', lng: '139'}], /緯度/);
  reject([{name: '架空', lat: '35', lng: '181'}], /経度/);
  reject([{name: '架空', lat: 'abc', lng: '139'}], /緯度/);
  reject(Array.from({length: POINT_LIMITS.perLocation + 1}, (_, n) => ({name: `架空${n}`})), /50件まで/);
  reject([{key: 'a', name: '架空1'}, {key: 'a', name: '架空2'}], /重複/);
  reject([{key: 'x'.repeat(81), name: '架空'}], /識別子/);
  reject({name: '架空'}, /地点を確認/);
  reject(['架空'], /地点を確認/);
  assert.equal(normalizePoints(Array.from({length: POINT_LIMITS.perLocation}, (_, n) => ({name: `架空${n}`})), 'here').length, 50, '上限ちょうどは通る');
});

test('DB の行を受け口の形に戻す（番号順・写真を地点ごとに番号順で添える）', () => {
  const map = pointsByLocation([
    {location_key: 'here', point_key: 'b', point_no: 2, name: '架空B', lat_e6: null, lng_e6: null, map_url: null, note: null},
    {location_key: 'here', point_key: 'a', point_no: 1, name: '架空A', lat_e6: '35681236', lng_e6: 139767125, map_url: 'https://www.google.com/maps/@35,139,17z', note: 'メモ'},
  ], [
    {location_key: 'here', point_key: 'a', photo_no: 2, document_id: 9, file_name: '架空2.jpg'},
    {location_key: 'here', point_key: 'a', photo_no: 1, document_id: 7, file_name: '架空1.jpg'},
  ]);
  assert.deepEqual(map.get('here'), [
    {key: 'a', no: 1, name: '架空A', lat: 35.681236, lng: 139.767125, mapUrl: 'https://www.google.com/maps/@35,139,17z', note: 'メモ',
      photos: [{documentId: 7, no: 1, fileName: '架空1.jpg'}, {documentId: 9, no: 2, fileName: '架空2.jpg'}]},
    {key: 'b', no: 2, name: '架空B', lat: null, lng: null, mapUrl: null, note: null, photos: []},
  ]);
});

test('画面の編集: 足す・直す・上下・消すで番号が並び順に振り直り、識別子は変わらない', () => {
  let list = addPoint([]);
  list = addPoint(list);
  assert.deepEqual(list.map((p) => [p.key, p.no]), [['p1', 1], ['p2', 2]]);
  list = editPoint(list, 0, {name: '架空A', note: ''});
  assert.equal(list[0].note, null, '空にした欄は null');
  list = movePoint(list, 0, 1);
  assert.deepEqual(list.map((p) => [p.key, p.no]), [['p2', 1], ['p1', 2]]);
  assert.deepEqual(movePoint(list, 0, -1).map((p) => p.key), ['p2', 'p1'], '先頭より上へは動かない');
  list = removePoint(list, 0);
  assert.deepEqual(list.map((p) => [p.key, p.no]), [['p1', 1]]);
  assert.equal(newPointKey(['p1', 'p3']), 'p4');
  assert.equal(newPointKey(['p2', 'corner']), 'p3');
  assert.deepEqual(addPoint([], {}, ['p1', 'p2']).map((p) => p.key), ['p3'], '保存済みの識別子（画面で消したものを含む）を使い回さない');
});

test('FR-PROD-SCOUT-025 リンクを貼ると座標で地点のピンを置き直し（前の座標を上書き）、座標の無いリンクは座標を変えない。ピンを置くと小数6桁に寄せる', () => {
  const link = 'https://www.google.com/maps/@35.6812362,139.7671248,17z';
  let list = addPoint([], {name: '架空'});
  list = pastePointLink(list, 0, link);
  assert.deepEqual([list[0].mapUrl, list[0].lat, list[0].lng], [link, 35.681236, 139.767125]);
  list = pastePointLink(list, 0, 'https://www.google.com/maps/@1,2,17z');
  assert.deepEqual([list[0].lat, list[0].lng], [1, 2], '貼り直したリンクの座標で置き直す');
  list = pastePointLink(list, 0, 'https://www.google.com/maps/place/架空の場所');
  assert.deepEqual([list[0].lat, list[0].lng], [1, 2], '座標の無いリンクは座標を変えない');
  list = pastePointLink(list, 0, link);
  list = pastePointLink(addPoint([], {name: '架空'}), 0, 'https://maps.app.goo.gl/AbCdEfGhIjKlMnOp9');
  assert.deepEqual([list[0].lat, list[0].lng], [null, null], '短いリンクでは座標を作らない');
  list = placePoint(list, 0, 35.12345678, 139.98765432);
  assert.deepEqual([list[0].lat, list[0].lng], [35.123457, 139.987654]);
  assert.deepEqual(placePoint(list, 0, 95, 139).map((p) => p.lat), [35.123457], '範囲外のピンは無視する');
  assert.equal(coordsText(list[0]), '35.123457, 139.987654');
  assert.deepEqual(coordsPatch('35.5, 139.25'), {lat: 35.5, lng: 139.25});
  assert.deepEqual(coordsPatch(''), {lat: null, lng: null});
  assert.equal(coordsPatch('35.5'), null);
});

test('地点の札・地図の行き先・保存前の誤り', () => {
  assert.deepEqual(pointTag({lat: null, lng: null, photos: []}), {label: '座標なし', alert: true});
  assert.deepEqual(pointTag({lat: 35, lng: 139, photos: []}), {label: '写真なし', alert: false});
  assert.equal(pointTag({lat: 35, lng: 139, photos: [{documentId: 1}]}), null);
  assert.equal(pointMapHref({lat: 35.5, lng: 139.25}), 'https://www.google.com/maps/search/?api=1&query=35.5,139.25');
  assert.equal(pointMapHref({lat: null, lng: null, mapUrl: 'https://maps.app.goo.gl/AbCd'}), 'https://maps.app.goo.gl/AbCd');
  assert.equal(pointMapHref({lat: null, lng: null, mapUrl: 'javascript:alert(1)'}), null);
  const problems = pointProblems([{name: '', mapUrl: 'http://example.invalid'}, {name: 'x'.repeat(161)}]);
  assert.deepEqual(problems.map((p) => [p.index, p.field, p.message]), [[0, 'name', '地点名が要る'], [0, 'mapUrl', 'https:// だけ'], [1, 'name', '160字まで']]);
});

test('写真の本文: JPEG・PNG・WebP だけ、6MB まで、中身が base64', () => {
  const ok = normalizePointPhotoInput({locationKey: 'here', pointKey: 'p1', fileName: '架空.jpg', mimeType: 'image/jpeg', base64: btoa(String.fromCharCode(0xff, 0xd8, 0xff) + 'abc')});
  assert.equal(ok.locationKey, 'here');
  assert.ok(ok.bytes instanceof Uint8Array && ok.bytes.length > 0);
  const reject = (patch, pattern) => assert.throws(() => normalizePointPhotoInput({locationKey: 'here', pointKey: 'p1', fileName: '架空.jpg', mimeType: 'image/jpeg', base64: 'QUJD', ...patch}), pattern);
  reject({mimeType: 'application/pdf'}, /JPEG/);
  reject({base64: '***'}, /読めません/);
  reject({base64: btoa('abc')}, /JPEG・PNG・WebP ではありません/);
  reject({mimeType: 'image/png', base64: btoa(String.fromCharCode(0xff, 0xd8, 0xff) + 'abc')}, /JPEG・PNG・WebP ではありません/);
  reject({base64: 'A'.repeat(8_000_004)}, /6MB/);
  reject({pointKey: ''}, /地点/);
  reject({fileName: ''}, /ファイル名/);
});

test('座標の欄を明示して空（null）にした地点は、リンクから座標を読まない。欄が無いときだけ読む', () => {
  const link = 'https://www.google.com/maps/@35.6812362,139.7671248,17z';
  const [cleared, absent] = normalizePoints([{key: 'a', name: '架空A', lat: null, lng: null, mapUrl: link}, {key: 'b', name: '架空B', mapUrl: link}], 'here');
  assert.deepEqual([cleared.lat_e6, cleared.lng_e6], [null, null]);
  assert.deepEqual([absent.lat_e6, absent.lng_e6], [35681236, 139767125]);
  // 画面: 座標を消すと null を送り、リンクを貼ると画面で座標を入れる（座標の欄はいつも送る）
  let list = editPoint(addPoint([], {name: '架空', lat: 35.5, lng: 139.5}), 0, coordsPatch(''));
  assert.deepEqual([list[0].lat, list[0].lng], [null, null]);
  assert.ok(Object.hasOwn(list[0], 'lat') && Object.hasOwn(list[0], 'lng'));
  list = pastePointLink(list, 0, link);
  assert.deepEqual([list[0].lat, list[0].lng], [35.681236, 139.767125]);
});

test('数で渡した座標は1回だけ丸める（7桁に寄せてから6桁に丸め直さない）', () => {
  assert.equal(latToE6(35.12345649999), 35123456);
  assert.equal(latToE6(-35.12345649999), -35123456);
  assert.equal(latToE6(35.1234565001), 35123457);
  assert.equal(lngToE6(180), 180000000);
  assert.equal(lngToE6(180.0000006), null);
});

test('FR-PROD-SCOUT-025 貼ったリンクの読み取りの結果を1行で返す（座標あり・短いリンク・場所の名前だけ・Google マップでない・空）', () => {
  assert.equal(mapLinkStatus('').kind, 'empty');
  assert.match(mapLinkStatus('https://www.google.com/maps/@35.6812362,139.7671248,17z').message, /^リンクの座標は 35\.681236, 139\.767125$/, '開いただけでは「置きました」と言わない');
  const ok = mapLinkStatus('https://www.google.com/maps/@35.6812362,139.7671248,17z', {pasted: true});
  assert.equal(ok.kind, 'ok');
  assert.match(ok.message, /35\.681236, 139\.767125/);
  assert.equal(mapLinkStatus('https://maps.app.goo.gl/AbCdEfGhIjKlMnOp9').kind, 'short');
  assert.equal(mapLinkStatus('https://www.google.com/maps/place/架空の場所').kind, 'place');
  assert.equal(mapLinkStatus('https://example.invalid/maps/@35.6,139.7,17z').kind, 'other');
  assert.equal(mapLinkStatus('地図').kind, 'other');
});

test('FR-PROD-SCOUT-023 道路使用の依頼を開いている間はそのロケ地だけを出し、閉じた知らせは開いていたロケ地からのときだけ元へ戻す', () => {
  const locations = [{key: 'L1'}, {key: 'L2'}, {key: 'L3'}];
  assert.deepEqual(focusedLocations(locations, null).map((l) => l.key), ['L1', 'L2', 'L3']);
  assert.deepEqual(focusedLocations(locations, 'L2').map((l) => l.key), ['L2']);
  assert.equal(nextRoadFocus(null, 'L2', true), 'L2');
  assert.equal(nextRoadFocus('L2', 'L2', false), null);
  assert.equal(nextRoadFocus('L2', 'L1', false), 'L2', 'ほかのロケ地が消えるときの「閉じた」で戻さない');
});
