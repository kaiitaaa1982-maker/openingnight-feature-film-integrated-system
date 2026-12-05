// ロケ地の下の駐車場の、画面に依らない決まり（src/production/location-parkings-model.mjs）。
// 「地図」の行き先・並べ替えと番号・保存の前の誤り・プリプロとノートへの写し方を確かめる。地点名・住所・リンクは架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PARKING_LIMITS, addParking, addressMapHref, editParking, isParkingMapUrl, moveParking, parkingGuideText, parkingMapHref,
  parkingProblems, parkingView, removeParking,
} from '../src/production/location-parkings-model.mjs';
import {PARKING_LIMITS as SERVER_LIMITS, normalizeParkings} from '../src/production.mjs';
import {meetingDocument} from '../src/preprod/preprod-model.mjs';
import {fillFields} from '../src/notebook/notebook-model.mjs';

const P1 = {no: 1, name: '架空第一駐車場', address: '架空県架空市駐車町1-1', mapUrl: 'https://example.invalid/maps/p1', note: '高さ2.1mまで'};
const P2 = {no: 2, name: '架空河川敷', address: '架空県架空市川辺2', mapUrl: null, note: null};
const P3 = {no: 3, name: '架空の空き地', address: null, mapUrl: null, note: null};
const UNSAFE = ['javascript:alert(1)', ' javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,<b>x</b>', 'http://example.invalid/maps', 'HTTPS://example.invalid/maps',
  'https://', 'https://exa mple.invalid/', 'https://example.invalid/\nnext', '//example.invalid/maps', 'example.invalid/maps'];

test('「地図」は https:// のリンクだけを行き先にし、javascript: などの入力中の値は href にならない', () => {
  for (const mapUrl of UNSAFE) {
    assert.equal(isParkingMapUrl(mapUrl), false, mapUrl);
    assert.equal(parkingMapHref({name: '架空', address: '架空県架空市1', mapUrl}), null, `住所があっても、誤ったリンクの行は地図を出さない: ${mapUrl}`);
  }
  assert.equal(parkingMapHref(P1), P1.mapUrl);
  assert.equal(parkingMapHref({...P1, mapUrl: `  ${P1.mapUrl} `}), P1.mapUrl, '前後の空白は落としてから使う');
});

test('リンクが無く住所がある行は、ロケ地の住所と同じ地図の検索を出す。どちらも無ければ出さない', () => {
  assert.equal(parkingMapHref(P2), `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(P2.address)}`);
  assert.equal(parkingMapHref(P2), addressMapHref(P2.address));
  assert.equal(parkingMapHref({...P2, mapUrl: '  '}), addressMapHref(P2.address), '空白だけのリンクは無いのと同じ');
  assert.equal(parkingMapHref(P3), null);
  assert.equal(parkingMapHref({...P3, address: '  '}), null);
  assert.equal(addressMapHref('架空県 1&2'), 'https://www.google.com/maps/search/?api=1&query=%E6%9E%B6%E7%A9%BA%E7%9C%8C%201%262', '住所は検索の値として符号にする');
});

test('並べ替え・足す・消すで、番号が並び順に振り直り、もとの並びは変えない', () => {
  const list = [P1, P2, P3];
  const up = moveParking(list, 2, -1);
  assert.deepEqual(up.map((p) => [p.no, p.name]), [[1, P1.name], [2, P3.name], [3, P2.name]]);
  assert.deepEqual(moveParking(up, 0, 1).map((p) => [p.no, p.name]), [[1, P3.name], [2, P1.name], [3, P2.name]]);
  assert.deepEqual(list.map((p) => p.name), [P1.name, P2.name, P3.name], 'もとの並びはそのまま');
  assert.deepEqual(moveParking(list, 0, -1).map((p) => p.name), [P1.name, P2.name, P3.name], '先頭を上へは動かない');
  assert.deepEqual(moveParking(list, 2, 1).map((p) => p.name), [P1.name, P2.name, P3.name], '最後を下へは動かない');
  assert.deepEqual(removeParking(list, 0).map((p) => [p.no, p.name]), [[1, P2.name], [2, P3.name]]);
  const added = addParking([P1]);
  assert.deepEqual(added[1], {name: '', address: '', mapUrl: '', note: '', no: 2});
  assert.deepEqual(editParking(added, 1, {name: '架空第三'}).map((p) => [p.no, p.name]), [[1, P1.name], [2, '架空第三']]);
  assert.deepEqual(editParking(editParking([P1, P2], 1, {note: 'あ'}), 1, {note: ''}), [P1, P2], '打って消した欄は読み戻した行と同じ（未保存の変更に数えない）');
});

test('保存の前に、地点名なし・https:// で始まらないリンク・長すぎる値・21件目を示し、正しい行には何も出さない', () => {
  assert.deepEqual(parkingProblems([P1, P2, P3]), []);
  assert.deepEqual(parkingProblems([{...P1, name: '  '}]), [{index: 0, field: 'name', message: '地点名が要る'}]);
  assert.deepEqual(parkingProblems([P1, {...P2, mapUrl: 'javascript:alert(1)'}]), [{index: 1, field: 'mapUrl', message: 'https:// だけ'}]);
  assert.deepEqual(parkingProblems([{...P1, note: 'あ'.repeat(PARKING_LIMITS.note + 1)}]), [{index: 0, field: 'note', message: `${PARKING_LIMITS.note}字まで`}]);
  const many = Array.from({length: PARKING_LIMITS.perLocation + 1}, (_, i) => ({...P3, name: `架空${i + 1}`}));
  assert.deepEqual(parkingProblems(many), [{index: PARKING_LIMITS.perLocation, field: 'row', message: `${PARKING_LIMITS.perLocation}件まで`}]);
  assert.deepEqual(parkingProblems(many.slice(0, PARKING_LIMITS.perLocation)), [], '20件目までは通る');
});

test('画面の判定はサーバーの保存と同じ所を読む（画面で通る行はサーバーも通し、画面で止めるリンクはサーバーも 422 にする）', () => {
  assert.equal(SERVER_LIMITS, PARKING_LIMITS);
  assert.equal(normalizeParkings([P1, P2], 'loc').length, 2);
  for (const mapUrl of UNSAFE) assert.throws(() => normalizeParkings([{name: '架空', mapUrl}], 'loc'), /https:\/\//, mapUrl);
  assert.throws(() => normalizeParkings([{name: '', mapUrl: null}], 'loc'));
  assert.throws(() => normalizeParkings(Array.from({length: PARKING_LIMITS.perLocation + 1}, () => ({name: '架空'})), 'loc'));
});

const production = {
  scenes: [{id: 1, scene_no: '1', location_key: 'a'}, {id: 2, scene_no: '2', location_key: 'b'}],
  days: [{id: 11, shoot_date: '2026-11-03', unit: 'A', label: '1日目', assignments: [{scene_id: 1, sequence_order: 1}, {scene_id: 2, sequence_order: 2}]}],
  locations: [
    {key: 'a', name: '架空の灯台', address: '架空市1-1', green_room: '管理棟', parking: '敷地内に2台', parkings: [P1, P2, {...P3, mapUrl: 'javascript:alert(1)'}]},
    {key: 'b', name: '架空の港', address: '架空市2-2', green_room: '', parking: '第2', parkings: []},
    {key: 'c', name: '架空の岬', address: '', parking: ''},
  ],
};

test('プリプロの段取りのロケ地: 駐車場ごとに番号・地点名・住所・地図の行き先を出し、駐車場が無いロケ地は今の形のまま', () => {
  const doc = meetingDocument({production, scripts: {scripts: []}, field: {tasks: []}, plans: {}, today: '2026-11-01'});
  const [a, b, c] = doc.locations;
  assert.equal(a.parking, '敷地内に2台', '今の駐車の文字は残る');
  assert.deepEqual(a.parkings, [
    {no: 1, name: P1.name, address: P1.address, href: P1.mapUrl},
    {no: 2, name: P2.name, address: P2.address, href: addressMapHref(P2.address)},
    {no: 3, name: P3.name, address: '', href: null},
  ]);
  assert.deepEqual(b.parkings, []);
  assert.deepEqual(c.parkings, [], 'parkings を持たないロケ地も空の並び');
  assert.equal(b.parking, '第2');
  assert.deepEqual(parkingView({parkings: [{...P2, no: undefined}]}).map((p) => p.no), [1], '番号が無ければ並び順');
});

test('ノートの「ロケ地の案内」: 控室・駐車場の欄に、駐車場の地点名・住所・保存したリンクが入る。駐車場が無ければ今の文のまま', () => {
  const value = (key) => fillFields('location', production, {locationKey: key}).find((x) => x.label === '控室・駐車場').value;
  assert.equal(value('a'), `管理棟／敷地内に2台／駐車場1 ${P1.name}（${P1.address}） ${P1.mapUrl}／駐車場2 ${P2.name}（${P2.address}）／駐車場3 ${P3.name}`);
  assert.doesNotMatch(value('a'), /javascript:/, '誤ったリンクは案内の文に入れない');
  assert.equal(value('b'), '第2');
  assert.equal(parkingGuideText(production.locations[2]), '');
});
