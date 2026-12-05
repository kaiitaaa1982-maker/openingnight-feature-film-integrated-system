// 原本の中身を流して返すときの決まり（純関数。DB・受け口・置き場・時刻には触れない）。
// 会社ルートの plans/2026-11-22-source-viewer.md の手順4c「大きい原本を流して返す」と決定ログ「大きい原本の返し方」。
// - 境目（WHOLE_READ_MAX_BYTES）以下の原本は今までどおり全部を読み、SHA-256 を照らしてから返す
// - 境目より大きい原本は全部をメモリに読まず、置き場から流して返す
// - 大きい原本は開くたびに SHA-256 を計らない。置き場の大きさが記録と同じことと、置き場が持つ SHA-256（put のときに渡したもの）が記録と同じことを見る。
//   置き場が SHA-256 を持たなければ部分取得に応えず、全体を流しながら照らす（largeObjectCheck の verified: false）

// 境目。これ以下は全部を読んで SHA-256 を照らす。inline の上限（12MB）より上なので、inline の原本はいつも全部を読む側に入る。
// Workers の公式の limits（https://developers.cloudflare.com/workers/platform/limits/ の Memory）は「Each isolate can consume up to 128 MB of memory
// ... This limit is per-isolate, not per-invocation. A single isolate can handle many concurrent requests.」とし、対処に「Stream request and response bodies」を挙げる。
// 1つの isolate の 128MB を同時の要求が分け合っても足りるよう、1つの要求で全部を読むのは約 1/8 の 16MiB までにした
export const WHOLE_READ_MAX_BYTES = 16 * 1024 * 1024;

export const wholeReadable = (byteLength) => Number(byteLength) <= WHOLE_READ_MAX_BYTES;

// Range の見出しを読む（RFC 9110 の 14.1.2。1つの範囲だけ）。範囲はここで記録の大きさと照らしてから置き場へ渡す
// （R2 の get の range は、大きさを超えて求めると短く返すだけで断らない。公式の Workers API の R2Range）。
// → null（範囲を読まず全体を返す: 見出しが無い・bytes 以外の単位・2つ以上の範囲・形が読めない）
//   | {start, end}（end は含む。大きさを超える end は大きさの終わりに詰める）
//   | 'unsatisfiable'（形は正しいが範囲が大きさの外。416 にする）
export function parseByteRange(header, size) {
  if (typeof header !== 'string' || !Number.isSafeInteger(size) || size < 0) return null;
  const match = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header);
  if (!match || (match[1] === '' && match[2] === '')) return null;
  const [first, last] = [match[1], match[2]].map((text) => (text === '' ? null : Number(text)));
  if ((first != null && !Number.isSafeInteger(first)) || (last != null && !Number.isSafeInteger(last))) return null;
  if (first == null) {
    // bytes=-N は終わりの N バイト
    if (last === 0 || size === 0) return 'unsatisfiable';
    return {start: Math.max(0, size - last), end: size - 1};
  }
  if (last != null && last < first) return null;
  if (first >= size) return 'unsatisfiable';
  return {start: first, end: last == null ? size - 1 : Math.min(last, size - 1)};
}

export const contentRange = ({start, end}, size) => `bytes ${start}-${end}/${size}`;
export const unsatisfiedRange = (size) => `bytes */${size}`;

// 置き場が持つ SHA-256（R2 の checksums.sha256 は ArrayBuffer。手元の置き場は16進の文字）を小文字の16進にする。無い・読めなければ null
export function checksumHex(value) {
  if (typeof value === 'string') return /^[0-9a-f]{64}$/i.test(value) ? value.toLowerCase() : null;
  const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : null;
  if (!bytes || bytes.length !== 32) return null;
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// 置き場の大きさが記録と同じか（R2Object の size は「Size of the object in bytes.」で、範囲を読んでも全体の大きさ）
export const sizeMatches = (object, document) => Number(object?.size) === Number(document?.byte_length);

// 大きい原本を、全部を計らずに記録と照らす。object: 置き場の返したもの {size, checksums?: {sha256?}}、document: {byte_length, sha256}
// R2 は「If a checksum was provided when using the put() binding, it will be available on the returned object under the checksums property.」
// （公式の Workers API の Checksums）。「＋原本」は put に SHA-256 を渡すので持ち、ドライブの同期（wrangler r2 object put）で置いたものは持たない。
// → {ok: false}（記録と違う。返さない）| {ok: true, verified: true}（置き場の SHA-256 が記録と同じ。部分を返せる）
//   | {ok: true, verified: false}（置き場が SHA-256 を持たない。部分は照らせないので返さず、全体を流しながら照らす）
export function largeObjectCheck(object, document) {
  if (!sizeMatches(object, document)) return {ok: false};
  const stored = checksumHex(object?.checksums?.sha256);
  if (!stored) return {ok: true, verified: false};
  return stored === document.sha256 ? {ok: true, verified: true} : {ok: false};
}
