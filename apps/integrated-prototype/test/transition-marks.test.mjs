// 撮影日×シーンの切り替えの印（連続した流れ・準備が要る役。移行 20261127T0930。計画 plans/2026-11-24-shooting-transitions.md の手順4b）。
// 制作の保存と読み出し・送らない保存で残ること・入力の拒否・日々スケの JSON からの取り込みを、SQLite と PostgreSQL の両方で確かめる。データは架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {createClient, importCallSheets} from '../scripts/import-call-sheets.mjs';
import {checkCallSheetJson} from '../src/production/call-sheet-source-check.mjs';
import {DEFAULT_TRANSITION_RULES} from '../src/production/transition-model.mjs';

const source = JSON.parse(await readFile(new URL('../demo-fixtures/call-sheets/call-sheets-demo.json', import.meta.url), 'utf8'));
const readPdf = async (name) => new TextEncoder().encode(`%PDF-1.4 架空 ${name}`);

async function setup(t) {
  const db = await openTestDb({t}), app = createApp({db, mode: 'local'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email: 'admin@openingnight.invalid'})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  return {db, app, cookie, call: createClient({app, cookie})};
}
// 架空の見本を取り込んでから、作品の制作情報を読む
async function imported(t, src = source) {
  const ctx = await setup(t);
  const result = await importCallSheets(ctx.call, src, {readPdf});
  const read = () => ctx.call('GET', `/production?workId=${result.workId}`);
  const save = async (graph) => {
    const now = await read();
    return ctx.app.request(`/api/production/${result.workId}`, {method: 'PUT', headers: {cookie: ctx.cookie, 'content-type': 'application/json', 'If-Match': String(now.version)}, body: JSON.stringify(graph)});
  };
  return {...ctx, workId: result.workId, read, save};
}
const graphOf = (p) => ({characters: p.characters, locations: p.locations.map(({parkings, ...l}) => l), locationPlans: p.locationPlans, sceneDetails: p.sceneDetails,
  appearances: p.appearances, looks: p.looks, sceneLooks: p.sceneLooks, daySlots: p.daySlots, calls: p.calls});
const marksOf = (p) => p.transitionMarks.map((m) => `${m.day_id}:${p.scenes.find((s) => s.id === m.scene_id).scene_no}:${m.continuous ? 'C' : '-'}:${m.prep_keys.join('+')}`).sort();

test('FR-PROD-SCHED-125 日々スケの行の continuous と prep は、取り込みでその撮影日×シーンの印になり、制作の読み出しに出る', async (t) => {
  const src = structuredClone(source);
  // 架空の見本の決（day1-final）で、S#2・S#3 の行を連続にし、葵の準備が要るとする
  const final = src.sheets.find((s) => s.file === 'day1-final.pdf');
  const row = final.rows.find((r) => r.s && r.s.includes('2') && !r.again);
  row.continuous = true; row.prep = ['aoi'];
  assert.deepEqual(checkCallSheetJson(src), []);
  const {read} = await imported(t, src);
  const p = await read();
  const day1 = p.days.find((d) => d.shoot_date === final.date).id;
  assert.deepEqual(marksOf(p), [`${day1}:2:C:aoi`, `${day1}:3:C:aoi`]);
  // 決まりと準備の分は、版が無いので既定値と空で返る
  assert.deepEqual(p.transitions.rules, JSON.parse(JSON.stringify(DEFAULT_TRANSITION_RULES)));
  assert.equal(p.transitions.sources.scene_change, null);
  assert.deepEqual(p.transitions.prep, {});
});

test('FR-PROD-SCHED-125 印を送らない保存では印が残り、送った保存では送った印に入れ替わる', async (t) => {
  const src = structuredClone(source);
  const final = src.sheets.find((s) => s.file === 'day1-final.pdf');
  Object.assign(final.rows.find((r) => r.s && r.s.includes('2') && !r.again), {continuous: true});
  const {read, save} = await imported(t, src);
  const before = await read();
  assert.equal(before.transitionMarks.length, 2);
  // 印を送らない（前の画面・ほかの入口）
  assert.equal((await save(graphOf(before))).status, 200);
  assert.deepEqual(marksOf(await read()), marksOf(before));
  // 1つだけ送ると、それだけになる
  const one = before.transitionMarks[0];
  assert.equal((await save({...graphOf(before), transitionMarks: [one]})).status, 200);
  assert.equal((await read()).transitionMarks.length, 1);
  // 空の配列を送れば消える
  assert.equal((await save({...graphOf(before), transitionMarks: []})).status, 200);
  assert.deepEqual((await read()).transitionMarks, []);
});

test('FR-PROD-SCHED-125 出ていない役の準備・別作品の撮影日・真偽でない連続の印は 422 で何も書かない', async (t) => {
  const {read, save} = await imported(t);
  const p = await read();
  const day = p.days[0], sceneOnDay = p.scenes.find((s) => s.id === day.assignments[0].scene_id);
  const notIn = p.characters.find((c) => !p.appearances.some((a) => a.scene_id === sceneOnDay.id && a.character_key === c.key));
  assert.ok(notIn, '見本にそのシーンに出ない役がいる');
  for (const mark of [
    {day_id: day.id, scene_id: sceneOnDay.id, continuous: false, prep_keys: [notIn.key]},
    {day_id: 99999, scene_id: sceneOnDay.id, continuous: true, prep_keys: []},
    {day_id: day.id, scene_id: sceneOnDay.id, continuous: 'yes', prep_keys: []},
  ]) {
    const r = await save({...graphOf(p), transitionMarks: [mark]});
    assert.equal(r.status, 422, JSON.stringify(mark));
  }
  assert.deepEqual((await read()).transitionMarks, []);
});

test('FR-PROD-SCHED-125 日々スケの prep は、その行の cast にいない役なら場所と許す役を返して止める', () => {
  const src = structuredClone(source);
  const row = src.sheets[0].rows[0];
  row.prep = ['ren'];
  row.continuous = 'yes';
  const problems = checkCallSheetJson(src).map((p) => [p.field, p.path, p.message]);
  assert.deepEqual(problems, [
    ['continuous', '$.sheets[0].rows[0].continuous', 'true か false にする（分からなければ書かない）'],
    ['prep', '$.sheets[0].rows[0].prep', '準備が要る役 ren がこの行の cast にいない'],
  ]);
});
