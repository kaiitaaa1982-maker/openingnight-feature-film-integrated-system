// 企画の骨子の判定と組み立て（src/planning/kikaku/kikaku-outline-model.mjs）。期待値は会社ルートの plans/2026-11-23-kikaku-outline.md の決定ログと
// 要件 docs/requirements/planning/kikaku-outline.md から書いた。架空のデータだけ
import test from 'node:test';
import assert from 'node:assert/strict';
import {editedLines, normalizeDoneInput, normalizeOutlineInput, outlineView, toggledLines, OUTLINE_SECTIONS} from '../src/planning/kikaku/kikaku-outline-model.mjs';

test('FR-PLAN-OUTLINE-003 印を省いた行は AI の下書き、送った印はそのまま。行は送った順に1から並ぶ', () => {
  const n = normalizeOutlineInput({expectedRevision: 0, lines: [{body: ' 架空の一行 '}, {body: '二行目', state: 'human_confirmed'}]}, 'logline');
  assert.equal(n.ok, true, JSON.stringify(n.errors));
  assert.deepEqual(n.value.lines, [
    {position: 1, body: '架空の一行', state: 'ai_draft', done: false},
    {position: 2, body: '二行目', state: 'human_confirmed', done: false},
  ]);
});

test('FR-PLAN-OUTLINE-004 済みは「次」の節の行だけに付けられ、ほかの節では欄の誤りになる', () => {
  assert.equal(normalizeOutlineInput({expectedRevision: 0, lines: [{body: '監督に声をかける', done: true}]}, 'next').ok, true);
  const bad = normalizeOutlineInput({expectedRevision: 0, lines: [{body: '架空', done: true}]}, 'deal');
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errors.map((e) => e.field), ['lines.0.done']);
});

test('FR-PLAN-OUTLINE-005 節・印・空の行・500字を超える行・31行・知らない欄・版の番号の誤りを欄ごとに返す', () => {
  assert.deepEqual(normalizeOutlineInput({expectedRevision: 0, lines: []}, 'summary').errors.map((e) => e.field), ['section']);
  const n = normalizeOutlineInput({expectedRevision: -1, lines: [{body: ''}, {body: 'x'.repeat(501)}, {body: 'ok', state: 'confirmed'}, {body: 'ok', note: 'x'}, {body: 'ok', done: 'yes'}], extra: 1}, 'next');
  assert.deepEqual(n.errors.map((e) => e.field).sort(), ['expectedRevision', 'extra', 'lines.0.body', 'lines.1.body', 'lines.2.state', 'lines.3.note', 'lines.4.done'].sort());
  assert.equal(normalizeOutlineInput({expectedRevision: 0, lines: Array.from({length: 30}, () => ({body: 'a'}))}, 'team').ok, true, '30行ちょうどは通る');
  assert.deepEqual(normalizeOutlineInput({expectedRevision: 0, lines: Array.from({length: 31}, () => ({body: 'a'}))}, 'team').errors.map((e) => e.field), ['lines']);
  assert.equal(normalizeOutlineInput({expectedRevision: 0, lines: [{body: 'x'.repeat(500)}]}, 'team').ok, true, '500字ちょうどは通る');
  assert.deepEqual(normalizeDoneInput({expectedRevision: 0, position: 31, done: 1, x: 1}).errors.map((e) => e.field).sort(), ['done', 'expectedRevision', 'position', 'x']);
});

test('FR-PLAN-OUTLINE-004 済みの付け外しは1行だけを変え、無い行は null', () => {
  const lines = [{position: 1, body: 'a', state: 'ai_draft', done: false}, {position: 2, body: 'b', state: 'human_confirmed', done: true}];
  assert.deepEqual(toggledLines(lines, 1, true), [{...lines[0], done: true}, lines[1]]);
  assert.deepEqual(toggledLines(lines, 2, false), [lines[0], {...lines[1], done: false}]);
  assert.equal(toggledLines(lines, 3, true), null);
  assert.equal(lines[0].done, false, 'もとの行を変えない');
});

test('FR-PLAN-OUTLINE-001 FR-PLAN-OUTLINE-004 6節を決まった順に並べ、版の無い節は版0・行なし、「次」の済みでない行を数える', () => {
  const view = outlineView([{id: 7, section: 'next', revision: 3, created_at: '2027-01-01 00:00:00'}],
    [{version_id: 7, position: 2, body: 'b', state: 'ai_draft', done: 0}, {version_id: 7, position: 1, body: 'a', state: 'human_confirmed', done: 1}]);
  assert.deepEqual(view.sections.map((s) => s.label), ['ひとこと', '座組とお金', '体制', '方向', '回収', '次']);
  assert.deepEqual(view.sections[0], {code: 'logline', label: 'ひとこと', revision: 0, updatedAt: null, lines: []});
  assert.deepEqual(view.sections[5].lines.map((l) => [l.position, l.done]), [[1, true], [2, false]]);
  assert.equal(view.remaining, 1);
  assert.equal(OUTLINE_SECTIONS.length, 6);
});

test('FR-PLAN-OUTLINE-003 画面で直した結果: 本文が同じ行は印と済みを残し、直した行・新しい行・確かめた行は人が確かめた、空の行は送らない', () => {
  const original = [{position: 1, body: 'AI の行', state: 'ai_draft', done: false}, {position: 2, body: '済んだ行', state: 'ai_draft', done: true}, {position: 3, body: '消す行', state: 'human_confirmed', done: false}];
  const drafts = [{from: 2, body: '済んだ行'}, {from: 1, body: 'AI の行を直した'}, {from: null, body: '新しい行'}, {from: null, body: '  '}];
  assert.deepEqual(editedLines(original, drafts), [
    {body: '済んだ行', state: 'ai_draft', done: true},
    {body: 'AI の行を直した', state: 'human_confirmed', done: false},
    {body: '新しい行', state: 'human_confirmed', done: false},
  ]);
  assert.deepEqual(editedLines(original, [{from: 1, body: 'AI の行', confirmed: true}]), [{body: 'AI の行', state: 'human_confirmed', done: false}]);
});
