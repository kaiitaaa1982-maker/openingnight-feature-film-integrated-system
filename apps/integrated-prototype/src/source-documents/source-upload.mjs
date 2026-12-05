// 画面から原本を足す（POST /api/source-documents/upload。会社ルートの plans/2026-11-09-upload-from-any-device.md の手順3）。
// 置き場は「キーと中身を渡すと、無ければ置く」関数 addBusinessObject(key, body, {sha256}) だけで受け取る（business-data-bucket.mjs）。
// - 足すだけ。同じキーがあれば 409 で何も書かない（DB の記録を先に見て、置き場でも条件付きで止める）
// - 置く先は、この組織の原本が既に置いてあるフォルダか、その下の新しいフォルダ（3段まで。名前の決まりは source-upload-model.mjs の newFolderSegments）。
//   要るフォルダはシステムが作る（brain の D-043 の 2026-12-04 の改め）。R2 にフォルダの実体は無く、キーに入れれば作ったことになる
// - 中身は Worker の中に溜めず、そのまま置き場へ流す。SHA-256 は送る側が計って渡し、置き場が中身と照らす
// 直した版を置く（同じ受け口に replaces=<前の版の id>。plans/2026-11-22-source-viewer.md の手順4b・Q7）は addSourceRevision。
// - 前の版のいまの場所と同じフォルダに、日時つきの別のキーで足すだけ（前の版のキーは上書きしない）。画面の名前・種類は前の版のまま
// - 原本の行と前の版への結びは1回の batch で書く
import {businessDataKeyAllowed} from './source-content.mjs';
import {sourceDocumentFileNameError} from './source-document-names-model.mjs';
import {findSourceDocumentBySha256, findSourceDocumentAtLocation, sourceFolderInUse, registerSourceDocument, SOURCE_DOCUMENT_KINDS,
  getSourceDocument, findSourceDocumentRevision, findSourceDocumentPrevious, registerSourceDocumentRevision} from './source-documents-store.mjs';
import {revisionKey} from './source-revision-model.mjs';
import {dbErrorKind} from '../data-platform/db-errors.mjs';

import {UPLOAD_PATH, MAX_UPLOAD_BYTES, MAX_NEW_FOLDERS, newFolderSegments} from './source-upload-model.mjs';

export {UPLOAD_PATH, MAX_UPLOAD_BYTES};
// ドライブ（Windows）へ写せない字と、目録で符号に変える字（# ? %）は名前に使わない
const NAME_FORBIDDEN = /[\/\<>:"|*?#%]/;

const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/i;

// 中身のハッシュと大きさ。→ {error, status?} か {sha256, byteLength}
function parseBody({sha256, contentLength}) {
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) return {error: '中身のハッシュ（SHA-256）が要ります'};
  const byteLength = /^\d{1,12}$/.test(String(contentLength ?? '')) ? Number(contentLength) : NaN;
  if (!Number.isSafeInteger(byteLength) || byteLength < 1) return {error: '中身が空か、大きさが分かりません'};
  if (byteLength > MAX_UPLOAD_BYTES) return {error: `1つ ${MAX_UPLOAD_BYTES / 1024 / 1024}MB までです。大きいものはドライブに置いてください`, status: 413};
  return {sha256, byteLength};
}

// → {error} か {folder, name, key, kind, mediaType, sha256, byteLength}
export function parseUpload({folder, name, kind, mediaType, sha256, contentLength}) {
  const dir = typeof folder === 'string' ? folder.normalize('NFC').replace(/\/+$/, '') : '';
  const fileName = typeof name === 'string' ? name.normalize('NFC').trim() : '';
  const nameError = sourceDocumentFileNameError(fileName);
  if (nameError) return {error: nameError};
  if (NAME_FORBIDDEN.test(fileName) || fileName.startsWith('.') || /[. ]$/.test(fileName)) return {error: 'ファイル名に使えない字があります（/ \ < > : " | * ? # % と、先頭の点・末尾の点と空白）'};
  if (!businessDataKeyAllowed(`${dir}/x`) || dir === 'current') return {error: '置く先のフォルダを選んでください'};
  const key = `${dir}/${fileName}`;
  if (!businessDataKeyAllowed(key) || key.length > 500) return {error: '置く先とファイル名を合わせて500字までにしてください'};
  if (kind != null && !SOURCE_DOCUMENT_KINDS.includes(kind)) return {error: '原本の種類を確認してください'};
  if (mediaType != null && !MEDIA_TYPE.test(mediaType)) return {error: 'ファイルの形式を確認してください'};
  const content = parseBody({sha256, contentLength});
  if (content.error) return content;
  return {folder: dir, name: fileName, key, kind: kind ?? 'other', mediaType: mediaType ?? null, ...content};
}

// 置き場へ無ければ置く。置けなかった失敗（中身がハッシュと合わない・通信が途中で切れた）は 400 に替える → {stored} か {failed}
async function putObject(addBusinessObject, key, body, sha256) {
  try {
    return {stored: await addBusinessObject(key, body, {sha256})};
  } catch (error) {
    console.error(error);
    return {failed: {status: 400, body: {error: '置き場に置けませんでした（中身がハッシュと合わない・通信が途中で切れた）。もう一度上げてください'}}};
  }
}

// 置く先に足せるか。原本があるフォルダか、原本があるいちばん近い上の階（current そのものは除く）の下に、決まりに沿う新しい段が3段まで
async function folderReachable(db, orgId, folder) {
  const parts = folder.split('/');
  for (let depth = parts.length; depth >= 2; depth -= 1) {
    if (!(await sourceFolderInUse(db, orgId, parts.slice(0, depth).join('/')))) continue;
    const created = newFolderSegments(parts.slice(depth).join('/'));
    // 空白を落とした名前がキーと違う段（前後の空白・空の段）は断る
    return !created.error && created.segments.join('/') === parts.slice(depth).join('/');
  }
  return false;
}

// 日本時間の今日
export const todayJst = (now = new Date()) => new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

// → {status, body}。businessDataRefusal（Worker がデモの組織の要求に渡す断る文）があれば、DB も置き場も読まずに 403（FR-CORE-DATA-068）
export async function addSourceUpload(db, identity, input, body, {addBusinessObject = null, businessDataRefusal = null, now = new Date()} = {}) {
  if (businessDataRefusal) return {status: 403, body: {error: businessDataRefusal}};
  if (!addBusinessObject) return {status: 501, body: {error: '業務データの置き場につながっていません'}};
  const parsed = parseUpload(input);
  if (parsed.error) return {status: parsed.status ?? 400, body: {error: parsed.error}};
  if (!body) return {status: 400, body: {error: '中身が空です'}};
  const orgId = identity.org_id;
  if (!(await folderReachable(db, orgId, parsed.folder))) return {status: 400, body: {error: `原本があるフォルダの下に、名前の決まりに沿う新しいフォルダを${MAX_NEW_FOLDERS}段まで作れます。置く先を選び直してください`}};
  const taken = await findSourceDocumentAtLocation(db, orgId, parsed.key);
  if (taken) return {status: 409, body: {error: '同じ名前の原本が既にあります。名前を変えて上げ直してください', id: taken.id}};
  const same = await findSourceDocumentBySha256(db, orgId, parsed.sha256);
  if (same) return {status: 409, body: {error: '同じ中身の原本が既にあります', id: same.id}};
  const {stored, failed} = await putObject(addBusinessObject, parsed.key, body, parsed.sha256);
  if (failed) return failed;
  if (!stored) return {status: 409, body: {error: '同じ名前のファイルが置き場に既にあります。名前を変えて上げ直してください'}};
  const byteLength = Number(stored.size);
  const result = await registerSourceDocument(db, {orgId, userId: identity.user_id, kind: parsed.kind, fileName: parsed.name, mediaType: parsed.mediaType,
    receivedOn: todayJst(now), external: {location: parsed.key, byteLength, sha256: parsed.sha256}});
  return {status: 201, body: {ok: true, id: result.id, key: parsed.key, byteLength, sha256: parsed.sha256}};
}

// 直した版の問い合わせ。→ {error, status?} か {replaces, mediaType, sha256, byteLength}。置く先と名前は受け取らない（前の版から決める）
export function parseRevision({replaces, mediaType, sha256, contentLength}) {
  const previousId = /^[1-9]\d{0,15}$/.test(String(replaces ?? '')) ? Number(replaces) : NaN;
  if (!Number.isSafeInteger(previousId)) return {error: '前の版の原本を確認してください'};
  if (mediaType != null && !MEDIA_TYPE.test(mediaType)) return {error: 'ファイルの形式を確認してください'};
  const content = parseBody({sha256, contentLength});
  if (content.error) return content;
  return {replaces: previousId, mediaType: mediaType ?? null, ...content};
}

// → {status, body}。断る順: 問い合わせ（400・413）→ 前の版（404 無い・別の組織、409 inline・新しい版が既にある）→ 中身（409 前の版と同じ・組織内に同じ）→ キー（400 長すぎ、409 同じ時刻）
// 置き場へ置いたあとで DB が断った（同時に別の人が先に版を置いた）ときは、置いた物は置き場に残り（消す口が無い）、行は作らずに 409 を返す
// businessDataRefusal（Worker がデモの組織の要求に渡す断る文）があれば、＋原本と同じく DB も置き場も読まずに 403（FR-CORE-DATA-068）
export async function addSourceRevision(db, identity, input, body, {addBusinessObject = null, businessDataRefusal = null, now = new Date()} = {}) {
  if (businessDataRefusal) return {status: 403, body: {error: businessDataRefusal}};
  if (!addBusinessObject) return {status: 501, body: {error: '業務データの置き場につながっていません'}};
  const parsed = parseRevision(input);
  if (parsed.error) return {status: parsed.status ?? 400, body: {error: parsed.error}};
  if (!body) return {status: 400, body: {error: '中身が空です'}};
  const orgId = identity.org_id;
  const previous = await getSourceDocument(db, orgId, parsed.replaces);
  if (!previous) return {status: 404, body: {error: '前の版の原本がありません'}};
  if (previous.storage !== 'external') return {status: 409, body: {error: '直した版を置けるのは、置き場（R2）の原本だけです', id: previous.id}};
  const newer = await findSourceDocumentRevision(db, orgId, previous.id);
  if (newer) return {status: 409, body: {error: '新しい版が既にあります。新しい版を開いて置き直してください', id: newer.id}};
  if (parsed.sha256 === previous.sha256) return {status: 409, body: {error: '直していません（前の版と同じ中身です）', id: previous.id}};
  const same = await findSourceDocumentBySha256(db, orgId, parsed.sha256);
  if (same) return {status: 409, body: {error: '同じ中身の原本が既にあります', id: same.id}};
  if (!businessDataKeyAllowed(previous.external_location)) return {status: 400, body: {error: '前の版の置き場のキーを確認してください'}};
  const key = revisionKey({location: previous.external_location, previousIsRevision: Boolean(await findSourceDocumentPrevious(db, orgId, previous.id)), now});
  if (!key || !businessDataKeyAllowed(key)) return {status: 400, body: {error: '置き場のフォルダの名前が長すぎて、新しい版の名前を付けられません'}};
  const clash = 'この原本の同じ時刻の版が置き場に既にあります。少し待ってから置き直してください';
  if (await findSourceDocumentAtLocation(db, orgId, key)) return {status: 409, body: {error: clash}};
  const {stored, failed} = await putObject(addBusinessObject, key, body, parsed.sha256);
  if (failed) return failed;
  if (!stored) return {status: 409, body: {error: clash}};
  const byteLength = Number(stored.size);
  try {
    const result = await registerSourceDocumentRevision(db, {previousId: previous.id, orgId, userId: identity.user_id, kind: previous.kind, fileName: previous.file_name,
      mediaType: parsed.mediaType, receivedOn: todayJst(now), external: {location: key, byteLength, sha256: parsed.sha256}});
    return {status: 201, body: {ok: true, id: result.id, replaces: previous.id, key, byteLength, sha256: parsed.sha256}};
  } catch (error) {
    if (dbErrorKind(error) !== 'unique') throw error;
    const raced = await findSourceDocumentRevision(db, orgId, previous.id);
    if (raced) return {status: 409, body: {error: 'ほかの人が先に新しい版を置きました。新しい版を開いて置き直してください', id: raced.id}};
    const twin = await findSourceDocumentBySha256(db, orgId, parsed.sha256);
    if (twin) return {status: 409, body: {error: '同じ中身の原本が既にあります', id: twin.id}};
    throw error;
  }
}
