// ロケ香盤の画面が使う純関数（src/production/line-producer/line-producer-view-model.mjs）の試験。要件 FR-PROD-LPO-050・051。
// 画面の部品（jsx）から切り離した計算だけを、DB も画面も使わずに確かめる。期待値は要件と画面の決まりから持ってくる。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_FILE_BYTES, MAX_IDEAS, adviceDraft, blankIdea, contingencyUse, draftKey, groupUnknown, markChanges, monthDay, openPropCount,
  percentOf, problemRows, readDayMinutesInput, readRevisionText, sceneCountWarning, sceneMarks, sheetCounts, signedQty, signedYenText, slashDate, visibleRows, yenText,
} from '../src/production/line-producer/line-producer-view-model.mjs';

// ---- 稿のファイル ----
test('FR-PROD-LPO-051 稿のファイルの上限は、受け口の本文の上限（共通の512000バイト）と同じで、これを超えるファイルは送る前に断る', () => {
  assert.equal(MAX_FILE_BYTES, 512000, 'サーバーの共通の上限（app.mjs）より大きいと、画面は通してサーバーが413で断る');
});

test('FR-PROD-LPO-051 稿のファイルは、空・JSON でない・オブジェクトでない場合に、直し方のわかる文で断り、読めたときだけ本文を返す', () => {
  assert.deepEqual(readRevisionText('  \n '), {ok: false, message: 'ファイルが空です。台本の稿の JSON ファイルを選んでください'});
  assert.equal(readRevisionText(undefined).ok, false);
  assert.match(readRevisionText('{label:').message, /^JSON として読めません/);
  for (const text of ['[1,2]', 'null', '"稿"', '12']) {
    const result = readRevisionText(text);
    assert.equal(result.ok, false, text);
    assert.match(result.message, /^稿の形（label と scenes を持つオブジェクト）ではありません/);
  }
  const body = {label: '決定稿', scenes: [{sceneNo: '1'}]};
  assert.deepEqual(readRevisionText(JSON.stringify(body)), {ok: true, body});
  // 先頭の BOM（Windows のメモ帳で保存した UTF-8）があっても読める
  assert.deepEqual(readRevisionText(`﻿${JSON.stringify(body)}`), {ok: true, body});
});

test('FR-PROD-LPO-051 検査の誤りは、場所と内容の行にし、形が違えば空にする', () => {
  const error = {details: {problems: [{where: 'scenes[2].location', message: '場所が長すぎます'}, {message: 'label が要ります'}, {where: 'cast', message: 5}]}};
  assert.deepEqual(problemRows(error), [
    {column: 'scenes[2].location', message: '場所が長すぎます'},
    {column: null, message: 'label が要ります'},
    {column: 'cast', message: '5'},
  ]);
  assert.deepEqual(problemRows({details: {}}), []);
  assert.deepEqual(problemRows(null), []);
  assert.deepEqual(problemRows(new Error('x')), []);
});

// ---- 表示の形 ----
test('FR-PROD-LPO-050 金額・増減・日付は、整数をそのまま桁区切りと符号つきで出し、無い値は「—」にする', () => {
  assert.equal(yenText(1234567), '1,234,567');
  assert.equal(yenText(-1500), '−1,500');
  assert.equal(yenText(null), '—');
  assert.equal(signedYenText(179704), '+179,704');
  assert.equal(signedYenText(-3000), '−3,000');
  assert.equal(signedYenText(0), '±0');
  assert.equal(signedYenText(undefined), '—');
  assert.equal(signedQty(2), '+2');
  assert.equal(signedQty(-1), '−1');
  assert.equal(signedQty(0), '±0');
  assert.equal(monthDay('2026-12-04'), '12/4');
  assert.equal(monthDay(null), '—');
  assert.equal(slashDate('2026-12-04T09:10:00Z'), '2026/12/04');
  assert.equal(slashDate(null), '');
});

// ---- 一覧 ----
const row = (sceneNo, ord, over = {}) => ({sceneNo, ord, dayNight: 'D', location: '丘', cast: [], shootDates: [], estimatedMinutes: 10, ...over});
const SAMPLE = [
  row('10', 3, {dayNight: 'N', shootDates: ['2026-12-12'], cast: [{role: '主人公'}]}),
  row('2', 1, {shootDates: ['2026-12-14'], cast: [{role: '刑事'}]}),
  row('10A', 4, {dayNight: 'DN', location: '駅', shootDates: ['2026-12-12']}),
  row('1', 0, {shootDates: [], location: null, estimatedMinutes: null}),
  row('3', 2, {dayNight: 'N', shootDates: ['2026-12-11'], cast: [{role: '主人公'}, {role: '刑事'}]}),
];

test('FR-PROD-LPO-050 一覧の並びは、S# 順なら数の大小（2 が 10 より前、10 の次が 10A）、撮影日順なら日付の早い順で日の無い場面を最後にする', () => {
  const nos = (filters) => visibleRows(SAMPLE, {dayNight: '', role: '', marked: false, ...filters}, new Map()).map((r) => r.sceneNo);
  assert.deepEqual(nos({sort: 'no'}), ['1', '2', '3', '10', '10A']);
  assert.deepEqual(nos({sort: 'day'}), ['3', '10', '10A', '2', '1']);
  // 元の並びは変えない
  assert.deepEqual(SAMPLE.map((r) => r.sceneNo), ['10', '2', '10A', '1', '3']);
});

test('FR-PROD-LPO-050 一覧の絞り込みは、昼夜・役・改稿の印を重ねて効かせる', () => {
  const marks = new Map([['3', {kind: 'added'}], ['2', {kind: 'changed'}]]);
  const nos = (filters) => visibleRows(SAMPLE, {sort: 'no', dayNight: '', role: '', marked: false, ...filters}, marks).map((r) => r.sceneNo);
  assert.deepEqual(nos({dayNight: 'N'}), ['3', '10']);
  assert.deepEqual(nos({dayNight: 'DN'}), ['10A']);
  assert.deepEqual(nos({role: '刑事'}), ['2', '3']);
  assert.deepEqual(nos({marked: true}), ['2', '3']);
  assert.deepEqual(nos({dayNight: 'N', role: '刑事', marked: true}), ['3']);
  assert.deepEqual(nos({role: '誰もいない役'}), []);
});

test('FR-PROD-LPO-050 稿の数は、シーン数・尺の合計・夜（夜と昼夜）・ロケ地の種類・尺の無い場面を数え、尺の無い場面は0分として足さない', () => {
  assert.deepEqual(sheetCounts(SAMPLE), {scenes: 5, minutes: 40, nights: 3, locations: 2, withoutMinutes: 1});
  assert.deepEqual(sheetCounts([]), {scenes: 0, minutes: 0, nights: 0, locations: 0, withoutMinutes: 0});
});

test('FR-PROD-LPO-050 稿の差分は、今の稿の S# に追加・変更の印を付け、変更の前の場所と昼夜を持たせ、消えた場面はそのまま返す', () => {
  const diff = {
    added: [{sceneNo: '121'}],
    removed: [{sceneNo: '7', location: '駅'}],
    changed: [
      {sceneNo: '5', renumbered: false, fromSceneNo: '5', suspected: false, changes: [{field: 'location', from: '丘', to: '森'}, {field: 'dayNight', from: 'D', to: 'N'}, {field: 'cast'}]},
      {sceneNo: '9', renumbered: true, fromSceneNo: '8', suspected: true, changes: []},
    ],
  };
  const {marks, removed} = sceneMarks(diff);
  assert.deepEqual([...marks.keys()].sort(), ['121', '5', '9']);
  assert.equal(marks.get('121').kind, 'added');
  assert.deepEqual(marks.get('5').was, {location: '丘', dayNight: 'D'});
  assert.equal(marks.get('9').renumbered, true);
  assert.equal(marks.get('9').fromSceneNo, '8');
  assert.equal(marks.get('9').suspected, true);
  assert.deepEqual(removed, [{sceneNo: '7', location: '駅'}]);
  const none = sceneMarks(null);
  assert.equal(none.marks.size, 0);
  assert.deepEqual(none.removed, []);
});

test('FR-PROD-LPO-050 小道具の未手配は、未割当と手配中の数を足す', () => {
  assert.equal(openPropCount({byState: {unassigned: 3, arranging: 4, ready: 10}}), 7);
  assert.equal(openPropCount({byState: {ready: 10}}), 0);
  assert.equal(openPropCount({}), 0);
});

// ---- 見通し ----
test('FR-PROD-LPO-050 数を出せなかった行は、理由ごとに初めて出た順でまとめる', () => {
  const groups = groupUnknown([{name: 'a', reason: '基準稿が未指定'}, {name: 'b', reason: '量が0'}, {name: 'c', reason: '基準稿が未指定'}]);
  assert.deepEqual(groups.map((g) => [g.reason, g.rows.map((r) => r.name)]), [['基準稿が未指定', ['a', 'c']], ['量が0', ['b']]]);
  assert.deepEqual(groupUnknown(undefined), []);
});

test('FR-PROD-LPO-050 予備費の使い方は、増える額を0〜100%のメーターにし、超えた額と、数えられない行が残るかを返す', () => {
  assert.deepEqual(contingencyUse({deltaYen: 150000, contingencyYen: 300000, contingencyLeftYen: 150000, unknownRows: 0}), {percent: 50, over: false, overYen: 0, leftYen: 150000, unknown: false});
  // ちょうど予備費と同額は超えない
  assert.equal(contingencyUse({deltaYen: 300000, contingencyYen: 300000, contingencyLeftYen: 0, unknownRows: 0}).over, false);
  // 1円超えると超える。メーターは100で止まる
  const over = contingencyUse({deltaYen: 300001, contingencyYen: 300000, contingencyLeftYen: -1, unknownRows: 2});
  assert.deepEqual([over.percent, over.over, over.overYen, over.unknown], [100, true, 1, true]);
  // 差が減る（負）なら使わない
  assert.deepEqual([contingencyUse({deltaYen: -5000, contingencyYen: 300000, contingencyLeftYen: 300000, unknownRows: 0}).percent, contingencyUse({deltaYen: -5000, contingencyYen: 300000, contingencyLeftYen: 300000, unknownRows: 0}).over], [0, false]);
  // 予備費が無い（0）作品は、増えた時点で超える
  const none = contingencyUse({deltaYen: 1, contingencyYen: 0, contingencyLeftYen: 0, unknownRows: 0});
  assert.deepEqual([none.percent, none.over, none.overYen], [100, true, 1]);
  assert.equal(contingencyUse({deltaYen: 0, contingencyYen: 0, contingencyLeftYen: 0, unknownRows: 0}).percent, 0);
});

// ---- 予算書の行の印 ----
test('FR-PROD-LPO-031 画面で直した行のうち、いまの印と違う行だけを送り、駆動量を選んで比べ方が空の行は送らずに知らせ、「固定」は印を外す', () => {
  const marks = [{categoryCode: 'D', lineNo: 1, driver: 'shoot_days', basis: 'ratio'}, {categoryCode: 'H', lineNo: 2, driver: 'props_count', basis: 'qty'}];
  const drafts = {
    [draftKey('D', 1)]: {driver: 'shoot_days', basis: 'ratio'},   // 同じ → 送らない
    [draftKey('H', 2)]: {driver: 'fixed', basis: 'qty'},          // 印を外す → 比べ方は付けずに送る
    [draftKey('G', 3)]: {driver: 'cast_person_days', basis: 'qty'},      // 新しい印
    [draftKey('K', 4)]: {driver: 'night_scenes', basis: ''},      // 比べ方が空
    [draftKey('A', 5)]: {driver: '', basis: ''},                  // 印が無くて固定のまま → 送らない
  };
  const {changes, problems} = markChanges(marks, drafts);
  assert.deepEqual(changes, [{categoryCode: 'H', lineNo: 2, driver: 'fixed'}, {categoryCode: 'G', lineNo: 3, driver: 'cast_person_days', basis: 'qty'}]);
  assert.deepEqual(problems, [{categoryCode: 'K', lineNo: 4, message: '比べ方を選んでください'}]);
  assert.deepEqual(markChanges(marks, {}), {changes: [], problems: []});
  assert.deepEqual(markChanges(undefined, undefined), {changes: [], problems: []});
});

test('FR-PROD-LPO-032 1日の撮影分は、空なら未指定、全角の数字も読み、30〜1440分の整数だけを受ける（両端を含む）', () => {
  assert.deepEqual(readDayMinutesInput(''), {ok: true, value: null});
  assert.deepEqual(readDayMinutesInput('   '), {ok: true, value: null});
  assert.deepEqual(readDayMinutesInput('６００'), {ok: true, value: 600});
  assert.deepEqual(readDayMinutesInput(' 30 '), {ok: true, value: 30});
  assert.deepEqual(readDayMinutesInput('1440'), {ok: true, value: 1440});
  assert.match(readDayMinutesInput('29').message, /30〜1440分/);
  assert.match(readDayMinutesInput('1441').message, /30〜1440分/);
  for (const text of ['60.5', '-60', 'abc', '6e2', '１０ 分']) assert.match(readDayMinutesInput(text).message, /整数（分）/, text);
});

// ---- 進言 ----
test('FR-PROD-LPO-042 進言の入力は、空の案を捨て、文だけで「中身に触れるか」が未選択の案を問題にし、触れる・触れないを真偽にして送る形にする', () => {
  const draft = adviceDraft({
    ideas: [
      {text: ' 夜の3シーンを1晩にまとめる ', touchesContent: 'no'},
      {text: '', touchesContent: ''},
      {text: '夜を昼に戻す', touchesContent: 'yes'},
    ],
    body: '  本文です  ',
  });
  assert.deepEqual(draft.ideas, [{text: '夜の3シーンを1晩にまとめる', touchesContent: false}, {text: '夜を昼に戻す', touchesContent: true}]);
  assert.equal(draft.body, '本文です');
  assert.deepEqual(draft.problems, []);

  const unchosen = adviceDraft({ideas: [{text: '案', touchesContent: ''}], body: ''});
  assert.deepEqual(unchosen.problems, [{index: 0, message: '作品の中身に触れるかどうかを選んでください'}]);
  assert.deepEqual(unchosen.ideas, []);
  const noText = adviceDraft({ideas: [{text: '  ', touchesContent: 'no'}], body: ''});
  assert.deepEqual(noText.problems, [{index: 0, message: '工夫の案の文を入れてください'}]);
});

test('FR-PROD-LPO-042 進言は、工夫の案か本文のどちらかが要り、案は300文字・本文は4000文字までで、どちらも文字数ちょうどは受ける', () => {
  assert.deepEqual(adviceDraft({ideas: [blankIdea()], body: ' '}).problems, [{index: null, message: '工夫の案か本文のどちらかを入れてください'}]);
  // 本文だけでも出せる
  const bodyOnly = adviceDraft({ideas: [blankIdea()], body: '本文だけ'});
  assert.deepEqual([bodyOnly.ideas, bodyOnly.body, bodyOnly.problems], [[], '本文だけ', []]);
  // 案だけでも出せる（本文は送らない）
  assert.equal(adviceDraft({ideas: [{text: '案', touchesContent: 'no'}], body: ''}).body, undefined);
  assert.deepEqual(adviceDraft({ideas: [{text: 'あ'.repeat(300), touchesContent: 'no'}], body: ''}).problems, []);
  assert.deepEqual(adviceDraft({ideas: [{text: 'あ'.repeat(301), touchesContent: 'no'}], body: ''}).problems, [{index: 0, message: '工夫の案の文は300文字までにしてください'}]);
  assert.deepEqual(adviceDraft({ideas: [blankIdea()], body: 'あ'.repeat(4000)}).problems, []);
  assert.deepEqual(adviceDraft({ideas: [blankIdea()], body: 'あ'.repeat(4001)}).problems, [{index: null, message: '本文は4000文字までにしてください'}]);
  assert.equal(MAX_IDEAS, 20);
});

test('FR-PROD-LPO-051 稿のシーン数が前の稿より3割を超えて違うときだけ、差し込みだけのファイルかを確かめる警告を出す（ちょうど3割は出さない）', () => {
  // 100 → 130・70 はちょうど3割。出さない
  assert.equal(sceneCountWarning(100, 130), null);
  assert.equal(sceneCountWarning(100, 70), null);
  assert.equal(sceneCountWarning(100, 100), null);
  // 1シーン外れると出す
  assert.match(sceneCountWarning(100, 131), /^前の稿は100シーン、この稿は131シーンで、大きく違います/);
  assert.match(sceneCountWarning(100, 69), /差し込みだけのファイル/);
  // 118 → 2（差し込み2枚だけ）
  assert.match(sceneCountWarning(118, 2), /前の稿は118シーン、この稿は2シーン/);
  // 前の稿が無い・数が読めないときは比べない
  assert.equal(sceneCountWarning(undefined, 2), null);
  assert.equal(sceneCountWarning(0, 2), null);
  assert.equal(sceneCountWarning(118, null), null);
  assert.equal(sceneCountWarning(118, 2.5), null);
});

test('FR-PROD-LPO-050 棒とメーターの幅は、額の比を整数の百分率にし、増える額があれば1以上、全体を超えても100で止め、増えなければ0にする', () => {
  assert.equal(percentOf(50, 100), 50);
  assert.equal(percentOf(1, 3), 33);        // 切り捨て（丸めない）
  assert.equal(percentOf(2, 3), 66);
  assert.equal(percentOf(1, 1_000_000), 1);  // 小さくても棒は消えない
  assert.equal(percentOf(500, 100), 100);
  assert.equal(percentOf(0, 100), 0);
  assert.equal(percentOf(-5, 100), 0);
  assert.equal(percentOf(7, 0), 100);        // 全体が無いのに増える
  assert.equal(percentOf(0, 0), 0);
  // 安全な整数の大きさでも誤差なく割る
  assert.equal(percentOf(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER), 100);
  assert.equal(percentOf(Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER), 99);
  // 小数・NaN は数えない
  assert.equal(percentOf(1.5, 100), 0);
  assert.equal(percentOf(Number.NaN, 100), 0);
});
