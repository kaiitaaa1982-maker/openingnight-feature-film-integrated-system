// ロケハンの順路の地図（src/production/location-scouts/ScoutMap.jsx）を esbuild で変換して文字列に描き（DOM は使わない）、
// 地図の鍵が無いときは地図を描かず、順の番号と地点名の一覧（座標の無い地点は「座標なし」）だけを出すことを確かめる。架空のデータだけを使う
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
async function screen() {
  const {build} = await import('esbuild');
  const result = await build({
    stdin: {
      contents: "import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import ScoutMap from './src/production/location-scouts/ScoutMap.jsx';\n"
        + 'export const map = (props) => renderToStaticMarkup(React.createElement(ScoutMap, {label: "ロケハンの順路", points: [], ...props}));\n',
      resolveDir: appDir, loader: 'jsx', sourcefile: 'location-scouts-ui-entry.jsx',
    },
    bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', logLevel: 'silent', loader: {'.css': 'empty'},
  });
  const dir = mkdtempSync(join(tmpdir(), 'on-location-scouts-ui-'));
  const file = join(dir, 'location-scouts-ui.cjs');
  writeFileSync(file, result.outputFiles[0].text);
  try { return createRequire(import.meta.url)(file); } finally { rmSync(dir, {recursive: true, force: true}); }
}

const points = [{no: 1, name: '架空ロケ地 1 架空商店街の角', lat: 35.681236, lng: 139.767125}, {no: 2, name: '架空ロケ地 2 架空ビル 裏口'}];

test('順路の地図: 鍵が無いときは地図を描かず、順の番号と地点名の一覧だけを出す（座標の無い地点は「座標なし」）', async () => {
  const {map} = await screen();
  const html = map({mapsKey: null, points});
  assert.doesNotMatch(html, /role="application"/);
  assert.match(html, /aria-label="ロケハンの順路"/);
  assert.deepEqual([...html.matchAll(/<li><b>(\d+)<\/b> ([^<]*)/g)].map((m) => [m[1], m[2].trim()]), [['1', '架空ロケ地 1 架空商店街の角'], ['2', '架空ロケ地 2 架空ビル 裏口']]);
  assert.equal([...html.matchAll(/（座標なし）/g)].length, 1);
});

test('順路の地図: 鍵があるときは地図の枠（role application）を描く', async () => {
  const {map} = await screen();
  const html = map({mapsKey: `FAKE${'x'.repeat(35)}`, points});
  assert.match(html, /class="ls-map" role="application" aria-label="ロケハンの順路"/);
});
