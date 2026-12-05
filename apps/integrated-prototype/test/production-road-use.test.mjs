// 道路使用の依頼の受け口と表（移行 20261126T1949。会社ルートの plans/2026-11-23-location-scout.md の手順6・裁定 S1）。
// 依頼を出す・読む・直す（版で止める）・取り下げる、AI（サービストークン）は読むことと下書きを入れることだけ、下書きは許可申請の準備の版と書類と依頼の結び付きを1回で入れる、
// 提出・許可の状態は AI が入れられない、制作の保存とのかみ合わせを、SQLite と PostgreSQL の両方で確かめる（ON_TEST_DB）。地点・住所・警察署の名前は架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {foreignKeyViolations, openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {identityForEmail} from '../src/session-org.mjs';
import {draftApplication} from '../src/production/road-use/road-use-flow.mjs';
import {readRequestRows} from '../src/production/road-use/road-use-store.mjs';
import {isDbConflict} from '../src/data-platform/db-errors.mjs';
import {aiWriteRefusalMessage} from '../src/auth/ai-allowlist-model.mjs';
import {supersededDocumentIds} from '../src/preprod/permits/permit-model.mjs';

async function login(app, email) {
  const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}
const sender = (app, cookie) => async (path, method = 'GET', payload, headers = {}) => {
  const response = await app.request(`/api${path}`, {method, headers: {...(cookie ? {cookie} : {}), ...(payload ? {'content-type': 'application/json'} : {}), ...headers},
    body: payload ? JSON.stringify(payload) : undefined});
  const type = response.headers.get('content-type') || '';
  return {status: response.status, type, data: type.includes('json') ? await response.json() : await response.text()};
};
const empty = () => ({characters: [], locations: [], sceneDetails: [], appearances: [], looks: [], sceneLooks: [], daySlots: [], calls: []});
const POINTS = [{key: 'corner', name: '架空商店街の角', lat: 35.0, lng: 139.0}, {key: 'rear', name: '架空ビル 裏口'}];
const location = (points = POINTS) => ({key: 'here', name: '架空ロケ地', address: '架空県架空市架空町1-2-3', points});
const LINE = [{lat: 35.0, lng: 139.0}, {lat: 35.001, lng: 139.0}];
const ask = (patch = {}) => ({locationKey: 'here', pointKey: 'corner', lines: [LINE], startsOn: '2026-12-07', startTime: '9:00', endTime: '12:00', note: '歩道で2人が歩く', ...patch});
// 直す本文（画面と同じく地点の欄を送らない。地点は依頼を出したときに決まり、直す本文の地点の欄は知らない欄として 400）
const edit = (patch = {}) => { const {locationKey, pointKey, ...rest} = ask(patch); return rest; };
const b64 = (text) => Buffer.from(text).toString('base64');
const PDF = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 9]);
const draftBody = (officeId, patch = {}) => ({officeId, place: '架空県架空市架空町1-2-3（架空商店街の角）', startsOn: '2026-12-07', note: '寸法は未確認（現地で測る）',
  documents: [{role: 'application', fileName: '申請書_架空_v01.pdf', mimeType: 'application/pdf', base64: PDF.toString('base64')},
    {role: 'map', fileName: 'line_v01.png', mimeType: 'image/png', base64: PNG.toString('base64')}], ...patch});

async function setup(t) {
  const db = await openTestDb({t}), app = createApp({db, mode: 'local'});
  const production = sender(app, await login(app, 'production@openingnight.invalid'));
  const admin = sender(app, await login(app, 'admin@openingnight.invalid'));
  // サービストークンで入った管理者（Worker の認証が付ける印 via・auth_kind と同じ形の identity）
  const aiApp = createApp({db, mode: 'worker', authenticate: async () => ({...await identityForEmail(db, 'admin@openingnight.invalid', '', Date.now()), via: 'service_token', auth_kind: 'service_token'})});
  const ai = sender(aiApp, null);
  // 提出先は人（管理者）が入れる。AI の下書きはその id で選ぶ
  const officeId = (await admin('/permit-offices', 'POST', {name: '架空警察署', leadBusinessDays: 1})).data.id;
  const draft = (patch) => draftBody(officeId, patch);
  let version = 0;
  const saveProduction = async (graph) => {
    const r = await production('/production/1', 'PUT', graph, {'If-Match': String(version)});
    if (r.status === 200) version = r.data.version;
    return r;
  };
  return {db, production, admin, ai, saveProduction, draft, officeId};
}
const ifMatch = (v) => ({'If-Match': String(v)});

test('依頼を出して読み戻せる。寸法は空で未確認、地図の長さは別に出る。線の図は SVG で返る。保存していない地点・線の無い依頼は断る', async (t) => {
  const {db, production, saveProduction} = await setup(t);
  assert.equal((await production('/production/1/road-use-requests', 'POST', ask())).status, 404, '地点が保存されていない');
  assert.equal((await saveProduction({...empty(), locations: [location()]})).status, 200);
  const noLine = await production('/production/1/road-use-requests', 'POST', ask({lines: []}));
  assert.deepEqual([noLine.status, noLine.data.error], [422, '地図かスクショに線を引いてください']);
  const created = await production('/production/1/road-use-requests', 'POST', ask());
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.version, 1);
  const {data: {requests: [read], canWrite}} = await production('/production/1/road-use-requests');
  assert.equal(canWrite, true);
  assert.deepEqual([read.state, read.stateLabel, read.version, read.startsOn, read.endsOn, read.startTime, read.endTime], ['requested', '依頼中', 1, '2026-12-07', '2026-12-07', '09:00', '12:00']);
  assert.deepEqual(read.lines, [LINE]);
  assert.deepEqual([read.sidewalkWidthCm, read.useWidthCm, read.lengthCm], [null, null, null]);
  assert.deepEqual(read.unmeasured, ['歩道の幅', '使う幅', '長さ']);
  assert.equal(read.mapLengthM, 112);
  assert.equal(read.point.name, '架空商店街の角');
  assert.equal(read.place, '架空県架空市架空町1-2-3（架空商店街の角）');
  assert.equal(read.applyBy, null, '提出先が決まるまで最終日は出さない');
  const svg = await production(`/production/1/road-use-requests/${read.key}/line.svg`);
  assert.equal(svg.status, 200);
  assert.match(svg.type, /^image\/svg\+xml/);
  assert.match(svg.data, /①/);
  const [row] = await db.all('SELECT lines_json,length_cm FROM production_road_use_requests WHERE org_id=1 AND work_id=1');
  assert.equal(row.lines_json, '[[[35000000,139000000],[35001000,139000000]]]', '座標は100万倍の整数');
  assert.equal(row.length_cm, null, '線から出した長さを寸法の欄へ入れない');
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('直す・取り下げるは If-Match の版で止める。下書き済みのあと寸法とメモだけなら下書き済みのまま、線を変えると依頼中へ戻る', async (t) => {
  const {production, ai, saveProduction, draft} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const {data: {key}} = await production('/production/1/road-use-requests', 'POST', ask());
  assert.equal((await production(`/production/1/road-use-requests/${key}`, 'PUT', edit())).status, 428);
  assert.equal((await production(`/production/1/road-use-requests/${key}`, 'PUT', edit(), ifMatch(2))).status, 409);
  assert.equal((await production('/production/1/road-use-requests/nope', 'PUT', edit(), ifMatch(1))).status, 404);
  assert.equal((await ai(`/production/1/road-use-requests/${key}/draft`, 'POST', draft(), ifMatch(1))).status, 201);
  const measured = await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({sidewalkWidthCm: 350, useWidthCm: 200, note: '現地で測った'}), ifMatch(2));
  assert.deepEqual([measured.status, measured.data.version, measured.data.state], [200, 3, 'drafted']);
  const moved = await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({lines: [[LINE[0], {lat: 35.002, lng: 139.0}]], sidewalkWidthCm: 350}), ifMatch(3));
  assert.deepEqual([moved.status, moved.data.state], [200, 'requested']);
  const [read] = (await production('/production/1/road-use-requests')).data.requests;
  assert.equal(read.sidewalkWidthCm, 350);
  assert.equal(read.application.versionNo, 1, '申請との結び付きは残る');
  assert.equal((await production(`/production/1/road-use-requests/${key}/withdraw`, 'POST', {}, ifMatch(3))).status, 409);
  const withdrawn = await production(`/production/1/road-use-requests/${key}/withdraw`, 'POST', {}, ifMatch(4));
  assert.deepEqual([withdrawn.status, withdrawn.data.state], [200, 'withdrawn']);
  const after = await production(`/production/1/road-use-requests/${key}`, 'PUT', edit(), ifMatch(5));
  assert.deepEqual([after.status, after.data.error], [409, '取り下げた依頼は直せません。新しく依頼してください'], '取り下げたあとは直せない');
});

test('AI（サービストークン）は依頼を出す・直す・取り下げる・寸法を入れることができず、依頼中の一覧を読み、下書きを入れられる', async (t) => {
  const {db, production, ai, saveProduction} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  // 依頼を出す受け口は AI の許可の一覧に無いので、受け口の手前で断る（FR-CORE-DATA-067。受け口の AI だけの判定も二重に残す）
  const refused = await ai('/production/1/road-use-requests', 'POST', ask());
  assert.deepEqual([refused.status, refused.data.error], [403, aiWriteRefusalMessage('POST', '/api/production/1/road-use-requests')]);
  const {data: {key}} = await production('/production/1/road-use-requests', 'POST', ask());
  assert.equal((await ai(`/production/1/road-use-requests/${key}`, 'PUT', edit({sidewalkWidthCm: 300}), ifMatch(1))).status, 403);
  assert.equal((await ai(`/production/1/road-use-requests/${key}/withdraw`, 'POST', {}, ifMatch(1))).status, 403);
  const pending = await ai('/road-use-requests?state=requested');
  assert.equal(pending.status, 200);
  assert.deepEqual(pending.data.requests.map((r) => [r.key, r.workId, r.workTitle != null, r.state]), [[key, 1, true, 'requested']]);
  assert.equal((await ai('/production/1/road-use-requests')).data.canWrite, false);
  assert.equal((await ai('/road-use-requests?state=nope')).status, 400);
  const rows = await db.all('SELECT version,sidewalk_width_cm FROM production_road_use_requests WHERE org_id=1');
  assert.deepEqual(rows.map((r) => [Number(r.version), r.sidewalk_width_cm]), [[1, null]], '403 では何も書かない');
});

test('下書き: 許可申請（道路・準備の版1）と書類と依頼の結び付きを1回で入れる。提出先は人が入れた id で選び、2回目は同じ申請の版2になる。提出したあとは線・日付を直せず、申請も書き換えない', async (t) => {
  const {db, production, admin, ai, saveProduction, draft} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const {data: {key}} = await production('/production/1/road-use-requests', 'POST', ask());
  assert.equal((await ai(`/production/1/road-use-requests/${key}/draft`, 'POST', draft({state: 'submitted'}), ifMatch(1))).status, 403, 'AI は準備のほかの状態を入れない');
  const drafted = await ai(`/production/1/road-use-requests/${key}/draft`, 'POST', draft(), ifMatch(1));
  assert.equal(drafted.status, 201, JSON.stringify(drafted.data));
  assert.deepEqual([drafted.data.versionNo, drafted.data.requestVersion, drafted.data.state], [1, 2, 'drafted']);
  const applicationId = drafted.data.applicationId;
  const permit = await admin(`/permits/${applicationId}`);
  assert.equal(permit.status, 200);
  assert.equal(permit.data.application.kind, 'road');
  assert.deepEqual(permit.data.versions.map((v) => [v.version_no, v.state, v.place, v.starts_on, v.applied_on]),
    [[1, 'draft', '架空県架空市架空町1-2-3（架空商店街の角）', '2026-12-07', null]]);
  assert.deepEqual(permit.data.documents.map((d) => [d.role, d.file_name]).sort(), [['application', '申請書_架空_v01.pdf'], ['map', 'line_v01.png']]);
  let [read] = (await production('/production/1/road-use-requests')).data.requests;
  assert.deepEqual([read.state, read.application.id, read.application.state, read.application.officeName], ['drafted', applicationId, 'draft', '架空警察署']);
  assert.equal((await ai(`/production/1/road-use-requests/${key}/draft`, 'POST', draft(), ifMatch(2))).status, 409, '下書き済みにはもう一度入れない');
  const audit = await db.all("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='production_road_use_request' AND action='draft'");
  const detail = JSON.parse(audit[0].detail_json);
  assert.deepEqual([detail.via, detail.before.state, detail.after.state, detail.after.startsOn, detail.after.lines], ['service_token', 'requested', 'drafted', '2026-12-07', [[[35000000, 139000000], [35001000, 139000000]]]],
    '下書きの前後の状態と形を監査に残す');

  // 人が線を直す → 依頼中に戻る → 2回目の下書きは同じ申請の版2（同じ書類は二重に結ばない）
  await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({lines: [[LINE[0], {lat: 35.002, lng: 139.0}]]}), ifMatch(2));
  const again = await ai(`/production/1/road-use-requests/${key}/draft`, 'POST', draft(), ifMatch(3));
  assert.deepEqual([again.status, again.data.applicationId, again.data.versionNo], [201, applicationId, 2]);
  assert.equal((await admin(`/permits/${applicationId}`)).data.documents.length, 2);
  [read] = (await production('/production/1/road-use-requests')).data.requests;
  assert.equal(read.application.versionNo, 2);

  // 人が提出にしたあとは、依頼に出たことが分かり、線・日付の直しは 409（寸法とメモは直せる）。AI も申請を書き換えない
  const submit = await admin(`/permits/${applicationId}/state`, 'POST', {state: 'submitted', appliedOn: '2026-12-01', baseVersionNo: 2});
  assert.equal(submit.status, 201, JSON.stringify(submit.data));
  [read] = (await production('/production/1/road-use-requests')).data.requests;
  assert.deepEqual([read.applicationAdvanced, read.application.state, read.application.stateLabel], [true, 'submitted', '提出']);
  const moved = await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({lines: [[LINE[0], {lat: 35.003, lng: 139.0}]]}), ifMatch(4));
  assert.deepEqual([moved.status, moved.data.error], [409, '結んだ申請は提出の段へ進んでいます。線や日付を変えるときは、新しく依頼してください']);
  const measured = await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({lines: [[LINE[0], {lat: 35.002, lng: 139.0}]], sidewalkWidthCm: 300}), ifMatch(4));
  assert.deepEqual([measured.status, measured.data.state], [200, 'drafted'], '寸法だけの直しは通る');
  assert.equal((await ai(`/permits/${applicationId}/versions`, 'POST', {place: 'x', officeId: read.application.officeId, startsOn: '2026-12-07', baseVersionNo: 3})).status, 403,
    'AI は提出した申請に準備の版を重ねない');
  assert.equal((await ai(`/permits/${applicationId}/state`, 'POST', {state: 'draft', baseVersionNo: 3})).status, 403, 'AI は提出した申請を準備へ戻さない');
  assert.deepEqual((await admin(`/permits/${applicationId}`)).data.versions.map((v) => v.state), ['draft', 'draft', 'submitted']);
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('FR-CORE-DATA-067 許可申請の受け口でも、AI は準備（draft）のほかの状態を入れられず、提出した申請に版も原本も足せない。提出先は足せるが設定は直せない（代表 2026-11-24）。監査に via が残る', async (t) => {
  const {db, admin, ai, officeId} = await setup(t);
  const body = {workId: 1, kind: 'road', officeId, place: '架空町1-2-3', startsOn: '2026-12-07'};
  // 提出先は AI も足せる（許可の一覧の行。代表 2026-11-24「AI にも許す」）。監査に via が残り、人の足した提出先には残らない
  const aiOffice = await ai('/permit-offices', 'POST', {name: '架空第二警察署', leadBusinessDays: 2});
  assert.deepEqual([aiOffice.status, aiOffice.data.versionNo], [201, 1], JSON.stringify(aiOffice.data));
  // 提出先の設定を直す版は、許可の一覧に無いので受け口の手前で断り、何も書かない（FR-CORE-DATA-067）
  const aiOfficeVersion = await ai(`/permit-offices/${officeId}/versions`, 'POST', {name: '架空警察署', leadBusinessDays: 0, baseVersionNo: 1});
  assert.deepEqual([aiOfficeVersion.status, aiOfficeVersion.data.error], [403, aiWriteRefusalMessage('POST', `/api/permit-offices/${officeId}/versions`)]);
  const officeRows = await db.all('SELECT version_no,lead_business_days FROM permit_office_versions WHERE org_id=1 AND office_id=? ORDER BY version_no', [officeId]);
  assert.deepEqual(officeRows.map((r) => [Number(r.version_no), r.lead_business_days == null ? null : Number(r.lead_business_days)]), [[1, 1]]);
  const officeAudits = await db.all("SELECT entity_id,action,detail_json FROM audit_log WHERE org_id=1 AND entity_type='permit_office' ORDER BY id");
  assert.deepEqual(officeAudits.map((a) => [a.entity_id, a.action, JSON.parse(a.detail_json).via ?? null]),
    [[String(officeId), 'create', null], [String(aiOffice.data.id), 'create', 'service_token']]);
  const aiSubmitted = await ai('/permits', 'POST', {...body, state: 'submitted', appliedOn: '2026-12-01'});
  assert.deepEqual([aiSubmitted.status, aiSubmitted.data.error], [403, 'AI が提出・許可などの状態を入れられるのは、使う日が過ぎた申請の実績だけです。これからの申請は人が進めます']);
  const aiDraft = await ai('/permits', 'POST', body);
  assert.equal(aiDraft.status, 201);
  assert.equal((await ai(`/permits/${aiDraft.data.id}/state`, 'POST', {state: 'permitted', appliedOn: '2026-12-01', receivedOn: '2026-12-03', baseVersionNo: 1})).status, 403);
  assert.equal((await ai(`/permits/${aiDraft.data.id}/versions`, 'POST', {...body, state: 'submitted', appliedOn: '2026-12-01', baseVersionNo: 1})).status, 403);
  assert.equal((await ai(`/permits/${aiDraft.data.id}/versions`, 'POST', {...body, note: '直した', baseVersionNo: 1})).status, 201, '準備のままの直しは通る');
  assert.equal((await admin(`/permits/${aiDraft.data.id}/state`, 'POST', {state: 'submitted', appliedOn: '2026-12-01', baseVersionNo: 2})).status, 201);
  const states = await db.all('SELECT state FROM permit_application_versions WHERE org_id=1 AND application_id=? ORDER BY version_no', [aiDraft.data.id]);
  assert.deepEqual(states.map((s) => s.state), ['draft', 'draft', 'submitted']);
  // 提出したあとの申請へ、AI は準備の版を重ねない・原本を結ばない（人は結べる）
  assert.equal((await ai(`/permits/${aiDraft.data.id}/versions`, 'POST', {...body, baseVersionNo: 3})).status, 403);
  const document = await db.get("INSERT INTO source_documents(org_id,kind,file_name,media_type,byte_length,sha256,storage,content_base64,received_on,received_by) VALUES(1,'other','架空.pdf','application/pdf',4,?,'inline',?,'2026-12-01',1) RETURNING id",
    ['a'.repeat(64), Buffer.from('%PDF').toString('base64')]);
  const aiLink = await ai(`/permits/${aiDraft.data.id}/documents`, 'POST', {documentId: document.id, role: 'other'});
  assert.deepEqual([aiLink.status, aiLink.data.error], [403, 'この申請は人が提出の段へ進めました。AI は直せません']);
  assert.equal((await admin(`/permits/${aiDraft.data.id}/documents`, 'POST', {documentId: document.id, role: 'other'})).status, 201);
  const audits = await db.all("SELECT action,detail_json FROM audit_log WHERE org_id=1 AND entity_type='permit_application' AND entity_id=? ORDER BY id", [String(aiDraft.data.id)]);
  assert.deepEqual(audits.map((a) => [a.action, JSON.parse(a.detail_json).via ?? null]), [['create', 'service_token'], ['append', 'service_token'], ['append', null]]);
});

test('FR-CORE-DATA-088 使う日が過ぎた申請の実績（申請日・提出・許可・受け取った日・書類）は、根拠をメモに書けば AI の経路でも版を足せる。メモが無ければ 403、使う日が今日か先の申請は 403 のまま。監査に pastRecord が残る（代表 2026-12-05「Bで進めて」）', async (t) => {
  const {db, admin, ai, officeId} = await setup(t);
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const shift = (days) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  const past = {workId: 1, kind: 'road', officeId, place: '架空町1-2-3', startsOn: shift(-20), endsOn: shift(-1)};
  // 終わった申請を AI が実績のまま作る。根拠のメモが無ければ断り、何も書かない
  const noNote = await ai('/permits', 'POST', {...past, state: 'submitted', appliedOn: shift(-25)});
  assert.deepEqual([noNote.status, noNote.data.error], [403, '終わった申請の実績を入れるときは、根拠（領収証・許可証など）をメモに書いてください']);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM permit_applications WHERE org_id=1')).n), 0);
  const created = await ai('/permits', 'POST', {...past, state: 'submitted', appliedOn: shift(-25), note: '架空の領収証の受付日から'});
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.id;
  // 人が提出にした終わった申請へも、根拠つきなら許可と受け取った日を足せる
  const permitted = await ai(`/permits/${id}/versions`, 'POST', {...past, state: 'permitted', appliedOn: shift(-25), receivedOn: shift(-22), note: '架空の許可証の日付から', baseVersionNo: 1});
  assert.equal(permitted.status, 201, JSON.stringify(permitted.data));
  const bare = await ai(`/permits/${id}/versions`, 'POST', {...past, state: 'done', appliedOn: shift(-25), receivedOn: shift(-22), baseVersionNo: 2});
  assert.deepEqual([bare.status, bare.data.error], [403, '終わった申請の実績を入れるときは、根拠（領収証・許可証など）をメモに書いてください']);
  // 終わった申請の使う日を先へ動かして状態を入れることはできない
  const moved = await ai(`/permits/${id}/versions`, 'POST', {...past, endsOn: shift(1), state: 'permitted', appliedOn: shift(-25), receivedOn: shift(-22), note: '架空', baseVersionNo: 2});
  assert.deepEqual([moved.status, moved.data.error], [403, 'AI が提出・許可などの状態を入れられるのは、使う日が過ぎた申請の実績だけです。これからの申請は人が進めます']);
  // 終わった申請には原本も結べる
  const document = await db.get("INSERT INTO source_documents(org_id,kind,file_name,media_type,byte_length,sha256,storage,content_base64,received_on,received_by) VALUES(1,'other','架空.pdf','application/pdf',4,?,'inline',?,'2026-11-01',1) RETURNING id",
    ['b'.repeat(64), Buffer.from('%PDF').toString('base64')]);
  assert.equal((await ai(`/permits/${id}/documents`, 'POST', {documentId: document.id, role: 'other'})).status, 201);
  const states = await db.all('SELECT state,received_on FROM permit_application_versions WHERE org_id=1 AND application_id=? ORDER BY version_no', [id]);
  assert.deepEqual(states.map((s) => [s.state, s.received_on]), [['submitted', null], ['permitted', shift(-22)]]);
  const audits = await db.all("SELECT action,detail_json FROM audit_log WHERE org_id=1 AND entity_type='permit_application' AND entity_id=? AND action IN ('create','append') ORDER BY id", [String(id)]);
  assert.deepEqual(audits.map((a) => [a.action, JSON.parse(a.detail_json).via ?? null, JSON.parse(a.detail_json).pastRecord ?? null]),
    [['create', 'service_token', null], ['append', 'service_token', true]]);
  // 境界: 使う日の終わりが今日の申請は、まだ終わっていないので実績として入れられない
  const todayOne = await ai('/permits', 'POST', {...past, startsOn: today, endsOn: today, state: 'submitted', appliedOn: shift(-3), note: '架空'});
  assert.deepEqual([todayOne.status, todayOne.data.error], [403, 'AI が提出・許可などの状態を入れられるのは、使う日が過ぎた申請の実績だけです。これからの申請は人が進めます']);
  // 人のログインはメモが無くても、これからの申請でも、これまでどおり入れられる
  assert.equal((await admin('/permits', 'POST', {...past, startsOn: today, endsOn: today, state: 'submitted', appliedOn: shift(-3)})).status, 201);
});

test('下書きの本文: 提出先は id で選ぶ（名前で足さない）、SVG の書類は受け取らない。断ったときは何も書かない', async (t) => {
  const {db, production, ai, saveProduction, draft} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const {data: {key}} = await production('/production/1/road-use-requests', 'POST', ask());
  const before = Number((await db.get('SELECT COUNT(*) AS n FROM source_documents WHERE org_id=1')).n);
  const byName = await ai(`/production/1/road-use-requests/${key}/draft`, 'POST', {...draft(), officeId: undefined, officeName: '架空第三警察署'}, ifMatch(1));
  assert.deepEqual([byName.status, byName.data.error], [422, '提出先は、許可申請の画面で人が入れた提出先の id（officeId）で選んでください']);
  const svg = await ai(`/production/1/road-use-requests/${key}/draft`, 'POST', draft({documents: [{role: 'map', fileName: 'line.svg', mimeType: 'image/svg+xml',
    base64: b64('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')}]}), ifMatch(1));
  assert.equal(svg.status, 422);
  assert.equal((await ai(`/production/1/road-use-requests/${key}/draft`, 'POST', draft({officeId: 99999}), ifMatch(1))).status, 422, '無い提出先');
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM source_documents WHERE org_id=1')).n), before, '断ったときは原本も受け取らない');
  assert.equal((await db.all("SELECT id FROM permit_offices WHERE org_id=1 AND name='架空第三警察署'")).length, 0);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM permit_applications WHERE org_id=1')).n, 0);
});

test('全部の作品の一覧は件数で区切る（既定100・上限200。超えたら truncated）', async (t) => {
  const {production, saveProduction} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  for (const day of ['2026-12-07', '2026-12-08', '2026-12-09']) await production('/production/1/road-use-requests', 'POST', ask({startsOn: day}));
  const two = (await production('/road-use-requests?limit=2')).data;
  assert.deepEqual([two.requests.map((r) => r.startsOn), two.truncated, two.limit], [['2026-12-07', '2026-12-08'], true, 2]);
  const all = (await production('/road-use-requests')).data;
  assert.deepEqual([all.requests.length, all.truncated, all.limit], [3, false, 100]);
  assert.equal((await production('/road-use-requests?limit=201')).status, 400);
  assert.equal((await production('/road-use-requests?limit=0')).status, 400);
});

test('権限: 編集の所属の制作担当は読めるが出せない。ほかの組織の人は読めない', async (t) => {
  const {db, production, saveProduction, draft} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const {data: {key}} = await production('/production/1/road-use-requests', 'POST', ask());
  await db.run("UPDATE project_memberships SET permission='edit' WHERE org_id=1 AND project_id=1 AND user_id=3");
  const reader = await production('/production/1/road-use-requests');
  assert.deepEqual([reader.status, reader.data.canWrite], [200, false]);
  assert.equal((await production('/production/1/road-use-requests', 'POST', ask())).status, 403);
  assert.equal((await production(`/production/1/road-use-requests/${key}`, 'PUT', edit(), ifMatch(1))).status, 403);
  assert.equal((await production(`/production/1/road-use-requests/${key}/draft`, 'POST', draft(), ifMatch(1))).status, 403);
  const app = createApp({db, mode: 'local'});
  const outsider = sender(app, await login(app, 'outsider@other.invalid'));
  assert.equal((await outsider('/production/1/road-use-requests')).status, 403);
  assert.equal((await outsider(`/production/1/road-use-requests/${key}/line.svg`)).status, 403);
  assert.deepEqual((await outsider('/road-use-requests')).data.requests, [], 'ほかの組織の依頼は一覧に出ない');
});

test('制作の保存とのかみ合わせ: 依頼のある地点を消す保存は 422。地点の並べ替え・ほかの地点の削除は通り、取り下げたあとは消せる', async (t) => {
  const {production, saveProduction} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const {data: {key}} = await production('/production/1/road-use-requests', 'POST', ask());
  assert.equal((await saveProduction({...empty(), locations: [location([POINTS[1], POINTS[0]])]})).status, 200);
  assert.equal((await saveProduction({...empty(), locations: [location([POINTS[0]])]})).status, 200);
  const blocked = await saveProduction({...empty(), locations: [location([POINTS[1]])]});
  assert.deepEqual([blocked.status, blocked.data.error], [422, '道路使用の依頼がある地点は消せません（1件）。先に依頼を取り下げてください']);
  const [read] = (await production('/production/1/road-use-requests')).data.requests;
  assert.equal(read.pointMissing, false);
  await production(`/production/1/road-use-requests/${key}/withdraw`, 'POST', {}, ifMatch(1));
  assert.equal((await saveProduction({...empty(), locations: [location([POINTS[1]])]})).status, 200);
  const [after] = (await production('/production/1/road-use-requests')).data.requests;
  assert.deepEqual([after.state, after.pointMissing], ['withdrawn', true]);
});

test('スクショの上の手書き: 写真と一緒に出せ、写真は依頼に結んだ作品からだけ読める。写真の無い手書きは断る', async (t) => {
  const {production, saveProduction} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 7]).toString('base64');
  const strokes = [{tool: 'red', width: 0.006, points: [{x: 0.1, y: 0.5}, {x: 0.6, y: 0.5}]}];
  const noImage = await production('/production/1/road-use-requests', 'POST', ask({lines: [], sketchStrokes: strokes}));
  assert.deepEqual([noImage.status, noImage.data.error], [422, '手書きの線はスクショの上に引いてください']);
  const created = await production('/production/1/road-use-requests', 'POST', ask({lines: [], sketchStrokes: strokes, sketchImage: {fileName: 'screenshot.png', mimeType: 'image/png', base64: png}}));
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const [read] = (await production('/production/1/road-use-requests')).data.requests;
  assert.deepEqual(read.sketch.strokes, strokes);
  assert.equal(read.mapLengthM, null);
  const image = await production(`/production/1/road-use-requests/sketch/${read.sketch.documentId}`);
  assert.deepEqual([image.status, image.data.mimeType, image.data.base64], [200, 'image/png', png]);
  assert.equal((await production(`/production/1/road-use-requests/sketch/${read.sketch.documentId + 1000}`)).status, 404);
  assert.equal((await production(`/production/1/road-use-requests/${read.key}/line.svg`)).status, 404, '地図の線が無ければ図は出さない');
});

test('同時: 依頼を出すのと、その地点を消す制作の保存が重なっても、地点の無い依頼中の依頼は残らない（どちらかが止まる）', async (t) => {
  const {db, production, saveProduction} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const [created, saved] = await Promise.all([
    production('/production/1/road-use-requests', 'POST', ask({pointKey: 'rear'})),
    saveProduction({...empty(), locations: [location([POINTS[0]])]}),
  ]);
  const orphans = await db.all(`SELECT r.request_key FROM production_road_use_requests r WHERE r.org_id=1 AND r.state IN ('requested','drafted')
    AND NOT EXISTS(SELECT 1 FROM production_location_points p WHERE p.org_id=r.org_id AND p.work_id=r.work_id AND p.location_key=r.location_key AND p.point_key=r.point_key)`);
  assert.deepEqual(orphans, [], '地点の無い依頼が残らない');
  // 勝つ側は決め打ちしない。通ったのはどちらか一方だけ（依頼が先なら保存が 422、保存が先なら依頼が 404・409）
  assert.equal(Number(created.status === 201) + Number(saved.status === 200), 1, `依頼 ${created.status}・保存 ${saved.status}`);
  const rows = await db.all("SELECT request_key FROM production_road_use_requests WHERE org_id=1 AND point_key='rear'");
  assert.equal(rows.length, created.status === 201 ? 1 : 0, '通った側から残りの行が決まる');
});

test('下書きの batch の中で許可申請の版の連番が外れたら（READ COMMITTED で先に版が足された場合）、共通の衝突として見分けられ、依頼も書かれない', async (t) => {
  const {db, production, ai, saveProduction, draft} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const {data: {key}} = await production('/production/1/road-use-requests', 'POST', ask());
  const first = await ai(`/production/1/road-use-requests/${key}/draft`, 'POST', draft(), ifMatch(1));
  await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({lines: [[LINE[0], {lat: 35.002, lng: 139.0}]]}), ifMatch(2));
  const [current] = await readRequestRows(db, 1, {workId: 1, key});
  const application = await db.get('SELECT id,application_key FROM permit_applications WHERE org_id=1 AND id=?', [first.data.applicationId]);
  const row = {office_id: (await db.get('SELECT office_id FROM permit_application_versions WHERE org_id=1 AND application_id=?', [application.id])).office_id,
    place: 'x', starts_on: '2026-12-07', ends_on: '2026-12-07', applied_on: null, pickup_on: null, received_on: null, state: 'draft', fee_yen: null, note: null};
  // 読んだ版の次（2）でなく、飛んだ番号（5）で足そうとする＝ほかの人が先に版を足した形
  await assert.rejects(draftApplication(db, {orgId: 1, workId: 1, userId: 1, key, expected: 3, current, existing: {id: Number(application.id), application_key: application.application_key, nextVersionNo: 5}, row}),
    (error) => isDbConflict(error));
  const [after] = await readRequestRows(db, 1, {workId: 1, key});
  assert.deepEqual([after.state, Number(after.version)], ['requested', 3], '依頼は書かれない');
});

test('依頼・直し・下書きの本文の知らない欄は 400 で欄の名前を返し、何も書かない。直す本文の地点の欄は知らない欄（地点は依頼を出したときに決まる）', async (t) => {
  const {db, production, ai, saveProduction, draft} = await setup(t);
  await saveProduction({...empty(), locations: [location()]});
  const typo = await production('/production/1/road-use-requests', 'POST', ask({sidewalkWidth: 350}));
  assert.equal(typo.status, 400, JSON.stringify(typo.data));
  assert.deepEqual(typo.data.details.map((e) => e.field), ['sidewalkWidth']);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM production_road_use_requests WHERE org_id=1')).n), 0);
  const {data: {key}} = await production('/production/1/road-use-requests', 'POST', ask());
  const moved = await production(`/production/1/road-use-requests/${key}`, 'PUT', ask({note: '別の地点へ'}), ifMatch(1));
  assert.equal(moved.status, 400, JSON.stringify(moved.data));
  assert.deepEqual(moved.data.details.map((e) => e.field), ['locationKey', 'pointKey']);
  const drafted = await ai(`/production/1/road-use-requests/${key}/draft`, 'POST', draft({placeName: '架空商店街'}), ifMatch(1));
  assert.equal(drafted.status, 400, JSON.stringify(drafted.data));
  assert.deepEqual(drafted.data.details.map((e) => e.field), ['placeName']);
  const doc = await ai(`/production/1/road-use-requests/${key}/draft`, 'POST', draft({documents: [{...draft().documents[0], title: '架空'}]}), ifMatch(1));
  assert.equal(doc.status, 400, JSON.stringify(doc.data));
  assert.deepEqual(doc.data.details.map((e) => e.field), ['documents.0.title']);
  const row = await db.get('SELECT version, state, note, application_id FROM production_road_use_requests WHERE org_id=1 AND request_key=?', [key]);
  assert.deepEqual([Number(row.version), row.state, row.note, row.application_id], [1, 'requested', '歩道で2人が歩く', null]);
});

test('線の図: 地図の口があれば航空写真の絵を埋め込み（X-Line-Map: aerial）、口が無い・取れなければ白い地（plain と理由）。口へ渡すのは線だけ', async (t) => {
  const db = await openTestDb({t});
  const asked = [];
  const PIXEL = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');
  let answer = {reason: 'status_403'};
  const lineMapImage = async (lines) => { asked.push(lines); return typeof answer === 'function' ? answer(lines) : answer; };
  const app = createApp({db, mode: 'local', lineMapImage});
  const production = sender(app, await login(app, 'production@openingnight.invalid'));
  let version = (await production('/production/1')).data?.version ?? 0;
  const saved = await production('/production/1', 'PUT', {...empty(), locations: [location()]}, {'If-Match': String(version)});
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const {data: {key}} = await production('/production/1/road-use-requests', 'POST', ask());
  const read = async () => {
    const response = await app.request(`/api/production/1/road-use-requests/${key}/line.svg`, {headers: {cookie: (await login(app, 'production@openingnight.invalid'))}});
    return {status: response.status, map: response.headers.get('x-line-map'), reason: response.headers.get('x-line-map-reason'), body: await response.text()};
  };
  const failed = await read();
  assert.deepEqual([failed.status, failed.map, failed.reason], [200, 'plain', 'status_403'], '取れなければ白い地');
  assert.match(failed.body, /地図から（目安）/);
  assert.doesNotMatch(failed.body, /<image /);
  assert.deepEqual(asked.at(-1), [LINE], '口へは線の座標だけを渡す（題・住所は渡さない）');
  const {lineMapView} = await import('../src/production/road-use/road-use-model.mjs');
  answer = (lines) => ({image: {mimeType: 'image/png', base64: PIXEL}, view: lineMapView(lines)});
  const ok = await read();
  assert.deepEqual([ok.status, ok.map, ok.reason], [200, 'aerial', null]);
  assert.match(ok.body, new RegExp(`href="data:image/png;base64,${PIXEL}"`));
  assert.match(ok.body, /地図・画像 ©Google/);
  assert.match(ok.body, /架空県架空市架空町1-2-3（架空商店街の角）/, '題は書類の中にだけ書く');
  assert.match(ok.body, /①/);
  assert.doesNotMatch(ok.body, /maps\.googleapis\.com|key=/, '地図の URL と鍵を応答に出さない');
  const none = createApp({db, mode: 'local'});
  const plain = await none.request(`/api/production/1/road-use-requests/${key}/line.svg`, {headers: {cookie: await login(none, 'production@openingnight.invalid')}});
  assert.deepEqual([plain.status, plain.headers.get('x-line-map'), plain.headers.get('x-line-map-reason')], [200, 'plain', 'no_key']);
});

test('FR-PROD-SCOUT-009 FR-PROD-SCOUT-016 「申請書を作る」: 人が押すと、申請書と略図の PDF を作って準備の版に結び、依頼を下書き済みにする。下書き済みでも申請が準備のあいだは作り直せる。作る口へ渡すのは組み立てた欄と略図だけ。AI と口の無い環境は断る', async (t) => {
  const db = await openTestDb({t});
  const asked = [];
  const pdf = (label) => Buffer.from(`%PDF-1.7\n${label}\n%%EOF\n`).toString('base64');
  let answer = () => ({application: pdf('application'), sketch: pdf('sketch'), font: 'cid'});
  const renderRoadUseDocuments = async (request) => { asked.push(request); return answer(request); };
  const app = createApp({db, mode: 'local', renderRoadUseDocuments});
  const production = sender(app, await login(app, 'production@openingnight.invalid'));
  const admin = sender(app, await login(app, 'admin@openingnight.invalid'));
  const aiApp = createApp({db, mode: 'worker', renderRoadUseDocuments,
    authenticate: async () => ({...await identityForEmail(db, 'admin@openingnight.invalid', '', Date.now()), via: 'service_token', auth_kind: 'service_token'})});
  const ai = sender(aiApp, null);
  const officeId = (await admin('/permit-offices', 'POST', {name: '架空警察署', leadBusinessDays: 1})).data.id;
  const version = (await production('/production/1')).data?.version ?? 0;
  assert.equal((await production('/production/1', 'PUT', {...empty(), locations: [location()]}, {'If-Match': String(version)})).status, 200);
  const {data: {key}} = await production('/production/1/road-use-requests', 'POST', ask({sidewalkWidthCm: 350}));
  const place = '架空県架空市架空町1-2-3（架空商店街の角）';
  const path = `/production/1/road-use-requests/${key}/application`;

  assert.equal((await ai(path, 'POST', {officeId, place}, ifMatch(1))).status, 403, 'AI は押せない（人が押したときだけ動く）');
  assert.equal((await production(path, 'POST', {officeId, place, texts: {}}, ifMatch(1))).status, 400, '本文の知らない欄');
  assert.equal((await production(path, 'POST', {officeId, place}, ifMatch(9))).status, 409, '読んだ版が古い');
  const none = createApp({db, mode: 'local'});
  const noRenderer = await sender(none, await login(none, 'production@openingnight.invalid'))(path, 'POST', {officeId, place}, ifMatch(1));
  assert.deepEqual([noRenderer.status, noRenderer.data.error], [503, 'この環境では書類を作れません（書類を作る仕組みがありません）']);
  answer = () => { throw new Error('/opt/app/python/road_use_documents.py line 1'); };
  const broken = await production(path, 'POST', {officeId, place}, ifMatch(1));
  assert.deepEqual([broken.status, broken.data.error], [502, '書類を作れませんでした。時間をおいてもう一度押してください'], '部品の故障は 502 で、内部の文は出さない');
  answer = () => { throw new Error("[Errno 2] No such file: 'C:\\Users\\架空\\road_use_documents.py'"); };
  assert.deepEqual((await production(path, 'POST', {officeId, place}, ifMatch(1))).data.error, '書類を作れませんでした。時間をおいてもう一度押してください', '日本語を含んでも意図した理由でなければ出さない');
  answer = () => { throw new Error('[road-use] 文字が多すぎて様式の枠に収まりません: 架空'); };
  const tooLong = await production(path, 'POST', {officeId, place}, ifMatch(1));
  assert.deepEqual([tooLong.status, tooLong.data.error], [422, '書類を作れませんでした: 文字が多すぎて様式の枠に収まりません: 架空']);
  answer = () => ({application: pdf('application').slice(0, -1), sketch: pdf('sketch')});
  assert.equal((await production(path, 'POST', {officeId, place}, ifMatch(1))).status, 502, '形の合わない base64 は 500 にせず断る');
  answer = () => ({application: Buffer.from('not a pdf').toString('base64'), sketch: pdf('sketch')});
  assert.equal((await production(path, 'POST', {officeId, place}, ifMatch(1))).status, 502, 'PDF でなければ結ばない');
  assert.equal((await db.all('SELECT id FROM permit_applications WHERE org_id=1')).length, 0, '断ったときは何も書かない');

  answer = () => ({application: pdf('application'), sketch: pdf('sketch'), font: 'cid'});
  asked.length = 0;
  const made = await production(path, 'POST', {officeId, place}, ifMatch(1));
  assert.equal(made.status, 201, JSON.stringify(made.data));
  assert.deepEqual([made.data.state, made.data.versionNo, made.data.requestVersion, made.data.map, made.data.texts], ['drafted', 1, 2, 'plain', 'template']);
  assert.deepEqual(made.data.checks, ['申請者（住所・会社名・代表者）を許可申請の画面の「申請者」に入れる', '現場責任者（住所・名前・電話）を依頼に入れる', '略図の「使う幅」を現地で測って書く', '略図の「長さ」を現地で測って書く',
    '略図にカメラの位置・向きと被写体の位置を描く', '撮影で車両を使うかを確かめる', '使うシーンを選ぶ（台本の抜粋に使う）']);
  const [{fields, drawing}] = asked;
  assert.deepEqual([fields.station, fields.place, fields.attach, fields.period.from, fields.period.to], ['架空', place, '航空写真・略図', ['8', '12', '7', '9'], ['8', '12', '7', '12']]);
  assert.deepEqual([fields.applicant, fields.lead_name], ['', '']);
  assert.match(fields.method, /三脚/);
  assert.deepEqual([drawing.image, drawing.attribution, drawing.sections.map((s) => s.label), drawing.polylines.length], [null, null, ['①'], 1], '地図の口が無ければ白い地に線');
  assert.deepEqual(drawing.dimensions.slice(0, 3).map((d) => d.value), ['3.5 m', '', '']);
  const permit = await admin(`/permits/${made.data.applicationId}`);
  assert.deepEqual(permit.data.versions.map((v) => [v.version_no, v.state, v.place, v.starts_on, v.office_id]), [[1, 'draft', place, '2026-12-07', officeId]]);
  assert.deepEqual(permit.data.documents.map((d) => [d.role, d.file_name, d.media_type]).sort(),
    [['application', '申請書_版1_2026-12-07_架空県架空市架空町1-2-3（架空商店街の角）.pdf', 'application/pdf'], ['sketch', '略図_版1_2026-12-07_架空県架空市架空町1-2-3（架空商店街の角）.pdf', 'application/pdf']]);
  const [read] = (await production('/production/1/road-use-requests')).data.requests;
  assert.deepEqual([read.state, read.application.id], ['drafted', made.data.applicationId]);
  // 下書き済みでも、結んだ申請が準備のあいだは作り直せる（寸法を入れたあとなど。同じ申請の版2。代表 2026-12-02 の案A）
  // 寸法を入れたあとの書類は中身が変わる（同じ中身なら同じ原本のまま）
  answer = () => ({application: pdf('application 2'), sketch: pdf('sketch 2'), font: 'cid'});
  const remade = await production(path, 'POST', {officeId, place}, ifMatch(2));
  assert.deepEqual([remade.status, remade.data.applicationId, remade.data.versionNo, remade.data.requestVersion], [201, made.data.applicationId, 2, 3]);
  assert.equal((await production(path, 'POST', {officeId, place}, ifMatch(2))).status, 409, '読んだ版が古ければ断る');
  // 作り直した書類は「版2」の名前で結ばれ、許可申請の画面は前の版を見分けられる。監査は初めの下書きと分けて redraft
  const remadeDocs = (await admin(`/permits/${made.data.applicationId}`)).data.documents;
  assert.deepEqual(remadeDocs.map((d) => d.file_name).filter((n) => n.includes('_版2_')).sort(),
    ['略図_版2_2026-12-07_架空県架空市架空町1-2-3（架空商店街の角）.pdf', '申請書_版2_2026-12-07_架空県架空市架空町1-2-3（架空商店街の角）.pdf'].sort());
  assert.deepEqual([...supersededDocumentIds(remadeDocs)].map((id) => remadeDocs.find((d) => Number(d.id) === id).file_name).sort(),
    permit.data.documents.map((d) => d.file_name).sort(), '前の版は版1の2つ');
  assert.deepEqual((await db.all("SELECT action FROM audit_log WHERE org_id=1 AND entity_type='production_road_use_request' AND action IN ('draft','redraft') ORDER BY id")).map((r) => r.action), ['draft', 'redraft']);
  // 人が提出へ進めたあとは作り直さない
  const latest = (await admin(`/permits/${made.data.applicationId}`)).data.versions.at(-1);
  assert.equal((await admin(`/permits/${made.data.applicationId}/state`, 'POST', {state: 'submitted', appliedOn: '2026-12-01', baseVersionNo: Number(latest.version_no)})).status, 201);
  const advanced = await production(path, 'POST', {officeId, place}, ifMatch(3));
  assert.deepEqual([advanced.status, advanced.data.error], [409, '申請はもう準備の状態ではありません。許可申請の画面で直してください']);
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('FR-PROD-SCOUT-009 FR-PROD-SCOUT-021 「申請書を作る」: 地図の口があれば一式の2は2段広い航空写真、3の略図は線を収める大きさの白黒の地図を下地にする（口へは線と絵の種類だけを渡す）。スクショの手書きだけの依頼と、制作の編集権限の無い人は断る', async (t) => {
  const db = await openTestDb({t});
  const PIXEL = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');
  const {lineMapView} = await import('../src/production/road-use/road-use-model.mjs');
  const mapAsked = [], asked = [];
  let big = false;
  const lineMapImage = async (lines, options) => { mapAsked.push([lines, options]); const zoomOut = options?.kind === 'aerial' ? 2 : 0;
    return {image: {mimeType: 'image/png', base64: big ? 'A'.repeat(4_000_000) : `${options?.kind}:${PIXEL}`}, view: lineMapView(lines, {zoomOut})}; };
  const renderRoadUseDocuments = async (request) => { asked.push(request); return {application: Buffer.from('%PDF-1.7 a\n%%EOF\n').toString('base64'), sketch: Buffer.from('%PDF-1.7 s\n%%EOF\n').toString('base64')}; };
  const app = createApp({db, mode: 'local', lineMapImage, renderRoadUseDocuments});
  const production = sender(app, await login(app, 'production@openingnight.invalid'));
  const admin = sender(app, await login(app, 'admin@openingnight.invalid'));
  const officeId = (await admin('/permit-offices', 'POST', {name: '架空警察署', leadBusinessDays: 1})).data.id;
  const version = (await production('/production/1')).data?.version ?? 0;
  await production('/production/1', 'PUT', {...empty(), locations: [location()]}, {'If-Match': String(version)});
  const {data: {key}} = await production('/production/1/road-use-requests', 'POST', ask());
  const made = await production(`/production/1/road-use-requests/${key}/application`, 'POST', {officeId, place: '架空町1-2-3'}, ifMatch(1));
  assert.deepEqual([made.status, made.data.map, made.data.aerial], [201, 'aerial', 'aerial']);
  assert.deepEqual(mapAsked, [[[LINE], {kind: 'sketch'}], [[LINE], {kind: 'aerial'}]], '地図の口へは線の座標と絵の種類だけ（場所の文・題は渡さない）');
  assert.deepEqual([asked[0].drawing.image.base64, asked[0].drawing.polylines, asked[0].drawing.attribution], [`sketch:${PIXEL}`, [], '地図・画像 ©Google'], '略図は白黒の地図');
  const aerial = asked[0].package.aerial;
  assert.deepEqual([aerial.image.base64, aerial.marks, aerial.dimensions], [`aerial:${PIXEL}`, undefined, undefined], '一式の2は航空写真で、寸法・カメラは描かない');
  // 一式の2は略図より2段広い（同じ線が4分の1の長さに描かれる）
  const span = (d) => Math.hypot(d.sections[0].end[0] - d.sections[0].start[0], d.sections[0].end[1] - d.sections[0].start[1]);
  assert.ok(Math.abs(span(asked[0].drawing) / span(aerial) - 4) < 0.05, `${span(asked[0].drawing)} / ${span(aerial)}`);
  assert.deepEqual(aerial.pin, aerial.sections[0].start, 'メインの地点の印は地点の座標（この試験では線の始まりと同じ所）');
  // 2枚の絵が書類を作る口の本文に収まらないほど大きければ、航空写真を白い地に落とす（略図の絵は残す）
  big = true;
  const bigMade = await production(`/production/1/road-use-requests/${key}/application`, 'POST', {officeId, place: '架空町1-2-3'}, ifMatch(2));
  assert.deepEqual([bigMade.status, bigMade.data.map, bigMade.data.aerial, asked.at(-1).package.aerial.image], [201, 'aerial', 'plain', null]);
  big = false;

  const PHOTO = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 5]).toString('base64');
  const sketchOnly = await production('/production/1/road-use-requests', 'POST', ask({pointKey: 'rear', lines: [],
    sketchStrokes: [{tool: 'red', width: 0.006, points: [{x: 0.1, y: 0.5}, {x: 0.6, y: 0.5}]}], sketchImage: {fileName: 'shot.png', mimeType: 'image/png', base64: PHOTO}}));
  assert.equal(sketchOnly.status, 201, JSON.stringify(sketchOnly.data));
  const refused = await production(`/production/1/road-use-requests/${sketchOnly.data.key}/application`, 'POST', {officeId, place: '架空町1-2-3'}, ifMatch(1));
  assert.deepEqual([refused.status, refused.data.error], [422, '地図に線を引いた依頼だけ書類を作れます（スクショの手書きだけの依頼は、Claude に頼んで作ります）']);
  await db.run("UPDATE project_memberships SET permission='edit' WHERE org_id=1 AND project_id=1 AND user_id=3");
  assert.equal((await production(`/production/1/road-use-requests/${sketchOnly.data.key}/application`, 'POST', {officeId, place: '架空町1-2-3'}, ifMatch(1))).status, 403,
    '編集の所属の制作担当（制作の保存ができない人）は押せない');
});

test('FR-PROD-SCOUT-014 「申請書を作る」の文章は、AI の口と上限があれば AI が書き、呼ぶ前に番号つきの行、呼んだあとに結果の行を残す（メモの本文は残さない）。決まり A の語・URL の文は断り、失敗は 502、上限を超えたら 429', async (t) => {
  const db = await openTestDb({t});
  let answer;
  const asked = [], rendered = [];
  const roadUseAi = {dailyLimit: 4, writeTexts: async (input) => { asked.push(input); return typeof answer === 'function' ? answer(input) : answer; }};
  const renderRoadUseDocuments = async (request) => { rendered.push(request); return {application: Buffer.from('%PDF-1.7 a\n%%EOF\n').toString('base64'), sketch: Buffer.from('%PDF-1.7 s\n%%EOF\n').toString('base64')}; };
  const app = createApp({db, mode: 'local', renderRoadUseDocuments, roadUseAi});
  const production = sender(app, await login(app, 'production@openingnight.invalid'));
  const admin = sender(app, await login(app, 'admin@openingnight.invalid'));
  const officeId = (await admin('/permit-offices', 'POST', {name: '架空警察署', leadBusinessDays: 1})).data.id;
  const version = (await production('/production/1')).data?.version ?? 0;
  await production('/production/1', 'PUT', {...empty(), locations: [location()]}, {'If-Match': String(version)});
  const {data: {key}} = await production('/production/1/road-use-requests', 'POST', ask({note: '架空太郎さんが歩道を歩く'}));
  const path = `/production/1/road-use-requests/${key}/application`;
  const place = '架空県架空市架空町1-2-3（架空商店街の角）';
  assert.deepEqual((await production('/production/1/road-use-requests')).data.aiTexts, {enabled: true, dailyLimit: 4, remaining: 4});

  answer = {reason: 'unreachable', model: 'claude-opus-5-5'};
  const failed = await production(path, 'POST', {officeId, place}, ifMatch(1));
  assert.deepEqual([failed.status, failed.data.error], [502, 'AI が文章を書けませんでした。時間をおいてもう一度押してください']);
  answer = {texts: {purpose: '撮影のため', method: '撮影中は車両を止めて撮る', notes: []}, model: 'claude-opus-5-5', usage: {inputTokens: 10, outputTokens: 5}};
  const rejected = await production(path, 'POST', {officeId, place}, ifMatch(1));
  assert.deepEqual([rejected.status, rejected.data.error], [422, 'AI の文章を使えませんでした（方法に窓口が嫌う書き方（止め）があります。「誘導する」と書きます）。もう一度押してください']);
  assert.equal(rendered.length, 0, '断った文で書類を作らない');
  assert.equal((await db.all('SELECT id FROM permit_applications WHERE org_id=1')).length, 0);

  answer = {texts: {purpose: '映画の撮影のため', method: 'カメラ・三脚を使い、通行人・車両は誘導員が誘導する', notes: ['連絡は https://example.invalid へ']}, model: 'claude-opus-5-5'};
  const linked = await production(path, 'POST', {officeId, place}, ifMatch(1));
  assert.deepEqual([linked.status, linked.data.error], [422, 'AI の文章を使えませんでした（注意事項1にURLがあります（AI の文には書かせません））。もう一度押してください'], 'メモの命令に従った URL は申請書に載せない');
  answer = {texts: {purpose: '映画の撮影のため', method: 'カメラ・三脚を使い、通行人・車両は誘導員が誘導する', notes: ['路上に車両を停めない']}, model: 'claude-opus-5-5', usage: {inputTokens: 300, outputTokens: 40}};
  const made = await production(path, 'POST', {officeId, place}, ifMatch(1));
  assert.deepEqual([made.status, made.data.texts], [201, 'ai'], JSON.stringify(made.data));
  assert.deepEqual([rendered[0].fields.purpose, rendered[0].fields.method, rendered[0].drawing.notes], ['映画の撮影のため', 'カメラ・三脚を使い、通行人・車両は誘導員が誘導する', ['路上に車両を停めない']]);
  assert.deepEqual(asked[0].facts.place, place);
  assert.equal(asked[0].note, '架空太郎さんが歩道を歩く', 'AI にはメモを渡す');
  const runs = await db.all(`SELECT r.status,r.reason,r.model,c.input_json,r.output_json,r.input_tokens,r.output_tokens,c.request_version,c.seq
    FROM road_use_ai_calls c JOIN road_use_ai_results r ON r.org_id=c.org_id AND r.call_id=c.id WHERE c.org_id=1 ORDER BY c.id`);
  assert.deepEqual(runs.map((r) => Number(r.seq)), [1, 2, 3, 4], '呼ぶ前に番号を取る');
  assert.deepEqual(runs.map((r) => [r.status, r.model, Number(r.request_version)]), [['failed', 'claude-opus-5-5', 1], ['rejected', 'claude-opus-5-5', 1], ['rejected', 'claude-opus-5-5', 1], ['ok', 'claude-opus-5-5', 1]]);
  assert.equal(runs[0].reason, 'unreachable');
  assert.match(runs[1].reason, /止め/);
  assert.deepEqual([Number(runs[3].input_tokens), Number(runs[3].output_tokens), JSON.parse(runs[3].output_json).method], [300, 40, 'カメラ・三脚を使い、通行人・車両は誘導員が誘導する']);
  for (const run of runs) {
    assert.doesNotMatch(run.input_json, /架空太郎/, '記録にはメモの本文（人の名前）を残さない');
    assert.equal(JSON.parse(run.input_json).noteLength, '架空太郎さんが歩道を歩く'.length);
  }
  assert.deepEqual((await production('/production/1/road-use-requests')).data.aiTexts, {enabled: true, dailyLimit: 4, remaining: 0}, '失敗と断りも1回に数える');

  // 上限を使い切ったら AI を呼ばずに 429
  await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({note: '直した', lines: [[LINE[0], {lat: 35.002, lng: 139.0}]]}), ifMatch(2));
  const before = asked.length;
  const limited = await production(path, 'POST', {officeId, place}, ifMatch(3));
  assert.deepEqual([limited.status, limited.data.error], [429, 'AI が文章を書けるのは組織で1日4回までです。明日もう一度押してください']);
  assert.equal(asked.length, before);
  await assert.rejects(db.run("UPDATE road_use_ai_results SET status='ok' WHERE org_id=1"), (error) => error.dbError?.kind === 'raise', '記録は書き換えない');
  await assert.rejects(db.run('DELETE FROM road_use_ai_calls WHERE org_id=1'), (error) => error.dbError?.kind === 'raise');
  // 同じ日・同じ番号の「呼ぶ」の行は DB が断る（同時に押されても上限を超えない）
  const {reserveAiCall} = await import('../src/production/road-use/road-use-store.mjs');
  const call = {orgId: 1, day: '2099-01-01', limit: 1, workId: 1, key, requestVersion: 1, userId: 1, input: {n: 1}};
  assert.equal(typeof await reserveAiCall(db, call), 'number');
  assert.equal(await reserveAiCall(db, call), null, '上限に届いたら足さない');
  await assert.rejects(db.run(`INSERT INTO road_use_ai_calls(org_id,day,seq,work_id,request_key,request_version,input_json,created_by) VALUES(1,'2099-01-01',1,1,?,1,'{}',1)`, [key]),
    (error) => error.dbError?.kind === 'unique');
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('FR-PROD-SCOUT-015 カメラと被写体の印: 依頼と一緒に保存して読み戻せ、直す本文に印が無ければ今の印を残し、印を変えた直しは依頼中へ戻す（略図を作り直す）。提出のあとは印も直せない。略図には人が置いた印と向きを渡す', async (t) => {
  const db = await openTestDb({t});
  const rendered = [];
  const renderRoadUseDocuments = async (request) => { rendered.push(request); return {application: Buffer.from('%PDF-1.7 a\n%%EOF\n').toString('base64'), sketch: Buffer.from('%PDF-1.7 s\n%%EOF\n').toString('base64')}; };
  const app = createApp({db, mode: 'local', renderRoadUseDocuments});
  const production = sender(app, await login(app, 'production@openingnight.invalid'));
  const admin = sender(app, await login(app, 'admin@openingnight.invalid'));
  const officeId = (await admin('/permit-offices', 'POST', {name: '架空警察署', leadBusinessDays: 1})).data.id;
  const version = (await production('/production/1')).data?.version ?? 0;
  await production('/production/1', 'PUT', {...empty(), locations: [location()]}, {'If-Match': String(version)});
  const marks = [{kind: 'camera', label: 'S12', lat: 35.0003, lng: 139.0001, heading: 90}, {kind: 'subject', label: 'S12', lat: 35.0004, lng: 139.0002}];
  const bad = await production('/production/1/road-use-requests', 'POST', ask({marks: [{kind: 'subject', label: 'S', lat: 35, lng: 139, heading: 10}]}));
  assert.deepEqual([bad.status, bad.data.error], [422, '向きはカメラの印だけに付けます（印1）']);
  const created = await production('/production/1/road-use-requests', 'POST', ask({marks}));
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const key = created.data.key;
  const read = async () => (await production('/production/1/road-use-requests')).data.requests.find((r) => r.key === key);
  assert.deepEqual((await read()).marks, [{kind: 'camera', label: 'S12', lat: 35.0003, lng: 139.0001, heading: 90}, {kind: 'subject', label: 'S12', lat: 35.0004, lng: 139.0002, heading: null}]);
  // 印の欄の無い直しは今の印を残す
  assert.equal((await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({note: 'メモだけ'}), ifMatch(1))).status, 200);
  assert.equal((await read()).marks.length, 2);
  const made = await production(`/production/1/road-use-requests/${key}/application`, 'POST', {officeId, place: '架空町1-2-3'}, ifMatch(2));
  assert.equal(made.status, 201, JSON.stringify(made.data));
  assert.deepEqual(rendered[0].drawing.marks.map((m) => [m.kind, m.label, m.heading, m.text]), [['camera', 'S12', 90, 'カメラ S12（東向き）'], ['subject', 'S12', null, '被写体 S12']]);
  assert.equal(made.data.checks.includes('略図にカメラの位置・向きと被写体の位置を描く'), false);
  // 同じ印を送り直す直しは下書き済みのまま。AI は印を直せない
  const same = await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({note: '同じ印', marks}), ifMatch(3));
  assert.deepEqual([same.status, same.data.state], [200, 'drafted']);
  const aiApp = createApp({db, mode: 'worker', authenticate: async () => ({...await identityForEmail(db, 'admin@openingnight.invalid', '', Date.now()), via: 'service_token', auth_kind: 'service_token'})});
  assert.equal((await sender(aiApp, null)(`/production/1/road-use-requests/${key}`, 'PUT', edit({marks: []}), ifMatch(4))).status, 403);
  const ctrl = await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({marks: [{kind: 'subject', label: 'A\nB', lat: 35, lng: 139}]}), ifMatch(4));
  assert.deepEqual([ctrl.status, ctrl.data.error], [422, '印1の名前に読めない文字があります（改行は使えません）']);
  // 印を消す（null も空の並びと同じ）と依頼中へ戻る（作った略図と食い違うので、申請書を作り直す）
  const cleared = await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({note: '同じ印', marks: null}), ifMatch(4));
  assert.deepEqual([cleared.status, cleared.data.state], [200, 'requested']);
  assert.deepEqual((await read()).marks, []);
  assert.equal((await db.all('SELECT * FROM production_road_use_marks WHERE org_id=1')).length, 0);
  const audit = await db.all("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='production_road_use_request' AND action IN ('create','update') ORDER BY id");
  assert.deepEqual(audit.map((a) => [JSON.parse(a.detail_json).before?.marks ?? null, JSON.parse(a.detail_json).after.marks ?? null]), [[null, 2], [2, null], [2, 2], [2, 0]],
    '監査には直す前と後の印の数を残す（欄の無い直しは後を残さない）');
  // 提出したあとは、印を変える直しも断る（出した略図と食い違う）
  await production(`/production/1/road-use-requests/${key}/application`, 'POST', {officeId, place: '架空町1-2-3'}, ifMatch(5));
  const latest = (await admin(`/permits/${made.data.applicationId}`)).data.versions.at(-1);
  assert.equal((await admin(`/permits/${made.data.applicationId}/state`, 'POST', {state: 'submitted', appliedOn: '2026-12-01', baseVersionNo: Number(latest.version_no)})).status, 201);
  const moved = await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({note: '同じ印', marks}), ifMatch(6));
  assert.deepEqual([moved.status, moved.data.error], [409, '結んだ申請は提出の段へ進んでいます。線や日付を変えるときは、新しく依頼してください']);
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('FR-PROD-SCOUT-017 定型文: 組織で足す・止め（AI と編集の権限の無い人は断る）、選んだ文はそのまま書類に入り、AI には定型文を渡して残りだけを書かせる。止めた文・三脚の無い方法は断る', async (t) => {
  const db = await openTestDb({t});
  let answer = null;
  const asked = [], rendered = [];
  const roadUseAi = {dailyLimit: 5, writeTexts: async (input) => { asked.push(input); return answer; }};
  let n = 0;
  const renderRoadUseDocuments = async (request) => { rendered.push(request); n += 1; return {application: Buffer.from(`%PDF-1.7 a${n}\n%%EOF\n`).toString('base64'), sketch: Buffer.from(`%PDF-1.7 s${n}\n%%EOF\n`).toString('base64')}; };
  const app = createApp({db, mode: 'local', renderRoadUseDocuments});
  const aiApp = createApp({db, mode: 'local', renderRoadUseDocuments, roadUseAi});
  const production = sender(app, await login(app, 'production@openingnight.invalid'));
  const withAi = sender(aiApp, await login(aiApp, 'production@openingnight.invalid'));
  const admin = sender(app, await login(app, 'admin@openingnight.invalid'));
  const token = sender(createApp({db, mode: 'worker', renderRoadUseDocuments,
    authenticate: async () => ({...await identityForEmail(db, 'admin@openingnight.invalid', '', Date.now()), via: 'service_token', auth_kind: 'service_token'})}), null);
  const officeId = (await admin('/permit-offices', 'POST', {name: '架空警察署', leadBusinessDays: 1})).data.id;
  const version = (await production('/production/1')).data?.version ?? 0;
  await production('/production/1', 'PUT', {...empty(), locations: [location()]}, {'If-Match': String(version)});
  const phrasesNow = async () => (await production('/production/1/road-use-requests')).data.phrases.map((p) => [p.no, p.kind, p.text]);
  assert.equal((await phrasesNow()).length, 5, '最初から入っている5つ');

  // 足す: 決まり A の語・同じ文・知らない欄・AI は断る。止める: 最初から入っている文も止められ、2回目は 404
  assert.deepEqual((await production('/production/1/road-use-phrases', 'POST', {kind: 'method', text: '照明は使わない'})).data, {ok: true, no: 101, kind: 'method', text: '照明は使わない'});
  assert.equal((await production('/production/1/road-use-phrases', 'POST', {kind: 'method', text: '照明は使わない'})).status, 409);
  const stopWord = await production('/production/1/road-use-phrases', 'POST', {kind: 'note', text: '車を止めて撮影'});
  assert.deepEqual([stopWord.status, stopWord.data.error], [422, '定型文に窓口が嫌う書き方（止め）があります。「誘導する」と書きます']);
  assert.equal((await production('/production/1/road-use-phrases', 'POST', {kind: 'note', text: '架空', orgId: 2})).status, 400);
  assert.equal((await token('/production/1/road-use-phrases', 'POST', {kind: 'note', text: '架空'})).status, 403, 'AI は足せない');
  assert.equal((await token('/production/1/road-use-phrases/4/stop', 'POST', {})).status, 403, 'AI は止められない');
  assert.deepEqual((await production('/production/1/road-use-phrases/4/stop', 'POST', {})).data, {ok: true, no: 4});
  assert.equal((await production('/production/1/road-use-phrases/4/stop', 'POST', {})).status, 404);
  assert.deepEqual((await phrasesNow()).map(([no]) => no), [1, 2, 3, 5, 101]);
  await db.run("UPDATE project_memberships SET permission='edit' WHERE org_id=1 AND project_id=1 AND user_id=3");
  assert.equal((await production('/production/1/road-use-phrases', 'POST', {kind: 'note', text: '架空の注意'})).status, 403, '編集の所属の制作担当は足せない');
  await db.run("UPDATE project_memberships SET permission='production' WHERE org_id=1 AND project_id=1 AND user_id=3");
  const audit = await db.all("SELECT action FROM audit_log WHERE org_id=1 AND entity_type='production_road_use_phrase' ORDER BY id");
  assert.deepEqual(audit.map((r) => r.action), ['add_phrase', 'stop_phrase']);

  // 決まった文で作る: 選んだ定型文がそのまま入り、決まった文の方法は重ねない
  const {data: {key}} = await production('/production/1/road-use-requests', 'POST', ask());
  const path = `/production/1/road-use-requests/${key}/application`;
  const place = '架空県架空市架空町1-2-3（架空商店街の角）';
  const stopped = await production(path, 'POST', {officeId, place, phrases: {purpose: 1, method: [4], notes: []}}, ifMatch(1));
  assert.deepEqual([stopped.status, stopped.data.error], [422, '選んだ定型文が見つかりません（止められたかもしれません）。開き直してください']);
  const noTripod = await production(path, 'POST', {officeId, place, phrases: {purpose: 1, method: [3], notes: []}}, ifMatch(1));
  assert.deepEqual([noTripod.status, noTripod.data.error], [422, '方法に「三脚」がありません']);
  const made = await production(path, 'POST', {officeId, place, phrases: {purpose: 1, method: [2, 3, 101], notes: [5]}}, ifMatch(1));
  assert.equal(made.status, 201);
  assert.deepEqual([rendered.at(-1).fields.purpose, rendered.at(-1).fields.method], ['映画「風のあとさき」の撮影のため', 'カメラ・三脚を使用しての撮影。通行人・車両は誘導員が誘導する。照明は使わない。'], '目的の定型文の〔作品名〕は作品の題');
  assert.equal(rendered.at(-1).drawing.notes[0], '機材車は道路に停めず、駐車場に停める');

  // AI で作り直す: AI へは選んだ定型文を渡し、AI の文は定型文のあとに足す
  answer = {texts: {purpose: '', method: '撮影は短時間で行う', notes: ['機材は歩道の端に置く']}, model: 'claude-opus-5-5'};
  const remade = await withAi(path, 'POST', {officeId, place, phrases: {purpose: 1, method: [2, 3], notes: [5]}}, ifMatch(2));
  assert.equal(remade.status, 201);
  assert.deepEqual(asked.at(-1).facts.fixed, {purpose: '映画「風のあとさき」の撮影のため', method: ['カメラ・三脚を使用しての撮影', '通行人・車両は誘導員が誘導する'], notes: ['機材車は道路に停めず、駐車場に停める'], methodRoom: 200 - 'カメラ・三脚を使用しての撮影。通行人・車両は誘導員が誘導する。'.length});
  assert.deepEqual([rendered.at(-1).fields.purpose, rendered.at(-1).fields.method, rendered.at(-1).drawing.notes],
    ['映画「風のあとさき」の撮影のため', 'カメラ・三脚を使用しての撮影。通行人・車両は誘導員が誘導する。撮影は短時間で行う。', ['機材車は道路に停めず、駐車場に停める', '機材は歩道の端に置く']]);
  // 選んだ定型文が枠を超えるときは AI を呼ばずに断る（回数を使わない）。AI の形が違えば内部の文を出さずに断る
  for (const text of ['あ'.repeat(100), 'い'.repeat(100)]) await production('/production/1/road-use-phrases', 'POST', {kind: 'method', text});
  const calls = asked.length;
  const over = await withAi(path, 'POST', {officeId, place, phrases: {purpose: 1, method: [2, 102, 103], notes: []}}, ifMatch(3));
  assert.deepEqual([over.status, over.data.error, asked.length], [422, `選んだ方法の定型文が合わせて${'カメラ・三脚を使用しての撮影。'.length + 202}字で、200字を超えます。選ぶ文を減らしてください`, calls]);
  answer = {texts: {purpose: '', method: ''}, model: 'claude-opus-5-5'};
  const shape = await withAi(path, 'POST', {officeId, place, phrases: {purpose: 1, method: [2, 3], notes: []}}, ifMatch(3));
  assert.deepEqual([shape.status, shape.data.error], [422, 'AI の文章を使えませんでした（注意事項は6つまでの文字の並びです）。もう一度押してください']);
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('FR-PROD-SCOUT-018 車両と使うシーン: 依頼と一緒に保存して読み戻せ、香盤に無いシーンは断り、欄の無い直しは今のまま、変えた直しは依頼中へ戻す。未確認は出す前に確かめる所へ、略図の撮影の概要には車両と使うシーン', async (t) => {
  const db = await openTestDb({t});
  const rendered = [];
  const renderRoadUseDocuments = async (request) => { rendered.push(request); return {application: Buffer.from(`%PDF-1.7 a${rendered.length}\n%%EOF\n`).toString('base64'), sketch: Buffer.from(`%PDF-1.7 s${rendered.length}\n%%EOF\n`).toString('base64')}; };
  const app = createApp({db, mode: 'local', renderRoadUseDocuments});
  const production = sender(app, await login(app, 'production@openingnight.invalid'));
  const admin = sender(app, await login(app, 'admin@openingnight.invalid'));
  const officeId = (await admin('/permit-offices', 'POST', {name: '架空警察署', leadBusinessDays: 1})).data.id;
  const version = (await production('/production/1')).data?.version ?? 0;
  await production('/production/1', 'PUT', {...empty(), locations: [location()]}, {'If-Match': String(version)});
  for (const no of ['12', '13']) await db.run("INSERT INTO scenes(org_id,project_id,work_id,scene_no,synopsis) VALUES(1,1,1,?,'架空')", [no]);
  assert.deepEqual((await production('/production/1/road-use-requests')).data.sceneNos.filter((no) => ['12', '13'].includes(no)), ['12', '13'], '選ぶ候補は作品の香盤のシーン番号');

  const unknown = await production('/production/1/road-use-requests', 'POST', ask({scenes: ['99']}));
  assert.deepEqual([unknown.status, unknown.data.error], [422, '香盤に無いシーンです（99）']);
  const plain = await production('/production/1/road-use-requests', 'POST', ask());
  const plainView = (await production('/production/1/road-use-requests')).data.requests.find((r) => r.key === plain.data.key);
  assert.deepEqual([plainView.vehicles, plainView.scenes], [{use: 'unverified', count: null, note: null}, []], '欄の無い依頼は未確認・シーンなし');
  const created = await production('/production/1/road-use-requests', 'POST', ask({vehicles: {use: 'use', count: 1, note: '劇用車が走る'}, scenes: ['12']}));
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const key = created.data.key;
  const read = async () => (await production('/production/1/road-use-requests')).data.requests.find((r) => r.key === key);
  assert.deepEqual([(await read()).vehicles, (await read()).scenes], [{use: 'use', count: 1, note: '劇用車が走る'}, ['12']]);

  const path = `/production/1/road-use-requests/${key}/application`;
  assert.equal((await production(path, 'POST', {officeId, place: '架空町1-2-3'}, ifMatch(1))).status, 201);
  assert.deepEqual(rendered.at(-1).drawing.overview.slice(1), ['撮影で車両を使う（1台。劇用車が走る）', '使うシーン：12']);
  // 欄の無い直し（メモだけ）は今の値を残し、下書き済みのまま
  const memo = await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({note: 'メモだけ'}), ifMatch(2));
  assert.deepEqual([memo.status, memo.data.state], [200, 'drafted']);
  assert.deepEqual((await read()).scenes, ['12']);
  // 使うシーンを足すと依頼中へ戻る（台本の抜粋が変わる）
  const more = await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({note: 'メモだけ', scenes: ['12', '13']}), ifMatch(3));
  assert.deepEqual([more.status, more.data.state], [200, 'requested']);
  // 香盤から消えたシーンは、残したまま直せる（新しく足す番号だけを確かめる）
  await db.run("DELETE FROM scenes WHERE org_id=1 AND work_id=1 AND scene_no='13'");
  assert.equal((await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({note: '残す', scenes: ['12', '13']}), ifMatch(4))).status, 200);
  // 未確認に戻すと、出す前に確かめる所と略図の概要に「未確認」
  assert.equal((await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({note: '残す', vehicles: null, scenes: null}), ifMatch(5))).status, 200);
  const remade = await production(path, 'POST', {officeId, place: '架空町1-2-3'}, ifMatch(6));
  assert.equal(remade.status, 201, JSON.stringify(remade.data));
  assert.deepEqual(remade.data.checks.filter((c) => /車両|シーン/.test(c)), ['撮影で車両を使うかを確かめる', '使うシーンを選ぶ（台本の抜粋に使う）']);
  assert.deepEqual(rendered.at(-1).drawing.overview.slice(1), ['撮影で車両を使うか：未確認', '使うシーン：未確認']);
  const bad = await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({vehicles: {use: 'none', count: 2}}), ifMatch(7));
  assert.deepEqual([bad.status, bad.data.error], [422, '台数と一言は「使う」のときだけ入れます']);
  const audit = await db.all("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type='production_road_use_request' AND entity_id=? AND action='update' ORDER BY id", [key]);
  assert.deepEqual(JSON.parse(audit.at(-1).detail_json).after.vehicleUse, 'unverified', '監査に車両の前後を残す（一言は字数だけ）');
  assert.equal(JSON.stringify(audit.map((a) => a.detail_json)).includes('劇用車が走る'), false);
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('FR-PROD-SCOUT-019 4部の一式: 使うシーンの頁を作品の登録した台本（PDF）から決めて作る口へ渡し、口が返した一式を申請書（申請一式）として結ぶ。抜けないシーンは人が確かめる所へ', async (t) => {
  const db = await openTestDb({t});
  const asked = [];
  const pdf = (label) => Buffer.from(`%PDF-1.7\n${label}\n%%EOF\n`).toString('base64');
  let tooBig = false;
  const renderRoadUseDocuments = async (request) => { asked.push(request); if (tooBig) throw new Error('書類の中身が大きすぎます'); return {application: pdf('application'), sketch: pdf('sketch'), package: pdf(`package ${asked.length}`), skippedPages: [{page: 7}]}; };
  const app = createApp({db, mode: 'local', renderRoadUseDocuments});
  const production = sender(app, await login(app, 'production@openingnight.invalid'));
  const admin = sender(app, await login(app, 'admin@openingnight.invalid'));
  const officeId = (await admin('/permit-offices', 'POST', {name: '架空警察署', leadBusinessDays: 1})).data.id;
  const version = (await production('/production/1')).data?.version ?? 0;
  await production('/production/1', 'PUT', {...empty(), locations: [location()]}, {'If-Match': String(version)});
  for (const no of ['12', '13', '14']) await db.run("INSERT INTO scenes(org_id,project_id,work_id,scene_no,synopsis) VALUES(1,1,1,?,'架空')", [no]);
  // 登録した台本（12 は2頁目から、13 は4頁目、14 は頁が分からない）と、登録していない台本（使わない）
  const extraction = {scenes: [{sceneNo: '12', source: {page: 2}}, {sceneNo: '13', source: {page: 4}}, {sceneNo: '14', source: null}]};
  const review = extraction.scenes.map((s, index) => ({sceneNo: s.sceneNo, extractionIndex: index}));
  const artifact = (id, name, sha) => db.run(`INSERT INTO workflow_raw_artifacts(id,org_id,project_id,work_id,kind,file_name,media_type,byte_length,raw_sha256,original_base64,extractor_name,extractor_version,extraction_json,extraction_status,created_by)
    VALUES(?,1,1,1,'script',?,'application/pdf',9,?,?,'test','1',?,'extracted',1)`, [id, name, sha.repeat(64), pdf(name), JSON.stringify(extraction)]);
  await artifact(9501, '架空の台本_決定稿.pdf', 'a');
  await artifact(9502, '架空の台本_未登録.pdf', 'b');
  for (const [id, artifactId] of [[9601, 9501], [9602, 9502]]) {
    await db.run("INSERT INTO workflow_script_reviews(id,org_id,artifact_id,work_id,version_no,scenes_json,review_hash,reviewed_by) VALUES(?,1,?,1,1,?,?,1)", [id, artifactId, JSON.stringify(review), `h${id}`]);
  }
  await db.run("INSERT INTO workflow_script_commits(org_id,artifact_id,review_id,work_id,preview_token,proposal_hash,committed_by) VALUES(1,9501,9601,1,'tok-ru-1','p1',1)");

  const {data: {key}} = await production('/production/1/road-use-requests', 'POST', ask({scenes: ['12', '14']}));
  const place = '架空県架空市架空町1-2-3（架空商店街の角）';
  const made = await production(`/production/1/road-use-requests/${key}/application`, 'POST', {officeId, place}, ifMatch(1));
  assert.equal(made.status, 201, JSON.stringify(made.data));
  const sent = asked.at(-1).package;
  assert.deepEqual([sent.address, sent.scripts.map((s) => [s.pages, Buffer.from(s.base64, 'base64').toString().includes('決定稿')])], [place, [[[2, 3, 4], true]]],
    '登録した台本だけを、柱の頁から次の柱の頁まで');
  assert.deepEqual([sent.attachWithScript, sent.attachPlain], ['航空写真・略図・台本の抜粋', '航空写真・略図']);
  assert.equal(JSON.stringify(asked.at(-1).drawing).includes('決定稿'), false, '窓口へ出す紙に台本のファイル名を書かない');
  assert.deepEqual([made.data.package, made.data.excerpt], [true, [{scenes: ['12'], pages: [2, 3, 4]}]]);
  assert.ok(made.data.checks.includes('台本の抜粋に入っていないシーン（14）。台本の頁を手で付ける'));
  assert.ok(made.data.checks.includes('台本の原本に無い頁があった（7）。抜粋の頁を確かめる'));
  assert.ok(asked.at(-1).drawing.checks.includes('台本の抜粋に入っていないシーン（14）。台本の頁を手で付ける'), '略図の確かめる所にも出す');
  const permit = await admin(`/permits/${made.data.applicationId}`);
  assert.deepEqual(permit.data.documents.map((d) => [d.role, d.file_name]).sort(),
    [['application', `申請一式_版1_2026-12-07_${place}.pdf`], ['sketch', `略図_版1_2026-12-07_${place}.pdf`]]);
  // 書類を作る口の大きさの上限は、押し直しても直らないので人が直せる理由で返す
  tooBig = true;
  const big = await production(`/production/1/road-use-requests/${key}/application`, 'POST', {officeId, place}, ifMatch(2));
  assert.deepEqual([big.status, big.data.error], [422, '書類が大きすぎて作れませんでした。使うシーンを減らすか、台本の抜粋を手で付けてください']);
  tooBig = false;
  // 使うシーンの無い依頼は、台本を渡さない
  const {data: {key: none}} = await production('/production/1/road-use-requests', 'POST', ask());
  await production(`/production/1/road-use-requests/${none}/application`, 'POST', {officeId, place}, ifMatch(1));
  assert.deepEqual(asked.at(-1).package.scripts, []);
  assert.deepEqual(await foreignKeyViolations(db), []);
});

test('FR-PROD-SCOUT-022 申請者は組織ごとの版で管理者の人だけが足し（AI・管理者でない人は 403、読んだ版が古ければ 409）、現場責任者は依頼と一緒に保存する。どちらも表紙に入り、監査には字数だけを残す', async (t) => {
  const db = await openTestDb({t});
  const asked = [];
  const renderRoadUseDocuments = async (request) => { asked.push(request); return {application: Buffer.from(`%PDF-1.7 a${asked.length}\n%%EOF\n`).toString('base64'), sketch: Buffer.from(`%PDF-1.7 s${asked.length}\n%%EOF\n`).toString('base64')}; };
  const app = createApp({db, mode: 'local', renderRoadUseDocuments});
  const production = sender(app, await login(app, 'production@openingnight.invalid'));
  const admin = sender(app, await login(app, 'admin@openingnight.invalid'));
  const ai = sender(createApp({db, mode: 'worker', authenticate: async () => ({...await identityForEmail(db, 'admin@openingnight.invalid', '', Date.now()), via: 'service_token', auth_kind: 'service_token'})}), null);
  const applicant = {address: '架空県架空市4-5-6', company: '架空映像株式会社', representative: '代表取締役 架空 太郎', tel: '03-0000-0000'};
  assert.deepEqual((await admin('/permits')).data.applicant, {versionNo: 0, address: null, company: null, representative: null, tel: null});
  assert.equal((await production('/permit-applicant/versions', 'POST', {...applicant, baseVersionNo: 0})).status, 403, '管理者でない人は入れられない');
  assert.equal((await ai('/permit-applicant/versions', 'POST', {...applicant, baseVersionNo: 0})).status, 403, 'AI は入れられない');
  assert.equal((await admin('/permit-applicant/versions', 'POST', {...applicant, baseVersionNo: 0, orgId: 2})).status, 400, '知らない欄');
  const badTel = await admin('/permit-applicant/versions', 'POST', {...applicant, tel: 'ぜろさん', baseVersionNo: 0});
  assert.deepEqual([badTel.status, badTel.data.error], [422, '申請者の電話は数字と - だけで入れてください']);
  const empty0 = await admin('/permit-applicant/versions', 'POST', {baseVersionNo: 0});
  assert.deepEqual([empty0.status, empty0.data.error], [422, '申請者を入れてください'], '空の申請者は足さない');
  const tooLong = await admin('/permit-applicant/versions', 'POST', {...applicant, address: 'あ'.repeat(61), baseVersionNo: 0});
  assert.deepEqual([tooLong.status, tooLong.data.error], [422, '申請者の住所は60字までです'], '表紙の枠に収まる長さまで');
  assert.equal((await admin('/permit-applicant/versions', 'POST', {...applicant, baseVersionNo: '0'})).status, 422, '読んだ版は数');
  assert.equal((await admin('/permit-applicant/versions', 'POST', {...applicant, baseVersionNo: 0})).status, 201);
  assert.equal((await admin('/permit-applicant/versions', 'POST', {...applicant, baseVersionNo: 0})).status, 409, '読んだ版が古い');
  assert.deepEqual((await admin('/permits')).data.applicant, {versionNo: 1, ...applicant});

  const officeId = (await admin('/permit-offices', 'POST', {name: '架空警察署', leadBusinessDays: 1})).data.id;
  const version = (await production('/production/1')).data?.version ?? 0;
  await production('/production/1', 'PUT', {...empty(), locations: [location()]}, {'If-Match': String(version)});
  const lead = {name: '架空 次郎', address: '架空県架空市1-2-3', tel: '090-0000-0000'};
  const created = await production('/production/1/road-use-requests', 'POST', ask({lead}));
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const key = created.data.key;
  const read = async () => (await production('/production/1/road-use-requests')).data.requests.find((r) => r.key === key);
  assert.deepEqual((await read()).lead, lead);
  // AI（サービストークン）には現場責任者の名前・住所・電話を返さず、そろっているかだけ
  const aiList = (await ai('/road-use-requests')).data.requests.find((r) => r.key === key);
  assert.deepEqual([aiList.lead, aiList.leadFilled], [null, true]);
  assert.equal(JSON.stringify((await ai('/production/1/road-use-requests')).data).includes('090-0000-0000'), false);
  const made = await production(`/production/1/road-use-requests/${key}/application`, 'POST', {officeId, place: '架空町1-2-3'}, ifMatch(1));
  assert.equal(made.status, 201, JSON.stringify(made.data));
  const fields = asked.at(-1).fields;
  assert.deepEqual([fields.address, fields.applicant, fields.name, fields.lead_address, fields.lead_name, fields.lead_tel],
    [applicant.address, applicant.company, applicant.representative, lead.address, lead.name, lead.tel]);
  assert.equal(made.data.checks.some((c) => /申請者|現場責任者/.test(c)), false, 'そろっていれば確かめる所に出さない');
  // 欄の無い直しは今のまま（下書き済みのまま）、現場責任者を変えると依頼中へ戻る（表紙が変わる）
  assert.deepEqual((await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({note: 'メモ'}), ifMatch(2))).data.state, 'drafted');
  assert.deepEqual((await read()).lead, lead);
  const changed = await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({note: 'メモ', lead: {...lead, tel: '090-1111-1111'}}), ifMatch(3));
  assert.deepEqual([changed.status, changed.data.state], [200, 'requested']);
  const cleared = await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({note: 'メモ', lead: null}), ifMatch(4));
  assert.equal(cleared.status, 200);
  assert.deepEqual((await read()).lead, {name: null, address: null, tel: null});
  const badLead = await production(`/production/1/road-use-requests/${key}`, 'PUT', edit({lead: {name: 'A\nB'}}), ifMatch(5));
  assert.deepEqual([badLead.status, badLead.data.error], [422, '現場責任者の名前に読めない文字があります（改行は使えません）']);
  const logs = JSON.stringify(await db.all("SELECT detail_json FROM audit_log WHERE org_id=1 AND entity_type IN ('production_road_use_request','permit_applicant')"));
  for (const secret of ['架空 次郎', '090-0000-0000', '架空映像株式会社', '03-0000-0000']) assert.equal(logs.includes(secret), false, `監査に ${secret} を残さない`);
  assert.deepEqual(await foreignKeyViolations(db), []);
});
