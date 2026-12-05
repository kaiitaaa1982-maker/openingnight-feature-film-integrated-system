// ロケ香盤と予算の見通しの純関数（src/production/line-producer/*-model.mjs）。期待値は要件 docs/requirements/production/line-producer-outlook.md の
// FR-PROD-LPO-002・010・011・014・020・021・030・033〜038・044 と、会社ルートの plans/2026-12-04-line-producer-outlook.md の式から手で計算した。架空のデータだけを使う
import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeRevisionInput} from '../src/production/line-producer/revision-model.mjs';
import {diffRevisions, effectiveMatches, lineageMap, matchDisplaces} from '../src/production/line-producer/revision-diff-model.mjs';
import {estimateShootingDays, MISSING_DAY_MINUTES} from '../src/production/line-producer/schedule-estimate-model.mjs';
import {computeDrivers, DRIVER_KEYS} from '../src/production/line-producer/drivers-model.mjs';
import {buildOutlook, driverChanges, driverEffects, effectiveMarks, effectiveSettings, signalOf} from '../src/production/line-producer/outlook-model.mjs';
import {ratioAmountYen, qtyDeltaYen} from '../src/production/line-producer/money-outlook.mjs';
import {buildSheet, linkProps, parseSceneRefs} from '../src/production/line-producer/sheet-model.mjs';
import {printDocument} from '../src/production/line-producer/advice-print-model.mjs';
import {adviceListView, MAX_DELTA_YEN, MAX_IDEAS, MAX_RESULT_BYTES, normalizeAdviceInput, SnapshotLimitError, snapshotResult} from '../src/production/line-producer/advice-model.mjs';

const scene = (sceneNo, extra = {}, ord = 1) => ({id: ord, ord, sceneNo, dayNight: 'D', location: 'カフェ', synopsis: null, cast: [], estimatedMinutes: null, pageEighths: null, ...extra});
const rev = (id, revisionNo, scenes) => ({id, revisionNo, scenes: scenes.map((s, i) => ({...s, ord: i + 1}))});

test('FR-PROD-LPO-002 稿の入力は台本の JSON と同じ形で受け、重複・空・昼夜の外・正でない数・知らない欄を、読めない値ごとに誤りにする', () => {
  const ok = normalizeRevisionInput({label: '決定稿', receivedOn: '2026-11-09', scenes: [
    {sceneNo: '1', dayNight: 'n', location: ' カフェ ', cast: ['花', '花', '空'], estimatedMinutes: '12', pageEighths: 8}]});
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.revision.scenes[0], {sceneNo: '1', dayNight: 'N', location: 'カフェ', synopsis: null, cast: ['花', '空'], estimatedMinutes: 12, pageEighths: 8});
  const wheres = (raw) => normalizeRevisionInput(raw).problems.map((p) => p.where);
  const one = (extra) => ({label: 'x', scenes: [{sceneNo: '1', ...extra}]});
  assert.deepEqual(wheres({label: 'x', scenes: [{sceneNo: '1'}, {sceneNo: '1'}]}), ['scenes[1].sceneNo'], 'S# の重複');
  assert.deepEqual(wheres({label: 'x', scenes: [{sceneNo: ' '}]}), ['scenes[0].sceneNo'], 'S# が空');
  assert.deepEqual(wheres(one({dayNight: 'X'})), ['scenes[0].dayNight']);
  assert.deepEqual(wheres(one({estimatedMinutes: 0})), ['scenes[0].estimatedMinutes'], '0分は読めない値');
  assert.deepEqual(wheres(one({estimatedMinutes: 1.5})), ['scenes[0].estimatedMinutes']);
  assert.deepEqual(wheres(one({pageEighths: -1})), ['scenes[0].pageEighths']);
  assert.deepEqual(wheres(one({cast: ['花', '']})), ['scenes[0].cast[1]'], '名前の空の役');
  assert.deepEqual(wheres(one({extra: 1})), ['scenes[0].extra'], '知らない欄を捨てない');
  assert.deepEqual(wheres({label: 'x', scenes: [{sceneNo: '1'}], memo: 1}), ['memo']);
  assert.deepEqual(wheres({label: ' ', scenes: [{sceneNo: '1'}]}), ['label']);
  assert.deepEqual(wheres({label: 'x', scenes: []}), ['scenes']);
  assert.deepEqual(wheres({label: 'x', receivedOn: '2026-02-30', scenes: [{sceneNo: '1'}]}), ['receivedOn']);
  assert.equal(normalizeRevisionInput({label: 'x', scenes: Array.from({length: 501}, (_, i) => ({sceneNo: String(i)}))}).problems[0].where, 'scenes');
  // 全角の S# は半角にそろえて持つ（全角の「１２」と半角の「12」を別の場面にしない。重複も同じ場面として断る）
  const wide = normalizeRevisionInput({label: 'x', scenes: [{sceneNo: '１２Ａ'}, {sceneNo: ' 5 '}]});
  assert.deepEqual([wide.problems, wide.revision.scenes.map((s) => s.sceneNo)], [[], ['12A', '5']]);
  assert.deepEqual(wheres({label: 'x', scenes: [{sceneNo: '12'}, {sceneNo: '１２'}]}), ['scenes[1].sceneNo'], '全角と半角の同じ S# は重複');
});

test('FR-PROD-LPO-014 撮影日の案は、場所と昼夜（夜は N と DN）でまとめ、登場順に1日の撮影分で詰める。未入力なら出さず、尺の無い場面は下限にする', () => {
  const s = (no, extra) => ({sceneNo: no, dayNight: 'D', location: 'カフェ', estimatedMinutes: 10, cast: [], ...extra});
  assert.deepEqual(estimateShootingDays({scenes: [s('1')], dayMinutes: null}), {ok: false, reason: MISSING_DAY_MINUTES});
  // 10+8=18 は20以内で同じ日、続く5は23になるので次の日。ちょうど20は同じ日に入る
  const packed = estimateShootingDays({scenes: [s('1'), s('2', {estimatedMinutes: 8}), s('3', {estimatedMinutes: 5})], dayMinutes: 20});
  assert.deepEqual(packed.days.map((d) => d.sceneNos), [['1', '2'], ['3']]);
  assert.equal(estimateShootingDays({scenes: [s('1'), s('2')], dayMinutes: 20}).dayCount, 1, 'ちょうど20分は1日');
  assert.equal(estimateShootingDays({scenes: [s('1'), s('2'), s('3')], dayMinutes: 20}).dayCount, 2, '30分は2日');
  // 場所と昼夜で分ける（カフェの夜は別の日）。出演のべ日数は、日ごとの役の数の和
  const mixed = estimateShootingDays({dayMinutes: 20, scenes: [
    s('1', {cast: ['A', 'B']}), s('2', {dayNight: 'N', location: '路地', estimatedMinutes: 5, cast: ['A']}),
    s('3', {dayNight: 'DN', location: 'カフェ', estimatedMinutes: 8, cast: ['B', 'C']}), s('4', {location: '公園', estimatedMinutes: null})]});
  assert.deepEqual(mixed.days.map((d) => [d.sceneNos, d.band]), [[['1'], 'day'], [['2'], 'night'], [['3'], 'night'], [['4'], 'day']]);
  assert.equal(mixed.dayCount, 4);
  assert.equal(mixed.castPersonDays, 5, '2+1+2+0');
  assert.equal(mixed.lowerBound, true, '尺の無い場面がある');
  assert.equal(mixed.unknownMinuteScenes, 1);
  // 1日より長い場面は1日を占め、印を付ける。実際はもっと日がかかるので、少なく数えている可能性（下限）として扱う
  const long = estimateShootingDays({scenes: [s('1', {estimatedMinutes: 30})], dayMinutes: 20});
  assert.deepEqual([long.dayCount, long.overlong, long.lowerBound], [1, ['1'], true]);
  // 場所の無い場面・昼夜の無い場面があるときも下限（実際は場所や昼夜で日が分かれるかもしれない）
  assert.equal(estimateShootingDays({scenes: [s('1', {location: null})], dayMinutes: 20}).lowerBound, true, '場所の無い場面');
  assert.equal(estimateShootingDays({scenes: [s('1', {dayNight: null})], dayMinutes: 20}).lowerBound, true, '昼夜の無い場面');
  assert.equal(estimateShootingDays({scenes: [s('1')], dayMinutes: 20}).lowerBound, false, '欠けが無ければ下限にしない');
  // 尺の無い場面（0分）は、1日を超える場面の後ろでも日を増やさない
  const zero = estimateShootingDays({scenes: [s('1', {estimatedMinutes: 200}), s('2', {estimatedMinutes: null})], dayMinutes: 120});
  assert.deepEqual([zero.dayCount, zero.days[0].sceneNos], [1, ['1', '2']]);
  // 逆の順（尺の無い場面の後ろに1日を超える場面）でも、尺の無い場面だけの日を作らない
  const zeroFirst = estimateShootingDays({scenes: [s('1', {estimatedMinutes: null}), s('2', {estimatedMinutes: 200})], dayMinutes: 120});
  assert.deepEqual([zeroFirst.dayCount, zeroFirst.days[0].sceneNos], [1, ['1', '2']]);
  const exact = estimateShootingDays({scenes: [s('1', {estimatedMinutes: 20})], dayMinutes: 20});
  assert.deepEqual([exact.overlong, exact.lowerBound], [[], false], 'ちょうど1日分は下限にしない');
});

test('FR-PROD-LPO-030 駆動量は9つを規則どおりに数え、数えられないものは0で埋めず null と理由にする', () => {
  const scenes = [
    scene('1', {location: 'カフェ', estimatedMinutes: 10, cast: ['A', 'B']}, 1), scene('2', {dayNight: 'N', location: '路地', estimatedMinutes: 5, cast: ['A']}, 2),
    scene('3', {dayNight: 'DN', location: 'カフェ', estimatedMinutes: 8, cast: ['B', 'C']}, 3), scene('4', {location: '公園', estimatedMinutes: null}, 4)];
  const estimate = estimateShootingDays({scenes, dayMinutes: 20});
  const props = [{state: 'ready', kind: 'vehicle', status: 'ok'}, {state: 'adjust', kind: 'hand', status: 'ok'}, {state: 'unneeded', kind: 'hand', status: 'ok'},
    {state: 'ready', kind: 'hand', status: 'dangling'}, {state: 'ready', kind: 'hand', status: 'unknown'}];
  const d = computeDrivers({scenes, props, estimate});
  assert.deepEqual(Object.keys(d), DRIVER_KEYS);
  assert.deepEqual(DRIVER_KEYS.map((k) => d[k].value), [4, 23, 3, 2, 3, 4, 5, 3, 1], '不要・指す先が無い品目は数えず、シーンが読めない品目は数える');
  assert.match(d.total_minutes.partial, /尺の無い場面が1/);
  // 1日の撮影分を超える場面は、日数と出演のべ日数の下限の理由に S# つきで残る
  const longEstimate = estimateShootingDays({scenes: [scene('7', {estimatedMinutes: 30, cast: ['A']}, 1)], dayMinutes: 20});
  const longDrivers = computeDrivers({scenes: [scene('7', {estimatedMinutes: 30, cast: ['A']}, 1)], props: [], estimate: longEstimate});
  assert.match(longDrivers.shoot_days.partial, /1日の撮影分（20分）を超える場面がある（S# 7）/);
  assert.match(longDrivers.cast_person_days.partial, /1日の撮影分（20分）を超える場面がある（S# 7）/);
  assert.equal(d.shoot_days.partial.includes('1日の撮影分'), false, '超える場面が無ければ、その理由は書かない');
  assert.equal(d.props_count.partial.includes('1'), true);
  // 尺が全部無い・昼夜が全部無い・出演が全部無い・小道具が無い・1日の撮影分が無い → null と理由
  const bare = computeDrivers({scenes: [scene('1', {dayNight: null, location: null})], props: [], estimate: estimateShootingDays({scenes: [], dayMinutes: null})});
  for (const k of ['total_minutes', 'location_count', 'night_scenes', 'cast_count', 'shoot_days', 'cast_person_days', 'props_count', 'props_vehicle']) {
    assert.equal(bare[k].value, null, k);
    assert.ok(bare[k].reason, k);
  }
  assert.equal(bare.scene_count.value, 1);
});

test('FR-PROD-LPO-033 FR-PROD-LPO-034 見込額の式: ratio は額×今÷基準を四捨五入、qty は額に 単価×（今−想定量）を足す。基準が0・単位違い・単価なし・数量なしは数を出さず理由を返す', () => {
  assert.equal(ratioAmountYen(1000000, 4, 3), 1333333);
  assert.equal(ratioAmountYen(1000000, 5, 3), 1666667);
  assert.equal(ratioAmountYen(5, 1, 2), 3, '2.5 は 3（half_up）');
  assert.equal(ratioAmountYen(5, 1, 3), 2, '1.67 は 2');
  assert.equal(ratioAmountYen(7, 1, 3), 2, '2.33 は 2');
  assert.equal(ratioAmountYen(1000, 0, 4), 0, '今の量が0なら0円');
  assert.throws(() => ratioAmountYen(1000, 1, 0), /0以下/);
  assert.equal(qtyDeltaYen(150000, 8, 7000), 150000, '単価15万 × (8日 − 想定7日)');
  assert.equal(qtyDeltaYen(150000, 6, 7000), -150000, '想定より少なければ負');
  assert.equal(qtyDeltaYen(150000, 7, 7000), 0, '想定どおりなら0');
  assert.equal(qtyDeltaYen(5, 1, 500), 3, '2.5 は 3（half_up）');
  assert.equal(qtyDeltaYen(5, 0, 500), -3, '−2.5 は −3（0から遠ざける。売上と返品で向きが逆にならない）');
  assert.throws(() => qtyDeltaYen(Number.MAX_SAFE_INTEGER, 2, 1000), /整数の円として確認できません/, '上限を超える単価は読まない');
  assert.throws(() => qtyDeltaYen(1000000000000, 10000000000, 0), /安全な整数範囲/, '差が安全な整数を超えるなら丸めて返さず止める');
  assert.throws(() => qtyDeltaYen(100, 1, -1), /数量/, '負の想定量は読まない');
  assert.throws(() => qtyDeltaYen(100, 1, 1.5), /数量/, '小数の想定量は読まない');
  const line = (extra) => ({categoryCode: 'C', lineNo: 1, name: '撮影部', unitPriceYen: 150000, qtyMilli: 7000, unit: '日', amountExTaxYen: 1050000, ...extra});
  const version = {managementFeeYen: 0, contingencyYen: 500000, taxRateBps: 1000};
  const val = (key, value) => ({[key]: {key, label: key, unit: key === 'shoot_days' ? '日' : '夜', value, reason: value == null ? '数えられません' : null}});
  const run = (lines, marks, now, base) => buildOutlook({lines, version, marks: effectiveMarks(marks), now, base});
  const mark = (driver, basis, extra = {}) => ({id: 1, category_code: 'C', line_no: 1, driver, basis, ...extra});
  // qty: 150,000 × 8 日 = 1,200,000（予算書は 1,050,000 → +150,000）
  const qty = run([line()], [mark('shoot_days', 'qty')], val('shoot_days', 8), null).rows[0];
  assert.deepEqual([qty.status, qty.projectedYen, qty.deltaYen, qty.nowQty, qty.baseQty], ['computed', 1200000, 150000, 8, 7], '想定量は数量（千分の一の整数）を日・点などの単位で見せる');
  // ratio: 1,050,000 × 8 ÷ 7 = 1,200,000
  const ratio = run([line()], [mark('shoot_days', 'ratio')], val('shoot_days', 8), val('shoot_days', 7)).rows[0];
  assert.deepEqual([ratio.status, ratio.projectedYen, ratio.deltaYen, ratio.baseQty], ['computed', 1200000, 150000, 7]);
  const reason = (lines, marks, now, base) => { const r = run(lines, marks, now, base).rows[0]; assert.equal(r.status, 'unknown'); assert.equal(r.projectedYen, null); assert.equal(r.deltaYen, null); return r.reason; };
  assert.match(reason([line()], [mark('shoot_days', 'ratio')], val('shoot_days', 8), val('shoot_days', 0)), /0のため/);
  assert.match(reason([line()], [mark('shoot_days', 'ratio')], val('shoot_days', 8), null), /基準稿が指定されていません/);
  assert.match(reason([line()], [mark('shoot_days', 'ratio')], val('shoot_days', 8), val('shoot_days', null)), /基準稿の.*数えられません/);
  assert.match(reason([line()], [mark('shoot_days', 'ratio')], val('shoot_days', null), val('shoot_days', 7)), /今の稿の.*数えられません/);
  assert.match(reason([line({unit: '式'})], [mark('shoot_days', 'qty')], val('shoot_days', 8), null), /単位（式）.*日/);
  assert.match(reason([line({unit: null})], [mark('shoot_days', 'qty')], val('shoot_days', 8), null), /単位が入っていない/);
  assert.match(reason([line({unitPriceYen: null})], [mark('shoot_days', 'qty')], val('shoot_days', 8), null), /単価が入っていない/);
  assert.match(reason([line({qtyMilli: null})], [mark('shoot_days', 'qty')], val('shoot_days', 8), null), /数量が入っていない/);

  // 予算書の額が「単価 × 数量」と合わない行（丸めた行）でも、台本が想定量のままなら差は0（額 100万・単価10万・想定8日）
  const rounded = run([line({amountExTaxYen: 1000000, unitPriceYen: 100000, qtyMilli: 8000})], [mark('shoot_days', 'qty')], val('shoot_days', 8), null);
  assert.deepEqual([rounded.rows[0].projectedYen, rounded.rows[0].deltaYen, rounded.totals.deltaYen, rounded.signal], [1000000, 0, 0, 'ok']);
  // 想定より1日増えれば、その行は単価の分だけ増える（額が合っていない行でも、増減は単価で決まる）
  const more = run([line({amountExTaxYen: 1000000, unitPriceYen: 100000, qtyMilli: 8000})], [mark('shoot_days', 'qty')], val('shoot_days', 9), null);
  assert.deepEqual([more.rows[0].projectedYen, more.rows[0].deltaYen], [1100000, 100000]);
  // 見込額が負になる行（額が単価×想定量よりずっと小さい）は数えない
  assert.match(reason([line({amountExTaxYen: 100, unitPriceYen: 100000, qtyMilli: 8000})], [mark('shoot_days', 'qty')], val('shoot_days', 0), null), /負になる/);
  // 額が大きすぎて整数で確かめられない行は、全体を止めず、その行だけ数えない
  assert.match(reason([line({amountExTaxYen: 1000000000000})], [mark('shoot_days', 'ratio')], val('shoot_days', 5000000), val('shoot_days', 1)), /金額が大きすぎ/);
});

test('FR-PROD-LPO-035 FR-PROD-LPO-036 1行の見込みの増減は±1兆円までで、超える行は数えず、総額の足し算が桁あふれして落ちることがない', () => {
  const version = {managementFeeYen: 0, contingencyYen: 0, taxRateBps: 1000};
  const row = (lineNo, amountExTaxYen) => ({categoryCode: 'C', lineNo, name: `行${lineNo}`, unitPriceYen: null, qtyMilli: null, unit: null, amountExTaxYen});
  const q = (value) => ({key: 'total_minutes', label: '総分', unit: '分', value, reason: null, partial: null});
  const run = (lines, nowMinutes, baseMinutes) => buildOutlook({lines, version,
    marks: effectiveMarks(lines.map((l) => ({id: l.lineNo, category_code: 'C', line_no: l.lineNo, driver: 'total_minutes', basis: 'ratio'}))), now: {total_minutes: q(nowMinutes)}, base: {total_minutes: q(baseMinutes)}});
  // 額1兆円の行が2本、基準1分→今5000分: 1行ごとの見込みは安全な整数に収まるが、和は安全な整数を超える。落とさず、2行とも数えない
  const huge = run([row(1, 1000000000000), row(2, 1000000000000)], 5000, 1);
  assert.deepEqual(huge.rows.map((r) => [r.status, r.deltaYen]), [['unknown', null], ['unknown', null]]);
  assert.match(huge.rows[0].reason, /見込額の差が大きすぎ/);
  assert.deepEqual([huge.totals.deltaYen, huge.totals.computedRows, huge.totals.unknownRows, huge.signal, huge.incomplete], [0, 0, 2, 'unknown', true]);
  // 境界: 増減がちょうど1兆円の行は数え、1円超える行は数えない（額5000億円 × 3倍 = +1兆円）
  const edge = run([row(1, 500000000000)], 3, 1);
  assert.deepEqual([edge.rows[0].status, edge.rows[0].deltaYen], ['computed', 1000000000000]);
  const over = run([row(1, 500000000001)], 3, 1);
  assert.deepEqual([over.rows[0].status, over.rows[0].deltaYen], ['unknown', null]);
  // 減る向きも同じ上限（絶対値）
  const shrink = run([row(1, 1000000000000)], 0, 1);
  assert.deepEqual([shrink.rows[0].status, shrink.rows[0].deltaYen], ['computed', -1000000000000]);
  // qty の行も同じ上限
  const qtyRow = {categoryCode: 'C', lineNo: 1, name: '行', unitPriceYen: 1000000000000, qtyMilli: 0, unit: '分', amountExTaxYen: 1000000000000};
  const qtyOver = buildOutlook({lines: [qtyRow], version, marks: effectiveMarks([{id: 1, category_code: 'C', line_no: 1, driver: 'total_minutes', basis: 'qty'}]), now: {total_minutes: q(2)}, base: null});
  assert.deepEqual([qtyOver.rows[0].status, qtyOver.rows[0].deltaYen], ['unknown', null]);
});

test('FR-PROD-LPO-039 尺・場所・昼夜が空のまま数えた量を使った行は、少なく数えている可能性として行・総計・紙の注記に残す', () => {
  const line = {categoryCode: 'C', lineNo: 1, name: '撮影部', unitPriceYen: null, qtyMilli: null, unit: null, amountExTaxYen: 1000000};
  const version = {managementFeeYen: 0, contingencyYen: 0, taxRateBps: 1000};
  const q = (value, partial = null) => ({key: 'total_minutes', label: '総分', unit: '分', value, reason: null, partial});
  const run = (now, base) => buildOutlook({lines: [line], version, marks: effectiveMarks([{id: 1, category_code: 'C', line_no: 1, driver: 'total_minutes', basis: 'ratio'}]), now: {total_minutes: now}, base: {total_minutes: base}});
  // 基準稿は 40分、今の稿は尺の空の場面があって 30分と数えた: 減って見えるが、注記が付く
  const partial = run(q(30, '尺の無い場面が1あります（0分として数えています）'), q(40));
  assert.deepEqual([partial.rows[0].projectedYen, partial.rows[0].deltaYen, partial.signal], [750000, -250000, 'ok']);
  assert.deepEqual(partial.rows[0].partial, ['今の稿: 尺の無い場面が1あります（0分として数えています）']);
  assert.deepEqual([partial.totals.partialRows, partial.partial, partial.incomplete], [1, true, false]);
  // 基準稿の側の欠けも注記に残る
  const basePartial = run(q(30), q(40, '尺の無い場面が2あります（0分として数えています）'));
  assert.deepEqual(basePartial.rows[0].partial, ['基準稿: 尺の無い場面が2あります（0分として数えています）']);
  // 欠けが無ければ注記は付かない
  const clean = run(q(30), q(40));
  assert.deepEqual([clean.rows[0].partial, clean.totals.partialRows, clean.partial], [null, 0, false]);
  // 紙の注記に出る
  const doc = printDocument({id: 1, createdAt: '2026-12-04 05:00:00', body: 'x', ideas: [], result: {work: {title: '架空'}, revision: {label: '稿', revisionNo: 2}, baseRevision: {label: '基準', revisionNo: 1}, budgetVersion: {versionNo: 1}, dayMinutes: 480,
    signal: partial.signal, incomplete: false, totals: partial.totals, categories: partial.categories, topRows: [], unknownList: [], markedRows: partial.rows.filter((r) => r.status !== 'fixed'), drivers: [], effects: {}}});
  assert.ok(doc.notes.some((note) => /尺の無い場面が1あります/.test(note) && /実際とずれている可能性/.test(note)), `紙の注記: ${doc.notes.join(' / ')}`);
});

test('FR-PROD-LPO-035 FR-PROD-LPO-036 FR-PROD-LPO-038 見通しは印の無い行を固定にし、数を出せない行を差に入れず件数と予算額を別に出し、信号を境界どおりに返し、差額の大きい行を並べる', () => {
  const ln = (categoryCode, lineNo, amount, extra = {}) => ({categoryCode, lineNo, name: `${categoryCode}${lineNo}`, unitPriceYen: null, qtyMilli: null, unit: null, amountExTaxYen: amount, ...extra});
  const lines = [ln('C', 1, 1000000), ln('C', 2, 400000), ln('E', 1, 600000), ln('E', 2, 250000), ln('K', 1, 90000)];
  const now = {shoot_days: {key: 'shoot_days', label: '撮影日数', unit: '日', value: 5, reason: null}, night_scenes: {key: 'night_scenes', label: '夜シーン数', unit: '夜', value: null, reason: '昼夜が無い'}};
  const base = {shoot_days: {value: 3, reason: null}, night_scenes: {value: 2, reason: null}};
  const marks = effectiveMarks([
    {id: 1, category_code: 'C', line_no: 1, driver: 'shoot_days', basis: 'ratio'}, {id: 2, category_code: 'C', line_no: 2, driver: 'shoot_days', basis: 'ratio'},
    {id: 3, category_code: 'E', line_no: 1, driver: 'night_scenes', basis: 'ratio'}, {id: 4, category_code: 'E', line_no: 2, driver: 'fixed', basis: null}]);
  const out = buildOutlook({lines, version: {managementFeeYen: 100000, contingencyYen: 1000000, taxRateBps: 1000}, marks, now, base});
  // C1: 1,000,000×5÷3=1,666,667（+666,667）、C2: 400,000×5÷3=666,667（+266,667）。E1 は夜シーンが数えられず対象外。E2 は固定、K1 は印なし
  assert.deepEqual(out.rows.map((r) => [r.categoryCode + r.lineNo, r.status, r.deltaYen]), [['C1', 'computed', 666667], ['C2', 'computed', 266667], ['E1', 'unknown', null], ['E2', 'fixed', 0], ['K1', 'fixed', 0]]);
  assert.deepEqual([out.totals.deltaYen, out.totals.unknownRows, out.totals.unknownBudgetYen, out.totals.computedRows, out.totals.markedRows], [933334, 1, 600000, 2, 3]);
  assert.equal(out.signal, 'within_contingency');
  assert.equal(out.incomplete, true, '数を出せない行があれば、どの信号にも印を付ける');
  assert.equal(out.totals.contingencyLeftYen, null, '数を出せない行があるときは予備費の残りを出さない');
  assert.deepEqual(out.categories.find((c) => c.code === 'E'), {code: 'E', name: '製作準備費', budgetYen: 850000, deltaYen: 0, markedRows: 1, unknownRows: 1, unknownBudgetYen: 600000});
  assert.equal(out.totals.budgetTotalExTaxYen, 1000000 + 400000 + 600000 + 250000 + 90000 + 100000 + 1000000);
  assert.equal(out.totals.projectedTotalExTaxYen, out.totals.budgetTotalExTaxYen + 933334);
  assert.deepEqual(out.topRows.map((r) => r.categoryCode + r.lineNo), ['C1', 'C2'], '増えた順');
  // 信号の境界
  assert.equal(signalOf({computedRows: 1, deltaYen: 0, contingencyYen: 500}), 'ok');
  assert.equal(signalOf({computedRows: 1, deltaYen: -10, contingencyYen: 500}), 'ok');
  assert.equal(signalOf({computedRows: 1, deltaYen: 1, contingencyYen: 500}), 'within_contingency');
  assert.equal(signalOf({computedRows: 1, deltaYen: 500, contingencyYen: 500}), 'within_contingency');
  assert.equal(signalOf({computedRows: 1, deltaYen: 501, contingencyYen: 500}), 'over');
  assert.equal(signalOf({computedRows: 0, deltaYen: 0, contingencyYen: 500}), 'unknown');
  // 印が1つも無い版は「前提が足りない」。数を出せた行が無くても同じ
  assert.equal(buildOutlook({lines, version: {managementFeeYen: 0, contingencyYen: 0, taxRateBps: 1000}, marks: effectiveMarks([]), now, base}).signal, 'unknown');
  assert.equal(out.totals.contingencyLeftYen, null);
  const clean = buildOutlook({lines: lines.slice(0, 2), version: {managementFeeYen: 0, contingencyYen: 1000000, taxRateBps: 1000}, marks, now, base});
  assert.deepEqual([clean.incomplete, clean.totals.contingencyLeftYen], [false, 1000000 - 933334]);
  // 最新の印・設定が有効（後の行が前の行を上書きし、設定は欄ごとに前の値を残す）
  assert.deepEqual(effectiveMarks([{id: 1, category_code: 'C', line_no: 1, driver: 'shoot_days', basis: 'ratio'}, {id: 2, category_code: 'C', line_no: 1, driver: 'fixed', basis: null}]).get('C\u00011'), {driver: 'fixed', basis: null});
  assert.deepEqual(effectiveSettings([{id: 1, base_revision_id: 5, day_minutes: null}, {id: 2, base_revision_id: null, day_minutes: 240}, {id: 3, base_revision_id: 7, day_minutes: null}]), {baseRevisionId: 7, dayMinutes: 240});
  assert.deepEqual(effectiveSettings([]), {baseRevisionId: null, dayMinutes: null});
});

test('FR-PROD-LPO-020 FR-PROD-LPO-021 FR-PROD-LPO-022 稿の差分は S# が同じ場面を同じ場面とみて、足された・消えた・変わった場面を出し、人が結んだ S# を使い、別の場面の疑いを候補に返す', () => {
  const r1 = rev(1, 1, [scene('1', {cast: ['A']}), scene('2', {location: '路地', synopsis: '追う', cast: ['A', 'B'], estimatedMinutes: 5}), scene('3', {location: '公園', synopsis: '別れ'}), scene('9')]);
  const r2 = rev(2, 2, [scene('1', {cast: ['A', 'C']}), scene('2', {location: '倉庫', synopsis: '隠れる', cast: ['A', 'B'], estimatedMinutes: 5}), scene('10', {location: '公園', synopsis: '別れ'}), scene('4', {location: '駅'})]);
  const diff = diffRevisions({revisions: [r1, r2], matches: [], fromId: 1, toId: 2});
  assert.deepEqual(diff.added.map((s) => s.sceneNo), ['10', '4'], '結びが無ければ S#10 は新しい場面');
  assert.deepEqual(diff.removed.map((s) => s.sceneNo), ['3', '9']);
  const s1 = diff.changed.find((c) => c.sceneNo === '1');
  assert.deepEqual(s1.changes.map((c) => [c.field, c.castAdded, c.castRemoved]), [['cast', ['C'], []]]);
  const s2 = diff.changed.find((c) => c.sceneNo === '2');
  assert.equal(s2.suspected, true, '場所もあらすじも違う');
  assert.deepEqual(s2.changes.map((c) => c.field), ['location', 'synopsis']);
  assert.equal(diff.unchanged, 0);
  assert.deepEqual(diff.candidates, {to: ['2', '10', '4'], from: ['2', '3', '9']});
  // S#10 を前の稿の S#3 に結ぶと、足された・消えた場面から外れ、番号だけ変わった場面になる
  const matches = [{id: 1, revision_id: 2, scene_no: '10', kind: 'same', prev_revision_id: 1, prev_scene_no: '3'}];
  const matched = diffRevisions({revisions: [r1, r2], matches, fromId: 1, toId: 2});
  assert.deepEqual(matched.added.map((s) => s.sceneNo), ['4']);
  assert.deepEqual(matched.removed.map((s) => s.sceneNo), ['9']);
  assert.deepEqual(matched.changed.find((c) => c.sceneNo === '10'), {sceneNo: '10', fromSceneNo: '3', renumbered: true, suspected: false, changes: []});
  // 結びは追記だけで、最新が有効（S#2 を「新しい場面」と決めると、S#2 は足された場面と消えた場面になる）
  const decided = diffRevisions({revisions: [r1, r2], matches: [...matches, {id: 2, revision_id: 2, scene_no: '2', kind: 'new', prev_revision_id: null, prev_scene_no: null}], fromId: 1, toId: 2});
  assert.deepEqual(decided.added.map((s) => s.sceneNo), ['2', '4']);
  assert.deepEqual(decided.removed.map((s) => s.sceneNo), ['2', '9']);
  assert.equal(effectiveMatches([{id: 1, revision_id: 2, scene_no: '2', kind: 'new'}, {id: 3, revision_id: 2, scene_no: '2', kind: 'same', prev_revision_id: 1, prev_scene_no: '2'}]).get('2\u00012').kind, 'same');
  // 同じ前の場面へ2つの場面を結ぶと、登場順の先の場面だけが受け継ぐ
  const twice = lineageMap([r1, rev(2, 2, [scene('5'), scene('6')])], [{id: 1, revision_id: 2, scene_no: '5', kind: 'same', prev_revision_id: 1, prev_scene_no: '1'}, {id: 2, revision_id: 2, scene_no: '6', kind: 'same', prev_revision_id: 1, prev_scene_no: '1'}]);
  assert.equal(twice.conflicts.length, 1);
  assert.equal(twice.byRevision.get(2).get('5'), twice.byRevision.get(1).get('1'));
  assert.notEqual(twice.byRevision.get(2).get('6'), twice.byRevision.get(1).get('1'));
  assert.throws(() => diffRevisions({revisions: [r1, r2], matches: [], fromId: 2, toId: 1}), /順で指定/);
  // 3つ目の稿との比べは、間の稿の結びをたどる（稿1の S#3 → 稿2の S#10 → 稿3の S#11）
  const r3 = rev(3, 3, [scene('1'), scene('11', {location: '公園', synopsis: '別れ'})]);
  const across = diffRevisions({revisions: [r1, r2, r3], matches: [...matches, {id: 5, revision_id: 3, scene_no: '11', kind: 'same', prev_revision_id: 2, prev_scene_no: '10'}], fromId: 1, toId: 3});
  assert.equal(across.changed.find((c) => c.sceneNo === '11').fromSceneNo, '3');
  assert.equal(across.adjacent, false);
  // 駆動量ごとに効いた場面の S#（FR-PROD-LPO-038）
  const effects = driverEffects(diff);
  assert.deepEqual(effects.scene_count, {added: ['10', '4'], removed: ['3', '9'], changed: []});
  assert.deepEqual(effects.total_minutes.changed, []);
  assert.deepEqual(effects.location_count.changed, ['2']);
  assert.deepEqual(effects.cast_count.changed, ['1']);
});

test('FR-PROD-LPO-010 FR-PROD-LPO-011 FR-PROD-LPO-013 ロケ香盤は1シーン1行に出演・小道具・撮影日を並べ、小道具のシーンの文字を稿の S# に結び、指す先の無い品目・読めない品目を別に出し、役ごとの出演状況を返す', () => {
  assert.deepEqual(parseSceneRefs('#31・#32'), [{kind: 'single', key: '31'}, {kind: 'single', key: '32'}]);
  assert.deepEqual(parseSceneRefs('#18〜#22'), [{kind: 'range', lo: 18, hi: 22}]);
  assert.deepEqual(parseSceneRefs('#6Fla'), [{kind: 'single', key: '6FLA'}]);
  assert.deepEqual(parseSceneRefs('全編'), []);
  assert.deepEqual(parseSceneRefs(null), []);
  // 書き方のゆれ: S 付き・S# 付き・全角・範囲記号の前後の空白と記号の種類
  assert.deepEqual(parseSceneRefs('S12・S#13・ｓ14'), [{kind: 'single', key: '12'}, {kind: 'single', key: '13'}, {kind: 'single', key: '14'}]);
  assert.deepEqual(parseSceneRefs('#１２〜#１４'), [{kind: 'range', lo: 12, hi: 14}]);
  for (const sep of ['〜', '~', '-', '–', '—', 'ー', '−']) assert.deepEqual(parseSceneRefs(`12 ${sep} 14`), [{kind: 'range', lo: 12, hi: 14}], `範囲の記号 ${sep}`);
  assert.deepEqual(parseSceneRefs('12 〜 14・20'), [{kind: 'range', lo: 12, hi: 14}, {kind: 'single', key: '20'}], '空白で3つに割らない');
  // 後ろの数が前以下の「12-1」は範囲ではなく枝番の S#
  assert.deepEqual(parseSceneRefs('#12-1'), [{kind: 'single', key: '12-1'}]);
  assert.deepEqual(parseSceneRefs('12-12'), [{kind: 'single', key: '12-12'}]);
  for (const sep of ['‐', '‑']) assert.deepEqual(parseSceneRefs(`12${sep}14`), [{kind: 'range', lo: 12, hi: 14}], `ハイフンの類 U+${sep.codePointAt(0).toString(16)}`);
  const scenes = [scene('6', {cast: ['花']}, 1), scene('6Fla', {cast: ['花', '空']}, 2), scene('18', {}, 3), scene('20', {}, 4), scene('31', {cast: ['空']}, 5)];
  const prop = (id, sceneLabel, extra = {}) => ({id, name: `品${id}`, kind: 'hand', state: 'ready', quantity: null, sceneLabel, ...extra});
  // 稿の側が「S12」「#12」と書かれていても、小道具の「12」「#12」と結べる
  const sceneSide = linkProps([prop(1, '12'), prop(2, '#12'), prop(3, 'S12')], [scene('S12', {}, 1)]);
  assert.deepEqual(sceneSide.map((p) => [p.status, p.sceneNos]), [['ok', ['S12']], ['ok', ['S12']], ['ok', ['S12']]], '稿の S# が S12 でも結ぶ');
  assert.deepEqual(linkProps([prop(1, '#12')], [scene('#12', {}, 1)]).map((p) => p.status), ['ok'], '稿の S# が #12 でも結ぶ');
  const withS = linkProps([prop(1, 'S12'), prop(2, 'S#12'), prop(3, '#012')], [scene('12', {}, 1)]);
  assert.deepEqual(withS.map((p) => [p.status, p.sceneNos]), [['ok', ['12']], ['ok', ['12']], ['ok', ['12']]], '小道具の S12・S#12・#012 は稿の 12 に結ぶ');
  const linked = linkProps([prop(1, '#31・#99'), prop(2, '#18〜#22'), prop(3, '#6Fla'), prop(4, '#77'), prop(5, null), prop(6, '#31', {state: 'unneeded'}), prop(7, '#6')], scenes);
  assert.deepEqual(linked.map((p) => [p.id, p.status, p.sceneNos]), [[1, 'ok', ['31']], [2, 'ok', ['18', '20']], [3, 'ok', ['6Fla']], [4, 'dangling', []], [5, 'unknown', []], [6, 'ok', ['31']], [7, 'ok', ['6']]]);
  const castContext = {workId: 1, characters: [{key: 'role:hana', name: '花'}, {key: 'role:sora', name: '空'}], links: [{workId: 1, characterKey: 'role:hana', castId: 11}],
    castNames: new Map([[11, '架空 花子']]), castNameOf: (role) => (role === '花' ? '架空 花子' : null), today: '2026-12-01',
    ngDays: [{id: 1, castId: 11, date: '2026-12-10', certainty: 'firm', certaintyLabel: '確定', timeBandLabel: '終日', timeBand: 'all_day', timeFrom: null, timeTo: null}]};
  const dateRows = [{sceneNo: '6', dayId: 801, date: '2026-12-10'}, {sceneNo: '31', dayId: 802, date: '2026-12-12'}];
  const estimate = estimateShootingDays({scenes, dayMinutes: 20});
  const sheet = buildSheet({scenes, linked, dateRows, castContext, estimate});
  assert.deepEqual(sheet.rows.map((r) => r.sceneNo), ['6', '6Fla', '18', '20', '31'], '登場順');
  assert.deepEqual(sheet.rows[0].cast, [{role: '花', castName: '架空 花子'}]);
  assert.deepEqual(sheet.rows[4].props.items.map((p) => p.name), ['品1'], '不要の品目は数えない');
  assert.deepEqual([sheet.rows[0].props.count, sheet.rows[2].props.count], [1, 1]);
  assert.deepEqual(sheet.rows[0].shootDates, ['2026-12-10']);
  assert.deepEqual(sheet.rows[1].shootDates, [], '割り当てが無ければ空（推測で埋めない）');
  assert.deepEqual(sheet.propsDangling.map((p) => p.name), ['品4']);
  assert.deepEqual(sheet.propsUnknown.map((p) => p.name), ['品5']);
  assert.equal(sheet.propsUnneeded, 1);
  const hana = sheet.castStatus.find((c) => c.role === '花');
  assert.deepEqual([hana.sceneCount, hana.scheduledDays, hana.unassignedScenes, hana.daysSource, hana.days, hana.castName], [2, 1, 1, 'schedule', 1, '架空 花子']);
  assert.deepEqual(hana.ngOverlaps.map((o) => [o.date, o.certainty, o.sceneNos]), [['2026-12-10', 'firm', ['6']]]);
  const sora = sheet.castStatus.find((c) => c.role === '空');
  assert.deepEqual([sora.sceneCount, sora.scheduledDays, sora.daysSource, sora.castName, sora.ngOverlaps], [2, 1, 'schedule', null, []]);
  assert.equal(Object.keys(hana).some((k) => /fee|gallery|phone|email/i.test(k)), false, 'ギャラ・連絡先の項目を出さない');
  // 割り当てが1つも無い役は案の日数を出し、出どころを案にする
  const noDates = buildSheet({scenes, linked, dateRows: [], castContext, estimate}).castStatus.find((c) => c.role === '花');
  assert.deepEqual([noDates.daysSource, noDates.scheduledDays, noDates.days], ['estimate', 0, noDates.estimatedDays]);
  // 今日より前の NG 日は重なりに数えない
  const past = buildSheet({scenes, linked, dateRows, castContext: {...castContext, today: '2026-12-11'}, estimate}).castStatus.find((c) => c.role === '花');
  assert.deepEqual(past.ngOverlaps, []);
});

test('FR-PROD-LPO-042 FR-PROD-LPO-044 進言は工夫の案ごとに作品の中身に触れるかの真偽を必須にし、印刷用の書式に結論・工夫の案・数えていない行の注記を載せる', () => {
  const ok = normalizeAdviceInput({budgetVersionNo: 3, revisionNo: 2, ideas: [{text: '夜シーンを1日にまとめる', touchesContent: false}, {text: 'S#10 を削る', touchesContent: true}], body: '予備費の範囲です'});
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.advice.ideas.map((i) => i.touchesContent), [false, true]);
  const wheres = (raw) => normalizeAdviceInput({budgetVersionNo: 1, revisionNo: 1, ...raw}).problems.map((p) => p.where);
  assert.deepEqual(wheres({ideas: [{text: '案'}]}), ['ideas[0].touchesContent'], '真偽の未選択');
  assert.deepEqual(wheres({ideas: [{text: '案', touchesContent: 'no'}]}), ['ideas[0].touchesContent']);
  assert.deepEqual(wheres({ideas: [{text: ' ', touchesContent: true}]}), ['ideas[0].text']);
  assert.deepEqual(wheres({ideas: []}), ['ideas'], '案も本文も無い');
  assert.deepEqual(wheres({body: '本文だけ'}), [], '本文だけでもよい');
  assert.deepEqual(wheres({body: 'x', extra: 1}), ['extra']);
  assert.deepEqual(normalizeAdviceInput({revisionNo: 1, body: 'x'}).problems.map((p) => p.where), ['budgetVersionNo']);
  const result = {
    work: {id: 1, title: '架空の映画'}, revision: {label: '第2稿', revisionNo: 2}, baseRevision: {label: '決定稿', revisionNo: 1}, budgetVersion: {versionNo: 3, title: '3版'}, dayMinutes: 240,
    signal: 'within_contingency', incomplete: true, totals: {deltaYen: 933334, contingencyYen: 1000000, contingencyLeftYen: null, unknownRows: 1, unknownBudgetYen: 600000},
    topRows: [{categoryCode: 'C', name: '撮影部', driverLabel: '撮影日数（案）', baseQty: 3, nowQty: 5, unit: '日', deltaYen: 666667}],
    drivers: [{label: '撮影日数（案）', unit: '日', baseQty: 3, nowQty: 5, deltaQty: 2}, {label: '夜シーン数', unit: '夜', baseQty: null, nowQty: null, deltaQty: null}]};
  const doc = printDocument({id: 1, createdAt: '2026-12-04 05:00:00', authorName: '架空 進', body: '予備費の範囲です', ideas: ok.advice.ideas, result});
  assert.deepEqual(doc.headline, {signal: 'within_contingency', signalLabel: '予備費の範囲', incomplete: true, deltaText: '+933,334円', contingencyText: '1,000,000円', contingencyLeftText: '—'});
  assert.deepEqual(doc.ideas.map((i) => [i.no, i.touchesLabel]), [[1, '作品の中身に触れない'], [2, '作品の中身に触れる']]);
  assert.ok(doc.notes.some((n) => n.includes('1行') && n.includes('600,000円')), '数えていない行の件数と予算額');
  assert.equal(doc.fixedOn, '2026-12-04');
  assert.deepEqual(doc.drivers[1], {label: '夜シーン数', baseText: '—', nowText: '—', deltaText: '—'});
  assert.deepEqual(doc.topRows[0], {category: 'C', name: '撮影部', driverLabel: '撮影日数（案）', quantity: '3→5日', deltaText: '+666,667円'});
  // 前提が足りないときは差額を出さず、注記に理由を書く
  const unknown = printDocument({id: 1, createdAt: '2026-12-04 05:00:00', body: 'x', ideas: [], result: {...result, signal: 'unknown', dayMinutes: null, baseRevision: null}});
  assert.equal(unknown.headline.deltaText, '—');
  assert.equal(unknown.notes.filter((n) => /1日の撮影分|基準稿|言えません/.test(n)).length, 3);
  assert.throws(() => printDocument({result: null}), /結果が無い/);
  assert.deepEqual(driverChanges({scene_count: {key: 'scene_count', label: 'シーン数', unit: '場面', value: 5, reason: null, partial: null}, ...Object.fromEntries(DRIVER_KEYS.slice(1).map((k) => [k, {key: k, label: k, unit: '', value: null, reason: 'x', partial: null}]))}, null)[0].deltaQty, null);
});

test('FR-PROD-LPO-022 結びを足すと、いま別の場面が受け継いでいる前の場面を奪うときだけ、奪われる S# を返し、空いた前の場面や新しい場面との結びは何も返さない', () => {
  const r1 = rev(1, 1, [scene('1'), scene('2'), scene('3')]);
  const r2 = rev(2, 2, [scene('1'), scene('2'), scene('4')]);
  const next = (sceneNo, prevSceneNo) => ({id: 100, revision_id: 2, scene_no: sceneNo, kind: prevSceneNo == null ? 'new' : 'same', prev_revision_id: prevSceneNo == null ? null : 1, prev_scene_no: prevSceneNo});
  assert.deepEqual(matchDisplaces({revisions: [r1, r2], matches: [], next: next('4', '1')}), ['1'], 'S#1 が受け継いでいる前の S#1 を、S#4 が奪う');
  assert.deepEqual(matchDisplaces({revisions: [r1, r2], matches: [], next: next('4', '3')}), [], '消えた S#3 は誰も受け継いでいない');
  assert.deepEqual(matchDisplaces({revisions: [r1, r2], matches: [], next: next('4', null)}), [], '新しい場面と決めるだけ');
  assert.deepEqual(matchDisplaces({revisions: [r1, r2], matches: [], next: next('1', '1')}), [], '同じ S# どうしを結び直すだけ');
  // 先に S#1 を新しい場面と決めておけば、S#4 は前の S#1 に結べる
  const freed = [{id: 1, revision_id: 2, scene_no: '1', kind: 'new', prev_revision_id: null, prev_scene_no: null}];
  assert.deepEqual(matchDisplaces({revisions: [r1, r2], matches: freed, next: next('4', '1')}), []);
  // 2つの場面が同じ前の場面へ結ばれた重なりも返す
  const taken = [{id: 1, revision_id: 2, scene_no: '4', kind: 'same', prev_revision_id: 1, prev_scene_no: '3'}];
  assert.deepEqual(matchDisplaces({revisions: [r1, r2], matches: taken, next: next('2', '3')}), ['4'], '登場順の先の S#2 が前の S#3 を受け継ぐので、先に結んでいた S#4 の結びが重なる');
});

test('FR-PROD-LPO-043 進言の入力は、工夫の案20件・1件300文字・本文4000文字までで、ちょうどは受け、1つ超えると場所つきで断る', () => {
  const wheres = (raw) => normalizeAdviceInput({budgetVersionNo: 1, revisionNo: 1, ...raw}).problems.map((p) => p.where);
  const idea = (text = '案') => ({text, touchesContent: false});
  assert.equal(MAX_IDEAS, 20);
  assert.deepEqual(wheres({ideas: Array.from({length: 20}, () => idea())}), [], '20件はちょうど受ける');
  const tooMany = normalizeAdviceInput({budgetVersionNo: 1, revisionNo: 1, ideas: Array.from({length: 21}, () => idea())});
  assert.deepEqual(tooMany.problems.map((p) => [p.where, /20までに/.test(p.message)]), [['ideas', true]], '21件は断る（「どちらかを入れて」を重ねて言わない）');
  assert.deepEqual(wheres({ideas: 'あ'}), ['ideas'], '配列でない案は、その断りだけ');
  assert.deepEqual(wheres({}), ['ideas'], '案も本文も無ければ「どちらかを」と断る');
  assert.deepEqual(wheres({ideas: [], body: '  '}), ['ideas'], '空の配列と空白の本文も、無いのと同じ');
  assert.deepEqual(wheres({ideas: [], body: '本文'}), [], '案が無くても本文があれば受ける');
  assert.deepEqual(wheres({ideas: [idea('あ'.repeat(300))]}), [], '300文字はちょうど受ける');
  assert.deepEqual(wheres({ideas: [idea('あ'.repeat(301))]}), ['ideas[0].text'], '301文字は断る');
  assert.deepEqual(wheres({body: 'あ'.repeat(4000)}), [], '4000文字はちょうど受ける');
  assert.deepEqual(wheres({body: 'あ'.repeat(4001)}), ['body'], '4001文字は断る');
});

test('FR-PROD-LPO-041 FR-PROD-LPO-043 進言に固定する結果は、バイト数と総額の差に上限があり、一覧の行は結果の全部を持たず稿・案の数だけを返す', () => {
  const base = {work: {id: 1, title: '架空'}, revision: {label: '稿', revisionNo: 2}, baseRevision: null, budgetVersion: {versionNo: 1}, dayMinutes: 480, drivers: [], effects: {}};
  const outlook = (extra = {}, rows = []) => ({signal: 'ok', incomplete: false, totals: {deltaYen: 0}, categories: [], topRows: [], unknownList: [], rows, ...extra});
  assert.equal(snapshotResult({...base, outlook: outlook()}).signal, 'ok');
  // 総額の差はちょうど ±1兆円まで固定でき、超えたら固定しない（桁あふれの数を紙と DB に残さない）
  assert.equal(snapshotResult({...base, outlook: outlook({totals: {deltaYen: MAX_DELTA_YEN}})}).totals.deltaYen, MAX_DELTA_YEN);
  assert.equal(snapshotResult({...base, outlook: outlook({totals: {deltaYen: -MAX_DELTA_YEN}})}).totals.deltaYen, -MAX_DELTA_YEN);
  assert.throws(() => snapshotResult({...base, outlook: outlook({totals: {deltaYen: MAX_DELTA_YEN + 1}})}), /大きすぎ/);
  assert.throws(() => snapshotResult({...base, outlook: outlook({totals: {deltaYen: -MAX_DELTA_YEN - 1}})}), /大きすぎ/);
  // 結果の大きさは文字数でなくバイト数で見る（日本語は1文字3バイト。4万文字は12万バイトを超える）
  // ちょうど上限のバイト数は固定でき、1バイト超えたら断る（ASCII の1文字ずつで調整する）
  const bytesOf = (name) => new TextEncoder().encode(JSON.stringify(snapshotResult({...base, outlook: outlook({}, [{status: 'computed', name, deltaYen: 0}])}))).length;
  const pad = MAX_RESULT_BYTES - bytesOf('');
  assert.equal(bytesOf('a'.repeat(pad)), MAX_RESULT_BYTES, 'ちょうど上限');
  assert.throws(() => bytesOf('a'.repeat(pad + 1)), (error) => error instanceof SnapshotLimitError && /大きすぎ/.test(error.message), '1バイト超える');
  assert.throws(() => snapshotResult({...base, outlook: outlook({totals: {deltaYen: MAX_DELTA_YEN + 1}})}), SnapshotLimitError);
  const wide = (chars) => outlook({}, [{status: 'computed', name: 'あ'.repeat(chars), deltaYen: 0}]);
  assert.throws(() => snapshotResult({...base, outlook: wide(Math.ceil(MAX_RESULT_BYTES / 3) + 100)}), /大きすぎ/);
  assert.equal(snapshotResult({...base, outlook: wide(1000)}).markedRows.length, 1);
  // 一覧の1行: 予算書を読めない人には、いつ誰が出したかだけ
  const row = {id: 7, work_id: 3, revision_id: 12, created_at: '2026-12-04 05:00:00', signal: 'within_contingency', incomplete: 1, delta_yen: 933334,
    ideas_json: JSON.stringify([{text: 'a', touchesContent: false}, {text: 'b', touchesContent: true}]), revision_no: 2, revision_label: '決定稿', result_json: '{"big":1}'};
  assert.deepEqual(adviceListView(row, {showResult: false, authorName: '架空 進'}), {id: 7, workId: 3, revisionId: 12, createdAt: '2026-12-04 05:00:00', authorName: '架空 進'});
  const shown = adviceListView(row, {showResult: true, authorName: '架空 進'});
  assert.deepEqual([shown.revisionNo, shown.revisionLabel, shown.signal, shown.signalLabel, shown.incomplete, shown.deltaYen, shown.ideaCount, shown.touchesContent],
    [2, '決定稿', 'within_contingency', '予備費の範囲', true, 933334, 2, true]);
  assert.equal('result' in shown, false, '一覧に結果の全部は載せない');
  assert.equal(adviceListView({...row, ideas_json: '[]', revision_no: null, revision_label: null, delta_yen: null}, {showResult: true}).touchesContent, false, '案が無ければ触れない');
  assert.equal(adviceListView({...row, ideas_json: '壊れた', revision_no: null}, {showResult: true}).ideaCount, 0, '読めない案は0件');
});
