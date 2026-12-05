// 直した版を置く（POST /api/source-documents/upload?replaces=<前の版の id>。会社ルートの plans/2026-11-22-source-viewer.md の手順4b）。
// 置き場は足すだけ（日時つきの別のキーに置き、前の版のキーは上書きしない）。データは架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {registerSourceDocument, registerSourceDocumentRevision, listSourceDocuments, sha256Hex} from '../src/source-documents/source-documents-store.mjs';
import {businessDataPorts} from '../src/source-documents/business-data-bucket.mjs';
import {addSourceRevision, MAX_UPLOAD_BYTES} from '../src/source-documents/source-upload.mjs';
import {parseManifest} from '../src/source-documents/r2-manifest.mjs';

const enc = (text) => new TextEncoder().encode(text);
const FOLDER = 'current/ORG/F02_架空作品/F02-03_予算';
async function login(app, email) {
  const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}
// R2 の束ねの代わり。put は条件（If-None-Match: *）が無ければ投げ、同じキーがあれば null、sha256 が中身と違えば投げる
function fakeBucket() {
  const objects = new Map(); const puts = [];
  return {objects, puts,
    get: async (key) => objects.has(key) ? {arrayBuffer: async () => objects.get(key).slice().buffer} : null,
    put: async (key, body, options = {}) => {
      puts.push(key);
      if (!(options.onlyIf instanceof Headers) || options.onlyIf.get('if-none-match') !== '*') throw new Error('条件なしの put');
      const bytes = new Uint8Array(await new Response(body).arrayBuffer());
      if (objects.has(key)) return null;
      if (options.sha256 && options.sha256 !== await sha256Hex(bytes)) throw new Error('sha256 mismatch');
      objects.set(key, bytes);
      return {key, size: bytes.length};
    }};
}
async function seedExternal(db, bucket, {orgId = 1, userId = 1, name, location = `${FOLDER}/${name}`, text, kind = 'budget'}) {
  const bytes = enc(text);
  bucket?.objects.set(location, bytes);
  return (await registerSourceDocument(db, {orgId, userId, kind, fileName: name, mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', receivedOn: '2026-11-01',
    external: {location, byteLength: bytes.length, sha256: await sha256Hex(bytes)}})).id;
}
function poster(app) {
  return async (cookie, {replaces, body, sha256, type = 'application/octet-stream', extra = ''}) =>
    app.request(`/api/source-documents/upload?replaces=${encodeURIComponent(replaces)}${extra}`, {method: 'POST', body, duplex: 'half',
      headers: {cookie, 'content-type': type, 'content-length': String(body.length), 'x-content-sha256': sha256 ?? await sha256Hex(body)}});
}
const count = async (db, table) => Number((await db.get(`SELECT COUNT(*) AS n FROM ${table}`)).n);
const tree = async (app, cookie) => (await (await app.request('/api/source-documents/tree', {headers: {cookie}})).json()).items;

test('FR-CORE-DATA-071 FR-CORE-DATA-072 直した版を置くと同じ名前の新しい版になり、前の版は残って開け、置き場の木には最新の版だけが出る。版が3つでも辿れ、業務の結び付きは古い版のまま', async (t) => {
  const db = await openTestDb({t});
  const bucket = fakeBucket();
  const app = createApp({db, mode: 'local', ...businessDataPorts(bucket)});
  const admin = await login(app, 'admin@openingnight.invalid');
  const post = poster(app);
  const v1 = await seedExternal(db, bucket, {name: '架空の予算書.xlsx', text: '架空の予算 1版'});
  // 業務の結び付き（企画の原本）は古い版を指している
  const project = (await db.get("INSERT INTO projects(org_id,code,title) VALUES(1,'REV-A','架空案件') RETURNING id")).id;
  await db.run("INSERT INTO planning_documents(org_id,project_id,document_id,kind,created_by) VALUES(1,?,?,'material',1)", [project, v1]);

  const body2 = enc('架空の予算 2版（直した）');
  const created = await post(admin, {replaces: v1, body: body2, extra: '&type=application%2Fvnd.ms-excel'});
  assert.equal(created.status, 201, await created.clone().text());
  const made = await created.json();
  assert.equal(made.replaces, v1);
  assert.match(made.key, new RegExp(`^${FOLDER}/架空の予算書_\\d{8}-\\d{6}\\.xlsx$`), '同じフォルダの日時つきの別のキー');
  assert.deepEqual(bucket.objects.get(made.key), body2);
  assert.deepEqual(bucket.objects.get(`${FOLDER}/架空の予算書.xlsx`), enc('架空の予算 1版'), '前の版のキーは上書きしない');
  const row = await db.get('SELECT kind, file_name, media_type, storage, external_location FROM source_documents WHERE id=?', [made.id]);
  assert.deepEqual({...row}, {kind: 'budget', file_name: '架空の予算書.xlsx', media_type: 'application/vnd.ms-excel', storage: 'external', external_location: made.key},
    '画面の名前と種類は前の版のまま');
  assert.deepEqual({...(await db.get('SELECT previous_id, document_id, created_by FROM source_document_revisions'))}, {previous_id: v1, document_id: made.id, created_by: 1});
  // 「アプリで開く」で落ちる名前は元のまま、中身は新しい版
  const download = await app.request(`/api/source-documents/${made.id}/content?download=1`, {headers: {cookie: admin}});
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-disposition'), /^attachment; .*filename\*=UTF-8''%E6%9E%B6%E7%A9%BA%E3%81%AE%E4%BA%88%E7%AE%97%E6%9B%B8\.xlsx$/);
  assert.deepEqual(new Uint8Array(await download.arrayBuffer()), body2);
  // 前の版は消えず、id で直に開ける
  const old = await app.request(`/api/source-documents/${v1}/content`, {headers: {cookie: admin}});
  assert.equal(old.status, 200);
  assert.deepEqual(new Uint8Array(await old.arrayBuffer()), enc('架空の予算 1版'));

  // 3版目は2版目に重ねる。1版目に重ねようとすると（鎖の途中）断り、新しい版の id を返す
  const middle = await post(admin, {replaces: v1, body: enc('架空の予算 分かれた版')});
  assert.equal(middle.status, 409);
  const middleBody = await middle.json();
  assert.match(middleBody.error, /新しい版が既にあります/);
  assert.equal(middleBody.details.id, made.id);
  // キーは秒までの日時なので、3版目は1時間後の時刻で置く（同じ秒の衝突は下の試験で見る）
  const body3 = enc('架空の予算 3版');
  const third = await addSourceRevision(db, {org_id: 1, user_id: 1, role: 'admin'}, {replaces: String(made.id), sha256: await sha256Hex(body3), contentLength: String(body3.length)}, body3,
    {addBusinessObject: businessDataPorts(bucket).addBusinessObject, now: new Date(Date.now() + 60 * 60 * 1000)});
  assert.equal(third.status, 201, JSON.stringify(third.body));
  const v3 = third.body.id;
  assert.match(third.body.key, new RegExp(`^${FOLDER}/架空の予算書_\\d{8}-\\d{6}\\.xlsx$`), '2版目の日時は重ねず1つに替える');
  assert.equal(await count(db, 'source_document_revisions'), 2);

  // 置き場の木: どの版も前後の id を持ち、最新の版だけが木に入る（置き換えた版は nextId を持つ）。結び付きは古い版のまま
  const items = await tree(app, admin);
  const byId = new Map(items.map((i) => [i.id, i]));
  assert.deepEqual([v1, made.id, v3].map((id) => [byId.get(id).previousId, byId.get(id).nextId]), [[null, made.id], [v1, v3], [made.id, null]]);
  assert.equal(byId.get(v1).linkedCount, 1, '企画の原本は付け替えない');
  // 最新の版は、前の版（版1）の結び付きを合算して「済」（FR-CORE-DATA-072。表示だけ）
  assert.deepEqual([byId.get(v3).linkedCount, byId.get(v3).ownLinkedCount, byId.get(v3).previousLinks.map((p) => [p.version, p.documentId, p.count])], [1, 0, [[1, v1, 1]]]);
  assert.equal(byId.get(v3).unlinked, false);
  assert.equal(Number((await db.get('SELECT document_id FROM planning_documents WHERE project_id=?', [project])).document_id), v1);
  // 業務の画面で原本を選ぶ一覧（置き場の検索）は最新の版だけ。上限の件数より先に SQL で外す
  const search = await (await app.request('/api/source-documents?q=%E6%9E%B6%E7%A9%BA%E3%81%AE%E4%BA%88%E7%AE%97%E6%9B%B8', {headers: {cookie: admin}})).json();
  assert.deepEqual(search.items.map((i) => i.id), [v3]);
  const all = await listSourceDocuments(db, 1, {q: '架空の予算書'});
  assert.deepEqual(all.map((d) => d.id), [v1, made.id, v3], 'store の既定は全部の版');
  assert.deepEqual((await listSourceDocuments(db, 1, {q: '架空の予算書', latestOnly: true, limit: 1})).map((d) => d.id), [v3], '件数の上限は最新の版だけに掛かる');
  // 業務ひな型の原本を選ぶ一覧も最新の版だけ
  const candidates = await (await app.request(`/api/work-templates/source-candidates?q=${encodeURIComponent('架空の予算書')}`, {headers: {cookie: admin}})).json();
  assert.deepEqual(candidates.documents.map((d) => d.id), [v3]);
  // 古い版を指す企画の記録は、名前が出て、id で開ける（付け替えない）
  const kikaku = await (await app.request(`/api/planning/kikaku/${project}`, {headers: {cookie: admin}})).json();
  assert.ok(JSON.stringify(kikaku).includes('架空の予算書.xlsx'), '企画の原本の名前が出る');
  assert.equal((await app.request(`/api/planning/kikaku/${project}/documents/${v1}/content`, {headers: {cookie: admin}})).status, 200);
});

test('FR-CORE-DATA-071 前の版が無い・別の組織・inline・同じ中身・空・大きすぎ・権限なしは断り、置き場にも DB にも書かない', async (t) => {
  const db = await openTestDb({t});
  const bucket = fakeBucket();
  const app = createApp({db, mode: 'local', ...businessDataPorts(bucket)});
  const admin = await login(app, 'admin@openingnight.invalid');
  const post = poster(app);
  const v1 = await seedExternal(db, bucket, {name: '架空の見積.xlsx', text: '架空の見積 1版'});
  const other = await seedExternal(db, bucket, {name: '架空の別書類.pdf', text: '架空の別書類'});
  const foreign = await seedExternal(db, null, {orgId: 2, userId: 4, name: '架空の外.xlsx', location: 'current/ORG/別組織/架空の外.xlsx', text: '別組織'});
  const inline = (await registerSourceDocument(db, {orgId: 1, userId: 1, kind: 'other', fileName: '架空メモ.txt', receivedOn: '2026-11-01', bytes: enc('架空のメモ')})).id;
  const before = {docs: await count(db, 'source_documents'), revs: await count(db, 'source_document_revisions'), puts: bucket.puts.length};
  const expectRefusal = async (input, status, pattern) => {
    const response = await post(input.cookie ?? admin, input);
    assert.equal(response.status, status, JSON.stringify({replaces: input.replaces}));
    const body = await response.json();
    if (pattern) assert.match(body.error, pattern);
    return body;
  };
  await expectRefusal({replaces: 999999, body: enc('無い')}, 404, /前の版の原本がありません/);
  await expectRefusal({replaces: foreign, body: enc('外')}, 404, /前の版の原本がありません/);
  for (const bad of ['0', '-1', 'abc', '1.5']) await expectRefusal({replaces: bad, body: enc('x')}, 400, /前の版/);
  await expectRefusal({replaces: inline, body: enc('inline に重ねる')}, 409, /置き場（R2）の原本だけ/);
  const same = await expectRefusal({replaces: v1, body: enc('架空の見積 1版')}, 409, /直していません/);
  assert.equal(same.details.id, v1);
  const dup = await expectRefusal({replaces: v1, body: enc('架空の別書類')}, 409, /同じ中身の原本が既にあります/);
  assert.equal(dup.details.id, other);
  await expectRefusal({replaces: v1, body: enc('化けた'), sha256: 'b'.repeat(64)}, 400, /置き場に置けませんでした/);
  const raw = (headers) => app.request(`/api/source-documents/upload?replaces=${v1}`, {method: 'POST', body: enc('x'), duplex: 'half',
    headers: {cookie: admin, 'content-type': 'application/octet-stream', 'content-length': '1', 'x-content-sha256': 'c'.repeat(64), ...headers}});
  assert.equal((await raw({'content-length': String(MAX_UPLOAD_BYTES + 1)})).status, 413);
  assert.equal((await raw({'content-length': '0'})).status, 400);
  const production = await login(app, 'production@openingnight.invalid');
  await expectRefusal({cookie: production, replaces: v1, body: enc('制作担当')}, 403);
  // 化けた中身の put だけは置き場が照らして断った（置いていない）
  assert.equal(bucket.puts.length, before.puts + 1);
  assert.equal(bucket.objects.size, 2);
  assert.deepEqual({docs: await count(db, 'source_documents'), revs: await count(db, 'source_document_revisions')}, {docs: before.docs, revs: before.revs});
  // 置き場につながっていなければ 501
  const unbound = createApp({db, mode: 'local'});
  assert.equal((await poster(unbound)(await login(unbound, 'admin@openingnight.invalid'), {replaces: v1, body: enc('未接続')})).status, 501);
});

test('FR-CORE-DATA-071 同じ秒に同じ名前の版のキーがぶつかると置かずに断り、日時を足すとキー500字・名前240字を超えるものは名前を縮めて置き、目録の取り込みでも断られない', async (t) => {
  const db = await openTestDb({t});
  const bucket = fakeBucket();
  const {addBusinessObject} = businessDataPorts(bucket);
  const identity = {org_id: 1, user_id: 1, role: 'admin'};
  const now = new Date('2026-11-23T06:30:00Z'); // 日本時間 15:30:00
  const v1 = await seedExternal(db, bucket, {name: '架空の香盤.xlsx', text: '架空の香盤 1版'});
  // 同じフォルダに、たまたま同じ日時の名前の原本が先にある（DB の記録がある）
  await seedExternal(db, bucket, {name: '架空の香盤_20261123-153000.xlsx', text: '先にある'});
  const send = (previous, text, at = now) => {
    const bytes = enc(text);
    return sha256Hex(bytes).then((sha256) => addSourceRevision(db, identity, {replaces: String(previous), sha256, contentLength: String(bytes.length)}, bytes, {addBusinessObject, now: at}));
  };
  const clash = await send(v1, '架空の香盤 2版');
  assert.equal(clash.status, 409);
  assert.match(clash.body.error, /同じ時刻の版/);
  // DB に記録が無くても、置き場に同じキーがあれば上書きせず断る
  bucket.objects.set(`${FOLDER}/架空の香盤_20261123-153001.xlsx`, enc('置き場だけ'));
  const onlyBucket = await send(v1, '架空の香盤 2版', new Date('2026-11-23T06:30:01Z'));
  assert.equal(onlyBucket.status, 409);
  assert.deepEqual(bucket.objects.get(`${FOLDER}/架空の香盤_20261123-153001.xlsx`), enc('置き場だけ'));
  assert.equal(await count(db, 'source_document_revisions'), 0);
  // 1秒後なら置ける
  const ok = await send(v1, '架空の香盤 2版', new Date('2026-11-23T06:30:02Z'));
  assert.equal(ok.status, 201);
  assert.equal(ok.body.key, `${FOLDER}/架空の香盤_20261123-153002.xlsx`);

  // 元のキーがちょうど500字・名前が240字: 新しい版のキーも500字、名前も240字に縮める
  const longName = `${'長'.repeat(235)}.xlsx`;
  const deepFolder = `${FOLDER}/${'深'.repeat(500 - FOLDER.length - 2 - longName.length)}`;
  const longKey = `${deepFolder}/${longName}`;
  assert.equal(longKey.length, 500);
  const long = await seedExternal(db, bucket, {name: longName, location: longKey, text: '長い名前 1版'});
  const longed = await send(long, '長い名前 2版', new Date('2026-11-23T06:31:00Z'));
  assert.equal(longed.status, 201, JSON.stringify(longed.body));
  assert.equal(longed.body.key.length, 500);
  assert.equal(longed.body.key.slice(deepFolder.length + 1).length, 240, '名前（キーの最後の部品）も240字');
  assert.ok(longed.body.key.startsWith(`${deepFolder}/長`));
  const synced = parseManifest(['key\tsize\tsha256\tuploaded_at', `${longed.body.key}\t${longed.body.byteLength}\t${longed.body.sha256}\t2026-11-23T06:31:00Z`].join('\n'));
  assert.deepEqual(synced.rejected, [], '同期の目録で却下にならない');
  assert.ok(longed.body.key.endsWith('_20261123-153100.xlsx'));
  assert.equal((await db.get('SELECT file_name FROM source_documents WHERE id=?', [longed.body.id])).file_name, longName, '画面の名前は元のまま');
});

test('FR-CORE-DATA-071 同じ原本に2人が同時に（同じ秒に）版を置くと、片方だけが通り、鎖は分かれない', async (t) => {
  const db = await openTestDb({t});
  const bucket = fakeBucket();
  const app = createApp({db, mode: 'local', ...businessDataPorts(bucket)});
  const admin = await login(app, 'admin@openingnight.invalid');
  const editor = await login(app, 'editor@openingnight.invalid');
  const v1 = await seedExternal(db, bucket, {name: '架空の台本.pdf', text: '架空の台本 1版'});
  const post = poster(app);
  const results = await Promise.all([
    post(admin, {replaces: v1, body: enc('架空の台本 管理者の直し')}),
    post(editor, {replaces: v1, body: enc('架空の台本 編集者の直し')}),
  ]);
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 409]);
  const winner = await results.find((r) => r.status === 201).json();
  const rows = await db.all('SELECT previous_id, document_id FROM source_document_revisions');
  assert.deepEqual(rows.map((r) => [Number(r.previous_id), Number(r.document_id)]), [[v1, winner.id]]);
  // 断られた側の行は残らない（原本の行と結びは1回の batch）
  assert.equal(await count(db, 'source_documents'), 2);
});

test('FR-CORE-DATA-071 2人が別の秒に同じ原本へ版を置き、両方が置き場に置けたあとで DB が片方を断ると、負けた側は 409 で行を作らず、置いた物は置き場に残る', async (t) => {
  const db = await openTestDb({t});
  const bucket = fakeBucket();
  const v1 = await seedExternal(db, bucket, {name: '架空の香盤表.xlsx', text: '架空の香盤表 1版'});
  // 2人とも前の版の確かめを済ませてから置き場に置くよう、置き場の put で2人がそろうまで待たせる（DB の UNIQUE で断られる経路を必ず通す）
  const {addBusinessObject} = businessDataPorts(bucket);
  let arrived = 0; let release;
  const together = new Promise((resolve) => { release = resolve; });
  const latched = async (key, body, options) => {
    arrived += 1;
    if (arrived === 2) release();
    await together;
    return addBusinessObject(key, body, options);
  };
  const send = async (identity, text, now) => {
    const bytes = enc(text);
    return addSourceRevision(db, identity, {replaces: String(v1), sha256: await sha256Hex(bytes), contentLength: String(bytes.length)}, bytes, {addBusinessObject: latched, now});
  };
  const before = await count(db, 'source_documents');
  const results = await Promise.all([
    send({org_id: 1, user_id: 1, role: 'admin'}, '架空の香盤表 管理者の直し', new Date('2026-11-23T06:30:00Z')),
    send({org_id: 1, user_id: 2, role: 'editor'}, '架空の香盤表 編集者の直し', new Date('2026-11-23T06:30:07Z')),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const winner = results.find((r) => r.status === 201).body;
  const loser = results.find((r) => r.status === 409).body;
  assert.equal(loser.error, 'ほかの人が先に新しい版を置きました。新しい版を開いて置き直してください');
  assert.equal(loser.id, winner.id);
  assert.equal(await count(db, 'source_documents'), before + 1, '負けた側の原本の行は残らない');
  const rows = await db.all('SELECT previous_id, document_id FROM source_document_revisions');
  assert.deepEqual(rows.map((r) => [Number(r.previous_id), Number(r.document_id)]), [[v1, winner.id]]);
  // 置き場の口は「読む」と「無ければ置く」だけなので、負けた側が置いた物は置き場に残る（行は無い）
  const keys = [...bucket.objects.keys()].filter((k) => k.includes('架空の香盤表_')).sort();
  assert.deepEqual(keys, [`${FOLDER}/架空の香盤表_20261123-153000.xlsx`, `${FOLDER}/架空の香盤表_20261123-153007.xlsx`]);
  const orphan = keys.find((k) => k !== winner.key);
  assert.equal(await db.get('SELECT id FROM source_documents WHERE external_location=?', [orphan]), null);
});

test('FR-CORE-DATA-072 古い版を結んだ業務ひな型は、新しい版を置いたあとも同じ原本（名前・場所）を出し、古い版は id で読める。原本を選ぶ候補には最新の版だけが出る', async (t) => {
  const db = await openTestDb({t});
  const bucket = fakeBucket();
  const app = createApp({db, mode: 'local', ...businessDataPorts(bucket)});
  const admin = await login(app, 'admin@openingnight.invalid');
  const json = async (method, path, body) => {
    const r = await app.request(path, {method, headers: {cookie: admin, 'content-type': 'application/json'}, body: body ? JSON.stringify(body) : undefined});
    return {status: r.status, data: await r.json()};
  };
  const v1 = await seedExternal(db, bucket, {name: '架空の手配表.xlsx', text: '架空の手配表 1版'});
  const folder = (await json('POST', '/api/work-templates/folders', {name: '架空の手配'})).data.id;
  const tid = (await json('POST', `/api/work-templates/folders/${folder}/templates`, {name: '架空の手配表の型'})).data.id;
  const linked = await json('POST', `/api/work-templates/templates/${tid}/files`, {documentId: v1});
  assert.equal(linked.status, 200, JSON.stringify(linked.data));
  const v2 = (await poster(app)(admin, {replaces: v1, body: enc('架空の手配表 2版')})).status;
  assert.equal(v2, 201);
  // ひな型の原本の一覧は古い版（版1）のまま名前と場所が出る（付け替えない）。落とす受け口は今の作りのまま（R2 の原本は場所を示して 409）
  const detail = (await json('GET', `/api/work-templates/templates/${tid}`)).data;
  assert.deepEqual(detail.files.map((f) => [f.file_name, f.location]), [['架空の手配表.xlsx', `${FOLDER}/架空の手配表.xlsx`]]);
  const download = await app.request(`/api/work-templates/files/${detail.files[0].id}/download`, {headers: {cookie: admin}});
  assert.equal(download.status, 409);
  assert.match((await download.json()).error, new RegExp(`場所: ${FOLDER}/架空の手配表\\.xlsx`));
  // 古い版の中身は、置き場の受け口から id で読める
  assert.equal((await app.request(`/api/source-documents/${v1}/content`, {headers: {cookie: admin}})).status, 200);
  // 原本を選ぶ候補には最新の版（版2）だけ
  const found = (await json('GET', `/api/work-templates/source-candidates?q=${encodeURIComponent('架空の手配表')}`)).data.documents;
  assert.equal(found.length, 1);
  assert.notEqual(found[0].id, v1);
});

test('FR-CORE-DATA-072 別の組織に同じ名前の版の鎖があっても、原本を選ぶ一覧は互いに隠れない', async (t) => {
  const db = await openTestDb({t});
  const bucket = fakeBucket();
  const {addBusinessObject} = businessDataPorts(bucket);
  const name = '架空の共通名.xlsx';
  const mine = await seedExternal(db, bucket, {name, text: '組織1の1版'});
  const theirs = await seedExternal(db, bucket, {orgId: 2, userId: 4, name, location: `current/ORG/別組織/${name}`, text: '組織2の1版'});
  // 組織2だけが版を重ねる
  const bytes = enc('組織2の2版');
  const placed = await addSourceRevision(db, {org_id: 2, user_id: 4, role: 'admin'}, {replaces: String(theirs), sha256: await sha256Hex(bytes), contentLength: String(bytes.length)}, bytes, {addBusinessObject});
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  assert.deepEqual((await listSourceDocuments(db, 1, {q: '架空の共通名', latestOnly: true})).map((d) => d.id), [mine], '組織1の原本は組織2の版で隠れない');
  assert.deepEqual((await listSourceDocuments(db, 2, {q: '架空の共通名', latestOnly: true})).map((d) => d.id), [placed.body.id]);
  // 組織1が版を重ねても、組織2の最新は隠れない
  const mineBytes = enc('組織1の2版');
  const minePlaced = await addSourceRevision(db, {org_id: 1, user_id: 1, role: 'admin'}, {replaces: String(mine), sha256: await sha256Hex(mineBytes), contentLength: String(mineBytes.length)}, mineBytes, {addBusinessObject});
  assert.equal(minePlaced.status, 201);
  assert.deepEqual((await listSourceDocuments(db, 2, {q: '架空の共通名', latestOnly: true})).map((d) => d.id), [placed.body.id]);
  assert.deepEqual((await listSourceDocuments(db, 1, {q: '架空の共通名', latestOnly: true})).map((d) => d.id), [minePlaced.body.id]);
});

test('FR-CORE-DATA-071 表の制約: 1通から新しい版は1つ・新しい版の前の版も1つ・後の行だけ・組織の中・external だけ・変更と削除を断る', async (t) => {
  const db = await openTestDb({t});
  const ext = (orgId, userId, name) => seedExternal(db, null, {orgId, userId, name, text: `${orgId}-${name}`});
  const [a, b, c] = [await ext(1, 1, 'a.xlsx'), await ext(1, 1, 'b.xlsx'), await ext(1, 1, 'c.xlsx')];
  const foreign = await ext(2, 4, 'z.xlsx');
  const inline = (await registerSourceDocument(db, {orgId: 1, userId: 1, kind: 'other', fileName: 'm.txt', receivedOn: '2026-11-01', bytes: enc('架空のメモ')})).id;
  const insert = (orgId, previous, document, by = 1) => db.run('INSERT INTO source_document_revisions(org_id,previous_id,document_id,created_by) VALUES(?,?,?,?)', [orgId, previous, document, by]);
  await insert(1, a, b);
  await assert.rejects(insert(1, a, c), (e) => e.dbError?.kind === 'unique', '1通から新しい版は1つだけ');
  await assert.rejects(insert(1, c, b), (e) => e.dbError?.kind === 'unique' || e.dbError?.kind === 'check', '新しい版の前の版は1つ');
  await assert.rejects(insert(1, c, a), (e) => e.dbError?.kind === 'check', '前の行を新しい版にしない（輪を作らない）');
  await assert.rejects(insert(1, b, b), (e) => e.dbError?.kind === 'check');
  await assert.rejects(insert(1, c, foreign), (e) => e.dbError?.kind === 'foreign_key', '組織をまたがない');
  await assert.rejects(insert(1, c, inline), /外の置き場の原本だけ版を重ねられます/);
  await assert.rejects(db.run('UPDATE source_document_revisions SET document_id=?', [c]), /原本の版の結びは変更できません/);
  await assert.rejects(db.run('DELETE FROM source_document_revisions'), /原本の版の結びは削除できません/);
  // store の batch: 結びが断られたら原本の行も残らない
  const before = await count(db, 'source_documents');
  await assert.rejects(registerSourceDocumentRevision(db, {previousId: a, orgId: 1, userId: 1, kind: 'budget', fileName: 'a.xlsx', receivedOn: '2026-11-02',
    external: {location: `${FOLDER}/a_20261102-000000.xlsx`, byteLength: 3, sha256: 'd'.repeat(64)}}), (e) => e.dbError?.kind === 'unique');
  assert.equal(await count(db, 'source_documents'), before);
  await assert.rejects(registerSourceDocumentRevision(db, {previousId: c, orgId: 1, userId: 1, kind: 'budget', fileName: 'c.xlsx', receivedOn: '2026-11-02',
    bytes: enc('inline の版')}), /外の置き場/);
});
