// 台本の「まず登録」（src/production/script-register/）。日程を入れずに、確かめていない印を残したままシーン・役・出演を香盤へ入れ、残った印をあとで確かめる。
// 期待値は要件 docs/requirements/production/script-structuring.md の FR-PROD-STRUCT-011〜016 から手で書いた。架空のデータだけを使う（読み取りの代わりは下の fakeExtract）
import test from 'node:test';
import assert from 'node:assert/strict';
import {Hono} from 'hono';
import {openTestDb} from './test-db.mjs';
import {registerWorkflowRoutes} from '../src/workflow.mjs';
import {registerScriptStructuringRoutes} from '../src/production/script-structuring/script-structuring-routes.mjs';
import {registerScriptRegisterRoutes} from '../src/production/script-register/script-register-routes.mjs';
import {registerMessage, registerRecord, uncheckedSummary} from '../src/production/script-register/script-register-model.mjs';
import {registerScriptMarksRoutes} from '../src/production/script-register/script-marks-routes.mjs';
import {marksBySceneNo, marksByScript, marksMessage, readCheckedMarks} from '../src/production/script-register/script-marks-model.mjs';
import {registerWorkQueueRoutes} from '../src/work-queue.mjs';
import {R2LargeValueDatabase} from '../src/cloud-r2-db.mjs';

const canonical = (value) => JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));
const sha256 = async (value) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map((x) => x.toString(16).padStart(2, '0')).join('');
const bad = (c, error, status = 400, details) => c.json({ok: false, error, details}, status);
const read = (reason = null) => ({status: 'read', reason});

// 架空の台本の読み取り（出どころつき）。2つ目のシーンは「同・」で場所と昼夜を補っている
const scriptExtraction = () => ({
  documentType: 'text', text: '1 駅前（夜）\n2 同・奥の書庫', scriptMeta: {episode: '8', rulesApplied: []},
  scenes: [
    {sceneNo: '8-1', location: '駅前', dayNight: 'N', cast: [], synopsis: '終電間際。', estimatedMinutes: null, pageEighths: 2, reviewNotes: [],
      source: {page: 1, box: {left: 0.7, top: 0.1, width: 0.05, height: 0.3}},
      fields: {sceneNo: read('柱の番号'), location: read(), dayNight: read('柱の末尾の時間帯'), cast: read('セリフの話者がいない'), pageEighths: read('柱から次の柱までの列の数で計算')}},
    {sceneNo: '8-2', location: '駅前・奥の書庫', dayNight: 'N', cast: ['千尋'], synopsis: '', estimatedMinutes: null, pageEighths: 3, reviewNotes: [],
      source: {page: 1, box: {left: 0.4, top: 0.1, width: 0.05, height: 0.2}},
      fields: {sceneNo: read('柱の番号'), location: {status: 'inferred', reason: '「同・」を直前の場所「駅前」で補った'},
        dayNight: {status: 'inferred', reason: '柱に昼夜が無いので、直前のシーン（8-1）の昼夜を引き継いだ'}, cast: read('セリフの話者から（ト書きだけの人物は入らない）'), pageEighths: read('柱から次の柱までの列の数で計算')}},
  ],
});

// 本番の R2 の代わり（test/cloud-r2-db.test.mjs と同じ形）。置いた値をそのまま返す
class Bucket {
  constructor() { this.values = new Map(); }
  async head(key) { const row = this.values.get(key); return row ? {customMetadata: row.metadata} : null; }
  async put(key, value, options) { this.values.set(key, {bytes: new Uint8Array(value), metadata: options.customMetadata}); return {key}; }
  async get(key) { const row = this.values.get(key); return row ? {body: true, arrayBuffer: async () => row.bytes.buffer.slice(row.bytes.byteOffset, row.bytes.byteOffset + row.bytes.byteLength)} : null; }
}

// 読み取りの代わり。.csv は売上報告の表、名前に legacy を含む台本は出どころの無い前の読み取り、ほかは出どころつきの台本
async function fakeExtract({name, base64}) {
  const head = {name, byteLength: Buffer.from(base64, 'base64').length, rawSha256: await sha256(base64), extractorName: 'test-local', status: 'extracted'};
  if (name.endsWith('.csv')) return {...head, extractorVersion: '1', documentType: 'workbook', text: '', sheets: [{name: 'CSV', rows: [['報告番号', '税抜売上'], ['R-1', '1000']]}]};
  if (name.includes('legacy')) return {...head, extractorVersion: 'workflow-extractor-3', ...scriptExtraction(), scenes: scriptExtraction().scenes.map(({fields, source, ...scene}) => scene)};
  return {...head, extractorVersion: 'workflow-extractor-4', ...scriptExtraction()};
}

async function fixture({t, bucket = null}) {
  const raw = await openTestDb({t});
  const db = bucket ? new R2LargeValueDatabase(raw, bucket) : raw;
  const app = new Hono();
  app.use('/api/*', async (c, next) => {
    // 入口の印（src/cloud-worker.mjs・src/cloud-security.mjs が付ける形）。既定は人のログイン、x-auth: service_token はサービストークン（AI）
    const marks = c.req.header('x-auth') === 'service_token' ? {via: 'service_token', auth_kind: 'service_token'} : {via: 'access', auth_kind: 'person'};
    c.set('identity', {org_id: Number(c.req.header('x-org') || 1), user_id: Number(c.req.header('x-user') || 1), role: c.req.header('x-role') || 'admin', noProjects: c.req.header('x-no-projects') === '1', ...marks});
    await next();
  });
  // 作品への権限: 組織の案件すべて。x-no-projects の人は案件の権限を持たない
  const permittedProjects = async (_db, identity) => (identity.noProjects ? [] : _db.all('SELECT id FROM projects WHERE org_id=?', [identity.org_id]));
  const settlementWork = async (identity, workId) => db.get('SELECT id,project_id FROM works WHERE org_id=? AND id=?', [identity.org_id, workId]);
  registerWorkflowRoutes(app, {db, bad, body: (c) => c.req.json(), canonical, sha256, nowIso: () => new Date().toISOString(), permittedProjects, settlementWork, extractDocument: fakeExtract});
  registerScriptStructuringRoutes(app, {db, bad, permittedProjects});
  registerScriptRegisterRoutes(app, {db, bad, body: (c) => c.req.json(), canonical, sha256, nowIso: () => new Date().toISOString(), permittedProjects});
  registerScriptMarksRoutes(app, {db, bad, body: (c) => c.req.json(), canonical, sha256, permittedProjects});
  registerWorkQueueRoutes(app, {db, permittedProjects, settlementWork});
  async function req(path, {method = 'GET', payload, headers = {}} = {}) {
    const response = await app.request(`/api${path}`, {method, headers: {'content-type': 'application/json', ...headers}, body: payload === undefined ? undefined : JSON.stringify(payload)});
    return {status: response.status, headers: response.headers, data: await response.json()};
  }
  const original = Buffer.from('%PDF-1.4 架空の台本（第8話）').toString('base64');
  const upload = await req('/workflow/artifacts/extract', {method: 'POST', payload: {kind: 'script', workId: 1, name: 'fukurodo-ep08.pdf', base64: original, mediaType: 'application/pdf'}});
  assert.equal(upload.status, 201);
  return {db, raw, req, original, artifactId: upload.data.artifactId};
}


// 読み取りのとおりのカード（画面が送る形。extractionIndex と checked を付ける）
const cardsOf = (checked = []) => scriptExtraction().scenes.map(({fields, source, ...scene}, index) => ({...scene, extractionIndex: index, checked: checked[index] || []}));
const count = async (db, sql, params = []) => Number((await db.get(sql, params)).n);

test('FR-PROD-STRUCT-011 まず登録は、確かめていない印を残したまま確認済みの版を保存し、シーン・役・出演を香盤へ1回で入れ、撮影日は作らない', async (t) => {
  const {db, req, artifactId} = await fixture({t});
  const days = await count(db, 'SELECT COUNT(*) AS n FROM shooting_days WHERE org_id=1 AND work_id=1');
  assert.equal((await req(`/workflow/scripts/${artifactId}/register`, {method: 'POST', payload: {scenes: cardsOf()}})).status, 400, 'confirmed の無い要求は断る');
  const done = await req(`/workflow/scripts/${artifactId}/register`, {method: 'POST', payload: {scenes: cardsOf(), confirmed: true}});
  assert.equal(done.status, 201, JSON.stringify(done.data));
  assert.deepEqual([done.data.sceneCount, done.data.roleCount, done.data.dayCount, done.data.versionNo], [2, 1, 0, 1]);
  assert.deepEqual(done.data.unchecked, [{sceneNo: '8-2', field: 'location'}, {sceneNo: '8-2', field: 'dayNight'}]);
  assert.match(done.data.message, /シーン2件と役1件を香盤に登録しました。撮影日はまだ入っていません。確かめていない印が2件残っています（S#8-2の場所、S#8-2の昼夜）/);
  // シーン（下書き）・役・出演・頁は入り、撮影日と割当は増えない
  assert.deepEqual((await db.all("SELECT scene_no,location,day_night,status FROM scenes WHERE org_id=1 AND work_id=1 AND scene_no LIKE '8-%' ORDER BY scene_no")).map((r) => [r.scene_no, r.location, r.day_night, r.status]),
    [['8-1', '駅前', 'N', 'draft'], ['8-2', '駅前・奥の書庫', 'N', 'draft']]);
  assert.equal(await count(db, "SELECT COUNT(*) AS n FROM production_characters WHERE org_id=1 AND work_id=1 AND key='role:千尋'"), 1);
  assert.equal(await count(db, "SELECT COUNT(*) AS n FROM production_scene_details d JOIN scenes s ON s.org_id=d.org_id AND s.id=d.scene_id WHERE d.org_id=1 AND s.scene_no LIKE '8-%' AND d.page_eighths IS NOT NULL"), 2);
  assert.equal(await count(db, 'SELECT COUNT(*) AS n FROM shooting_days WHERE org_id=1 AND work_id=1'), days);
  // 確定の記録は1つ。シーンと結び、撮影日とは結ばない。監査の記録に登録のみと印の数
  const commit = await db.get('SELECT id,review_id,preview_token FROM workflow_script_commits WHERE org_id=1 AND artifact_id=?', [artifactId]);
  assert.equal(Number(commit.review_id), done.data.reviewId);
  assert.equal(await count(db, 'SELECT COUNT(*) AS n FROM workflow_script_commit_scenes WHERE org_id=1 AND commit_id=?', [commit.id]), 2);
  assert.equal(await count(db, 'SELECT COUNT(*) AS n FROM workflow_script_commit_days WHERE org_id=1 AND commit_id=?', [commit.id]), 0);
  const preview = await db.get('SELECT consumed,input_json FROM workflow_schedule_previews WHERE token=?', [commit.preview_token]);
  assert.equal(Number(preview.consumed), 1);
  assert.equal(JSON.parse(preview.input_json).uncheckedCount, 2);
  const audit = JSON.parse((await db.get("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='workflow_script_commit' AND entity_id=?", [String(commit.id)])).detail_json);
  assert.deepEqual([audit.registerOnly, audit.uncheckedCount, audit.sceneCount, audit.dayCount], [true, 2, 2, 0]);
  // 登録済みの原本は、もう一度の登録も日程案の作成も断る（一覧では登録済み）
  const again = await req(`/workflow/scripts/${artifactId}/register`, {method: 'POST', payload: {scenes: cardsOf(), confirmed: true}});
  assert.equal(again.status, 409);
  assert.match(again.data.error, /この原本は登録済みです/);
  assert.equal((await req(`/workflow/scripts/${artifactId}`)).data.commit != null, true);
});

test('FR-PROD-STRUCT-011 承認済みの同じ中身の版はそのまま使い、同じ作品に登録済みの S#・読み取りに無いシーン・別の組織は何も書かずに断る', async (t) => {
  const {db, req, artifactId} = await fixture({t});
  const checked = [[], ['location', 'dayNight']];
  const approved = await req(`/workflow/scripts/${artifactId}/review`, {method: 'PUT', payload: {scenes: cardsOf(checked)}});
  assert.equal(approved.status, 201);
  const reviews = await count(db, 'SELECT COUNT(*) AS n FROM workflow_script_reviews WHERE org_id=1 AND artifact_id=?', [artifactId]);
  // 別の組織・権限の無い人
  assert.equal((await req(`/workflow/scripts/${artifactId}/register`, {method: 'POST', payload: {scenes: cardsOf(checked), confirmed: true}, headers: {'x-org': '2'}})).status, 403);
  assert.equal((await req(`/workflow/scripts/${artifactId}/register`, {method: 'POST', payload: {scenes: cardsOf(checked), confirmed: true}, headers: {'x-no-projects': '1'}})).status, 403);
  // 読み取りに無いシーンを指す版
  const ghost = cardsOf(checked).map((card, index) => (index === 1 ? {...card, extractionIndex: 9} : card));
  assert.equal((await req(`/workflow/scripts/${artifactId}/register`, {method: 'POST', payload: {scenes: ghost, confirmed: true}})).status, 400);
  const done = await req(`/workflow/scripts/${artifactId}/register`, {method: 'POST', payload: {scenes: cardsOf(checked), confirmed: true}});
  assert.equal(done.status, 201);
  assert.deepEqual([done.data.versionNo, done.data.reviewId, done.data.unchecked], [approved.data.versionNo, approved.data.reviewId, []], '承認済みの版を使い、印は残らない');
  assert.equal(await count(db, 'SELECT COUNT(*) AS n FROM workflow_script_reviews WHERE org_id=1 AND artifact_id=?', [artifactId]), reviews, '版を増やさない');
  assert.equal(done.data.message, 'シーン2件と役1件を香盤に登録しました。撮影日はまだ入っていません');
  // 同じ作品に同じ S# を持つ別の原本は、登録せずに番号の変更を促す
  const other = await req('/workflow/artifacts/extract', {method: 'POST', payload: {kind: 'script', workId: 1, name: 'fukurodo-ep08-copy.pdf', base64: Buffer.from('%PDF-1.4 架空の写し').toString('base64'), mediaType: 'application/pdf'}});
  const scenes = await count(db, 'SELECT COUNT(*) AS n FROM scenes WHERE org_id=1 AND work_id=1');
  const clash = await req(`/workflow/scripts/${other.data.artifactId}/register`, {method: 'POST', payload: {scenes: cardsOf(), confirmed: true}});
  assert.equal(clash.status, 409);
  assert.match(clash.data.error, /登録済みのシーン番号があります: 8-1、8-2/);
  assert.equal(await count(db, 'SELECT COUNT(*) AS n FROM scenes WHERE org_id=1 AND work_id=1'), scenes);
  assert.equal(await count(db, 'SELECT COUNT(*) AS n FROM workflow_script_reviews WHERE org_id=1 AND artifact_id=?', [other.data.artifactId]), 0, '断ったときは版も残さない');
});

test('FR-PROD-SCHED-110 サービストークン（AI）の管理者は台本の確定を 403 で断られるが、同じ原本の「まず登録」は今までどおり通る', async (t) => {
  const {db, req, artifactId} = await fixture({t});
  const ai = {'x-auth': 'service_token'};
  const checked = [[], ['location', 'dayNight']];
  const review = await req(`/workflow/scripts/${artifactId}/review`, {method: 'PUT', payload: {scenes: cardsOf(checked).map((card) => ({...card, estimatedMinutes: 30}))}, headers: ai});
  assert.equal(review.status, 201, JSON.stringify(review.data));
  const preview = await req(`/workflow/scripts/${artifactId}/schedule-preview`, {method: 'POST', headers: ai,
    payload: {reviewId: review.data.reviewId, unit: 'A班', dates: [{date: '2026-12-01', budgetMinutes: 120}], availability: {cast: {千尋: ['2026-12-01']}, locations: {駅前: ['2026-12-01'], '駅前・奥の書庫': ['2026-12-01']}}}});
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  const denied = await req(`/workflow/scripts/${artifactId}/commit`, {method: 'POST', payload: {token: preview.data.token, confirmed: true}, headers: ai});
  assert.equal(denied.status, 403);
  assert.equal(denied.data.error, '確定は人のログインで行ってください。AI は「まず登録」までです');
  assert.equal(await count(db, "SELECT COUNT(*) AS n FROM scenes WHERE org_id=1 AND work_id=1 AND scene_no LIKE '8-%'"), 0);
  assert.equal(await count(db, 'SELECT COUNT(*) AS n FROM workflow_script_commits WHERE org_id=1 AND artifact_id=?', [artifactId]), 0);
  const done = await req(`/workflow/scripts/${artifactId}/register`, {method: 'POST', payload: {scenes: cardsOf(checked).map((card) => ({...card, estimatedMinutes: 30})), confirmed: true}, headers: ai});
  assert.equal(done.status, 201, JSON.stringify(done.data));
  assert.deepEqual([done.data.sceneCount, done.data.dayCount, done.data.reviewId], [2, 0, review.data.reviewId]);
  assert.equal(await count(db, "SELECT COUNT(*) AS n FROM scenes WHERE org_id=1 AND work_id=1 AND scene_no LIKE '8-%'"), 2);
  assert.equal(await count(db, 'SELECT COUNT(*) AS n FROM workflow_script_commits WHERE org_id=1 AND artifact_id=?', [artifactId]), 1);
});

test('FR-PROD-STRUCT-012 登録の文は、残った印の数と場所を必ず言い、控えは撮影日なしで全シーンを日程はあとでの未割当として持つ', () => {
  const unchecked = [{sceneNo: '3', field: 'location'}, {sceneNo: '5', field: 'dayNight'}, {sceneNo: '5', field: 'cast'}, {sceneNo: '9', field: 'pageEighths'}];
  assert.equal(uncheckedSummary(unchecked), 'S#3の場所、S#5の昼夜、S#5の出演者 ほか1件');
  assert.equal(uncheckedSummary([]), '');
  assert.equal(registerMessage({sceneCount: 12, roleCount: 4, unchecked: []}), 'シーン12件と役4件を香盤に登録しました。撮影日はまだ入っていません');
  assert.match(registerMessage({sceneCount: 12, roleCount: 4, unchecked}), /確かめていない印が4件残っています（S#3の場所、S#5の昼夜、S#5の出演者 ほか1件）$/);
  const record = registerRecord([{sceneNo: '1'}, {sceneNo: '2'}], unchecked.slice(0, 1));
  assert.deepEqual(record.input, {registerOnly: true, unit: null, dates: [], uncheckedCount: 1, unchecked: [{sceneNo: '3', field: 'location'}]});
  assert.deepEqual(record.proposal.days, []);
  assert.deepEqual(record.proposal.unassigned.map((x) => x.sceneNo), ['1', '2']);
});

test('FR-PROD-STRUCT-013 登録のあとに残った印は、値を変えずに「確かめた」だけを足した版を追記して確かめ、香盤と確定の記録は変えない', async (t) => {
  const {db, req, artifactId} = await fixture({t});
  const reviews = async () => count(db, 'SELECT COUNT(*) AS n FROM workflow_script_reviews WHERE org_id=1 AND artifact_id=?', [artifactId]);
  const marks = (payload, headers) => req(`/workflow/scripts/${artifactId}/marks`, {method: 'POST', payload, headers});
  // 登録の前は断る（印はシーンの確認の画面で確かめる）
  const before = await marks({baseReviewId: 1, checked: [{sceneNo: '8-2', field: 'location'}]});
  assert.equal(before.status, 409);
  assert.match(before.data.error, /まだ登録していない原本です/);
  const done = await req(`/workflow/scripts/${artifactId}/register`, {method: 'POST', payload: {scenes: cardsOf(), confirmed: true}});
  assert.equal(done.status, 201);
  const scenesBefore = await db.all("SELECT id,scene_no,location,day_night FROM scenes WHERE org_id=1 AND work_id=1 AND scene_no LIKE '8-%' ORDER BY scene_no");
  const n = await reviews();
  // 別の組織・権限の無い人・印でない項目・形の違う要求は、何も書かずに断る
  assert.equal((await marks({baseReviewId: done.data.reviewId, checked: [{sceneNo: '8-2', field: 'location'}]}, {'x-org': '2'})).status, 403);
  assert.equal((await marks({baseReviewId: done.data.reviewId, checked: [{sceneNo: '8-2', field: 'location'}]}, {'x-no-projects': '1'})).status, 403);
  const stray = await marks({baseReviewId: done.data.reviewId, checked: [{sceneNo: '8-1', field: 'location'}]});
  assert.equal(stray.status, 400);
  assert.match(stray.data.error, /確かめる印ではありません.*S#8-1の場所/);
  assert.equal((await marks({baseReviewId: done.data.reviewId, checked: []})).status, 400);
  assert.equal((await marks({checked: [{sceneNo: '8-2', field: 'location'}]})).status, 400);
  // 知らない欄は黙って捨てず、欄の名前を言って断る（docs/rules/architecture.md「受け口の本文の知らない欄」）
  const strayField = await marks({baseReviewId: done.data.reviewId, checked: [{sceneNo: '8-2', field: 'location'}], value: '別の場所'});
  assert.equal(strayField.status, 400);
  assert.match(strayField.data.error, /受け付けない欄があります: value/);
  const strayMark = await marks({baseReviewId: done.data.reviewId, checked: [{sceneNo: '8-2', field: 'location', value: '別の場所'}]});
  assert.equal(strayMark.status, 400);
  assert.match(strayMark.data.error, /受け付けない欄があります: checked\[0\]\.value/);
  assert.equal(await reviews(), n);
  // 1件確かめる: 版が1つ増え、値は同じで checked だけが増える。残りは1件
  const first = await marks({baseReviewId: done.data.reviewId, checked: [{sceneNo: '8-2', field: 'location'}, {sceneNo: '8-2', field: 'location'}]});
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.deepEqual([first.data.versionNo, first.data.checkedCount, first.data.remaining], [2, 1, [{sceneNo: '8-2', field: 'dayNight'}]]);
  assert.equal(first.data.message, '印を1件確かめました。残りは1件です（S#8-2の昼夜）');
  const opened = await req(`/workflow/scripts/${artifactId}`);
  const [latest, registered] = opened.data.reviews;
  assert.equal(latest.id, first.data.reviewId);
  assert.deepEqual(latest.scenes.map(({checked, ...rest}) => rest), registered.scenes.map(({checked, ...rest}) => rest), '値は変えない');
  assert.deepEqual(latest.scenes[1].checked, ['location']);
  // 読んだ版が古い（ほかの画面で先に確かめた）・もう確かめた印は断る
  const stale = await marks({baseReviewId: done.data.reviewId, checked: [{sceneNo: '8-2', field: 'dayNight'}]});
  assert.equal(stale.status, 409);
  assert.match(stale.data.error, /ほかの画面で印が確かめられました/);
  assert.equal((await marks({baseReviewId: first.data.reviewId, checked: [{sceneNo: '8-2', field: 'location'}]})).status, 400);
  // 残りを確かめると印は0件。香盤のシーンと確定の記録（登録のときの版を指す）は変わらない
  const last = await marks({baseReviewId: first.data.reviewId, checked: [{sceneNo: '8-2', field: 'dayNight'}]});
  assert.equal(last.status, 201);
  assert.deepEqual(last.data.remaining, []);
  assert.equal(last.data.message, '印を1件確かめました。登録のときに残した印はすべて確かめました');
  assert.equal(await reviews(), n + 2);
  assert.deepEqual(await db.all("SELECT id,scene_no,location,day_night FROM scenes WHERE org_id=1 AND work_id=1 AND scene_no LIKE '8-%' ORDER BY scene_no"), scenesBefore);
  assert.equal(Number((await db.get('SELECT review_id FROM workflow_script_commits WHERE org_id=1 AND artifact_id=?', [artifactId])).review_id), done.data.reviewId);
  const audits = (await db.all("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='workflow_script_review' ORDER BY id")).map((r) => JSON.parse(r.detail_json)).filter((d) => d.marksAfterRegister);
  assert.deepEqual(audits.map((d) => [d.checkedCount, d.remainingCount, d.baseReviewId]), [[1, 1, done.data.reviewId], [1, 0, first.data.reviewId]]);
});

test('FR-PROD-STRUCT-013 確かめた印の読み取りは、シーン番号と項目の組だけを受け、同じ印を1つにまとめ、文は残りの数と場所を言う', () => {
  assert.deepEqual(readCheckedMarks([{sceneNo: ' 3 ', field: 'location'}, {sceneNo: '3', field: 'location'}, {sceneNo: '5', field: 'cast'}]),
    [{sceneNo: '3', field: 'location'}, {sceneNo: '5', field: 'cast'}]);
  for (const bad of [undefined, [], [{sceneNo: '3'}], [{sceneNo: '', field: 'location'}], [{sceneNo: '3', field: 'synopsis'}], [{sceneNo: 3, field: 'location'}], Array.from({length: 501}, (_, i) => ({sceneNo: String(i), field: 'cast'}))]) {
    assert.throws(() => readCheckedMarks(bad), /確かめた印/);
  }
  assert.equal(marksMessage({checkedCount: 2, remaining: [{sceneNo: '9', field: 'pageEighths'}]}), '印を2件確かめました。残りは1件です（S#9の頁（1/8））');
});

test('FR-PROD-STRUCT-015 残った印は、作品の一覧（香盤が読む）とホームの「次に対応すること」に1件ずつ出て、確かめると消える', async (t) => {
  const {req, artifactId} = await fixture({t});
  const queueItem = async (headers) => (await req('/work-queue?today=2026-11-10', {headers})).data.items.find((item) => item.id === 'script-marks');
  // 登録の前は出ない
  assert.equal((await req('/workflow/script-marks?workId=1')).data.count, 0);
  assert.equal((await queueItem()).count, 0);
  const done = await req(`/workflow/scripts/${artifactId}/register`, {method: 'POST', payload: {scenes: cardsOf(), confirmed: true}});
  assert.equal(done.status, 201);
  const listed = await req('/workflow/script-marks?workId=1');
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.data.marks.map((m) => [m.artifactId, m.sceneNo, m.field, m.label, m.status, m.fileName]),
    [[artifactId, '8-2', 'location', '場所', 'inferred', 'fukurodo-ep08.pdf'], [artifactId, '8-2', 'dayNight', '昼夜', 'inferred', 'fukurodo-ep08.pdf']]);
  assert.match(listed.data.marks[0].reason, /「同・」を直前の場所/);
  // ホーム: 行を押すとその原本の台本の取込を開く
  const item = await queueItem();
  assert.deepEqual([item.count, item.page, item.tone], [2, '台本・香盤', 'warn']);
  assert.deepEqual(item.rows.map((row) => [row.label, row.workId, row.params]), [['S#8-2の場所', 1, {artifact: String(artifactId)}], ['S#8-2の昼夜', 1, {artifact: String(artifactId)}]]);
  assert.match(item.rows[0].detail, /fukurodo-ep08\.pdf$/);
  // 別の組織・案件の権限の無い人には出さない（一覧は 403、ホームは0件）
  assert.equal((await req('/workflow/script-marks?workId=1', {headers: {'x-org': '2'}})).status, 403);
  assert.equal((await req('/workflow/script-marks?workId=1', {headers: {'x-no-projects': '1'}})).status, 403);
  assert.equal((await queueItem({'x-no-projects': '1'})).count, 0);
  assert.equal((await req('/workflow/script-marks')).status, 400);
  // 1件確かめると1件に、全部確かめると0件になる
  const first = await req(`/workflow/scripts/${artifactId}/marks`, {method: 'POST', payload: {baseReviewId: done.data.reviewId, checked: [{sceneNo: '8-2', field: 'location'}]}});
  assert.equal(first.status, 201);
  assert.deepEqual((await req('/workflow/script-marks?workId=1')).data.marks.map((m) => m.field), ['dayNight']);
  assert.equal((await queueItem()).count, 1);
  await req(`/workflow/scripts/${artifactId}/marks`, {method: 'POST', payload: {baseReviewId: first.data.reviewId, checked: [{sceneNo: '8-2', field: 'dayNight'}]}});
  assert.equal((await req('/workflow/script-marks?workId=1')).data.count, 0);
  assert.equal((await queueItem()).count, 0);
});

test('FR-PROD-STRUCT-016 香盤の札は S# ごとに項目名をまとめ、知らせは原本ごとの件数を出す', () => {
  const marks = [{artifactId: 3, fileName: 'a.pdf', sceneNo: '2', label: '場所'}, {artifactId: 3, fileName: 'a.pdf', sceneNo: '2', label: '昼夜'}, {artifactId: 5, fileName: 'b.pdf', sceneNo: '9', label: '頁（1/8）'}];
  assert.deepEqual([...marksBySceneNo(marks)], [['2', '場所・昼夜'], ['9', '頁（1/8）']]);
  assert.deepEqual(marksByScript(marks), [{artifactId: 3, fileName: 'a.pdf', count: 2}, {artifactId: 5, fileName: 'b.pdf', count: 1}]);
  assert.deepEqual([...marksBySceneNo(undefined)], []);
});
