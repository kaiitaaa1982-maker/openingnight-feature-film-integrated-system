// ロケハン香盤の決まり（src/production/location-scouts/scout-model.mjs。移行 20261126T1946。会社ルートの plans/2026-11-23-location-scout.md の手順4・判断4）。
// 入力の判定、出発と滞在と移動からの到着・出発の時刻（日をまたぐ・移動が未定なら以降は未定）、合計、順を変えたときの移動の消し方、
// 地図で出す区間の選び方、印刷の表、表計算の行と送る形の行き来を確かめる。地点・時刻は架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCOUT_LIMITS, clockText, editStopsFromSheet, mapLegs, moveStop, normalizeScout, parseClock, pointRef, removeStop, scoutBlockedPoints, scoutPrintSheet, scoutProblems,
  scoutTimeline, scoutsFromRows, stopSheetRows, withLegMinutes, withStops,
} from '../src/production/location-scouts/scout-model.mjs';

const A = pointRef('loc1', 'corner'), B = pointRef('loc1', 'rear'), C = pointRef('loc2', 'park'), D = pointRef('loc2', 'gate');
const refs = new Set([A, B, C, D]);
const stop = (ref, patch = {}) => { const [locationKey, pointKey] = ref.split('\u001f'); return {locationKey, pointKey, stayMinutes: 30, travelMinutes: null, travelSource: null, note: null, ...patch}; };
const input = (patch = {}) => ({date: '2026-12-03', departTime: '8:30', departPlace: '制作部（架空）', firstTravelMinutes: 30, members: '監督・撮影・制作', note: null, stops: [], ...patch});

test('時刻の文字を分に読む: 0:00〜23:59 の H:MM・HH:MM と全角。空は null、読めないものは NaN', () => {
  assert.equal(parseClock('8:30'), 510);
  assert.equal(parseClock('08:30'), 510);
  assert.equal(parseClock('０８：３０'), 510);
  assert.equal(parseClock('0:00'), 0);
  assert.equal(parseClock('23:59'), 1439, '境界ちょうどは通る');
  assert.ok(Number.isNaN(parseClock('24:00')), '1つ外は読まない');
  assert.ok(Number.isNaN(parseClock('8:60')));
  assert.ok(Number.isNaN(parseClock('830')));
  assert.ok(Number.isNaN(parseClock('8:3')));
  assert.equal(parseClock(''), null);
  assert.equal(parseClock(null), null);
});

test('分を時刻の文字にする: 日をまたぐと「翌」、2日先からは「N日後」。null は「未定」', () => {
  assert.equal(clockText(540), '9:00');
  assert.equal(clockText(1439), '23:59');
  assert.equal(clockText(1440), '翌0:00', 'ちょうど日をまたいだ');
  assert.equal(clockText(1510), '翌1:10');
  assert.equal(clockText(2880 + 65), '2日後1:05');
  assert.equal(clockText(null), '未定');
});

test('入力を判定して保存の形にする: 時刻は HH:MM にそろえ、最後の地点の移動は持たない、分だけ送られた移動は手で入れたもの', () => {
  const out = normalizeScout(input({stops: [stop(A, {travelMinutes: 12, travelSource: 'map'}), stop(B, {travelMinutes: 15}), stop(C, {travelMinutes: 9, travelSource: 'map'})]}), {pointRefs: refs});
  assert.deepEqual(out, {
    date: '2026-12-03', departTime: '08:30', departPlace: '制作部（架空）', firstTravelMinutes: 30, members: '監督・撮影・制作', note: null,
    stops: [
      {no: 1, locationKey: 'loc1', pointKey: 'corner', stayMinutes: 30, travelMinutes: 12, travelSource: 'map', note: null},
      {no: 2, locationKey: 'loc1', pointKey: 'rear', stayMinutes: 30, travelMinutes: 15, travelSource: 'manual', note: null},
      {no: 3, locationKey: 'loc2', pointKey: 'park', stayMinutes: 30, travelMinutes: null, travelSource: null, note: null},
    ],
  });
  const blank = normalizeScout(input({departTime: '', departPlace: '  ', firstTravelMinutes: null, members: '', stops: []}), {pointRefs: refs});
  assert.deepEqual([blank.departTime, blank.departPlace, blank.firstTravelMinutes, blank.members], [null, null, null, null], '空は空のまま（推し量って埋めない）');
});

test('入力の拒否: 日付・時刻・分の範囲（0〜720）・地点の数（30まで）・無い地点・移動の出所の語', () => {
  const reject = (patch, pattern) => assert.throws(() => normalizeScout(input(patch), {pointRefs: refs}), pattern);
  reject({date: '2026-02-30'}, /日付/);
  reject({date: ''}, /日付/);
  reject({departTime: '25:00'}, /出発の時刻/);
  reject({firstTravelMinutes: 721}, /最初の移動/);
  reject({firstTravelMinutes: -1}, /最初の移動/);
  reject({firstTravelMinutes: 1.5}, /最初の移動/);
  reject({firstTravelMinutes: '30'}, /最初の移動/);
  assert.equal(normalizeScout(input({firstTravelMinutes: 720}), {pointRefs: refs}).firstTravelMinutes, 720, '境界ちょうどは通る');
  reject({stops: [stop(A, {stayMinutes: 721})]}, /地点1の滞在/);
  reject({stops: [stop(A, {travelMinutes: 721, travelSource: 'map'}), stop(B)]}, /地点1の移動/);
  reject({stops: [stop(A, {travelMinutes: 10, travelSource: 'guess'}), stop(B)]}, /地点1の移動の出所/);
  reject({stops: [stop(pointRef('loc9', 'nowhere'))]}, /地点1.*地点がありません/);
  reject({stops: [{...stop(A), pointKey: ''}]}, /地点1.*地点を選んで/);
  reject({stops: Array.from({length: SCOUT_LIMITS.stops + 1}, () => stop(A))}, /30か所まで/);
  assert.equal(normalizeScout(input({stops: Array.from({length: SCOUT_LIMITS.stops}, () => stop(A))}), {pointRefs: refs}).stops.length, 30, '30か所ちょうどは通る');
  reject({departPlace: 'x'.repeat(SCOUT_LIMITS.place + 1)}, /出発の場所/);
  reject({stops: [stop(A, {note: 'x'.repeat(SCOUT_LIMITS.stopNote + 1)})]}, /地点1のメモ/);
  assert.deepEqual(scoutProblems(input({date: 'x'}), refs), ['日付を確認してください']);
  assert.deepEqual(scoutProblems(input(), refs), []);
});

test('時刻の帯: 出発＋最初の移動で1か所目に着き、滞在で発ち、移動で次に着く（モックの 8:30 → 9:00・9:42・10:37・11:15）', () => {
  const tl = scoutTimeline(normalizeScout(input({stops: [
    stop(A, {stayMinutes: 30, travelMinutes: 12, travelSource: 'map'}), stop(B, {stayMinutes: 40, travelMinutes: 15, travelSource: 'map'}),
    stop(C, {stayMinutes: 20, travelMinutes: 18, travelSource: 'manual'}), stop(D, {stayMinutes: 30}),
  ]}), {pointRefs: refs}));
  assert.deepEqual(tl.rows.map((r) => [r.no, clockText(r.arrive), clockText(r.leave), r.travel, r.source]), [
    [1, '9:00', '9:30', 12, 'map'], [2, '9:42', '10:22', 15, 'map'], [3, '10:37', '10:57', 18, 'manual'], [4, '11:15', '11:45', null, null],
  ]);
  assert.deepEqual(tl.totals, {stayMinutes: 120, travelMinutes: 75, unknownLegs: 0, unknownStays: 0, end: 705, spanMinutes: 195});
});

test('時刻の帯: 移動が未定の区間から先の到着は「未定」（推し量らない）。滞在が未定でもそこから先は未定', () => {
  const travelGap = scoutTimeline({departTime: '08:30', firstTravelMinutes: 30, stops: [
    stop(A, {travelMinutes: 10, travelSource: 'map'}), stop(B, {travelMinutes: null}), stop(C, {travelMinutes: 5, travelSource: 'manual'}), stop(D),
  ]});
  assert.deepEqual(travelGap.rows.map((r) => [clockText(r.arrive), clockText(r.leave)]), [['9:00', '9:30'], ['9:40', '10:10'], ['未定', '未定'], ['未定', '未定']]);
  assert.deepEqual([travelGap.totals.unknownLegs, travelGap.totals.end, travelGap.totals.spanMinutes, travelGap.totals.travelMinutes], [1, null, null, 45]);
  const stayGap = scoutTimeline({departTime: '08:30', firstTravelMinutes: 30, stops: [stop(A, {stayMinutes: null, travelMinutes: 10, travelSource: 'map'}), stop(B)]});
  assert.deepEqual(stayGap.rows.map((r) => [clockText(r.arrive), clockText(r.leave)]), [['9:00', '未定'], ['未定', '未定']]);
  assert.equal(stayGap.totals.unknownStays, 1);
  const noDepart = scoutTimeline({departTime: null, firstTravelMinutes: 30, stops: [stop(A)]});
  assert.equal(noDepart.rows[0].arrive, null, '出発の時刻が無ければ未定');
  const noLead = scoutTimeline({departTime: '08:30', firstTravelMinutes: null, stops: [stop(A)]});
  assert.equal(noLead.rows[0].arrive, null, '最初の移動が無ければ未定');
  assert.equal(noLead.totals.unknownLegs, 1);
  assert.deepEqual(scoutTimeline({departTime: '08:30', firstTravelMinutes: null, stops: []}).totals, {stayMinutes: 0, travelMinutes: 0, unknownLegs: 0, unknownStays: 0, end: null, spanMinutes: null}, '地点が無ければ最初の移動も数えない');
});

test('時刻の帯: 夜の出発は日をまたいで数え続ける（23:30 出発 → 翌0:10 着）', () => {
  const tl = scoutTimeline({departTime: '23:30', firstTravelMinutes: 40, stops: [stop(A, {stayMinutes: 50, travelMinutes: 30, travelSource: 'map'}), stop(B, {stayMinutes: 20})]});
  assert.deepEqual(tl.rows.map((r) => [clockText(r.arrive), clockText(r.leave)]), [['翌0:10', '翌1:00'], ['翌1:30', '翌1:50']]);
  assert.equal(tl.totals.spanMinutes, 140);
});

test('順を変えると、つながりの変わった区間の移動を消す（変わらない区間は残す）。1か所目が変われば最初の移動も消す', () => {
  const draft = {firstTravelMinutes: 30, stops: [
    {id: 's1', ...stop(A, {travelMinutes: 12, travelSource: 'map'})}, {id: 's2', ...stop(B, {travelMinutes: 15, travelSource: 'manual'})},
    {id: 's3', ...stop(C, {travelMinutes: 18, travelSource: 'map'})}, {id: 's4', ...stop(D)},
  ]};
  const moved = moveStop(draft, 3, -1); // A B D C
  assert.deepEqual(moved.stops.map((s) => [s.id, s.travelMinutes, s.travelSource]), [['s1', 12, 'map'], ['s2', null, null], ['s4', null, null], ['s3', null, null]]);
  assert.equal(moved.firstTravelMinutes, 30, '1か所目は変わらない');
  const first = moveStop(draft, 0, 1); // B A C D
  assert.equal(first.firstTravelMinutes, null, '1か所目が変わった');
  assert.deepEqual(first.stops.map((s) => [s.id, s.travelMinutes]), [['s2', null], ['s1', null], ['s3', 18], ['s4', null]]);
  assert.deepEqual(moveStop(draft, 0, -1), draft, '端より外へは動かない');
  const removed = removeStop(draft, 1); // A C D
  assert.deepEqual(removed.stops.map((s) => [s.id, s.travelMinutes]), [['s1', null], ['s3', 18], ['s4', null]]);
  const same = withStops(draft, draft.stops.map((s) => ({...s})));
  assert.deepEqual(same.stops.map((s) => s.travelMinutes), [12, 15, 18, null], '同じ並びなら何も消さない');
});

test('地図で出す区間: 両端に座標がある区間だけ。手で直した区間は「手も出し直す」のときだけ', () => {
  const coords = new Map([[A, {lat: 35.6, lng: 139.7}], [B, {lat: 35.61, lng: 139.71}], [C, {lat: 35.62, lng: 139.72}]]);
  const stops = [stop(A, {travelMinutes: 10, travelSource: 'map'}), stop(B, {travelMinutes: 15, travelSource: 'manual'}), stop(C), stop(D)];
  assert.deepEqual(mapLegs(stops, coords), [{index: 0, fromRef: A, toRef: B, from: {lat: 35.6, lng: 139.7}, to: {lat: 35.61, lng: 139.71}}]);
  assert.deepEqual(mapLegs(stops, coords, {includeManual: true}).map((l) => l.index), [0, 1], 'D は座標が無い');
  const next = withLegMinutes(stops, [{index: 0, fromRef: A, toRef: B, minutes: 11}, {index: 1, fromRef: B, toRef: C, minutes: null}]);
  assert.deepEqual(next.map((s) => [s.travelMinutes, s.travelSource]), [[11, 'map'], [15, 'manual'], [null, null], [null, null]], '道が無かった区間は今の値のまま');
});

test('表計算の行と送る形: 地点は候補から選ぶ列、移動の分を直すと出所は手、時刻は読むだけ', () => {
  const draft = {departTime: '08:30', firstTravelMinutes: 30, stops: [{id: 's1', ...stop(A, {travelMinutes: 12, travelSource: 'map'})}, {id: 's2', ...stop(B)}]};
  const rows = stopSheetRows(draft);
  assert.deepEqual(rows.map((r) => [r.id, r.point, r.stay, r.travel, r.source, r.arrive, r.leave]), [['s1', A, 30, 12, '地図', '9:00', '9:30'], ['s2', B, 30, null, '', '9:42', '10:12']]);
  const edited = editStopsFromSheet(draft, rows.map((r) => (r.id === 's1' ? {...r, travel: 20} : r)));
  assert.deepEqual(edited.stops.map((s) => [s.id, s.travelMinutes, s.travelSource]), [['s1', 20, 'manual'], ['s2', null, null]]);
  const cleared = editStopsFromSheet(draft, rows.map((r) => (r.id === 's1' ? {...r, travel: null} : r)));
  assert.deepEqual([cleared.stops[0].travelMinutes, cleared.stops[0].travelSource], [null, null]);
  const repointed = editStopsFromSheet(draft, rows.map((r) => (r.id === 's2' ? {...r, point: C} : r)));
  assert.deepEqual(repointed.stops.map((s) => [s.pointKey, s.travelMinutes]), [['corner', null], ['park', null]], '行き先が変われば移動を消す');
  const added = editStopsFromSheet(draft, [...rows, {id: 's3', point: '', stay: null, travel: null, note: ''}]);
  assert.deepEqual(added.stops.at(-1), {id: 's3', locationKey: '', pointKey: '', stayMinutes: null, travelMinutes: null, travelSource: null, note: null});
});

test('受け口の行から画面の形へ: ロケハンは日付・出発の順、地点は番号の順', () => {
  const scouts = scoutsFromRows([
    {scout_key: 'k2', version: 3, scout_date: '2026-12-05', depart_time: null, depart_place: null, first_travel_minutes: null, members: null, note: null},
    {scout_key: 'k1', version: 1, scout_date: '2026-12-03', depart_time: '08:30', depart_place: '制作部（架空）', first_travel_minutes: 30, members: '監督', note: 'メモ'},
  ], [
    {scout_key: 'k1', stop_no: 2, location_key: 'loc1', point_key: 'rear', stay_minutes: 40, travel_minutes: null, travel_source: null, note: null},
    {scout_key: 'k1', stop_no: 1, location_key: 'loc1', point_key: 'corner', stay_minutes: 30, travel_minutes: 12, travel_source: 'map', note: '角'},
  ]);
  assert.deepEqual(scouts.map((s) => [s.key, s.version, s.date, s.departTime, s.firstTravelMinutes, s.stops.map((x) => [x.no, x.pointKey, x.travelMinutes, x.travelSource, x.note])]), [
    ['k1', 1, '2026-12-03', '08:30', 30, [[1, 'corner', 12, 'map', '角'], [2, 'rear', null, null, null]]],
    ['k2', 3, '2026-12-05', null, null, []],
  ]);
});

test('印刷の表: 出発の行・地点ごとの着と発・合計。未定は「未定」の文字のまま', () => {
  const scout = normalizeScout(input({stops: [stop(A, {travelMinutes: 12, travelSource: 'map'}), stop(B, {stayMinutes: 40})]}), {pointRefs: refs});
  const names = new Map([[A, '架空ロケ地 1 架空商店街の角'], [B, '架空ロケ地 2 架空ビル 裏口']]);
  const sheet = scoutPrintSheet(scout, (ref) => names.get(ref) || '');
  assert.equal(sheet.title, 'ロケハン香盤 2026-12-03');
  assert.deepEqual(sheet.conditions, [['日', '2026-12-03'], ['出発', '8:30 制作部（架空）'], ['同行', '監督・撮影・制作']]);
  assert.deepEqual(sheet.columns.map((c) => c.label), ['順', '着', '発', '地点', '滞在 分', '次まで 分', '移動', 'メモ']);
  assert.deepEqual(sheet.rows.map((r) => [r.no, r.arrive, r.leave, r.point, r.stay, r.travel, r.source]), [
    ['', '', '8:30', '出発 制作部（架空）', '', 30, '手'], [1, '9:00', '9:30', '架空ロケ地 1 架空商店街の角', 30, 12, '地図'], [2, '9:42', '10:22', '架空ロケ地 2 架空ビル 裏口', 40, '', ''],
  ]);
  assert.deepEqual(sheet.totals, [{label: '合計', values: {point: '終わり 10:22', stay: 70, travel: 42}}]);
  const open = scoutPrintSheet(normalizeScout(input({firstTravelMinutes: null, stops: [stop(A)]}), {pointRefs: refs}), () => '');
  assert.deepEqual([open.rows[1].arrive, open.totals[0].values.point], ['未定', '終わり 未定']);
});

test('制作の保存で消える地点を使っているロケハンの地点を、日付・番号の順に挙げる（残る地点だけなら空）', () => {
  const scouts = [{scout_key: 'k1', scout_date: '2026-12-03'}, {scout_key: 'k2', scout_date: '2026-12-01'}];
  const stops = [
    {scout_key: 'k1', stop_no: 2, location_key: 'loc1', point_key: 'rear'}, {scout_key: 'k1', stop_no: 1, location_key: 'loc1', point_key: 'corner'},
    {scout_key: 'k2', stop_no: 3, location_key: 'loc1', point_key: 'rear'},
  ];
  const kept = (l, p) => !(l === 'loc1' && p === 'rear');
  assert.deepEqual(scoutBlockedPoints(scouts, stops, kept), [{scoutKey: 'k2', date: '2026-12-01', no: 3, locationKey: 'loc1', pointKey: 'rear'}, {scoutKey: 'k1', date: '2026-12-03', no: 2, locationKey: 'loc1', pointKey: 'rear'}]);
  assert.deepEqual(scoutBlockedPoints(scouts, stops, () => true), []);
});

test('表で行を足しながら打つ: 最後の地点に打った移動は、次の地点を足しても残る。1か所目を初めて選んでも最初の移動は残る', () => {
  let draft = {departTime: '08:30', firstTravelMinutes: 30, stops: []};
  draft = editStopsFromSheet(draft, [{id: 's1', point: '', stay: null, travel: null, note: ''}]);
  draft = editStopsFromSheet(draft, [{id: 's1', point: A, stay: 30, travel: 12, note: ''}]);
  assert.equal(draft.firstTravelMinutes, 30, '空の行に地点を選んだだけでは最初の移動を消さない');
  assert.deepEqual([draft.stops[0].travelMinutes, draft.stops[0].travelSource], [12, 'manual'], '最後の行に打った移動は残す（次の地点を足すまで使わない）');
  draft = editStopsFromSheet(draft, [...stopSheetRows(draft), {id: 's2', point: B, stay: 40, travel: null, note: ''}]);
  assert.deepEqual(draft.stops.map((s) => [s.id, s.travelMinutes]), [['s1', 12], ['s2', null]]);
  assert.deepEqual(scoutTimeline(draft).rows.map((r) => clockText(r.arrive)), ['9:00', '9:42']);
  assert.equal(stopSheetRows({...draft, stops: [draft.stops[0]]})[0].travel, 12, '最後の行の移動も表には出す');
  assert.equal(normalizeScout({...input(), stops: [stop(A, {travelMinutes: 12, travelSource: 'manual'})]}, {pointRefs: refs}).stops[0].travelMinutes, null, '保存では最後の地点の移動を持たない');
});

test('地図の結果は、出したときの区間（地点→次の地点）が今も同じときだけ入れる。出している間に地点が替わった区間には入れない', () => {
  const coords = new Map([[A, {lat: 35.6, lng: 139.7}], [B, {lat: 35.61, lng: 139.71}], [C, {lat: 35.62, lng: 139.72}]]);
  const stops = [stop(A), stop(B), stop(C)];
  const legs = mapLegs(stops, coords);
  assert.deepEqual(legs.map((l) => [l.index, l.fromRef, l.toRef]), [[0, A, B], [1, B, C]]);
  const results = legs.map((l, i) => ({...l, minutes: [11, 22][i]}));
  assert.deepEqual(withLegMinutes(stops, results).map((s) => s.travelMinutes), [11, 22, null]);
  const changed = [stop(A), stop(D), stop(C)]; // 出している間に2か所目が替わった
  assert.deepEqual(withLegMinutes(changed, results).map((s) => [s.travelMinutes, s.travelSource]), [[null, null], [null, null], [null, null]]);
});

test('最後の地点の移動も範囲を確かめる（範囲外は 422 の文。範囲内なら持たずに捨てる）', () => {
  assert.throws(() => normalizeScout(input({stops: [stop(A), stop(B, {travelMinutes: 721, travelSource: 'manual'})]}), {pointRefs: refs}), /地点2の移動/);
  assert.throws(() => normalizeScout(input({stops: [stop(A), stop(B, {travelMinutes: 10, travelSource: 'guess'})]}), {pointRefs: refs}), /地点2の移動の出所/);
  assert.equal(normalizeScout(input({stops: [stop(A), stop(B, {travelMinutes: 720, travelSource: 'manual'})]}), {pointRefs: refs}).stops[1].travelMinutes, null);
});
