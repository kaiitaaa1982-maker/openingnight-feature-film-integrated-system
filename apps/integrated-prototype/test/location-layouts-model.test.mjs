// ロケ地の配置図の純関数（src/production/location-layouts/layout-model.mjs。会社ルートの plans/2026-11-23-location-scout.md の手順5a・判断6・6b・7）。
// 入力の判定・識別子の振り方・DB の行との行き来・喫煙所の知らせ・画面の編集を確かめる。区画・備品の名前は架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LAYOUT_LIMITS, ZONE_KINDS, addWire, addZone, editEquipmentFromSheet, editZone, equipmentMarks, keptLayoutPhotos, layoutDraft, layoutPayload, layoutProblem,
  afterPhotoChange, layoutBlockedLocations, layoutsFromRows, moveZone, nextZoneName, normalizeLayout, normalizeLayoutPhotoInput, rectFrom, resizeZone, smokingWarnings, wirePoints, withSavedPhotos, zoneLabel,
} from '../src/production/location-layouts/layout-model.mjs';

const zone = (patch = {}) => ({kind: 'green_room', name: '控室A', x: 100, y: 100, w: 2000, h: 1500, capacity: 1, note: null, equipment: [], ...patch});

test('区画の種類は決まった10個（演出ベース・録音ベース・撮影部と照明部の機材置き場・機材部屋・制作ベース・控室・メイクルーム・喫煙所・その他）', () => {
  assert.deepEqual(ZONE_KINDS.map((k) => k.label), ['演出ベース', '録音ベース', '撮影部の機材置き場', '照明部の機材置き場', '機材部屋', '制作ベース', '控室', 'メイクルーム', '喫煙所', 'その他']);
});

test('配置図の本文を DB の行にする。識別子の無い区画・備品には保存済みと重ならない識別子を振り、番号は並び順', () => {
  const out = normalizeLayout({smoking: 'yes', zones: [
    zone({key: 'z2', equipment: [{name: '姿見', quantity: 1}, {key: 'e7', name: '椅子', quantity: 4, note: '折りたたみ'}]}),
    zone({kind: 'smoking', name: '喫煙所', capacity: null, x: 8000, y: 8000, w: 2000, h: 2000}),
  ], wires: [{kind: 'power', points: [[0, 0], [10000, 10000]]}]}, {savedZoneKeys: ['z1', 'z2'], savedEquipmentKeys: ['e7']});
  assert.equal(out.smoking, 'yes');
  assert.deepEqual(out.zones.map((z) => [z.zone_key, z.zone_no, z.kind, z.capacity, z.x_e4, z.w_e4]), [['z2', 1, 'green_room', 1, 100, 2000], ['z3', 2, 'smoking', null, 8000, 2000]]);
  assert.deepEqual(out.equipment.map((e) => [e.zone_key, e.equipment_key, e.equipment_no, e.name, e.quantity, e.note]), [['z2', 'e8', 1, '姿見', 1, null], ['z2', 'e7', 2, '椅子', 4, '折りたたみ']]);
  assert.deepEqual(out.wires, [{wire_no: 1, kind: 'power', points_json: '[[0,0],[10000,10000]]'}]);
});

test('喫煙スペースは送らなければ未確認（推し量って埋めない）。有・無・未確認のほかは断る', () => {
  assert.equal(normalizeLayout({zones: [], wires: []}).smoking, 'unverified');
  assert.throws(() => normalizeLayout({smoking: 'maybe'}), /有・無・未確認/);
});

test('入力の拒否: 種類・定員（控室とメイクルームだけ・1〜20）・はみ出し・小さすぎ・備品の数（1以上の整数）・配線の点・知らない識別子・上限', () => {
  const bad = (input, pattern, saved) => assert.throws(() => normalizeLayout(input, saved), pattern);
  bad({zones: [zone({kind: 'kitchen'})]}, /種類/);
  bad({zones: [zone({kind: 'director_base', capacity: 2})]}, /控室とメイクルームだけ/);
  bad({zones: [zone({capacity: 21})]}, /定員は1〜20/);
  bad({zones: [zone({capacity: 0})]}, /定員は1〜20/);
  bad({zones: [zone({x: 9000, w: 1001})]}, /はみ出し/);
  bad({zones: [zone({w: LAYOUT_LIMITS.minZoneSize - 1})]}, /区画の幅/);
  bad({zones: [zone({x: 10.5})]}, /区画の位置/);
  bad({zones: [zone({name: ' '})]}, /区画の名前を入れて/);
  bad({zones: [zone({equipment: [{name: '椅子', quantity: 0}]})]}, /備品の数は1〜9999/);
  bad({zones: [zone({equipment: [{name: '椅子', quantity: 1.5}]})]}, /備品の数/);
  bad({zones: [zone({equipment: [{name: '', quantity: 1}]})]}, /備品の名前を入れて/);
  bad({wires: [{kind: 'power', points: [[0, 0]]}]}, /配線の点は2〜100/);
  bad({wires: [{kind: 'power', points: Array.from({length: 101}, (_, i) => [i, i])}]}, /配線の点は2〜100/);
  bad({wires: [{kind: 'gas', points: [[0, 0], [1, 1]]}]}, /電源・映像・音声/);
  bad({wires: [{kind: 'video', points: [[0, 0], [10001, 1]]}]}, /配線の点/);
  bad({zones: [zone({key: 'z9'})]}, /区画の識別子/, {savedZoneKeys: ['z1']});
  bad({zones: [zone({key: 'z1'}), zone({key: 'z1'})]}, /重複/, {savedZoneKeys: ['z1']});
  bad({zones: [zone({equipment: [{key: 'e1', name: '椅子', quantity: 1}]})]}, /備品の識別子/);
  bad({zones: Array.from({length: 41}, () => zone({capacity: null, kind: 'other'}))}, /40個まで/);
  bad({wires: Array.from({length: 61}, () => ({kind: 'audio', points: [[0, 0], [5, 5]]}))}, /60本まで/);
  bad({zones: [zone({equipment: Array.from({length: 31}, () => ({name: '椅子', quantity: 1}))})]}, /30行まで/);
  bad({zones: Array.from({length: 7}, () => zone({equipment: Array.from({length: 30}, () => ({name: '椅子', quantity: 1}))}))}, /200行まで/);
  // ちょうど上限は通る
  assert.equal(normalizeLayout({zones: Array.from({length: 40}, () => zone({kind: 'other', capacity: null})), wires: Array.from({length: 60}, () => ({kind: 'audio', points: Array.from({length: 100}, (_, i) => [i * 100, 10000])}))}).zones.length, 40);
  assert.equal(normalizeLayout({zones: [zone({capacity: 20, x: 0, y: 0, w: 10000, h: 10000})]}).zones[0].capacity, 20);
});

test('残る区画・備品を指す写真だけを入れ直す（消した区画の写真・消した備品の画像は戻さない）', () => {
  const normalized = normalizeLayout({zones: [zone({key: 'z1', equipment: [{key: 'e1', name: '椅子', quantity: 1}]})]}, {savedZoneKeys: ['z1', 'z2'], savedEquipmentKeys: ['e1', 'e2']});
  const rows = [{zone_key: 'z1', equipment_key: null, photo_no: 1}, {zone_key: 'z2', equipment_key: null, photo_no: 2}, {zone_key: null, equipment_key: 'e1', photo_no: 3}, {zone_key: null, equipment_key: 'e2', photo_no: 4}];
  assert.deepEqual(keptLayoutPhotos(rows, normalized).map((r) => r.photo_no), [1, 3]);
});

test('DB の行 → ロケ地ごとの配置図（区画は番号順で写真と備品と画像つき、配線は点の並び）', () => {
  const [layout] = layoutsFromRows({
    heads: [{location_key: 'here', version: 3, smoking: 'no'}],
    zones: [{location_key: 'here', zone_key: 'z2', zone_no: 2, kind: 'makeup_room', name: 'メイク', x_e4: 5000, y_e4: 0, w_e4: 1000, h_e4: 1000, capacity: 2, note: null},
      {location_key: 'here', zone_key: 'z1', zone_no: 1, kind: 'green_room', name: '控室A', x_e4: 0, y_e4: 0, w_e4: 1000, h_e4: 1000, capacity: 1, note: '和室'}],
    equipment: [{location_key: 'here', zone_key: 'z1', equipment_key: 'e1', equipment_no: 1, name: '姿見', quantity: 1, note: null}],
    wires: [{location_key: 'here', wire_no: 1, kind: 'video', points_json: '[[1,2],[3,4]]'}],
    photos: [{location_key: 'here', zone_key: 'z1', equipment_key: null, photo_no: 2, document_id: 9, file_name: 'a.jpg'}, {location_key: 'here', zone_key: null, equipment_key: 'e1', photo_no: 3, document_id: 10, file_name: 'b.jpg'}],
  });
  assert.deepEqual(layout, {locationKey: 'here', version: 3, smoking: 'no', zones: [
    {key: 'z1', no: 1, kind: 'green_room', name: '控室A', x: 0, y: 0, w: 1000, h: 1000, capacity: 1, note: '和室', photos: [{documentId: 9, no: 2, fileName: 'a.jpg'}],
      equipment: [{key: 'e1', no: 1, name: '姿見', quantity: 1, note: null, image: {documentId: 10, no: 3, fileName: 'b.jpg'}}]},
    {key: 'z2', no: 2, kind: 'makeup_room', name: 'メイク', x: 5000, y: 0, w: 1000, h: 1000, capacity: 2, note: null, photos: [], equipment: []},
  ], wires: [{no: 1, kind: 'video', points: [[1, 2], [3, 4]]}]});
});

test('喫煙の知らせ: 有なのに喫煙所の区画が無い・無なのに喫煙所がある、のときだけ札を出す（未確認は出さない）', () => {
  const smokingZone = [{kind: 'smoking'}];
  assert.deepEqual(smokingWarnings('yes', []), ['喫煙所の区画なし']);
  assert.deepEqual(smokingWarnings('yes', smokingZone), []);
  assert.deepEqual(smokingWarnings('no', smokingZone), ['喫煙 無なのに喫煙所あり']);
  assert.deepEqual(smokingWarnings('no', []), []);
  assert.deepEqual(smokingWarnings('unverified', smokingZone), []);
});

test('図の上の区画の名前は「名前 定員人」。名前が無ければ種類の短い名前', () => {
  assert.equal(zoneLabel({name: '控室A', capacity: 1}), '控室A 1人');
  assert.equal(zoneLabel({name: '控室B', capacity: 2}), '控室B 2人');
  assert.equal(zoneLabel({name: '', kind: 'lighting_gear', capacity: null}), '照明 機材');
});

test('写真の本文: 区画か備品のどちらか1つ・JPEG/PNG/WebP の中身だけ', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 1, 2]).toString('base64');
  assert.equal(normalizeLayoutPhotoInput({zoneKey: 'z1', fileName: 'a.jpg', mimeType: 'image/jpeg', base64: jpeg}).zoneKey, 'z1');
  assert.throws(() => normalizeLayoutPhotoInput({zoneKey: 'z1', equipmentKey: 'e1', fileName: 'a.jpg', mimeType: 'image/jpeg', base64: jpeg}), /どちらか1つ/);
  assert.throws(() => normalizeLayoutPhotoInput({fileName: 'a.jpg', mimeType: 'image/jpeg', base64: jpeg}), /どちらか1つ/);
  assert.throws(() => normalizeLayoutPhotoInput({zoneKey: 'z1', fileName: 'a.pdf', mimeType: 'application/pdf', base64: jpeg}), /JPEG・PNG・WebP だけ/);
  assert.throws(() => normalizeLayoutPhotoInput({zoneKey: 'z1', fileName: 'a.png', mimeType: 'image/png', base64: jpeg}), /中身が/);
});

test('区画を置く: 2点から図の中の長方形（小さすぎれば置かない）。控室は A・B…の名前で定員1、ほかは種類の名前', () => {
  assert.deepEqual(rectFrom({x: 3000, y: 4000}, {x: 1000, y: 1000}), {x: 1000, y: 1000, w: 2000, h: 3000});
  assert.equal(rectFrom({x: 0, y: 0}, {x: 150, y: 5000}), null);
  assert.deepEqual(rectFrom({x: -50, y: 9000}, {x: 400, y: 12000}), {x: 0, y: 9000, w: 400, h: 1000});
  let draft = {smoking: 'unverified', zones: [], wires: []};
  draft = addZone(draft, {x: 0, y: 0, w: 1000, h: 1000}, 'green_room', 'u1');
  draft = addZone(draft, {x: 2000, y: 0, w: 1000, h: 1000}, 'green_room', 'u2');
  draft = addZone(draft, {x: 4000, y: 0, w: 1000, h: 1000}, 'sound_base', 'u3');
  assert.deepEqual(draft.zones.map((z) => [z.name, z.capacity]), [['控室A', 1], ['控室B', 1], ['録音ベース', null]]);
  assert.equal(nextZoneName(draft.zones, 'green_room'), '控室C');
  // 控室でない種類に変えると定員は消える
  draft = editZone(draft, 'u1', {kind: 'production_base'});
  assert.equal(draft.zones[0].capacity, null);
});

test('区画を動かす・大きさを変えるときは図の外に出さず、小さくしすぎない', () => {
  const z = {x: 9000, y: 100, w: 800, h: 800};
  assert.deepEqual(moveZone(z, 500, -300), {x: 9200, y: 0, w: 800, h: 800});
  assert.deepEqual(resizeZone(z, 5000, 50), {x: 9000, y: 100, w: 1000, h: LAYOUT_LIMITS.minZoneSize});
});

test('配線: なぞった点の近すぎる点を落とし、100点を超えれば両端を残して間引く。2点に満たなければ引かない', () => {
  assert.equal(wirePoints([{x: 10, y: 10}, {x: 20, y: 20}]), null);
  assert.deepEqual(wirePoints([{x: 0, y: 0}, {x: 10, y: 10}, {x: 500, y: 0}]), [[0, 0], [500, 0]]);
  const many = wirePoints(Array.from({length: 500}, (_, i) => ({x: i * 20, y: 5000})));
  assert.equal(many.length, 100);
  assert.deepEqual([many[0], many.at(-1)], [[0, 5000], [9980, 5000]]);
  const draft = addWire({zones: [], wires: []}, 'video', many);
  assert.deepEqual(draft.wires.map((w) => w.kind), ['video']);
});

test('備品の表で直した行を区画の備品にする（空の行は落とし、画像と識別子は残す）。図の印は区画の中に収まる', () => {
  let n = 0;
  const draft = layoutDraft({smoking: 'unverified', zones: [{key: 'z1', kind: 'gear_room', name: '機材部屋', x: 0, y: 0, w: 3000, h: 2000, capacity: null, note: null, photos: [],
    equipment: [{key: 'e1', no: 1, name: '台車', quantity: 2, note: null, image: {documentId: 5}}]}], wires: []}, () => `u${++n}`);
  const uid = draft.zones[0].uid, rowUid = draft.zones[0].equipment[0].uid;
  const next = editEquipmentFromSheet(draft, uid, [{id: rowUid, name: '台車', quantity: 3, note: ''}, {id: 'new', name: '延長コード', quantity: 5, note: '10m'}, {id: 'blank', name: '', quantity: null, note: ''}], () => 'x');
  assert.deepEqual(next.zones[0].equipment.map((e) => [e.key, e.name, e.quantity, e.note, e.image?.documentId ?? null]), [['e1', '台車', 3, null, 5], [null, '延長コード', 5, '10m', null]]);
  assert.deepEqual(layoutPayload(next).zones[0].equipment, [{key: 'e1', name: '台車', quantity: 3, note: null}, {key: null, name: '延長コード', quantity: 5, note: '10m'}]);
  assert.equal(layoutProblem(next, {savedZoneKeys: ['z1'], savedEquipmentKeys: ['e1']}), null);
  const {marks, more} = equipmentMarks({...next.zones[0], equipment: Array.from({length: 9}, () => ({}))});
  assert.equal(marks.length, 6);
  assert.equal(more, 3);
  for (const m of marks) assert.ok(m.x >= 0 && m.x + m.size <= 3000 && m.y >= 0 && m.y + m.size <= 2000);
});

test('写真を足したあとの読み直し: 版と写真・画像だけを未保存の下書きに当て、下書きの名前の直しや新しい区画は残す', () => {
  let n = 0;
  const draft = layoutDraft({version: 2, smoking: 'yes', zones: [{key: 'z1', kind: 'green_room', name: '控室A（直し中）', x: 0, y: 0, w: 1000, h: 1000, capacity: 1, note: null, photos: [],
    equipment: [{key: 'e1', no: 1, name: '姿見', quantity: 1, note: null, image: null}]}, {key: null, kind: 'other', name: '新しい区画', x: 2000, y: 0, w: 1000, h: 1000, capacity: null, note: null, photos: [], equipment: []}], wires: []}, () => `u${++n}`);
  const saved = {version: 4, smoking: 'yes', wires: [], zones: [{key: 'z1', name: '控室A', photos: [{documentId: 7, no: 1, fileName: 'a.jpg'}], equipment: [{key: 'e1', image: {documentId: 8, no: 2, fileName: 'b.jpg'}}]}]};
  const next = withSavedPhotos(draft, saved);
  assert.equal(next.version, 4);
  assert.deepEqual(next.zones.map((z) => [z.name, z.photos.map((p) => p.documentId)]), [['控室A（直し中）', [7]], ['新しい区画', []]]);
  assert.equal(next.zones[0].equipment[0].image.documentId, 8);
  assert.equal(next.zones[0].uid, draft.zones[0].uid);
});

test('写真を足した・外したあとの読み直しは、読んだ版が受け口の返した版と同じときだけ写真を当てる。ほかの人の保存が先に入っていれば全部読み直し、未保存の直しがあれば知らせる', () => {
  let n = 0;
  const base = layoutDraft({version: 2, smoking: 'yes', zones: [{key: 'z1', kind: 'green_room', name: '控室A', x: 0, y: 0, w: 1000, h: 1000, capacity: 1, note: null, photos: [], equipment: []}], wires: []}, () => `u${++n}`);
  const dirty = editZone(base, base.zones[0].uid, {name: '控室A（直し中）'});
  const read = (version) => ({version, smoking: 'yes', wires: [], zones: [{key: 'z1', name: version === 3 ? '控室A' : 'ほかの人の名前', photos: [{documentId: 7, no: 1}], equipment: []}]});
  const same = afterPhotoChange({base, draft: dirty, layout: read(3), version: 3});
  assert.equal(same.action, 'merge');
  assert.deepEqual([same.draft.version, same.draft.zones[0].name, same.draft.zones[0].photos.length], [3, '控室A（直し中）', 1]);
  const newer = afterPhotoChange({base, draft: dirty, layout: read(4), version: 3});
  assert.deepEqual(newer, {action: 'reload', lostChanges: true});
  assert.deepEqual(afterPhotoChange({base, draft: base, layout: read(4), version: 3}), {action: 'reload', lostChanges: false});
  assert.deepEqual(afterPhotoChange({base, draft: dirty, layout: undefined, version: 3}), {action: 'reload', lostChanges: true}, '配置図が消えていても読み直す');
});

test('制作の保存で外すロケ地のうち、配置図に中身（区画・配線・喫煙の有無）があるものを挙げる。空の配置図と残るロケ地は挙げない', () => {
  const heads = [
    {location_key: 'a', zones: 2, wires: 0, smoking: 'unverified'},
    {location_key: 'b', zones: 0, wires: 1, smoking: 'unverified'},
    {location_key: 'c', zones: 0, wires: 0, smoking: 'no'},
    {location_key: 'd', zones: 0, wires: 0, smoking: 'unverified'},
    {location_key: 'e', zones: 3, wires: 3, smoking: 'yes'},
  ];
  assert.deepEqual(layoutBlockedLocations(heads, new Set(['e'])), ['a', 'b', 'c']);
  assert.deepEqual(layoutBlockedLocations(heads, new Set(['a', 'b', 'c', 'd', 'e'])), []);
});
