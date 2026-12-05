import test from 'node:test';
import assert from 'node:assert/strict';
import {uploadFolders, defaultUploadFolder} from '../src/source-documents/source-upload-model.mjs';
import {buildSourceTree, addTargetLocation, folderTrail, folderEntries, folderOfDocument, sortEntries, nextSort, canThumbnail, thumbnailSrc, THUMBNAIL_MAX_BYTES, extensionOf, fileTypeOf} from '../src/source-documents/source-tree-model.mjs';

const doc = (id, location, fileName, linkedCount = 0) => ({id, location, fileName, linkedCount});

test('currentだけを外してORG・業務・作品・子フォルダ・原本の木を作り、件数と未を子から集める', () => {
  const items = [doc(1, 'current/ORG/F22/架空作品/資料/z.pdf', 'z.pdf'),
    doc(2, 'current/ORG/F01/架空作品/資料/b.pdf', 'b.pdf', 2),
    doc(3, 'current/ORG/F01/架空作品/資料/a.pdf', 'a.pdf')];
  const before = JSON.stringify(items);
  const tree = buildSourceTree(items);
  assert.equal(JSON.stringify(items), before);
  assert.deepEqual(tree.map((n) => [n.name, n.count, n.unlinkedCount]), [['ORG', 3, 2]]);
  assert.deepEqual(tree[0].children.map((n) => n.name), ['F01', 'F22']);
  const work = tree[0].children[0].children[0];
  assert.equal(work.name, '架空作品');
  assert.equal(work.children[0].name, '資料');
  assert.deepEqual(work.children[0].children.map((n) => [n.name, n.document.id]), [['a.pdf', 3], ['b.pdf', 2]]);
});

test('NFCで名前を揃えて並べ、同名原本を落とさず、場所なしは専用の枝に分ける', () => {
  const tree = buildSourceTree([doc(1, 'current/ORG/カ\u3099/a.pdf', 'a.pdf'),
    doc(2, 'current/ORG/ガ/a.pdf', 'a.pdf', 1), doc(3, null, 'b.pdf'), doc(4, null, 'a.pdf'),
    doc(5, 'current/場所なし/a.pdf', 'a.pdf'), doc(6, 'archive/current/x.pdf', 'x.pdf')]);
  const org = tree.find((n) => n.name === 'ORG');
  assert.equal(org.children.length, 1);
  assert.equal(org.children[0].name, 'ガ');
  assert.deepEqual(org.children[0].children.map((n) => n.document.id), [1, 2]);
  const missing = tree.find((n) => n.id === 'unlocated');
  assert.equal(missing.name, '場所なし');
  assert.deepEqual(missing.children.map((n) => n.document.id), [4, 3]);
  assert.equal(missing.unlinkedCount, 2);
  assert.equal(tree.find((n) => n.name === 'archive').children[0].name, 'current');
  assert.equal(new Set(tree.map((n) => n.id)).size, tree.length);
  assert.deepEqual(buildSourceTree([]), []);
});

const file = (id, location, fileName, {linkedCount = 0, byteLength = 1, receivedOn = '2026-11-01', kind = 'other'} = {}) =>
  ({id, location, fileName, linkedCount, byteLength, receivedOn, kind});
const names = (entries) => entries.map((e) => e.name);

test('置き場の木: パンくずは一番上から選んだフォルダまで、中身は下のフォルダとファイル、木に無いフォルダは null', () => {
  const tree = buildSourceTree([file(1, 'current/ORG/F04/架空作品/受け取り箱/2026-11-14/a.jpg', 'a.jpg'),
    file(2, 'current/ORG/F04/架空作品/香盤.xlsx', '香盤.xlsx'), file(3, null, '場所なし.pdf')]);
  const work = tree[0].children[0].children[0];
  assert.deepEqual(folderTrail(tree, work.id).map((n) => n.name), ['ORG', 'F04', '架空作品']);
  assert.deepEqual(folderTrail(tree, null), []);
  assert.equal(folderTrail(tree, 'folder:["無い"]'), null);
  assert.equal(folderTrail(tree, 'document:1'), null, 'ファイルはフォルダとして選べない');
  assert.deepEqual(names(folderEntries(tree, null)), ['ORG', '場所なし']);
  assert.deepEqual(folderEntries(tree, work.id).map((e) => [e.type, e.name]), [['folder', '受け取り箱'], ['file', '香盤.xlsx']]);
  assert.equal(folderEntries(tree, 'folder:["無い"]'), null);
  const day = folderTrail(tree, work.children[0].children[0].id).at(-1);
  assert.equal(folderOfDocument(tree, 1), day.id);
  assert.equal(folderOfDocument(tree, 2), work.id);
  assert.equal(folderOfDocument(tree, 3), 'unlocated');
  assert.equal(folderOfDocument(tree, 99), null);
});

test('フォルダは中の原本の件数・未・いちばん新しい受けた日を下の階から集める', () => {
  const tree = buildSourceTree([file(1, 'current/ORG/A/x.pdf', 'x.pdf', {receivedOn: '2026-10-01', linkedCount: 1}),
    file(2, 'current/ORG/A/B/y.pdf', 'y.pdf', {receivedOn: '2026-11-15'}), file(3, 'current/ORG/C/z.pdf', 'z.pdf', {receivedOn: null})]);
  const [org] = tree;
  assert.deepEqual([org.count, org.unlinkedCount, org.latestOn], [3, 2, '2026-11-15']);
  const [a, c] = org.children;
  assert.deepEqual([a.name, a.count, a.unlinkedCount, a.latestOn], ['A', 2, 1, '2026-11-15']);
  assert.deepEqual([c.name, c.latestOn], ['C', null]);
});

test('並べ替えはどの列・どの向きでもフォルダが先で、大きさは数として、名前は番号の大きさで比べる', () => {
  const tree = buildSourceTree([
    file(1, 'current/R/F10/a.pdf', 'a.pdf', {receivedOn: '2026-09-01'}),
    file(2, 'current/R/F2/a.pdf', 'a.pdf', {receivedOn: '2026-11-01'}), file(3, 'current/R/F2/b.pdf', 'b.pdf'),
    file(4, 'current/R/S10.jpg', 'S10.jpg', {byteLength: 9, receivedOn: '2026-11-03'}),
    file(5, 'current/R/S2.pdf', 'S2.pdf', {byteLength: 10 * 1024, receivedOn: '2026-11-02'}),
    file(6, 'current/R/memo.docx', 'memo.docx', {byteLength: 100, receivedOn: '2026-11-04'}),
  ]);
  const entries = folderEntries(tree, tree[0].id);
  assert.deepEqual(names(sortEntries(entries)), ['F2', 'F10', 'memo.docx', 'S2.pdf', 'S10.jpg']);
  assert.deepEqual(names(sortEntries(entries, {key: 'name', dir: 'desc'})), ['F10', 'F2', 'S10.jpg', 'S2.pdf', 'memo.docx']);
  assert.deepEqual(names(sortEntries(entries, {key: 'size', dir: 'asc'})), ['F10', 'F2', 'S10.jpg', 'memo.docx', 'S2.pdf'], 'フォルダは件数・ファイルは数で');
  assert.deepEqual(names(sortEntries(entries, {key: 'size', dir: 'desc'})), ['F2', 'F10', 'S2.pdf', 'memo.docx', 'S10.jpg']);
  assert.deepEqual(names(sortEntries(entries, {key: 'date', dir: 'desc'})), ['F2', 'F10', 'memo.docx', 'S10.jpg', 'S2.pdf']);
  assert.deepEqual(names(sortEntries(entries, {key: 'type', dir: 'asc'})), ['F2', 'F10', 'S10.jpg', 'S2.pdf', 'memo.docx'], '画像・PDF・文書の順');
  assert.deepEqual(names(entries), ['F10', 'F2', 'S10.jpg', 'S2.pdf', 'memo.docx'], '元の並びを書き換えない');
  assert.deepEqual(nextSort({key: 'name', dir: 'asc'}, 'name'), {key: 'name', dir: 'desc'});
  assert.deepEqual(nextSort({key: 'name', dir: 'desc'}, 'name'), {key: 'name', dir: 'asc'});
  assert.deepEqual(nextSort({key: 'name', dir: 'desc'}, 'size'), {key: 'size', dir: 'asc'});
  assert.deepEqual(nextSort({key: 'name', dir: 'asc'}, 'links'), {key: 'name', dir: 'asc'}, '並べ替えない列は今のまま');
});

test('サムネイルは10MB以下の画像だけ。超える画像・画像以外・大きさの分からないものは種類の札', () => {
  const item = (fileName, byteLength, kind = 'other') => ({id: 7, fileName, byteLength, kind});
  assert.equal(THUMBNAIL_MAX_BYTES, 10 * 1024 * 1024);
  assert.equal(thumbnailSrc(item('架空.JPG', THUMBNAIL_MAX_BYTES)), '/api/source-documents/7/content');
  assert.equal(canThumbnail(item('架空.jpg', THUMBNAIL_MAX_BYTES + 1)), false);
  for (const name of ['a.jpeg', 'a.png', 'a.gif', 'a.webp']) assert.equal(canThumbnail(item(name, 100)), true, name);
  assert.equal(canThumbnail(item('撮影.heic', 100, 'image')), true, '種類が画像なら拡張子に依らない');
  assert.equal(canThumbnail(item('台本.pdf', 100)), false);
  assert.equal(canThumbnail(item('jpg', 100)), false, '拡張子でない名前は画像としない');
  assert.equal(canThumbnail(item('a.png', undefined)), false);
  assert.equal(thumbnailSrc(item('台本.pdf', 100)), null);
  for (const name of ['架空の図.svg', '架空の図.SVGZ']) assert.equal(thumbnailSrc(item(name, 100, 'image')), null, `${name}: 受け口が保存に倒す形式なので、種類が画像でも縮めて出さない`);
});

test('種類の札は拡張子から（大文字・NFC を揃える）、分からなければ原本の種類、それも無ければ「他」', () => {
  assert.equal(extensionOf('架空.PDF'), 'pdf');
  assert.equal(extensionOf('.gitignore'), '');
  assert.equal(fileTypeOf({fileName: '架空.PDF'}), 'PDF');
  assert.equal(fileTypeOf({fileName: '予算.xlsx'}), '表');
  assert.equal(fileTypeOf({fileName: '企画.pptx'}), 'スライド');
  assert.equal(fileTypeOf({fileName: 'メモ.docx'}), '文書');
  assert.equal(fileTypeOf({fileName: '素材', kind: 'media'}), '映像');
  assert.equal(fileTypeOf({fileName: '素材.bin', kind: 'other'}), '他');
});

test('＋原本の置く先の初めの値は、選んだ原本の場所、無ければ開いているフォルダ。current の外と場所なしは使わない', () => {
  const tree = buildSourceTree([file(1, 'current/ORG/F03/カ\u3099/a.pdf', 'a.pdf'), file(2, 'archive/x/b.pdf', 'b.pdf'), file(3, null, 'c.pdf')]);
  const work = folderTrail(tree, folderOfDocument(tree, 1)).at(-1);
  const folders = uploadFolders([{location: 'current/ORG/F03/ガ/a.pdf'}, {location: 'current/ORG/F01/z.pdf'}]);
  assert.equal(defaultUploadFolder(folders, addTargetLocation(null, work)), 'current/ORG/F03/ガ');
  assert.equal(defaultUploadFolder(folders, addTargetLocation('current/ORG/F01/z.pdf', work)), 'current/ORG/F01', '選んだ原本が先');
  assert.equal(addTargetLocation(null, folderTrail(tree, folderOfDocument(tree, 2)).at(-1)), null);
  assert.equal(addTargetLocation(null, folderTrail(tree, 'unlocated').at(-1)), null);
  assert.equal(addTargetLocation(null, undefined), null);
});
