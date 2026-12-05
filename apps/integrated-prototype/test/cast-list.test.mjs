// キャスト一覧（src/production/cast/、移行 20261202T0600_cast_members）。期待値は要件 docs/requirements/production/cast-list.md の
// FR-PROD-CAST-001〜009・029・039〜043 と、会社ルートの plans/2026-11-11-cast-list.md の決めること #4・#5 から手で書いた。架空のデータだけを使う
import test from 'node:test';
import assert from 'node:assert/strict';
import {Hono} from 'hono';
import {openTestDb} from './test-db.mjs';
import {registerCastRoutes} from '../src/production/cast/cast-routes.mjs';
import {characterCast, readCastInput} from '../src/production/cast/cast-model.mjs';
import {readWorkCastNames} from '../src/production/cast/cast-store.mjs';

const bad = (c, error, status = 400, details) => c.json({ok: false, error, details}, status);

async function fixture({t}) {
  const db = await openTestDb({t});
  // 作品1の役（架空）と、案件に入っていない組織の利用者
  await db.run("INSERT INTO production_characters(org_id,work_id,key,name,actor_name) VALUES(1,1,'role:hana','花',NULL),(1,1,'role:sora','空','架空の俳優'),(1,1,'role:umi','海',NULL)");
  await db.run("INSERT INTO users(id,email,display_name) VALUES(50,'nobody@openingnight.invalid','案件外の編集担当')");
  await db.run("INSERT INTO memberships(org_id,user_id,role) VALUES(1,50,'editor')");
  // 制作担当（3）に作品1の制作部の役目
  await db.run("INSERT INTO work_role_grants(id,org_id,work_id,user_id,role_code,kind,granted_by) VALUES(1,1,1,3,'production_dept','grant',1)");
  const app = new Hono();
  app.use('/api/*', async (c, next) => {
    c.set('identity', {org_id: Number(c.req.header('x-org') || 1), user_id: Number(c.req.header('x-user') || 1), role: c.req.header('x-role') || 'admin'});
    await next();
  });
  // 案件1に入っているのは管理者・編集担当（2）・制作担当（3）。案件外の 50 には何も見せない
  const permittedProjects = async (_db, identity) => (identity.user_id === 50 ? [] : _db.all('SELECT id FROM projects WHERE org_id=?', [identity.org_id]));
  registerCastRoutes(app, {db, bad, body: (c) => c.req.json(), permittedProjects});
  async function req(path, {method = 'GET', payload, as} = {}) {
    const who = {admin: {}, editor: {'x-role': 'editor', 'x-user': '2'}, production: {'x-role': 'production', 'x-user': '3'}, outsider: {'x-role': 'editor', 'x-user': '50'}, other: {'x-org': '2', 'x-user': '4'}}[as || 'admin'];
    const response = await app.request(`/api${path}`, {method, headers: {'content-type': 'application/json', ...who}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    return {status: response.status, data: await response.json()};
  }
  return {db, req};
}
const cast = {name: '架空 花子', nameKana: 'かくう はなこ', phone: '000-0000-0000', email: 'hanako@openingnight.invalid', agencyPartnerId: 1, favoriteFood: '架空の果物',
  smokes: false, canSmokeOnScreen: true, notes: '架空の備考',
  managers: [{name: '架空 一郎', phone: '000-1111-1111'}, {name: '架空 二郎', email: 'jiro@openingnight.invalid'}],
  cmConflicts: [{industry: '飲料', company: '架空飲料', startsOn: '2026-01-01', endsOn: '2026-12-31', note: '架空の炭酸'}]};

test('FR-PROD-CAST-001 FR-PROD-CAST-006 FR-PROD-CAST-007 FR-PROD-CAST-008 キャストは1人1件で役に ID で結び、名前を直すと結んだ役に新しい名前が出る。役の行を入れ直しても結び付きは切れない', async (t) => {
  const {db, req} = await fixture({t});
  const created = await req('/production/cast', {method: 'POST', payload: {...cast, link: {workId: 1, characterKey: 'role:hana'}}});
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.deepEqual((await readWorkCastNames(db, 1, 1)).map((r) => [r.character_key, r.cast_name]), [['role:hana', '架空 花子']]);
  // 同じキャストを2つ目の役にも結べる（1人が複数の役を演じてよい。FR-PROD-CAST-042）
  assert.equal((await req('/production/works/1/cast-links', {method: 'POST', payload: {characterKey: 'role:umi', castId: created.data.id}})).status, 201);
  const renamed = await req(`/production/cast/${created.data.id}`, {method: 'PUT', payload: {...cast, name: '架空 花代', version: 1}});
  assert.equal(renamed.status, 200, JSON.stringify(renamed.data));
  assert.deepEqual((await readWorkCastNames(db, 1, 1)).map((r) => r.cast_name).sort(), ['架空 花代', '架空 花代'], '名前を書き写した行は無く、両方の役に新しい名前');
  // 制作画面の保存と同じく、役の行を消して入れ直す（役名も直す）。役の ID（key）が同じなら結び付きは残る
  await db.batch([{sql: 'DELETE FROM production_characters WHERE org_id=1 AND work_id=1', params: []},
    {sql: "INSERT INTO production_characters(org_id,work_id,key,name) VALUES(1,1,'role:hana','花（改名）'),(1,1,'role:sora','空'),(1,1,'role:umi','海')", params: []}]);
  const listed = await req('/production/cast');
  assert.deepEqual(listed.data.cast[0].roles.map((r) => r.characterName).sort(), ['海', '花（改名）']);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM cast_members WHERE org_id=1')).n), 1, '組織の中で1件');
  // 別の組織には見せない
  const other = await req('/production/cast', {as: 'other'});
  assert.deepEqual([other.status, other.data.cast], [200, []]);
});

test('FR-PROD-CAST-029 連絡先・事務所・マネージャー・好きな食べ物・タバコは、管理者と結んだ作品の制作部・助監督にだけ返り、直せる', async (t) => {
  const {db, req} = await fixture({t});
  const {data: {id}} = await req('/production/cast', {method: 'POST', payload: {...cast, link: {workId: 1, characterKey: 'role:hana'}}});
  const editor = (await req('/production/cast', {as: 'editor'})).data.cast[0];
  assert.equal(editor.name, '架空 花子', '案件に入っている人は名前と役と CM の競合案件を見られる');
  assert.equal(editor.contactsHidden, true);
  for (const field of ['phone', 'email', 'agencyName', 'favoriteFood', 'smokes', 'canSmokeOnScreen', 'notes', 'managers']) assert.equal(field in editor, false, `${field} の値を返さない`);
  assert.equal(JSON.stringify(editor).includes('000-0000-0000'), false);
  assert.equal(editor.cmConflicts.length, 1);
  assert.equal((await req(`/production/cast/${id}`, {method: 'PUT', payload: {...cast, version: 1}, as: 'editor'})).status, 403, '役目の無い人は直せない');
  // 制作部の役目を持つ制作担当は見られて直せる
  const production = (await req('/production/cast', {as: 'production'})).data.cast[0];
  assert.deepEqual([production.contactsHidden, production.phone, production.managers.length], [false, '000-0000-0000', 2]);
  assert.equal((await req(`/production/cast/${id}`, {method: 'PUT', payload: {...cast, phone: '000-2222-2222', version: 1}, as: 'production'})).status, 200);
  // 役目を外すと見られない
  await db.run("INSERT INTO work_role_grants(id,org_id,work_id,user_id,role_code,kind,ends_grant_id,granted_by) VALUES(2,1,1,3,'production_dept','end',1,1)");
  assert.equal((await req('/production/cast', {as: 'production'})).data.cast[0].contactsHidden, true);
  // どの作品にも結んでいないキャストは管理者だけが見る（決めること #5）。案件外の人には何も見せない
  await req('/production/cast', {method: 'POST', payload: {name: '架空 未定'}});
  assert.deepEqual((await req('/production/cast')).data.cast.map((c) => c.name), ['架空 花子', '架空 未定']);
  assert.deepEqual((await req('/production/cast', {as: 'editor'})).data.cast.map((c) => c.name), ['架空 花子']);
  assert.deepEqual((await req('/production/cast', {as: 'outsider'})).data.cast, []);
  // 役目の無い人は、役に結ばないキャストを作れない・結べない
  assert.equal((await req('/production/cast', {method: 'POST', payload: {name: '架空 三郎', link: {workId: 1, characterKey: 'role:sora'}}, as: 'editor'})).status, 403);
  assert.equal((await req('/production/cast', {method: 'POST', payload: {name: '架空 三郎'}, as: 'production'})).status, 403);
  // 監査の記録は項目名だけで、値（氏名・連絡先）を残さない（FR-PROD-CAST-024）
  const audit = await db.all("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='cast_member' ORDER BY id");
  assert.deepEqual(JSON.parse(audit[1].detail_json).fields, ['phone']);
  assert.equal(audit.some((row) => /架空 花子|000-|invalid/.test(row.detail_json)), false);
});

test('FR-PROD-CAST-042 1つの役に結ぶキャストは1人で、外してから結び直す。結び付きは追記で残り、書き換え・削除はトリガーが止める', async (t) => {
  const {db, req} = await fixture({t});
  const a = (await req('/production/cast', {method: 'POST', payload: {name: '架空 甲', link: {workId: 1, characterKey: 'role:hana'}}})).data;
  const b = (await req('/production/cast', {method: 'POST', payload: {name: '架空 乙'}})).data;
  const second = await req('/production/works/1/cast-links', {method: 'POST', payload: {characterKey: 'role:hana', castId: b.id}});
  assert.equal(second.status, 409);
  assert.match(second.data.error, /もう結ばれています/);
  assert.equal((await req(`/production/cast-links/${a.linkId}/unlink`, {method: 'POST', payload: {}})).status, 201);
  assert.equal((await req(`/production/cast-links/${a.linkId}/unlink`, {method: 'POST', payload: {}})).status, 409, '二度は外せない');
  assert.equal((await req('/production/works/1/cast-links', {method: 'POST', payload: {characterKey: 'role:hana', castId: b.id}})).status, 201);
  assert.deepEqual((await readWorkCastNames(db, 1, 1)).map((r) => r.cast_name), ['架空 乙']);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM cast_role_links WHERE org_id=1')).n), 3, '結び付き2行と外し1行');
  await assert.rejects(db.run('UPDATE cast_role_links SET cast_id=? WHERE org_id=1', [b.id]), (e) => e.dbError?.kind === 'raise');
  await assert.rejects(db.run('DELETE FROM cast_role_links WHERE org_id=1'), (e) => e.dbError?.kind === 'raise');
  // 無い役には結べない
  assert.equal((await req('/production/works/1/cast-links', {method: 'POST', payload: {characterKey: 'role:none', castId: b.id}})).status, 409);
});

test('FR-PROD-CAST-003 FR-PROD-CAST-004 FR-PROD-CAST-039 FR-PROD-CAST-040 FR-PROD-CAST-041 FR-PROD-CAST-043 マネージャーと CM の競合案件は何件でも持ち、CM は業種・社名・期間が必須。事務所は組織の取引先から選び、古い版の保存は断る', async (t) => {
  const {db, req} = await fixture({t});
  const {data: {id}} = await req('/production/cast', {method: 'POST', payload: cast});
  const listed = (await req('/production/cast')).data.cast[0];
  assert.deepEqual(listed.managers.map((m) => [m.name, m.phone, m.email]), [['架空 一郎', '000-1111-1111', null], ['架空 二郎', null, 'jiro@openingnight.invalid']]);
  assert.deepEqual([listed.agencyName, listed.smokes, listed.canSmokeOnScreen], ['架空シネマ', false, true]);
  for (const cm of [{company: '架空', startsOn: '2026-01-01', endsOn: '2026-02-01'}, {industry: '飲料', startsOn: '2026-01-01', endsOn: '2026-02-01'},
    {industry: '飲料', company: '架空', startsOn: '2026-02-01', endsOn: '2026-01-01'}, {industry: '飲料', company: '架空', startsOn: '2026-02-30', endsOn: '2026-03-01'}]) {
    assert.equal((await req('/production/cast', {method: 'POST', payload: {name: '架空', cmConflicts: [cm]}})).status, 400, JSON.stringify(cm));
  }
  assert.equal((await req('/production/cast', {method: 'POST', payload: {name: '架空', managers: [{phone: '000'}]}})).status, 400, 'マネージャーは名前が要る');
  assert.equal((await req('/production/cast', {method: 'POST', payload: {name: '架空', agencyPartnerId: 4}})).status, 409, '別の組織の取引先は選べない');
  assert.equal((await req('/production/cast', {method: 'POST', payload: {name: ''}})).status, 400);
  // 版: 1→2 に直したあと、古い版 1 で保存すると断る
  assert.equal((await req(`/production/cast/${id}`, {method: 'PUT', payload: {...cast, managers: [cast.managers[0]], version: 1}})).status, 200);
  const stale = await req(`/production/cast/${id}`, {method: 'PUT', payload: {...cast, version: 1}});
  assert.equal(stale.status, 409);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM cast_managers WHERE org_id=1')).n), 1, '断ったときは何も書かない');
  assert.equal((await req(`/production/cast/${id}`, {method: 'PUT', payload: {...cast}})).status, 428, '版が無ければ断る');
  // 本文の知らない欄は黙って捨てず、何も書かずに 400（docs/rules/architecture.md）
  const before = Number((await db.get('SELECT COUNT(*) AS n FROM cast_members WHERE org_id=1')).n);
  const unknownTop = await req('/production/cast', {method: 'POST', payload: {...cast, nickname: '架空'}});
  assert.deepEqual([unknownTop.status, /nickname: 知らない欄です/.test(unknownTop.data.error)], [400, true]);
  assert.equal((await req('/production/cast', {method: 'POST', payload: {...cast, managers: [{name: '架空', fax: '000'}]}})).status, 400, 'マネージャーの知らない欄');
  assert.equal((await req('/production/cast', {method: 'POST', payload: {...cast, cmConflicts: [{...cast.cmConflicts[0], brand: '架空'}]}})).status, 400, 'CM の知らない欄');
  assert.equal((await req('/production/cast', {method: 'POST', payload: {...cast, version: 1}})).status, 400, '作るときに版は送らない');
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM cast_members WHERE org_id=1')).n), before, '断ったときは何も書かない');
  const latest = Number((await db.get('SELECT version FROM cast_members WHERE id=?', [id])).version);
  assert.equal((await req(`/production/cast/${id}`, {method: 'PUT', payload: {...cast, version: latest, link: {workId: 1, characterKey: 'role:hana'}}})).status, 400, '直すときに結ぶ役は送らない');
});

test('FR-PROD-CAST-009 役の俳優名（文字）は、人がキャストに結ぶまで「未照合」と示し、名前から推測して結ばない', () => {
  const links = new Map([['role:hana', {castId: 7, castName: '架空 花子'}]]);
  assert.deepEqual(characterCast({key: 'role:hana', actor_name: '別の名前'}, links), {castId: 7, castName: '架空 花子', castStatus: 'linked'});
  assert.deepEqual(characterCast({key: 'role:sora', actor_name: '架空 花子'}, links), {castId: null, castName: null, castStatus: 'unmatched'}, '同じ名前でも結ばない');
  assert.deepEqual(characterCast({key: 'role:umi', actor_name: null}, links), {castId: null, castName: null, castStatus: 'none'});
  assert.throws(() => readCastInput({name: '架空', smokes: 'たまに'}), /はい/);
  assert.throws(() => readCastInput({name: '架空', email: 'not-an-email'}), /メール/);
});
