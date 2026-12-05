// 見る画面（原本を画面いっぱいに重ねて出す）の理屈。どの種類を画面の中で描くか・上限・前後のファイル・拡大と回転・キーの意味。
// 置き場（SourceTree.jsx）と許可申請（Permits.jsx）の両方が使う。DB・受け口・DOM・時刻には触れない。
// 計画は会社ルートの plans/2026-11-22-source-viewer.md の手順4（画像・PDF）・手順5（Excel）・手順6（Word）・手順6b（PowerPoint）と手順12（許可申請から開く）。
import {extensionOf} from './source-tree-model.mjs';
import {hasDerivedPdf, pdfCopyPath} from './derived-copy-model.mjs';

// 画面の中で開くのはこの大きさまで（計画の判断6）。超えるものは読まずに「アプリで開く」
export const VIEWER_MAX_BYTES = 50 * 1024 * 1024;
// 種類ごとの上限（もっと小さくしたい種類だけ書く）。Excel・Word・PowerPoint は共通の上限と同じ（xlsx-view-model.mjs の XLSX_VIEW_LIMITS.maxBytes・
// docx-view-model.mjs の DOCX_VIEW_LIMITS.maxBytes・pptx-view-model.mjs の PPTX_VIEW_LIMITS.maxBytes と揃える。ブラウザが全体を読んで解くので、共通の上限より上げない。
// 受け口は手順4c から大きい原本を流して返すが、共通の上限を 200MB へ上げるのは計画の判断6 の別の決め）。
// ここで読みのファイルを読み込むと、読みが置き場の画面の束に載るので、数で揃える
export const VIEW_MAX_BYTES = Object.freeze({xlsx: VIEWER_MAX_BYTES, docx: VIEWER_MAX_BYTES, pptx: VIEWER_MAX_BYTES});

// 画面の中で描く種類と、中身を Blob にするときの種類（受け口の content-type が application/octet-stream でも、ここで決めた種類で描く）。
// 種類を足すときは、画面の側（SourceViewer.jsx の VIEWS）に描き方を足す。
// Excel は xlsx と xlsm（マクロは読まずシートだけ）。古い形式の xls と csv は描かない。
// Word は docx と docm（マクロは読まず本文だけ）。古い形式の doc・ひな形の dotx・rtf は描かない。
// PowerPoint は pptx と pptm（マクロは読まずスライドだけ）。古い形式の ppt・スライドショーの ppsx・ひな形の potx は描かない
export const VIEW_TYPES = Object.freeze({
  image: Object.freeze({jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp'}),
  pdf: Object.freeze({pdf: 'application/pdf'}),
  xlsx: Object.freeze({xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12'}),
  docx: Object.freeze({docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', docm: 'application/vnd.ms-word.document.macroEnabled.12'}),
  pptx: Object.freeze({pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', pptm: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12'}),
  // 動画は中身を読まず、ブラウザの再生に受け口の URL を渡す（受け口が部分取得〈Range〉に応えるので、早送りした先だけを読む。手順4c）。
  // 再生できるかはブラウザが決める（読めなければ「アプリで開く」を出す）
  video: Object.freeze({mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm'}),
});
// 中身を読まずに受け口の URL を渡して流す種類（大きさの上限は他と同じ。上げるのは計画の判断6 の別の決め）
const STREAM_MODES = new Set(['video']);
export const viewerStreams = (mode) => STREAM_MODES.has(mode);

// 描かない種類（スクリプトを持てる・HTML として読まれる）。拡張子か記録の media_type のどちらかが当たれば、拡張子が画像でも描かない
const UNSAFE_EXTENSIONS = new Set(['svg', 'svgz', 'html', 'htm', 'shtml', 'xhtml', 'xht', 'mht', 'mhtml', 'xml', 'xsl', 'xslt', 'js', 'mjs']);
const UNSAFE_MEDIA = /^\s*(?:image\/svg\+xml|text\/html|application\/xhtml\+xml|text\/xml|application\/xml|text\/javascript|application\/javascript|application\/ecmascript|text\/ecmascript|multipart\/related|message\/rfc822)\s*(?:;|$)|^\s*[\w.+-]+\/[\w.-]+\+xml\s*(?:;|$)/i;

const typeOfExtension = (ext) => {
  for (const [mode, types] of Object.entries(VIEW_TYPES)) if (Object.hasOwn(types, ext)) return {mode, mediaType: types[ext]};
  return null;
};

// 画面の中で開く上限（種類ごと）。描かない種類は全体の上限
export function viewerMaxBytes(item, maxBytes = VIEWER_MAX_BYTES) {
  const mode = typeOfExtension(extensionOf(item?.fileName))?.mode;
  return Math.min(maxBytes, VIEW_MAX_BYTES[mode] ?? maxBytes);
}

// → {mode: 'image'|'pdf'|'xlsx'|'docx'|'pptx'|'video'|'app', reason: null|'unsafe'|'type'|'size', mediaType}
// app は「画面の中では描かず、アプリで開くを出す」。種類は拡張子で決める（拡張子の無い原本は描かない）
// Google の文書の目印（item.viewAs が docx・xlsx・pptx）は、写しの種類で描く。写しの大きさは読むまで分からない（道具が 10MiB までに絞る）ので、
// 記録の大きさで断らず、読んだあとの overViewerLimit で見る
export function viewerPlan(item, {maxBytes = VIEWER_MAX_BYTES} = {}) {
  const ext = item?.viewAs || extensionOf(item?.fileName);
  const media = typeof item?.mediaType === 'string' ? item.mediaType : '';
  if (UNSAFE_EXTENSIONS.has(ext) || (media && UNSAFE_MEDIA.test(media))) return {mode: 'app', reason: 'unsafe', mediaType: null};
  const type = typeOfExtension(ext);
  if (!type) return {mode: 'app', reason: 'type', mediaType: null};
  const bytes = Number(item?.byteLength);
  const unsized = Boolean(item?.viewAs) && item?.byteLength == null;
  if (!unsized && (!Number.isFinite(bytes) || bytes < 0 || bytes > viewerMaxBytes({fileName: `x.${ext}`}, maxBytes))) return {mode: 'app', reason: 'size', mediaType: type.mediaType};
  return {mode: type.mode, reason: null, mediaType: type.mediaType};
}

// 中身の受け口（画面の request は /api を前に付ける）と、「アプリで開く」の先（同じ受け口の attachment。同じ名前のまま落ちる）
export const viewerContentPath = (id) => `/source-documents/${Number(id)}/content`;
export const viewerDownloadHref = (id) => `/api/source-documents/${Number(id)}/content?download=1`;
// 並びの側が別の受け口を指していれば、それを使う（許可申請の書類のうち、作品の保管庫に置いた原本は保管庫の受け口。作品への権限で読める）
export const itemContentPath = (item) => item?.contentPath || viewerContentPath(item.id);
export const itemDownloadHref = (item) => item?.downloadHref || viewerDownloadHref(item.id);
// 流す種類（動画）の再生に渡す URL（画面の request と同じ /api を前に付ける。attachment にしない）
export const itemStreamHref = (item) => `/api${itemContentPath(item)}`;

// Google の文書の目印の行（id が g<行の id>）を、写しの受け口で読む並びの1件にする（FR-CORE-DATA-077）。
// 写しが読める組織（derived）の置き場の PowerPoint には、PDF の写しの受け口（pdfCopyPath）を足す（FR-CORE-DATA-078。読むかは見る画面が決める）。ほかはそのまま
export function viewerItemOf(item, {derived = false} = {}) {
  const match = item?.gdrive ? /^g(\d+)$/.exec(String(item.id)) : null;
  if (match) return {...item, contentPath: `/source-documents/gdrive/${match[1]}/copy`, downloadHref: `/api/source-documents/gdrive/${match[1]}/copy?download=1`};
  if (derived && Number.isSafeInteger(item?.id) && item.id > 0 && hasDerivedPdf(item)) return {...item, pdfCopyPath: pdfCopyPath(item.id)};
  return item;
}

// 読んだ中身が上限を超えていれば描かない（記録の大きさと中身が食い違ったとき）
export function overViewerLimit(byteLength, maxBytes = VIEWER_MAX_BYTES) {
  const bytes = Number(byteLength);
  return !Number.isFinite(bytes) || bytes > maxBytes;
}

// 置き場のフォルダの中身（sortEntries の並び）から、見る画面で移るファイルだけを今の並びのまま取り出す（フォルダは飛ばす）
export function viewerFiles(entries) {
  return (entries || []).filter((entry) => entry?.type === 'file' && entry.document).map((entry) => entry.document);
}

// 並びの中の今のファイルと前後。端では前・次が null（回り込まない）。並びに無ければ null
export function viewerPosition(items, currentId) {
  const list = items || [];
  const index = list.findIndex((item) => item.id === currentId);
  if (index < 0) return null;
  return {index, total: list.length, current: list[index], prev: index > 0 ? list[index - 1] : null, next: index < list.length - 1 ? list[index + 1] : null};
}

// 写真の拡大の段（1 が画面に収まる大きさ）。端で止まる
export const ZOOM_STEPS = Object.freeze([0.5, 0.75, 1, 1.5, 2, 3, 4]);
export function zoomStep(zoom, direction) {
  const at = ZOOM_STEPS.indexOf(zoom);
  const index = at < 0 ? ZOOM_STEPS.indexOf(1) : at;
  return ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, index + Math.sign(direction)))];
}
// 段ごとの表示（画面に収まる大きさが 100%）
const ZOOM_LABELS = Object.freeze({0.5: '50%', 0.75: '75%', 1: '100%', 1.5: '150%', 2: '200%', 3: '300%', 4: '400%'});
export const zoomLabel = (zoom) => ZOOM_LABELS[zoom] || ZOOM_LABELS[1];
export const rotateStep =(degrees) => ((Number(degrees) || 0) + 90) % 360;

// 写真を画面に収める倍率。回転が 90・270 度なら幅と高さを入れ替えて収める。元より大きくはしない
export function fitScale({width, height, rotation = 0, boxWidth, boxHeight}) {
  if (!(width > 0 && height > 0 && boxWidth > 0 && boxHeight > 0)) return 1;
  const side = rotation % 180 !== 0;
  const w = side ? height : width;
  const h = side ? width : height;
  return Math.min(1, boxWidth / w, boxHeight / h);
}

// pdf.js で PDF を開く設定（原本の PDF と PowerPoint の PDF の写しで同じ。台本の構造化 ScriptStructuring.jsx と同じ）。
// 原本は利用者が上げたファイルなので、描くのに要る機能だけを使う。WebAssembly の復号は使わず、XFA の書式は読まない。文字の対応表・書体・復号は同じオリジンから読む。
// 画像は1枚2,500万画素まで。画面は canvas に描くだけで、注釈の層（AnnotationLayer）とスクリプトの部品（enableScripting・PDFScriptingManager）を使わないので、
// PDF の中のスクリプト（OpenAction の JavaScript など）は動かず、リンクの注釈は押せる要素にならない。
// isEvalSupported・enableScripting は、いまの pdf.js（6.3）の getDocument が読まない設定だが、版を替えて読むようになっても切ったままになるよう明示する
export function pdfOpenOptions(base) {
  return {cMapUrl: `${base}pdfjs/cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}pdfjs/standard_fonts/`, wasmUrl: `${base}pdfjs/wasm/`,
    useWasm: false, enableXfa: false, isEvalSupported: false, enableScripting: false, maxImageSize: 25000000};
}
// 1ページを描く canvas の辺の上限（画素）。極端に縦長・横長のページで、ブラウザが大きすぎる canvas を作って固まらないようにする
export const PDF_CANVAS_MAX_PX = 16384;
// 1ページを描く倍率。画面の幅（CSS px）に合わせ、画面の画素の比を掛ける。canvas の縦横がどちらも上限に収まるよう倍率を下げる（見た目の大きさは CSS で保つ）
export function pdfRenderScale({width, baseWidth, baseHeight, ratio = 1, max = PDF_CANVAS_MAX_PX}) {
  if (!(width > 0 && baseWidth > 0 && baseHeight > 0)) return 1;
  const scale = (width / baseWidth) * (ratio > 0 ? ratio : 1);
  return Math.min(scale, max / baseWidth, max / baseHeight);
}
// 崩れるスライドがあっても PDF の写しを読まない原本の理由（写しの道具が PDF の写しを作らない種類）。ほかは null
export function copyAbsentReason(item) {
  if (item?.gdrive) return 'Google のスライドは PDF の写しを作りません';
  if (extensionOf(item?.fileName) === 'pptm') return '.pptm は PDF の写しを作りません';
  return null;
}
// 描くときの注釈の扱い。PowerPoint の PDF の写し（copy）は注釈を描かない（AnnotationMode.DISABLE。LibreOffice が書き出すリンクの注釈も、
// 外の先を持つ注釈も canvas に描かない）。原本の PDF は今までどおり、注釈の見た目だけを canvas に描く（ENABLE。押せる要素は作らない）
export const pdfAnnotationMode = (copy, AnnotationMode) => (copy ? AnnotationMode.DISABLE : AnnotationMode.ENABLE);

// PDF のページを1つ動かす。1〜total の間で止まる
export function pageStep(page, direction, total) {
  const last = Math.max(1, Number(total) || 1);
  return Math.min(last, Math.max(1, (Number(page) || 1) + Math.sign(direction)));
}

// Excel を開いている間のキー。← → ↑ ↓ はセルの移動（前後のファイルへは帯の ◀ ▶ で移る）、PageUp・PageDown は1画面ぶん、Home は行の先頭
const XLSX_KEYS = Object.freeze({
  ArrowLeft: 'cell-left', ArrowRight: 'cell-right', ArrowUp: 'cell-up', ArrowDown: 'cell-down',
  PageUp: 'cell-page-up', PageDown: 'cell-page-down', Home: 'cell-home',
});

// PowerPoint を開いている間のキー。← → と PageUp・PageDown はスライドの前後、Home・End は最初と最後のスライド。
// スライドの端で押しても前後のファイルへは移らない（めくっている途中で別のファイルに替わらないように。ファイルは帯の ◀ ▶ で移る。Excel と同じ）
const PPTX_KEYS = Object.freeze({
  ArrowLeft: 'slide-prev', ArrowRight: 'slide-next', PageUp: 'slide-prev', PageDown: 'slide-next', Home: 'slide-first', End: 'slide-last',
});

// キーの意味（Esc は dialog の cancel で閉じるので、ここでは扱わない）。修飾キーつきは何もしない（Excel の Ctrl+C・⌘C だけはコピー）。
// Word は ← → が前後のファイル、＋ − が紙の拡大。↑ ↓・PageUp・PageDown は何もしない（紙の枠にフォーカスがあり、ブラウザのまま送る）。
// PowerPoint は上の PPTX_KEYS と、＋ − がスライドの拡大。↑ ↓ は何もしない（拡大したスライドの枠をブラウザのまま送る）
export function viewerKeyAction({key, ctrlKey = false, metaKey = false, altKey = false}, mode) {
  if (mode === 'xlsx' && (ctrlKey || metaKey) && !altKey && (key === 'c' || key === 'C')) return 'copy';
  if (ctrlKey || metaKey || altKey) return null;
  if (mode === 'xlsx') return Object.hasOwn(XLSX_KEYS, key) ? XLSX_KEYS[key] : null;
  if (mode === 'pptx' && Object.hasOwn(PPTX_KEYS, key)) return PPTX_KEYS[key];
  if (key === 'ArrowLeft') return 'prev';
  if (key === 'ArrowRight') return 'next';
  if (mode === 'pdf' && key === 'PageUp') return 'page-prev';
  if (mode === 'pdf' && key === 'PageDown') return 'page-next';
  if ((mode === 'image' || mode === 'docx' || mode === 'pptx') && (key === '+' || key === '=')) return 'zoom-in';
  if ((mode === 'image' || mode === 'docx' || mode === 'pptx') && key === '-') return 'zoom-out';
  return null;
}
