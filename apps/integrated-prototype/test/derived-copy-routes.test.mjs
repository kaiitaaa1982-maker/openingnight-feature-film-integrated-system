// 見るための写しを画面へ返す受け口（サムネイル・PowerPoint の PDF の写し・Google の文書の写し）と、Google の文書の目印の一覧の取り込み（FR-CORE-DATA-075〜078）。
// 会社ルートの plans/2026-11-22-source-viewer.md の手順8・8b、手順書17 の 11c・12e。置き場は読む口だけで、データは架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {openTestDb} from './test-db.mjs';
import {createApp} from '../src/app.mjs';
import {registerSourceDocument, sha256Hex} from '../src/source-documents/source-documents-store.mjs';
import {derivedKey, gdriveKey, THUMB_CACHE_CONTROL, GDRIVE_COPY_MAX_BYTES, PDF_COPY_MAX_BYTES, PDF_COPY_CSP, keepsCopyCsp} from '../src/source-documents/derived-copy-model.mjs';
import {VIEWER_MAX_BYTES} from '../src/source-documents/source-viewer-model.mjs';
import {GDRIVE_INDEX_HEADER, GDRIVE_INDEX_MAX_CHARS} from '../src/source-documents/gdrive-index-model.mjs';
import {BUSINESS_DATA_DEMO_REFUSAL} from '../src/source-documents/business-data-bucket.mjs';

const enc = (text) => new TextEncoder().encode(text);
async function login(app, email) {
  const response = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})});
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}
// 置き場の代わり（読むだけ）。読んだキーを記録する
function memoryStore(objects) {
  const calls = [];
  const readBusinessObject = async (key) => {
    calls.push(key);
    const bytes = objects.get(key);
    return bytes ? {size: bytes.byteLength, body: new Blob([bytes]).stream(), arrayBuffer: async () => bytes.slice().buffer} : null;
  };
  return {calls, readBusinessObject};
}
const external = async (db, {orgId = 1, userId = 1, fileName, location, text}) => {
  const body = enc(text);
  const sha256 = await sha256Hex(body);
  const made = await registerSourceDocument(db, {orgId, userId, kind: 'other', fileName, receivedOn: '2026-11-27', external: {location, byteLength: body.length, sha256}});
  return {id: made.id, sha256};
};
const indexOf = (...rows) => [GDRIVE_INDEX_HEADER, ...rows.map((r) => r.join('\t'))].join('\n') + '\n';
const row = (location, fileId, kind, modified, extra = ['1', 'derived/v1/gdrive/偽/キー', 'complete', '']) => [location, fileId, kind, modified, ...extra];
const post = (app, cookie, body) => app.request('/api/source-documents/import-gdrive-index', {method: 'POST', headers: {cookie, 'content-type': 'application/json'}, body: JSON.stringify(body)});

test('FR-CORE-DATA-075 サムネイルは組織で絞った原本の SHA-256 から derivedKey で読み、private のまま5分覚えさせる。無い・別組織・inline・作らない種類は同じ 404', async (t) => {
  const db = await openTestDb({t});
  const photo = await external(db, {fileName: '架空の現場.jpg', location: 'current/ORG/F04/架空の現場.jpg', text: '架空の写真'});
  const sheet = await external(db, {fileName: '架空の表.xlsx', location: 'current/ORG/F04/架空の表.xlsx', text: '架空の表'});
  const other = await external(db, {orgId: 2, userId: 4, fileName: '別組織の写真.jpg', location: 'current/OTHER/別組織の写真.jpg', text: '別組織の写真'});
  const inline = await registerSourceDocument(db, {orgId: 1, userId: 1, kind: 'image', fileName: '架空の手元.png', mediaType: 'image/png', receivedOn: '2026-11-27', bytes: enc('架空の png')});
  const thumb = enc('架空の webp');
  const store = memoryStore(new Map([[derivedKey(photo.sha256, 'thumb'), thumb], [derivedKey(other.sha256, 'thumb'), thumb]]));
  const app = createApp({db, mode: 'local', readBusinessObject: store.readBusinessObject});
  const admin = await login(app, 'admin@openingnight.invalid');
  const get = (cookie, id, target = app) => target.request(`/api/source-documents/${id}/thumb`, {headers: {cookie}});

  const ok = await get(admin, photo.id);
  assert.equal(ok.status, 200);
  assert.deepEqual(new Uint8Array(await ok.arrayBuffer()), thumb);
  assert.equal(ok.headers.get('content-type'), 'image/webp');
  assert.equal(ok.headers.get('cache-control'), THUMB_CACHE_CONTROL);
  assert.match(ok.headers.get('cache-control'), /^private, max-age=300$/, '共有の棚に載せない（private）で、期限は5分');
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(store.calls, [`derived/v1/${photo.sha256}/thumb.webp`], '行の SHA-256 から作ったキーを1回だけ読む');

  const none = async (id, cookie = admin) => {
    const response = await get(cookie, id);
    assert.equal(response.status, 404, String(id));
    assert.equal((await response.json()).error, '写しがありません');
    assert.match(response.headers.get('cache-control'), /no-store/, '無いという応答は覚えさせない');
  };
  store.calls.length = 0;
  await none(sheet.id); // Excel は写しを作らない種類
  await none(inline.id); // inline の原本は置き場に写しが無い
  await none(other.id); // 別の組織の原本（写しは置き場にあっても返さない）
  await none(999999);
  assert.deepEqual(store.calls, [], '作らない種類・inline・別組織・無い id では置き場を読まない');
  // 別の組織の管理者から見ても、こちらの原本は同じ 404
  await none(photo.id, await login(app, 'outsider@other.invalid'));

  assert.equal((await get(await login(app, 'production@openingnight.invalid'), photo.id)).status, 403, '原本の中身と同じく制作担当は読めない');
  assert.equal((await get(admin, 'abc')).status, 400);
  assert.equal((await get(admin, `${photo.id}x`)).status, 400, '数字だけの id');

  const demo = createApp({db, mode: 'local', readBusinessObject: store.readBusinessObject, businessDataRefusal: BUSINESS_DATA_DEMO_REFUSAL});
  store.calls.length = 0;
  const refused = await get(await login(demo, 'admin@openingnight.invalid'), photo.id, demo);
  assert.equal(refused.status, 403);
  assert.equal((await refused.json()).error, BUSINESS_DATA_DEMO_REFUSAL);
  assert.deepEqual(store.calls, [], 'デモの組織は置き場に触れない');
});

test('FR-CORE-DATA-075 サムネイルの覚えさせ方は 200 の thumb の道だけで、原本の中身は no-store のまま', async (t) => {
  const db = await openTestDb({t});
  const photo = await external(db, {fileName: '架空.png', location: 'current/ORG/架空.png', text: '架空の原本'});
  const store = memoryStore(new Map([[derivedKey(photo.sha256, 'thumb'), enc('t')], ['current/ORG/架空.png', enc('架空の原本')]]));
  const app = createApp({db, mode: 'local', readBusinessObject: store.readBusinessObject});
  const admin = await login(app, 'admin@openingnight.invalid');
  const content = await app.request(`/api/source-documents/${photo.id}/content`, {headers: {cookie: admin}});
  assert.equal(content.status, 200);
  assert.equal(content.headers.get('cache-control'), 'private, no-store');
});

test('FR-CORE-DATA-076 目印の一覧は管理者だけが取り込み、組織はサーバーが決め、予行は書かない。2回流しても増えず、一覧のキーと状態は使わない', async (t) => {
  const db = await openTestDb({t});
  const app = createApp({db, mode: 'local'});
  const admin = await login(app, 'admin@openingnight.invalid');
  const index = indexOf(
    row('current/ORG/F01/架空の企画書.gdoc', 'FakeDocId_0001', 'docx', '2026-11-27T01:02:03.456Z'),
    row('current/ORG/F01/架空の試算.gsheet', "'-FakeSheet_0002", 'xlsx', '2026-11-27T10:00:00+09:00'),
    row('current/ORG/F01/架空の企画書.gdoc', 'FakeDocId_0001', 'docx', '2026-11-20T00:00:00Z'), // 同じ文書の古い版
    row('current/ORG/F01/合わない.gdoc', 'FakeDocId_0003', 'xlsx', '2026-11-27T00:00:00Z'), // 拡張子と種類が合わない
    row('trash/架空.gdoc', 'FakeDocId_0004', 'docx', '2026-11-27T00:00:00Z'),
    row('current/ORG/F01/時刻なし.gslides', 'FakeDocId_0005', 'pptx', '昨日'),
  );
  const dry = await post(app, admin, {index, dryRun: true});
  assert.equal(dry.status, 200);
  const dryBody = await dry.json();
  assert.deepEqual(dryBody.counts, {new: 2, updated: 0, same: 0, older: 0, superseded: 1, rejected: 3});
  assert.deepEqual(dryBody.rejected.map((r) => r.line), [5, 6, 7]);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM source_gdrive_documents')).n, 0, '予行は書かない');

  const done = await (await post(app, admin, {index, dryRun: false})).json();
  assert.deepEqual(done.counts, {new: 2, updated: 0, same: 0, older: 0, superseded: 1, rejected: 3, lost: 0});
  assert.equal(done.written, 2, '応答の件数と実際に足した行の数が合う');
  const rows = await db.all('SELECT org_id, file_id, revision, location, kind, modified_time, imported_by FROM source_gdrive_documents ORDER BY file_id');
  assert.deepEqual(rows.map((r) => ({...r, org_id: Number(r.org_id), revision: Number(r.revision), imported_by: Number(r.imported_by)})), [
    {org_id: 1, file_id: '-FakeSheet_0002', revision: 1, location: 'current/ORG/F01/架空の試算.gsheet', kind: 'xlsx', modified_time: '2026-11-27T01:00:00.000Z', imported_by: 1},
    {org_id: 1, file_id: 'FakeDocId_0001', revision: 1, location: 'current/ORG/F01/架空の企画書.gdoc', kind: 'docx', modified_time: '2026-11-27T01:02:03.456Z', imported_by: 1},
  ], '式よけの \' を外し、最終更新は UTC・ミリ秒に揃え、古い版の行は入れない');
  const again = await (await post(app, admin, {index, dryRun: false})).json();
  assert.deepEqual(again.counts, {new: 0, updated: 0, same: 2, older: 0, superseded: 1, rejected: 3, lost: 0});
  assert.equal(again.written, 0);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM source_gdrive_documents')).n, 2, '2回流しても増えない');

  const editor = await login(app, 'editor@openingnight.invalid');
  assert.equal((await post(app, editor, {index, dryRun: true})).status, 403, '管理者だけ');
  assert.equal((await post(app, admin, {index, dryRun: true, orgId: 2})).status, 400, '知らない欄（組織を本文で渡せない）');
  assert.equal((await post(app, admin, {index})).status, 400);
  const demo = createApp({db, mode: 'local', businessDataRefusal: BUSINESS_DATA_DEMO_REFUSAL});
  assert.equal((await post(demo, await login(demo, 'admin@openingnight.invalid'), {index, dryRun: true})).status, 403, 'デモの組織は取り込めない');
  await assert.rejects(db.run("UPDATE source_gdrive_documents SET kind='pptx' WHERE org_id=1"), (e) => e.dbError?.kind === 'raise');
  await assert.rejects(db.run('DELETE FROM source_gdrive_documents WHERE org_id=1'), (e) => e.dbError?.kind === 'raise');
});

test('FR-CORE-DATA-077 Google の文書の写しは、組織で絞った目印のいまの行から gdriveKey で読み、古い版の写しを引く経路が無い。no-store で、無い・別組織は同じ 404', async (t) => {
  const db = await openTestDb({t});
  const app0 = createApp({db, mode: 'local'});
  const admin0 = await login(app0, 'admin@openingnight.invalid');
  const oldIndex = indexOf(row('current/ORG/F01/架空の企画書.gdoc', 'FakeDocId_0001', 'docx', '2026-11-20T00:00:00.000Z'));
  await post(app0, admin0, {index: oldIndex, dryRun: false});
  const oldRow = await db.get("SELECT id FROM source_gdrive_documents WHERE org_id=1 AND file_id='FakeDocId_0001'");
  const tree0 = await (await app0.request('/api/source-documents/tree', {headers: {cookie: admin0}})).json();
  const item = tree0.items.find((i) => i.gdrive);
  assert.deepEqual({id: item.id, fileName: item.fileName, viewAs: item.viewAs, location: item.location, sha256: item.sha256, byteLength: item.byteLength, linkedCount: item.linkedCount},
    {id: `g${oldRow.id}`, fileName: '架空の企画書.gdoc', viewAs: 'docx', location: 'current/ORG/F01/架空の企画書.gdoc', sha256: null, byteLength: null, linkedCount: null});
  assert.equal(tree0.derived, false, '置き場につながっていなければ写しのサムネイルを試さない');
  const newIndex = indexOf(row('current/ORG/F01/架空の企画書.gdoc', 'FakeDocId_0001', 'docx', '2026-11-27T01:02:03.456Z'));
  assert.deepEqual((await (await post(app0, admin0, {index: newIndex, dryRun: false})).json()).counts.updated, 1);
  // 別の組織に同じ ID の文書（組織ごとの行）
  const otherApp = createApp({db, mode: 'local'});
  await post(otherApp, await login(otherApp, 'outsider@other.invalid'), {index: indexOf(row('current/OTHER/別.gdoc', 'OtherDocId_01', 'docx', '2026-11-27T00:00:00Z')), dryRun: false});
  const otherRow = await db.get("SELECT id FROM source_gdrive_documents WHERE org_id=2");

  const oldKey = gdriveKey('FakeDocId_0001', '2026-11-20T00:00:00.000Z', 'docx');
  const newKey = gdriveKey('FakeDocId_0001', '2026-11-27T01:02:03.456Z', 'docx');
  const docx = enc('架空の新しい docx');
  const store = memoryStore(new Map([[oldKey, enc('架空の古い docx')], [newKey, docx], [gdriveKey('OtherDocId_01', '2026-11-27T00:00:00Z', 'docx'), enc('別')]]));
  const app = createApp({db, mode: 'local', readBusinessObject: store.readBusinessObject});
  const admin = await login(app, 'admin@openingnight.invalid');
  const get = (cookie, id, query = '') => app.request(`/api/source-documents/gdrive/${id}/copy${query}`, {headers: {cookie}});

  const ok = await get(admin, oldRow.id);
  assert.equal(ok.status, 200);
  assert.deepEqual(new Uint8Array(await ok.arrayBuffer()), docx, '古い行の id を渡しても、いまの行（新しい最終更新）の写しだけを返す');
  assert.deepEqual(store.calls, [newKey]);
  assert.equal(ok.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
  assert.match(ok.headers.get('content-disposition'), /^inline; .*filename\*=UTF-8''%E6%9E%B6%E7%A9%BA%E3%81%AE%E4%BC%81%E7%94%BB%E6%9B%B8\.docx$/);
  assert.match((await get(admin, oldRow.id, '?download=1')).headers.get('content-disposition'), /^attachment;/);
  const tree = await (await app.request('/api/source-documents/tree', {headers: {cookie: admin}})).json();
  assert.equal(tree.items.filter((i) => i.gdrive).length, 1, '木には同じ文書の行を1つだけ並べる');
  assert.equal(tree.derived, true);

  store.calls.length = 0;
  for (const [cookie, id] of [[admin, otherRow.id], [admin, 999999], [await login(app, 'outsider@other.invalid'), oldRow.id]]) {
    const response = await get(cookie, id);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error, '写しがありません');
  }
  assert.deepEqual(store.calls, [], '別組織・無い行では置き場を読まない');
  assert.equal((await get(await login(app, 'production@openingnight.invalid'), oldRow.id)).status, 403);
  assert.equal((await get(admin, `g${oldRow.id}`)).status, 400, '受け口へは行の数字の id だけ');
});

test('FR-CORE-DATA-077 写しの行があっても、置き場に写しが無ければ同じ 404（写しの有無で応答を分けない）', async (t) => {
  const db = await openTestDb({t});
  const app0 = createApp({db, mode: 'local'});
  await post(app0, await login(app0, 'admin@openingnight.invalid'), {index: indexOf(row('current/ORG/まだ.gsheet', 'FakeSheet_0009', 'xlsx', '2026-11-27T00:00:00Z')), dryRun: false});
  const {id} = await db.get('SELECT id FROM source_gdrive_documents WHERE org_id=1');
  const store = memoryStore(new Map());
  const app = createApp({db, mode: 'local', readBusinessObject: store.readBusinessObject});
  const response = await app.request(`/api/source-documents/gdrive/${id}/copy`, {headers: {cookie: await login(app, 'admin@openingnight.invalid')}});
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error, '写しがありません');
  assert.deepEqual(store.calls, [gdriveKey('FakeSheet_0009', '2026-11-27T00:00:00Z', 'xlsx')]);
});

test('FR-CORE-DATA-076 場所を A→B→A と戻すと最後に取り込んだ A がいまの行になり、同じ最終更新で場所が違えば後から取り込んだ場所が勝つ。足した数を返す', async (t) => {
  const db = await openTestDb({t});
  const app = createApp({db, mode: 'local'});
  const admin = await login(app, 'admin@openingnight.invalid');
  const at = (location, modified = '2026-11-27T00:00:00Z') => indexOf(row(location, 'FakeDocId_0042', 'docx', modified));
  const latest = async () => (await (await app.request('/api/source-documents/tree', {headers: {cookie: admin}})).json()).items.filter((i) => i.gdrive).map((i) => i.location);
  for (const [location, counts, written] of [
    ['current/ORG/A/企画書.gdoc', {new: 1, updated: 0, same: 0}, 1],
    ['current/ORG/B/企画書.gdoc', {new: 0, updated: 1, same: 0}, 1],
    ['current/ORG/A/企画書.gdoc', {new: 0, updated: 1, same: 0}, 1],
    ['current/ORG/A/企画書.gdoc', {new: 0, updated: 0, same: 1}, 0],
  ]) {
    const body = await (await post(app, admin, {index: at(location), dryRun: false})).json();
    assert.deepEqual({new: body.counts.new, updated: body.counts.updated, same: body.counts.same}, counts, location);
    assert.equal(body.written, written, `${location} の足した数`);
    assert.deepEqual(await latest(), [location], '最後に取り込んだ場所がいまの行');
  }
  const revisions = await db.all("SELECT revision, location FROM source_gdrive_documents WHERE org_id=1 AND file_id='FakeDocId_0042' ORDER BY revision");
  assert.deepEqual(revisions.map((r) => [Number(r.revision), r.location]), [[1, 'current/ORG/A/企画書.gdoc'], [2, 'current/ORG/B/企画書.gdoc'], [3, 'current/ORG/A/企画書.gdoc']]);
  // 古い最終更新の行は足さない
  const older = await (await post(app, admin, {index: at('current/ORG/C/企画書.gdoc', '2026-11-01T00:00:00Z'), dryRun: false})).json();
  assert.deepEqual([older.counts.older, older.written], [1, 0]);
  // DB も連番の飛びを断る
  await assert.rejects(db.run("INSERT INTO source_gdrive_documents(org_id,file_id,revision,location,kind,modified_time,imported_by) VALUES(1,'FakeDocId_0042',9,'current/ORG/X.gdoc','docx','2026-11-27T00:00:00.000Z',1)"),
    (e) => e.dbError?.kind === 'raise');
});

test('FR-CORE-DATA-076 一覧の文字数と申告の大きさが上限を超えれば 413、断った行は先頭の50件と総数だけ返し、読めない JSON の誤りの文を応答に載せない', async (t) => {
  const db = await openTestDb({t});
  const app = createApp({db, mode: 'local'});
  const admin = await login(app, 'admin@openingnight.invalid');
  const tooLong = await post(app, admin, {index: 'x'.repeat(GDRIVE_INDEX_MAX_CHARS + 1), dryRun: true});
  assert.equal(tooLong.status, 413);
  assert.equal((await tooLong.json()).details.maxChars, 256000);
  assert.equal((await post(app, admin, {index: 'x'.repeat(GDRIVE_INDEX_MAX_CHARS), dryRun: true})).status, 200, 'ちょうど上限は読む');
  const declared = await app.request('/api/source-documents/import-gdrive-index', {method: 'POST', headers: {cookie: admin, 'content-type': 'application/json', 'content-length': '512001'}, body: '{}'});
  assert.equal(declared.status, 413, '申告が上限を超えれば本文を読まずに断る');
  const many = indexOf(...Array.from({length: 120}, (_, i) => row(`trash/${i}.gdoc`, `FakeDocId_${String(i).padStart(4, '0')}`, 'docx', '2026-11-27T00:00:00Z')));
  const body = await (await post(app, admin, {index: many, dryRun: true})).json();
  assert.equal(body.counts.rejected, 120);
  assert.equal(body.rejected.length, 50);
  assert.equal(body.rejected[0].line, 2);
  const broken = await app.request('/api/source-documents/import-gdrive-index', {method: 'POST', headers: {cookie: admin, 'content-type': 'application/json'}, body: '{"index": "UNIQUE constraint failed: memberships.user_id'});
  assert.equal(broken.status, 400);
  assert.deepEqual(await broken.json(), {ok: false, error: 'JSON本文を確認してください'}, '誤りの文（本文の断片）から DB の誤りを読み取って載せない');
});

test('FR-CORE-DATA-077 Google の文書の写しが 10 MiB を超えていれば、無いのと同じ 404 で返す（ちょうど 10 MiB は返す）', async (t) => {
  const db = await openTestDb({t});
  const app0 = createApp({db, mode: 'local'});
  await post(app0, await login(app0, 'admin@openingnight.invalid'), {index: indexOf(row('current/ORG/大.gsheet', 'FakeSheet_0100', 'xlsx', '2026-11-27T00:00:00Z'), row('current/ORG/ちょうど.gsheet', 'FakeSheet_0101', 'xlsx', '2026-11-27T00:00:00Z')), dryRun: false});
  const ids = Object.fromEntries((await db.all('SELECT id, file_id FROM source_gdrive_documents WHERE org_id=1')).map((r) => [r.file_id, r.id]));
  const objects = new Map([[gdriveKey('FakeSheet_0100', '2026-11-27T00:00:00Z', 'xlsx'), new Uint8Array(GDRIVE_COPY_MAX_BYTES + 1)], [gdriveKey('FakeSheet_0101', '2026-11-27T00:00:00Z', 'xlsx'), new Uint8Array(GDRIVE_COPY_MAX_BYTES)]]);
  const store = memoryStore(objects);
  const app = createApp({db, mode: 'local', readBusinessObject: store.readBusinessObject});
  const admin = await login(app, 'admin@openingnight.invalid');
  const big = await app.request(`/api/source-documents/gdrive/${ids.FakeSheet_0100}/copy`, {headers: {cookie: admin}});
  assert.deepEqual([big.status, (await big.json()).error], [404, '写しがありません']);
  const exact = await app.request(`/api/source-documents/gdrive/${ids.FakeSheet_0101}/copy`, {headers: {cookie: admin}});
  assert.equal(exact.status, 200);
  assert.equal((await exact.arrayBuffer()).byteLength, GDRIVE_COPY_MAX_BYTES);
});

test('FR-CORE-DATA-078 PowerPoint の PDF の写しは、組織で絞った原本の SHA-256 から derivedKey で読み、no-store で返す。無い・別組織・inline・PowerPoint でない・権限なしは同じ形で断り、デモは置き場に触れない', async (t) => {
  const db = await openTestDb({t});
  const slides = await external(db, {fileName: '架空の配給計画.pptx', location: 'current/ORG/F04/架空の配給計画.pptx', text: '架空の pptx'});
  const nocopy = await external(db, {fileName: '架空の写しの無い計画.pptx', location: 'current/ORG/F04/架空の写しの無い計画.pptx', text: '写しの無い pptx'});
  const photo = await external(db, {fileName: '架空の現場.jpg', location: 'current/ORG/F04/架空の現場.jpg', text: '架空の写真'});
  const other = await external(db, {orgId: 2, userId: 4, fileName: '別組織の計画.pptx', location: 'current/OTHER/別組織の計画.pptx', text: '別組織の pptx'});
  const inline = await registerSourceDocument(db, {orgId: 1, userId: 1, kind: 'other', fileName: '架空の手元.pptx', receivedOn: '2026-11-27', bytes: enc('架空の手元の pptx')});
  const pdf = enc('%PDF-1.4 架空の写し');
  // 写真の SHA-256 の view.pdf も置く（道具は作らないが、置き違えても PowerPoint でない原本からは読まない）
  const store = memoryStore(new Map([[derivedKey(slides.sha256, 'pdf'), pdf], [derivedKey(other.sha256, 'pdf'), pdf], [derivedKey(photo.sha256, 'pdf'), pdf]]));
  const app = createApp({db, mode: 'local', readBusinessObject: store.readBusinessObject});
  const admin = await login(app, 'admin@openingnight.invalid');
  const get = (cookie, id, target = app) => target.request(`/api/source-documents/${id}/view-pdf`, {headers: {cookie}});

  const ok = await get(admin, slides.id);
  assert.equal(ok.status, 200);
  assert.deepEqual(new Uint8Array(await ok.arrayBuffer()), pdf);
  assert.equal(ok.headers.get('content-type'), 'application/pdf');
  assert.equal(ok.headers.get('cache-control'), 'private, no-store', '原本を別の形にした写しなので覚えさせない');
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(ok.headers.get('content-length'), String(pdf.byteLength));
  assert.equal(ok.headers.get('content-security-policy'), "sandbox; default-src 'none'", 'URL を直に開いても、スクリプト・フォーム・外への読み込みが動かない');
  assert.equal(PDF_COPY_CSP, "sandbox; default-src 'none'");
  assert.match(ok.headers.get('content-disposition'), /^inline;/);
  assert.match(decodeURIComponent(ok.headers.get('content-disposition')), /架空の配給計画\.pdf/, '名前は原本の拡張子を pdf に替える');
  assert.deepEqual(store.calls, [`derived/v1/${slides.sha256}/view.pdf`], '行の SHA-256 から作ったキーを1回だけ読む');
  const editor = await get(await login(app, 'editor@openingnight.invalid'), slides.id);
  assert.equal(editor.status, 200, '編集者も原本と同じく読める');

  const none = async (id, cookie = admin) => {
    const response = await get(cookie, id);
    assert.equal(response.status, 404, String(id));
    assert.equal((await response.json()).error, '写しがありません');
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('content-security-policy'), null, '404 には写しの CSP を付けない（Worker が全体の CSP を付ける）');
  };
  store.calls.length = 0;
  await none(photo.id); // PowerPoint でない（写しを作らない種類）
  await none(inline.id); // inline の原本は置き場に写しが無い
  await none(other.id); // 別の組織の原本（写しは置き場にあっても返さない）
  await none(999999);
  assert.deepEqual(store.calls, [], '作らない種類・inline・別組織・無い id では置き場を読まない');
  await none(nocopy.id); // 置き場に写しが無い
  assert.deepEqual(store.calls, [`derived/v1/${nocopy.sha256}/view.pdf`]);
  await none(slides.id, await login(app, 'outsider@other.invalid'));

  const production = await get(await login(app, 'production@openingnight.invalid'), slides.id);
  assert.deepEqual([production.status, (await production.json()).error], [403, '原本の一覧への権限がありません'], '原本の中身と同じく制作担当は読めない');
  assert.equal((await get(admin, 'abc')).status, 400);
  assert.equal((await get(admin, '0')).status, 400);

  const demo = createApp({db, mode: 'local', readBusinessObject: store.readBusinessObject, businessDataRefusal: BUSINESS_DATA_DEMO_REFUSAL});
  store.calls.length = 0;
  const refused = await get(await login(demo, 'admin@openingnight.invalid'), slides.id, demo);
  assert.deepEqual([refused.status, (await refused.json()).error], [403, BUSINESS_DATA_DEMO_REFUSAL]);
  assert.deepEqual(store.calls, [], 'デモの組織は置き場に触れない');
  const unbound = createApp({db, mode: 'local'});
  const unboundResponse = await get(await login(unbound, 'admin@openingnight.invalid'), slides.id, unbound);
  assert.deepEqual([unboundResponse.status, (await unboundResponse.json()).error], [404, '写しがありません'], '置き場につながっていなければ同じ 404');
});

test('FR-CORE-DATA-078 PDF の写しの上限は見る画面の上限と同じ 50 MiB。超えれば無いのと同じ 404 で、ちょうどは返す', async (t) => {
  assert.equal(PDF_COPY_MAX_BYTES, VIEWER_MAX_BYTES);
  assert.equal(PDF_COPY_MAX_BYTES, 50 * 1024 * 1024);
  const db = await openTestDb({t});
  const big = await external(db, {fileName: '大きい.pptx', location: 'current/ORG/大きい.pptx', text: '大きい pptx'});
  const exact = await external(db, {fileName: 'ちょうど.pptx', location: 'current/ORG/ちょうど.pptx', text: 'ちょうどの pptx'});
  const empty = await external(db, {fileName: '空.pptx', location: 'current/ORG/空.pptx', text: '空の pptx'});
  // 置き場の大きさだけを見る（中身は読まずに判断する）。大きな配列は作らず、大きさを申告する口で代える
  const sizes = new Map([[derivedKey(big.sha256, 'pdf'), PDF_COPY_MAX_BYTES + 1], [derivedKey(exact.sha256, 'pdf'), PDF_COPY_MAX_BYTES], [derivedKey(empty.sha256, 'pdf'), 0]]);
  const cancelled = [];
  const readBusinessObject = async (key) => {
    if (!sizes.has(key)) return null;
    const size = sizes.get(key);
    // 返す写しは小さな本文で代える。返さない写しは手放されたか（cancel）を数える
    return {size, body: size > 0 && size <= PDF_COPY_MAX_BYTES ? new Blob([enc('%PDF-')]).stream() : {cancel: async () => { cancelled.push(key); }}};
  };
  const app = createApp({db, mode: 'local', readBusinessObject});
  const admin = await login(app, 'admin@openingnight.invalid');
  const over = await app.request(`/api/source-documents/${big.id}/view-pdf`, {headers: {cookie: admin}});
  assert.deepEqual([over.status, (await over.json()).error], [404, '写しがありません']);
  const zero = await app.request(`/api/source-documents/${empty.id}/view-pdf`, {headers: {cookie: admin}});
  assert.deepEqual([zero.status, (await zero.json()).error], [404, '写しがありません'], '空の写しも無いのと同じ');
  assert.deepEqual(cancelled.sort(), [derivedKey(big.sha256, 'pdf'), derivedKey(empty.sha256, 'pdf')].sort(), '返さない写しの中身は読まずに手放す');
  const ok = await app.request(`/api/source-documents/${exact.id}/view-pdf`, {headers: {cookie: admin}});
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-length'), String(PDF_COPY_MAX_BYTES));
  await ok.body?.cancel();
});

test('FR-CORE-DATA-078 Worker・手元のサーバーが写しの CSP を残すのは、view-pdf の道の 200 で見出しが写しの CSP のときだけ', () => {
  assert.equal(keepsCopyCsp('/api/source-documents/12/view-pdf', 200, PDF_COPY_CSP), true);
  for (const [path, status, value] of [
    ['/api/source-documents/12/view-pdf', 404, PDF_COPY_CSP], ['/api/source-documents/12/view-pdf', 200, "default-src *"], ['/api/source-documents/12/view-pdf', 200, null],
    ['/api/source-documents/12/content', 200, PDF_COPY_CSP], ['/api/source-documents/12/thumb', 200, PDF_COPY_CSP], ['/api/source-documents/0/view-pdf', 200, PDF_COPY_CSP],
    ['/api/source-documents/12/view-pdf/x', 200, PDF_COPY_CSP], ['/api/source-documents/gdrive/12/copy', 200, PDF_COPY_CSP],
  ]) assert.equal(keepsCopyCsp(path, status, value), false, `${path} ${status} ${value}`);
});
