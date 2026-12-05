// 直した版を置く（会社ルートの plans/2026-11-22-source-viewer.md の手順4b）の、画面とサーバーで同じに使う決まり。データは架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {revisionStamp, revisionKey, revisionMismatch, revisionProblem, revisionRequestPath, revisionLinks, versionsOf, isSuperseded, REVISION_KEY_MAX, REVISION_NAME_MAX, revisionBlocker, dropProblem, requestGenerations, versionInPlace, latestVersionId}
  from '../src/source-documents/source-revision-model.mjs';
import {buildSourceTree, folderEntries, sourceTreeItems, previousLinkNote, previousLinkTag} from '../src/source-documents/source-tree-model.mjs';
import {MAX_UPLOAD_BYTES, uploadFolders} from '../src/source-documents/source-upload-model.mjs';
import {parseManifest} from '../src/source-documents/r2-manifest.mjs';
import {businessDataKeyAllowed} from '../src/source-documents/source-content.mjs';

// 置くキーが、目録の取り込み（同期のたびに流れる）でも断られないこと
function assertManifestAccepts(key) {
  const rows = parseManifest(['key\tsize\tsha256\tuploaded_at', `${key}\t10\t${'a'.repeat(64)}\t2026-11-23T06:30:00Z`].join('\n'));
  assert.deepEqual(rows.rejected, [], key);
  assert.equal(rows.length, 1);
  assert.equal(businessDataKeyAllowed(key), true);
}

const FOLDER = 'current/ORG/F02_架空作品/F02-03_予算';
// 日本時間 2026-11-23 15:30:00
const NOW = new Date('2026-11-23T06:30:00Z');

test('FR-CORE-DATA-071 新しい版のキーは、前の版と同じフォルダに、名前の拡張子の前へ日本時間の日時を足す', () => {
  assert.equal(revisionStamp(NOW), '20261123-153000');
  assert.equal(revisionStamp(new Date('2026-12-31T15:00:00Z')), '20270101-000000', '日付は日本時間で繰り上がる');
  assert.equal(revisionKey({location: `${FOLDER}/予算書.xlsx`, now: NOW}), `${FOLDER}/予算書_20261123-153000.xlsx`);
  // 前の版自身が直した版なら、前の版のキーの日時を重ねず、1つだけにする
  assert.equal(revisionKey({location: `${FOLDER}/予算書_20261123-153000.xlsx`, previousIsRevision: true, now: new Date('2026-11-24T01:02:03Z')}), `${FOLDER}/予算書_20261124-100203.xlsx`);
  // 版ではない原本の名前がたまたま日時で終わっていても、元の日付は消さずに足す
  assert.equal(revisionKey({location: `${FOLDER}/撮影_20261101-090000.jpg`, now: NOW}), `${FOLDER}/撮影_20261101-090000_20261123-153000.jpg`);
  // 拡張子なし・大文字の拡張子・点で始まる名前・点が2つ
  assert.equal(revisionKey({location: `${FOLDER}/README`, now: NOW}), `${FOLDER}/README_20261123-153000`);
  assert.equal(revisionKey({location: `${FOLDER}/架空の香盤.XLSX`, now: NOW}), `${FOLDER}/架空の香盤_20261123-153000.XLSX`, '拡張子の大文字はそのまま');
  assert.equal(revisionKey({location: `${FOLDER}/.架空メモ`, now: NOW}), `${FOLDER}/.架空メモ_20261123-153000`, '先頭の点は拡張子にしない');
  assert.equal(revisionKey({location: `${FOLDER}/架空.tar.gz`, now: NOW}), `${FOLDER}/架空.tar_20261123-153000.gz`);
  // 置き場の外・場所の無い原本は作らない
  assert.equal(revisionKey({location: null, now: NOW}), null);
  assert.equal(revisionKey({location: 'archive/ORG/予算書.xlsx', now: NOW}), null);
  assert.equal(revisionKey({location: 'current/予算書.xlsx', now: NOW}), 'current/予算書_20261123-153000.xlsx');
});

test('FR-CORE-DATA-071 日時を足すとキー500字・名前240字を超えるときは名前の幹を縮めて収め、目録の取り込みでも断られない。縮めても入らなければ作らない', () => {
  assert.equal(REVISION_KEY_MAX, 500);
  assert.equal(REVISION_NAME_MAX, 240);
  const head = `${FOLDER}/`;
  // 名前がちょうど240字（目録が通す最大）: 日時を足しても名前は240字ちょうど
  const name240 = `${'あ'.repeat(235)}.xlsx`;
  assert.equal(name240.length, 240);
  const key240 = revisionKey({location: `${head}${name240}`, now: NOW});
  const base240 = key240.slice(head.length);
  assert.equal(base240.length, 240);
  assert.equal(base240, `${'あ'.repeat(219)}_20261123-153000.xlsx`);
  assertManifestAccepts(key240);
  // 日時を足してちょうど240字になる名前は縮めない。1字長いと1字縮める
  const fits = `${'い'.repeat(240 - 16 - 5)}.xlsx`;
  assert.equal(revisionKey({location: `${head}${fits}`, now: NOW}), `${head}${fits.replace('.xlsx', '_20261123-153000.xlsx')}`);
  const over = `${'い'.repeat(240 - 16 - 5 + 1)}.xlsx`;
  assert.equal(revisionKey({location: `${head}${over}`, now: NOW}).slice(head.length).length, 240);
  // 元のキーがちょうど500字（深いフォルダ＋短めの名前）: キーも500字に縮め、名前も240字以内
  const deep = `${head}${'深'.repeat(500 - head.length - 1 - 100)}`;
  const original = `${deep}/${'う'.repeat(95)}.xlsx`;
  assert.equal(original.length, 500);
  const key500 = revisionKey({location: original, now: NOW});
  assert.equal(key500.length, 500);
  assert.ok(key500.startsWith(`${deep}/う`) && key500.endsWith('_20261123-153000.xlsx'));
  assertManifestAccepts(key500);
  // サロゲートの対（絵文字）の途中で切らない
  const cut = revisionKey({location: `${head}${'😀'.repeat(118)}.xlsx`, now: NOW});
  const cutBase = cut.slice(head.length);
  assert.ok(cutBase.length <= 240);
  assert.equal(/[\ud800-\udbff](?![\udc00-\udfff])/.test(cut), false, '上位サロゲートだけが残らない');
  assertManifestAccepts(cut);
  // フォルダだけで500字近く、名前の幹を1字も残せない
  assert.equal(revisionKey({location: `current/${'う'.repeat(480)}/予算書.xlsx`, now: NOW}), null);
});

test('FR-CORE-DATA-071 落としたファイルの名前・種類（拡張子）が元の原本と違うかを見る。大文字小文字と NFD は同じとみる', () => {
  assert.equal(revisionMismatch('予算書.xlsx', '予算書.xlsx'), null);
  assert.equal(revisionMismatch('予算書.xlsx', '予算書.XLSX'), null, '拡張子の大文字小文字は同じ種類・同じ名前');
  assert.equal(revisionMismatch('ガ.pdf', 'ガ.pdf'), null, 'Mac の NFD は NFC に寄せて比べる');
  assert.deepEqual(revisionMismatch('予算書.xlsx', '予算書 (1).xlsx'), {differentName: true, differentType: false, from: 'xlsx', to: 'xlsx'});
  assert.deepEqual(revisionMismatch('予算書.xlsx', '予算書.docx'), {differentName: false, differentType: true, from: 'xlsx', to: 'docx'});
  assert.deepEqual(revisionMismatch('予算書.xlsx', '別の書類.pdf'), {differentName: true, differentType: true, from: 'xlsx', to: 'pdf'});
  assert.deepEqual(revisionMismatch('README', 'README.txt'), {differentName: false, differentType: true, from: '', to: 'txt'});
});

test('FR-CORE-DATA-071 送る前に画面で分かる誤り: 0バイト・上限ちょうどと超え・前の版と同じ中身', () => {
  assert.equal(revisionProblem({size: 0}), '中身が空です');
  assert.equal(revisionProblem({size: 1}), null);
  assert.equal(revisionProblem({size: MAX_UPLOAD_BYTES}), null, '上限ちょうどは送れる');
  assert.match(revisionProblem({size: MAX_UPLOAD_BYTES + 1}), /95MB まで/);
  assert.equal(revisionProblem({size: 10, sha256: 'a'.repeat(64), previousSha256: 'a'.repeat(64)}), '直していません（前の版と同じ中身です）');
  assert.equal(revisionProblem({size: 10, sha256: 'a'.repeat(64), previousSha256: 'b'.repeat(64)}), null);
  assert.equal(revisionRequestPath({replaces: 12, mediaType: 'application/vnd.ms-excel'}), '/source-documents/upload?replaces=12&type=application%2Fvnd.ms-excel');
  assert.equal(revisionRequestPath({replaces: 12, mediaType: ''}), '/source-documents/upload?replaces=12');
});

// 版が3つ（1 → 5 → 9）と、版の無い原本（3）
const ROWS = [{previous_id: 5, document_id: 9}, {previous_id: 1, document_id: 5}];
const doc = (id, name, location) => ({id, file_name: name, external_location: location, sha256: String(id).repeat(64).slice(0, 64), byte_length: id * 10, kind: 'budget', received_on: `2026-11-0${id % 9 + 1}`});
const DOCS = [doc(1, '予算書.xlsx', `${FOLDER}/予算書.xlsx`), doc(3, '架空の見積.pdf', `${FOLDER}/架空の見積.pdf`),
  doc(5, '予算書.xlsx', `${FOLDER}/予算書_20261123-153000.xlsx`), doc(9, '予算書.xlsx', `${FOLDER}/予算書_20261124-100203.xlsx`)];

test('FR-CORE-DATA-071 版の結びから前の版・新しい版を引き、版が3つでも1つずつ辿れる', () => {
  const links = revisionLinks(ROWS);
  assert.deepEqual(links.get(1), {previousId: null, nextId: 5});
  assert.deepEqual(links.get(5), {previousId: 1, nextId: 9});
  assert.deepEqual(links.get(9), {previousId: 5, nextId: null});
  assert.equal(links.get(3), undefined);
  const items = sourceTreeItems(DOCS, [], ROWS);
  assert.deepEqual(items.map((i) => [i.id, i.previousId, i.nextId]), [[1, null, 5], [3, null, null], [5, 1, 9], [9, 5, null]]);
  assert.deepEqual(versionsOf(items, 9), {chain: [1, 5, 9], index: 2, total: 3, previousId: 5, nextId: null, latestId: 9});
  assert.deepEqual(versionsOf(items, 5), {chain: [1, 5, 9], index: 1, total: 3, previousId: 1, nextId: 9, latestId: 9});
  assert.deepEqual(versionsOf(items, 1), {chain: [1, 5, 9], index: 0, total: 3, previousId: null, nextId: 5, latestId: 9});
  // 版が1つ
  assert.deepEqual(versionsOf(items, 3), {chain: [3], index: 0, total: 1, previousId: null, nextId: null, latestId: 3});
  assert.equal(versionsOf(items, 404), null);
  assert.deepEqual([1, 3, 5, 9].map((id) => isSuperseded(items.find((i) => i.id === id))), [true, false, true, false]);
  // 壊れた結び（輪）でも止まる
  const loop = sourceTreeItems([doc(1, 'a.xlsx', `${FOLDER}/a.xlsx`), doc(2, 'a.xlsx', `${FOLDER}/a_x.xlsx`)], [], [{previous_id: 1, document_id: 2}, {previous_id: 2, document_id: 1}]);
  assert.equal(versionsOf(loop, 1).chain.length <= 2, true);
});

test('FR-CORE-DATA-071 置き場の木・一覧・格子には最新の版だけを出す。置く先のフォルダは変わらない', () => {
  const items = sourceTreeItems(DOCS, [], ROWS);
  const tree = buildSourceTree(items);
  const folderId = `folder:${JSON.stringify(FOLDER.replace('current/', '').split('/'))}`;
  const entries = folderEntries(tree, folderId);
  assert.deepEqual(entries.map((e) => e.document.id).sort((a, b) => a - b), [3, 9], '置き換えられた版（1・5）は並ばない');
  assert.equal(tree[0].count, 2, 'フォルダの件数も最新の版だけ');
  assert.deepEqual(uploadFolders(items).map((f) => f.value), ['current/ORG', 'current/ORG/F02_架空作品', FOLDER]);
  // 版の結びが無ければ今までどおり
  assert.equal(folderEntries(buildSourceTree(sourceTreeItems(DOCS, [])), folderId).length, 4);
});

test('FR-CORE-DATA-071 落としたファイルを受け取れないときの理由: 権限・置き換えられた版・置き場の外・2つ以上', () => {
  const ok = {canRevise: true, superseded: false, location: `${FOLDER}/予算書.xlsx`};
  assert.equal(revisionBlocker(ok), null);
  assert.equal(revisionBlocker({...ok, canRevise: false}), '直した版を置く権限がありません');
  assert.equal(revisionBlocker({...ok, superseded: true}), '新しい版があります。新しい版を開いて置いてください');
  assert.equal(revisionBlocker({...ok, location: null}), '直した版を置けるのは、置き場（R2）の原本だけです');
  assert.equal(revisionBlocker({...ok, location: 'archive/a.xlsx'}), '直した版を置けるのは、置き場（R2）の原本だけです');
  assert.equal(dropProblem(1), null);
  assert.equal(dropProblem(2), '1つだけ置けます');
  assert.equal(dropProblem(0), null);
});

test('FR-CORE-DATA-071 一覧の読み直しは最後に始めたものの応答だけを採り、後から届いた古い応答で上書きしない', () => {
  const generations = requestGenerations();
  const first = generations.start();
  const second = generations.start();
  assert.equal(generations.isLatest(first), false, '古い読み直しの応答は捨てる');
  assert.equal(generations.isLatest(second), true);
  const third = generations.start();
  assert.equal(generations.isLatest(second), false);
  assert.equal(generations.isLatest(third), true);
  // 別の画面の世代とは混ざらない
  const other = requestGenerations();
  assert.equal(other.isLatest(third), false);
  assert.equal(other.isLatest(other.start()), true);
});

// 版1 → 版2 → 版3（id 1 → 5 → 9）と版の無い原本（3）。結び付きは許可申請の表に、版ごとに変えて置く
const permitLink = (documentId, n = 1) => ({document_id: documentId, target_id: 100 + documentId, name: `架空の申請${documentId}`, n, work_id: null});
const chainItems = (linkRows) => sourceTreeItems(DOCS, [{table: 'permit_application_documents', pageId: '許可申請', rows: linkRows}], ROWS);
const linkView = (items, id) => {
  const item = items.find((i) => i.id === id);
  return {linkedCount: item.linkedCount, unlinked: item.unlinked, ownLinkedCount: item.ownLinkedCount, previous: item.previousLinks.map((p) => [p.version, p.documentId, p.count])};
};

test('FR-CORE-DATA-072 最新の版の結び付きは、鎖の前の版の結び付きを合算して数え、前の版の分は版の番号つきで分ける', () => {
  // 版1だけに結んである（直す前に結んだ記録が古い版を指したまま）
  assert.deepEqual(linkView(chainItems([permitLink(1)]), 9), {linkedCount: 1, unlinked: false, ownLinkedCount: 0, previous: [[1, 1, 1]]});
  // 版2だけ
  assert.deepEqual(linkView(chainItems([permitLink(5, 2)]), 9), {linkedCount: 2, unlinked: false, ownLinkedCount: 0, previous: [[2, 5, 2]]});
  // 最新だけ
  assert.deepEqual(linkView(chainItems([permitLink(9)]), 9), {linkedCount: 1, unlinked: false, ownLinkedCount: 1, previous: []});
  // どれにも結ばれていない
  assert.deepEqual(linkView(chainItems([]), 9), {linkedCount: 0, unlinked: true, ownLinkedCount: 0, previous: []});
  // 複数の版と最新の両方: 件数を足し、前の版の分があることが分かる
  assert.deepEqual(linkView(chainItems([permitLink(1), permitLink(5, 2), permitLink(9)]), 9), {linkedCount: 4, unlinked: false, ownLinkedCount: 1, previous: [[1, 1, 1], [2, 5, 2]]});
  // 版の無い原本は今までどおり
  assert.deepEqual(linkView(chainItems([permitLink(3)]), 3), {linkedCount: 1, unlinked: false, ownLinkedCount: 1, previous: []});
  assert.deepEqual(linkView(chainItems([]), 3), {linkedCount: 0, unlinked: true, ownLinkedCount: 0, previous: []});
  // 版の番号と、添える1行
  const many = chainItems([permitLink(1), permitLink(5, 2), permitLink(9)]);
  assert.deepEqual([1, 5, 9, 3].map((id) => many.find((i) => i.id === id).version), [1, 2, 3, 1]);
  assert.equal(previousLinkNote(many.find((i) => i.id === 9)), '前の版（版1・版2）に結んである');
  assert.equal(previousLinkNote(chainItems([permitLink(1)]).find((i) => i.id === 9)), '前の版（版1）に結んである');
  assert.equal(previousLinkNote(chainItems([permitLink(9)]).find((i) => i.id === 9)), null);
  // 前の版の結び付きの中身（どの申請か）も持つ
  assert.equal(chainItems([permitLink(1)]).find((i) => i.id === 9).previousLinks[0].links[0].targets[0].name, '架空の申請1');
});

test('FR-CORE-DATA-072 直しただけではフォルダの「未」の数が増えない', () => {
  const folderId = `folder:${JSON.stringify(FOLDER.replace('current/', '').split('/'))}`;
  const unlinked = (items) => buildSourceTree(items).length && folderEntries(buildSourceTree(items), null)[0].unlinkedCount;
  // 版1だけが申請に結ばれ、版の無い原本（3）は結ばれていない: 版を重ねても未は1（原本3の分）のまま
  const before = sourceTreeItems([DOCS[0], DOCS[1]], [{table: 'permit_application_documents', pageId: '許可申請', rows: [permitLink(1)]}], []);
  const after = chainItems([permitLink(1)]);
  assert.equal(unlinked(before), 1);
  assert.equal(unlinked(after), 1);
  const entries = folderEntries(buildSourceTree(after), folderId);
  assert.deepEqual(entries.map((e) => [e.document.id, e.document.unlinked]).sort((a, b) => a[0] - b[0]), [[3, true], [9, false]]);
});

test('FR-CORE-DATA-072 保留中の移動は、最後に採った読み直しの結果で実行する（古い応答の移動を捨てない）', () => {
  const generations = requestGenerations();
  const moved = [];
  const a = generations.start((items) => moved.push(['A', items]));
  const b = generations.start(null); // 一覧だけの読み直し
  assert.equal(generations.settle(a), null, '古い応答は一覧に採らない');
  assert.deepEqual(moved, []);
  const thens = generations.settle(b);
  thens.forEach((then) => then('一覧B'));
  assert.deepEqual(moved, [['A', '一覧B']], 'A の移動は B の結果で実行する');
  // 一度実行した移動は次の読み直しで繰り返さない
  const c = generations.start();
  assert.deepEqual(generations.settle(c), []);
  // 最新の読み直しが失敗したら、保留中の移動は次に採る結果まで残る
  const d = generations.start((items) => moved.push(['D', items]));
  generations.fail(d);
  const e = generations.start();
  generations.settle(e).forEach((then) => then('一覧E'));
  assert.deepEqual(moved.at(-1), ['D', '一覧E']);
});

test('FR-CORE-DATA-072 同じ業務の記録が複数の版に結ばれていても1件と数え、添え書きは新しいほうの版を出す', () => {
  const same = (documentId) => ({document_id: documentId, target_id: 777, name: '架空の申請（同じ記録）', n: 1, work_id: null});
  // 同じ申請が版1と版2の両方に結ばれている
  const both = chainItems([same(1), same(5)]);
  assert.deepEqual(linkView(both, 9), {linkedCount: 1, unlinked: false, ownLinkedCount: 0, previous: [[2, 5, 1]]});
  assert.equal(previousLinkNote(both.find((i) => i.id === 9)), '前の版（版2）に結んである');
  // 最新の版にも同じ記録が結ばれていれば、前の版の分は数えない
  assert.deepEqual(linkView(chainItems([same(1), same(9)]), 9), {linkedCount: 1, unlinked: false, ownLinkedCount: 1, previous: []});
  // 別の種類（表）の同じ id は別の記録
  const otherTable = sourceTreeItems(DOCS, [
    {table: 'permit_application_documents', pageId: '許可申請', rows: [same(1)]},
    {table: 'planning_documents', pageId: '企画', rows: [same(5)]},
  ], ROWS);
  assert.deepEqual(linkView(otherTable, 9), {linkedCount: 2, unlinked: false, ownLinkedCount: 0, previous: [[1, 1, 1], [2, 5, 1]]});
});

test('FR-CORE-DATA-072 一覧の結び付きの列に出す短い札は「前の版N」で、全文は title に置く', () => {
  assert.equal(previousLinkTag(chainItems([permitLink(1)]).find((i) => i.id === 9)), '前の版1');
  assert.equal(previousLinkTag(chainItems([permitLink(1), permitLink(5)]).find((i) => i.id === 9)), '前の版1・2');
  assert.equal(previousLinkTag(chainItems([permitLink(9)]).find((i) => i.id === 9)), null);
});

test('FR-CORE-DATA-071 置き場の外の判定は、場所の代わりに external（置き場の原本か）でも渡せる（許可申請から開いた原本）', () => {
  assert.equal(revisionBlocker({canRevise: true, superseded: false, external: true}), null);
  assert.equal(revisionBlocker({canRevise: true, superseded: false, external: false}), '直した版を置けるのは、置き場（R2）の原本だけです');
  assert.equal(revisionBlocker({canRevise: true, superseded: true, external: true}), '新しい版があります。新しい版を開いて置いてください');
  assert.equal(revisionBlocker({canRevise: false, external: true}), '直した版を置く権限がありません');
});

test('FR-CORE-DATA-071 古い版を見る画面で開くと、フォルダの並びの最新の版の位置に古い版を置く（n / N と前後は最新の版と同じ）', () => {
  const files = [{id: 3, fileName: '架空の見積.pdf'}, {id: 9, fileName: '予算書.xlsx'}, {id: 12, fileName: '架空の台本.pdf'}];
  const old = {id: 1, fileName: '予算書.xlsx'};
  assert.deepEqual(versionInPlace(files, old, 9).map((f) => f.id), [3, 1, 12]);
  assert.equal(versionInPlace(files, files[1], 9), files, '最新の版を開くときは並びをそのまま返す');
  assert.deepEqual(versionInPlace(files, old, null), files, '版の無い原本');
  assert.deepEqual(versionInPlace(files, old, 404).map((f) => f.id), [1], '最新の版が並びに無ければ、その1通だけで開く');
  assert.deepEqual(versionInPlace([], old, 9).map((f) => f.id), [1]);
});

test('FR-CORE-DATA-071 版の結びの行から最新の版の id を引く（最新の版自身と版の無い原本は自分。輪でも止まる）', () => {
  assert.equal(latestVersionId(ROWS, 1), 9);
  assert.equal(latestVersionId(ROWS, 5), 9);
  assert.equal(latestVersionId(ROWS, 9), 9);
  assert.equal(latestVersionId(ROWS, 3), 3);
  assert.equal(latestVersionId([], 3), 3);
  assert.ok([1, 2].includes(latestVersionId([{previous_id: 1, document_id: 2}, {previous_id: 2, document_id: 1}], 1)));
});
