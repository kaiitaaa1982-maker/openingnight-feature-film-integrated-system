// 台本のシーンの JSON と、登録したあとの制作情報の照合（src/production/script-compare-model.mjs）。
// 架空の台本を本物のアプリ（createApp）に上げて「まず登録」し（POST /api/workflow/scripts/:artifactId/register）、GET /api/production を読み戻して比べる。データは架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {compareScript, scriptScenesOf} from '../src/production/script-compare-model.mjs';
import {verifyRegisteredScript} from '../src/production/script-register/script-register-verify.mjs';
import {main as compareMain} from '../scripts/compare-call-sheets.mjs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';

const sha256 = async (value) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map((x) => x.toString(16).padStart(2, '0')).join('');
const read = () => ({status: 'read', reason: null});
// 架空の台本の読み取り（3シーン。2つ目は2人、3つ目は予定の分つき）
const scenes = [
  {sceneNo: 'K-1', location: '架空の駅前', dayNight: 'N', cast: ['架空の千尋'], synopsis: '終電間際。', estimatedMinutes: null, pageEighths: 2},
  {sceneNo: 'K-2', location: '架空の書庫', dayNight: 'D', cast: ['架空の千尋', '架空の湊'], synopsis: '', estimatedMinutes: null, pageEighths: 3},
  {sceneNo: 'K-3', location: '架空の河川敷', dayNight: 'D', cast: ['架空の湊'], synopsis: '夕方の土手。', estimatedMinutes: 40, pageEighths: 5},
];
async function fakeExtract({name, base64}) {
  return {name, byteLength: Buffer.from(base64, 'base64').length, rawSha256: await sha256(base64), extractorName: 'test-local', status: 'extracted',
    extractorVersion: 'workflow-extractor-4', documentType: 'text', text: '架空の台本', scriptMeta: {episode: '1', rulesApplied: []},
    scenes: scenes.map((s) => ({...s, reviewNotes: [], source: {page: 1, box: {left: 0.1, top: 0.1, width: 0.1, height: 0.1}},
      fields: {sceneNo: read(), location: read(), dayNight: read(), cast: read(), pageEighths: read()}}))};
}
const copy = (value) => JSON.parse(JSON.stringify(value));

async function registered(t) {
  const db = await openTestDb({t}), app = createApp({db, mode: 'local', extractDocument: fakeExtract});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: 'admin@openingnight.invalid'})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, payload) => {
    const response = await app.request(`/api${path}`, {method, headers: {cookie, 'content-type': 'application/json'}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    const data = await response.json();
    assert.ok(response.status < 300, `${method} ${path}: ${response.status} ${JSON.stringify(data).slice(0, 300)}`);
    return data;
  };
  const upload = await call('POST', '/workflow/artifacts/extract', {kind: 'script', workId: 1, name: 'kakuu-ep01.pdf', base64: Buffer.from('%PDF-1.4 架空の台本').toString('base64'), mediaType: 'application/pdf'});
  await call('POST', `/workflow/scripts/${upload.artifactId}/register`, {scenes: scenes.map((s, index) => ({...s, extractionIndex: index, checked: []})), confirmed: true});
  return {production: await call('GET', '/production?workId=1'), request: (path) => call('GET', path)};
}

test('FR-PROD-STRUCT-017 「まず登録」した台本は、シーンの昼夜・場所・あらすじ・予定の分・頁・出演の全部の欄が JSON と一致する', async (t) => {
  const {production} = await registered(t);
  const report = compareScript(scenes, production);
  assert.deepEqual(report.problems, []);
  assert.equal(report.checked, scenes.length * 6);
  assert.equal(report.matched, report.checked);
  // 要求の本文の形（{scenes: [...]}）でも同じに読む
  assert.deepEqual(compareScript({scenes}, production).problems, []);
});

test('FR-PROD-STRUCT-017 JSON とずれた欄は S# と欄の名前で出し、値は頼んだときだけ載せる。入っていないシーンは欠けに出す', async (t) => {
  const {production} = await registered(t);
  const changed = copy(scenes);
  changed[0].dayNight = 'D';
  changed[1].cast = ['架空の千尋'];
  changed[2].pageEighths = 6;
  changed.push({sceneNo: 'K-9', location: null, dayNight: null, cast: [], synopsis: ''});
  const report = compareScript(changed, production);
  assert.deepEqual(report.problems.map((p) => [p.where, p.field, p.kind]), [
    ['S#K-1', 'day_night', 'mismatch'], ['S#K-2', 'cast', 'mismatch'], ['S#K-3', 'page_eighths', 'mismatch'], ['S#K-9', 'scene_no', 'missing'],
  ]);
  assert.equal(JSON.stringify(report).includes('架空の千尋'), false, '値は既定では載せない');
  assert.deepEqual(compareScript(changed, production, {withValues: true}).problems[1].actual.sort(), ['架空の千尋', '架空の湊']);
  // 昼夜は小文字でも登録と同じに大文字で比べる。空白だけの場所は無いと同じ
  const loose = copy(scenes);
  loose[0].dayNight = 'n';
  loose[0].location = '  架空の駅前  ';
  assert.deepEqual(compareScript(loose, production).problems, []);
  // 全角と半角・空白の続きの揺れは同じとみる（字の違いは上のとおり不一致）
  const wide = copy(scenes);
  wide[0].synopsis = '終電間際\uff61';
  wide[2].synopsis = '夕方の土手\uff61\u3000';
  assert.deepEqual(compareScript(wide, production).problems, []);
  wide[2].synopsis = '夕方の土手。架空';
  assert.deepEqual(compareScript(wide, production).problems.map((p) => [p.where, p.field]), [['S#K-3', 'synopsis']]);
});

test('FR-PROD-STRUCT-017 シーンの一覧でない JSON は、何も比べずに形の誤りにする', () => {
  assert.throws(() => scriptScenesOf({}), /シーンの一覧/);
  assert.throws(() => scriptScenesOf([{location: 'x'}]), /sceneNo/);
});

test('FR-PROD-STRUCT-017 照らすコマンドは --kind script で台本を照らし、GET しか送らず、ずれがあれば終了コード1', async (t) => {
  const {production} = await registered(t);
  const dir = await mkdtemp(join(tmpdir(), 'compare-script-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const ok = join(dir, 'ok.json'), ng = join(dir, 'ng.json');
  await writeFile(ok, JSON.stringify({scenes}));
  const changed = copy(scenes); changed[2].synopsis = '架空の別のあらすじ';
  await writeFile(ng, JSON.stringify(changed));
  const methods = [];
  const fetchImpl = async (url, init) => { methods.push(`${init.method} ${new URL(url).pathname}`); return new Response(JSON.stringify({ok: true, ...production}), {status: 200}); };
  const env = {ON_STAGING_ACCESS_ID: 'fict-id', ON_STAGING_ACCESS_SECRET: 'fict-secret'};
  const run = async (file, extra = []) => { const out = []; const code = await compareMain(['--source', file, '--work-id', '1', ...extra], {env, fetchImpl, stdout: (l) => out.push(l), stderr: (l) => out.push(l)}); return {code, out}; };
  assert.equal((await run(ok, ['--kind', 'script'])).code, 0);
  const bad = await run(ng, ['--kind', 'script']);
  assert.equal(bad.code, 1);
  assert.ok(bad.out.some((l) => l.includes('S#K-3 scene.synopsis')));
  assert.equal(bad.out.join('\n').includes('架空の別のあらすじ'), false);
  assert.deepEqual([...new Set(methods)], ['GET /api/production']);
  assert.equal((await run(ok, ['--kind', 'other'])).code, 2);
  // 日々スケの形として読ませると、形の誤りで 2
  assert.equal((await run(ok)).code, 2);
});

test('FR-PROD-STRUCT-018 「まず登録」のすぐあとに読み戻して照らし、全部の欄が一致すれば ok と数の1行を返す。ずれは S# と欄の名前だけで値を返さない', async (t) => {
  const {request} = await registered(t);
  const verify = await verifyRegisteredScript(request, scenes, 1);
  assert.equal(verify.ok, true);
  assert.deepEqual(verify.problems, []);
  assert.ok(verify.checked >= 15, `比べた欄が少ない: ${verify.checked}`);
  assert.equal(verify.lines[0], `照合: ${verify.checked}欄・一致 ${verify.checked}・不一致 0・欠け 0`);
  const changed = copy(scenes);
  changed[2].synopsis = '架空の別のあらすじ';
  const off = await verifyRegisteredScript(request, changed, 1);
  assert.equal(off.ok, false);
  assert.deepEqual(off.problems, [{area: 'scene', where: 'S#K-3', field: 'synopsis', kind: 'mismatch'}]);
  assert.equal(JSON.stringify(off).includes('架空の別のあらすじ'), false);
});
