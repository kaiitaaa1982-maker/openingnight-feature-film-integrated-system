import {openTestDb} from './test-db.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../src/app.mjs';
import {suggestCategory, sourceKindFor, currentPlacements, countByCategory} from '../src/preprod/vault-model.mjs';

test('名前と元のフォルダから種類を提案する（決まった規則だけ）', () => {
  const cases = [
    ['脚本/第8話 号外③.pdf', 'script'], ['総合予定表_1011.pdf', 'schedule'], ['日々スケ/決定/0415.pdf', 'daily'], ['1016日々スケ/1027.jpg', 'daily'],
    ['衣装香盤0413.pdf', 'costume'], ['地図/灯台のロケ先.pdf', 'location'], ['キャスト_スタッフ表/スタッフリスト.xlsx', 'cast'],
    ['スチールラフ/展望室/明るさの参考.jpg', 'still'], ['第8話_デザインラフ.pptx', 'design'], ['地図/契約/制作契約書.pdf', 'contract'],
    ['IMG_0001.jpg', 'still'], ['memo.txt', 'other'],
  ];
  for (const [path, want] of cases) assert.equal(suggestCategory(path), want, path);
  assert.equal(sourceKindFor('daily', '1027.jpg'), 'image');
  assert.equal(sourceKindFor('contract', 'scan.jpg'), 'contract');
  assert.equal(sourceKindFor('script', 'a.pdf'), 'script');
});

test('いまの置き場は原本ごとの最新の行。件数は種類ごと', () => {
  const rows = [{id: 1, document_id: 10, category: 'other'}, {id: 2, document_id: 11, category: 'script'}, {id: 3, document_id: 10, category: 'location'}];
  const now = currentPlacements(rows);
  assert.deepEqual(now.map((r) => [r.document_id, r.category]).sort(), [[10, 'location'], [11, 'script']]);
  assert.equal(countByCategory(now).location, 1);
});

async function login(app, email) { const r = await app.request('/api/local/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({email})}); assert.equal(r.status, 200); return r.headers.get('set-cookie').split(';')[0]; }
async function call(app, cookie, method, path, body) { const r = await app.request(path, {method, headers: {cookie, 'content-type': 'application/json'}, body: body ? JSON.stringify(body) : undefined}); return {status: r.status, res: r}; }
const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');

test('保管庫: 置く・同じ原本は原本を増やさず置き場だけ足す・置き場を変える・開く。権限の無い人と別の作品は断る', async (t) => {
  const db = await openTestDb({t}), app = createApp({db});
  const production = await login(app, 'production@openingnight.invalid'), outsider = await login(app, 'outsider@other.invalid');
  const base = '/api/preprod/works/1/documents';

  const first = await call(app, production, 'POST', base, {fileName: '架空の地図.pdf', mediaType: 'application/pdf', base64: b64('架空の地図'), category: 'location', originPath: '地図'});
  assert.equal(first.status, 200);
  const firstBody = await first.res.json();
  assert.equal(firstBody.duplicate, false);
  const again = await (await call(app, production, 'POST', base, {fileName: '架空の地図（写し）.pdf', base64: b64('架空の地図'), category: 'other', originPath: '地図/契約'})).res.json();
  assert.deepEqual([again.id, again.duplicate], [firstBody.id, true]);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM source_documents')).n, 1);

  let list = await (await call(app, production, 'GET', base)).res.json();
  assert.equal(list.documents.length, 1);
  assert.equal(list.documents[0].category, 'other', '2回目に置いた置き場がいまの置き場');
  assert.deepEqual(list.documents[0].origins.sort(), ['地図', '地図/契約']);

  assert.equal((await call(app, production, 'POST', `${base}/${firstBody.id}/placements`, {category: 'location'})).status, 200);
  list = await (await call(app, production, 'GET', base)).res.json();
  assert.equal(list.documents[0].category, 'location');

  const content = await call(app, production, 'GET', `${base}/${firstBody.id}/content`);
  assert.equal(content.status, 200);
  assert.equal(await content.res.text(), '架空の地図');

  assert.equal((await call(app, production, 'POST', base, {fileName: 'x.pdf', base64: b64('x'), category: 'nope'})).status, 400);
  assert.equal((await call(app, outsider, 'GET', base)).status, 403);
  assert.equal((await call(app, outsider, 'GET', `${base}/${firstBody.id}/content`)).status, 403);
  assert.equal((await call(app, production, 'POST', '/api/preprod/works/2/documents', {fileName: 'y.pdf', base64: b64('y'), category: 'other'})).status, 403);
  assert.equal((await call(app, production, 'GET', `/api/preprod/works/2/documents/${firstBody.id}/content`)).status, 403);
  await assert.rejects(db.run("UPDATE preprod_document_placements SET category='other'"), /immutable/);
});

test('FR-CORE-DATA-069 保管庫: 制作担当が文書・スクリプトとして動く形式で置いた原本は、管理者が開いても application/octet-stream の attachment で返る。PDF・画像は元の形式で inline', async (t) => {
  const db = await openTestDb({t}), app = createApp({db});
  const production = await login(app, 'production@openingnight.invalid'), admin = await login(app, 'admin@openingnight.invalid');
  const base = '/api/preprod/works/1/documents';
  const place = async (fileName, mediaType, text) => {
    const placed = await call(app, production, 'POST', base, {fileName, mediaType, base64: b64(text), category: 'other'});
    assert.equal(placed.status, 200, mediaType);
    return (await placed.res.json()).id;
  };
  for (const mediaType of ['text/html', 'text/javascript', 'image/svg+xml', 'application/xhtml+xml', 'text/xml']) {
    const text = `<script>/* 架空 ${mediaType} */</script>`;
    const id = await place(`架空-${mediaType.replace('/', '-')}.txt`, mediaType, text);
    const {status, res} = await call(app, admin, 'GET', `${base}/${id}/content`);
    assert.equal(status, 200, mediaType);
    assert.equal(res.headers.get('content-type'), 'application/octet-stream', mediaType);
    assert.match(res.headers.get('content-disposition'), /^attachment; /, mediaType);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', mediaType);
    assert.equal(await res.text(), text, `${mediaType} の中身はそのまま`);
  }
  for (const [mediaType, fileName] of [['application/pdf', '架空の地図.pdf'], ['image/jpeg', '架空の写真.jpg']]) {
    const id = await place(fileName, mediaType, `架空の ${mediaType}`);
    const {res} = await call(app, admin, 'GET', `${base}/${id}/content`);
    assert.equal(res.headers.get('content-type'), mediaType);
    assert.match(res.headers.get('content-disposition'), /^inline; /, mediaType);
    assert.equal(await res.text(), `架空の ${mediaType}`);
  }
});

test('保管庫: 原本の表の上限 12MB までの原本は入力の大きさの検査で断らない。12MB を超える原本と 17MB を超える入力は断る', async (t) => {
  const db = await openTestDb({t}), app = createApp({db});
  const production = await login(app, 'production@openingnight.invalid');
  const base = '/api/preprod/works/1/documents';
  const filled = (n, byte) => Buffer.alloc(n, byte).toString('base64');
  const pdf = await call(app, production, 'POST', base, {fileName: '架空の地図_1.7MB.pdf', mediaType: 'application/pdf', base64: filled(1700 * 1024, 1), category: 'location'});
  assert.equal(pdf.status, 200, await pdf.res.clone().text());
  const exact = await call(app, production, 'POST', base, {fileName: '架空の原稿_12MB.pdf', base64: filled(12 * 1024 * 1024, 2), category: 'other'});
  assert.equal(exact.status, 200, await exact.res.clone().text());
  const over = await call(app, production, 'POST', base, {fileName: '大きすぎる原稿.pdf', base64: filled(12 * 1024 * 1024 + 1, 3), category: 'other'});
  assert.equal(over.status, 400);
  const tooBig = await call(app, production, 'POST', base, {fileName: '入力が大きすぎる.pdf', base64: filled(13 * 1024 * 1024, 4), category: 'other'});
  assert.equal(tooBig.status, 413);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM source_documents')).n, 2);
});
