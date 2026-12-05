// AI（サービストークン）の経路の許可の一覧（FR-CORE-DATA-067。src/auth/ai-allowlist-model.mjs）。
// 代表の裁定 2026-11-23「読むことと下書きの登録だけを許し、お金・確定は人の操作にする」を、受け口の手前の1か所で守ることを確かめる。
// identity は Worker（src/cloud-worker.mjs）が付けるのと同じ形の印（via・auth_kind）を付けて渡す。Worker を通す確かめは test/cloud-db.test.mjs。
// 架空のデータだけを使う。
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {identityForEmail} from '../src/session-org.mjs';
import {AI_ORIGINAL_CONTENT_DENYLIST, AI_ORIGINAL_CONTENT_EXEMPTIONS, AI_ORIGINAL_CONTENT_REFUSAL, AI_WRITE_ALLOWLIST, KIKAKU_DOCUMENT_REFUSAL, SCENE_CREATE_REFUSAL, SCENE_UPDATE_REFUSAL, aiStageOf, aiWriteRefusal, aiWriteRefusalMessage, allowedAiWrite, deniedAiRead, isAiIdentity, kikakuDocumentRefusal, shootRecordRefusal, sourceUploadQueryRefusal, kikakuFactRefusal, arrangementRefusal, SHOOT_RECORD_REFUSAL, SOURCE_UPLOAD_REPLACE_REFUSAL, KIKAKU_FACT_REFUSAL, ARRANGEMENT_REFUSAL} from '../src/auth/ai-allowlist-model.mjs';
import {INVOICE_EXTRACTOR_VERSION, invoiceScanKey} from '../src/expenses/project-money/invoice-document.mjs';
import {productionRemovals} from '../src/production/production-removal-model.mjs';
import {countManifestMoves} from '../src/source-documents/r2-manifest.mjs';
import {registerSourceDocument} from '../src/source-documents/source-documents-store.mjs';
import {createClient, importCallSheets} from '../scripts/import-call-sheets.mjs';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

const ADMIN = 'admin@openingnight.invalid';
const AI = {via: 'service_token', auth_kind: 'service_token'};
const PERSON = {via: 'access', auth_kind: 'person'};
const WRITE = (method) => !['GET', 'HEAD', 'ALL'].includes(method);

// 同じ DB に、印だけが違う2つの入口（AI・人）を作る。どちらも同じ管理者として読み替えた identity
async function harness(db, {mode = 'worker', aiStage = null} = {}) {
  const identity = await identityForEmail(db, ADMIN, '', Date.now());
  const appAs = (marks) => createApp({db, mode, aiStage, authenticate: async () => ({...identity, ...marks})});
  const callAs = (marks) => {
    const app = appAs(marks);
    return async (path, {method = 'GET', payload, headers = {}} = {}) => {
      const response = await app.request(`/api${path}`, {method, headers: {...(payload ? {'content-type': 'application/json'} : {}), ...headers}, body: payload ? JSON.stringify(payload) : undefined});
      return {status: response.status, body: await response.json()};
    };
  };
  return {ai: callAs(AI), person: callAs(PERSON), bare: callAs({}), aiApp: appAs(AI)};
}

// 受け口の一覧（app.routes）の書き込み。パスの型の :名前 を見本の値に置き換えて、実際に届く道にする
async function writeRoutes(t) {
  const db = await openTestDb({t});
  const app = createApp({db, mode: 'worker', authenticate: async () => null});
  const seen = new Set();
  return app.routes.filter((r) => WRITE(r.method) && r.path.startsWith('/api/'))
    .filter((r) => { const key = `${r.method} ${r.path}`; if (seen.has(key)) return false; seen.add(key); return true; });
}
const sample = (route, resource = 'scenes') => route.replace(/:resource\b/g, resource).replace(/:[A-Za-z]+/g, '1');
const futureIso = () => new Date(Date.now() + 7 * 24 * 3600_000).toISOString();

test('FR-CORE-DATA-067 許可の一覧の各行は、受け口の一覧に同じ方法・同じパスの型で実在し、同じ行を2度載せない', async (t) => {
  const routes = await writeRoutes(t);
  const registered = new Set(routes.map((r) => `${r.method} ${r.path}`));
  const missing = AI_WRITE_ALLOWLIST.filter((e) => !registered.has(`${e.method} ${e.route}`)).map((e) => `${e.method} ${e.route}`);
  assert.deepEqual(missing, [], '一覧にあるが受け口が無い');
  const keys = AI_WRITE_ALLOWLIST.map((e) => `${e.method} ${e.route} ${e.resource ?? ''}`);
  assert.equal(new Set(keys).size, keys.length);
  // /api/:resource の型は資源を1つに絞って載せる（絞らずに載せると、案件・経費まで AI が書ける）
  for (const entry of AI_WRITE_ALLOWLIST.filter((e) => e.route.includes(':resource'))) assert.equal(entry.resource, 'scenes', `${entry.method} ${entry.route}`);
});

test('FR-CORE-DATA-067 受け口の一覧の書き込みのうち、許可の一覧に無いものは AI の経路でどれも断り、載せたものだけを通す', async (t) => {
  const routes = await writeRoutes(t);
  assert.ok(routes.length > 200, `受け口の一覧を読めていない（${routes.length}件）`);
  const listed = new Set(AI_WRITE_ALLOWLIST.map((e) => `${e.method} ${e.route}`));
  const leaked = [];
  for (const route of routes) {
    const path = sample(route.path, 'projects');
    const resourceRoute = route.path.includes(':resource');
    // 資源の型は、載せた scenes のほか（案件 projects・経費 expenses）は断る
    if (!listed.has(`${route.method} ${route.path}`) || resourceRoute) {
      if (aiWriteRefusal(AI, route.method, path) === null) leaked.push(`${route.method} ${path}`);
    }
  }
  assert.deepEqual(leaked, [], '一覧の外なのに AI が書ける受け口');
  // staging だけの行（stagingOnly）は staging の段でだけ通り、段の無い Worker（本番）では断る（FR-PLAN-TRIAL-019）
  for (const entry of AI_WRITE_ALLOWLIST) {
    const path = sample(entry.route, entry.resource);
    assert.equal(aiWriteRefusal(AI, entry.method, path, {stage: 'staging'}), null, `${entry.method} ${entry.route}`);
    assert.equal(aiWriteRefusal(AI, entry.method, path) === null, !entry.stagingOnly, `段なし: ${entry.method} ${entry.route}`);
  }
  // 一覧の数と、AI が書ける受け口の型の数が同じ（取消・確認・支払などが紛れていない）
  const writable = (options) => routes.filter((r) => aiWriteRefusal(AI, r.method, sample(r.path, 'scenes'), options) === null).map((r) => `${r.method} ${r.path}`);
  assert.equal(writable({stage: 'staging'}).length, AI_WRITE_ALLOWLIST.length, writable({stage: 'staging'}).join('\n'));
  assert.equal(writable().length, AI_WRITE_ALLOWLIST.filter((e) => !e.stagingOnly).length, writable().join('\n'));
});

test('FR-CORE-DATA-067 判定: 読み取りは通し、人の印と手元の試作の印の無い identity は判定しない。型は1区切りずつ合わせ、末尾の / や区切りの違う道は通さない', () => {
  assert.equal(isAiIdentity(AI), true);
  assert.equal(isAiIdentity({via: 'service_token'}), true);
  assert.equal(isAiIdentity({auth_kind: 'service_token'}), true);
  assert.equal(isAiIdentity(PERSON), false);
  assert.equal(isAiIdentity({}), false, '印の無い identity は、手元の試作（mode の既定 local）では人');
  assert.equal(isAiIdentity(undefined), false);
  for (const method of ['GET', 'HEAD', 'get']) assert.equal(aiWriteRefusal(AI, method, '/api/team/invitations'), null, method);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.equal(aiWriteRefusal(AI, method, '/api/team/invitations'), aiWriteRefusalMessage(method, '/api/team/invitations'), method);
  assert.equal(aiWriteRefusal(PERSON, 'POST', '/api/team/invitations'), null);
  assert.equal(aiWriteRefusal({}, 'POST', '/api/team/invitations'), null);
  assert.ok(allowedAiWrite('POST', '/api/props/items/42/versions'));
  assert.equal(allowedAiWrite('POST', '/api/props/items//versions'), null, '空の区切り');
  assert.equal(allowedAiWrite('POST', '/api/props/items/42/versions/9'), null, '区切りが多い');
  assert.equal(allowedAiWrite('POST', '/api/props/import/'), null, '末尾の /');
  assert.equal(allowedAiWrite('PUT', '/api/props/import'), null, '方法が違う');
  assert.ok(allowedAiWrite('POST', '/api/scenes'));
  assert.equal(allowedAiWrite('POST', '/api/projects'), null, '資源の型は scenes だけ');
  assert.equal(allowedAiWrite('PATCH', '/api/expenses/3'), null);
  assert.equal(aiWriteRefusalMessage('POST', '/api/team/invitations'),
    'AI のトークンでは、この受け口（POST /api/team/invitations）に書き込めません。AI に許すのは許可の一覧にある下書き・未確認の登録だけです。人が画面から行ってください');
});

test('FR-CORE-DATA-067 サービストークンは許可の一覧の書き込み（企画の登録・許可申請の提出先・シーンの下書き）が通る', async (t) => {
  const db = await openTestDb({t});
  const {ai} = await harness(db);
  const kikaku = await ai('/planning/kikaku/projects', {method: 'POST', payload: {code: 'FICT-AI-K1', title: '架空の企画'}});
  assert.equal(kikaku.status, 201, JSON.stringify(kikaku.body));
  const office = await ai('/permit-offices', {method: 'POST', payload: {name: '架空の警察署'}});
  assert.deepEqual([office.status, office.body.versionNo], [201, 1], JSON.stringify(office.body));
  const scene = await ai('/scenes', {method: 'POST', payload: {project_id: 1, work_id: 1, scene_no: 'AI-1', synopsis: '架空', status: 'draft'}});
  assert.equal(scene.status, 201, JSON.stringify(scene.body));
  assert.equal((await db.get('SELECT status FROM scenes WHERE org_id=1 AND id=?', [scene.body.id])).status, 'draft');
});

test('FR-CORE-DATA-067 サービストークンは一覧に無い書き込み（チームの招待・入金・支払・案件・実費の確認と取消・予算書の承認）を 403 と決まった文で断り、何も書かない。人のログインは同じ招待が通る', async (t) => {
  const db = await openTestDb({t});
  const {ai, person} = await harness(db);
  const count = async (table) => Number((await db.get(`SELECT COUNT(*) AS n FROM ${table}`)).n);
  const before = {audit: await count('audit_log'), invitations: await count('invitations'), projects: await count('projects')};
  const invitation = {email: 'fict-ai-invite@openingnight.invalid', projectId: 1, role: 'editor', expiresAt: futureIso()};
  const denied = [
    ['/team/invitations', 'POST', invitation],
    ['/billing/receipts', 'POST', {invoiceId: 1, receivedOn: '2026-01-10', amountYen: 1000}],
    ['/expense-payments', 'POST', {detailId: 1, paidOn: '2026-01-10', amountYen: 1000}],
    ['/projects', 'POST', {code: 'FICT-AI-P', title: '架空の案件', status: 'active'}],
    ['/expenses/works/1/actual-lines/checks', 'POST', {lineIds: [1]}],
    ['/expenses/works/1/actual-lines/1/void', 'POST', {reason: '架空'}],
    ['/planning/budget-read-definitions/1/versions/1/decisions', 'POST', {action: 'approve', reason: '架空', previewRunNo: 1}],
    ['/session', 'DELETE', undefined],
  ];
  for (const [path, method, payload] of denied) {
    const response = await ai(path, {method, payload});
    assert.deepEqual([response.status, response.body.error], [403, aiWriteRefusalMessage(method, `/api${path}`)], path);
  }
  assert.deepEqual({audit: await count('audit_log'), invitations: await count('invitations'), projects: await count('projects')}, before);
  // 同じ管理者が人のログインなら、招待は今までどおり通る
  const human = await person('/team/invitations', {method: 'POST', payload: invitation});
  assert.equal(human.status, 201, JSON.stringify(human.body));
  assert.equal(await count('invitations'), before.invitations + 1);
});

test('FR-PROD-LPO-005 サービストークンは、台本の稿の登録・検査・S# の結び・予算書の行の印・基準稿の設定・進言を 403 と決まった文で断り、何も書かない', async (t) => {
  const db = await openTestDb({t});
  const {ai} = await harness(db);
  const count = async (table) => Number((await db.get(`SELECT COUNT(*) AS n FROM ${table}`)).n);
  const tables = ['script_revisions', 'script_scene_matches', 'budget_driver_marks', 'budget_outlook_settings', 'outlook_advices', 'audit_log'];
  const before = await Promise.all(tables.map(count));
  const revision = {label: '架空の稿', scenes: [{sceneNo: '1'}]};
  const denied = [
    ['/production/works/1/script-revisions', revision], ['/production/works/1/script-revisions/check', revision],
    ['/production/works/1/script-revisions/1/scene-matches', {sceneNo: '1', prevSceneNo: '1'}],
    ['/production/works/1/outlook-marks', {budgetVersionNo: 1, marks: [{categoryCode: 'A', lineNo: 1, driver: 'fixed'}]}],
    ['/production/works/1/outlook-settings', {budgetVersionNo: 1, dayMinutes: 480}],
    ['/production/works/1/advices', {budgetVersionNo: 1, revisionNo: 1, body: '架空の進言'}],
  ];
  for (const [path, payload] of denied) {
    const response = await ai(path, {method: 'POST', payload});
    assert.deepEqual([response.status, response.body.error], [403, aiWriteRefusalMessage('POST', `/api${path}`)], path);
  }
  assert.deepEqual(await Promise.all(tables.map(count)), before);
});

test('FR-CORE-DATA-067 サービストークンの読み取り（GET）は通る', async (t) => {
  const db = await openTestDb({t});
  const {ai} = await harness(db);
  const session = await ai('/session');
  assert.deepEqual([session.status, session.body.user.email], [200, ADMIN]);
  const boot = await ai('/bootstrap');
  assert.equal(boot.status, 200);
  assert.ok(boot.body.projects.some((p) => p.id === 1));
  assert.equal((await ai('/permits')).status, 200);
});

const futurePayload = () => ({email: 'fict-bare@openingnight.invalid', projectId: 1, role: 'editor', expiresAt: futureIso()});

test('FR-CORE-DATA-067 印の無い identity は手元の試作（local）だけ人として扱い、Worker・専用環境・写しの道具の mode では AI として書き込みを断る。人の印があれば通る', async (t) => {
  for (const mode of ['worker', 'production', 'snapshot']) assert.equal(isAiIdentity({org_id: 1, user_id: 1, role: 'admin'}, {mode}), true, mode);
  assert.equal(isAiIdentity({org_id: 1, user_id: 1, role: 'admin'}, {mode: 'local'}), false);
  assert.equal(isAiIdentity(undefined, {mode: 'worker'}), false, '認証の前（health・local の login）は判定しない');
  assert.equal(isAiIdentity({auth_kind: 'person'}, {mode: 'worker'}), false);
  assert.equal(isAiIdentity({via: 'access', auth_kind: 'person'}, {mode: 'production'}), false);
  assert.equal(isAiIdentity({via: 'service_token', auth_kind: 'person'}, {mode: 'local'}), true, '経路の印が service_token なら AI');
  const db = await openTestDb({t});
  const {bare} = await harness(db, {mode: 'worker'});
  const denied = await bare('/team/invitations', {method: 'POST', payload: futurePayload()});
  assert.deepEqual([denied.status, denied.body.error], [403, aiWriteRefusalMessage('POST', '/api/team/invitations')]);
  assert.equal((await bare('/session')).status, 200);
  const dedicated = await harness(db, {mode: 'production'});
  assert.equal((await dedicated.bare('/team/invitations', {method: 'POST', payload: futurePayload()})).status, 403);
  assert.equal((await dedicated.person('/team/invitations', {method: 'POST', payload: futurePayload()})).status, 201, '人の印があれば通る');
});

test('FR-CORE-DATA-067 FR-PROD-SCHED-106 サービストークンのシーンは状態を省くか draft でだけ足せ、直すときは状態・案件・作品を含めると 403 で何も書かない。人は今までどおり', async (t) => {
  const db = await openTestDb({t});
  const {ai, person} = await harness(db);
  const count = async () => Number((await db.get('SELECT COUNT(*) AS n FROM scenes WHERE org_id=1 AND work_id=1')).n);
  const before = await count();
  for (const status of ['shot', 'ready', '', null]) {
    const refused = await ai('/scenes', {method: 'POST', payload: {project_id: 1, work_id: 1, scene_no: `AI-${status}`, synopsis: '架空', status}});
    assert.deepEqual([refused.status, refused.body.error], [403, SCENE_CREATE_REFUSAL], String(status));
  }
  assert.equal(await count(), before);
  const added = await ai('/scenes', {method: 'POST', payload: {project_id: 1, work_id: 1, scene_no: 'AI-1', synopsis: '架空'}});
  assert.equal(added.status, 201, JSON.stringify(added.body));
  const row = () => db.get('SELECT status, project_id, work_id, synopsis, version FROM scenes WHERE org_id=1 AND id=?', [added.body.id]);
  assert.equal((await row()).status, 'draft');
  for (const payload of [{status: 'shot'}, {status: 'draft'}, {work_id: 1}, {project_id: 1}, {synopsis: '架空2', status: 'ready'}]) {
    const refused = await ai(`/scenes/${added.body.id}`, {method: 'PATCH', payload, headers: {'if-match': '1'}});
    assert.deepEqual([refused.status, refused.body.error], [403, SCENE_UPDATE_REFUSAL], JSON.stringify(payload));
  }
  assert.deepEqual({...await row()}, {status: 'draft', project_id: 1, work_id: 1, synopsis: '架空', version: 1});
  const fixed = await ai(`/scenes/${added.body.id}`, {method: 'PATCH', payload: {synopsis: '架空の直し', day_night: 'N'}, headers: {'if-match': '1'}});
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
  const shot = await person(`/scenes/${added.body.id}`, {method: 'PATCH', payload: {status: 'shot'}, headers: {'if-match': '2'}});
  assert.equal(shot.status, 200, JSON.stringify(shot.body));
  assert.equal((await row()).status, 'shot');
});

const pick = (keys) => (row) => Object.fromEntries(keys.map((key) => [key, row[key] ?? null]));
const graphOf = (p) => ({characters: p.characters.map(pick(['key', 'name', 'short_name', 'actor_name', 'note'])),
  locations: p.locations.map(pick(['key', 'name', 'address', 'floor', 'green_room', 'parking', 'facilities', 'contact', 'note'])),
  sceneDetails: p.sceneDetails.map(pick(['scene_id', 'page_eighths', 'estimated_minutes', 'location_key', 'note'])),
  appearances: p.appearances.map(pick(['scene_id', 'character_key'])), looks: p.looks.map(pick(['key', 'character_key', 'label', 'makeup', 'props', 'shoes', 'accessories', 'note'])),
  sceneLooks: p.sceneLooks.map(pick(['scene_id', 'look_key'])), daySlots: p.daySlots.map(pick(['day_id', 'key', 'after_scene_order', 'kind', 'label', 'planned_start', 'planned_end', 'actual_start', 'actual_end', 'note'])),
  calls: p.calls.map(pick(['day_id', 'character_key', 'call_time', 'ready_time', 'wrap_time', 'note']))});

test('FR-CORE-DATA-067 サービストークンの香盤の保存は、行を足す・直すだけ通り、いまある行を本文から減らすと 403 で何も書かない。人は減らせる', async (t) => {
  const db = await openTestDb({t});
  const {ai, person} = await harness(db);
  const put = (call, graph, version) => call('/production/1', {method: 'PUT', payload: graph, headers: {'if-match': String(version)}});
  const current = await ai('/production?workId=1');
  assert.equal(current.status, 200);
  const graph = graphOf(current.body);
  const two = {...graph, characters: [...graph.characters, {key: 'fict-ai-a', name: '架空の役A'}, {key: 'fict-ai-b', name: '架空の役B'}]};
  const added = await put(ai, two, current.body.version);
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const renamed = await put(ai, {...two, characters: two.characters.map((c) => (c.key === 'fict-ai-a' ? {...c, note: '架空の直し'} : c))}, added.body.version);
  assert.equal(renamed.status, 200, '中身を直すだけなら通る');
  const keys = async () => (await db.all("SELECT key FROM production_characters WHERE org_id=1 AND work_id=1 AND key LIKE 'fict-ai-%' ORDER BY key")).map((r) => r.key);
  const dropped = await put(ai, {...two, characters: two.characters.filter((c) => c.key !== 'fict-ai-b')}, renamed.body.version);
  assert.equal(dropped.status, 403);
  assert.equal(dropped.body.error, 'AI のトークンでは、香盤のいまある行を減らす保存はできません（役 1件）。行を外すのは人が画面から行ってください');
  assert.deepEqual(await keys(), ['fict-ai-a', 'fict-ai-b']);
  assert.equal((await ai('/production?workId=1')).body.version, renamed.body.version, '版も進まない');
  const human = await put(person, {...two, characters: two.characters.filter((c) => c.key !== 'fict-ai-b')}, renamed.body.version);
  assert.equal(human.status, 200, JSON.stringify(human.body));
  assert.deepEqual(await keys(), ['fict-ai-a']);
});

test('FR-CORE-DATA-067 香盤の減る行は表ごとの識別子で数え、中身の変更・行の並びは数えない', () => {
  const current = {characters: [{key: 'a'}, {key: 'b'}], locationParkings: [{location_key: 'L', parking_no: 1}, {location_key: 'L', parking_no: 2}],
    appearances: [{scene_id: 1, character_key: 'a'}], daySlots: [{day_id: 3, key: 'slot-1'}], calls: [{day_id: 3, character_key: 'a'}]};
  assert.deepEqual(productionRemovals(current, {characters: [{key: 'b', name: 'x'}, {key: 'a'}], locationParkings: [{location_key: 'L', parking_no: 2}, {location_key: 'L', parking_no: 1}],
    appearances: [{scene_id: '1', character_key: 'a'}], daySlots: [{day_id: 3, key: 'slot-1'}], calls: [{day_id: 3, character_key: 'a'}]}), []);
  assert.deepEqual(productionRemovals(current, {characters: [{key: 'a'}], locationParkings: [{location_key: 'L', parking_no: 1}], appearances: [], daySlots: [], calls: [{day_id: 4, character_key: 'a'}]}),
    [{table: 'characters', label: '役', count: 1}, {table: 'locationParkings', label: 'ロケ地の駐車場', count: 1}, {table: 'appearances', label: '出演', count: 1},
      {table: 'daySlots', label: '日々スケの項目', count: 1}, {table: 'calls', label: '入り時間', count: 1}]);
});

test('FR-CORE-DATA-067 日々スケの取込（作品を選んだ道）はサービストークンでも最後まで通り、2回目は増えない', async (t) => {
  const db = await openTestDb({t});
  const {aiApp} = await harness(db);
  const source = JSON.parse(await readFile(new URL('../demo-fixtures/call-sheets/call-sheets-demo.json', import.meta.url), 'utf8'));
  const readPdf = async (name) => new TextEncoder().encode(`%PDF-1.4 架空 ${name}`);
  const call = createClient({app: aiApp, cookie: ''});
  const work = (await call('GET', '/works')).rows.find((row) => row.id === 1);
  const first = await importCallSheets(call, source, {work, readPdf});
  assert.deepEqual(first.applied, ['day1-draft.pdf', 'day1-final.pdf', 'day2-draft.pdf']);
  const second = await importCallSheets(call, source, {work, readPdf});
  assert.deepEqual(second.applied, []);
});

test('FR-CORE-DATA-067 FR-CORE-DATA-063 サービストークンの R2 目録は、新しい原本の登録と予行は通り、既にある原本の場所を動かす行を含む本取り込みは全体を 403 にして何も書かない。人は動かせる', async (t) => {
  const db = await openTestDb({t});
  const {ai, person} = await harness(db);
  const OLD = 'current/F01_企画/架空企画.pdf', NEXT = 'current/ORG/F01_企画/架空企画.pdf', FRESH = 'current/F01_企画/架空の新しい原本.pdf';
  const SHA = 'a'.repeat(64), SHA2 = 'b'.repeat(64);
  const line = (key, sha) => `${key}\t123\t${sha}\t2026-10-25T00:00:00Z`;
  await registerSourceDocument(db, {orgId: 1, userId: 1, kind: 'planning_deck', fileName: '架空企画.pdf', receivedOn: '2026-10-25', external: {location: OLD, sha256: SHA, byteLength: 123}});
  const send = (call, rows, dryRun) => call('/source-documents/import-r2-manifest', {method: 'POST', payload: {manifest: rows.join('\n'), dryRun}});
  const state = async () => ({documents: Number((await db.get('SELECT COUNT(*) AS n FROM source_documents WHERE org_id=1')).n), moves: Number((await db.get('SELECT COUNT(*) AS n FROM source_document_moves')).n)});
  const before = await state();
  const both = [line(NEXT, SHA), line(FRESH, SHA2)];
  const preview = await send(ai, both, true);
  assert.deepEqual([preview.status, preview.body.counts], [200, {new: 1, duplicate: 0, moved: 1, rejected: 0}]);
  const refused = await send(ai, both, false);
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error, 'AI のトークンでは、既にある原本の場所の移動（1件）を含む目録を取り込めません。予行（dryRun）で移動を確かめ、人が取り込んでください');
  assert.deepEqual(await state(), before, '新しい原本も入れない');
  const fresh = await send(ai, [line(FRESH, SHA2), line(OLD, SHA)], false);
  assert.deepEqual([fresh.status, fresh.body.counts], [200, {new: 1, duplicate: 1, moved: 0, rejected: 0}], '場所が変わらない行と新しい行だけなら通る');
  const human = await send(person, [line(NEXT, SHA)], false);
  assert.deepEqual([human.status, human.body.counts], [200, {new: 0, duplicate: 0, moved: 1, rejected: 0}]);
  assert.deepEqual(await state(), {documents: before.documents + 1, moves: before.moves + 1});
  // 受け口と同じ順でなぞる: 目録に今の場所が残っていれば移動にしない・同じ中身の2行目は数えない
  const existing = [{sha256: SHA, storage: 'external', external_location: OLD}];
  assert.equal(countManifestMoves([{key: NEXT, sha256: SHA}], existing), 1);
  assert.equal(countManifestMoves([{key: NEXT, sha256: SHA}, {key: OLD, sha256: SHA}], existing), 0);
  assert.equal(countManifestMoves([{key: NEXT, sha256: SHA}, {key: 'current/x.pdf', sha256: SHA}], existing), 1);
  assert.equal(countManifestMoves([{key: NEXT, sha256: SHA}], [{sha256: SHA, storage: 'inline', external_location: null}]), 0);
  assert.equal(existing[0].external_location, OLD, '渡した行を書き換えない');
});

test('FR-CORE-DATA-067 道路使用の下書き・許可申請の版と原本・提出先を足すは AI の経路で通す（代表 2026-11-24）。依頼を出す・申請の状態を変える・提出先の設定を直すは断る', () => {
  for (const [method, path] of [
    ['POST', '/api/production/1/road-use-requests/req-1/draft'],
    ['POST', '/api/permits/1/versions'],
    ['POST', '/api/permits/1/documents'],
    ['POST', '/api/permit-offices'],
  ]) assert.equal(aiWriteRefusal(AI, method, path, {mode: 'worker'}), null, `${method} ${path}`);
  for (const [method, path] of [
    ['POST', '/api/production/1/road-use-requests'],
    ['POST', '/api/permits/1/state'],
    ['POST', '/api/permit-offices/1/versions'],
    ['POST', '/api/production/1/road-use-requests/req-1/draft/extra'],
    ['POST', '/api/production/1/road-use-requests/req-1/application'], // 「申請書を作る」は人が押したときだけ（brain の D-070）
  ]) assert.equal(aiWriteRefusal(AI, method, path, {mode: 'worker'}), aiWriteRefusalMessage(method, path), `${method} ${path}`);
});

test('FR-CORE-DATA-067 香盤の減る行はロケ地の地点（移行 20261126T1945）も数える。地点の中身の変更は数えない', () => {
  const current = {locationPoints: [{location_key: 'L', point_key: 'p1'}, {location_key: 'L', point_key: 'p2'}]};
  assert.deepEqual(productionRemovals(current, {locationPoints: [{location_key: 'L', point_key: 'p2', name: '直した'}, {location_key: 'L', point_key: 'p1'}]}), []);
  assert.deepEqual(productionRemovals(current, {locationPoints: [{location_key: 'L', point_key: 'p1'}]}), [{table: 'locationPoints', label: 'ロケ地の地点', count: 1}]);
});

test('FR-CORE-DATA-067 サービストークンの香盤の保存は、ロケ地の地点を足せ、いまある地点を本文から減らすと 403 で何も書かない。地点を送らないロケ地は今の地点を残す', async (t) => {
  const db = await openTestDb({t});
  const {ai, person} = await harness(db);
  const put = (call, graph, version) => call('/production/1', {method: 'PUT', payload: graph, headers: {'if-match': String(version)}});
  const current = await ai('/production?workId=1');
  const graph = graphOf(current.body);
  const place = (points) => ({key: 'fict-ai-loc', name: '架空ロケ地', address: '架空県架空市1-2-3', ...(points ? {points} : {})});
  const both = [{key: 'p1', name: '架空の角'}, {key: 'p2', name: '架空の裏口'}];
  const added = await put(ai, {...graph, locations: [...graph.locations, place(both)]}, current.body.version);
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const points = async () => (await db.all("SELECT point_key FROM production_location_points WHERE org_id=1 AND work_id=1 AND location_key='fict-ai-loc' ORDER BY point_key")).map((r) => r.point_key);
  const kept = await put(ai, {...graph, locations: [...graph.locations, place()]}, added.body.version);
  assert.equal(kept.status, 200, '地点を送らなければ減らさない');
  assert.deepEqual(await points(), ['p1', 'p2']);
  const dropped = await put(ai, {...graph, locations: [...graph.locations, place([both[0]])]}, kept.body.version);
  assert.deepEqual([dropped.status, dropped.body.error], [403, 'AI のトークンでは、香盤のいまある行を減らす保存はできません（ロケ地の地点 1件）。行を外すのは人が画面から行ってください']);
  assert.deepEqual(await points(), ['p1', 'p2']);
  const human = await put(person, {...graph, locations: [...graph.locations, place([both[0]])]}, kept.body.version);
  assert.equal(human.status, 200, JSON.stringify(human.body));
  assert.deepEqual(await points(), ['p1']);
});

test('FR-CORE-DATA-067 FR-REV-YOJITSU-046 試算の写しの取り込み（予測の新しい版を足す）は AI の経路で通し、予測の版の読み戻しは読み取りとして通す（代表 2026-11-27）。予実の目標・計画・締めは断る', () => {
  assert.equal(aiWriteRefusal(AI, 'POST', '/api/revenue/forecast-imports', {mode: 'worker'}), null);
  assert.equal(aiWriteRefusal(AI, 'GET', '/api/revenue/forecast-versions', {mode: 'worker'}), null);
  for (const [method, path] of [
    ['POST', '/api/revenue/yojitsu/folder/target'],
    ['POST', '/api/revenue/yojitsu/folder/close'],
    ['POST', '/api/revenue/forecast-imports/1'],
  ]) assert.equal(aiWriteRefusal(AI, method, path, {mode: 'worker'}), aiWriteRefusalMessage(method, path), `${method} ${path}`);
});

test('FR-CORE-DATA-067 FR-CORE-DATA-076 FR-CORE-DATA-079 Google の文書の目印の一覧の取り込みは AI の経路で予行も本取り込みも通り、2回目は増えない（代表 2026-11-27 の決定 A）。読む受け口のほかの書き込みは断り、写しの中身は読めない', async (t) => {
  const db = await openTestDb({t});
  const {ai} = await harness(db);
  const index = ['location\tfile_id\tkind\tmodified_time\tversion\tkey\tstate\tnote',
    'current/ORG/F01_企画/架空の企画書.gdoc\tFakeDocId_AI_0001\tdocx\t2026-11-27T01:02:03.456Z\t1\t\tcomplete\t',
    'current/ORG/F01_企画/架空の試算.gsheet\tFakeDocId_AI_0002\txlsx\t2026-11-27T01:02:03.456Z\t1\t\tcomplete\t',
    'current/ORG/F01_企画/形の違う行.gdoc\tFakeDocId_AI_0003\txlsx\t2026-11-27T01:02:03.456Z\t1\t\tcomplete\t'].join('\n');
  const rows = async () => Number((await db.get('SELECT COUNT(*) AS n FROM source_gdrive_documents')).n);
  const send = (dryRun) => ai('/source-documents/import-gdrive-index', {method: 'POST', payload: {index, dryRun}});
  const preview = await send(true);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.deepEqual([preview.body.counts.new, preview.body.counts.rejected, preview.body.written], [2, 1, 0]);
  assert.deepEqual(preview.body.rejected.map((r) => Object.keys(r).sort()), [['line', 'reason']], '断った行は行番号と理由だけ（場所・ファイル ID を返さない）');
  assert.equal(preview.body.rejected[0].line, 4);
  assert.equal(await rows(), 0, '予行は書かない');
  const applied = await send(false);
  assert.deepEqual([applied.status, applied.body.written, applied.body.counts.new], [200, 2, 2], JSON.stringify(applied.body));
  const again = await send(false);
  assert.deepEqual([again.status, again.body.written, again.body.counts.same], [200, 0, 2], '2回流しても増えない');
  assert.equal(await rows(), 2);
  // 写し（サムネイル・Google の文書の写し）は原本の中身なので、AI の経路では読めない（FR-CORE-DATA-079。目印の一覧 GET /api/source-documents/tree は読める）
  for (const [method, path] of [['GET', '/api/source-documents/1/thumb'], ['GET', '/api/source-documents/gdrive/1/copy']])
    assert.equal(aiWriteRefusal(AI, method, path, {mode: 'worker'}), AI_ORIGINAL_CONTENT_REFUSAL, `${method} ${path} は原本の中身`);
  assert.equal(aiWriteRefusal(AI, 'GET', '/api/source-documents/tree', {mode: 'worker'}), null);
  for (const [method, path] of [['PUT', '/api/source-documents/import-gdrive-index'], ['POST', '/api/source-documents/import-gdrive-index/1'], ['POST', '/api/source-documents/upload']])
    assert.equal(aiWriteRefusal(AI, method, path, {mode: 'worker'}), aiWriteRefusalMessage(method, path), `${method} ${path}`);
});

test('FR-CORE-DATA-079 案件の請求書の原本と読み取り結果は AI の経路で読めず、人の経路と台帳の行は読める。受け口は原本と読み取りで別のパスの型', async (t) => {
  const hash = 'a'.repeat(64);
  const base = '/api/expenses/projects/1/invoice-documents';
  for (const part of ['original', 'scan']) {
    assert.equal(aiWriteRefusal(AI, 'GET', `${base}/${hash}/${part}`, {mode: 'worker'}), AI_ORIGINAL_CONTENT_REFUSAL, `AI は ${part} を読めない`);
    assert.equal(aiWriteRefusal(AI, 'HEAD', `${base}/${hash}/${part}/`, {mode: 'worker'}), AI_ORIGINAL_CONTENT_REFUSAL, `HEAD・末尾の / でも ${part} は閉じる`);
    assert.equal(aiWriteRefusal(PERSON, 'GET', `${base}/${hash}/${part}`, {mode: 'worker'}), null, `人は ${part} を読める`);
  }
  assert.equal(aiWriteRefusal(AI, 'GET', '/api/expenses/projects/1/line-ledger', {mode: 'worker'}), null, '台帳の行（金額）は読めるまま');
  const paths = await readRoutes(t);
  assert.deepEqual(['original', 'scan'].filter((part) => !paths.includes(`${base.replace('/1/', '/:projectId/')}/:hash/${part}`)), [], '受け口が原本と読み取りで分かれている');
  assert.equal(paths.includes(`${base.replace('/1/', '/:projectId/')}/:hash/:part`), false, ':part の1本に戻さない（末尾の検査に見えなくなる）');
});

test('FR-CORE-DATA-067 FR-PROD-TMPL-016 業務ひな型は、フォルダ・ひな型の1版目・原本を足すことだけ AI の経路で通し、直す・版を足す・移す・複製は通さない', () => {
  assert.ok(allowedAiWrite('POST', '/api/work-templates/folders'));
  assert.ok(allowedAiWrite('POST', '/api/work-templates/folders/3/templates'));
  assert.ok(allowedAiWrite('POST', '/api/work-templates/templates/7/files'));
  assert.equal(allowedAiWrite('POST', '/api/work-templates/folders/3/revisions'), null, 'フォルダを直す・やめる');
  assert.equal(allowedAiWrite('POST', '/api/work-templates/templates/7/versions'), null, '版を足す・やめる');
  assert.equal(allowedAiWrite('POST', '/api/work-templates/templates/7/move'), null, '移す');
  assert.equal(allowedAiWrite('POST', '/api/work-templates/templates/7/copy'), null, '複製');
});

// ---- 原本の中身を返す受け口は AI に閉じる（FR-CORE-DATA-079。会社ルート plans/2026-11-28-ai-read-originals.md）----

// 受け口の一覧（app.routes）の読み取り（GET）。パスの型そのまま
async function readRoutes(t) {
  const db = await openTestDb({t});
  const app = createApp({db, mode: 'worker', authenticate: async () => null});
  return [...new Set(app.routes.filter((r) => r.method === 'GET' && r.path.startsWith('/api/')).map((r) => r.path))];
}
// パスが /content・/original・/download で終わる GET の受け口のうち、閉じる一覧にも載せない理由の一覧にも無いもの
const ORIGINAL_SUFFIX = /\/(content|original|download)$/;
const uncoveredOriginalRoutes = (paths, denylist, exemptions) => {
  const covered = new Set([...denylist, ...exemptions].map((e) => e.route));
  return paths.filter((path) => ORIGINAL_SUFFIX.test(path) && !covered.has(path));
};

test('FR-CORE-DATA-079 原本の中身を返す受け口の一覧の各行は、GET の受け口に同じパスの型で実在し、同じ行を2度載せず、載せない理由の一覧と重ならない', async (t) => {
  const paths = new Set(await readRoutes(t));
  assert.deepEqual(AI_ORIGINAL_CONTENT_DENYLIST.filter((e) => !paths.has(e.route)).map((e) => e.route), [], '一覧にあるが受け口が無い');
  const routes = AI_ORIGINAL_CONTENT_DENYLIST.map((e) => e.route);
  assert.equal(new Set(routes).size, routes.length);
  for (const entry of AI_ORIGINAL_CONTENT_EXEMPTIONS) {
    assert.ok(paths.has(entry.route), `載せない理由の一覧にあるが受け口が無い: ${entry.route}`);
    assert.equal(typeof entry.reason, 'string');
    assert.ok(entry.reason.trim().length >= 10, `載せない理由が短すぎる: ${entry.route}`);
    assert.equal(routes.includes(entry.route), false, `閉じる一覧と載せない理由の両方にある: ${entry.route}`);
  }
});

test('FR-CORE-DATA-079 補助: パスが /content・/original・/download で終わる GET の受け口は、どれも閉じる一覧か載せない理由の一覧に載っている', async (t) => {
  const paths = await readRoutes(t);
  assert.ok(paths.length > 200, `受け口の一覧を読めていない（${paths.length}件）`);
  assert.deepEqual(uncoveredOriginalRoutes(paths, AI_ORIGINAL_CONTENT_DENYLIST, AI_ORIGINAL_CONTENT_EXEMPTIONS), [], '原本の中身を返しうるのに、どちらの一覧にも無い受け口');
  const removed = AI_ORIGINAL_CONTENT_DENYLIST.find((e) => e.route === '/api/work-templates/files/:fileId/download');
  assert.deepEqual(uncoveredOriginalRoutes(paths, AI_ORIGINAL_CONTENT_DENYLIST.filter((e) => e !== removed), AI_ORIGINAL_CONTENT_EXEMPTIONS), [removed.route]);
});

// ---- 目印（カナリア）の試験: 原本を置ける所に目印を入れ、AI の経路で GET の受け口を全部叩く ----
const CANARY = 'FICT-CANARY-079'; // 15文字（3の倍数）。先頭に置けば、中身の base64 の先頭にこの base64 がそのまま出る
const CANARY_B64 = Buffer.from(CANARY).toString('base64');
const leaks = (text) => text.includes(CANARY) || text.includes(CANARY_B64);
const canaryBytes = (tag) => new TextEncoder().encode(`${CANARY} 架空の原本（${tag}）`);
const b64 = (tag) => Buffer.from(canaryBytes(tag)).toString('base64');
const hex64 = (seed) => createHash('sha256').update(seed).digest('hex');

// 原本を置ける所すべてに目印を入れる。共通の原本（inline と置き場）・それを結ぶ表（保管庫・企画・調達・撮影の記録・地点と配置図の写真・
// 道路使用のスクショ・業務ひな型・許可申請・MG 買付）・台本と売上報告の原本（workflow_raw_artifacts）・経費の元のファイルと取込の行・
// 売上の取り込みのファイル・ワークベンチの元のファイル・Google の文書の写し。置き場の読み口は、どのキーにも目印の中身を返す
async function canaryFixture(db, person, userId) {
  const W = 1, P = 1;
  const inline = await registerSourceDocument(db, {orgId: 1, userId, kind: 'image', fileName: '架空の目印.png', mediaType: 'image/png', receivedOn: '2026-11-28', bytes: canaryBytes('inline')});
  const external = await registerSourceDocument(db, {orgId: 1, userId, kind: 'planning_deck', fileName: '架空の目印.pptx', receivedOn: '2026-11-28',
    external: {location: 'current/FICT/架空の目印.pptx', sha256: hex64('external'), byteLength: canaryBytes('external').length}});
  const D = inline.id;
  const run = (sql, params) => db.run(sql, params);
  await run('INSERT INTO preprod_document_placements(org_id,work_id,document_id,category,placed_by) VALUES(1,?,?,?,?)', [W, D, 'script', userId]);
  // 日々スケの置き場の原本（…/daily-content が開く。台本の置き場の D は同じ受け口が 403 で断る）
  const daily = await registerSourceDocument(db, {orgId: 1, userId, kind: 'schedule', fileName: '架空の日々スケ.pdf', mediaType: 'application/pdf', receivedOn: '2026-11-28', bytes: canaryBytes('daily')});
  await run('INSERT INTO preprod_document_placements(org_id,work_id,document_id,category,placed_by) VALUES(1,?,?,?,?)', [W, daily.id, 'daily', userId]);
  await run('INSERT INTO planning_documents(org_id,project_id,document_id,kind,created_by) VALUES(1,?,?,?,?)', [P, D, 'material', userId]);
  const holder = await db.get("INSERT INTO partners(org_id,code,name,kind) VALUES(1,'FICT-CANARY','架空の権利元','other') RETURNING id");
  const chotatsu = await person('/chotatsu/cases', {method: 'POST', payload: {title: '架空の目印の調達', holderPartnerId: Number(holder.id), mediaFamily: 'videogram', releaseMonth: '2099-05', releaseSlot: 'first_wed'}});
  assert.equal(chotatsu.status, 201, JSON.stringify(chotatsu.body));
  const caseRow = {id: chotatsu.body.caseId};
  const estimate = await person(`/chotatsu/cases/${caseRow.id}/documents`, {method: 'POST', payload: {docKind: 'estimate', fileName: '架空の見積.pdf', mediaType: 'application/pdf', base64: b64('chotatsu')}});
  assert.equal(estimate.status, 201, JSON.stringify(estimate.body));
  const day = await db.get("INSERT INTO shooting_days(org_id,project_id,work_id,shoot_date,unit,label,created_by) VALUES(1,?,?,'2026-12-01','FICT','架空の撮影日',?) RETURNING id", [P, W, userId]);
  const record = await db.get("INSERT INTO shooting_day_records(org_id,project_id,work_id,shooting_day_id,kind,seq,status,source_document_id,created_by) VALUES(1,?,?,?,'schedule',1,'placed',?,?) RETURNING id", [P, W, day.id, D, userId]);
  await run("INSERT INTO production_location_point_photos(org_id,work_id,location_key,point_key,photo_no,document_id,created_by) VALUES(1,?,?,?,1,?,?)", [W, ...await locationPoint(db, W), D, userId]);
  await run("INSERT INTO production_location_layout_photos(org_id,work_id,location_key,photo_no,zone_key,document_id,created_by) VALUES(1,?,?,1,?,?,?)", [W, ...await locationZone(db, W, userId), D, userId]);
  await roadUseSketch(db, W, D, userId);
  const folder = await db.get("INSERT INTO work_template_folders(org_id,name,created_by) VALUES(1,'架空の目印',?) RETURNING id", [userId]);
  const template = await db.get('INSERT INTO work_templates(org_id,folder_id,created_by) VALUES(1,?,?) RETURNING id', [folder.id, userId]);
  const file = await db.get('INSERT INTO work_template_files(org_id,template_id,file_no,document_id,created_by) VALUES(1,?,1,?,?) RETURNING id', [template.id, D, userId]);
  const permit = await db.get("INSERT INTO permit_applications(org_id,work_id,application_key,kind,created_by) VALUES(1,?,'fict-canary','road',?) RETURNING id", [W, userId]);
  await run("INSERT INTO permit_application_documents(org_id,application_id,document_id,role,linked_by) VALUES(1,?,?,'sketch',?)", [permit.id, D, userId]);
  const partner = await db.get('SELECT id FROM partners WHERE org_id=1 ORDER BY id LIMIT 1');
  const mg = await db.get("INSERT INTO acq_mg_contracts(org_id,code,title,partner_id,created_by) VALUES(1,'FICT-CANARY','架空の買付',?,?) RETURNING id", [partner.id, userId]);
  await run("INSERT INTO acq_mg_documents(org_id,contract_id,source_document_id,kind,reason,created_by) VALUES(1,?,?,'contract','架空',?)", [mg.id, D, userId]);
  const extraction = JSON.stringify({text: `${CANARY} 架空の台本の全文`, sheets: [{name: CANARY, rows: [[CANARY]]}]});
  const artifact = (kind) => db.get(`INSERT INTO workflow_raw_artifacts(org_id,project_id,work_id,kind,file_name,byte_length,raw_sha256,original_base64,extractor_name,extractor_version,extraction_json,extraction_status,created_by)
    VALUES(1,?,?,?,?,?,?,?,'fict','1',?,'extracted',?) RETURNING id`, [P, W, kind, `架空の${kind}.txt`, canaryBytes(kind).length, hex64(kind), b64(kind), extraction, userId]);
  const script = await artifact('script'), report = await artifact('sales_report');
  const sales = await db.get(`INSERT INTO sales_source_files(org_id,storage,file_name,byte_length,raw_sha256,original_base64,extraction_json,extractor_name,extractor_version,extraction_status,created_by)
    VALUES(1,'inline','架空の売上報告.xlsx',?,?,?,?,'fict','1','extracted',?) RETURNING id`, [canaryBytes('sales').length, hex64('sales'), b64('sales'), extraction, userId]);
  await run(`INSERT INTO workbench_source_artifacts(id,org_id,name,media_type,raw_base64,source_hash,byte_length,extraction_json,created_by)
    VALUES('fict-canary-079',1,'架空の目印.csv','text/csv',?,?,?,?,?)`, [b64('workbench'), hex64('workbench'), canaryBytes('workbench').length, extraction, userId]);
  const expense = await person('/expense-source-files', {method: 'POST', payload: {file_name: '架空の領収書.txt', media_type: 'text/plain', original_base64: b64('expense'), reason: '架空'}});
  assert.equal(expense.status, 201, JSON.stringify(expense.body));
  const batch = await db.get("INSERT INTO expense_import_batches(org_id,created_by,reason,file_id,layout,raw_sha256) VALUES(1,?,'架空',?,'legacy22',?) RETURNING id", [userId, expense.body.id, hex64('expense-batch')]);
  await run("INSERT INTO expense_import_rows(org_id,created_by,reason,batch_id,row_no,raw_json) VALUES(1,?,'架空',?,1,?)", [userId, batch.id, JSON.stringify([CANARY])]);
  // 予行の版（読んだ行の値を持つ）。保留の一覧はこの版の行を返す
  await run("INSERT INTO expense_import_versions(org_id,created_by,reason,batch_id,version_no,hash,expires_at,payload_json) VALUES(1,?,'架空',?,1,?,'2099-01-01T00:00:00Z',?)",
    [userId, batch.id, hex64('expense-version'), JSON.stringify({rows: [{row_no: 1, values: [CANARY], supplement: {}}]})]);
  const index = ['location\tfile_id\tkind\tmodified_time\tversion\tkey\tstate\tnote', `current/FICT/架空の目印.gdoc\tFakeDocId_CANARY_079\tdocx\t2026-11-27T01:02:03.456Z\t1\t\tcomplete\t`].join('\n');
  const gdrive = await person('/source-documents/import-gdrive-index', {method: 'POST', payload: {index, dryRun: false}});
  assert.equal(gdrive.status, 200, JSON.stringify(gdrive.body));
  const gdriveRow = await db.get("SELECT id FROM source_gdrive_documents WHERE org_id=1 AND file_id='FakeDocId_CANARY_079'");
  // 受け口の :名前 に入れる値の候補。作品と案件は1つに決め、ほかは入れた行の id を全部試す
  const ids = [...new Set([D, daily.id, external.id, estimate.body.sourceDocumentId, caseRow.id, day.id, record.id, file.id, template.id, folder.id, permit.id, mg.id, script.id, report.id, sales.id,
    expense.body.id, batch.id, gdriveRow.id].map(Number)), 'fict-canary-079', hex64('invoice')];
  return {W, P, ids};
}
async function locationPoint(db, W) {
  const key = 'fict-canary';
  await db.run("INSERT INTO production_locations(org_id,work_id,key,name) VALUES(1,?,?,'架空の目印のロケ地')", [W, key]);
  await db.run("INSERT INTO production_location_points(org_id,work_id,location_key,point_key,point_no,name) VALUES(1,?,?,'fict-canary',99,'架空の地点')", [W, key]);
  return [key, 'fict-canary'];
}
async function locationZone(db, W, userId) {
  const key = 'fict-canary';
  await db.run("INSERT INTO production_location_layouts(org_id,work_id,location_key,version,created_by,updated_by) VALUES(1,?,?,1,?,?)", [W, key, userId, userId]);
  await db.run("INSERT INTO production_location_zones(org_id,work_id,location_key,zone_key,zone_no,kind,name,x_e4,y_e4,w_e4,h_e4) VALUES(1,?,?,'fict-canary',99,'other','架空の区画',0,0,10,10)", [W, key]);
  return [key, 'fict-canary'];
}
async function roadUseSketch(db, W, D, userId) {
  await db.run(`INSERT INTO production_road_use_requests(org_id,work_id,request_key,location_key,point_key,version,sketch_document_id,sketch_strokes_json,starts_on,ends_on,requested_by,updated_by)
    VALUES(1,?,'fict-canary','fict-canary','fict-canary',1,?,'[]','2026-12-01','2026-12-01',?,?)`, [W, D, userId, userId]);
}

// 受け口のパスの型を、候補の値で埋めた道の一覧にする（:workId{[0-9]+} の型の決まりは落とす。* を含む型は叩かない）
function fillRoute(route, {W, P, ids}) {
  if (route.includes('*')) return [];
  const parts = route.split('/');
  let paths = [''];
  for (const part of parts.slice(1)) {
    const name = part.startsWith(':') ? part.slice(1).replace(/\{.*\}$/, '') : null;
    const values = name == null ? [part] : name === 'workId' ? [W] : name === 'projectId' ? [P]
      : name === 'resource' ? ['projects', 'works', 'products', 'partners', 'scenes', 'opportunities', 'expenses', 'campaigns', 'exposures', 'observations'] : ids;
    paths = paths.flatMap((prefix) => values.map((value) => `${prefix}/${value}`));
  }
  // 作品・案件を問い合わせで受ける受け口のため、どの道にも ?workId=&projectId= を付ける。型に :名前 の無い受け口は、付けない道も叩く
  const queried = paths.map((path) => `${path}?workId=${W}&projectId=${P}`);
  return parts.some((part) => part.startsWith(':')) ? queried : [route, ...queried];
}

// 受け口ごとに、目印が本文に出た道（無ければ空）
async function canaryHits(app, routes, fill) {
  const hits = new Map();
  for (const route of routes) {
    for (const path of fillRoute(route, fill)) {
      const response = await app.request(path);
      if (leaks(await response.text())) { hits.set(route, path); break; }
    }
  }
  return hits;
}

test('FR-CORE-DATA-079 目印の試験: 原本を置ける所すべてに目印を入れると、人のログインでは閉じる一覧と載せない理由の一覧の受け口がどれも目印を返し、AI の経路では GET の受け口のどれからも、載せない理由の一覧のほかに目印が出ない', async (t) => {
  const db = await openTestDb({t});
  const identity = await identityForEmail(db, ADMIN, '', Date.now());
  const readBusinessObject = async () => { const bytes = canaryBytes('置き場'); return {size: bytes.byteLength, body: new Blob([bytes]).stream(), arrayBuffer: async () => bytes.slice().buffer}; };
  // 請求書の原本の置き場（案件の台帳の請求書。…/invoice-documents/:hash/original と /scan）。読み取り結果の JSON も目印を含む
  const invoiceStorage = {readBusinessObject: async (key) => {
    const bytes = key.endsWith('/' + invoiceScanKey(INVOICE_EXTRACTOR_VERSION)) ? new TextEncoder().encode(JSON.stringify({extractorVersion: INVOICE_EXTRACTOR_VERSION, pages: [{page: 1, method: 'text', text: CANARY}]})) : canaryBytes('請求書');
    return {size: bytes.byteLength, body: new Blob([bytes]).stream(), arrayBuffer: async () => bytes.slice().buffer};
  }};
  const appAs = (marks) => createApp({db, mode: 'worker', readBusinessObject, invoiceStorage, authenticate: async () => ({...identity, ...marks})});
  const personApp = appAs(PERSON), aiApp = appAs(AI);
  const person = async (path, {method = 'GET', payload} = {}) => {
    const response = await personApp.request(`/api${path}`, {method, headers: payload ? {'content-type': 'application/json'} : {}, body: payload ? JSON.stringify(payload) : undefined});
    return {status: response.status, body: await response.json()};
  };
  const fill = await canaryFixture(db, person, identity.user_id);
  const listed = [...AI_ORIGINAL_CONTENT_DENYLIST, ...AI_ORIGINAL_CONTENT_EXEMPTIONS].map((e) => e.route);
  // 試験そのものが効くこと: 人のログインでは、どちらの一覧の受け口も目印を返す（一覧から1行外すと、AI の経路でその受け口から目印が出て下で落ちる）
  const humanHits = await canaryHits(personApp, listed, fill);
  assert.deepEqual(listed.filter((route) => !humanHits.has(route)), [], '目印が届いていない受け口（入れる所が足りない）');
  // AI の経路: GET の受け口を全部叩き、目印が出るのは載せない理由の一覧だけ
  const routes = [...new Set(aiApp.routes.filter((r) => r.method === 'GET' && r.path.startsWith('/api/')).map((r) => r.path))];
  const aiHits = await canaryHits(aiApp, routes, fill);
  const exempt = new Set(AI_ORIGINAL_CONTENT_EXEMPTIONS.map((e) => e.route));
  assert.deepEqual([...aiHits].filter(([route]) => !exempt.has(route)).map(([route, path]) => `${route}（${path}）`), [], 'AI の経路で原本の中身（目印）を返す受け口');
  assert.deepEqual([...aiHits.keys()].sort(), [...exempt].sort(), '載せない理由の一覧の受け口は、AI にも取り出した表を返す（閉じていない）');
});

test('FR-CORE-DATA-079 判定: AI の経路の GET・HEAD は、一覧の受け口だけを決まった文で断る。人の印と手元の試作の印の無い identity は断らない。書き込みの判定は変えない', () => {
  for (const entry of AI_ORIGINAL_CONTENT_DENYLIST) {
    const path = sample(entry.route);
    for (const method of ['GET', 'HEAD', 'get']) assert.equal(aiWriteRefusal(AI, method, path), AI_ORIGINAL_CONTENT_REFUSAL, `${method} ${path}`);
    assert.equal(aiWriteRefusal({}, 'GET', path, {mode: 'worker'}), AI_ORIGINAL_CONTENT_REFUSAL, `印の無い Worker ${path}`);
    assert.equal(aiWriteRefusal(PERSON, 'GET', path), null, `人 ${path}`);
    assert.equal(aiWriteRefusal({}, 'GET', path, {mode: 'local'}), null, `手元の試作 ${path}`);
  }
  assert.ok(deniedAiRead('GET', '/api/source-documents/5/content'));
  // 末尾の / は落として比べる（Hono の strict の設定に頼らない）
  for (const path of ['/api/source-documents/5/content/', '/api/source-documents/5/content//']) assert.ok(deniedAiRead('GET', path), path);
  assert.equal(deniedAiRead('GET', '/api/source-documents//content'), null, '空の区切り');
  assert.equal(deniedAiRead('POST', '/api/source-documents/5/content'), null, '書き込みはこの一覧で見ない');
  // 原本の一覧・名前、業務の行、DB の行から作る書き出しは通す
  for (const path of ['/api/source-documents', '/api/source-documents/tree', '/api/projects', '/api/expense-invoices/3', '/api/sales-import/files/3',
    '/api/release-windows/banpan.xlsx', '/api/planning/projects/1/budget/versions/1/xlsx', '/api/expense-sheet/export.csv', '/api/committee/joint/1/exports/members']) {
    assert.equal(aiWriteRefusal(AI, 'GET', path), null, path);
  }
  assert.equal(AI_ORIGINAL_CONTENT_REFUSAL,
    'AI のトークンには、上げられた原本の中身を返しません。予算書は道具（core の scripts/ops/budget-split.mjs）が作る shape.json と analysis.csv を読んでください。原本を開くのは人が画面から行ってください');
});

test('FR-CORE-DATA-079 サービストークンと印の無い Worker の identity は、一覧の受け口がどれも 403 と決まった文になる。人のログインは同じ原本の中身が今までどおり 200', async (t) => {
  const db = await openTestDb({t});
  const {ai, person, bare, aiApp} = await harness(db);
  const bytes = new TextEncoder().encode('架空の予算書の中身（FICT-AI-079）');
  const doc = await registerSourceDocument(db, {orgId: 1, userId: 1, kind: 'budget', fileName: '架空の予算書.txt', mediaType: 'text/plain', receivedOn: '2026-11-28', bytes});
  for (const entry of AI_ORIGINAL_CONTENT_DENYLIST) {
    const path = sample(entry.route).replace(/^\/api/, '');
    for (const call of [ai, bare]) {
      const response = await call(path);
      assert.deepEqual([response.status, response.body.error], [403, AI_ORIGINAL_CONTENT_REFUSAL], path);
    }
    const head = await aiApp.request(`/api${path}`, {method: 'HEAD'});
    assert.equal(head.status, 403, `HEAD ${path}`);
  }
  // 同じ原本を、AI は断られ、人のログインは中身のまま読める。末尾に / を付けた道も AI には 403
  for (const path of [`/source-documents/${doc.id}/content`, `/source-documents/${doc.id}/content/`]) {
    const aiContent = await ai(path);
    assert.deepEqual([aiContent.status, aiContent.body.error], [403, AI_ORIGINAL_CONTENT_REFUSAL], path);
  }
  const identity = await identityForEmail(db, ADMIN, '', Date.now());
  const personApp = createApp({db, mode: 'worker', authenticate: async () => ({...identity, ...PERSON})});
  const human = await personApp.request(`/api/source-documents/${doc.id}/content`);
  assert.equal(human.status, 200);
  assert.deepEqual(new Uint8Array(await human.arrayBuffer()), bytes);
  // 経費の元のファイル（行の original_base64 を含めて返す）も、人は読め、AI は断られる
  const raw = Buffer.from('架空の領収書（FICT-AI-079）').toString('base64');
  const added = await person('/expense-source-files', {method: 'POST', payload: {file_name: '架空の領収書.txt', media_type: 'text/plain', original_base64: raw, reason: '架空'}});
  assert.equal(added.status, 201, JSON.stringify(added.body));
  const humanFile = await person(`/expense-source-files/${added.body.id}`);
  assert.deepEqual([humanFile.status, humanFile.body.file.original_base64], [200, raw]);
  const aiFile = await ai(`/expense-source-files/${added.body.id}`);
  assert.deepEqual([aiFile.status, aiFile.body.error, JSON.stringify(aiFile.body).includes(raw)], [403, AI_ORIGINAL_CONTENT_REFUSAL, false]);
});

test('FR-CORE-DATA-079 サービストークンは、原本の一覧と名前・業務の行・DB の行から作る書き出し（版番の xlsx）を今までどおり読める', async (t) => {
  const db = await openTestDb({t});
  const {ai, aiApp} = await harness(db);
  const bytes = new TextEncoder().encode('架空の原本（FICT-AI-079-list）');
  const doc = await registerSourceDocument(db, {orgId: 1, userId: 1, kind: 'budget', fileName: '架空の原本.txt', mediaType: 'text/plain', receivedOn: '2026-11-28', bytes});
  const list = await ai('/source-documents');
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual(list.body.items.filter((item) => item.id === doc.id).map((item) => item.fileName), ['架空の原本.txt']);
  assert.equal(JSON.stringify(list.body).includes('FICT-AI-079-list'), false, '一覧に中身は載らない');
  const projects = await ai('/projects');
  assert.equal(projects.status, 200, JSON.stringify(projects.body));
  const banpan = await aiApp.request('/api/release-windows/banpan.xlsx');
  assert.equal(banpan.status, 200, await banpan.clone().text());
  assert.match(banpan.headers.get('content-type') ?? '', /spreadsheetml/);
});

test('FR-CORE-DATA-080 AI の経路でも、日々スケの置き場にある原本は …/daily-content で開け、外の置き場（R2）の日々スケも中身を照らして開き、ほかの置き場の原本・置き場を移した原本・デモの組織の外の置き場・…/content は開けない。台本は取り出したデータを読め、原本のファイルは閉じたまま', async (t) => {
  const db = await openTestDb({t});
  const identity = await identityForEmail(db, ADMIN, '', Date.now());
  const ai = createApp({db, mode: 'worker', authenticate: async () => ({...identity, ...AI})});
  const userId = identity.user_id, W = 1;
  const place = (documentId, category) => db.run('INSERT INTO preprod_document_placements(org_id,work_id,document_id,category,placed_by) VALUES(1,?,?,?,?)', [W, documentId, category, userId]);
  const doc = (tag) => registerSourceDocument(db, {orgId: 1, userId, kind: 'schedule', fileName: `架空の${tag}.pdf`, mediaType: 'application/pdf', receivedOn: '2026-11-28', bytes: canaryBytes(tag)});
  const daily = await doc('日々スケ'), contract = await doc('契約書'), moved = await doc('移した日々スケ');
  await place(daily.id, 'daily'); await place(contract.id, 'contract'); await place(moved.id, 'daily'); await place(moved.id, 'contract');
  const get = async (path) => { const r = await ai.request(path); return {status: r.status, text: await r.text()}; };
  const opened = await get(`/api/preprod/works/${W}/documents/${daily.id}/daily-content`);
  assert.equal(opened.status, 200);
  assert.equal(opened.text, `${CANARY} 架空の原本（日々スケ）`);
  for (const id of [contract.id, moved.id]) {
    const refused = await get(`/api/preprod/works/${W}/documents/${id}/daily-content`);
    assert.equal(refused.status, 403, `置き場が日々スケでない原本 ${id}`);
    assert.equal(leaks(refused.text), false);
    assert.equal(JSON.parse(refused.text).error, '日々スケの置き場にある原本だけを、ここで開けます');
  }
  const content = await get(`/api/preprod/works/${W}/documents/${daily.id}/content`);
  assert.equal(content.status, 403);
  assert.equal(JSON.parse(content.text).error, AI_ORIGINAL_CONTENT_REFUSAL);
  // 外の置き場（R2）の日々スケも開く。中身は記録の SHA-256 と照らし、違えば 409。デモの組織の断る文があれば置き場に触れずに 403
  const outside = canaryBytes('外の日々スケ');
  const external = await registerSourceDocument(db, {orgId: 1, userId, kind: 'schedule', fileName: '架空の外の日々スケ.pdf', receivedOn: '2026-11-28',
    external: {location: 'current/FICT/架空の外の日々スケ.pdf', sha256: createHash('sha256').update(outside).digest('hex'), byteLength: outside.length}});
  await place(external.id, 'daily');
  let reads = 0;
  const objectOf = (bytes) => async () => { reads += 1; return {size: bytes.byteLength, body: new Blob([bytes]).stream(), arrayBuffer: async () => bytes.slice().buffer}; };
  const aiWith = (options) => createApp({db, mode: 'worker', authenticate: async () => ({...identity, ...AI}), ...options});
  const path = `/api/preprod/works/${W}/documents/${external.id}/daily-content`;
  const fromR2 = await aiWith({readBusinessObject: objectOf(outside)}).request(path);
  assert.equal(fromR2.status, 200);
  assert.equal(await fromR2.text(), `${CANARY} 架空の原本（外の日々スケ）`);
  const swapped = await aiWith({readBusinessObject: objectOf(canaryBytes('すり替えた中'))}).request(path);
  assert.equal(swapped.status, 409);
  assert.equal(leaks(await swapped.text()), false);
  reads = 0;
  const demo = await aiWith({readBusinessObject: objectOf(outside), businessDataRefusal: '架空の断る文（デモの組織）'}).request(path);
  assert.equal(demo.status, 403);
  assert.equal((await demo.json()).error, '架空の断る文（デモの組織）');
  assert.equal(reads, 0, 'デモの組織では置き場を読まない');
  // …/content は外の置き場の原本を今までどおり開かない（人にも 404。AI には 403）
  assert.equal((await aiWith({readBusinessObject: objectOf(outside)}).request(`/api/preprod/works/${W}/documents/${external.id}/content`)).status, 403);
  // 台本: 取り出したデータ（受け口）は通し、原本のファイルは断る（判定の一覧）
  assert.equal(aiWriteRefusal(AI, 'GET', '/api/workflow/scripts/7'), null);
  assert.equal(aiWriteRefusal(AI, 'GET', '/api/workflow/scripts/7/original'), AI_ORIGINAL_CONTENT_REFUSAL);
});

test('FR-PLAN-TRIAL-019 staging だけの行は、Worker の公開の URL が staging とぴったり同じときだけ当たり、本番・手元・不明では当たらない', () => {
  const stagingOnly = AI_WRITE_ALLOWLIST.filter((e) => e.stagingOnly).map((e) => `${e.method} ${e.route}`);
  assert.deepEqual(stagingOnly, ['POST /api/planning/kikaku/:projectId/documents', 'POST /api/planning/kikaku/:projectId/documents/link',
    'POST /api/production/shoot-records/days/:dayId/records', 'POST /api/expense-source-files', 'POST /api/expense-pending', 'POST /api/source-documents/upload',
    'POST /api/workflow/artifacts/extract', 'POST /api/planning/kikaku/:projectId/materials', 'POST /api/planning/kikaku/:projectId/facts', 'POST /api/sales-activities',
    'POST /api/preprod/works/:workId/arrangements', 'POST /api/props/meetings']);
  assert.equal(aiStageOf('https://staging.example.invalid'), 'staging');
  for (const origin of ['https://app.example.invalid', 'https://staging.example.invalid/', 'http://staging.example.invalid', '', undefined, null]) assert.equal(aiStageOf(origin), null, String(origin));
  assert.equal(allowedAiWrite('POST', '/api/planning/kikaku/45/documents'), null, '段を渡さなければ当たらない');
  assert.equal(allowedAiWrite('POST', '/api/planning/kikaku/45/documents', {stage: 'staging'})?.route, '/api/planning/kikaku/:projectId/documents');
  const identity = {via: 'service_token'};
  assert.match(aiWriteRefusal(identity, 'POST', '/api/planning/kikaku/45/documents', {mode: 'worker'}), /書き込めません/);
  assert.equal(aiWriteRefusal(identity, 'POST', '/api/planning/kikaku/45/documents', {mode: 'worker', stage: 'staging'}), null);
  for (const role of ['submitted', 'Submitted', ' submitted', 'final', 1, true]) assert.equal(kikakuDocumentRefusal({kind: 'deck', role}), KIKAKU_DOCUMENT_REFUSAL, String(role));
  for (const input of [{kind: 'deck'}, {kind: 'deck', role: 'draft'}, {kind: 'deck', role: null}, {kind: 'trial'}, null, []]) assert.equal(kikakuDocumentRefusal(input), null, JSON.stringify(input));
});

test('FR-CORE-DATA-081 入力の2回目の10本: 判定・確かめた印・確定と取消・差し替えは本文と問い合わせの決まりで断り、下書き・仮押さえ・新しく置くだけを通す', () => {
  for (const value of [true, 'true', 1]) assert.equal(shootRecordRefusal({kind: 'call_sheet', notNeeded: value}), SHOOT_RECORD_REFUSAL, String(value));
  for (const input of [{kind: 'call_sheet'}, {kind: 'call_sheet', notNeeded: false}, null]) assert.equal(shootRecordRefusal(input), null, JSON.stringify(input));
  for (const value of [true, 'yes', 1]) assert.equal(kikakuFactRefusal({confirmed: value}), KIKAKU_FACT_REFUSAL, String(value));
  for (const input of [{}, {confirmed: false}, {confirmed: null}]) assert.equal(kikakuFactRefusal(input), null, JSON.stringify(input));
  for (const state of ['confirmed', 'cancelled', 'Hold', 'other']) assert.equal(arrangementRefusal({state}), ARRANGEMENT_REFUSAL, state);
  for (const input of [{}, {state: 'hold'}, {state: ''}, {state: null}]) assert.equal(arrangementRefusal(input), null, JSON.stringify(input));
  for (const query of [{replaces: '12'}, {replaces: ''}]) assert.equal(sourceUploadQueryRefusal(query), SOURCE_UPLOAD_REPLACE_REFUSAL, JSON.stringify(query));
  for (const query of [{}, {type: 'application/pdf'}]) assert.equal(sourceUploadQueryRefusal(query), null, JSON.stringify(query));
});

test('FR-CORE-DATA-081 staging の AI は10本の受け口で許可の一覧に断られず、決まりに当たる本文・問い合わせだけ 403。staging でない Worker では10本とも断る', async (t) => {
  const db = await openTestDb({t});
  const stagingHarness = await harness(db, {aiStage: 'staging'}), productionHarness = await harness(db);
  // 原本を上げる受け口は、本文を application/octet-stream で受ける（JSON で送ると許可の確かめより前に 415）
  const octet = (app) => async (path) => {
    const response = await app.request(`/api${path}${path.includes('?') ? '&' : '?'}folder=current/ORG&name=a.pdf`, {method: 'POST', headers: {'content-type': 'application/octet-stream', 'content-length': '4', 'x-content-sha256': 'a'.repeat(64)}, body: 'fict'});
    return {status: response.status, body: await response.json()};
  };
  const via = (h) => (path, options) => (path.startsWith('/source-documents/upload') ? octet(h.aiApp)(path) : h.ai(path, options));
  const staging = via(stagingHarness), production = via(productionHarness);
  const listRefusal = (body) => typeof body?.error === 'string' && body.error.startsWith('AI のトークンでは、この受け口');
  const passes = [
    ['/production/shoot-records/days/999/records', {kind: 'call_sheet'}],
    ['/expense-source-files', {original_base64: 'AAAA'}],
    ['/expense-pending', {project_id: 999}],
    ['/source-documents/upload', undefined],
    ['/workflow/artifacts/extract', {workId: 999, kind: 'script'}],
    ['/planning/kikaku/999/materials', {kind: 'memo'}],
    ['/planning/kikaku/999/facts', {text: '架空'}],
    ['/sales-activities', {workId: 999}],
    ['/preprod/works/999/arrangements', {kind: 'vehicle'}],
    ['/props/meetings', {workId: 999}],
  ];
  for (const [path, payload] of passes) {
    const passed = await staging(path, {method: 'POST', payload});
    assert.equal(listRefusal(passed.body), false, `staging で一覧に断られない: ${path} ${JSON.stringify(passed.body)}`);
    const refused = await production(path, {method: 'POST', payload});
    assert.deepEqual([refused.status, listRefusal(refused.body)], [403, true], `staging でない Worker は断る: ${path}`);
  }
  const blocked = [
    ['/production/shoot-records/days/999/records', {kind: 'call_sheet', notNeeded: true, reason: '架空'}, SHOOT_RECORD_REFUSAL],
    ['/planning/kikaku/999/facts', {text: '架空', confirmed: true}, KIKAKU_FACT_REFUSAL],
    ['/preprod/works/999/arrangements', {kind: 'vehicle', state: 'confirmed'}, ARRANGEMENT_REFUSAL],
    ['/source-documents/upload?replaces=12', undefined, SOURCE_UPLOAD_REPLACE_REFUSAL],
  ];
  for (const [path, payload, message] of blocked) {
    const res = await staging(path, {method: 'POST', payload});
    assert.deepEqual([res.status, res.body.error], [403, message], path);
  }
});
