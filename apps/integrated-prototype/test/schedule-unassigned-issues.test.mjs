// 日程案の未割当を、撮影の重大な課題としてホームと制作の香盤に出す（src/production/schedule-issues/）。
// 期待値は要件 docs/requirements/production/schedule-commit.md の FR-PROD-SCHED-025・094 から手で書いた。架空のデータだけを使う
import test from 'node:test';
import assert from 'node:assert/strict';
import {Hono} from 'hono';
import {openTestDb} from './test-db.mjs';
import {registerWorkflowRoutes} from '../src/workflow.mjs';
import {registerUnassignedRoutes} from '../src/production/schedule-issues/unassigned-routes.mjs';
import {reasonsBySceneId, unassignedIssues} from '../src/production/schedule-issues/unassigned-model.mjs';
import {registerWorkQueueRoutes} from '../src/work-queue.mjs';

const canonical = (value) => JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));
const sha256 = async (value) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map((x) => x.toString(16).padStart(2, '0')).join('');
const bad = (c, error, status = 400, details) => c.json({ok: false, error, details}, status);

async function fixture({t}) {
  const db = await openTestDb({t});
  const app = new Hono();
  app.use('/api/*', async (c, next) => {
    c.set('identity', {org_id: Number(c.req.header('x-org') || 1), user_id: 1, role: c.req.header('x-role') || 'admin', noProjects: c.req.header('x-no-projects') === '1', auth_kind: 'person'});
    await next();
  });
  const permittedProjects = async (_db, identity) => (identity.noProjects ? [] : _db.all('SELECT id FROM projects WHERE org_id=?', [identity.org_id]));
  const settlementWork = async (identity, workId) => db.get('SELECT id,project_id FROM works WHERE org_id=? AND id=?', [identity.org_id, workId]);
  const extractDocument = async ({name, base64}) => ({name, byteLength: Buffer.from(base64, 'base64').length, rawSha256: await sha256(base64), extractorName: 'test-local', extractorVersion: '1', status: 'extracted', documentType: 'text', text: '', scenes: []});
  registerWorkflowRoutes(app, {db, bad, body: (c) => c.req.json(), canonical, sha256, nowIso: () => new Date().toISOString(), permittedProjects, settlementWork, extractDocument});
  registerUnassignedRoutes(app, {db, bad, body: (c) => c.req.json(), permittedProjects});
  registerWorkQueueRoutes(app, {db, permittedProjects, settlementWork});
  async function req(path, {method = 'GET', payload, headers = {}} = {}) {
    const response = await app.request(`/api${path}`, {method, headers: {'content-type': 'application/json', ...headers}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    return {status: response.status, data: await response.json()};
  }
  return {db, req};
}

// 架空の台本を確定する。WF-U1 は架空A が出る（どの日も不可）ので未割当、WF-U2 は撮影日に入る
async function commitWithUnassigned(req) {
  const script = await req('/workflow/artifacts/extract', {method: 'POST', payload: {kind: 'script', workId: 1, name: 'kakuu-unassigned.txt', base64: Buffer.from('架空の台本 未割当').toString('base64')}});
  const review = await req(`/workflow/scripts/${script.data.artifactId}/review`, {method: 'PUT', payload: {scenes: [
    {sceneNo: 'WF-U1', location: '架空港', dayNight: 'D', synopsis: '', cast: ['架空A'], estimatedMinutes: 60},
    {sceneNo: 'WF-U2', location: '架空港', dayNight: 'D', synopsis: '', cast: ['架空B'], estimatedMinutes: 60},
  ]}});
  const preview = await req(`/workflow/scripts/${script.data.artifactId}/schedule-preview`, {method: 'POST', payload: {reviewId: review.data.reviewId, unit: 'A班',
    dates: [{date: '2099-03-01', budgetMinutes: 120}], availability: {cast: {架空A: [], 架空B: ['2099-03-01']}, locations: {架空港: ['2099-03-01']}}}});
  const done = await req(`/workflow/scripts/${script.data.artifactId}/commit`, {method: 'POST', payload: {token: preview.data.token, confirmed: true}});
  assert.equal(done.status, 201, JSON.stringify(done.data));
  return script.data.artifactId;
}

test('FR-PROD-SCHED-025 日程案の未割当は、作品の一覧とホームに S#・場所・理由つきの重大な課題として出て、撮影日に割り当てると消える', async (t) => {
  const {db, req} = await fixture({t});
  const queue = async (headers) => Object.fromEntries((await req('/work-queue?today=2099-02-01', {headers})).data.items.map((item) => [item.id, item]));
  assert.equal((await req('/workflow/unassigned-scenes?workId=1')).data.count, 0);
  await commitWithUnassigned(req);
  const listed = await req('/workflow/unassigned-scenes?workId=1');
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.data.issues.map((x) => [x.sceneNo, x.location, x.reason]), [['WF-U1', '架空港', '時間予算・出演者・場所の候補日を同時に満たす日がありません']]);
  // ホーム: 重大な課題（bad）。撮影日に割り当てていないシーンの項目とは二重に出さない
  const items = await queue();
  assert.deepEqual([items['schedule-unassigned'].count, items['schedule-unassigned'].tone, items['schedule-unassigned'].page], [1, 'bad', '制作']);
  assert.deepEqual(items['schedule-unassigned'].rows.map((row) => [row.label, row.workId]), [['S#WF-U1・架空港', 1]]);
  assert.match(items['schedule-unassigned'].rows[0].detail, /時間予算・出演者・場所の候補日を同時に満たす日がありません$/);
  assert.equal(items['unassigned-scenes'].rows.some((row) => row.label.startsWith('S#WF-U1')), false, '二重に出さない');
  // 別の組織・案件の権限の無い人には出さない
  assert.equal((await req('/workflow/unassigned-scenes?workId=1', {headers: {'x-org': '2'}})).status, 403);
  assert.equal((await req('/workflow/unassigned-scenes?workId=1', {headers: {'x-no-projects': '1'}})).status, 403);
  assert.equal((await queue({'x-no-projects': '1'}))['schedule-unassigned'].count, 0);
  assert.equal((await req('/workflow/unassigned-scenes')).status, 400);
  // 日々スケで撮影日に割り当てると課題から外れる
  const scene = await db.get("SELECT id FROM scenes WHERE org_id=1 AND scene_no='WF-U1'");
  const day = await db.get("SELECT id FROM shooting_days WHERE org_id=1 AND work_id=1 AND shoot_date='2099-03-01'");
  const next = Number((await db.get('SELECT COALESCE(MAX(id),0)+1 AS n FROM day_scene_assignments')).n);
  await db.run("INSERT INTO day_scene_assignments(id,org_id,work_id,shooting_day_id,scene_id,sequence_order,outcome,notes) VALUES(?,1,1,?,?,99,'planned','架空の手での割当')", [next, day.id, scene.id]);
  assert.equal((await req('/workflow/unassigned-scenes?workId=1')).data.count, 0);
  assert.equal((await queue())['schedule-unassigned'].count, 0);
});

test('FR-PROD-SCHED-025 課題にするのは日程案の控えの未割当に載ったシーンだけで、「まず登録」の控えと読めない控えは課題にしない', () => {
  const row = (scene_no, proposal) => ({id: scene_no.length, work_id: 1, scene_no, location: null, proposal_json: typeof proposal === 'string' ? proposal : JSON.stringify(proposal)});
  const issues = unassignedIssues([
    row('1', {algorithmVersion: 'rule-based-1', unassigned: [{sceneNo: '1', reason: '所要時間が未入力です'}]}),
    row('22', {algorithmVersion: 'rule-based-1', unassigned: [{sceneNo: '1', reason: 'ほかのシーン'}]}),
    row('333', {algorithmVersion: 'register-only-1', unassigned: [{sceneNo: '333', reason: '日程はあとで決める'}]}),
    row('4444', '{壊れた'),
    row('55555', {unassigned: [{sceneNo: '55555'}]}),
  ]);
  assert.deepEqual(issues.map((x) => [x.sceneNo, x.reason]), [['1', '所要時間が未入力です'], ['55555', '理由の記録なし']]);
  assert.deepEqual([...reasonsBySceneId(issues)], [[1, '所要時間が未入力です'], [5, '理由の記録なし']]);
});

test('FR-PROD-SCHED-094 未割当のシーンは、登録済みの撮影日を選んでその日の最後に足せ、課題から外れる。古い版・もう入っているシーン・権限の無い人は何も書かずに断る', async (t) => {
  const {db, req} = await fixture({t});
  await commitWithUnassigned(req);
  const scene = await db.get("SELECT id FROM scenes WHERE org_id=1 AND scene_no='WF-U1'");
  const day = await db.get("SELECT id,version FROM shooting_days WHERE org_id=1 AND work_id=1 AND shoot_date='2099-03-01'");
  const before = await db.all('SELECT scene_id,sequence_order FROM day_scene_assignments WHERE org_id=1 AND shooting_day_id=? ORDER BY sequence_order', [day.id]);
  const assign = (payload, headers) => req('/workflow/unassigned-scenes/assign', {method: 'POST', payload, headers});
  const count = async () => Number((await db.get('SELECT COUNT(*) AS n FROM day_scene_assignments WHERE org_id=1')).n);
  const n = await count();
  // 形の違う要求・権限の無い人・古い版は、何も書かずに断る
  assert.equal((await assign({dayId: day.id, sceneIds: [scene.id]})).status, 400);
  assert.equal((await assign({dayId: day.id, version: Number(day.version), sceneIds: []})).status, 400);
  assert.equal((await assign({dayId: day.id, version: Number(day.version), sceneIds: ['x']})).status, 400);
  // 知らない欄（画面の欄の名前の取り違え・AI の打ち間違い）は、欄の名前を添えて何も書かずに断る
  const unknown = await assign({dayId: day.id, version: Number(day.version), sceneIds: [scene.id], sceneId: scene.id});
  assert.equal(unknown.status, 400);
  assert.deepEqual(unknown.data.details.errors.map((e) => e.field), ['sceneId']);
  assert.match(unknown.data.error, /sceneId: 知らない欄です（受け付ける欄: dayId・version・sceneIds）/);
  assert.equal((await assign({dayId: day.id, version: Number(day.version), sceneIds: [scene.id]}, {'x-org': '2'})).status, 403);
  assert.equal((await assign({dayId: day.id, version: Number(day.version), sceneIds: [scene.id]}, {'x-no-projects': '1'})).status, 403);
  const stale = await assign({dayId: day.id, version: Number(day.version) + 5, sceneIds: [scene.id]});
  assert.equal(stale.status, 409);
  assert.match(stale.data.error, /撮影日が更新されました/);
  assert.equal(await count(), n);
  // 足す: その日の最後に入り、撮影日の版が1つ上がり、課題から外れる
  const done = await assign({dayId: day.id, version: Number(day.version), sceneIds: [scene.id, scene.id]});
  assert.equal(done.status, 201, JSON.stringify(done.data));
  assert.deepEqual([done.data.version, done.data.added], [Number(day.version) + 1, ['WF-U1']]);
  assert.equal(done.data.message, '2099-03-01 に S#WF-U1 を足しました');
  const after = await db.all('SELECT scene_id,sequence_order,outcome FROM day_scene_assignments WHERE org_id=1 AND shooting_day_id=? ORDER BY sequence_order', [day.id]);
  assert.deepEqual(after.slice(0, before.length).map((r) => [Number(r.scene_id), Number(r.sequence_order)]), before.map((r) => [Number(r.scene_id), Number(r.sequence_order)]), '前からの割当は変えない');
  assert.deepEqual([Number(after.at(-1).scene_id), Number(after.at(-1).sequence_order), after.at(-1).outcome], [Number(scene.id), before.length + 1, 'planned']);
  assert.equal((await req('/workflow/unassigned-scenes?workId=1')).data.count, 0);
  const audit = JSON.parse((await db.get("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='shooting_day' AND entity_id=? ORDER BY id DESC LIMIT 1", [String(day.id)])).detail_json);
  assert.deepEqual([audit.appendUnassigned, audit.sceneIds], [true, [Number(scene.id)]]);
  // もう入っているシーンは、新しい版でも断る
  const again = await assign({dayId: day.id, version: done.data.version, sceneIds: [scene.id]});
  assert.equal(again.status, 409);
  assert.match(again.data.error, /撮影日に入れられないシーン/);
});
