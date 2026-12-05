// 道路使用の依頼の決まり（純関数。src/production/road-use/road-use-model.mjs。会社ルートの plans/2026-11-23-location-scout.md の手順6）。
// 期待値は手で書いた（距離は緯度 0.001 度 ≒ 111.2m・経度は cos(緯度) 倍の一般知識から。座標・名前は架空）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_STATE_REFUSED, OFFICE_ID_REQUIRED, addVertex, changesShape, clearLines, editorBody, editorFrom, startLine, undoVertex, clock, cmToMeters, isServiceToken, lineSvg, lineMapView, lineOverlaySvg, lineStaticMapUrl, encodePolyline, LINE_MAP_URL_LIMIT, linesFromJson, mapLengthMeters, metersToCm, normalizeDraftInput, normalizeLines,
  normalizeRequestInput, placeText, requestView, sortRequests, humanDraftBody, DRAFT_FIELDS,
} from '../src/production/road-use/road-use-model.mjs';

const LINE = [{lat: 35.0, lng: 139.0}, {lat: 35.001, lng: 139.0}];
const base = (patch = {}) => ({lines: [LINE], startsOn: '2026-12-05', ...patch});
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const PDF = b64([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);

test('線は10進の緯度・経度を100万倍の整数にし、1本は2点以上・本数と点の数に上限がある', () => {
  assert.deepEqual(normalizeLines([LINE]), [[[35000000, 139000000], [35001000, 139000000]]]);
  assert.deepEqual(linesFromJson(JSON.stringify(normalizeLines([LINE]))), [LINE]);
  assert.equal(normalizeLines([]), null);
  assert.throws(() => normalizeLines([[LINE[0]]]), /2点以上/);
  assert.throws(() => normalizeLines([[{lat: 91, lng: 0}, LINE[0]]]), /緯度・経度/);
  assert.throws(() => normalizeLines(Array.from({length: 11}, () => LINE)), /10本まで/);
  assert.throws(() => normalizeLines([Array.from({length: 101}, () => LINE[0])]), /100点まで/);
});

test('地図から出す長さは目安の m（切り上げ）で、線が無ければ null', () => {
  assert.equal(mapLengthMeters([LINE]), 112); // 0.001 度 ≒ 111.2m
  const east = mapLengthMeters([[{lat: 35, lng: 139}, {lat: 35, lng: 139.001}]]);
  assert.ok(east >= 91 && east <= 92, `経度 0.001 度は cos(35°) 倍で約 91m（${east}）`);
  assert.equal(mapLengthMeters([]), null);
});

test('寸法の m の文字は cm の整数にし、小数3桁・0・負は読まない（丸めない）', () => {
  assert.equal(metersToCm('2.5'), 250);
  assert.equal(metersToCm('12'), 1200);
  assert.equal(metersToCm('0.05'), 5);
  assert.equal(metersToCm(''), null);
  assert.equal(metersToCm('2.555'), undefined);
  assert.equal(metersToCm('0'), undefined);
  assert.equal(metersToCm('-1'), undefined);
  assert.equal(cmToMeters(250), '2.5');
  assert.equal(cmToMeters(205), '2.05');
  assert.equal(cmToMeters(1200), '12');
  assert.equal(cmToMeters(null), '');
});

test('依頼の本文: 線かスクショの手書きのどちらかが要り、手書きはスクショの上だけ。終わりの日の既定は始めの日、時刻は HH:MM', () => {
  const row = normalizeRequestInput(base({startTime: '9:00', endTime: '12:30', sidewalkWidthCm: 300}));
  assert.equal(row.endsOn, '2026-12-05');
  assert.equal(row.startTime, '09:00');
  assert.equal(row.sidewalkWidthCm, 300);
  assert.equal(row.useWidthCm, null);
  assert.throws(() => normalizeRequestInput(base({lines: []})), /線を引いて/);
  const strokes = [{tool: 'red', width: 0.006, points: [{x: 0.1, y: 0.2}, {x: 0.5, y: 0.2}]}];
  assert.throws(() => normalizeRequestInput(base({lines: [], sketchStrokes: strokes})), /スクショの上/);
  assert.deepEqual(normalizeRequestInput(base({lines: [], sketchStrokes: strokes}), {hasSketchImage: true}).sketchStrokes, strokes);
  assert.throws(() => normalizeRequestInput(base({endsOn: '2026-12-04'})), /後に/);
  assert.throws(() => normalizeRequestInput(base({startsOn: '2026-02-30'})), /使う日/);
  assert.throws(() => normalizeRequestInput(base({sidewalkWidthCm: 2.5})), /cm の整数/);
  assert.throws(() => clock('24:00', '時刻'), /時刻/);
});

test('下書きのあとに直したとき: 線・日付・時刻・新しいスクショは依頼中へ戻し、寸法とメモだけなら戻さない', () => {
  const next = normalizeRequestInput(base({startTime: '09:00'}));
  const row = {lines_json: JSON.stringify(next.lines), sketch_strokes_json: null, starts_on: '2026-12-05', ends_on: '2026-12-05', start_time: '09:00', end_time: null};
  assert.equal(changesShape(row, {...next, sidewalkWidthCm: 300, note: '測った'}), false);
  assert.equal(changesShape(row, {...next, endsOn: '2026-12-06'}), true);
  assert.equal(changesShape(row, normalizeRequestInput(base({lines: [[LINE[0], {lat: 35.002, lng: 139}]], startTime: '09:00'}))), true);
  assert.equal(changesShape(row, next, true), true);
});

test('読み出しの形: 測っていない寸法は unmeasured に並び、地図の長さとは別。申請の最終日は提出先の中N日から逆算する', () => {
  const row = {request_key: 'k', work_id: 1, version: 2, state: 'drafted', location_key: 'l', point_key: 'p', lines_json: JSON.stringify(normalizeLines([LINE])),
    sketch_document_id: null, sketch_strokes_json: null, starts_on: '2026-12-07', ends_on: '2026-12-07', start_time: null, end_time: null,
    sidewalk_width_cm: 300, use_width_cm: null, length_cm: null, note: null, application_id: 9, requested_by: 3, created_at: 'x', updated_at: 'y'};
  const view = requestView(row, {point: {name: '架空商店街の角', lat_e6: 35000000, lng_e6: 139000000}, location: {name: '架空ロケ地', address: '架空県架空市1-2-3'},
    application: {id: 9, version_no: 1, state: 'draft', office_id: 4, place: 'x'}, office: {name: '架空警察署', lead_business_days: 1}, today: '2026-12-01'});
  assert.deepEqual(view.unmeasured, ['使う幅', '長さ']);
  assert.equal(view.sidewalkWidthCm, 300);
  assert.equal(view.lengthCm, null, '長さの欄は測った値だけ');
  assert.equal(view.mapLengthM, 112);
  // 2026-12-07（月）に使う → 前の窓口の開く日 12/4（金）に受け取る → 中1日なので 12/2（水）が申請の最終日
  assert.deepEqual([view.pickupBy, view.applyBy], ['2026-12-04', '2026-12-02']);
  assert.equal(view.place, '架空県架空市1-2-3（架空商店街の角）');
  assert.equal(view.application.officeName, '架空警察署');
  assert.equal(requestView({...row, application_id: null, state: 'requested'}).applyBy, null, '提出先が決まるまで最終日は出さない');
  assert.equal(requestView(row).pointMissing, true);
  assert.equal(placeText(null, {address: '架空町1-1'}), '架空町1-1');
});

test('一覧は 依頼中 → 下書き済み → 取り下げ、同じ状態は使う日の早い順', () => {
  const r = (key, state, startsOn) => ({key, state, startsOn});
  assert.deepEqual(sortRequests([r('a', 'withdrawn', '2026-12-01'), r('b', 'drafted', '2026-12-01'), r('c', 'requested', '2026-12-09'), r('d', 'requested', '2026-12-02')]).map((x) => x.key),
    ['d', 'c', 'b', 'a']);
});

test('線の図（SVG）: 白い地に区間の番号・方位・縮尺。線が無ければ null。名前は XML に逃がす', () => {
  const svg = lineSvg([LINE, [{lat: 35, lng: 139}, {lat: 35, lng: 139.001}]], {title: '架空<通り>&角'});
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /架空&lt;通り&gt;&amp;角/);
  assert.match(svg, /①/);
  assert.match(svg, /②/);
  assert.match(svg, />N</);
  assert.match(svg, />\d+m</);
  assert.match(svg, /地図から（目安）/);
  assert.equal(lineSvg([]), null);
});

test('線の図（SVG）: 点の無い線（startLine で始めたばかりの線）があっても落ちず、その線が無いときと同じ図にする', () => {
  const second = [{lat: 35, lng: 139}, {lat: 35, lng: 139.001}];
  const withEmpty = lineSvg([LINE, second, []], {title: '架空通り'});
  assert.equal(withEmpty, lineSvg([LINE, second], {title: '架空通り'}), '末尾の空の線があっても無くても同じ SVG');
  assert.equal(lineSvg([[], []]), null, '点のある線が1本も無ければ null');
  // 途中の空の線は番号を飛ばす（地図の絵に重ねる lineOverlaySvg と同じ番号）
  const middle = lineSvg([LINE, [], second]);
  assert.match(middle, /①/);
  assert.doesNotMatch(middle, /②/);
  assert.match(middle, /③/);
  assert.equal((middle.match(/<polyline /g) || []).length, 2, '点の無い線の polyline を描かない');
});

test('地図の絵の線: 鍵があれば Static API の URL に線の座標だけを入れ、地点の名前・住所は入れない。鍵・線が無ければ作らない', () => {
  const lines = [LINE, [{lat: 35, lng: 139}, {lat: 35, lng: 139.001}]];
  const {url, view} = lineStaticMapUrl({key: 'AIzaTEST', lines});
  const q = new URL(url);
  assert.equal(q.origin + q.pathname, 'https://maps.googleapis.com/maps/api/staticmap');
  assert.equal(q.searchParams.get('key'), 'AIzaTEST');
  assert.equal(q.searchParams.get('size'), '640x448');
  assert.equal(q.searchParams.get('scale'), '2');
  const paths = q.searchParams.getAll('path');
  assert.equal(paths.length, 4, '線ごとに白い縁と赤い線の path を1つずつ');
  assert.deepEqual(paths.slice(0, 2), [`color:0xffffffff|weight:10|enc:${encodePolyline(LINE)}`, `color:0xb3261eff|weight:6|enc:${encodePolyline(LINE)}`]);
  assert.equal(q.searchParams.get('maptype'), 'hybrid', '既定は航空写真に道路名');
  assert.deepEqual([...new Set([...q.searchParams.keys()])].sort(), ['center', 'key', 'language', 'maptype', 'path', 'region', 'scale', 'size', 'style', 'zoom'],
    '送るのは線と表示の設定だけ（印・題・住所を送らない）');
  assert.equal(q.searchParams.get('center'), `${view.center.lat},${view.center.lng}`);
  assert.equal(q.searchParams.get('zoom'), String(view.zoom));
  assert.deepEqual(lineStaticMapUrl({key: '', lines}), {url: null, reason: 'no_key'});
  assert.deepEqual(lineStaticMapUrl({key: 'k', lines: []}), {url: null, reason: 'no_line'});
  // 上限まで点を持つ線（10本×100点）で、符号が長くなる大きな跳びの線は URL が上限を超え、絵にしない（白い地へ戻す）
  const far = Array.from({length: 10}, (_, i) => Array.from({length: 100}, (__, j) => ({lat: j % 2 ? 80 - i : -80 + i, lng: j % 2 ? 170 - i : -170 + i})));
  assert.ok(new URLSearchParams({path: far.map((line) => encodePolyline(line)).join('')}).toString().length > LINE_MAP_URL_LIMIT, '試験の線は確かに上限を超える');
  assert.deepEqual(lineStaticMapUrl({key: 'k', lines: far}), {url: null, reason: 'too_long'});
  // 同じ本数・点の数でも、ふつうの街区の線は上限に収まって絵になる（収まった URL は上限以下）
  const near = Array.from({length: 10}, (_, i) => Array.from({length: 100}, (__, j) => ({lat: 35 + i * 0.0003 + (j % 2) * 0.0002, lng: 139 + j * 0.00002})));
  const ok = lineStaticMapUrl({key: 'k', lines: near});
  assert.ok(ok.url && ok.url.length <= LINE_MAP_URL_LIMIT, `収まる線（${ok.url?.length} 字）`);
});

test('地図の絵の線: 点の無い線（startLine で始めたばかりの線）は path に載せず、その線が無いときと同じ絵にする', () => {
  const second = [{lat: 35, lng: 139}, {lat: 35, lng: 139.001}];
  const withEmpty = lineStaticMapUrl({key: 'k', lines: [LINE, [], second, []]});
  const paths = new URL(withEmpty.url).searchParams.getAll('path');
  assert.equal(paths.length, 4, '点のある2本だけ、白い縁と赤い線の path を1つずつ');
  assert.deepEqual(paths.filter((p) => p.endsWith('enc:')), [], '座標の無い path（enc: が空）を送らない');
  assert.equal(withEmpty.url, lineStaticMapUrl({key: 'k', lines: [LINE, second]}).url, '空の線があっても無くても同じ URL');
});

test('エンコードしたポリラインは Google の例と同じ', () => {
  // https://developers.google.com/maps/documentation/utilities/polylinealgorithm の例
  assert.equal(encodePolyline([{lat: 38.5, lng: -120.2}, {lat: 40.7, lng: -120.95}, {lat: 43.252, lng: -126.453}]), '_p~iF~ps|U_ulLnnqC_mqNvxq`@');
});

test('地図の大きさは線を全部収め、重ねる番号は絵の上の線の端に来る', () => {
  const view = lineMapView([LINE]);
  assert.ok(view.zoom >= 15 && view.zoom <= 19, `112m の線は街区が見える大きさ（${view.zoom}）`);
  for (const p of LINE) {
    const [x, y] = view.toPx(p);
    assert.ok(x >= 0 && x <= 640 && y >= 0 && y <= 448, '端は絵の中');
  }
  // 南北の線は x が同じで、北（緯度が大きい）が上
  const [x0, y0] = view.toPx(LINE[0]), [x1, y1] = view.toPx(LINE[1]);
  assert.ok(Math.abs(x0 - x1) < 0.01);
  assert.ok(y1 < y0);
  // 1つの大きさで2倍の距離を引くと、ズームは1つ下がるか同じ
  assert.ok(lineMapView([[LINE[0], {lat: 35.002, lng: 139}]]).zoom <= view.zoom);
  // 1点に重なった線でも上限の大きさで開く
  assert.equal(lineMapView([[{lat: 35, lng: 139}, {lat: 35, lng: 139}]]).zoom, 19);
  assert.equal(lineMapView([]), null);
  const svg = lineOverlaySvg([LINE, [{lat: 35, lng: 139}, {lat: 35, lng: 139.001}]], view);
  assert.match(svg, /①/);
  assert.match(svg, /②/);
  assert.match(svg, />N</);
  assert.match(svg, />\d+m</);
  assert.doesNotMatch(svg, /<rect width="640"/, '地は透明（地図の絵を隠さない）');
  assert.equal(lineOverlaySvg([LINE], null), null);
  // 広すぎる地図（大きさの下限）では縮尺の棒を出さない
  const wide = lineMapView([[{lat: 10, lng: 120}, {lat: 60, lng: 150}]]);
  assert.equal(wide.zoom, 3);
  assert.doesNotMatch(lineOverlaySvg([[{lat: 10, lng: 120}, {lat: 60, lng: 150}]], wide), />\d+m</);
});

test('下書きの本文: いつも準備の状態。提出先は id か名前、書類は形式と中身の先頭を確かめる', () => {
  const input = normalizeDraftInput({officeId: 3, place: '架空県架空市1-2-3', startsOn: '2026-12-05', documents: [{role: 'application', fileName: '申請書_v01.pdf', mimeType: 'application/pdf', base64: PDF}]});
  assert.equal(input.officeId, 3);
  assert.equal(input.endsOn, '2026-12-05');
  assert.deepEqual([input.documents[0].role, input.documents[0].bytes.length], ['application', 6]);
  assert.throws(() => normalizeDraftInput({officeId: 1, place: 'x', startsOn: '2026-12-05', state: 'submitted'}), new RegExp(AI_STATE_REFUSED));
  assert.throws(() => normalizeDraftInput({officeId: 1, place: 'x', startsOn: '2026-12-05', documents: [{role: 'permit', fileName: 'a.pdf', mimeType: 'application/pdf', base64: PDF}]}), /種類/);
  assert.throws(() => normalizeDraftInput({officeId: 1, place: 'x', startsOn: '2026-12-05', documents: [{role: 'sketch', fileName: 'a.pdf', mimeType: 'application/pdf', base64: b64([1, 2, 3, 4])}]}), /合いません/);
  assert.throws(() => normalizeDraftInput({officeId: 1, place: 'x', startsOn: '2026-12-05', documents: [{role: 'map', fileName: 'line.svg', mimeType: 'image/svg+xml', base64: b64(Buffer.from('<svg xmlns="x"></svg>'))}]}),
    /PDF・Word・パワポ・PNG・JPEG だけ/, 'SVG は受け取らない（中に script を書ける）');
  assert.throws(() => normalizeDraftInput({place: 'x', startsOn: '2026-12-05'}), new RegExp(OFFICE_ID_REQUIRED));
  assert.throws(() => normalizeDraftInput({officeName: '架空警察署', place: 'x', startsOn: '2026-12-05'}), new RegExp(OFFICE_ID_REQUIRED), 'AI は提出先を名前で足さない');
  assert.throws(() => normalizeDraftInput({officeId: 1, officeName: '架空警察署', place: 'x', startsOn: '2026-12-05'}), new RegExp(OFFICE_ID_REQUIRED), '名前を添えても受けない');
});

test('サービストークンの見分けは呼び出しの経路の印（via）だけで、役割では決めない', () => {
  assert.equal(isServiceToken({role: 'admin', via: 'service_token'}), true);
  assert.equal(isServiceToken({role: 'admin', via: 'access'}), false);
  assert.equal(isServiceToken({role: 'admin'}), false);
});

test('画面の線の編集: 押した点はいまの線に足し、「線を足す」は2点以上の線のあとだけ。戻すは最後の点から、空の線は消える', () => {
  let e = editorFrom();
  e = addVertex(e, 35.1234567, 139.0);
  assert.equal(startLine(e), e, '1点の線のあとに新しい線は作らない');
  e = addVertex(e, 35.2, 139.0);
  e = startLine(e);
  e = addVertex(e, 35.3, 139.1);
  assert.deepEqual(e.lines, [[{lat: 35.123457, lng: 139}, {lat: 35.2, lng: 139}], [{lat: 35.3, lng: 139.1}]]);
  e = undoVertex(e);
  assert.deepEqual([e.lines.length, e.active], [1, 0]);
  assert.deepEqual(clearLines(e).lines, []);
});

test('画面の本文: 1点だけの線・線なし・使う日なし・読めない寸法は送らない。寸法は m の文字を cm にし、空は null（未確認）', () => {
  const two = [[{lat: 35, lng: 139}, {lat: 35.001, lng: 139}]];
  const e = {...editorFrom(), lines: two, startsOn: '2026-12-07', sidewalkWidth: '3.5', useWidth: '', length: ''};
  const {body} = editorBody(e, {locationKey: 'l', pointKey: 'p'});
  assert.deepEqual([body.sidewalkWidthCm, body.useWidthCm, body.lengthCm, body.endsOn, body.locationKey], [350, null, null, '2026-12-07', 'l']);
  assert.equal(editorBody({...e, lines: [[two[0][0]]]}).problem, '線は2点以上にしてください');
  assert.equal(editorBody({...e, lines: []}).problem, '地図かスクショに線を引いてください');
  assert.equal(editorBody({...e, startsOn: ''}).problem, '使う日を入れてください');
  assert.equal(editorBody({...e, useWidth: '2.555'}).problem, '寸法は m の数字（小数2桁まで）で入れてください');
  assert.equal(editorBody({...e, key: 'k'}).body.locationKey, undefined, '直すときは地点を送らない');
});

test('寸法の上限は境界の両側で確かめ、誤りの文に範囲を書く（歩道の幅・使う幅は 1〜10000 cm、長さは 1〜500000 cm）', () => {
  assert.equal(normalizeRequestInput(base({sidewalkWidthCm: 10000, useWidthCm: 10000, lengthCm: 500000})).lengthCm, 500000);
  assert.throws(() => normalizeRequestInput(base({sidewalkWidthCm: 10001})), /^Error: 歩道の幅は 1〜10000 cm の整数で入れてください$/);
  assert.throws(() => normalizeRequestInput(base({useWidthCm: 10001})), /^Error: 使う幅は 1〜10000 cm の整数で入れてください$/);
  assert.throws(() => normalizeRequestInput(base({lengthCm: 500001})), /^Error: 長さは 1〜500000 cm の整数で入れてください$/);
  assert.throws(() => normalizeRequestInput(base({lengthCm: 0})), /長さは 1〜500000 cm/);
});

test('読めない日付の行があっても一覧の形は作れ、その行だけ最終日が空で deadlineError。結んだ申請が準備より先なら applicationAdvanced', () => {
  const row = {request_key: 'k', work_id: 1, version: 1, state: 'drafted', location_key: 'l', point_key: 'p', lines_json: null, sketch_document_id: 5, sketch_strokes_json: '[]',
    starts_on: '2026-02-30', ends_on: '2026-02-30', application_id: 9, requested_by: 1};
  const office = {name: '架空警察署', lead_business_days: 1};
  const view = requestView(row, {application: {id: 9, version_no: 2, state: 'submitted', office_id: 1}, office});
  assert.deepEqual([view.applyBy, view.deadlineError, view.applicationAdvanced, view.application.stateLabel], [null, true, true, '提出']);
  const ok = requestView({...row, starts_on: '2026-12-07'}, {application: {id: 9, version_no: 1, state: 'draft', office_id: 1}, office});
  assert.deepEqual([ok.deadlineError, ok.applicationAdvanced], [false, false]);
  assert.equal(mapLengthMeters([[LINE[0], LINE[0]]]), 0, '点が重なった線は 0 m');
});

test('FR-PROD-SCOUT-007 画面の「申請の下書きを作る」の本文は、依頼中の依頼の使う日と、人が選んだ提出先の id・場所だけでできる', () => {
  const view = {state: 'requested', key: 'k', version: 3, startsOn: '2027-01-14', endsOn: '2027-01-15'};
  assert.deepEqual(humanDraftBody(view, {officeId: '7', place: ' 架空県架空市森の台1-1（正門前） '}),
    {body: {officeId: 7, place: '架空県架空市森の台1-1（正門前）', startsOn: '2027-01-14', endsOn: '2027-01-15'}, problem: null});
  // 終わりの日が無い依頼は始めの日で閉じる
  assert.deepEqual(humanDraftBody({...view, endsOn: null}, {officeId: '7', place: 'x'}).body.endsOn, '2027-01-14');
  // 受け口の下書きの欄（DRAFT_FIELDS）だけ
  assert.deepEqual(Object.keys(humanDraftBody(view, {officeId: '7', place: 'x'}).body).filter((key) => !DRAFT_FIELDS.includes(key)), []);
});

test('FR-PROD-SCOUT-007 提出先を選んでいない・場所が空か301字・依頼中でない依頼は、本文を作らず理由を返す', () => {
  const view = {state: 'requested', startsOn: '2027-01-14', endsOn: '2027-01-14'};
  assert.deepEqual(humanDraftBody(view, {officeId: '', place: 'x'}), {body: null, problem: '提出先を選んでください'});
  assert.deepEqual(humanDraftBody(view, {officeId: '0', place: 'x'}), {body: null, problem: '提出先を選んでください'});
  assert.deepEqual(humanDraftBody(view, {officeId: '1.5', place: 'x'}), {body: null, problem: '提出先を選んでください'});
  assert.deepEqual(humanDraftBody(view, {officeId: '1', place: '  '}), {body: null, problem: '場所を入れてください'});
  assert.equal(humanDraftBody(view, {officeId: '1', place: 'あ'.repeat(300)}).problem, null);
  assert.deepEqual(humanDraftBody(view, {officeId: '1', place: 'あ'.repeat(301)}), {body: null, problem: '場所は300字までです'});
  assert.deepEqual(humanDraftBody({...view, state: 'drafted'}, {officeId: '1', place: 'x'}), {body: null, problem: '依頼中の依頼だけ下書きを作れます'});
  assert.deepEqual(humanDraftBody(null, {officeId: '1', place: 'x'}), {body: null, problem: '依頼中の依頼だけ下書きを作れます'});
});

test('FR-PROD-SCOUT-015 カメラと被写体の印の本文: 種類・名前・座標・向き（カメラだけ・0〜359）を確かめ、欄が無ければ今の印を残す（undefined）', async () => {
  const {normalizeMarks, addMark, updateMark, removeMark, headingName, editorFrom} = await import('../src/production/road-use/road-use-model.mjs');
  assert.equal(normalizeMarks(undefined), undefined);
  assert.deepEqual(normalizeMarks(null), []);
  assert.deepEqual(normalizeMarks([{kind: 'camera', label: ' S12 ', lat: 35.0001, lng: 139.0002, heading: 359}, {kind: 'subject', label: 'S12', lat: 35, lng: 139}]),
    [{kind: 'camera', label: 'S12', latE6: 35000100, lngE6: 139000200, heading: 359}, {kind: 'subject', label: 'S12', latE6: 35000000, lngE6: 139000000, heading: null}]);
  assert.throws(() => normalizeMarks([{kind: 'camera', label: 'C', lat: 35, lng: 139, heading: 360}]), /0〜359/);
  assert.throws(() => normalizeMarks([{kind: 'camera', label: 'C', lat: 35, lng: 139, heading: 1.5}]), /0〜359/);
  assert.throws(() => normalizeMarks([{kind: 'subject', label: 'S', lat: 35, lng: 139, heading: 0}]), /向きはカメラの印だけ/);
  assert.throws(() => normalizeMarks([{kind: 'light', label: 'L', lat: 35, lng: 139}]), /camera か subject/);
  assert.throws(() => normalizeMarks([{kind: 'camera', label: '', lat: 35, lng: 139}]), /名前/);
  assert.throws(() => normalizeMarks([{kind: 'camera', label: 'あ'.repeat(21), lat: 35, lng: 139}]), /印1の名前を確認/, '21字');
  assert.equal(normalizeMarks([{kind: 'camera', label: 'あ'.repeat(20), lat: 35, lng: 139}])[0].label.length, 20);
  assert.throws(() => normalizeMarks([{kind: 'camera', label: 'C', lat: 91, lng: 139}]), /緯度・経度/);
  assert.throws(() => normalizeMarks(Array(21).fill({kind: 'subject', label: 'S', lat: 35, lng: 139})), /20個まで/);
  assert.equal(normalizeMarks(Array(20).fill({kind: 'subject', label: 'S', lat: 35, lng: 139})).length, 20);
  assert.throws(() => normalizeMarks([{kind: 'camera', label: 'C', lat: 35, lng: 139, angle: 0}]), (error) => error.unknownFields?.length === 1);
  assert.deepEqual([0, 22, 23, 44, 45, 337, 338, 359, null].map(headingName), ['北', '北', '北東', '北東', '北東', '北西', '北', '北', null]);
  // 画面の編集: 押した所に種類と番号の名前で足し、被写体には向きを付けない
  let editor = editorFrom(null);
  editor = addMark(addMark(addMark(editor, 'camera', 35, 139), 'subject', 35.1, 139.1), 'camera', 35.2, 139.2);
  assert.deepEqual(editor.marks.map((m) => m.label), ['カメラ1', '被写体1', 'カメラ2']);
  editor = updateMark(updateMark(editor, 0, {heading: 90, label: 'S3'}), 1, {heading: 90});
  assert.deepEqual(editor.marks.map((m) => [m.label, m.heading]), [['S3', 90], ['被写体1', null], ['カメラ2', null]]);
  assert.deepEqual(removeMark(editor, 1).marks.map((m) => m.label), ['S3', 'カメラ2']);
});

test('FR-PROD-SCOUT-015 印が変わったか: 欄が無ければ変わらない・同じ並びなら変わらない・名前・向き・座標・数・順が違えば変わる', async () => {
  const {marksChanged, normalizeMarks, changesShape} = await import('../src/production/road-use/road-use-model.mjs');
  const rows = [{mark_no: 2, kind: 'subject', label: 'S1', lat_e6: 35000100, lng_e6: 139000000, heading_deg: null}, {mark_no: 1, kind: 'camera', label: 'C1', lat_e6: 35000000, lng_e6: 139000000, heading_deg: 90}];
  const same = normalizeMarks([{kind: 'camera', label: 'C1', lat: 35, lng: 139, heading: 90}, {kind: 'subject', label: 'S1', lat: 35.0001, lng: 139}]);
  assert.equal(marksChanged(rows, undefined), false);
  assert.equal(marksChanged(rows, same), false, 'DB の並びは mark_no の順に読む');
  assert.equal(marksChanged(rows, [same[0], {...same[1], label: 'S2'}]), true);
  assert.equal(marksChanged(rows, [{...same[0], heading: 180}, same[1]]), true);
  assert.equal(marksChanged(rows, [{...same[0], latE6: 35000001}, same[1]]), true);
  assert.equal(marksChanged(rows, [same[1], same[0]]), true, '順が違う');
  assert.equal(marksChanged(rows, []), true);
  assert.equal(marksChanged([], []), false);
  const row = {lines_json: null, sketch_strokes_json: null, starts_on: '2026-12-01', ends_on: '2026-12-01', start_time: null, end_time: null};
  const next = {lines: null, sketchStrokes: null, startsOn: '2026-12-01', endsOn: '2026-12-01', startTime: null, endTime: null};
  assert.equal(changesShape(row, {...next, marks: same}, false, rows), false);
  assert.equal(changesShape(row, {...next, marks: []}, false, rows), true, '印を変えると依頼中へ戻す');
});

test('FR-PROD-SCOUT-018 車両と使うシーンの本文: 欄が無ければ今のまま（undefined）、null は未確認・空。台数は使うときだけ 1〜50、一言は40字まで、シーンは重なりを1つに30まで', async () => {
  const {normalizeVehicles, normalizeScenes, vehicleText} = await import('../src/production/road-use/road-use-model.mjs');
  assert.equal(normalizeVehicles(undefined), undefined);
  assert.deepEqual(normalizeVehicles(null), {use: 'unverified', count: null, note: null});
  assert.deepEqual(normalizeVehicles({use: 'none'}), {use: 'none', count: null, note: null});
  assert.deepEqual(normalizeVehicles({use: 'use', count: 50, note: ' 劇用車が走る '}), {use: 'use', count: 50, note: '劇用車が走る'});
  assert.deepEqual(normalizeVehicles({use: 'use', count: 1}), {use: 'use', count: 1, note: null});
  for (const count of [0, 51, 1.5, '2']) assert.throws(() => normalizeVehicles({use: 'use', count}), {message: '車両の台数は 1〜50 の整数です'}, String(count));
  assert.throws(() => normalizeVehicles({use: 'none', count: 1}), {message: '台数と一言は「使う」のときだけ入れます'});
  assert.throws(() => normalizeVehicles({use: 'maybe'}), {message: '撮影で車両を使うかは unverified・none・use のどれかです'});
  assert.throws(() => normalizeVehicles({use: 'use', note: 'あ'.repeat(41)}), {message: '車両の一言を確認してください'});
  assert.equal(normalizeVehicles({use: 'use', note: 'あ'.repeat(40)}).note.length, 40);
  assert.throws(() => normalizeVehicles({use: 'use', note: 'a\tb'}), {message: '車両の一言に読めない文字があります（改行は使えません）'});
  assert.throws(() => normalizeVehicles({use: 'use', plate: 'x'}), (e) => e.unknownFields?.[0] === 'vehicles.plate' || /plate/.test(e.message));
  assert.equal(normalizeScenes(undefined), undefined);
  assert.deepEqual(normalizeScenes(null), []);
  assert.deepEqual(normalizeScenes([' 12 ', '12', '13A']), ['12', '13A']);
  assert.throws(() => normalizeScenes(Array.from({length: 31}, (_, i) => String(i))), {message: '使うシーンは30までです'});
  for (const bad of [[''], [12], ['あ'.repeat(21)], ['1\n2']]) assert.throws(() => normalizeScenes(bad), {message: '使うシーンの番号を確認してください'});
  assert.deepEqual([vehicleText({use: 'none'}), vehicleText({use: 'use', count: 2, note: '劇用車が走る'}), vehicleText({use: 'use'}), vehicleText({use: 'unverified'})],
    ['撮影で車両は使わない', '撮影で車両を使う（2台。劇用車が走る）', '撮影で車両を使う', null]);
});

test('FR-PROD-SCOUT-018 車両と使うシーンが変わったか・画面の本文: 行の無い依頼は未確認と同じ、送った値が同じなら変わらない、画面の台数は数字だけ', async () => {
  const {detailsChanged, mergeDetails, detailsFromRow, editorFrom, editorBody} = await import('../src/production/road-use/road-use-model.mjs');
  assert.deepEqual(detailsFromRow(null), {vehicles: {use: 'unverified', count: null, note: null}, scenes: []});
  const row = {vehicle_use: 'use', vehicle_count: 2, vehicle_note: null, scenes_json: '["12"]'};
  assert.equal(detailsChanged(null, mergeDetails(null, {vehicles: {use: 'unverified', count: null, note: null}, scenes: []})), false, '行が無くても未確認・空なら変わらない');
  assert.equal(detailsChanged(row, mergeDetails(row, {vehicles: undefined, scenes: undefined})), false);
  assert.equal(detailsChanged(row, mergeDetails(row, {vehicles: undefined, scenes: ['12']})), false);
  assert.equal(detailsChanged(row, mergeDetails(row, {vehicles: undefined, scenes: ['12', '13']})), true);
  assert.equal(detailsChanged(row, mergeDetails(row, {vehicles: {use: 'use', count: 3, note: null}, scenes: undefined})), true);
  const base = {...editorFrom({key: 'k', version: 1, state: 'requested', lines: [[{lat: 35, lng: 139}, {lat: 35.001, lng: 139}]], sketch: null, startsOn: '2026-12-07', endsOn: '2026-12-07',
    marks: [], vehicles: {use: 'use', count: 2, note: '劇用車'}, scenes: ['12']})};
  assert.deepEqual([base.vehicleUse, base.vehicleCount, base.vehicleNote, base.scenes], ['use', '2', '劇用車', ['12']]);
  assert.deepEqual(editorBody(base).body.vehicles, {use: 'use', count: 2, note: '劇用車'});
  assert.deepEqual(editorBody({...base, vehicleUse: 'none'}).body.vehicles, {use: 'none', count: null, note: null});
  assert.deepEqual(editorBody({...base, vehicleCount: '2台'}), {problem: '車両の台数は 1〜50 の数字で入れてください'});
  assert.deepEqual(editorBody(base).body.scenes, ['12']);
});

test('FR-PROD-SCOUT-018 使うシーンは数の順にそろえる（選んだ順で「変わった」と見ない）。略図の一文は12まで並べて残りは数', async () => {
  const {normalizeScenes, detailsChanged, mergeDetails, detailsFromRow} = await import('../src/production/road-use/road-use-model.mjs');
  const {scenesText} = await import('../src/production/road-use/road-use-application-model.mjs');
  assert.deepEqual(normalizeScenes(['10', '2', '2A', '1']), ['1', '2', '2A', '10']);
  const row = {vehicle_use: 'none', vehicle_count: null, vehicle_note: null, scenes_json: '["5","2"]'};
  assert.deepEqual(detailsFromRow(row).scenes, ['2', '5']);
  assert.equal(detailsChanged(row, mergeDetails(row, {vehicles: undefined, scenes: normalizeScenes(['5', '2'])})), false);
  assert.equal(scenesText(['1', '2']), '1・2');
  const many = Array.from({length: 13}, (_, i) => String(i + 1));
  assert.equal(scenesText(many.slice(0, 12)), many.slice(0, 12).join('・'));
  assert.equal(scenesText(many), `${many.slice(0, 12).join('・')} ほか1`);
});

test('FR-PROD-SCOUT-020 線の点を引っ張って動かせ、Enter・ダブルクリックで線を終えるときは同じ所に続けて足された点を1つにして次の区間にする。地図の上の案内はいまの道具で次にすること', async () => {
  const {moveVertex, finishLine, mapHint} = await import('../src/production/road-use/road-use-model.mjs');
  const editor = {lines: [[{lat: 35, lng: 139}, {lat: 35.001, lng: 139}]], active: 0, marks: []};
  assert.deepEqual(moveVertex(editor, 0, 1, 35.0012345678, 139.0001234567).lines, [[{lat: 35, lng: 139}, {lat: 35.001235, lng: 139.000123}]]);
  assert.equal(moveVertex(editor, 0, 5, 35, 139), editor, '無い点は動かさない');
  // ダブルクリックは同じ所に2点を足す（約1m 以内は1つにする。1m を超える点は残す）
  const dbl = {lines: [[{lat: 35, lng: 139}, {lat: 35.001, lng: 139}, {lat: 35.00100001, lng: 139.000005}]], active: 0};
  assert.deepEqual(finishLine(dbl), {lines: [[{lat: 35, lng: 139}, {lat: 35.001, lng: 139}], []], active: 1});
  const apart = {lines: [[{lat: 35, lng: 139}, {lat: 35.001, lng: 139}, {lat: 35.001, lng: 139.000011}]], active: 0};
  assert.equal(finishLine(apart).lines[0].length, 3);
  assert.deepEqual(finishLine({lines: [[{lat: 35, lng: 139}]], active: 0}).lines, [[{lat: 35, lng: 139}]], '2点に満たない線は終えない');
  assert.deepEqual([mapHint({lines: [], active: 0}, 'line'), mapHint({lines: [[{lat: 35, lng: 139}]], active: 0}, 'line'), mapHint(editor, 'line'), mapHint(editor, 'camera')],
    ['線：道路を使う範囲の始まりを押す', '線：終わりの所を押す（曲がる所は途中を押す）', '線：点を引っ張ると動かせる。Enter かダブルクリックで線を終え、次の区間を引ける', 'カメラ：地図を押して置く。向きと名前は下の表で直す']);
});

test('FR-PROD-SCOUT-020 地図はどれも1本指・ホイールだけでは拡大縮小・移動しない（Ctrl・⌘＋ホイールか2本指。gestureHandling は cooperative）', async () => {
  const {readFileSync} = await import('node:fs');
  for (const file of ['src/production/road-use/RoadUseMap.jsx', 'src/production/PointsMap.jsx', 'src/production/location-scouts/ScoutMap.jsx']) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.match(source, /gestureHandling: 'cooperative'/, file);
    assert.doesNotMatch(source, /gestureHandling: '(greedy|auto)'/, file);
  }
});

test('FR-PROD-SCOUT-021 地図の絵の種類: 一式の2（aerial）は航空写真で線を収める大きさより2段広く、3の略図（sketch）は道路の形と名前だけの白黒の地図で線を収める大きさ。いままでの線の図（line）は変えない', async () => {
  const {lineStaticMapUrl, lineMapView} = await import('../src/production/road-use/road-use-model.mjs');
  const lines = [[{lat: 35.0, lng: 139.0}, {lat: 35.001, lng: 139.0}]];
  const read = (kind) => new URL(lineStaticMapUrl({key: 'AIzaTEST', lines, kind}).url).searchParams;
  const base = lineMapView(lines).zoom;
  assert.deepEqual([read('line').get('maptype'), Number(read('line').get('zoom'))], ['hybrid', base]);
  assert.deepEqual([read('aerial').get('maptype'), Number(read('aerial').get('zoom'))], ['hybrid', base - 2]);
  const sketch = read('sketch');
  assert.deepEqual([sketch.get('maptype'), Number(sketch.get('zoom'))], ['roadmap', base]);
  assert.ok(sketch.getAll('style').includes('feature:all|saturation:-100'), '白黒');
  assert.ok(sketch.getAll('style').includes('feature:poi|visibility:off'), '店などの印なし');
  assert.equal(read('line').getAll('style').some((s) => s.includes('saturation')), false);
  assert.equal(lineStaticMapUrl({key: 'AIzaTEST', lines, kind: 'aerial'}).view.zoom, base - 2, '重ねる番号は広い絵の投影で描く');
});
