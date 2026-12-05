// ロケ地の下の駐車場の表（src/production/LocationParkings.jsx）を esbuild で変換して文字列に描き（DOM は使わない）、
// 読むだけの人に足す・直す・消すが出ないこと、「地図」の href が https:// のリンクか住所の検索だけになること、誤りが保存の前に出ることを確かめる。
// 壊れたら: 閲覧専用で駐車場を消せる・入力中の javascript: が押せるリンクになる・21件目が足せる。架空のデータだけを使う
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {PARKING_LIMITS} from '../src/production/location-parkings-model.mjs';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let bundled;
async function screen() {
  if (bundled) return bundled;
  const {build} = await import('esbuild');
  const result = await build({
    stdin: {
      contents: "import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import LocationParkings from './src/production/LocationParkings.jsx';\n"
        + 'export const table = (props) => renderToStaticMarkup(React.createElement(LocationParkings, {locationName: "架空ロケ地", onChange: () => {}, ...props}));\n',
      resolveDir: appDir, loader: 'jsx', sourcefile: 'location-parkings-ui-entry.jsx',
    },
    bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'silent', loader: {'.css': 'empty'},
  });
  const dir = mkdtempSync(join(tmpdir(), 'on-location-parkings-ui-'));
  const file = join(dir, 'location-parkings-ui.cjs');
  writeFileSync(file, result.outputFiles[0].text);
  try { bundled = createRequire(import.meta.url)(file); } finally { rmSync(dir, {recursive: true, force: true}); }
  return bundled;
}

const P1 = {no: 1, name: '架空第一駐車場', address: '架空県架空市駐車町1-1', mapUrl: 'https://example.invalid/maps/p1', note: '高さ2.1mまで'};
const P2 = {no: 2, name: '架空河川敷', address: '架空県架空市川辺2', mapUrl: null, note: null};
const hrefs = (html) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1].replaceAll('&amp;', '&'));
const buttons = (html) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);

test('読むだけの人には、足す・直す・消す・並べ替えが出ず、「地図」は新しいタブで開くリンクで出る', async () => {
  const {table} = await screen();
  const html = table({parkings: [P1, P2], editable: false});
  assert.deepEqual(buttons(html), ['駐車場マップ'], '読むだけの人にも紙（FR-PROD-SCOUT-001）は出し、足す・直す・消す・並べ替えは出さない');
  assert.doesNotMatch(html, /<input/);
  assert.match(html, /架空第一駐車場/);
  assert.deepEqual(hrefs(html), [P1.mapUrl, `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(P2.address)}`]);
  assert.equal((html.match(/target="_blank" rel="noopener noreferrer"/g) || []).length, 2);
  assert.equal(table({parkings: [], editable: false}), '', '読むだけで駐車場が無ければ表を出さない');
});

test('直せる人には欄と操作が出て、入力中の javascript: のリンクは href にならず、その欄に誤りが出る', async () => {
  const {table} = await screen();
  const html = table({parkings: [P1, {...P2, name: '', mapUrl: 'javascript:alert(1)'}], editable: true});
  assert.deepEqual(buttons(html), ['＋ 駐車場', '駐車場マップ', '↑', '↓', '削除', '↑', '↓', '削除']);
  assert.ok(!hrefs(html).some((href) => /javascript:/i.test(href)), hrefs(html).join(' '));
  assert.deepEqual(hrefs(html), [P1.mapUrl], '誤ったリンクの行は住所の検索にも替えない');
  assert.match(html, /aria-label="駐車場2の地点名"[^>]*aria-invalid="true"/);
  assert.match(html, /地点名が要る/);
  assert.match(html, /https:\/\/ だけ/);
  assert.match(html, /aria-label="駐車場1を上へ" disabled=""/, '先頭は上へ動かせない');
});

test('上限の件数に達すると「＋ 駐車場」を押せない。保存中は欄と操作を押せない', async () => {
  const {table} = await screen();
  const full = Array.from({length: PARKING_LIMITS.perLocation}, (_, i) => ({...P2, no: i + 1, name: `架空${i + 1}`}));
  assert.match(table({parkings: full, editable: true}), /<button type="button" disabled="">＋ 駐車場<\/button>/);
  assert.match(table({parkings: full.slice(1), editable: true}), /<button type="button">＋ 駐車場<\/button>/);
  const busy = table({parkings: [P1], editable: true, disabled: true});
  assert.equal((busy.match(/<input[^>]*disabled=""/g) || []).length, 4);
  assert.equal((busy.match(/<button[^>]*disabled=""/g) || []).length, 4);
});
