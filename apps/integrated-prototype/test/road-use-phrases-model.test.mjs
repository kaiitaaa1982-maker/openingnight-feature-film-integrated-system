// 道路使用の申請書の定型文の純関数（会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順2）
import test from 'node:test';
import assert from 'node:assert/strict';
import {BUILTIN_PHRASES, FIRST_ADDED_NO, PHRASE_LIMITS, activePhrases, checkPickedFits, composeTexts, joinMethod, methodRoom, normalizePhraseInput, phraseKey, pickPhrases, picksOverflow, stopVersion, withNewPhrases, withTitle} from '../src/production/road-use/road-use-phrases-model.mjs';
import {checkAiShape} from '../src/production/road-use/road-use-application-model.mjs';

const row = (no, version, kind, text, active = 1) => ({phrase_no: no, version, kind, text, active});

test('FR-PROD-SCOUT-017 定型文: 行の無い組織は最初から入っている5つの文（目的1・方法3・注意事項1）を使え、止めた版が最新の番号は外れ、足した文は番号順に並ぶ', () => {
  assert.deepEqual(activePhrases([]).map((p) => [p.no, p.kind, p.text]), [
    [1, 'purpose', '映画「〔作品名〕」の撮影のため'], [2, 'method', 'カメラ・三脚を使用しての撮影'], [3, 'method', '通行人・車両は誘導員が誘導する'],
    [4, 'method', '路上に車両を停めない'], [5, 'note', '機材車は道路に停めず、駐車場に停める']]);
  const rows = [row(2, 1, 'method', 'カメラ・三脚を使用しての撮影', 0), row(101, 1, 'method', '照明は使わない'), row(102, 1, 'note', '架空の注意'), row(102, 2, 'note', '架空の注意', 0)];
  assert.deepEqual(activePhrases(rows).map((p) => [p.no, p.builtin]), [[1, true], [3, true], [4, true], [5, true], [101, false]]);
});

test('FR-PROD-SCOUT-017 定型文を止める版: 最初から入っている文は1、足した文は最新の次、止めた文と無い番号は null', () => {
  assert.deepEqual(stopVersion([], 2), {version: 1, no: 2, kind: 'method', text: 'カメラ・三脚を使用しての撮影'});
  assert.deepEqual(stopVersion([row(101, 1, 'note', '架空')], 101), {version: 2, kind: 'note', text: '架空'});
  assert.equal(stopVersion([row(101, 1, 'note', '架空'), row(101, 2, 'note', '架空', 0)], 101), null);
  assert.equal(stopVersion([row(2, 1, 'method', 'x', 0)], 2), null);
  assert.equal(stopVersion([], 99), null);
  assert.equal(FIRST_ADDED_NO, 101);
});

test('FR-PROD-SCOUT-017 足す定型文の検査: 種類と長さのちょうど・1つ外、改行、決まり A の語、知らない欄', () => {
  assert.deepEqual(normalizePhraseInput({kind: 'method', text: ' 照明は使わない '}), {kind: 'method', text: '照明は使わない'});
  assert.deepEqual(normalizePhraseInput({kind: 'purpose', text: 'あ'.repeat(PHRASE_LIMITS.purpose)}).text.length, PHRASE_LIMITS.purpose);
  assert.throws(() => normalizePhraseInput({kind: 'purpose', text: 'あ'.repeat(PHRASE_LIMITS.purpose + 1)}), {message: `目的（撮影の概要）の定型文は${PHRASE_LIMITS.purpose}字までです`});
  assert.throws(() => normalizePhraseInput({kind: 'note', text: '車両を止めて撮影'}), {message: '定型文に窓口が嫌う書き方（止め）があります。「誘導する」と書きます'});
  assert.throws(() => normalizePhraseInput({kind: 'note', text: '一行目\n二行目'}), {message: '定型文に読めない文字があります（改行は使えません）'});
  assert.throws(() => normalizePhraseInput({kind: 'other', text: 'x'}), {message: '定型文の種類を選んでください'});
  assert.throws(() => normalizePhraseInput({kind: 'note', text: '  '}), {message: '定型文を入れてください'});
  assert.throws(() => normalizePhraseInput({kind: 'note', text: 'x', orgId: 2}), (e) => e.unknownFields?.[0] === 'orgId');
});

test('FR-PROD-SCOUT-017 選んだ定型文の読み取り: 種類の違う番号・止めた番号は断り、null は選ばない', () => {
  const phrases = activePhrases([]);
  assert.equal(pickPhrases(null, phrases), null);
  assert.deepEqual(pickPhrases({purpose: 1, method: [2, 3, 2], notes: [5]}, phrases),
    {purpose: '映画「〔作品名〕」の撮影のため', method: ['カメラ・三脚を使用しての撮影', '通行人・車両は誘導員が誘導する'], notes: ['機材車は道路に停めず、駐車場に停める']});
  assert.deepEqual(pickPhrases({purpose: null, method: [], notes: []}, phrases), {purpose: null, method: [], notes: []});
  for (const bad of [{purpose: 2}, {method: [1]}, {notes: [99]}, {method: ['2']}]) assert.throws(() => pickPhrases(bad, phrases), {message: '選んだ定型文が見つかりません（止められたかもしれません）。開き直してください'});
  assert.throws(() => pickPhrases({purpose: 1, extra: 1}, phrases), {message: '定型文の欄は purpose・method・notes だけです（extra）'});
});

test('FR-PROD-SCOUT-017 文章の組み立て: 定型文はそのまま入り、目的には区間の番号を足し、残りの文は定型文に無い所だけ足す', () => {
  const rest = {purpose: 'AI の目的', method: '照明は使わない', notes: ['架空の注意', '機材車は道路に停めず、駐車場に停める']};
  const picked = {purpose: '映画の撮影のため', method: ['カメラ・三脚を使用しての撮影', '通行人・車両は誘導員が誘導する。'], notes: ['機材車は道路に停めず、駐車場に停める']};
  assert.deepEqual(composeTexts(picked, rest, {sections: '①②'}), {
    purpose: '映画の撮影のため（撮影区間 ①②）',
    method: 'カメラ・三脚を使用しての撮影。通行人・車両は誘導員が誘導する。照明は使わない。',
    notes: ['機材車は道路に停めず、駐車場に停める', '架空の注意']});
  assert.deepEqual(composeTexts({purpose: null, method: [], notes: []}, rest), {purpose: 'AI の目的', method: '照明は使わない', notes: ['架空の注意', '機材車は道路に停めず、駐車場に停める']});
  assert.deepEqual(composeTexts(null, rest), rest, '選ばなければ残りの文のまま');
  assert.equal(composeTexts({purpose: null, method: ['路上に車両を停めない'], notes: []}, {...rest, method: ''}).method, '路上に車両を停めない。', '残りの方法が空なら定型文だけ');
  assert.equal(joinMethod(['a', 'b。']), 'a。b。');
  assert.equal(BUILTIN_PHRASES.length, 5);
});

test('FR-PROD-SCOUT-017 目的の定型文の作品名の印: 作品名があれば置き換え、無ければ「」ごと除く', () => {
  assert.equal(withTitle('映画「〔作品名〕」の撮影のため', '架空の夏'), '映画「架空の夏」の撮影のため');
  assert.equal(withTitle('映画「〔作品名〕」の撮影のため', null), '映画の撮影のため');
  assert.equal(withTitle('〔作品名〕の撮影', null), 'の撮影');
  assert.equal(composeTexts({purpose: '映画「〔作品名〕」の撮影のため', method: [], notes: []}, {purpose: 'x', method: 'm', notes: []}, {sections: '①②', title: '架空の夏'}).purpose, '映画「架空の夏」の撮影のため（撮影区間 ①②）');
});

test('FR-PROD-SCOUT-017 書類の枠: 選んだ方法は合わせて200字まで・注意事項は6つまで（ちょうどは通り、1つ外は断る）。残りの方法は足すと超えるなら足さず、定型文と同じ文は重ねない', () => {
  const m = (n) => 'あ'.repeat(n);
  // joinMethod は「。」を足すので、99字の文2つ＝200字
  assert.doesNotThrow(() => checkPickedFits({purpose: null, method: [m(99), m(99)], notes: Array(6).fill('n')}));
  assert.throws(() => checkPickedFits({purpose: null, method: [m(99), m(100)], notes: []}), {message: '選んだ方法の定型文が合わせて201字で、200字を超えます。選ぶ文を減らしてください'});
  assert.throws(() => checkPickedFits({purpose: null, method: [], notes: Array(7).fill('n')}), {message: '選んだ注意事項の定型文が7つで、6つを超えます。選ぶ文を減らしてください'});
  assert.equal(methodRoom({method: [m(99)]}), 100);
  const picked = {purpose: null, method: [m(99), m(89)], notes: []};
  assert.equal(composeTexts(picked, {purpose: 'p', method: 'いいいいいいいいいいいい', notes: []}).method, `${m(99)}。${m(89)}。`, '足すと200字を超える残りは足さない');
  assert.equal(composeTexts(picked, {purpose: 'p', method: 'い', notes: []}).method, `${m(99)}。${m(89)}。い。`);
  assert.equal(composeTexts({purpose: null, method: ['通行人・車両は誘導員が誘導する'], notes: []}, {purpose: 'p', method: '誘導。照明は使わない', notes: []}).method,
    '通行人・車両は誘導員が誘導する。誘導。照明は使わない。', '定型文の一部の語だけの文は別の文として足す');
  assert.equal(composeTexts({purpose: null, method: ['通行人・車両は誘導員が誘導する'], notes: []}, {purpose: 'p', method: '通行人・車両は誘導員が誘導する。照明は使わない', notes: []}).method,
    '通行人・車両は誘導員が誘導する。照明は使わない。', '同じ文は重ねない');
});

test('FR-PROD-SCOUT-017 AI の返した形: 欄の過不足・型の違いは1文で断り、空の文字は許す', () => {
  assert.deepEqual(checkAiShape({purpose: '', method: ' 照明は使わない ', notes: [' a ', '']}), {purpose: '', method: '照明は使わない', notes: ['a']});
  assert.throws(() => checkAiShape(null), {message: '文章の形を確認してください'});
  assert.throws(() => checkAiShape({purpose: '', method: '', notes: [], extra: 1}), {message: '文章の欄は purpose・method・notes だけです（extra）'});
  assert.throws(() => checkAiShape({purpose: '', method: '', notes: undefined}), {message: '注意事項は6つまでの文字の並びです'});
  assert.throws(() => checkAiShape({purpose: 1, method: '', notes: []}), {message: '目的と方法は文字です'});
});

test('FR-PROD-SCOUT-017 画面の選び方: 重複は全角・半角と空白の違いを同じとみる。開いたあとに足した文は選んだ形に入り、枠を超えたら知らせる', () => {
  assert.equal(phraseKey('ＡＢ　ｃ'), phraseKey('AB c'));
  const phrases = activePhrases([row(101, 1, 'method', '照明は使わない')]);
  const picks = withNewPhrases({purpose: 1, method: [2], notes: []}, phrases, new Set([1, 2, 3, 4, 5]));
  assert.deepEqual(picks, {purpose: 1, method: [2, 101], notes: []});
  assert.deepEqual(picksOverflow(picks, phrases), []);
  const long = activePhrases([row(101, 1, 'method', 'あ'.repeat(100)), row(102, 1, 'method', 'い'.repeat(100))]);
  assert.deepEqual(picksOverflow({purpose: null, method: [101, 102], notes: []}, long), ['選んだ方法の定型文が合わせて202字で、200字を超えます']);
});
