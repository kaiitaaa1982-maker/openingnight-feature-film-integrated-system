// 日々スケの JSON と取り込んだあとの制作情報の照合（src/production/call-sheet-compare-model.mjs）。
// 架空の日々スケ（demo-fixtures/call-sheets/call-sheets-demo.json）を試験の DB に取り込んで読み戻し、欄ごとに比べる。データは架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {createClient, importCallSheets, printVerify} from '../scripts/import-call-sheets.mjs';
import {verifyImportedCallSheets} from '../src/production/call-sheet-verify.mjs';
import {compareCallSheets, compareReportLines} from '../src/production/call-sheet-compare-model.mjs';
import {main as compareMain} from '../scripts/compare-call-sheets.mjs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';

const source = JSON.parse(await readFile(new URL('../demo-fixtures/call-sheets/call-sheets-demo.json', import.meta.url), 'utf8'));
const readPdf = async (name) => new TextEncoder().encode(`%PDF-1.4 架空 ${name}`);
const copy = (value) => JSON.parse(JSON.stringify(value));

async function imported(t, doc = source) {
  const db = await openTestDb({t}), app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: 'admin@openingnight.invalid'})});
  const call = createClient({app, cookie: login.headers.get('set-cookie').split(';')[0]});
  const {workId} = await importCallSheets(call, doc, {readPdf});
  return {db, production: await call('GET', `/production?workId=${workId}`)};
}

test('FR-PROD-SCHED-127 取り込んだ日々スケは、シーン・撮影日の並びと時刻・帯・入り時間・印の全部の欄が JSON と一致する', async (t) => {
  const {production} = await imported(t);
  const report = compareCallSheets(source, production);
  assert.deepEqual(report.problems, []);
  assert.equal(report.mismatched, 0);
  assert.ok(report.checked > 40, `比べた欄が少ない: ${report.checked}`);
  assert.equal(report.matched, report.checked);
  assert.equal(compareReportLines(report)[0], `照合: ${report.checked}欄・一致 ${report.checked}・不一致 0・欠け 0`);
});

test('FR-PROD-SCHED-127 JSON とずれた欄は、場所（日付・S#・役の番号）と欄の名前で出し、値は頼んだときだけ載せる', async (t) => {
  const {production} = await imported(t);
  const changed = copy(source);
  const lastDay1 = changed.sheets.filter((s) => s.date === '2026-11-02').at(-1);
  const sceneRow = lastDay1.rows.find((r) => !r.slot && !r.again && r.s.includes('1'));
  sceneRow.synopsis = '架空の別のあらすじ';
  lastDay1.calls[0].time = '05:55';
  const report = compareCallSheets(changed, production);
  const firstWho = lastDay1.calls[0].who[0];
  const firstKey = firstWho.startsWith('@') ? changed.groups[firstWho.slice(1)][0] : firstWho;
  const roleNo = changed.characters.findIndex((c) => c.key === firstKey) + 1;
  assert.ok(report.problems.some((p) => p.area === 'call' && p.where === `2026-11-02 役${roleNo}` && p.field === 'call_time' && p.kind === 'mismatch'));
  // 支度完了の印のある入りは支度完了の時刻も入り時間と同じなので、入り時間をずらすと両方がずれる
  const expectedFields = ['call.call_time', ...(lastDay1.calls[0].ready ? ['call.ready_time'] : []), 'scene.synopsis'];
  assert.deepEqual([...new Set(report.problems.map((p) => `${p.area}.${p.field}`))].sort(), expectedFields.sort());
  assert.ok(report.problems.find((p) => p.field === 'synopsis').where === 'S#1');
  // 値は既定では載せない（人名・あらすじを報告に写さない）
  assert.equal(JSON.stringify(report).includes('架空の別のあらすじ'), false);
  const withValues = compareCallSheets(changed, production, {withValues: true});
  assert.equal(withValues.problems.find((p) => p.field === 'synopsis').expected, '架空の別のあらすじ');
});

test('FR-PROD-SCHED-127 文字の欄（あらすじ・帯の名前）は全角と半角・空白の続きの揺れを同じとみて、字の違いは不一致に出す', async (t) => {
  const {production} = await imported(t);
  const loose = copy(source);
  const lastDay1 = loose.sheets.filter((s) => s.date === '2026-11-02').at(-1);
  const sceneRow = lastDay1.rows.find((r) => !r.slot && !r.again && r.s.includes('1'));
  const slotRow = lastDay1.rows.find((r) => r.slot);
  // 半角の英数字・記号を全角に、空白を全角の空白と続きに変える（NFKC で戻る形）
  const wide = (text) => text.replace(/[!-~]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0xfee0)).replace(/ /g, '\u3000\u3000');
  sceneRow.synopsis = ` ${wide(sceneRow.synopsis)}　`;
  slotRow.label = wide(slotRow.label);
  assert.deepEqual(compareCallSheets(loose, production).problems, []);
  // 字が違えば不一致（揺れでない違いは隠さない）
  sceneRow.synopsis = `${sceneRow.synopsis}架空`;
  assert.deepEqual(compareCallSheets(loose, production).problems.map((p) => [p.where, p.field, p.kind]), [['S#1', 'synopsis', 'mismatch']]);
});

test('FR-PROD-SCHED-127 入っていない撮影日・シーンは欠けとして数え、並びの数の違いも出す', async (t) => {
  const {production} = await imported(t);
  const dropped = copy(production);
  dropped.days = dropped.days.filter((d) => d.shoot_date !== '2026-11-04');
  dropped.scenes = dropped.scenes.filter((s) => s.scene_no !== '5');
  const report = compareCallSheets(source, dropped);
  assert.ok(report.problems.some((p) => p.area === 'day' && p.where === '2026-11-04' && p.kind === 'missing'));
  assert.ok(report.problems.some((p) => p.area === 'scene' && p.where === 'S#5' && p.field === 'scene_no' && p.kind === 'missing'));
  const shorter = copy(production);
  const day1 = shorter.days.find((d) => d.shoot_date === '2026-11-02');
  day1.assignments = day1.assignments.slice(0, 1);
  const report2 = compareCallSheets(source, shorter);
  assert.ok(report2.problems.some((p) => p.area === 'day' && p.where === '2026-11-02' && p.field === 'assignments' && p.kind === 'mismatch'));
});

test('FR-PROD-SCHED-127 切り替えの印（連続・準備が要る役）と行のロケ地も照らし、入っていない印は不一致に出す', async (t) => {
  const marked = copy(source);
  const sheet = marked.sheets.filter((s) => s.date === '2026-11-02').at(-1);
  const row = sheet.rows.filter((r) => !r.slot && !r.again).at(-1);
  row.continuous = true;
  row.loc = marked.locations.at(-1).key;
  const {production} = await imported(t, marked);
  assert.deepEqual(compareCallSheets(marked, production).problems, []);
  const noMarks = {...copy(production), transitionMarks: []};
  const report = compareCallSheets(marked, noMarks);
  assert.deepEqual([...new Set(report.problems.map((p) => `${p.area}.${p.field}`))], ['mark.continuous']);
  const otherLoc = copy(production);
  for (const d of otherLoc.sceneDetails) d.location_key = '__none__';
  assert.ok(compareCallSheets(marked, otherLoc).problems.some((p) => p.area === 'scene' && p.field === 'loc'));
});

test('FR-PROD-SCHED-127 照らすコマンドは staging の制作情報を読むだけで、ずれがあれば終了コード1・欄の名前だけを出す', async (t) => {
  const {production} = await imported(t);
  const dir = await mkdtemp(join(tmpdir(), 'compare-cs-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const changed = copy(source);
  changed.sheets.filter((s) => s.date === '2026-11-02').at(-1).rows.find((r) => !r.slot && !r.again && r.s.includes('1')).synopsis = '架空の別のあらすじ';
  const okFile = join(dir, 'ok.json'), ngFile = join(dir, 'ng.json');
  await writeFile(okFile, JSON.stringify(source));
  await writeFile(ngFile, JSON.stringify(changed));
  const methods = [];
  const fetchImpl = async (url, init) => {
    methods.push(`${init.method} ${new URL(url).pathname}`);
    return new Response(JSON.stringify({ok: true, ...production}), {status: 200, headers: {'content-type': 'application/json'}});
  };
  const env = {ON_STAGING_ACCESS_ID: 'fict-id', ON_STAGING_ACCESS_SECRET: 'fict-secret'};
  const run = async (file) => { const out = []; const code = await compareMain(['--source', file, '--work-id', '7'], {env, fetchImpl, stdout: (l) => out.push(l), stderr: (l) => out.push(l)}); return {code, out}; };
  const ok = await run(okFile);
  assert.equal(ok.code, 0, ok.out.join('\n'));
  assert.match(ok.out[0], /不一致 0・欠け 0/);
  const ng = await run(ngFile);
  assert.equal(ng.code, 1);
  assert.ok(ng.out.some((l) => l.includes('S#1 scene.synopsis')));
  assert.equal(ng.out.join('\n').includes('架空の別のあらすじ'), false);
  assert.deepEqual([...new Set(methods)], ['GET /api/production']);
  assert.equal((await compareMain(['--source', okFile], {env, fetchImpl, stdout() {}, stderr() {}})), 2);
});

test('FR-PROD-SCHED-133 取り込んだすぐあとに読み戻して照らし、全部の欄が一致すれば ok と数の1行を返す', async (t) => {
  const db = await openTestDb({t}), app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: 'admin@openingnight.invalid'})});
  const call = createClient({app, cookie: login.headers.get('set-cookie').split(';')[0]});
  const {workId} = await importCallSheets(call, source, {readPdf});
  const verify = await verifyImportedCallSheets(call, source, workId);
  assert.equal(verify.ok, true);
  assert.deepEqual(verify.problems, []);
  assert.ok(verify.checked > 40, `比べた欄が少ない: ${verify.checked}`);
  assert.equal(verify.lines[0], `照合: ${verify.checked}欄・一致 ${verify.checked}・不一致 0・欠け 0`);
});

test('FR-PROD-SCHED-133 取り込んだあとの照合でずれがあれば ok でなく、場所と欄の名前だけを返して値は返さない。道具は終了コード1にする', async (t) => {
  const db = await openTestDb({t}), app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: 'admin@openingnight.invalid'})});
  const call = createClient({app, cookie: login.headers.get('set-cookie').split(';')[0]});
  const {workId} = await importCallSheets(call, source, {readPdf});
  // 取り込んだあとに誰かが香盤を直した形（JSON の側を変えて同じことを作る）
  const changed = copy(source);
  const lastDay1 = changed.sheets.filter((s) => s.date === '2026-11-02').at(-1);
  lastDay1.rows.find((r) => !r.slot && !r.again && r.s.includes('1')).synopsis = '架空の別のあらすじ';
  const verify = await verifyImportedCallSheets(call, changed, workId);
  assert.equal(verify.ok, false);
  assert.deepEqual(verify.problems, [{area: 'scene', where: 'S#1', field: 'synopsis', kind: 'mismatch'}]);
  assert.equal(JSON.stringify(verify).includes('架空の別のあらすじ'), false);
  assert.match(verify.lines[0], /不一致 1・欠け 0$/);
  const out = [], err = [];
  assert.equal(printVerify(verify, {stdout: (l) => out.push(l), stderr: (l) => err.push(l)}), 1);
  assert.deepEqual(out, []);
  assert.ok(err.some((l) => l.includes('scene.synopsis')) && err.some((l) => l.includes('ずれがあった')));
  const fine = await verifyImportedCallSheets(call, source, workId);
  assert.equal(printVerify(fine, {stdout: (l) => out.push(l), stderr: (l) => err.push(l)}), 0);
  assert.equal(out.length, 1);
});

test('FR-PROD-SCHED-134 画面の照合は、照らした段・欄ごとの数・ずれた欄の JSON とシステムの値・その日の原本を出す。道具の出力（lines）には値を載せない', async (t) => {
  const db = await openTestDb({t}), app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: 'admin@openingnight.invalid'})});
  const call = createClient({app, cookie: login.headers.get('set-cookie').split(';')[0]});
  const {workId} = await importCallSheets(call, source, {readPdf});
  const {buildVerifyView, formatValue} = await import('../src/production/call-sheet-verify-view.mjs');
  // ずれの無いとき: 段の2→3→4 は確かめ済み、1→2（AI の読み取り）はまだ。欄ごとの数の和は全体の数
  const fine = buildVerifyView(await verifyImportedCallSheets(call, source, workId, {withValues: true}));
  assert.deepEqual(fine.stages.map((s) => s.state), [null, 'unchecked', 'ok', 'ok']);
  assert.equal(fine.groups.reduce((sum, g) => sum + g.checked, 0), fine.checked);
  assert.ok(fine.groups.some((g) => g.label === 'シーン' && g.rows.some((r) => r.label === 'あらすじ')));
  assert.deepEqual(fine.rows, []);
  // 1つずらす: あらすじの行に JSON とシステムの値が並び、その日の原本が付く。数のまとまりの「あらすじ」にずれが1
  const changed = copy(source);
  const lastDay1 = changed.sheets.filter((s) => s.date === '2026-11-02').at(-1);
  lastDay1.rows.find((r) => !r.slot && !r.again && r.s.includes('1')).synopsis = '架空の別のあらすじ';
  const verify = await verifyImportedCallSheets(call, changed, workId, {withValues: true});
  assert.equal(verify.lines.join('\n').includes('架空の別のあらすじ'), false, '道具の行には値を載せない');
  const documents = [{document_id: 41, file_name: lastDay1.file, dated_on: lastDay1.date}];
  const view = buildVerifyView(verify, {sheets: changed.sheets, documents});
  assert.deepEqual(view.stages.map((s) => s.state), [null, 'unchecked', 'ng', 'ng']);
  assert.equal(view.rows.length, 1);
  assert.deepEqual([view.rows[0].where, view.rows[0].area, view.rows[0].label, view.rows[0].kind, view.rows[0].expected], ['S#1', 'シーン', 'あらすじ', '不一致', '架空の別のあらすじ']);
  assert.notEqual(view.rows[0].actual, '架空の別のあらすじ');
  assert.equal(view.rows[0].document, null, 'S# の行は日付を持たないので原本を付けない');
  assert.equal(view.groups.find((g) => g.area === 'scene').rows.find((r) => r.field === 'synopsis').problems, 1);
  // 日付つきの場所は、その日の最後の版の原本を指す
  const timed = buildVerifyView({...verify, problems: [{area: 'day', where: `${lastDay1.date} #1`, field: 'planned_start', kind: 'mismatch', expected: `${lastDay1.date}T08:00`, actual: `${lastDay1.date}T08:30`}]}, {sheets: changed.sheets, documents});
  assert.deepEqual([timed.rows[0].label, timed.rows[0].expected, timed.rows[0].actual, timed.rows[0].document?.id], ['予定の始まり', '08:00', '08:30', 41]);
  assert.deepEqual([formatValue('cast', []), formatValue('x', null), formatValue('x', undefined), formatValue('page_eighths', 11), formatValue('continuous', true)], ['（なし）', '（空）', '（無い）', '11/8頁', 'あり']);
});
