// 見る画面の理屈（src/source-documents/source-viewer-model.mjs）。期待は会社ルートの plans/2026-11-22-source-viewer.md の手順4 と判断6:
// 画像・PDF・Excel（xlsx・xlsm。手順5）・Word（docx・docm。手順6）・PowerPoint（pptx・pptm。手順6b）だけを画面の中で描き、HTML・SVG は描かない。
// 50MB（Excel・Word・PowerPoint も同じ）を超えるものは読まない。
// 前へ・次へは同じフォルダのファイルを今の並べ方で、端で止まる。Excel を開いている間は ← → がセルの移動になる。Word は ← → がファイル、＋ − が紙の拡大。
// PowerPoint は ← → がスライドの前後（端でもファイルへは移らない）、＋ − がスライドの拡大。
// 名前・場所はすべて架空。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VIEWER_MAX_BYTES, VIEW_TYPES, viewerPlan, viewerMaxBytes, overViewerLimit, viewerFiles, viewerPosition, viewerContentPath, viewerDownloadHref,
  itemContentPath, itemDownloadHref, itemStreamHref, viewerStreams, ZOOM_STEPS, zoomStep, zoomLabel, rotateStep, fitScale, pageStep, viewerKeyAction,
  viewerItemOf, pdfOpenOptions, pdfAnnotationMode, pdfRenderScale, PDF_CANVAS_MAX_PX, copyAbsentReason,
} from '../src/source-documents/source-viewer-model.mjs';
import {buildSourceTree, folderEntries, folderOfDocument, sortEntries} from '../src/source-documents/source-tree-model.mjs';
import {XLSX_VIEW_LIMITS} from '../src/source-documents/xlsx-view-model.mjs';
import {DOCX_VIEW_LIMITS} from '../src/source-documents/docx-view-model.mjs';
import {PPTX_VIEW_LIMITS} from '../src/source-documents/pptx-view-model.mjs';

const item = (fileName, over = {}) => ({id: 1, fileName, byteLength: 1000, ...over});

test('画像（jpg・jpeg・png・gif・webp）と PDF だけを画面の中で描き、Blob にする種類は拡張子から決める', () => {
  assert.deepEqual(viewerPlan(item('架空_現場.JPG')), {mode: 'image', reason: null, mediaType: 'image/jpeg'});
  assert.equal(viewerPlan(item('a.jpeg')).mediaType, 'image/jpeg');
  assert.equal(viewerPlan(item('a.png')).mediaType, 'image/png');
  assert.equal(viewerPlan(item('a.gif')).mediaType, 'image/gif');
  assert.equal(viewerPlan(item('a.webp')).mediaType, 'image/webp');
  assert.deepEqual(viewerPlan(item('架空_申請書.pdf')), {mode: 'pdf', reason: null, mediaType: 'application/pdf'});
  // 受け口が application/octet-stream で返す原本（media_type が無い）も、拡張子の種類で描く
  assert.deepEqual(viewerPlan(item('架空_略図.png', {mediaType: 'application/octet-stream'})), {mode: 'image', reason: null, mediaType: 'image/png'});
  assert.deepEqual(Object.keys(VIEW_TYPES), ['image', 'pdf', 'xlsx', 'docx', 'pptx', 'video']);
});

test('Excel は xlsx と xlsm（マクロは読まずシートだけ）を画面の中で描き、古い xls と csv は「アプリで開く」のまま', () => {
  assert.deepEqual(viewerPlan(item('架空_予算書.xlsx')), {mode: 'xlsx', reason: null, mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  assert.equal(viewerPlan(item('架空_予算書.XLSM')).mode, 'xlsx');
  assert.equal(viewerPlan(item('架空_表.xlsx', {mediaType: 'application/octet-stream'})).mode, 'xlsx');
  for (const name of ['架空.xls', '架空.csv', '架空.xltx']) assert.deepEqual(viewerPlan(item(name)), {mode: 'app', reason: 'type', mediaType: null}, name);
  // Excel も共通の 50MB まで。見る画面の読み（XLSX_VIEW_LIMITS.maxBytes）と同じ数で、画面の文言もこの数から作る
  assert.equal(viewerMaxBytes(item('a.xlsx')), 50 * 1024 * 1024);
  assert.equal(viewerMaxBytes(item('a.xlsx')), XLSX_VIEW_LIMITS.maxBytes, '見る画面の上限と Excel の読みの上限が食い違わない');
  assert.equal(viewerMaxBytes(item('a.pdf')), VIEWER_MAX_BYTES);
  assert.equal(viewerPlan(item('a.xlsx', {byteLength: 50 * 1024 * 1024})).mode, 'xlsx');
  assert.deepEqual(viewerPlan(item('a.xlsx', {byteLength: 50 * 1024 * 1024 + 1})), {mode: 'app', reason: 'size', mediaType: VIEW_TYPES.xlsx.xlsx});
  assert.equal(viewerPlan(item('a.xlsx', {byteLength: 20 * 1024 * 1024 + 1})).mode, 'xlsx', '前の 20MB を超えても描く');
});

test('Word は docx と docm（マクロは読まず本文だけ）を画面の中で描き、古い doc・ひな形の dotx・rtf は「アプリで開く」のまま', () => {
  assert.deepEqual(viewerPlan(item('架空_申請書.docx')), {mode: 'docx', reason: null, mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
  assert.deepEqual(viewerPlan(item('架空_申請書.DOCM')), {mode: 'docx', reason: null, mediaType: 'application/vnd.ms-word.document.macroEnabled.12'});
  assert.equal(viewerPlan(item('架空_文書.docx', {mediaType: 'application/octet-stream'})).mode, 'docx');
  for (const name of ['架空.doc', '架空.dotx', '架空.rtf', '架空.dotm']) assert.deepEqual(viewerPlan(item(name)), {mode: 'app', reason: 'type', mediaType: null}, name);
  assert.equal(viewerMaxBytes(item('a.docx')), DOCX_VIEW_LIMITS.maxBytes, '見る画面の上限と Word の読みの上限が食い違わない');
  assert.equal(viewerPlan(item('a.docx', {byteLength: 50 * 1024 * 1024})).mode, 'docx');
  assert.deepEqual(viewerPlan(item('a.docx', {byteLength: 50 * 1024 * 1024 + 1})), {mode: 'app', reason: 'size', mediaType: VIEW_TYPES.docx.docx});
  assert.equal(viewerPlan(item('架空_申請書.docx', {mediaType: 'text/html'})).reason, 'unsafe', '記録の種類が HTML なら描かない');
});

test('PowerPoint は pptx と pptm（マクロは読まずスライドだけ）を画面の中で描き、古い ppt・スライドショーの ppsx・ひな形の potx は「アプリで開く」のまま', () => {
  assert.deepEqual(viewerPlan(item('架空_配給計画.pptx')), {mode: 'pptx', reason: null, mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'});
  assert.deepEqual(viewerPlan(item('架空_配給計画.PPTM')), {mode: 'pptx', reason: null, mediaType: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12'});
  assert.equal(viewerPlan(item('架空_配給計画.pptx', {mediaType: 'application/octet-stream'})).mode, 'pptx');
  for (const name of ['架空.ppt', '架空.ppsx', '架空.potx', '架空.key']) assert.deepEqual(viewerPlan(item(name)), {mode: 'app', reason: 'type', mediaType: null}, name);
  assert.equal(viewerMaxBytes(item('a.pptx')), PPTX_VIEW_LIMITS.maxBytes, '見る画面の上限と PowerPoint の読みの上限が食い違わない');
  assert.equal(viewerPlan(item('a.pptx', {byteLength: 50 * 1024 * 1024})).mode, 'pptx');
  assert.deepEqual(viewerPlan(item('a.pptx', {byteLength: 50 * 1024 * 1024 + 1})), {mode: 'app', reason: 'size', mediaType: VIEW_TYPES.pptx.pptx});
  assert.equal(viewerPlan(item('架空_配給計画.pptx', {mediaType: 'image/svg+xml'})).reason, 'unsafe', '記録の種類が SVG なら描かない');
});

test('SVG・HTML の原本は、拡張子でも記録の media_type でも描かない側に入る（拡張子が画像でも）', () => {
  for (const name of ['架空.svg', '架空.SVG', '架空.svgz', '架空.html', '架空.htm', '架空.xhtml', '架空.mhtml', '架空.xml', '架空.js']) {
    assert.deepEqual(viewerPlan(item(name)), {mode: 'app', reason: 'unsafe', mediaType: null}, name);
  }
  for (const media of ['image/svg+xml', 'text/html; charset=utf-8', 'application/xhtml+xml', 'text/xml', 'application/rss+xml']) {
    assert.equal(viewerPlan(item('架空_写真.png', {mediaType: media})).reason, 'unsafe', media);
    assert.equal(viewerPlan(item('架空_申請書.pdf', {mediaType: media})).mode, 'app', media);
  }
});

test('描けない種類（古い Excel・古い Word・古い PowerPoint・avi の動画・HEIC・拡張子なし）は「アプリで開く」にする', () => {
  for (const name of ['架空.xls', '架空.doc', '架空.ppt', '架空.avi', '架空.heic', '架空.txt', '拡張子なし', '.png']) {
    assert.deepEqual(viewerPlan(item(name, {kind: 'image'})), {mode: 'app', reason: 'type', mediaType: null}, name);
  }
  assert.equal(viewerPlan(null).mode, 'app');
});

test('50MB ちょうどまでは読み、1バイトでも超えれば読まない。大きさが分からないものも読まない', () => {
  assert.equal(VIEWER_MAX_BYTES, 50 * 1024 * 1024);
  assert.equal(viewerPlan(item('a.pdf', {byteLength: VIEWER_MAX_BYTES})).mode, 'pdf');
  assert.deepEqual(viewerPlan(item('a.pdf', {byteLength: VIEWER_MAX_BYTES + 1})), {mode: 'app', reason: 'size', mediaType: 'application/pdf'});
  assert.equal(viewerPlan(item('a.jpg', {byteLength: VIEWER_MAX_BYTES + 1})).reason, 'size');
  assert.equal(viewerPlan(item('a.jpg', {byteLength: undefined})).reason, 'size');
  assert.equal(viewerPlan(item('a.jpg', {byteLength: -1})).reason, 'size');
  // 描かない種類は大きさより先に断る（大きい SVG を「大きい」とは言わない）
  assert.equal(viewerPlan(item('a.svg', {byteLength: VIEWER_MAX_BYTES + 1})).reason, 'unsafe');
  // 読んだ中身が記録より大きかったときも描かない
  assert.equal(overViewerLimit(VIEWER_MAX_BYTES), false);
  assert.equal(overViewerLimit(VIEWER_MAX_BYTES + 1), true);
  assert.equal(overViewerLimit(undefined), true);
});

test('前へ・次へは同じフォルダのファイルだけを今の並べ方で移り、フォルダを飛ばし、端で止まる', () => {
  const at = (id, name, bytes) => ({id, location: `current/ORG/架空作品/受け取り箱/${name}`, fileName: name, byteLength: bytes, linkedCount: 0});
  const tree = buildSourceTree([
    at(1, 'A01_見積.pdf', 300), at(2, 'B02_写真.jpg', 100), at(3, 'C03_表.xlsx', 200),
    {id: 4, location: 'current/ORG/架空作品/受け取り箱/下の階/D04_略図.png', fileName: 'D04_略図.png', byteLength: 999, linkedCount: 0},
    {id: 5, location: 'current/ORG/架空作品/別のフォルダ/E05.pdf', fileName: 'E05.pdf', byteLength: 50, linkedCount: 0},
  ]);
  const folder = folderOfDocument(tree, 2);
  const byName = viewerFiles(sortEntries(folderEntries(tree, folder), {key: 'name', dir: 'asc'}));
  assert.deepEqual(byName.map((d) => d.id), [1, 2, 3], '下の階のフォルダ（と、その中の原本）・別のフォルダの原本は入らない');
  const bySize = viewerFiles(sortEntries(folderEntries(tree, folder), {key: 'size', dir: 'desc'}));
  assert.deepEqual(bySize.map((d) => d.id), [1, 3, 2], '今の並べ方（大きさの降順）の前後');

  const middle = viewerPosition(bySize, 3);
  assert.deepEqual([middle.index, middle.total, middle.prev.id, middle.next.id], [1, 3, 1, 2]);
  const first = viewerPosition(bySize, 1);
  assert.equal(first.prev, null, '先頭の前は無い（回り込まない）');
  assert.equal(first.next.id, 3);
  const last = viewerPosition(bySize, 2);
  assert.equal(last.next, null, '最後の次は無い');
  assert.equal(viewerPosition(bySize, 4), null, '並びに無い原本は開かない');
  assert.deepEqual(viewerFiles(null), []);
});

test('「アプリで開く」は同じ受け口の download=1（同じ名前のまま落ちる）、中身は同じ受け口から読む', () => {
  assert.equal(viewerDownloadHref(12), '/api/source-documents/12/content?download=1');
  assert.equal(viewerContentPath(12), '/source-documents/12/content');
  assert.equal(viewerDownloadHref('12/../x'), '/api/source-documents/NaN/content?download=1', '数でない ID を道に混ぜない');
});

test('並びの側が別の受け口を指していればそれを使い、指していなければ原本の置き場の受け口を使う', () => {
  assert.equal(itemContentPath({id: 12}), '/source-documents/12/content');
  assert.equal(itemDownloadHref({id: 12}), '/api/source-documents/12/content?download=1');
  const placed = {id: 12, contentPath: '/preprod/works/3/documents/12/content', downloadHref: '/api/preprod/works/3/documents/12/content'};
  assert.equal(itemContentPath(placed), '/preprod/works/3/documents/12/content');
  assert.equal(itemDownloadHref(placed), '/api/preprod/works/3/documents/12/content');
});

test('写真の拡大・縮小は段で動いて端で止まり、回転は90度ずつ4回で元に戻る', () => {
  assert.equal(zoomStep(1, 1), 1.5);
  assert.equal(zoomStep(1, -1), 0.75);
  assert.equal(zoomStep(ZOOM_STEPS.at(-1), 1), ZOOM_STEPS.at(-1));
  assert.equal(zoomStep(ZOOM_STEPS[0], -1), ZOOM_STEPS[0]);
  assert.equal(zoomStep(1.23, 1), 1.5, '段に無い値は 1 から数える');
  assert.deepEqual(ZOOM_STEPS.map(zoomLabel), ['50%', '75%', '100%', '150%', '200%', '300%', '400%'], 'どの段にも表示がある');
  let degrees = 0;
  const seen = [];
  for (let i = 0; i < 4; i += 1) { degrees = rotateStep(degrees); seen.push(degrees); }
  assert.deepEqual(seen, [90, 180, 270, 0]);
});

test('写真は画面に収まる倍率で出し、90度回すと幅と高さを入れ替えて収める。元より大きくはしない', () => {
  assert.equal(fitScale({width: 4000, height: 3000, boxWidth: 800, boxHeight: 800}), 0.2);
  assert.equal(fitScale({width: 4000, height: 3000, rotation: 90, boxWidth: 800, boxHeight: 800}), 0.2);
  assert.equal(fitScale({width: 4000, height: 2000, boxWidth: 1000, boxHeight: 400}), 0.2, '横長は高さで決まる');
  assert.equal(fitScale({width: 4000, height: 2000, rotation: 90, boxWidth: 1000, boxHeight: 400}), 0.1, '回すと幅 2000・高さ 4000 で収める');
  assert.equal(fitScale({width: 100, height: 50, boxWidth: 1000, boxHeight: 1000}), 1);
  assert.equal(fitScale({width: 0, height: 50, boxWidth: 1000, boxHeight: 1000}), 1, '大きさが分からないうちは 1');
});

test('PDF のページは 1〜総ページの間で動く', () => {
  assert.equal(pageStep(1, -1, 3), 1);
  assert.equal(pageStep(1, 1, 3), 2);
  assert.equal(pageStep(3, 1, 3), 3);
  assert.equal(pageStep(2, 1, 0), 1);
});

test('キー: ←→ でファイル、PDF は PageUp・PageDown でページ、写真は＋−で拡大。修飾キーつきは何もしない', () => {
  assert.equal(viewerKeyAction({key: 'ArrowLeft'}, 'image'), 'prev');
  assert.equal(viewerKeyAction({key: 'ArrowRight'}, 'app'), 'next');
  assert.equal(viewerKeyAction({key: 'ArrowRight', ctrlKey: true}, 'image'), null);
  assert.equal(viewerKeyAction({key: 'ArrowLeft', metaKey: true}, 'pdf'), null);
  assert.equal(viewerKeyAction({key: 'PageDown'}, 'pdf'), 'page-next');
  assert.equal(viewerKeyAction({key: 'PageUp'}, 'pdf'), 'page-prev');
  assert.equal(viewerKeyAction({key: 'PageDown'}, 'image'), null);
  assert.equal(viewerKeyAction({key: '+'}, 'image'), 'zoom-in');
  assert.equal(viewerKeyAction({key: '-'}, 'image'), 'zoom-out');
  assert.equal(viewerKeyAction({key: '+'}, 'pdf'), null);
  assert.equal(viewerKeyAction({key: 'Escape'}, 'image'), null, 'Esc は dialog の cancel で閉じる');
});

test('キー: Excel を開いている間は ← → ↑ ↓ がセルの移動（前後のファイルへは移らない）。Ctrl+C・⌘C はコピー', () => {
  assert.equal(viewerKeyAction({key: 'ArrowLeft'}, 'xlsx'), 'cell-left');
  assert.equal(viewerKeyAction({key: 'ArrowRight'}, 'xlsx'), 'cell-right');
  assert.equal(viewerKeyAction({key: 'ArrowUp'}, 'xlsx'), 'cell-up');
  assert.equal(viewerKeyAction({key: 'ArrowDown'}, 'xlsx'), 'cell-down');
  assert.equal(viewerKeyAction({key: 'PageDown'}, 'xlsx'), 'cell-page-down');
  assert.equal(viewerKeyAction({key: 'PageUp'}, 'xlsx'), 'cell-page-up');
  assert.equal(viewerKeyAction({key: 'Home'}, 'xlsx'), 'cell-home');
  assert.equal(viewerKeyAction({key: 'c', ctrlKey: true}, 'xlsx'), 'copy');
  assert.equal(viewerKeyAction({key: 'c', metaKey: true}, 'xlsx'), 'copy');
  assert.equal(viewerKeyAction({key: 'ArrowRight', ctrlKey: true}, 'xlsx'), null);
  assert.equal(viewerKeyAction({key: '+'}, 'xlsx'), null);
  assert.equal(viewerKeyAction({key: 'Escape'}, 'xlsx'), null, 'Esc は閉じる（dialog の cancel）');
  // 画像・PDF・描かない種類では今までどおり ← → がファイル、Ctrl+C は何もしない（ブラウザのコピー）
  assert.equal(viewerKeyAction({key: 'ArrowRight'}, 'pdf'), 'next');
  assert.equal(viewerKeyAction({key: 'ArrowLeft'}, 'app'), 'prev');
  assert.equal(viewerKeyAction({key: 'ArrowDown'}, 'image'), null);
  assert.equal(viewerKeyAction({key: 'c', ctrlKey: true}, 'image'), null);
});

test('キー: Word を開いている間は ← → が前後のファイル、＋ − が紙の拡大。↑ ↓・PageUp・PageDown はブラウザのまま（紙の枠を送る）', () => {
  assert.equal(viewerKeyAction({key: 'ArrowLeft'}, 'docx'), 'prev');
  assert.equal(viewerKeyAction({key: 'ArrowRight'}, 'docx'), 'next');
  assert.equal(viewerKeyAction({key: '+'}, 'docx'), 'zoom-in');
  assert.equal(viewerKeyAction({key: '='}, 'docx'), 'zoom-in');
  assert.equal(viewerKeyAction({key: '-'}, 'docx'), 'zoom-out');
  for (const key of ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']) assert.equal(viewerKeyAction({key}, 'docx'), null, key);
  assert.equal(viewerKeyAction({key: 'c', ctrlKey: true}, 'docx'), null, '文字を選んでのコピーはブラウザのまま');
});

test('キー: PowerPoint を開いている間は ← → と PageUp・PageDown がスライドの前後、Home・End が最初と最後、＋ − がスライドの拡大。前後のファイルへは移らない', () => {
  assert.equal(viewerKeyAction({key: 'ArrowLeft'}, 'pptx'), 'slide-prev');
  assert.equal(viewerKeyAction({key: 'ArrowRight'}, 'pptx'), 'slide-next');
  assert.equal(viewerKeyAction({key: 'PageUp'}, 'pptx'), 'slide-prev');
  assert.equal(viewerKeyAction({key: 'PageDown'}, 'pptx'), 'slide-next');
  assert.equal(viewerKeyAction({key: 'Home'}, 'pptx'), 'slide-first');
  assert.equal(viewerKeyAction({key: 'End'}, 'pptx'), 'slide-last');
  assert.equal(viewerKeyAction({key: '+'}, 'pptx'), 'zoom-in');
  assert.equal(viewerKeyAction({key: '='}, 'pptx'), 'zoom-in');
  assert.equal(viewerKeyAction({key: '-'}, 'pptx'), 'zoom-out');
  for (const key of ['ArrowUp', 'ArrowDown', ' ', 'Escape']) assert.equal(viewerKeyAction({key}, 'pptx'), null, key);
  for (const key of ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End']) assert.ok(!['prev', 'next'].includes(viewerKeyAction({key}, 'pptx')), key);
  assert.equal(viewerKeyAction({key: 'ArrowRight', altKey: true}, 'pptx'), null, '修飾キーつきは何もしない');
  assert.equal(viewerKeyAction({key: 'c', ctrlKey: true}, 'pptx'), null, '文字を選んでのコピーはブラウザのまま');
});

test('FR-CORE-DATA-074 動画（mp4・m4v・mov・webm）は中身を読まずに受け口の URL を再生に渡す種類で、上限は他と同じ 50MB。avi・mkv は「アプリで開く」のまま', () => {
  assert.deepEqual(viewerPlan(item('架空_本編.mp4')), {mode: 'video', reason: null, mediaType: 'video/mp4'});
  assert.equal(viewerPlan(item('架空_本編.WEBM')).mediaType, 'video/webm');
  assert.equal(viewerPlan(item('架空_本編.mov')).mediaType, 'video/quicktime');
  assert.equal(viewerPlan(item('架空_本編.m4v')).mode, 'video');
  for (const name of ['架空.avi', '架空.mkv', '架空.mxf']) assert.equal(viewerPlan(item(name)).mode, 'app', name);
  assert.equal(viewerStreams('video'), true);
  for (const mode of ['image', 'pdf', 'xlsx', 'docx', 'pptx', 'app']) assert.equal(viewerStreams(mode), false, mode);
  assert.equal(viewerPlan(item('a.webm', {byteLength: VIEWER_MAX_BYTES})).mode, 'video');
  assert.deepEqual(viewerPlan(item('a.webm', {byteLength: VIEWER_MAX_BYTES + 1})), {mode: 'app', reason: 'size', mediaType: 'video/webm'});
  assert.equal(viewerPlan(item('a.mp4', {mediaType: 'text/html'})).reason, 'unsafe', '記録の種類が HTML なら描かない');
  assert.equal(itemStreamHref({id: 12}), '/api/source-documents/12/content', '再生は attachment にしない同じ受け口');
  assert.equal(itemStreamHref({id: 12, contentPath: '/preprod/works/3/documents/12/content'}), '/api/preprod/works/3/documents/12/content');
});

test('FR-CORE-DATA-078 写しが読める組織の置き場の PowerPoint（pptx）にだけ PDF の写しの受け口を足す。デモ・inline・pptm・ppt・Google のスライドには足さない', () => {
  const pptx = {id: 12, fileName: '架空の配給計画.pptx', location: 'current/ORG/架空の配給計画.pptx', byteLength: 1000};
  assert.equal(viewerItemOf(pptx, {derived: true}).pdfCopyPath, '/source-documents/12/view-pdf');
  assert.equal(itemContentPath(viewerItemOf(pptx, {derived: true})), '/source-documents/12/content', '中身は原本の受け口のまま');
  assert.equal(itemDownloadHref(viewerItemOf(pptx, {derived: true})), '/api/source-documents/12/content?download=1', '「アプリで開く」は原本を落とす');
  assert.equal(viewerItemOf(pptx), pptx, '写しが読めない組織（デモ・置き場につながっていない）はそのまま');
  assert.equal(viewerItemOf(pptx, {derived: false}), pptx);
  for (const other of [{...pptx, location: null}, {...pptx, fileName: '架空.pptm'}, {...pptx, fileName: '架空.ppt'}, {...pptx, fileName: '架空.pdf'}, {...pptx, id: 'x'}]) {
    assert.equal(viewerItemOf(other, {derived: true}).pdfCopyPath, undefined, JSON.stringify(other));
  }
  const slides = viewerItemOf({id: 'g4', gdrive: true, viewAs: 'pptx', fileName: '架空.gslides', location: 'current/ORG/架空.gslides', byteLength: null}, {derived: true});
  assert.deepEqual([slides.pdfCopyPath, slides.contentPath], [undefined, '/source-documents/gdrive/4/copy'], 'Google のスライドは pptx の写しを PowerPoint の画面で描く');
});

// 架空の PDF: 開いたときの JavaScript（OpenAction）、外を指すリンクの注釈、見た目を持つ四角の注釈。本文は四角の塗りだけ（書体を読まない）
function hostilePdf() {
  const content = '0.5 g 50 50 200 200 re f\n';
  const ap = '0 0 1 RG 0 0 100 100 re S\n';
  const objects = [null,
    '<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /JavaScript /JS (app.alert\\(1\\); this.submitForm\\("https://example.invalid/"\\);) >> /Names << /JavaScript << /Names [(x) << /S /JavaScript /JS (app.alert\\(2\\);) >>] >> >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Annots [5 0 R 6 0 R] >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
    '<< /Type /Annot /Subtype /Link /Rect [50 50 250 250] /Border [0 0 1] /A << /S /URI /URI (https://example.invalid/out) >> >>',
    '<< /Type /Annot /Subtype /Square /Rect [300 300 400 400] /C [0 0 1] /AP << /N 7 0 R >> >>',
    `<< /Type /XObject /Subtype /Form /BBox [0 0 100 100] /Length ${ap.length} >>\nstream\n${ap}endstream`,
  ];
  let out = '%PDF-1.7\n';
  const offsets = [];
  for (let i = 1; i < objects.length; i += 1) { offsets[i] = out.length; out += `${i} 0 obj\n${objects[i]}\nendobj\n`; }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, 'latin1'));
}

test('FR-CORE-DATA-078 PowerPoint の PDF の写しは注釈を描かない（リンク・見た目つきの注釈が canvas に出ない）。開く設定にスクリプトの部品は無い', async () => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const options = pdfOpenOptions('/');
  assert.deepEqual(Object.keys(options).sort(), ['cMapPacked', 'cMapUrl', 'enableScripting', 'enableXfa', 'isEvalSupported', 'maxImageSize', 'standardFontDataUrl', 'useWasm', 'wasmUrl']);
  assert.deepEqual([options.enableXfa, options.useWasm, options.cMapUrl], [false, false, '/pdfjs/cmaps/'], 'XFA と WebAssembly を使わず、同じオリジンから読む');
  assert.deepEqual([options.isEvalSupported, options.enableScripting], [false, false], 'eval とスクリプトは版を替えても切ったまま');
  assert.equal(pdfAnnotationMode(true, pdfjs.AnnotationMode), pdfjs.AnnotationMode.DISABLE);
  assert.equal(pdfAnnotationMode(false, pdfjs.AnnotationMode), pdfjs.AnnotationMode.ENABLE, '原本の PDF は今までどおり');
  const {cMapUrl, standardFontDataUrl, wasmUrl, ...local} = options; // eslint-disable-line no-unused-vars // node では同じオリジンが無いので、書体を読まない本文で開く
  const loading = pdfjs.getDocument({data: hostilePdf(), ...local, verbosity: 0});
  const doc = await loading.promise;
  try {
    const page = await doc.getPage(1);
    const annotations = await page.getAnnotations();
    assert.deepEqual(annotations.map((a) => a.subtype).sort(), ['Link', 'Square'], '架空の PDF は注釈を2つ持つ');
    const begins = async (mode) => (await page.getOperatorList({annotationMode: mode})).fnArray.filter((fn) => fn === pdfjs.OPS.beginAnnotation).length;
    assert.ok(await begins(pdfAnnotationMode(false, pdfjs.AnnotationMode)) >= 1, '原本の設定では見た目つきの注釈を描く（試験の PDF が注釈を持つことの確かめ）');
    assert.equal(await begins(pdfAnnotationMode(true, pdfjs.AnnotationMode)), 0, '写しの設定では注釈を1つも描かない');
  } finally {
    await loading.destroy();
  }
});

test('FR-CORE-DATA-078 PDF の1ページを描く canvas は、縦も横も 16384 画素まで（極端に縦長のページで固まらない）。ふつうのページは画面の幅と画素の比のまま', () => {
  assert.equal(PDF_CANVAS_MAX_PX, 16384);
  assert.equal(pdfRenderScale({width: 1100, baseWidth: 612, baseHeight: 792, ratio: 2}), (1100 / 612) * 2, 'A4 に近いページは幅と比のまま');
  const tall = pdfRenderScale({width: 1100, baseWidth: 612, baseHeight: 612 * 100, ratio: 2});
  assert.equal(tall, 16384 / (612 * 100), '縦長は高さで上限に収める');
  assert.ok(612 * 100 * tall <= 16384 && 612 * tall <= 16384);
  const wide = pdfRenderScale({width: 6000, baseWidth: 20, baseHeight: 10, ratio: 3});
  assert.equal(wide, 16384 / 20, '小さなページを大きく描くときも幅の上限で止める');
  assert.equal(pdfRenderScale({width: 0, baseWidth: 612, baseHeight: 792}), 1);
  assert.equal(pdfRenderScale({width: 100, baseWidth: 100, baseHeight: 100, ratio: 0}), 1, '比が読めなければ 1');
});

test('FR-CORE-DATA-078 崩れるスライドがあっても写しを読まない原本の理由: Google のスライドと .pptm は写しを作らない。置き場の pptx は理由なし', () => {
  assert.equal(copyAbsentReason({gdrive: true, fileName: '架空.gslides', viewAs: 'pptx'}), 'Google のスライドは PDF の写しを作りません');
  assert.equal(copyAbsentReason({fileName: '架空の計画.PPTM'}), '.pptm は PDF の写しを作りません');
  assert.equal(copyAbsentReason({fileName: '架空の計画.pptx'}), null);
  assert.equal(copyAbsentReason(null), null);
});
