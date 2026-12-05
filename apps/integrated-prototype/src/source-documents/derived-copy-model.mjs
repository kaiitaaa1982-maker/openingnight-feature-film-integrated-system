// 見るための写し（サムネイル・PDF の写し）の置き場の決まり。原本の置き場（R2 example-business-data）の derived/ の下に、
// 代表の PC の同期の道具（core scripts/ops/business-data-derived.mjs）が書き、システムは読むだけ（会社ルートの計画 plans/2026-11-22-source-viewer.md の
// 手順7・8、決定ログ「写しの置き場（R2・Q2）」）。原本の current/ には置かない。
//
// キーは原本の SHA-256 と作り方の版だけで決まる: derived/<版>/<原本の SHA-256>/<写しの名前>
//   - 同じ中身の原本は、名前や置き場所が違っても同じ写しを指す。原本の行（source_documents.sha256）からキーが決まるので、写しを指す表は要らない
//   - 原本が変われば SHA-256 が変わり、別のキーになる。写しを上書きすることは無い（道具は「キーに何も無いときだけ」置く）
//   - 作り方（大きさ・形式）を変えるときは版を上げる。前の版の写しは残り、上書きしない
// Google のドキュメント・スプレッドシート・スライドの写し（計画の手順7b）は、原本の中身が手元に無い（ドライブの .gdoc などは目印だけ）ので、
// ドライブのファイル ID と最終更新の時刻（Drive API の modifiedTime）で決める: derived/<版>/gdrive/<ファイル ID>/<最終更新>/view.docx など
//   - 同じ版の文書は何度流しても同じキーになり、道具は「キーに何も無いときだけ」置く。文書を直せば最終更新が変わり、別のキーにできる
//   - 原本の SHA-256 のキーとは形が交わらない（gdrive は16進64字にならない）
// DB・受け口・DOM・時刻には触れない。
import {extensionOf, thumbnailSrc} from './source-tree-model.mjs';

export const DERIVED_PREFIX = 'derived/';
export const DERIVED_VERSION = 'v1';
// サムネイルの長い辺の画素（格子の1枚を 240 CSS px として、2倍の画面で足りる大きさ）
export const THUMB_MAX_PX = 480;

// 写しの名前と、置くときの種類
export const DERIVED_FILES = Object.freeze({
  thumb: Object.freeze({name: 'thumb.webp', mediaType: 'image/webp'}),
  pdf: Object.freeze({name: 'view.pdf', mediaType: 'application/pdf'}),
});

// 原本の拡張子ごとに作る写し。ここに無い種類は作らない（Excel は見る画面がある。HEIC は道具の部品が読めない）
const RECIPES = new Map([
  ...['jpg', 'jpeg', 'png', 'webp', 'gif', 'tif', 'tiff', 'avif'].map((ext) => [ext, Object.freeze(['thumb'])]),
  ['pdf', Object.freeze(['thumb'])],
  // PowerPoint は PDF の写し（手順6b で崩れると決めたスライドをめくる）と、その1枚目のサムネイル
  ['pptx', Object.freeze(['pdf', 'thumb'])],
  // Word は見る画面があるので、サムネイルだけ（作る途中の PDF は置かない）
  ['docx', Object.freeze(['thumb'])],
]);

// → ['thumb'] など。作らない種類は []
export function derivedKindsFor(fileName) {
  return RECIPES.get(extensionOf(fileName)) ?? [];
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

export function derivedKey(sha256, kind) {
  if (!SHA256_HEX.test(sha256 ?? '')) throw new Error('原本の SHA-256 は16進64字の小文字で渡す');
  const file = DERIVED_FILES[kind];
  if (!file) throw new Error(`写しの種類が違う: ${kind}`);
  return `${DERIVED_PREFIX}${DERIVED_VERSION}/${sha256}/${file.name}`;
}

const KEY = new RegExp(`^${DERIVED_PREFIX}${DERIVED_VERSION}/[0-9a-f]{64}/(?:${Object.values(DERIVED_FILES).map((f) => f.name.replace('.', '\\.')).join('|')})$`);

// 写しとして読み書きしてよいキーか。この形のほかは derived/ の下でも断る（current/・trash/・_manifest/ は当然断る）
export function derivedKeyAllowed(key) {
  return typeof key === 'string' && KEY.test(key);
}

// Google の文書の写し。Drive API の files.export で書き出す種類（mimeType）と、写しの名前・種類、ドライブの目印の拡張子
export const GDRIVE_EXPORTS = Object.freeze({
  'application/vnd.google-apps.document': Object.freeze({kind: 'docx', pointer: 'gdoc', name: 'view.docx',
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}),
  'application/vnd.google-apps.spreadsheet': Object.freeze({kind: 'xlsx', pointer: 'gsheet', name: 'view.xlsx',
    mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),
  'application/vnd.google-apps.presentation': Object.freeze({kind: 'pptx', pointer: 'gslides', name: 'view.pptx',
    mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'}),
});
const GDRIVE_BY_KIND = new Map(Object.values(GDRIVE_EXPORTS).map((e) => [e.kind, e]));
const GDRIVE_BY_POINTER = new Map(Object.values(GDRIVE_EXPORTS).map((e) => [e.pointer, e]));
export const GDRIVE_PREFIX = `${DERIVED_PREFIX}${DERIVED_VERSION}/gdrive/`;
// ドライブのファイル ID は英数字と - _（長さは公式の決まりを確かめられていないので広めに取る）
const GDRIVE_FILE_ID = /^[A-Za-z0-9_-]{10,128}$/;

// ドライブの目印の名前（○○.gdoc など）から、その写しの種類。目印でなければ null。画面（手順8）が目印の行から写しを引くときに使う
export function gdriveExportForPointer(fileName) {
  return GDRIVE_BY_POINTER.get(extensionOf(fileName)) ?? null;
}

// 最終更新の時刻（RFC 3339）を、キーに使う形（20261127T010203.456Z。UTC・ミリ秒まで）に寄せる。読めない時刻は投げる
export function gdriveStamp(modifiedTime) {
  const text = String(modifiedTime ?? '');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(text)) throw new Error(`最終更新の時刻の形が違う: ${JSON.stringify(modifiedTime)}`);
  const millis = Date.parse(text);
  if (!Number.isFinite(millis)) throw new Error(`最終更新の時刻が読めない: ${JSON.stringify(modifiedTime)}`);
  return new Date(millis).toISOString().replace(/[-:]/g, '');
}

// Google の文書の写しの大きさの上限。道具（core scripts/ops/business-data-gdrive.mjs の EXPORT_MAX_BYTES）が 10 MiB を超える書き出しを置かないのと同じ値。
// 置き場にこれより大きい写しがあれば、受け口は「無い」と同じ 404 で返す（壊れた・置き違えた写しを画面で読まない。応答を分けない）
export const GDRIVE_COPY_MAX_BYTES = 10 * 1024 * 1024;

export function gdriveKey(fileId, modifiedTime, kind) {
  if (!GDRIVE_FILE_ID.test(fileId ?? '')) throw new Error('ドライブのファイル ID は英数字と - _ で渡す');
  const file = GDRIVE_BY_KIND.get(kind);
  if (!file) throw new Error(`Google の文書の写しの種類が違う: ${kind}`);
  return `${GDRIVE_PREFIX}${fileId}/${gdriveStamp(modifiedTime)}/${file.name}`;
}

const GDRIVE_KEY = new RegExp(`^${GDRIVE_PREFIX}[A-Za-z0-9_-]{10,128}/\\d{8}T\\d{6}\\.\\d{3}Z/(?:${Object.values(GDRIVE_EXPORTS).map((f) => f.name.replace('.', '\\.')).join('|')})$`);

// Google の文書の写しとして読み書きしてよいキーか。原本の SHA-256 の写し（derivedKeyAllowed）とは別に見る
export function gdriveKeyAllowed(key) {
  return typeof key === 'string' && GDRIVE_KEY.test(key);
}

// サムネイルだけは、ブラウザが自分の端末に期限つきで覚える（private。共有の棚には載せない）。期限は5分（計画の決定ログ 2026-11-27 の代表の決定。1日だと、ログアウトした後・役割を下げた後も端末に最長1日残るため）。
// 写しのキーは原本の SHA-256 で決まり、原本の行（id → SHA-256）は変わらないので、同じ id の URL が別の中身を指すことは無い。
// 原本と、原本を別の形にした写し（docx・xlsx・pptx・PDF）は private, no-store のまま（source-media-model.mjs）。権限を外した人の端末にも、期限（5分）まではサムネイルが残る
export const THUMB_MAX_AGE_SECONDS = 5 * 60;
export const THUMB_CACHE_CONTROL = `private, max-age=${THUMB_MAX_AGE_SECONDS}`;
// サムネイルの受け口の道（/api/source-documents/<原本の id>/thumb）。Worker が覚えさせ方を上書きしないのは、この道の 200 で、見出しが THUMB_CACHE_CONTROL のときだけ
export const THUMB_PATH = /^\/api\/source-documents\/[1-9]\d{0,15}\/thumb$/;
export const keepsThumbCache = (pathname, status, cacheControl) => status === 200 && THUMB_PATH.test(String(pathname ?? '')) && cacheControl === THUMB_CACHE_CONTROL;
// 読むサムネイルの大きさの上限（長い辺 480 画素の webp。これを超えるものは写しとして扱わない）
export const THUMB_MAX_BYTES = 2 * 1024 * 1024;

// 格子に写しのサムネイルを出す原本か（置き場〈external〉の原本で、道具が thumb を作る種類）
export function hasDerivedThumb(item) {
  return Boolean(item?.location) && derivedKindsFor(item.fileName).includes('thumb');
}

// PowerPoint の原本で、道具が PDF の写し（view.pdf）を作る種類か（置き場〈external〉の原本だけ。手順6b で崩れると決めたスライドをめくる。手順8b）
export function hasDerivedPdf(item) {
  return Boolean(item?.location) && derivedKindsFor(item.fileName).includes('pdf');
}
// 読む PDF の写しの大きさの上限。見る画面の共通の上限（source-viewer-model.mjs の VIEWER_MAX_BYTES）と同じ 50 MiB。
// 画面はブラウザで全体を読んでから pdf.js に渡すので、それより大きい写しは画面で開けない。道具（business-data-derived.mjs）は PDF の写しの大きさを絞らない
// （LibreOffice の出力のまま。手順書17 の 11c）ので、受け口がここで「無い」と同じ 404 にする
export const PDF_COPY_MAX_BYTES = 50 * 1024 * 1024;
// PDF の写しを返すときの名前（原本の名前の拡張子を pdf に替える。配給計画.pptx → 配給計画.pdf）
export function pdfCopyFileName(fileName) {
  const name = String(fileName ?? '').split('/').at(-1) || 'slides';
  const dot = name.lastIndexOf('.');
  return `${dot > 0 ? name.slice(0, dot) : name}.pdf`;
}
// PDF の写しの受け口（画面の request は /api を前に付ける）
export const pdfCopyPath = (id) => `/source-documents/${Number(id)}/view-pdf`;
// PDF の写しの応答の CSP。画面は fetch で読んで pdf.js に渡すので要らないが、URL を直に開いたときにブラウザの PDF の部品で
// スクリプト・フォームの送信・外への読み込みが動かないよう、文書として開いたときは sandbox（スクリプト・フォーム・ポップアップ無し）・何も読み込まない形にする
export const PDF_COPY_CSP = "sandbox; default-src 'none'";
// Worker・手元のサーバーが全体の CSP で上書きしないのは、この道の 200 で、見出しが PDF_COPY_CSP のときだけ（ほかの応答は全体の CSP）
const PDF_COPY_PATH = /^\/api\/source-documents\/[1-9]\d{0,15}\/view-pdf$/;
export const keepsCopyCsp = (pathname, status, csp) => status === 200 && PDF_COPY_PATH.test(String(pathname ?? '')) && csp === PDF_COPY_CSP;

// 写しが読める組織で、写しの無い画像の代わりに元のファイルを読むのは、この大きさまで（サムネイルの上限と同じ）。
// 元のファイルは原本なので no-store で、格子を開くたびに全部を読み直す。写しが揃うまでの間、大きい写真で通信が膨らまないよう小さい画像に限る
export const ORIGINAL_FALLBACK_MAX_BYTES = THUMB_MAX_BYTES;

// 格子の1枚に試す絵の順（読めなければ次へ、尽きたら種類の札）。derived は置き場から写しを読めるか（GET /api/source-documents/tree の derived）。
// missing は、この画面を開いている間にサムネイルが読めなかった原本の id（読み直さない。404 は覚えさせないので、ページを読み直すと1回だけ聞き直す）。
// - 写しが読めない組織（デモ・置き場につながっていない）: 今の形（10MB 以下の画像は元のファイル、ほかは札）
// - 写しが読める組織: 置き場の原本で道具がサムネイルを作る種類（写真・PDF・PowerPoint・Word）は、まず写しのサムネイル（FR-CORE-DATA-075）。
//   読めなければ、2MB 以下の画像だけ元のファイル、ほかは札（置き場の一覧を引かずに、写しの無い原本で通信を増やさないため）
// Google の文書の目印は札だけ
export function thumbnailSources(item, {derived = false, missing = null} = {}) {
  if (!item || item.gdrive) return [];
  if (!derived) { const original = thumbnailSrc(item); return original ? [original] : []; }
  const out = [];
  if (hasDerivedThumb(item) && !missing?.has(item.id)) out.push(`/api/source-documents/${item.id}/thumb`);
  const original = thumbnailSrc(item);
  if (original && Number(item.byteLength) <= ORIGINAL_FALLBACK_MAX_BYTES) out.push(original);
  return out;
}
// サムネイルの道か（読めなかったときに missing へ入れるかを決める）
export const isThumbSource = (src) => /\/api\/source-documents\/\d+\/thumb$/.test(String(src ?? ''));
