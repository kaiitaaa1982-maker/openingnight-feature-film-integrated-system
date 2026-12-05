// 制作の実費の画面（src/expenses/production-actual/ActualLines.jsx）の、税抜が不明の行の絞りのつなぎを描画で確かめる。
// 絞りの決め方は actual-sheet-model.mjs の taxFilterView（試験 test/actual-sheet-model.test.mjs）で、ここは画面がそれを URL（枠の getParam・setParam）と
// 共通の表（EditSheet の rows・columns・focusCell）へ正しくつないでいるかを見る。期待値は要件 FR-EXP-PCOST-064 から手で書いた。
// 画面の部品は react を差し替えた最小の代用品で動かす（test/shell-view-mode.test.mjs と同じ方法）。受け口は架空の応答を返す関数で代える
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import React from 'react';
import {readFile} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';

let active;
const shim = {...React,
  useState(initial) {const h = active, i = h.cursor++; if (!(i in h.slots)) h.slots[i] = typeof initial === 'function' ? initial() : initial; return [h.slots[i], (value) => {h.slots[i] = typeof value === 'function' ? value(h.slots[i]) : value; h.dirty = true;}];},
  useId() {return 'test-id';}, useMemo(fn) {return fn();},
  useCallback(fn, deps) {const h = active, i = h.cursor++, old = h.slots[i]; if (!old || deps.some((v, n) => v !== old.deps[n])) h.slots[i] = {fn, deps}; return h.slots[i].fn;},
  useRef(value) {return shim.useState(() => ({current: value}))[0];},
  useEffect(fn, deps) {const h = active, i = h.cursor++, old = h.slots[i]; if (!old || deps.some((v, n) => v !== old.deps[n])) {h.pending.push(() => {old?.cleanup?.(); h.slots[i] = {deps, cleanup: fn()};});}},
};
globalThis.__actualLinesReact = shim;
const output = await build({stdin: {contents: "export {default as ActualLines} from './src/expenses/production-actual/ActualLines.jsx';", resolveDir: process.cwd()}, bundle: true, write: false,
  format: 'esm', platform: 'node', jsx: 'transform', plugins: [{name: 'actual-lines-test', setup(b) {
    b.onResolve({filter: /^react$/}, () => ({path: 'react', namespace: 'mock'}));
    b.onResolve({filter: /shell\/context\.mjs$/}, () => ({path: 'shell', namespace: 'mock'}));
    b.onResolve({filter: /ui\/EditSheet\.jsx$/}, () => ({path: 'sheet', namespace: 'mock'}));
    b.onResolve({filter: /ui\/Notice\.jsx$/}, () => ({path: 'notice', namespace: 'mock'}));
    b.onResolve({filter: /\.css$/}, () => ({path: 'css', namespace: 'mock'}));
    b.onResolve({filter: /^\./}, (args) => ({path: resolve(args.resolveDir, args.path), namespace: 'source'}));
    b.onLoad({filter: /.*/, namespace: 'source'}, async ({path}) => ({contents: await readFile(path, 'utf8'), loader: path.endsWith('.jsx') ? 'jsx' : 'js', resolveDir: dirname(path)}));
    b.onLoad({filter: /.*/, namespace: 'mock'}, ({path}) => ({contents: {
      react: 'export default globalThis.__actualLinesReact; export const {useState,useMemo,useCallback,useRef,useEffect,useId}=globalThis.__actualLinesReact;',
      shell: 'export const useShell=()=>globalThis.__actualLinesShell;',
      sheet: 'export function EditSheet(props){globalThis.__actualLinesSheet=props;return null;} export default EditSheet;',
      notice: 'export function Notice(){return null;}',
      css: '',
    }[path]}));
  }}]});
const {ActualLines} = await import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text).toString('base64')}`);

function nodes(tree) {
  if (tree === null || tree === undefined || typeof tree === 'boolean') return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (typeof tree !== 'object') return [tree];
  if (typeof tree.type === 'function') return nodes(tree.type(tree.props));
  return [tree, ...nodes(tree.props?.children)];
}
const textOf = (node) => nodes(node.props.children).filter((n) => typeof n === 'string' || typeof n === 'number').join('');

// 受け口の GET の形の行（架空。必要な欄だけ）
const line = (id, exTaxYen) => ({id, spentOn: '2026-11-19', categoryCode: 'H', payeeName: `架空店${id}`, description: null, incTaxYen: 3300,
  exTaxYen, taxYen: exTaxYen === null ? null : 3300 - exTaxYen, taxUnknown: exTaxYen === null, sourceDocumentId: null, entryMethod: 'human', unconfirmed: true});
const response = (lines) => ({ok: true, today: '2026-11-28', canWrite: true, canCheck: true, lines, totals: {}, unconfirmedCount: lines.length,
  cumulative: {all: {incTaxYen: 0}, confirmed: {incTaxYen: 0}, unconfirmed: {incTaxYen: 0}}, todayTotal: {all: {incTaxYen: 0}}});

// 画面を描き、受け口の応答と effect が落ち着くまで描き直す。枠の URL の値は params、setParam の呼び出しは calls に残す
async function mount({lines, params = {}}) {
  const calls = [];
  globalThis.__actualLinesShell = {isFallback: false, getParam: (key, fallback) => (key in params ? params[key] : fallback),
    setParam: (key, value, options) => { calls.push([key, value, options]); if (value === null) delete params[key]; else params[key] = value; }};
  const h = {slots: [], cursor: 0, pending: [], dirty: false, tree: null, calls, params};
  const request = async () => response(lines);
  h.render = () => {
    active = h; h.cursor = 0; h.pending = []; h.dirty = false;
    const outer = ActualLines({request, workId: 1});
    h.tree = outer.type(outer.props);
    for (const effect of h.pending) effect();
  };
  h.settle = async () => {
    for (let round = 0; round < 10; round += 1) {
      await new Promise((done) => setImmediate(done));
      h.render();
      if (!h.dirty) return;
    }
  };
  h.all = () => { active = h; return nodes(h.tree); };
  h.section = () => h.all().find((n) => n?.type === 'section');
  h.group = () => h.all().find((n) => n?.type === 'div' && n.props.role === 'group' && n.props['aria-label'] === '明細の行');
  h.button = (label) => h.all().find((n) => n?.type === 'button' && textOf(n).replace(/\s+/g, ' ').trim() === label);
  h.sheet = () => globalThis.__actualLinesSheet;
  h.detail = () => h.sheet().sheets.find((sheet) => sheet.id === 'detail');
  h.render();
  await h.settle();
  return h;
}

test('FR-EXP-PCOST-064 URL の tax=unknown で開くと、不明の行だけを出し、支払先・金額・税抜を先に並べ、先頭の不明の行の税抜を選ぶ。「すべて」で絞りを外す', async () => {
  const h = await mount({lines: [line(1, 3000), line(2, null), line(3, null)], params: {tax: 'unknown'}});
  assert.equal(h.section().props['data-filter'], 'tax-unknown');
  assert.deepEqual(h.detail().rows.map((row) => row.id), ['line:2', 'line:3']);
  assert.deepEqual(h.detail().columns.slice(0, 3).map((column) => column.key), ['payee', 'amount', 'exTax']);
  assert.deepEqual(h.sheet().focusCell, {sheet: 'detail', key: 'line:2', column: 'exTax'});
  assert.equal(h.button('税抜 不明 2').props['aria-pressed'], true);
  assert.equal(h.button('すべて').props['aria-pressed'], false);
  assert.deepEqual(h.calls, [], '不明の行がある間は絞りを外さない');
  h.button('すべて').props.onClick();
  assert.deepEqual(h.calls, [['tax', null, {replace: true}]]);
  await h.settle();
  assert.equal(h.section().props['data-filter'], 'all');
  assert.deepEqual(h.detail().rows.map((row) => row.id), ['line:1', 'line:2', 'line:3']);
  assert.equal(h.sheet().focusCell, null);
  assert.deepEqual(h.detail().columns.slice(0, 2).map((column) => column.key), ['d', 'payee']);
});

test('FR-EXP-PCOST-064 絞りの無い画面で「税抜 不明 N」を押すと URL に tax=unknown を書いて絞る', async () => {
  const h = await mount({lines: [line(1, 3000), line(2, null)]});
  assert.equal(h.section().props['data-filter'], 'all');
  assert.deepEqual(h.calls, []);
  h.button('税抜 不明 1').props.onClick();
  assert.deepEqual(h.calls, [['tax', 'unknown', {replace: true}]]);
  await h.settle();
  assert.equal(h.section().props['data-filter'], 'tax-unknown');
  assert.deepEqual(h.detail().rows.map((row) => row.id), ['line:2']);
});

test('FR-EXP-PCOST-064 不明の行が0なら、tax=unknown で開いても絞らず、切り替えを出さず、URL から tax を外す', async () => {
  const h = await mount({lines: [line(1, 3000), line(2, 3000)], params: {tax: 'unknown'}});
  assert.equal(h.section().props['data-filter'], 'all');
  assert.deepEqual(h.detail().rows.map((row) => row.id), ['line:1', 'line:2']);
  assert.equal(h.group(), undefined);
  assert.deepEqual(h.calls, [['tax', null, {replace: true}]]);
  assert.equal('tax' in h.params, false);
});
