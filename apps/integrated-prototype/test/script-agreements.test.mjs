// 台本の確認版への合意（src/production/script-agreements/、移行 20261203T0037_script_agreements）。期待値は要件
// docs/requirements/production/schedule-commit.md の FR-PROD-SCHED-065・066 から手で書いた。架空のデータだけを使う
import test from 'node:test';
import assert from 'node:assert/strict';
import {Hono} from 'hono';
import {openTestDb} from './test-db.mjs';
import {registerScriptAgreementRoutes} from '../src/production/script-agreements/script-agreements-routes.mjs';
import {registerWorkQueueRoutes} from '../src/work-queue.mjs';

const bad = (c, error, status = 400, details) => c.json({ok: false, error, details}, status);

async function fixture({t}) {
  const db = await openTestDb({t});
  // 作品1の台本の原本（架空）と確認版1。監督は編集担当（2）、助監督と脚本家は制作担当（3）。脚本家はまだ付けない
  await db.batch([
    {sql: `INSERT INTO workflow_raw_artifacts(id,org_id,project_id,work_id,kind,file_name,byte_length,raw_sha256,original_base64,extractor_name,extractor_version,extraction_json,extraction_status,created_by)
      VALUES(501,1,1,1,'script','架空の台本.pdf',3,'aaa','YWFh','test','1','{}','extracted',1)`, params: []},
    {sql: "INSERT INTO workflow_script_reviews(id,org_id,artifact_id,work_id,version_no,scenes_json,review_hash,reviewed_by) VALUES(601,1,501,1,1,'[]','h1',1)", params: []},
    {sql: "INSERT INTO work_role_grants(id,org_id,work_id,user_id,role_code,kind,granted_by) VALUES(1,1,1,2,'director','grant',1),(2,1,1,3,'assistant_director','grant',1)", params: []},
  ]);
  const app = new Hono();
  app.use('/api/*', async (c, next) => {
    c.set('identity', {org_id: Number(c.req.header('x-org') || 1), user_id: Number(c.req.header('x-user') || 1), role: c.req.header('x-role') || 'admin'});
    await next();
  });
  const permittedProjects = async (_db, identity) => _db.all('SELECT id FROM projects WHERE org_id=?', [identity.org_id]);
  registerScriptAgreementRoutes(app, {db, bad, body: (c) => c.req.json(), permittedProjects});
  registerWorkQueueRoutes(app, {db, permittedProjects, settlementWork: async () => false});
  async function req(path, {method = 'GET', payload, as} = {}) {
    const who = {admin: {}, director: {'x-role': 'editor', 'x-user': '2'}, ad: {'x-role': 'production', 'x-user': '3'}, other: {'x-org': '2', 'x-user': '4'}}[as || 'admin'];
    const response = await app.request(`/api${path}`, {method, headers: {'content-type': 'application/json', ...who}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    return {status: response.status, data: await response.json()};
  }
  return {db, req};
}
const agree = (req, reviewId, roleCode, as) => req(`/production/script-reviews/${reviewId}/agreements`, {method: 'POST', payload: {roleCode}, as});
const role = (status, code) => status.roles.find((r) => r.roleCode === code);

test('FR-PROD-SCHED-065 監督・助監督・脚本家の役目の人が役目ごとに合意を押し、合意の行を追記で残す。1人が2つの役目なら役目ごとに押す', async (t) => {
  const {db, req} = await fixture({t});
  await db.run("INSERT INTO work_role_grants(id,org_id,work_id,user_id,role_code,kind,granted_by) VALUES(3,1,1,3,'writer','grant',1)");
  const first = (await req('/production/works/1/script-agreements', {as: 'ad'})).data.reviews[0];
  assert.deepEqual([first.fileName, first.versionNo, first.complete, first.waitingRoles], ['架空の台本.pdf', 1, false, ['監督', '助監督', '脚本家']]);
  assert.deepEqual([role(first, 'director').canAgree, role(first, 'assistant_director').canAgree, role(first, 'writer').canAgree], [false, true, true], '自分の役目だけ押せる');
  assert.equal((await agree(req, 601, 'assistant_director', 'ad')).status, 201);
  assert.equal((await agree(req, 601, 'writer', 'ad')).status, 201, '同じ人がもう1つの役目でも押す');
  assert.equal((await agree(req, 601, 'writer', 'ad')).status, 409, '同じ役目で二度は押せない');
  assert.equal((await agree(req, 601, 'director', 'ad')).status, 403, '持っていない役目では押せない');
  assert.equal((await agree(req, 601, 'director', 'director')).status, 201);
  const done = (await req('/production/works/1/script-agreements')).data.reviews[0];
  assert.deepEqual([done.complete, role(done, 'director').agreedBy.map((a) => a.userName)], [true, ['編集担当']]);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM script_review_agreements WHERE org_id=1')).n), 3);
  await assert.rejects(db.run('UPDATE script_review_agreements SET role_code=? WHERE org_id=1', ['director']), (e) => e.dbError?.kind === 'raise');
  await assert.rejects(db.run('DELETE FROM script_review_agreements WHERE org_id=1'), (e) => e.dbError?.kind === 'raise');
  // 役目を持たない人の行は DB も断る（管理者 1 は脚本家の役目を持たない）
  await assert.rejects(db.run("INSERT INTO script_review_agreements(id,org_id,work_id,review_id,role_code,user_id) VALUES(99,1,1,601,'writer',1)"), (e) => e.dbError?.kind === 'raise');
  // 入力の形・別の組織・無い版・知らない欄
  assert.equal((await agree(req, 601, 'producer', 'ad')).status, 400);
  assert.equal((await req('/production/script-reviews/601/agreements', {method: 'POST', payload: {roleCode: 'director', extra: 1}, as: 'director'})).status, 400);
  assert.equal((await req('/production/works/1/script-agreements', {as: 'other'})).status, 403);
  assert.equal((await agree(req, 999, 'director', 'director')).status, 403);
  const audit = (await db.all("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='script_review_agreement' ORDER BY id")).map((r) => JSON.parse(r.detail_json).roleCode);
  assert.deepEqual(audit, ['assistant_director', 'writer', 'director']);
});

test('FR-PROD-SCHED-066 新しい確認版を保存したら合意はやり直しになり、役目の人がいない役目があれば「合意できない」をホームに出す', async (t) => {
  const {db, req} = await fixture({t});
  // 脚本家がいないので合意できない（ホームは赤）
  const before = (await req('/production/works/1/script-agreements')).data.reviews[0];
  assert.deepEqual(before.missingRoles, ['脚本家']);
  let item = (await req('/work-queue?today=2026-12-01', {as: 'ad'})).data.items.find((x) => x.id === 'script-agreements');
  assert.deepEqual([item.count, item.tone], [1, 'bad']);
  assert.match(item.rows[0].detail, /合意できない（脚本家の役目の人がいない）/);
  // 脚本家を付けて3者が合意すると、ホームの項目は消える
  await db.run("INSERT INTO work_role_grants(id,org_id,work_id,user_id,role_code,kind,granted_by) VALUES(3,1,1,3,'writer','grant',1)");
  await agree(req, 601, 'director', 'director');
  item = (await req('/work-queue?today=2026-12-01', {as: 'ad'})).data.items.find((x) => x.id === 'script-agreements');
  assert.deepEqual([item.tone, item.rows[0].detail.includes('合意待ち（助監督・脚本家）')], ['warn', true]);
  await agree(req, 601, 'assistant_director', 'ad');
  await agree(req, 601, 'writer', 'ad');
  assert.equal((await req('/work-queue?today=2026-12-01', {as: 'ad'})).data.items.find((x) => x.id === 'script-agreements').count, 0);
  // 新しい確認版（第2版）を保存すると、前の版の合意を引き継がない。古い版には押せない
  await db.run("INSERT INTO workflow_script_reviews(id,org_id,artifact_id,work_id,version_no,scenes_json,review_hash,reviewed_by) VALUES(602,1,501,1,2,'[]','h2',1)");
  const after = (await req('/production/works/1/script-agreements')).data.reviews;
  assert.deepEqual(after.map((r) => [r.versionNo, r.complete, r.waitingRoles.length]), [[2, false, 3]], '原本ごとの最新の版だけを出す');
  const old = await agree(req, 601, 'director', 'director');
  assert.equal(old.status, 409);
  assert.match(old.data.error, /新しい確認版/);
});
