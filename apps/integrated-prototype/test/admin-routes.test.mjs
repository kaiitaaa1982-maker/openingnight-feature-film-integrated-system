// 管理画面の論理（admin-model）が、いまのAPIとかみ合うかを確かめる。新しいAPIは足していない。
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {createApi} from '../src/ui/api-client.mjs';
import {
  validateInvitation, realEmailInviteAllowed, REAL_EMAIL_PATTERN, invitationRows, memberRows, proposalView, proposalCounts, analyticsView, defaultExpiryInput,
} from '../src/admin/admin-model.mjs';

async function setup(t) {
  const db = await openTestDb({t});
  const app = createApp({db, mode: 'local'});
  async function as(email) {
    const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
    const cookie = login.headers.get('set-cookie').split(';')[0];
    return createApi({base: '/api', fetchImpl: (url, init = {}) => app.request(url, {...init, headers: {...(init.headers || {}), cookie}})});
  }
  return {db, app, as};
}

test('チーム: 名称で選んだ案件・日本時間の期限で招待し、確定・取り消しの結果が日本語の状態で出る', async (t) => {
  const {db, as} = await setup(t);
  try {
    const admin = await as('admin@openingnight.invalid');
    const {projects} = await admin('/bootstrap');
    const project = projects[0];
    const checked = validateInvitation({email: 'reviewer@pilot.invalid', projectId: project.id, role: 'editor', expiresAt: defaultExpiryInput(new Date(), 7)}, {projects});
    assert.equal(checked.ok, true, JSON.stringify(checked.errors));
    const created = await admin('/team/invitations', {method: 'POST', body: JSON.stringify(checked.payload)});
    assert.equal(created.externalSend, false);

    let team = await admin('/team');
    let rows = invitationRows(team.invitations, projects);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].project_title, project.title);
    assert.equal(rows[0].state.label, '参加の確定待ち');
    assert.equal(rows[0].expires_at, checked.payload.expiresAt, '日本時間で入れた期限がそのまま保存される');

    await admin(`/team/invitations/${rows[0].id}/accept`, {method: 'POST', body: '{}'});
    team = await admin('/team');
    rows = invitationRows(team.invitations, projects);
    assert.equal(rows[0].state.label, '参加済み');
    const member = memberRows(team.members, projects).find((row) => row.email === 'reviewer@pilot.invalid');
    assert.equal(member.project_title, project.title);
    assert.equal(member.active_label, '有効');

    await admin(`/team/invitations/${rows[0].id}/revoke`, {method: 'POST', body: '{}'});
    team = await admin('/team');
    assert.equal(invitationRows(team.invitations, projects)[0].state.label, '取消済み');

    const editor = await as('editor@openingnight.invalid');
    await assert.rejects(() => editor('/team'), (error) => error.kind === 'forbidden', '編集担当はチームを扱えない（画面は理由を出す）');
  } finally {
    await db.close();
  }
});

test('追加項目: 規則で作った候補を業務の言葉で出し、採否は管理者だけ・確認した版でだけ通る', async (t) => {
  const {db, as} = await setup(t);
  try {
    const editor = await as('editor@openingnight.invalid');
    await editor('/proposals/suggest', {method: 'POST', body: JSON.stringify({request: '予告編の完全視聴数を回数で記録したい'})});
    const {rows} = await editor('/proposals');
    assert.equal(rows.length, 1);
    const view = proposalView(rows[0]);
    assert.equal(view.summary, '整数・回・合計');
    assert.equal(view.source, '規則');
    assert.equal(view.statusLabel, '確認待ち');
    assert.equal(view.affected, '宣伝の入力、CSV取込、分析');
    assert.deepEqual(proposalCounts(rows), {all: 1, pending: 1, adopted: 0, rejected: 0});
    await assert.rejects(() => editor(`/proposals/${rows[0].id}/adopt`, {method: 'POST', body: JSON.stringify({hash: rows[0].proposal_hash, baseSchemaVersion: rows[0].base_schema_version})}), (error) => error.kind === 'forbidden');

    const admin = await as('admin@openingnight.invalid');
    await assert.rejects(() => admin(`/proposals/${rows[0].id}/adopt`, {method: 'POST', body: JSON.stringify({hash: 'x', baseSchemaVersion: rows[0].base_schema_version})}), (error) => error.kind === 'conflict');
    await admin(`/proposals/${rows[0].id}/adopt`, {method: 'POST', body: JSON.stringify({hash: rows[0].proposal_hash, baseSchemaVersion: rows[0].base_schema_version})});
    const after = await admin('/proposals');
    assert.equal(proposalView(after.rows[0]).statusLabel, '採用');
    assert.equal(proposalView(after.rows[0]).pending, false);

    const imported = {fieldKey: 'poster_views', label: 'ポスター閲覧数', valueType: 'integer', unit: '回', aggregation: 'sum', meaningReason: '比較のため', affectedApps: ['publicity-form']};
    await admin('/proposals/import', {method: 'POST', body: JSON.stringify(imported)});
    const both = await admin('/proposals');
    assert.equal(proposalView(both.rows.find((row) => row.field_key === 'poster_views')).source, 'AI（JSON取込）');
  } finally {
    await db.close();
  }
});

test('分析: 分析の経路が無い環境では、管理者にも「未接続」と帳票センターへの導線を出す', async (t) => {
  const {db, as} = await setup(t);
  try {
    const admin = await as('admin@openingnight.invalid');
    let error = null;
    try { await admin('/workbench/analytics/status'); } catch (reason) { error = reason; }
    assert.ok(error, '経路が無いときはエラーになる');
    const view = analyticsView({error, role: 'admin'});
    assert.equal(view.state, 'unconfigured');
    assert.equal(view.canSync, false);
    assert.equal(view.showRestart, false);
    assert.equal(view.links[0].page, '帳票センター');
  } finally {
    await db.close();
  }
});

// 招待を取り消した人が組織に残らないこと（会社ルートの plans/2026-12-04-shared-use-operations.md の付録の G1）
async function inviteAndAccept(admin, email, projectId) {
  const payload = {email, projectId, role: 'editor', expiresAt: new Date(Date.now() + 7 * 86400000).toISOString()};
  const created = await admin('/team/invitations', {method: 'POST', body: JSON.stringify(payload)});
  await admin(`/team/invitations/${created.id}/accept`, {method: 'POST', body: '{}'});
  return created.id;
}

async function statusAs(app, email, path) {
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
  if (login.status !== 200) return {login: login.status, status: null};
  const cookie = login.headers.get('set-cookie').split(';')[0];
  return {login: 200, status: (await app.request(path, {headers: {cookie}})).status};
}

test('FR-ADMIN-TEAM-001 ほかの案件の在籍が無い人の招待を取り消すと、組織の在籍も外れ、次からログインも読み取りもできない', async (t) => {
  const {db, app, as} = await setup(t);
  const admin = await as('admin@openingnight.invalid');
  const {projects} = await admin('/bootstrap');
  const email = 'guest-one@pilot.invalid';
  const id = await inviteAndAccept(admin, email, projects[0].id);
  assert.deepEqual(await statusAs(app, email, '/api/bootstrap'), {login: 200, status: 200}, '取り消す前は入れる');

  await admin(`/team/invitations/${id}/revoke`, {method: 'POST', body: '{}'});
  const member = (await admin('/team')).members.find((row) => row.email === email);
  assert.equal(Number(member.active), 0, '組織の在籍が無効になる');
  assert.deepEqual(await statusAs(app, email, '/api/bootstrap'), {login: 403, status: null}, '取り消したあとはログインできない');
});

test('FR-ADMIN-TEAM-002 ほかの案件の在籍が残る人は、1つの招待を取り消しても組織に残り、最後の在籍を外すと組織からも外れる', async (t) => {
  const {db, app, as} = await setup(t);
  const admin = await as('admin@openingnight.invalid');
  await admin('/projects', {method: 'POST', body: JSON.stringify({code: 'FICT-TEAM-2', title: '架空の2つ目の案件', status: 'active'})});
  const {projects} = await admin('/bootstrap');
  assert.equal(projects.length >= 2, true, '案件が2つある');
  const email = 'guest-two@pilot.invalid';
  const first = await inviteAndAccept(admin, email, projects[0].id);
  const second = await inviteAndAccept(admin, email, projects[1].id);

  await admin(`/team/invitations/${first}/revoke`, {method: 'POST', body: '{}'});
  let rows = (await admin('/team')).members.filter((row) => row.email === email);
  assert.deepEqual(rows.map((row) => [Number(row.active), Number(row.project_id)]), [[1, Number(projects[1].id)]], '残った案件の在籍だけがあり、組織の在籍は有効のまま');
  assert.deepEqual(await statusAs(app, email, '/api/bootstrap'), {login: 200, status: 200});

  await admin(`/team/invitations/${second}/revoke`, {method: 'POST', body: '{}'});
  rows = (await admin('/team')).members.filter((row) => row.email === email);
  assert.deepEqual(rows.map((row) => [Number(row.active), row.project_id]), [[0, null]], '最後の案件の在籍を外すと組織の在籍も無効になる');
  assert.deepEqual(await statusAs(app, email, '/api/bootstrap'), {login: 403, status: null});
});

// 実在のメールでの招待（会社ルートの plans/2026-12-04-shared-use-operations.md の付録の G5・Q10）
const realInvite = (projectId, email) => ({method: 'POST', body: JSON.stringify({email, projectId, role: 'editor', expiresAt: new Date(Date.now() + 7 * 86400000).toISOString()})});

test('FR-ADMIN-TEAM-003 本番の組織で人のログインの管理者は、実在の形のメールで招待を準備でき、画面にもそれが許されると知らせる', async (t) => {
  const {db, as} = await setup(t);
  const admin = await as('admin@openingnight.invalid');
  const {projects} = await admin('/bootstrap');
  const {user} = await admin('/session');
  await db.run("UPDATE organizations SET kind='real' WHERE id=?", [user.orgId]);

  assert.equal((await admin('/team')).realEmailAllowed, true);
  const created = await admin('/team/invitations', realInvite(projects[0].id, 'Collaborator@Example.com'));
  assert.equal(created.externalSend, false, '招待のメールは送らない');
  const row = (await admin('/team')).invitations.find((inv) => inv.id === created.id);
  assert.equal(row.email, 'collaborator@example.com', '小文字にそろえて保存する');
  assert.deepEqual(validateInvitation({email: 'collaborator@example.com', projectId: projects[0].id, role: 'editor', expiresAt: defaultExpiryInput(new Date(), 7)}, {projects, realEmailAllowed: true}).errors, {});
});

test('FR-ADMIN-TEAM-004 デモの組織では、実在の形のメールの招待を断り、架空のメール（.invalid）だけを受け付ける', async (t) => {
  const {db, app, as} = await setup(t);
  const admin = await as('admin@openingnight.invalid');
  const {projects} = await admin('/bootstrap');
  assert.equal((await admin('/team')).realEmailAllowed, false);
  await assert.rejects(() => admin('/team/invitations', realInvite(projects[0].id, 'collaborator@example.com')), (error) => error.status === 400);
  assert.equal((await db.all("SELECT id FROM invitations WHERE email='collaborator@example.com'")).length, 0, '断った招待は残らない');
  assert.equal(validateInvitation({email: 'collaborator@example.com', projectId: projects[0].id, role: 'editor', expiresAt: defaultExpiryInput(new Date(), 7)}, {projects}).errors.email,
    '架空のメール（末尾が .invalid）だけを使えます（例: reviewer@pilot.invalid）');
  const fake = await admin('/team/invitations', realInvite(projects[0].id, 'reviewer@pilot.invalid'));
  assert.equal(typeof fake.id, 'number');
});

test('FR-ADMIN-TEAM-004 実在のメールで招けるのは、本番の組織・人のログイン・管理者の3つがそろうときだけ', () => {
  const person = {org_kind: 'real', auth_kind: 'person', role: 'admin'};
  assert.equal(realEmailInviteAllowed(person), true);
  assert.equal(realEmailInviteAllowed({...person, org_kind: 'demo'}), false, 'デモの組織');
  assert.equal(realEmailInviteAllowed({...person, auth_kind: undefined, via: 'service_token'}), false, 'AI のサービストークン');
  assert.equal(realEmailInviteAllowed({...person, role: 'editor'}), false, '編集担当');
  assert.equal(realEmailInviteAllowed(null), false);
});

test('FR-ADMIN-TEAM-005 取り消して在籍が無効になった人は、別の役割で招き直して確定でき、有効な人の役割は招待の確定で変わらない', async (t) => {
  const {app, as} = await setup(t);
  const admin = await as('admin@openingnight.invalid');
  const {projects} = await admin('/bootstrap');
  const email = 'guest-role@pilot.invalid';
  const first = await inviteAndAccept(admin, email, projects[0].id);
  await admin(`/team/invitations/${first}/revoke`, {method: 'POST', body: '{}'});

  const again = await admin('/team/invitations', {method: 'POST', body: JSON.stringify({email, projectId: projects[0].id, role: 'production', expiresAt: new Date(Date.now() + 7 * 86400000).toISOString()})});
  await admin(`/team/invitations/${again.id}/accept`, {method: 'POST', body: '{}'});
  const login = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
  assert.equal(login.status, 200);
  assert.equal((await login.json()).user.role, 'production', '新しい役割で入れる');

  const editorEmail = 'editor@openingnight.invalid';
  const other = await admin('/team/invitations', {method: 'POST', body: JSON.stringify({email: editorEmail, projectId: projects[0].id, role: 'production', expiresAt: new Date(Date.now() + 7 * 86400000).toISOString()})});
  await assert.rejects(() => admin(`/team/invitations/${other.id}/accept`, {method: 'POST', body: '{}'}), (error) => error.status === 409, '有効なメンバーの役割は招待の確定で変えない');
});

test('FR-ADMIN-TEAM-006 招待の準備・確定・取り消しを監査の記録に残し、メールは記録に入れない', async (t) => {
  const {db, as} = await setup(t);
  const admin = await as('admin@openingnight.invalid');
  const {projects} = await admin('/bootstrap');
  const email = 'guest-audit@pilot.invalid';
  const id = await inviteAndAccept(admin, email, projects[0].id);
  await admin(`/team/invitations/${id}/revoke`, {method: 'POST', body: '{}'});
  const rows = await db.all("SELECT action, entity_id, detail_json FROM audit_log WHERE entity_type='invitation' AND entity_id=? ORDER BY id", [String(id)]);
  assert.deepEqual(rows.map((row) => row.action), ['create', 'accept', 'revoke']);
  const details = rows.map((row) => JSON.parse(row.detail_json));
  assert.deepEqual(details[0], {projectId: Number(projects[0].id), role: 'editor', realEmail: false});
  assert.deepEqual(details[1], {projectId: Number(projects[0].id), role: 'editor'});
  assert.deepEqual(details[2], {projectId: Number(projects[0].id), accepted: true});
  assert.equal(rows.some((row) => row.detail_json.includes(email)), false, 'メールを記録に入れない');
});

test('FR-ADMIN-TEAM-007 同じ役割で別の案件や同じ案件の招待を確定しても、組織と案件の在籍の期限は長いほうを残す', async (t) => {
  const {db, as} = await setup(t);
  const admin = await as('admin@openingnight.invalid');
  await admin('/projects', {method: 'POST', body: JSON.stringify({code: 'FICT-TEAM-7', title: '架空の別の案件', status: 'active'})});
  const {projects} = await admin('/bootstrap');
  const email = 'guest-expiry@pilot.invalid';
  const long = new Date(Date.now() + 30 * 86400000).toISOString(), short = new Date(Date.now() + 3 * 86400000).toISOString();
  for (const [projectId, expiresAt] of [[projects[0].id, long], [projects[1].id, short]]) {
    const created = await admin('/team/invitations', {method: 'POST', body: JSON.stringify({email, projectId, role: 'editor', expiresAt})});
    await admin(`/team/invitations/${created.id}/accept`, {method: 'POST', body: '{}'});
  }
  const row = await db.get('SELECT m.expires_at FROM memberships m JOIN users u ON u.id=m.user_id WHERE u.email=?', [email]);
  assert.equal(row.expires_at, long, '短い招待で在籍の期限を縮めない');
  const again = await admin('/team/invitations', {method: 'POST', body: JSON.stringify({email, projectId: projects[0].id, role: 'editor', expiresAt: short})});
  await admin(`/team/invitations/${again.id}/accept`, {method: 'POST', body: '{}'});
  const project = await db.get('SELECT pm.expires_at FROM project_memberships pm JOIN users u ON u.id=pm.user_id WHERE u.email=? AND pm.project_id=?', [email, projects[0].id]);
  assert.equal(project.expires_at, long, '同じ案件へ短い期限で招き直しても、案件の在籍の期限を縮めない');
});

test('FR-ADMIN-TEAM-008 同じ人を同じ案件へ招き直しても、二度目の取り消しで在籍が外れ、確定待ちの招待は二重に作れない', async (t) => {
  const {app, as} = await setup(t);
  const admin = await as('admin@openingnight.invalid');
  const {projects} = await admin('/bootstrap');
  const email = 'guest-twice@pilot.invalid';
  const first = await inviteAndAccept(admin, email, projects[0].id);
  await admin(`/team/invitations/${first}/revoke`, {method: 'POST', body: '{}'});
  const second = await inviteAndAccept(admin, email, projects[0].id);
  assert.equal((await statusAs(app, email, '/api/bootstrap')).status, 200, '招き直した人は入れる');
  await admin(`/team/invitations/${second}/revoke`, {method: 'POST', body: '{}'});
  assert.deepEqual(await statusAs(app, email, '/api/bootstrap'), {login: 403, status: null}, '二度目の取り消しでも外れる');

  const pending = await admin('/team/invitations', realInvite(projects[0].id, email));
  await assert.rejects(() => admin('/team/invitations', realInvite(projects[0].id, email)), (error) => error.status === 409 && error.message.includes('確定待ち'), '確定待ちが既にある');
  await admin(`/team/invitations/${pending.id}/revoke`, {method: 'POST', body: '{}'});
  const third = await admin('/team/invitations', realInvite(projects[0].id, email));
  assert.equal(typeof third.id, 'number', '取り消したあとは招き直せる');
});

test('FR-ADMIN-TEAM-009 実在のメールの形は、@ の前が記号を含む文字を点でつなぐ形で、ドメインの各部が英数字で始まり英数字で終わるものだけ', () => {
  for (const ok of ['a@example.com', 'a.b+c@sub-domain.example.co.jp', 'x@xn--eckwd4c7c.xn--zckzah', "o'brien@example.com", 'a_b@example.com']) assert.equal(REAL_EMAIL_PATTERN.test(ok), true, ok);
  for (const ng of ['a@-example.com', 'a@example-.com', 'a@example', 'a@exa_mple.com', 'a@.example.com', 'a@example..com', 'a..b@example.com', '.a@example.com', 'a.@example.com']) assert.equal(REAL_EMAIL_PATTERN.test(ng), false, ng);
});

test('FR-ADMIN-TEAM-010 取り消しで組織の在籍を外すとき、期限の切れた案件の在籍は残っていないとみなし、案件の在籍を既に外された人の組織の在籍は触らない', async (t) => {
  const {db, app, as} = await setup(t);
  const admin = await as('admin@openingnight.invalid');
  await admin('/projects', {method: 'POST', body: JSON.stringify({code: 'FICT-TEAM-10', title: '架空の別の案件', status: 'active'})});
  const {projects} = await admin('/bootstrap');
  const email = 'guest-expired@pilot.invalid';
  const keep = await inviteAndAccept(admin, email, projects[0].id);
  await inviteAndAccept(admin, email, projects[1].id);
  await db.run("UPDATE project_memberships SET expires_at='2000-01-01T00:00:00.000Z' WHERE project_id=? AND user_id=(SELECT id FROM users WHERE email=?)", [projects[1].id, email]);
  await admin(`/team/invitations/${keep}/revoke`, {method: 'POST', body: '{}'});
  assert.deepEqual(await statusAs(app, email, '/api/bootstrap'), {login: 403, status: null}, '残りが期限切れだけなら組織の在籍も外す');

  const other = 'guest-removed@pilot.invalid';
  const id = await inviteAndAccept(admin, other, projects[0].id);
  await db.run('DELETE FROM project_memberships WHERE user_id=(SELECT id FROM users WHERE email=?)', [other]);
  await admin(`/team/invitations/${id}/revoke`, {method: 'POST', body: '{}'});
  const row = await db.get('SELECT m.active FROM memberships m JOIN users u ON u.id=m.user_id WHERE u.email=?', [other]);
  assert.equal(Number(row.active), 1, 'この招待の案件の在籍が既に無い人は、取り消しで組織の在籍を変えない');
});

test('FR-ADMIN-TEAM-011 取り消すあいだに招待の状態が変わったら、何も書かずに 409 で断る', async (t) => {
  const {db, as} = await setup(t);
  const admin = await as('admin@openingnight.invalid');
  const {projects} = await admin('/bootstrap');
  const email = 'guest-race@pilot.invalid';
  const created = await admin('/team/invitations', realInvite(projects[0].id, email));
  const original = db.get.bind(db);
  // 取り消しが招待を読んだ直後に、別の管理者が確定した形を作る
  db.get = async (sql, params) => {
    const row = await original(sql, params);
    if (/^SELECT \* FROM invitations WHERE org_id=\? AND id=\?$/.test(sql)) { db.get = original; await admin(`/team/invitations/${created.id}/accept`, {method: 'POST', body: '{}'}); }
    return row;
  };
  await assert.rejects(() => admin(`/team/invitations/${created.id}/revoke`, {method: 'POST', body: '{}'}), (error) => error.status === 409 && error.message.includes('状態が変わりました'));
  db.get = original;
  assert.equal((await db.get('SELECT status FROM invitations WHERE id=?', [created.id])).status, 'accepted', '取り消しは書かれていない');
  const audits = await db.all("SELECT action FROM audit_log WHERE entity_type='invitation' AND entity_id=? ORDER BY id", [String(created.id)]);
  assert.deepEqual(audits.map((row) => row.action), ['create', 'accept']);

  // 同時に準備した2つ目: 確定待ちの確かめを通ったあとに、表の一意の制約で断られる形
  const other = 'guest-race2@pilot.invalid';
  await admin('/team/invitations', realInvite(projects[0].id, other));
  db.get = async (sql, params) => (/status='pending'/.test(sql) && params?.includes(other) ? null : original(sql, params));
  await assert.rejects(() => admin('/team/invitations', realInvite(projects[0].id, other)), (error) => error.status === 409 && error.message.includes('確定待ち'));
  db.get = original;
  assert.equal((await db.all("SELECT id FROM invitations WHERE email=?", [other])).length, 1, '2つ目は残らない');
});
