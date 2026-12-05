// 道路使用の一式の4「台本の抜粋」の頁の決め方（会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順4）
import test from 'node:test';
import assert from 'node:assert/strict';
import {excerptChecks, excerptPlan, scenePages} from '../src/production/road-use/script-excerpt-model.mjs';

const scene = (sceneNo, page) => ({sceneNo, source: page == null ? null : {page, box: null}});
// 柱の頁: 1→1頁、2→1頁（同じ頁）、3→3頁（2頁の続きがある）、4→頁が分からない、5→5頁（最後）
const extraction = {scenes: [scene('1', 1), scene('2', 1), scene('3', 3), scene('4', null), scene('5', 5)]};
const review = extraction.scenes.map((s, index) => ({sceneNo: s.sceneNo, extractionIndex: index}));

test('FR-PROD-SCOUT-019 シーンの頁は柱の頁から次の柱の頁まで。次の柱が同じ頁なら1頁、最後のシーンは柱の頁だけ、頁の分からないシーンは null', () => {
  const pages = scenePages(extraction, review);
  assert.deepEqual(Object.fromEntries(pages), {1: [1], 2: [1, 2, 3], 3: [3, 4, 5], 4: null, 5: [5]});
});

test('FR-PROD-SCOUT-019 抜粋の計画: 同じシーンは新しい台本を使い、頁を重ねずに並べ、頁の分からないシーンは抜かずに返す', () => {
  const old = {id: 1, fileName: '架空の台本_初稿.pdf', byteLength: 1000, extraction, reviewScenes: review};
  const fresh = {id: 2, fileName: '架空の台本_改稿.pdf', byteLength: 1000, extraction: {scenes: [scene('5', 9), scene('6', 10)]}, reviewScenes: [{sceneNo: '5', extractionIndex: 0}, {sceneNo: '6', extractionIndex: 1}]};
  const plan = excerptPlan([old, fresh], ['1', '2', '5', '4', '99']);
  assert.deepEqual(plan, {
    parts: [{artifactId: 1, fileName: '架空の台本_初稿.pdf', pages: [1, 2, 3], scenes: ['1', '2']}, {artifactId: 2, fileName: '架空の台本_改稿.pdf', pages: [9, 10], scenes: ['5']}],
    unpaged: ['4', '99'], tooLarge: [], tooMany: false});
  assert.deepEqual(excerptChecks(plan), ['台本の抜粋に入っていないシーン（4・99）。台本の頁を手で付ける']);
  assert.deepEqual(excerptPlan([], ['1']).unpaged, ['1'], '台本が無ければ抜かない');
  // 新しい台本にシーンがあって頁が分からないときは、古い台本の頁で補わない（版の違う頁を出さない）
  const noPage = {id: 3, fileName: '架空の台本_第3稿.pdf', byteLength: 10, extraction: {scenes: [scene('1', null)]}, reviewScenes: [{sceneNo: '1', extractionIndex: 0}]};
  assert.deepEqual(excerptPlan([old, noPage], ['1']).unpaged, ['1']);
});

test('FR-PROD-SCOUT-019 抜粋の上限: 原本が合わせて4MB を超える台本と、40頁を超える抜粋は作らず、人が確かめる所に出す（ちょうどは作る）', () => {
  const big = (id, byteLength) => ({id, fileName: `架空${id}.pdf`, byteLength, extraction, reviewScenes: review});
  const fits = excerptPlan([big(1, 4 * 1024 * 1024)], ['1']);
  assert.deepEqual([fits.parts.length, fits.tooLarge], [1, []]);
  const over = excerptPlan([big(1, 4 * 1024 * 1024 + 1)], ['1']);
  assert.deepEqual([over.parts, over.tooLarge], [[], [{fileName: '架空1.pdf', scenes: ['1']}]]);
  assert.deepEqual(excerptChecks(over), ['台本の原本が大きいので抜粋を作っていない（架空1.pdf。1）。頁を手で付ける']);
  // A は1〜21頁、B は21〜41頁（合わせて41頁）、C は41頁
  const long = {id: 3, fileName: '架空3.pdf', byteLength: 10, extraction: {scenes: [scene('A', 1), scene('B', 21), scene('C', 41)]},
    reviewScenes: ['A', 'B', 'C'].map((sceneNo, extractionIndex) => ({sceneNo, extractionIndex}))};
  assert.equal(excerptPlan([long], ['A', 'B'], {pages: 41, bytes: 100}).tooMany, false, '41頁ちょうど');
  const many = excerptPlan([long], ['A', 'B']);
  assert.deepEqual([many.parts, many.tooMany], [[], true]);
  assert.deepEqual(excerptChecks(many), ['台本の抜粋が40頁を超えるので作っていない。使うシーンの頁を手で付ける']);
  assert.deepEqual(excerptChecks({unpaged: [], tooLarge: [], tooMany: false}, [{page: 9}, {unreadable: true}]),
    ['台本の原本を読めなかった（鍵が掛かっているか、PDF でない）。頁を手で付ける', '台本の原本に無い頁があった（9）。抜粋の頁を確かめる']);
  assert.deepEqual(excerptChecks(over, [], {paper: true}), ['台本の原本が大きいので抜粋を作っていない（1）。頁を手で付ける'], '窓口へ出す紙には台本のファイル名を書かない');
  // 1つのシーンが40頁を超えるのは読み取りの誤りとみて、頁が分からないシーンにする
  const wrong = {id: 4, fileName: '架空4.pdf', byteLength: 10, extraction: {scenes: [scene('X', 1), scene('Y', 5000000)]}, reviewScenes: [{sceneNo: 'X', extractionIndex: 0}, {sceneNo: 'Y', extractionIndex: 1}]};
  assert.deepEqual(excerptPlan([wrong], ['X']).unpaged, ['X']);
});
