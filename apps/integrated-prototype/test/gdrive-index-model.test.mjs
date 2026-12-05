// 写しを画面で使う決まり（純関数）: Google の文書の目印の一覧の読み方、格子のサムネイルの試す順、サムネイルだけの覚えさせ方、
// 見る画面での Google の文書の扱い（会社ルートの plans/2026-11-22-source-viewer.md の手順8。FR-CORE-DATA-075〜077）。データは架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseGdriveIndex, untsvCell, normalizedModifiedTime, latestGdriveRow, gdriveCopyKey, gdriveCopyFileName, gdriveTreeItem, gdriveRowId, GDRIVE_INDEX_HEADER} from '../src/source-documents/gdrive-index-model.mjs';
import {thumbnailSources, keepsThumbCache, THUMB_CACHE_CONTROL, hasDerivedThumb} from '../src/source-documents/derived-copy-model.mjs';
import {buildSourceTree, parseItemId} from '../src/source-documents/source-tree-model.mjs';
import {viewerPlan, viewerItemOf, itemContentPath, itemDownloadHref} from '../src/source-documents/source-viewer-model.mjs';
import {businessDataReadAllowed} from '../src/source-documents/business-data-keys-model.mjs';

const line = (...cells) => cells.join('\t');

test('FR-CORE-DATA-076 一覧は8列の行から場所・ファイル ID・種類・最終更新だけを読み、式よけの印を外し、同じ文書は最終更新の新しい行だけを採る', () => {
  const text = [GDRIVE_INDEX_HEADER,
    line('current/ORG/a.gdoc', 'FakeDocId_0001', 'docx', '2026-11-20T00:00:00Z', '1', 'derived/v1/gdrive/別/キー', 'complete', ''),
    line('current/ORG/a.gdoc', 'FakeDocId_0001', 'docx', '2026-11-27T09:00:00.5+09:00', '2', '', 'made', ''),
    line('current/ORG/b.gsheet', "'-FakeSheet_02", 'xlsx', '2026-11-27T00:00:00Z', '1', '', 'refused:comments', ''),
    line("'=current/ORG/c.gslides", 'FakeSlide_003', 'pptx', '2026-11-27T00:00:00Z', '1', '', 'complete', ''),
    line('current/ORG/d.gdoc', 'short', 'docx', '2026-11-27T00:00:00Z', '1', '', '', ''),
    line('current/ORG/e.gdoc', 'FakeDocId_0005', 'docx'),
    '',
  ].join('\r\n');
  const rows = parseGdriveIndex(text);
  assert.deepEqual(rows, [
    {location: 'current/ORG/a.gdoc', fileId: 'FakeDocId_0001', kind: 'docx', modifiedTime: '2026-11-27T00:00:00.500Z'},
    {location: 'current/ORG/b.gsheet', fileId: '-FakeSheet_02', kind: 'xlsx', modifiedTime: '2026-11-27T00:00:00.000Z'},
  ]);
  assert.equal(rows.superseded, 1);
  assert.deepEqual(rows.rejected.map((r) => r.line), [5, 6, 7], '式の印を外しても current/ で始まらない・短い ID・列の足りない行');
  assert.match(rows.rejected[2].reason, /8列/);
  assert.equal(untsvCell("'@x"), '@x');
  assert.equal(untsvCell("'abc"), "'abc", '式の印でない \' は残す');
  assert.equal(normalizedModifiedTime('2026-11-27'), null);
  assert.equal(normalizedModifiedTime('2026-11-27T09:00:00.1234+09:00'), '2026-11-27T00:00:00.123Z', 'UTC・ミリ秒までに揃える');
  assert.equal(normalizedModifiedTime('2026-12-31T23:30:00-01:00'), '2027-01-01T00:30:00.000Z', '時差で日付をまたぐのは正しい日時');
  assert.equal(normalizedModifiedTime('2028-02-29T00:00:00Z'), '2028-02-29T00:00:00.000Z', 'うるう年の2月29日');
  for (const broken of ['2026-02-30T00:00:00Z', '2027-02-29T00:00:00Z', '2026-13-01T00:00:00Z', '2026-11-00T00:00:00Z', '2026-11-27T24:00:00Z',
    '2026-11-27T23:60:00Z', '2026-11-27T23:59:60Z', '2026-11-27T00:00:00+24:00', '2026-11-27T00:00:00+09:60']) {
    assert.equal(normalizedModifiedTime(broken), null, `繰り上げて読まずに断る: ${broken}`);
  }
  assert.throws(() => parseGdriveIndex(null), TypeError);
  const tie = parseGdriveIndex([GDRIVE_INDEX_HEADER, line('current/ORG/前.gdoc', 'FakeDocId_0009', 'docx', '2026-11-27T00:00:00Z', '', '', '', ''),
    line('current/ORG/後.gdoc', 'FakeDocId_0009', 'docx', '2026-11-27T09:00:00+09:00', '', '', '', '')].join('\n'));
  assert.deepEqual(tie.map((r) => r.location), ['current/ORG/後.gdoc'], '同じ最終更新なら一覧の後ろの行が勝つ（DB と同じ）');
});

test('FR-CORE-DATA-077 いまの行は最終更新の新しい行（同じなら後から取り込んだ revision の大きい行）で、写しのキーと名前はその行だけから作る', () => {
  const rows = [{id: 1, revision: 1, file_id: 'FakeDocId_0001', kind: 'docx', modified_time: '2026-11-27T00:00:00.000Z', location: 'current/ORG/企画書.gdoc'},
    {id: 3, revision: 3, file_id: 'FakeDocId_0001', kind: 'docx', modified_time: '2026-11-20T00:00:00.000Z', location: 'current/ORG/企画書.gdoc'},
    {id: 2, revision: 2, file_id: 'FakeDocId_0001', kind: 'docx', modified_time: '2026-11-27T00:00:00.000Z', location: 'current/ORG/移した/企画書.gdoc'}];
  const latest = latestGdriveRow(rows);
  assert.equal(latest.id, 2);
  assert.equal(gdriveCopyKey(latest), 'derived/v1/gdrive/FakeDocId_0001/20261127T000000.000Z/view.docx');
  assert.equal(gdriveCopyFileName(latest.location, 'docx'), '企画書.docx');
  assert.equal(gdriveCopyFileName('current/ORG/名前なし', 'xlsx'), '名前なし.xlsx');
  assert.equal(latestGdriveRow([]), null);
  const item = gdriveTreeItem({id: 7, file_id: 'FakeSheet_000123456', location: 'current/ORG/表.gsheet', kind: 'xlsx', modified_time: '2026-11-27T00:00:00.000Z'});
  assert.deepEqual([item.id, item.gdrive, item.viewAs, item.fileName, item.receivedOn, item.byteLength, item.linkedCount, item.fileIdTail], ['g7', true, 'xlsx', '表.gsheet', '2026-11-27', null, null, '123456']);
  assert.deepEqual([gdriveRowId('g7'), gdriveRowId('7'), gdriveRowId('g0'), gdriveRowId('g7x')], [7, null, null, null]);
});

test('FR-CORE-DATA-075 格子は写しが読めるとき、置き場の写真・PDF・PowerPoint・Word をまず写しのサムネイルで試し、無ければ小さい画像だけ元のファイル、ほかは札', () => {
  const photo = {id: 5, fileName: '現場.jpg', location: 'current/ORG/現場.jpg', kind: 'image', byteLength: 1000};
  assert.deepEqual(thumbnailSources(photo, {derived: true}), ['/api/source-documents/5/thumb', '/api/source-documents/5/content']);
  assert.deepEqual(thumbnailSources(photo, {derived: false}), ['/api/source-documents/5/content'], '写しが読めない組織（デモ）は今の形');
  assert.deepEqual(thumbnailSources(photo, {derived: true, missing: new Set([5])}), ['/api/source-documents/5/content'], 'この画面で読めなかった写しは聞き直さない');
  const big = {...photo, id: 15, byteLength: 2 * 1024 * 1024 + 1};
  assert.deepEqual(thumbnailSources(big, {derived: true}), ['/api/source-documents/15/thumb'], '2MB を超える写真は写しが無ければ札（元のファイルを読まない）');
  assert.deepEqual(thumbnailSources({...big, byteLength: 2 * 1024 * 1024}, {derived: true}).length, 2, 'ちょうど 2MB は元のファイルも試す');
  assert.deepEqual(thumbnailSources(big, {derived: false}), ['/api/source-documents/15/content'], 'デモは今の形（10MB まで）');
  assert.deepEqual(thumbnailSources({id: 6, fileName: '台本.pdf', location: 'current/ORG/台本.pdf', byteLength: 10}, {derived: true}), ['/api/source-documents/6/thumb']);
  assert.deepEqual(thumbnailSources({id: 6, fileName: '台本.pdf', location: 'current/ORG/台本.pdf', byteLength: 10}, {derived: false}), [], 'PDF は写しが無ければ種類の札');
  assert.deepEqual(thumbnailSources({id: 7, fileName: '手元.png', location: null, kind: 'image', byteLength: 10}, {derived: true}), ['/api/source-documents/7/content'], 'inline の原本は写しを試さない');
  assert.deepEqual(thumbnailSources({id: 8, fileName: '表.xlsx', location: 'current/ORG/表.xlsx', byteLength: 10}, {derived: true}), [], 'Excel は写しを作らない');
  assert.deepEqual(thumbnailSources({id: 'g1', gdrive: true, fileName: 'a.gdoc', location: 'current/ORG/a.gdoc'}, {derived: true}), []);
  assert.equal(hasDerivedThumb({fileName: 'a.pptx', location: 'current/a.pptx'}), true);
});

test('FR-CORE-DATA-075 覚えさせ方を残すのは、サムネイルの道の 200 で private, max-age=300 のときだけ', () => {
  assert.equal(THUMB_CACHE_CONTROL, 'private, max-age=300', '期限は5分（代表の決定 2026-11-27）');
  assert.equal(keepsThumbCache('/api/source-documents/12/thumb', 200, THUMB_CACHE_CONTROL), true);
  for (const [path, status, value] of [
    ['/api/source-documents/12/thumb', 404, THUMB_CACHE_CONTROL], ['/api/source-documents/12/thumb', 200, 'public, max-age=300'], ['/api/source-documents/12/thumb', 200, 'private, max-age=86400'],
    ['/api/source-documents/12/content', 200, THUMB_CACHE_CONTROL], ['/api/source-documents/gdrive/12/copy', 200, THUMB_CACHE_CONTROL],
    ['/api/source-documents/12/thumb/x', 200, THUMB_CACHE_CONTROL], ['/api/source-documents/0/thumb', 200, THUMB_CACHE_CONTROL],
  ]) assert.equal(keepsThumbCache(path, status, value), false, `${path} ${status} ${value}`);
});

test('FR-CORE-DATA-077 Google の文書は写しの種類の見る画面で開き、写しの受け口から読む。スライドは pptx の写しを PowerPoint の見る画面で開く', () => {
  const doc = {id: 'g3', gdrive: true, viewAs: 'docx', fileName: '企画書.gdoc', byteLength: null};
  assert.deepEqual(viewerPlan(doc), {mode: 'docx', reason: null, mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
  assert.equal(viewerPlan({...doc, viewAs: 'xlsx', fileName: '表.gsheet'}).mode, 'xlsx');
  assert.deepEqual(viewerPlan({...doc, viewAs: 'pptx', fileName: 'スライド.gslides'}), {mode: 'pptx', reason: null, mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'});
  assert.equal(viewerPlan({id: 4, fileName: '企画書.gdoc', byteLength: 10}).mode, 'app', '目印そのものは描かない');
  const item = viewerItemOf(doc);
  assert.equal(itemContentPath(item), '/source-documents/gdrive/3/copy');
  assert.equal(itemDownloadHref(item), '/api/source-documents/gdrive/3/copy?download=1');
  const plain = {id: 9, fileName: 'a.pdf', byteLength: 1};
  assert.equal(viewerItemOf(plain), plain);
  assert.deepEqual([parseItemId('12'), parseItemId('g12'), parseItemId('0'), parseItemId('g'), parseItemId(null), parseItemId('1.5')], [12, 'g12', null, null, null, null]);
});

test('FR-CORE-DATA-076 置き場の木は Google の文書の目印を目印の場所のフォルダに並べ、「未」に数えない', () => {
  const tree = buildSourceTree([
    {id: 1, fileName: '台本.pdf', location: 'current/ORG/F01/台本.pdf', linkedCount: 0, receivedOn: '2026-11-01'},
    gdriveTreeItem({id: 2, location: 'current/ORG/F01/企画書.gdoc', kind: 'docx', modified_time: '2026-11-27T00:00:00.000Z'}),
  ]);
  const f01 = tree[0].children[0];
  assert.equal(f01.name, 'F01');
  assert.equal(f01.count, 2);
  assert.equal(f01.unlinkedCount, 1, '結び付きの無い原本だけを数える');
  assert.deepEqual(f01.children.map((c) => c.name), ['企画書.gdoc', '台本.pdf']);
});

test('FR-CORE-DATA-075 読む口に渡せるキーは current/ の原本と決まった形の写しだけ', () => {
  const sha = 'b'.repeat(64);
  assert.equal(businessDataReadAllowed(`derived/v1/${sha}/thumb.webp`), true);
  assert.equal(businessDataReadAllowed('derived/v1/gdrive/FakeDocId_0001/20261127T000000.000Z/view.pptx'), true);
  for (const key of ['derived/', `derived/v1/${sha}/`, 'trash/a', '_manifest/latest.tsv', `derived/v1/${sha.toUpperCase()}/thumb.webp`, null]) assert.equal(businessDataReadAllowed(key), false, String(key));
});
