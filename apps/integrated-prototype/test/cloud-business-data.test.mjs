// 業務データの置き場（R2 の束ね BUSINESS_DATA。実データが入る。会社に1つ）を使えるのは本番の組織（organizations.kind='real'）だけ
// （代表の決定 2026-11-23「デモ用と、会社用で分けておいてもらえればいい」。FR-CORE-DATA-068）。
// Worker の入口（src/cloud-worker.mjs の fetch）に Access の JWT を通し、デモの組織として呼んだ目録の取り込み・上げる・外の置き場の原本の中身
// （共通・企画）が 403 で、置き場の束ねに一度も触れず DB の行も増えないこと、本番の組織は今までどおり通ること、DB にある原本（inline）は
// デモの組織でも上げ下ろしできることを確かめる。cloud-worker.mjs は @cloudflare/containers（Workers の中だけで読める）を読むので、
// この試験のプロセスの中だけ空の部品へ差し替える（test/cloud-db.test.mjs と同じ）。D1 の束ねは試験の DB（openTestDb）の入口へ渡す模擬。架空のデータだけを使う。
import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {SignJWT, exportJWK, generateKeyPair} from 'jose';
import {openTestDb} from './test-db.mjs';
import {registerSourceDocument, sha256Hex} from '../src/source-documents/source-documents-store.mjs';
import {businessDataPortsFor} from '../src/source-documents/business-data-bucket.mjs';
import {ORG_COOKIE, orgCookieValue} from '../src/session-org.mjs';
import {derivedKey, gdriveKey} from '../src/source-documents/derived-copy-model.mjs';

const CONTAINERS_STUB = 'data:text/javascript,' + encodeURIComponent("export class Container{} export function getContainer(){throw new Error('試験では処理環境を使わない')}");
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@cloudflare/containers') return {url: CONTAINERS_STUB, shortCircuit: true};
    return nextResolve(specifier, context);
  },
});

const DOMAIN = 'synthetic-team.cloudflareaccess.com';
const AUD = 'synthetic-aud';
const ORIGIN = 'https://integrated.openingnight.invalid';
const REFUSAL = /^デモの組織からは業務データの置き場を使えません。本番の組織に切り替えてください$/;
const enc = (text) => new TextEncoder().encode(text);

// 分析の写し・大きな値の置き場（PRIVATE_ARTIFACTS）の代わり。業務データの置き場とは別の束ね
class ArtifactBucket {
  constructor() { this.values = new Map(); }
  async head(key) { const row = this.values.get(key); return row ? {size: row.bytes.byteLength, customMetadata: row.metadata} : null; }
  async put(key, value, options) { this.values.set(key, {bytes: new Uint8Array(value), metadata: options.customMetadata}); return {}; }
  async get(key) { const row = this.values.get(key); return row ? {body: true, arrayBuffer: async () => row.bytes.buffer.slice(row.bytes.byteOffset, row.bytes.byteOffset + row.bytes.byteLength)} : null; }
}
// 業務データの置き場の束ねの代わり。束ねのどの口（get・put・head・list・delete ほか）に触れても touched に残り、get・put は鍵も calls に残す。
// put は条件（If-None-Match: *）が無ければ投げ、同じキーがあれば null、sha256 が中身と違えば投げる（R2 と同じ）
function businessBucket() {
  const objects = new Map(), touched = [], calls = [];
  const target = {
    get: async (key) => { calls.push(['get', key]); const bytes = objects.get(key); return bytes ? {size: bytes.length, body: new Blob([bytes]).stream(), arrayBuffer: async () => bytes.slice().buffer} : null; },
    put: async (key, body, options = {}) => {
      calls.push(['put', key]);
      if (!(options.onlyIf instanceof Headers) || options.onlyIf.get('if-none-match') !== '*') throw new Error('条件なしの put');
      const bytes = new Uint8Array(await new Response(body).arrayBuffer());
      if (objects.has(key)) return null;
      if (options.sha256 && options.sha256 !== await sha256Hex(bytes)) throw new Error('sha256 mismatch');
      objects.set(key, bytes);
      return {key, size: bytes.length};
    },
  };
  const binding = new Proxy(target, {get(object, name) { touched.push(String(name)); return object[name]; }});
  return {binding, objects, touched, calls};
}
// D1 の束ねの模擬。文をそのまま試験の DB の入口（SQLite か PostgreSQL）へ渡す。読み取りだけの batch は readBatch、ほかは batch（1つのトランザクション）
function d1Over(db) {
  const bound = (sql, params) => ({
    bind: (...values) => bound(sql, values),
    sql, params,
    all: async () => ({success: true, results: await db.all(sql, params)}),
    first: async () => db.get(sql, params),
    run: async () => ({success: true, meta: {changes: (await db.run(sql, params)).changes}}),
  });
  return {
    prepare: (sql) => bound(sql, []),
    async batch(statements) {
      const list = statements.map(({sql, params}) => ({sql, params}));
      if (list.every(({sql}) => /^\s*(SELECT|WITH|VALUES)\b/i.test(sql))) return (await db.readBatch(list)).map((rows) => ({success: true, results: rows, meta: {changes: 0}}));
      return (await db.batch(list)).map((result) => ({success: true, results: result.rows ?? [], meta: {changes: result.changes}}));
    },
  };
}

let privateKey = null;
let worker = null;
const realFetch = globalThis.fetch;
before(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  const jwk = {...await exportJWK(pair.publicKey), kid: 'synthetic', alg: 'RS256', use: 'sig'};
  globalThis.fetch = async (input, init) => (String(input?.url ?? input) === `https://${DOMAIN}/cdn-cgi/access/certs` ? Response.json({keys: [jwk]}) : realFetch(input, init));
  worker = (await import('../src/cloud-worker.mjs')).default;
});
after(() => { globalThis.fetch = realFetch; });
const userToken = (email) => new SignJWT({email, type: 'app'}).setProtectedHeader({alg: 'RS256', kid: 'synthetic'})
  .setIssuer(`https://${DOMAIN}`).setAudience(AUD).setIssuedAt().setExpirationTime('5m').sign(privateKey);

// 架空の2組織: 1 はデモ（kind の既定）、2 は本番（real）。管理者 admin@（利用者1）は組織1、outsider@（利用者4）は組織2。
// 両方に所属する人として、利用者1を組織2の管理者にも足す（既定の組織は org_id の小さい 1＝デモ）
async function setup(t) {
  const db = await openTestDb({t});
  await db.run("UPDATE organizations SET kind='real' WHERE id=2");
  await db.run("INSERT INTO memberships(org_id,user_id,role) VALUES(2,1,'admin')");
  const business = businessBucket();
  const env = {
    DEPLOYMENT_ENABLED: 'true', ACCESS_TEAM_DOMAIN: DOMAIN, ACCESS_AUD: AUD, PUBLIC_ORIGIN: ORIGIN,
    ASSETS: {fetch: async () => new Response('<!doctype html><title>架空</title>', {headers: {'content-type': 'text/html'}})},
    PRIVATE_ARTIFACTS: new ArtifactBucket(), WORKBENCH_CONTAINER: {}, CONTAINER_SHARED_TOKEN: 'synthetic-token',
    CLOUD_ANALYTICS_REGISTRATION_ID: 'synthetic-1', CLOUD_ANALYTICS_DEFINITION_VERSION: 'cloud-1',
    DB: d1Over(db), BUSINESS_DATA: business.binding,
  };
  // email の人として Worker へ要求を送る。org を渡すと、その組織を選んだ Cookie（on_org）を付ける
  const call = async (path, {email, userId, org, method = 'GET', json, bytes, headers = {}} = {}) => {
    const cookie = org ? `${ORG_COOKIE}=${encodeURIComponent(orgCookieValue(userId, org))}` : null;
    const body = json !== undefined ? JSON.stringify(json) : bytes;
    const response = await worker.fetch(new Request(ORIGIN + path, {method, body, duplex: body ? 'half' : undefined, headers: {
      'Cf-Access-Jwt-Assertion': await userToken(email), ...(method === 'GET' ? {} : {Origin: ORIGIN}), ...(cookie ? {cookie} : {}),
      ...(json !== undefined ? {'content-type': 'application/json'} : {}), ...headers}}), env, {waitUntil: () => {}});
    const type = response.headers.get('content-type') || '';
    return {status: response.status, headers: response.headers, body: type.startsWith('application/json') ? await response.json() : new Uint8Array(await response.arrayBuffer())};
  };
  const manifest = (rows, dryRun = false) => ({dryRun, manifest: ['key\tsize\tsha256\tuploaded_at', ...rows.map((r) => `${r.key}\t${r.size}\t${r.sha256}\t2026-11-20T01:00:00Z`)].join('\n')});
  const upload = async (who, folder, name, content) => call(`/api/source-documents/upload?folder=${encodeURIComponent(folder)}&name=${encodeURIComponent(name)}`, {...who, method: 'POST', bytes: content,
    headers: {'content-type': 'application/octet-stream', 'content-length': String(content.length), 'x-content-sha256': await sha256Hex(content)}});
  // 置き場に中身がある external の原本を、組織 orgId に登録しておく（目録の取り込みと同じ形の行）
  const placed = async (orgId, userId, key, text) => {
    const bytes = enc(text);
    business.objects.set(key, bytes);
    const out = await registerSourceDocument(db, {orgId, userId, kind: 'planning_deck', fileName: key.split('/').at(-1), mediaType: 'application/pdf', receivedOn: '2026-11-20',
      external: {location: key, byteLength: bytes.length, sha256: await sha256Hex(bytes)}});
    return {id: out.id, key, bytes, sha256: await sha256Hex(bytes)};
  };
  const count = async (sql) => Number((await db.get(sql)).n);
  const rows = async () => ({documents: await count('SELECT COUNT(*) AS n FROM source_documents'), moves: await count('SELECT COUNT(*) AS n FROM source_document_moves'),
    planning: await count('SELECT COUNT(*) AS n FROM planning_documents')});
  // 直した版を置く（同じ受け口に replaces。FR-CORE-DATA-071）
  const revise = async (who, replaces, content) => call(`/api/source-documents/upload?replaces=${replaces}`, {...who, method: 'POST', bytes: content,
    headers: {'content-type': 'application/octet-stream', 'content-length': String(content.length), 'x-content-sha256': await sha256Hex(content)}});
  return {db, business, call, manifest, upload, revise, placed, rows};
}

const DEMO_ADMIN = {email: 'admin@openingnight.invalid', userId: 1};
const REAL_ADMIN = {email: 'outsider@other.invalid', userId: 4};
const DEMO_FOLDER = 'current/ORG/F01_企画/架空作品A';
const REAL_FOLDER = 'current/ORG/F01_企画/架空作品B';

test('FR-CORE-DATA-068 置き場の口は identity の組織の印が real のときだけ作り、印が無い・読めない・real 以外は束ねに触れずに断る文を渡す', async () => {
  for (const identity of [undefined, null, {}, {org_id: 2}, {org_id: 2, org_kind: null}, {org_id: 2, org_kind: 'demo'}, {org_id: 2, org_kind: 'REAL'},
    {org_id: 2, org_kind: ' real'}, {org_id: 2, org_kind: 'real '}, {org_id: 2, org_kind: true}, {org_id: 2, org_kind: ['real']}]) {
    const business = businessBucket();
    const ports = businessDataPortsFor(identity, business.binding);
    assert.equal(ports.readBusinessObject, null, JSON.stringify(identity));
    assert.equal(ports.addBusinessObject, null, JSON.stringify(identity));
    assert.match(ports.businessDataRefusal, REFUSAL, JSON.stringify(identity));
    assert.deepEqual(business.touched, [], `束ねに触れない: ${JSON.stringify(identity)}`);
  }
  const business = businessBucket();
  business.objects.set('current/ORG/架空.txt', enc('架空'));
  const ports = businessDataPortsFor({org_id: 2, org_kind: 'real'}, business.binding);
  assert.equal(ports.businessDataRefusal, null);
  assert.equal(new TextDecoder().decode(await (await ports.readBusinessObject('current/ORG/架空.txt')).arrayBuffer()), '架空');
  assert.deepEqual(await ports.addBusinessObject('current/ORG/架空2.txt', enc('足す')), {key: 'current/ORG/架空2.txt', size: 6});
  assert.deepEqual(business.calls, [['get', 'current/ORG/架空.txt'], ['put', 'current/ORG/架空2.txt']]);
  // 本番の組織でも束ねが無ければ、今までどおり「つながっていない」（口が null で、断る文は無い）
  assert.deepEqual(businessDataPortsFor({org_id: 2, org_kind: 'real'}, undefined), {readBusinessObject: null, addBusinessObject: null, businessDataRefusal: null});
});

test('FR-CORE-DATA-068 Worker: デモの組織の管理者は、目録の取り込み・上げる・外の置き場の原本の中身（共通・企画）がどれも 403 で、置き場に触れず DB の行も増えない', async (t) => {
  const f = await setup(t);
  const doc = await f.placed(1, 1, `${DEMO_FOLDER}/架空の企画書.pdf`, 'デモの組織に登録された架空の企画書');
  const linked = await f.call('/api/planning/kikaku/1/documents/link', {...DEMO_ADMIN, method: 'POST', json: {documentId: doc.id, kind: 'deck'}});
  assert.equal(linked.status, 201, 'DB の中だけの結び付けはデモの組織でもできる');
  const kikaku = await f.call('/api/planning/kikaku/1', DEMO_ADMIN);
  assert.equal(kikaku.status, 200);
  assert.equal(kikaku.body.externalContent, false, '企画の画面は external を開けない札にする');
  const rowsBefore = await f.rows();

  const fresh = enc('デモの組織から登録しようとした架空の契約書');
  f.business.objects.set(`${DEMO_FOLDER}/架空の契約書.pdf`, fresh);
  const freshRow = {key: `${DEMO_FOLDER}/架空の契約書.pdf`, size: fresh.length, sha256: await sha256Hex(fresh)};
  const moveRow = {key: `${DEMO_FOLDER}/移した/架空の企画書.pdf`, size: doc.bytes.length, sha256: doc.sha256};
  const refused = [
    ['目録の取り込み', await f.call('/api/source-documents/import-r2-manifest', {...DEMO_ADMIN, method: 'POST', json: f.manifest([freshRow, moveRow])})],
    ['目録の事前確認', await f.call('/api/source-documents/import-r2-manifest', {...DEMO_ADMIN, method: 'POST', json: f.manifest([freshRow], true)})],
    ['上げる', await f.upload(DEMO_ADMIN, DEMO_FOLDER, '架空の追加.pdf', enc('デモの組織から足そうとした中身'))],
    ['共通の原本の中身', await f.call(`/api/source-documents/${doc.id}/content`, DEMO_ADMIN)],
    ['共通の原本の中身（保存）', await f.call(`/api/source-documents/${doc.id}/content?download=1`, DEMO_ADMIN)],
    ['企画の原本の中身', await f.call(`/api/planning/kikaku/1/documents/${doc.id}/content`, DEMO_ADMIN)],
    ['上げる（編集担当）', await f.upload({email: 'editor@openingnight.invalid', userId: 2}, DEMO_FOLDER, '架空の追加2.pdf', enc('編集担当が足そうとした中身'))],
    ['直した版を置く', await f.revise(DEMO_ADMIN, doc.id, enc('デモの組織から直そうとした架空の企画書'))],
  ];
  for (const [label, response] of refused) {
    assert.equal(response.status, 403, label);
    assert.match(response.body.error, REFUSAL, label);
  }
  assert.deepEqual(f.business.touched, [], '置き場の束ねのどの口にも触れない');
  assert.deepEqual(await f.rows(), rowsBefore, '原本・移動・企画の結び付きの行が増えない');
  assert.equal(f.business.objects.has(`${DEMO_FOLDER}/架空の追加.pdf`), false);
  // 目録の取り込みの権限（管理者だけ）は先に見る。デモの組織の編集担当は、管理者だけの文で断られる
  const editor = await f.call('/api/source-documents/import-r2-manifest', {email: 'editor@openingnight.invalid', userId: 2, method: 'POST', json: f.manifest([freshRow])});
  assert.deepEqual([editor.status, editor.body.error], [403, 'R2 の目録は管理者だけが取り込めます']);
});

test('FR-CORE-DATA-068 Worker: 本番の組織の管理者は、目録の取り込み・上げる・外の置き場の原本の中身（共通・企画）が今までどおり通る', async (t) => {
  const f = await setup(t);
  const contract = enc('本番の組織の架空の契約書');
  const key = `${REAL_FOLDER}/架空の契約書.pdf`;
  f.business.objects.set(key, contract);
  const imported = await f.call('/api/source-documents/import-r2-manifest', {...REAL_ADMIN, method: 'POST', json: f.manifest([{key, size: contract.length, sha256: await sha256Hex(contract)}])});
  assert.equal(imported.status, 200);
  assert.deepEqual(imported.body.counts, {new: 1, duplicate: 0, moved: 0, rejected: 0});
  const row = await f.db.get('SELECT id, org_id, storage, external_location FROM source_documents WHERE external_location=?', [key]);
  assert.deepEqual({org: Number(row.org_id), storage: row.storage}, {org: 2, storage: 'external'});
  const opened = await f.call(`/api/source-documents/${row.id}/content`, REAL_ADMIN);
  assert.equal(opened.status, 200);
  assert.deepEqual(opened.body, contract, '置き場の中身をそのまま返す');
  assert.equal((await f.call('/api/planning/kikaku/2/documents/link', {...REAL_ADMIN, method: 'POST', json: {documentId: Number(row.id), kind: 'deck'}})).status, 201);
  assert.equal((await f.call('/api/planning/kikaku/2', REAL_ADMIN)).body.externalContent, true);
  const viaKikaku = await f.call(`/api/planning/kikaku/2/documents/${row.id}/content`, REAL_ADMIN);
  assert.equal(viaKikaku.status, 200);
  assert.deepEqual(viaKikaku.body, contract);
  const photo = enc('本番の組織から足した架空の写真');
  const added = await f.upload(REAL_ADMIN, REAL_FOLDER, '架空の写真.jpg', photo);
  assert.equal(added.status, 201);
  assert.equal(added.body.key, `${REAL_FOLDER}/架空の写真.jpg`);
  assert.deepEqual(f.business.objects.get(`${REAL_FOLDER}/架空の写真.jpg`), photo);
  assert.equal(Number((await f.db.get('SELECT org_id FROM source_documents WHERE id=?', [added.body.id])).org_id), 2);
  // 直した版を置く（FR-CORE-DATA-071）も今までどおり通り、同じフォルダの日時つきの別のキーに置く
  const fixed = enc('本番の組織の架空の契約書（直した版）');
  const revised = await f.revise(REAL_ADMIN, Number(row.id), fixed);
  assert.equal(revised.status, 201, JSON.stringify(revised.body));
  assert.match(revised.body.key, new RegExp(`^${REAL_FOLDER}/架空の契約書_\\d{8}-\\d{6}\\.pdf$`));
  assert.deepEqual(f.business.objects.get(revised.body.key), fixed);
  assert.deepEqual(f.business.calls, [['get', key], ['get', key], ['put', `${REAL_FOLDER}/架空の写真.jpg`], ['put', revised.body.key]]);
});

test('FR-CORE-DATA-068 Worker: 両方の組織に所属する人は、選んだ組織（Cookie on_org）がデモなら断られ、本番なら通る', async (t) => {
  const f = await setup(t);
  const demoDoc = await f.placed(1, 1, `${DEMO_FOLDER}/架空の企画書.pdf`, 'デモの組織の架空の企画書');
  const realDoc = await f.placed(2, 4, `${REAL_FOLDER}/架空の企画書.pdf`, '本番の組織の架空の企画書');
  const both = {email: 'admin@openingnight.invalid', userId: 1};
  const fresh = enc('両方に所属する人が登録する架空の資料');
  const key = `${REAL_FOLDER}/架空の資料.pdf`;
  f.business.objects.set(key, fresh);
  const body = f.manifest([{key, size: fresh.length, sha256: await sha256Hex(fresh)}]);
  // 既定（org_id の小さい組織1＝デモ）と、デモを選んだときは断る
  for (const who of [both, {...both, org: 1}]) {
    const label = who.org ? 'デモを選んだ' : '既定の組織';
    assert.equal((await f.call('/api/source-documents/import-r2-manifest', {...who, method: 'POST', json: body})).status, 403, label);
    assert.equal((await f.upload(who, DEMO_FOLDER, '架空の追加.pdf', enc('デモから足そうとした'))).status, 403, label);
    assert.equal((await f.call(`/api/source-documents/${demoDoc.id}/content`, who)).status, 403, label);
  }
  assert.deepEqual(f.business.touched, []);
  assert.equal(await f.db.get('SELECT id FROM source_documents WHERE external_location=?', [key]), null);
  // 本番を選ぶと通り、登録は本番の組織に入る
  const real = {...both, org: 2};
  const imported = await f.call('/api/source-documents/import-r2-manifest', {...real, method: 'POST', json: body});
  assert.deepEqual([imported.status, imported.body.counts?.new], [200, 1]);
  assert.equal(Number((await f.db.get('SELECT org_id FROM source_documents WHERE external_location=?', [key])).org_id), 2);
  const opened = await f.call(`/api/source-documents/${realDoc.id}/content`, real);
  assert.deepEqual([opened.status, opened.body], [200, realDoc.bytes]);
  assert.equal((await f.upload(real, REAL_FOLDER, '架空の追加.pdf', enc('本番から足した'))).status, 201);
  assert.deepEqual(f.business.calls, [['get', realDoc.key], ['put', `${REAL_FOLDER}/架空の追加.pdf`]]);
  // 本番を選んでいても、デモの組織の原本は組織の境界の外なので無い（404）
  assert.equal((await f.call(`/api/source-documents/${demoDoc.id}/content`, real)).status, 404);
});

test('FR-CORE-DATA-068 Worker: デモの組織でも、DB にある原本（inline）の上げ下ろし（企画・保管庫・共通の原本）は今までどおりで、置き場に触れない', async (t) => {
  const f = await setup(t);
  const deck = enc('%PDF-1.4 デモの組織の架空の企画書');
  const stored = await f.call('/api/planning/kikaku/1/documents', {...DEMO_ADMIN, method: 'POST',
    json: {kind: 'deck', fileName: '架空の企画書.pdf', mediaType: 'application/pdf', base64: Buffer.from(deck).toString('base64')}});
  assert.equal(stored.status, 201);
  const documentId = stored.body.documentId;
  assert.equal((await f.db.get('SELECT storage FROM source_documents WHERE id=?', [documentId])).storage, 'inline');
  for (const path of [`/api/planning/kikaku/1/documents/${documentId}/content`, `/api/source-documents/${documentId}/content`]) {
    const opened = await f.call(path, DEMO_ADMIN);
    assert.deepEqual([opened.status, opened.body], [200, deck], path);
  }
  const map = enc('デモの組織の架空のロケ地の地図');
  const vault = await f.call('/api/preprod/works/1/documents', {...DEMO_ADMIN, method: 'POST',
    json: {category: 'location', fileName: '架空の地図.pdf', mediaType: 'application/pdf', base64: Buffer.from(map).toString('base64')}});
  assert.equal(vault.status, 200);
  const fromVault = await f.call(`/api/preprod/works/1/documents/${vault.body.id}/content`, DEMO_ADMIN);
  assert.deepEqual([fromVault.status, fromVault.body], [200, map]);
  assert.deepEqual(f.business.touched, [], '業務データの置き場には触れない');
});

test('FR-CORE-DATA-075 FR-CORE-DATA-077 Worker: 本番の組織のサムネイルだけ private のまま5分覚えさせ、原本と Google の文書の写しは no-store。置き場のキーは行から作り、デモの組織は置き場に触れずに 403', async (t) => {
  const f = await setup(t);
  const photo = await f.placed(2, 4, `${REAL_FOLDER}/架空の現場.jpg`, '本番の組織の架空の写真');
  f.business.objects.set(derivedKey(photo.sha256, 'thumb'), enc('架空の webp'));
  const index = ['location\tfile_id\tkind\tmodified_time\tversion\tkey\tstate\tnote', `${REAL_FOLDER}/架空の企画書.gdoc\tFakeDocId_0001\tdocx\t2026-11-27T01:02:03.456Z\t1\t\tcomplete\t`].join('\n');
  const imported = await f.call('/api/source-documents/import-gdrive-index', {...REAL_ADMIN, method: 'POST', json: {index, dryRun: false}});
  assert.equal(imported.status, 200);
  const row = await f.db.get('SELECT id FROM source_gdrive_documents WHERE org_id=2');
  f.business.objects.set(gdriveKey('FakeDocId_0001', '2026-11-27T01:02:03.456Z', 'docx'), enc('架空の docx'));

  const thumb = await f.call(`/api/source-documents/${photo.id}/thumb`, REAL_ADMIN);
  assert.equal(thumb.status, 200);
  assert.equal(thumb.headers.get('cache-control'), 'private, max-age=300', 'Worker の見出しで no-store に上書きしない');
  assert.equal(thumb.headers.get('x-content-type-options'), 'nosniff');
  const content = await f.call(`/api/source-documents/${photo.id}/content`, REAL_ADMIN);
  assert.equal(content.status, 200);
  assert.equal(content.headers.get('cache-control'), 'private, no-store, max-age=0');
  const copy = await f.call(`/api/source-documents/gdrive/${row.id}/copy`, REAL_ADMIN);
  assert.equal(copy.status, 200);
  assert.equal(new TextDecoder().decode(copy.body), '架空の docx');
  assert.equal(copy.headers.get('cache-control'), 'private, no-store, max-age=0');
  const missing = await f.call('/api/source-documents/999999/thumb', REAL_ADMIN);
  assert.deepEqual([missing.status, missing.headers.get('cache-control')], [404, 'private, no-store, max-age=0'], '無いという応答は覚えさせない');
  assert.deepEqual(f.business.calls.filter(([, key]) => key.startsWith('derived/')), [['get', derivedKey(photo.sha256, 'thumb')], ['get', gdriveKey('FakeDocId_0001', '2026-11-27T01:02:03.456Z', 'docx')]]);

  f.business.touched.length = 0;
  const demoThumb = await f.call(`/api/source-documents/${photo.id}/thumb`, DEMO_ADMIN);
  const demoCopy = await f.call(`/api/source-documents/gdrive/${row.id}/copy`, DEMO_ADMIN);
  const demoImport = await f.call('/api/source-documents/import-gdrive-index', {...DEMO_ADMIN, method: 'POST', json: {index, dryRun: true}});
  for (const response of [demoThumb, demoCopy, demoImport]) {
    assert.equal(response.status, 403);
    assert.match(response.body.error, REFUSAL);
  }
  assert.deepEqual(f.business.touched, [], 'デモの組織は置き場の束ねに触れない');
});

test('FR-CORE-DATA-075 置き場の読む口は current/ の原本と決まった形の derived/ の写しのキーだけを束ねに渡す', async () => {
  const business = businessBucket();
  const ports = businessDataPortsFor({org_id: 2, org_kind: 'real'}, business.binding);
  const sha = 'a'.repeat(64);
  for (const key of [`derived/v1/${sha}/thumb.webp`, `derived/v1/${sha}/view.pdf`, gdriveKey('FakeDocId_0001', '2026-11-27T00:00:00Z', 'xlsx'), 'current/ORG/a.pdf']) {
    assert.equal(await ports.readBusinessObject(key), null, key);
  }
  for (const key of ['trash/a.pdf', '_manifest/latest.tsv', `derived/v1/${sha}/other.bin`, `derived/v2/${sha}/thumb.webp`, 'derived/v1/gdrive/FakeDocId_0001/x/view.docx', 'current/../trash/a']) {
    assert.throws(() => ports.readBusinessObject(key), /置き場のキーを確認してください/, key);
  }
  assert.equal(business.calls.length, 4, '形の違うキーは束ねに渡さない');
});

test('FR-CORE-DATA-078 Worker: 本番の組織の PowerPoint の PDF の写しは no-store で、受け口の sandbox の CSP を残す。ほかの応答は全体の CSP のまま', async (t) => {
  const f = await setup(t);
  const slides = await f.placed(2, 4, `${REAL_FOLDER}/架空の配給計画.pptx`, '本番の組織の架空の pptx');
  f.business.objects.set(derivedKey(slides.sha256, 'pdf'), enc('%PDF-1.4 架空の写し'));
  const copy = await f.call(`/api/source-documents/${slides.id}/view-pdf`, REAL_ADMIN);
  assert.equal(copy.status, 200);
  assert.equal(copy.headers.get('content-type'), 'application/pdf');
  assert.equal(copy.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.equal(copy.headers.get('content-security-policy'), "sandbox; default-src 'none'", 'Worker の全体の CSP で上書きしない');
  const content = await f.call(`/api/source-documents/${slides.id}/content`, REAL_ADMIN);
  assert.notEqual(content.headers.get('content-security-policy'), "sandbox; default-src 'none'");
  assert.match(content.headers.get('content-security-policy'), /default-src 'self'/, '原本の中身は全体の CSP');
  const missing = await f.call('/api/source-documents/999999/view-pdf', REAL_ADMIN);
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get('content-security-policy'), /default-src 'self'/, '404 は全体の CSP');
  f.business.touched.length = 0;
  const demo = await f.call(`/api/source-documents/${slides.id}/view-pdf`, DEMO_ADMIN);
  assert.equal(demo.status, 403);
  assert.match(demo.body.error, REFUSAL);
  assert.deepEqual(f.business.touched, [], 'デモの組織は置き場の束ねに触れない');
});
