// 企画の骨子（移行 20261127T0001_planning_outlines）を、受け口（src/planning/kikaku/kikaku-outline-routes.mjs）と DB の制約で確かめる。
// ON_TEST_DB=pg で同じ試験が PostgreSQL で流れる。期待値は会社ルートの plans/2026-11-23-kikaku-outline.md の決定ログと
// 要件 docs/requirements/planning/kikaku-outline.md から書いた。架空のデータだけ
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {identityForEmail} from '../src/session-org.mjs';
import {OUTLINE_DRAFT_REFUSAL} from '../src/auth/ai-allowlist-model.mjs';

async function harness(db) {
  const app = createApp({db, mode: 'local'});
  const login = async (email) => {
    const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };
  const send = (appUsed, headers) => async (path, {method = 'GET', payload} = {}) => {
    const response = await appUsed.request(`/api${path}`, {method, headers: {...headers, ...(payload ? {'content-type': 'application/json'} : {})}, body: payload ? JSON.stringify(payload) : undefined});
    return {status: response.status, body: await response.json()};
  };
  const as = async (email) => send(app, {cookie: await login(email)});
  // サービストークン（AI）の経路: Worker と同じ印を付けた identity の管理者
  const identity = await identityForEmail(db, 'admin@openingnight.invalid', '', Date.now());
  const ai = send(createApp({db, mode: 'worker', authenticate: async () => ({...identity, via: 'service_token', auth_kind: 'service_token'})}), {});
  return {as, ai};
}

async function newProject(admin, code) {
  const made = await admin('/planning/kikaku/projects', {method: 'POST', payload: {code, title: '架空の学園もの（仮）'}});
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return made.body.id;
}
const count = async (db, table) => Number((await db.get(`SELECT COUNT(*) AS n FROM ${table}`)).n);

test('FR-PLAN-OUTLINE-001 FR-PLAN-OUTLINE-003 6節が版0で出て、節に版を足すと最新の版だけを返し、前の版の行は DB に残る。金額は文字のまま', async (t) => {
  const db = await openTestDb({t});
  const {as} = await harness(db);
  const admin = await as('admin@openingnight.invalid');
  const id = await newProject(admin, 'KX-OL1');
  const empty = await admin(`/planning/kikaku/${id}/outline`);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.sections.map((s) => [s.code, s.label, s.revision, s.lines.length]),
    [['logline', 'ひとこと', 0, 0], ['deal', '座組とお金', 0, 0], ['team', '体制', 0, 0], ['direction', '方向', 0, 0], ['recoup', '回収', 0, 0], ['next', '次', 0, 0]]);
  assert.equal(empty.body.remaining, 0);
  assert.equal(empty.body.canEdit, true);

  const first = await admin(`/planning/kikaku/${id}/outline/deal`, {method: 'POST', payload: {expectedRevision: 0, lines: [
    {body: '委員会 自社 50%・架空社 50%', state: 'human_confirmed'}, {body: '総事業費 1.2億円（先方の案）'}, {body: '窓口 自社＝制作・配信', state: 'human_confirmed'}]}});
  assert.deepEqual([first.status, first.body.revision], [201, 1], JSON.stringify(first.body));
  const second = await admin(`/planning/kikaku/${id}/outline/deal`, {method: 'POST', payload: {expectedRevision: 1, lines: [
    {body: '委員会 自社 50%・架空社 50%', state: 'human_confirmed'}, {body: '総事業費 1.2億円（先方の案）', state: 'ai_draft'}]}});
  assert.deepEqual([second.status, second.body.revision], [201, 2], JSON.stringify(second.body));

  const read = await admin(`/planning/kikaku/${id}/outline`);
  const deal = read.body.sections.find((s) => s.code === 'deal');
  assert.equal(deal.revision, 2);
  assert.deepEqual(deal.lines, [
    {position: 1, body: '委員会 自社 50%・架空社 50%', state: 'human_confirmed', done: false},
    {position: 2, body: '総事業費 1.2億円（先方の案）', state: 'ai_draft', done: false},
  ]);
  assert.equal(read.body.sections.find((s) => s.code === 'logline').revision, 0, 'ほかの節は版0のまま');
  // 上書きしない: 版1の3行も残る
  const kept = await db.all(`SELECT v.revision, COUNT(l.id) AS n FROM planning_outline_versions v LEFT JOIN planning_outline_lines l ON l.org_id=v.org_id AND l.version_id=v.id
    WHERE v.org_id=1 AND v.project_id=? AND v.section='deal' GROUP BY v.revision ORDER BY v.revision`, [id]);
  assert.deepEqual(kept.map((r) => [Number(r.revision), Number(r.n)]), [[1, 3], [2, 2]]);
  await assert.rejects(db.run("UPDATE planning_outline_lines SET body='書き換え' WHERE org_id=1"), (e) => e.dbError?.kind === 'raise');
  await assert.rejects(db.run('DELETE FROM planning_outline_versions WHERE org_id=1'), (e) => e.dbError?.kind === 'raise');
});

test('FR-PLAN-OUTLINE-002 古い版を読んだ画面からの保存は 409 で何も書かず、版の飛びも DB が断る', async (t) => {
  const db = await openTestDb({t});
  const {as} = await harness(db);
  const admin = await as('admin@openingnight.invalid');
  const id = await newProject(admin, 'KX-OL2');
  const body = (expectedRevision, text) => ({expectedRevision, lines: [{body: text, state: 'human_confirmed'}]});
  assert.equal((await admin(`/planning/kikaku/${id}/outline/team`, {method: 'POST', payload: body(0, '監督 架空 太郎（候補）')})).status, 201);
  const before = await count(db, 'planning_outline_lines');
  const stale = await admin(`/planning/kikaku/${id}/outline/team`, {method: 'POST', payload: body(0, 'あとの画面')});
  assert.equal(stale.status, 409);
  assert.match(stale.body.error, /先に骨子の版が足されました/);
  const ahead = await admin(`/planning/kikaku/${id}/outline/team`, {method: 'POST', payload: body(5, '先の版')});
  assert.equal(ahead.status, 409, '読んでいない先の版の番号も断る');
  assert.equal(await count(db, 'planning_outline_lines'), before);
  assert.equal((await admin(`/planning/kikaku/${id}/outline`)).body.sections.find((s) => s.code === 'team').lines[0].body, '監督 架空 太郎（候補）');
});

test('FR-PLAN-OUTLINE-004 「次」の行の済みの付け外しは版を足して残り、残りの数が変わる。古い版からの付け外しは 409、ほかの節の済みは 400 で DB も断る', async (t) => {
  const db = await openTestDb({t});
  const {as} = await harness(db);
  const admin = await as('admin@openingnight.invalid');
  const id = await newProject(admin, 'KX-OL4');
  const lines = ['参加を決める', '監督に声をかける', '配信の時期を聞く', '試算を作る'].map((body) => ({body, state: 'human_confirmed'}));
  assert.equal((await admin(`/planning/kikaku/${id}/outline/next`, {method: 'POST', payload: {expectedRevision: 0, lines}})).status, 201);
  const done = await admin(`/planning/kikaku/${id}/outline/next/done`, {method: 'POST', payload: {expectedRevision: 1, position: 1, done: true}});
  assert.deepEqual([done.status, done.body.revision], [201, 2], JSON.stringify(done.body));
  let read = await admin(`/planning/kikaku/${id}/outline`);
  let next = read.body.sections.find((s) => s.code === 'next');
  assert.deepEqual(next.lines.map((l) => [l.body, l.done]), [['参加を決める', true], ['監督に声をかける', false], ['配信の時期を聞く', false], ['試算を作る', false]]);
  assert.equal(read.body.remaining, 3);
  const kinds = await db.all("SELECT revision,kind FROM planning_outline_versions WHERE org_id=1 AND project_id=? AND section='next' ORDER BY revision", [id]);
  assert.deepEqual(kinds.map((k) => [Number(k.revision), k.kind]), [[1, 'edit'], [2, 'done']]);

  assert.equal((await admin(`/planning/kikaku/${id}/outline/next/done`, {method: 'POST', payload: {expectedRevision: 1, position: 2, done: true}})).status, 409, '版1を読んだ画面');
  assert.equal((await admin(`/planning/kikaku/${id}/outline/next/done`, {method: 'POST', payload: {expectedRevision: 2, position: 9, done: true}})).status, 404);
  const undo = await admin(`/planning/kikaku/${id}/outline/next/done`, {method: 'POST', payload: {expectedRevision: 2, position: 1, done: false}});
  assert.equal(undo.status, 201);
  read = await admin(`/planning/kikaku/${id}/outline`);
  next = read.body.sections.find((s) => s.code === 'next');
  assert.deepEqual([next.revision, next.lines[0].done, read.body.remaining], [3, false, 4]);

  const other = await admin(`/planning/kikaku/${id}/outline/recoup`, {method: 'POST', payload: {expectedRevision: 0, lines: [{body: '劇場 → 配信', done: true}]}});
  assert.equal(other.status, 400);
  assert.deepEqual(other.body.errors.map((e) => e.field), ['lines.0.done']);
  // DB も、ほかの節の行の済みと、「次」でない節の done の版を断る
  await db.run("INSERT INTO planning_outline_versions(org_id,project_id,section,revision,kind,created_by) VALUES(1,?,'recoup',1,'edit',1)", [id]);
  const v = await db.get("SELECT id FROM planning_outline_versions WHERE org_id=1 AND project_id=? AND section='recoup'", [id]);
  await assert.rejects(db.run("INSERT INTO planning_outline_lines(org_id,version_id,section,position,body,state,done) VALUES(1,?,'recoup',1,'架空','ai_draft',1)", [v.id]), (e) => e.dbError?.kind === 'check');
  await assert.rejects(db.run("INSERT INTO planning_outline_lines(org_id,version_id,section,position,body,state,done) VALUES(1,?,'next',1,'節の食い違い','ai_draft',0)", [v.id]), (e) => e.dbError?.kind === 'foreign_key');
  await assert.rejects(db.run("INSERT INTO planning_outline_versions(org_id,project_id,section,revision,kind,created_by) VALUES(1,?,'recoup',2,'done',1)", [id]), (e) => e.dbError?.kind === 'check');
});

test('FR-PLAN-OUTLINE-005 節・印の値・空の行・長すぎる行・知らない欄は 400 で、何も書かない', async (t) => {
  const db = await openTestDb({t});
  const {as} = await harness(db);
  const admin = await as('admin@openingnight.invalid');
  const id = await newProject(admin, 'KX-OL5');
  const before = await count(db, 'planning_outline_versions');
  const cases = [
    ['summary', {expectedRevision: 0, lines: [{body: '架空'}]}],
    ['logline', {expectedRevision: 0, lines: [{body: '架空', state: 'confirmed'}]}],
    ['logline', {expectedRevision: 0, lines: [{body: '   '}]}],
    ['logline', {expectedRevision: 0, lines: [{body: 'x'.repeat(501)}]}],
    ['logline', {expectedRevision: 0, lines: [{body: '架空'}], reason: '知らない欄'}],
    ['logline', {lines: [{body: '架空'}]}],
  ];
  for (const [section, payload] of cases) {
    const r = await admin(`/planning/kikaku/${id}/outline/${section}`, {method: 'POST', payload});
    assert.equal(r.status, 400, `${section} ${JSON.stringify(payload).slice(0, 80)}`);
    assert.equal(typeof r.body.error, 'string');
  }
  const unknown = await admin(`/planning/kikaku/${id}/outline/logline`, {method: 'POST', payload: {expectedRevision: 0, lines: [{body: '架空', memo: 1}]}});
  assert.deepEqual(unknown.body.errors.map((e) => e.field), ['lines.0.memo']);
  assert.equal(await count(db, 'planning_outline_versions'), before);
});

test('FR-PLAN-OUTLINE-006 制作担当・案件の編集の権限の無い編集担当・別の組織の管理者は、骨子を読むのも書くのも 403 で、行を見せない', async (t) => {
  const db = await openTestDb({t});
  const {as} = await harness(db);
  const admin = await as('admin@openingnight.invalid');
  const id = await newProject(admin, 'KX-OL6');
  assert.equal((await admin(`/planning/kikaku/${id}/outline/logline`, {method: 'POST', payload: {expectedRevision: 0, lines: [{body: '架空の秘密の一行', state: 'human_confirmed'}]}})).status, 201);
  const write = {expectedRevision: 1, lines: [{body: '書き換え', state: 'human_confirmed'}]};
  for (const email of ['production@openingnight.invalid', 'editor@openingnight.invalid', 'outsider@other.invalid']) {
    const who = await as(email);
    const read = await who(`/planning/kikaku/${id}/outline`);
    assert.equal(read.status, 403, email);
    assert.equal(JSON.stringify(read.body).includes('架空の秘密の一行'), false, email);
    assert.equal((await who(`/planning/kikaku/${id}/outline/logline`, {method: 'POST', payload: write})).status, 403, email);
    assert.equal((await who(`/planning/kikaku/${id}/outline/next/done`, {method: 'POST', payload: {expectedRevision: 1, position: 1, done: true}})).status, 403, email);
  }
  // 別の組織の案件（id 2 は組織2）は、組織1の管理者からも 403
  assert.equal((await admin('/planning/kikaku/2/outline')).status, 403);
  assert.equal((await admin('/planning/kikaku/2/outline/logline', {method: 'POST', payload: {expectedRevision: 0, lines: [{body: '架空'}]}})).status, 403);
  // 自分で作った企画（編集の権限を持つ）なら編集担当も書ける
  const editor = await as('editor@openingnight.invalid');
  const own = await newProject(editor, 'KX-OL6E');
  assert.equal((await editor(`/planning/kikaku/${own}/outline/team`, {method: 'POST', payload: {expectedRevision: 0, lines: [{body: '脚本 架空 花子（候補）'}]}})).status, 201);
  assert.equal(await count(db, 'planning_outline_versions'), 2);
});

test('FR-PLAN-OUTLINE-007 AI のトークンは AI の下書きの行だけを足せ、確かめた印・済み・済みの付け外しは 403', async (t) => {
  const db = await openTestDb({t});
  const {as, ai} = await harness(db);
  const admin = await as('admin@openingnight.invalid');
  const id = await newProject(admin, 'KX-OL7');
  const drafted = await ai(`/planning/kikaku/${id}/outline/direction`, {method: 'POST', payload: {expectedRevision: 0, lines: [{body: 'A 1つの抗争を2本で'}, {body: 'B 2つの学校', state: 'ai_draft'}]}});
  assert.equal(drafted.status, 201, JSON.stringify(drafted.body));
  const read = await ai(`/planning/kikaku/${id}/outline`);
  assert.deepEqual(read.body.sections.find((s) => s.code === 'direction').lines.map((l) => l.state), ['ai_draft', 'ai_draft']);
  const confirmed = await ai(`/planning/kikaku/${id}/outline/direction`, {method: 'POST', payload: {expectedRevision: 1, lines: [{body: 'A', state: 'human_confirmed'}]}});
  assert.deepEqual([confirmed.status, confirmed.body.error], [403, OUTLINE_DRAFT_REFUSAL]);
  assert.equal((await ai(`/planning/kikaku/${id}/outline/next`, {method: 'POST', payload: {expectedRevision: 0, lines: [{body: '架空', done: true}]}})).status, 403);
  assert.equal((await admin(`/planning/kikaku/${id}/outline/next`, {method: 'POST', payload: {expectedRevision: 0, lines: [{body: '架空', state: 'human_confirmed'}]}})).status, 201);
  assert.equal((await ai(`/planning/kikaku/${id}/outline/next/done`, {method: 'POST', payload: {expectedRevision: 1, position: 1, done: true}})).status, 403);
  assert.equal(await count(db, 'planning_outline_versions'), 2);
});
