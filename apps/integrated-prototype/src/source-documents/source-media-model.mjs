// 原本を返すときの形式の決まり（純関数。DB も受け口も読まない）。
// 保存してある形式（source_documents.media_type）は上げた人が決めた文字で、検査していない。
// そのまま Content-Type にすると、HTML・SVG・XML とスクリプトの形式の原本が同じサイトの文書・スクリプトとして動く。
// 返すときは、ブラウザが文書やスクリプトとして解釈しない形式だけを元の形式で返し、ほかは保存させる（application/octet-stream の attachment）。
// 許す形式を1つずつ並べる（並べていない形式は保存に倒す）。危ない形式を並べる形にも、video/・audio/ のような前方一致にもしない
// （前方一致だと video/x-javascript・audio/html のような上げた人の文字が通る）。

const INLINE_SAFE_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'text/csv',
  'text/markdown',
  'text/tab-separated-values',
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/heic', 'image/heif', 'image/bmp', 'image/tiff',
  'image/x-icon', 'image/vnd.microsoft.icon', 'image/apng', 'image/jxl',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'video/mp4', 'video/quicktime', 'video/webm', 'video/mpeg', 'video/x-m4v', 'video/3gpp', 'video/x-msvideo', 'video/x-matroska',
  'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/webm', 'audio/flac', 'audio/aiff', 'audio/x-aiff',
]);
const FALLBACK_TYPE = 'application/octet-stream';

// 'Text/HTML; charset=utf-8' → 'text/html'。形式として読めなければ ''
export function essenceMediaType(mediaType) {
  if (typeof mediaType !== 'string') return '';
  const essence = mediaType.split(';')[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(essence) ? essence : '';
}

// 元の形式のまま返してよいか（画面の「見る」と「保存」の分け方にも使う）
export function isInlineSafeMediaType(mediaType) {
  return INLINE_SAFE_TYPES.has(essenceMediaType(mediaType));
}

// 応答に書く形式。許していない形式・読めない形式は application/octet-stream
export function servedMediaType(mediaType) {
  return isInlineSafeMediaType(mediaType) ? essenceMediaType(mediaType) : FALLBACK_TYPE;
}

// 孤立したサロゲートを U+FFFD にする（encodeURIComponent が URIError を投げないように）。toWellFormed の無い実行環境でも同じに置き換える
function wellFormed(text) {
  return typeof text.toWellFormed === 'function' ? text.toWellFormed() : text.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd');
}

// RFC 6266 の filename*（日本語の名前をそのまま渡す）。attachment は保存させる。名前が無い（null・undefined）ときは空の名前
export function contentDisposition(fileName, {attachment = false} = {}) {
  const name = wellFormed(fileName == null ? '' : String(fileName));
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `${attachment ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

// 原本の中身を返す応答の見出し。download: true か、許していない形式なら attachment
export function sourceContentHeaders({mediaType = null, fileName = '', download = false} = {}) {
  const safe = isInlineSafeMediaType(mediaType);
  return {
    'content-type': safe ? essenceMediaType(mediaType) : FALLBACK_TYPE,
    'content-disposition': contentDisposition(fileName, {attachment: download || !safe}),
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
  };
}
