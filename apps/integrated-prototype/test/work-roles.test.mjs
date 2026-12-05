// 作品ごとの役目（src/production/work-roles/、移行 20261130T0538_work_roles）。期待値は要件 docs/requirements/production/schedule-commit.md の
// FR-PROD-SCHED-062・063 と、会社ルートの plans/2026-11-11-cast-list.md の決めること #3 から手で書いた。架空のデータだけを使う
import test from 'node:test';
import assert from 'node:assert/strict';
import {Hono} from 'hono';
import {openTestDb} from './test-db.mjs';
import {registerWorkRoleRoutes} from '../src/production/work-roles/work-roles-routes.mjs';
import {activeRoles, holdsRole, normalizeEndInput, normalizeGrantInput, ROLE_CODES} from '../src/production/work-roles/work-roles-model.mjs';

const bad = (c, error, status = 400, details) => c.json({ok: false, error, details}, status);

async function fixture({t}) {
  const db = await openTestDb({t});
  // 案件に入っていない組織の利用者（架空）
  await db.run("INSERT INTO users(id,email,display_name) VALUES(50,'nobody@openingnight.invalid','案件外の編集担当')");
  await db.run("INSERT INTO memberships(org_id,user_id,role) VALUES(1,50,'editor')");
  const app = new Hono();
  app.use('/api/*', async (c, next) => {
    c.set('identity', {org_id: Number(c.req.header('x-org') || 1), user_id: Number(c.req.header('x-user') || 1), role: c.req.header('x-role') || 'admin', noProjects: c.req.header('x-no-projects') === '1'});
    await next();
  });
  const permittedProjects = async (_db, identity) => (identity.noProjects ? [] : _db.all('SELECT id FROM projects WHERE org_id=?', [identity.org_id]));
  registerWorkRoleRoutes(app, {db, bad, body: (c) => c.req.json(), nowIso: () => '2026-11-11T00:00:00.000Z', permittedProjects});
  async function req(path, {method = 'GET', payload, headers = {}} = {}) {
    const response = await app.request(`/api${path}`, {method, headers: {'content-type': 'application/json', ...headers}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    return {status: response.status, data: await response.json()};
  }
  return {db, req};
}
const count = async (db) => Number((await db.get('SELECT COUNT(*) AS n FROM work_role_grants WHERE org_id=1')).n);

test('FR-PROD-SCHED-062 管理者は案件に入っている人に役目を付けて外せ、いまの役目は終了の無い付与の行から導き、記録は追記で残る', async (t) => {
  const {db, req} = await fixture({t});
  const empty = await req('/production/works/1/roles');
  assert.equal(empty.status, 200);
  assert.deepEqual([empty.data.roles, empty.data.canEdit], [[], true]);
  assert.deepEqual(empty.data.members.map((m) => m.id), [1, 2, 3], '管理者と、案件に入っている人（利用者の番号の順）。案件外の編集担当は出ない');
  const ad = await req('/production/works/1/roles', {method: 'POST', payload: {userId: 3, roleCode: 'assistant_director', seat: 'chief', reason: '架空の撮影で'}});
  assert.equal(ad.status, 201, JSON.stringify(ad.data));
  assert.equal((await req('/production/works/1/roles', {method: 'POST', payload: {userId: 3, roleCode: 'production_dept'}})).status, 201, '1人が複数の役目を持てる');
  assert.equal((await req('/production/works/1/roles', {method: 'POST', payload: {userId: 2, roleCode: 'director'}})).status, 201);
  const listed = await req('/production/works/1/roles');
  assert.deepEqual(listed.data.roles.map((r) => [r.roleLabel, r.seatLabel, r.userName]),
    [['監督', null, '編集担当'], ['助監督', 'チーフ', '制作担当'], ['制作部', null, '制作担当']], '役目の語彙の順');
  // 同じ人・同じ役目は、外すまで付け直せない
  const dup = await req('/production/works/1/roles', {method: 'POST', payload: {userId: 3, roleCode: 'assistant_director'}});
  assert.equal(dup.status, 409);
  assert.match(dup.data.error, /もう付いています/);
  // 外すと、いまの役目から消え、付け直せる。付与の行は残り、終了の行が足される
  const ended = await req(`/production/work-roles/${ad.data.id}/end`, {method: 'POST', payload: {reason: '交代'}});
  assert.equal(ended.status, 201);
  assert.deepEqual((await req('/production/works/1/roles')).data.roles.map((r) => r.roleCode), ['director', 'production_dept']);
  assert.equal((await req(`/production/work-roles/${ad.data.id}/end`, {method: 'POST', payload: {}})).status, 409, '二度は外せない');
  assert.equal((await req('/production/works/1/roles', {method: 'POST', payload: {userId: 3, roleCode: 'assistant_director', seat: 'second'}})).status, 201);
  assert.equal(await count(db), 5, '付与4行と終了1行。書き換えない');
  const audit = (await db.all("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='work_role_grant' ORDER BY id")).map((r) => JSON.parse(r.detail_json));
  assert.deepEqual(audit.map((a) => [a.kind, a.roleCode]), [['grant', 'assistant_director'], ['grant', 'production_dept'], ['grant', 'director'], ['end', 'assistant_director'], ['grant', 'assistant_director']]);
});

test('FR-PROD-SCHED-063 付けられる・外せるのは管理者だけで、相手は案件に入っている人か管理者。語彙の外の役目・助監督でない席次は断り、別の組織・権限の無い人には見せない', async (t) => {
  const {db, req} = await fixture({t});
  // 編集担当・制作担当は見られるが付けられない
  const asEditor = await req('/production/works/1/roles', {headers: {'x-role': 'editor', 'x-user': '2'}});
  assert.deepEqual([asEditor.status, asEditor.data.canEdit, asEditor.data.members], [200, false, []]);
  assert.equal((await req('/production/works/1/roles', {method: 'POST', payload: {userId: 3, roleCode: 'art'}, headers: {'x-role': 'editor', 'x-user': '2'}})).status, 403);
  // 付与済みの役目を外せるのも管理者だけ。存在しない番号の 403 より先に、実在する付与へ届いてから断る
  const granted = await req('/production/works/1/roles', {method: 'POST', payload: {userId: 3, roleCode: 'costume'}});
  assert.equal(granted.status, 201, JSON.stringify(granted.data));
  const afterGrant = await count(db);
  for (const headers of [{'x-role': 'editor', 'x-user': '2'}, {'x-role': 'production', 'x-user': '3'}]) {
    const ended = await req(`/production/work-roles/${granted.data.id}/end`, {method: 'POST', payload: {reason: '交代'}, headers});
    assert.equal(ended.status, 403, JSON.stringify({headers, ended}));
    assert.match(ended.data.error, /管理者だけ/, JSON.stringify(ended.data));
  }
  assert.equal(await count(db), afterGrant, '管理者以外が外そうとしても終了の行は足さない');
  // 案件に入っていない人には付けられない
  const outsider = await req('/production/works/1/roles', {method: 'POST', payload: {userId: 50, roleCode: 'art'}});
  assert.equal(outsider.status, 409);
  assert.match(outsider.data.error, /案件に入っている人/);
  // 入力の形
  for (const payload of [{userId: 3, roleCode: 'gaffer'}, {roleCode: 'art'}, {userId: 3, roleCode: 'art', seat: 'chief'}, {userId: 3, roleCode: 'assistant_director', seat: 'fourth'}, {userId: 3, roleCode: 'art', reason: 'x'.repeat(501)}]) {
    assert.equal((await req('/production/works/1/roles', {method: 'POST', payload})).status, 400, JSON.stringify(payload));
  }
  // 別の組織・権限の無い人・無い作品
  assert.equal((await req('/production/works/1/roles', {headers: {'x-org': '2', 'x-user': '4'}})).status, 403);
  assert.equal((await req('/production/works/1/roles', {headers: {'x-no-projects': '1', 'x-role': 'editor', 'x-user': '2'}})).status, 403);
  assert.equal((await req('/production/works/999/roles')).status, 403);
  assert.equal(await count(db), afterGrant, '断ったときは、管理者の付与以外は何も書かない');
});

test('FR-PROD-SCHED-062 役目の行は DB が書き換え・削除を断り、終了の行は同じ作品・人・役目の付与の行だけを指せる', async (t) => {
  const {db, req} = await fixture({t});
  const granted = await req('/production/works/1/roles', {method: 'POST', payload: {userId: 3, roleCode: 'catering'}});
  const id = granted.data.id;
  await assert.rejects(db.run('UPDATE work_role_grants SET role_code=? WHERE id=?', ['art', id]), (e) => e.dbError?.kind === 'raise');
  await assert.rejects(db.run('DELETE FROM work_role_grants WHERE id=?', [id]), (e) => e.dbError?.kind === 'raise');
  // 別の人を指す終了の行は断る
  await assert.rejects(db.run("INSERT INTO work_role_grants(id,org_id,work_id,user_id,role_code,kind,ends_grant_id,granted_by) VALUES(900,1,1,2,'catering','end',?,1)", [id]), (e) => e.dbError?.kind === 'raise');
  // 席次は助監督だけ、終了の行は指す先が要る
  await assert.rejects(db.run("INSERT INTO work_role_grants(id,org_id,work_id,user_id,role_code,seat,kind,granted_by) VALUES(901,1,1,2,'art','chief','grant',1)"), (e) => e.dbError?.kind === 'check');
  // 指す先の無い終了の行は、トリガーか CHECK が断る（BEFORE INSERT のトリガーが先に当たる）
  await assert.rejects(db.run("INSERT INTO work_role_grants(id,org_id,work_id,user_id,role_code,kind,granted_by) VALUES(902,1,1,2,'art','end',1)"), (e) => ['raise', 'check'].includes(e.dbError?.kind));
});

test('FR-PROD-SCHED-063 役目の語彙は11種で、いまの役目と、ある人がある役目を持つかを導ける', () => {
  assert.deepEqual(ROLE_CODES.map((r) => r.label), ['監督', '助監督', '脚本家', 'プロデューサー', '制作プロデューサー', '制作部', '美術', '衣装', 'スクリプター', '食事の担当', '健康情報の閲覧']);
  const rows = [
    {id: 1, user_id: 3, role_code: 'assistant_director', seat: 'second', kind: 'grant'},
    {id: 2, user_id: 3, role_code: 'production_dept', kind: 'grant'},
    {id: 3, user_id: 3, role_code: 'production_dept', kind: 'end', ends_grant_id: 2},
    {id: 4, user_id: 5, role_code: 'assistant_director', seat: 'chief', kind: 'grant'},
  ];
  const active = activeRoles(rows);
  assert.deepEqual(active.map((r) => [r.id, r.seat]), [[4, 'chief'], [1, 'second']], 'チーフが先。外した役目は出ない');
  assert.equal(holdsRole(active, 3, ['assistant_director', 'production_dept']), true);
  assert.equal(holdsRole(active, 3, ['production_dept']), false);
  assert.deepEqual(normalizeGrantInput({userId: '3', roleCode: 'assistant_director', seat: '', reason: '  '}), {userId: 3, roleCode: 'assistant_director', seat: null, reason: null});
  assert.throws(() => normalizeGrantInput({userId: 3, roleCode: 'director', role: 'director'}), /role: 知らない欄です/, '知らない欄は黙って捨てない');
  assert.throws(() => normalizeEndInput({reason: '交代', endedAt: '2026-11-26'}), /endedAt: 知らない欄です/);
  assert.deepEqual(normalizeEndInput({reason: ' 交代 '}), {reason: '交代'});
});
