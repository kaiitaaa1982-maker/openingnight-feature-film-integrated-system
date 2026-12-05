// ロケ地の下の地点の表（src/production/LocationPoints.jsx・PointsMap.jsx）を esbuild で変換して文字列に描き（DOM は使わない）、
// 地図の鍵が無いときは地図を描かず表だけになること、読むだけの人に直す・撮るが出ないこと、保存していない地点では撮れないこと、
// スマホのカメラで撮る欄（accept="image/*" capture）があること、座標の無い地点に赤の札が出ることを確かめる。架空のデータだけを使う
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let bundled;
async function screen() {
  if (bundled) return bundled;
  const {build} = await import('esbuild');
  const result = await build({
    stdin: {
      contents: "import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import LocationPoints from './src/production/LocationPoints.jsx'; import PointsMap from './src/production/PointsMap.jsx';\n"
        + 'export const table = (props) => renderToStaticMarkup(React.createElement(LocationPoints, {workId: 1, location: {key: "here", name: "架空ロケ地", points: []}, request: async () => ({}), onChange: () => {}, onPhotos: () => {}, onError: () => {}, ...props}));\n'
        + 'export const map = (props) => renderToStaticMarkup(React.createElement(PointsMap, {label: "架空ロケ地の地図", points: [], onPick: () => {}, onPlace: () => {}, ...props}));\n',
      resolveDir: appDir, loader: 'jsx', sourcefile: 'location-points-ui-entry.jsx',
    },
    bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'silent', loader: {'.css': 'empty'},
  });
  const dir = mkdtempSync(join(tmpdir(), 'on-location-points-ui-'));
  const file = join(dir, 'location-points-ui.cjs');
  writeFileSync(file, result.outputFiles[0].text);
  try { bundled = createRequire(import.meta.url)(file); } finally { rmSync(dir, {recursive: true, force: true}); }
  return bundled;
}

const A = {key: 'corner', no: 1, name: '架空商店街の角', lat: 35.681236, lng: 139.767125, mapUrl: null, note: null, photos: []};
const B = {key: 'rear', no: 2, name: '架空ビル 裏口', lat: null, lng: null, mapUrl: 'https://maps.app.goo.gl/AbCd', note: null, photos: []};
const location = (points) => ({key: 'here', name: '架空ロケ地', points});
const buttons = (html) => [...html.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map((m) => ({text: m[2], disabled: /\sdisabled=""/.test(m[1])}));

test('地図の鍵が無いときは地図を描かず、地点の表だけを出す（誤りも出さない）', async () => {
  const {table, map} = await screen();
  const html = table({location: location([A, B]), editable: true, savedKeys: new Set(['corner', 'rear'])});
  assert.doesNotMatch(html, /role="application"/);
  assert.doesNotMatch(html, /地図を読み込めません/);
  assert.match(html, /<table class="lp-table" aria-label="架空ロケ地の地点"/);
  assert.equal(map({mapsKey: null, points: [A]}), '', '鍵が無ければ地図の部品は何も描かない');
  assert.match(map({mapsKey: `FAKE${'x'.repeat(35)}`, points: [A]}), /<div class="lp-map" role="application" aria-label="架空ロケ地の地図"><\/div>/, '鍵があれば地図の枠を描く');
});

test('座標の無い地点に「座標なし」（赤）、写真の無い地点に「写真なし」の札が出る', async () => {
  const {table} = await screen();
  const html = table({location: location([A, B]), editable: false});
  assert.match(html, /<span class="lp-tag">写真なし<\/span>/);
  assert.match(html, /<span class="lp-tag is-alert">座標なし<\/span>/);
  assert.match(html, /35\.681236, 139\.767125/);
});

test('読むだけの人には欄・足す・撮る・外すが出ず、地点が無ければ何も出さない', async () => {
  const {table} = await screen();
  const html = table({location: location([A, B]), editable: false});
  assert.doesNotMatch(html, /<input/);
  assert.deepEqual(buttons(html).map((b) => b.text), ['1', '2'], '地点を開く番号だけ');
  assert.equal(table({location: location([]), editable: false}), '');
});

test('直せる人には欄と「撮る」（スマホはカメラ）が出て、保存していない地点では撮れない', async () => {
  const {table} = await screen();
  const html = table({location: location([A, {...B, key: 'p9'}]), editable: true, savedKeys: new Set(['corner'])});
  assert.match(html, /aria-label="地点1の地点名"/);
  assert.match(html, /aria-label="地点2の座標"/);
  const shots = buttons(html).filter((b) => b.text === '撮る');
  assert.deepEqual(shots.map((b) => b.disabled), [false, true], '保存済みの地点だけ撮れる');
  assert.equal((html.match(/<input[^>]*type="file"[^>]*accept="image\/\*"[^>]*capture="environment"/g) || []).length, 2);
  assert.deepEqual(buttons(html).filter((b) => b.text === '＋ 地点').map((b) => b.disabled), [false]);
});

test('51件目は足せない（50件まで）', async () => {
  const {table} = await screen();
  const many = Array.from({length: 50}, (_, n) => ({key: `p${n + 1}`, name: `架空地点${n + 1}`, lat: null, lng: null, photos: []}));
  const html = table({location: location(many), editable: true});
  assert.deepEqual(buttons(html).filter((b) => b.text === '＋ 地点').map((b) => b.disabled), [true]);
  assert.match(html, /50件まで/);
});
