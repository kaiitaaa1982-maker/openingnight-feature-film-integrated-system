// 受け口の本文の知らない欄を誤りにする共通の部品（src/core/request-fields.mjs）。期待値は要件 FR-EXP-PCOST-053 と docs/rules/architecture.md から持ってくる。
import test from 'node:test';
import assert from 'node:assert/strict';
import {unknownFieldErrors} from '../src/core/request-fields.mjs';

test('FR-EXP-PCOST-053 知らない欄を、欄の名前・受け付ける欄つきの誤りにし、知っている欄だけなら誤りを出さない', () => {
  assert.deepEqual(unknownFieldErrors({a: 1, b: 2}, ['a', 'b']), []);
  assert.deepEqual(unknownFieldErrors({a: 1, typo: 2}, ['a', 'b']), [{field: 'typo', message: '知らない欄です（受け付ける欄: a・b）', allowed: ['a', 'b']}]);
  // 値が undefined・null の欄も、送った欄として数える（黙って捨てない）
  assert.deepEqual(unknownFieldErrors({c: undefined, d: null}, ['a']).map((e) => e.field), ['c', 'd']);
});

test('FR-EXP-PCOST-053 入れ子の欄は親の名前を付け、別の誤りの文を出す欄（ignore）は数えない', () => {
  assert.deepEqual(unknownFieldErrors({x: 1}, ['y'], {field: 'breakdown'}).map((e) => e.field), ['breakdown.x']);
  assert.deepEqual(unknownFieldErrors({amountYen: 1, note: ''}, ['note'], {ignore: ['amountYen']}), []);
  // 誤りの文の「受け付ける欄」に ignore の欄は載せない
  assert.equal(unknownFieldErrors({z: 1}, ['note'], {ignore: ['amountYen']})[0].message, '知らない欄です（受け付ける欄: note）');
});

test('FR-EXP-PCOST-053 オブジェクトでない本文（配列・null・文字）は数えない（形の誤りは呼び出し側が出す）', () => {
  for (const raw of [null, undefined, 'x', 1, [1, 2]]) assert.deepEqual(unknownFieldErrors(raw, ['a']), []);
});
