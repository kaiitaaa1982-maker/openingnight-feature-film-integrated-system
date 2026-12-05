// 共通の原本の中身を返す（会社ルートの plans/2026-11-06-r2-ingest.md の A）。
// inline は DB の中身を、external は業務データの置き場（R2 example-business-data）から読む。
// 置き場は「キーを渡すと中身を返す」関数 readBusinessObject(key, {range}?) だけで受け取り、書き込み・削除の口は持たない。
// 境目（source-range-model.mjs の WHOLE_READ_MAX_BYTES）以下の原本は、置き場の大きさを記録と照らしてから全部を読み、SHA-256 が記録と違えば返さない。
// 境目より大きい原本は全部をメモリに読まず、置き場から流して返す（plans/2026-11-22-source-viewer.md の手順4c）。照らし方は source-range-model.mjs の largeObjectCheck:
// 大きさが違えば 409、置き場の SHA-256 があれば記録と照らして Range に応え、無ければ Range に応えず全体を流しながら照らす。
// 流しながら照らすとき、違うと分かるのは最後で、それより前の塊は受け手に届いている（最後の塊を渡さずに流れを止めるだけ。設計の限界）。
// 「＋原本」で置いた原本は put に SHA-256 を渡しているので Range に応えられ、ドライブの同期で置いた大きい原本は早送りできない
// （置き場の取り込みで SHA-256 を付ける直しは別の手順）。
// 部分取得（Range。1つの範囲だけ）には 206 と Content-Range で返し、範囲が大きさの外なら 416
import {getSourceDocument, sha256Hex} from './source-documents-store.mjs';
import {sourceContentHeaders} from './source-media-model.mjs';
import {wholeReadable, parseByteRange, contentRange, unsatisfiedRange, sizeMatches, largeObjectCheck} from './source-range-model.mjs';
import {verifiedStream} from './source-stream.mjs';
import {businessDataKeyAllowed, originalKeyAllowed} from './business-data-keys-model.mjs';

// 業務データの置き場で読んでよいキー（決まりは business-data-keys-model.mjs。道具と試験が今までどおりここから読めるよう渡し直す）
export {businessDataKeyAllowed};

const MISMATCH = '置き場の中身が記録と違います。目録を取り込み直してください';
const MISSING = '置き場に原本がありません。目録を取り込み直してください';

// 読みかけの中身を手放す（返さないと決めたとき）
const release = (object) => { object?.body?.cancel?.().catch?.(() => {}); };

// 返す見出し。acceptRanges は部分取得に応えるか（'bytes'）、応えないか（'none'）
function headers(document, download, {length, acceptRanges, range = null}) {
  const out = {...sourceContentHeaders({mediaType: document.media_type, fileName: document.file_name, download}), 'accept-ranges': acceptRanges, 'content-length': String(length)};
  if (range) out['content-range'] = contentRange(range, Number(document.byte_length));
  return out;
}

// 範囲の見出しを読む。If-Range（前に受けた版との照合）は扱わないので、付いていれば範囲を読まず全体を返す（RFC 9110 の 13.1.5）
const requestedRange = (range, ifRange, size) => (ifRange ? null : parseByteRange(range ?? null, size));

// → {status, body?, headers?, error?}。download: true で attachment にし、ブラウザがファイルとして保存する（同じ中身・同じ名前）。
// 見出しは source-media-model.mjs の決まりで作る（文書・スクリプトとして動く形式は application/octet-stream の attachment）。
// range・ifRange は要求の Range・If-Range の見出し（無ければ全体）。416 の error にも headers（Content-Range: bytes */大きさ）を付ける。
// businessDataRefusal（Worker がデモの組織の要求に渡す断る文）があれば、external は置き場を読まずに 403。inline は今までどおり返す（FR-CORE-DATA-068）
export async function readSourceContent(db, orgId, id, {readBusinessObject = null, businessDataRefusal = null, download = false, range = null, ifRange = null} = {}) {
  const document = await getSourceDocument(db, orgId, id, {withContent: true});
  if (!document) return {status: 404, error: '原本がありません'};
  let bytes;
  if (document.storage === 'inline') {
    bytes = document.bytes;
  } else {
    if (businessDataRefusal) return {status: 403, error: businessDataRefusal};
    if (!readBusinessObject) return {status: 501, error: '業務データの置き場につながっていません'};
    const key = document.external_location;
    if (!originalKeyAllowed(key)) return {status: 400, error: '置き場のキーを確認してください'};
    if (!wholeReadable(document.byte_length)) return streamLarge(document, key, {readBusinessObject, download, range, ifRange});
    const object = await readBusinessObject(key);
    if (!object) return {status: 404, error: MISSING};
    // 記録が小さく置き場の実体が大きいと、全部を読む側でメモリを使い切る。大きさが分かる置き場（R2 は必ず size を持つ）は読む前に照らす
    if (object.size != null && !sizeMatches(object, document)) { release(object); return {status: 409, error: MISMATCH}; }
    bytes = new Uint8Array(await object.arrayBuffer());
  }
  if (!bytes) return {status: 404, error: '原本の中身がありません'};
  if (await sha256Hex(bytes) !== document.sha256) return {status: 409, error: MISMATCH};
  const wanted = requestedRange(range, ifRange, bytes.byteLength);
  if (wanted === 'unsatisfiable') return {status: 416, error: '範囲が原本の大きさの外です', headers: {'content-range': unsatisfiedRange(bytes.byteLength)}};
  if (wanted) {
    const part = bytes.subarray(wanted.start, wanted.end + 1);
    return {status: 206, body: part, headers: headers({...document, byte_length: bytes.byteLength}, download, {length: part.byteLength, acceptRanges: 'bytes', range: wanted})};
  }
  return {status: 200, body: bytes, headers: headers(document, download, {length: bytes.byteLength, acceptRanges: 'bytes'})};
}

// 境目より大きい原本。全部をメモリに読まずに流す（Workers の limits の Memory は対処に「Stream request and response bodies」を挙げ、Response body size は「No enforced limit」）。
// 範囲は記録の大きさと照らしてから置き場へ渡す（R2 は大きさを超えて求めると短く返すだけ）。置き場の size が記録と違えば返さないので、渡した範囲は実体の中にある
async function streamLarge(document, key, {readBusinessObject, download, range, ifRange}) {
  const size = Number(document.byte_length);
  const wanted = requestedRange(range, ifRange, size);
  if (wanted === 'unsatisfiable') return {status: 416, error: '範囲が原本の大きさの外です', headers: {'content-range': unsatisfiedRange(size)}};
  if (wanted) {
    const object = await readBusinessObject(key, {range: {offset: wanted.start, length: wanted.end - wanted.start + 1}});
    if (!object) return {status: 404, error: MISSING};
    const check = largeObjectCheck(object, document);
    if (!check.ok) { release(object); return {status: 409, error: MISMATCH}; }
    if (check.verified) {
      return {status: 206, body: object.body, headers: headers(document, download, {length: wanted.end - wanted.start + 1, acceptRanges: 'bytes', range: wanted})};
    }
    // 置き場が SHA-256 を持たない。部分は照らせないので返さず、全体を流しながら照らして返す
    release(object);
  }
  const object = await readBusinessObject(key);
  if (!object) return {status: 404, error: MISSING};
  const check = largeObjectCheck(object, document);
  if (!check.ok) { release(object); return {status: 409, error: MISMATCH}; }
  if (check.verified) return {status: 200, body: object.body, headers: headers(document, download, {length: size, acceptRanges: 'bytes'})};
  // 違えば最後の塊を渡さずに流れを止める。それより前の塊は届く（上の冒頭の限界）
  return {status: 200, body: verifiedStream(object.body, {sha256: document.sha256, byteLength: size}), headers: headers(document, download, {length: size, acceptRanges: 'none'})};
}

// readSourceContent の結果を応答にする（共通の原本・企画の受け口）。断るときは bad の形（416 は Content-Range も付ける）
export function sourceContentResponse(c, bad, result) {
  if (result.status !== 200 && result.status !== 206) {
    const response = bad(c, result.error, result.status);
    for (const [name, value] of Object.entries(result.headers ?? {})) response.headers.set(name, value);
    return response;
  }
  // HEAD は見出しだけを返す。流しかけの中身は手放す（置き場の読みを開いたままにしない）
  if (c.req.method === 'HEAD') {
    result.body?.cancel?.().catch?.(() => {});
    return new Response(null, {status: result.status, headers: result.headers});
  }
  return new Response(result.body, {status: result.status, headers: result.headers});
}
