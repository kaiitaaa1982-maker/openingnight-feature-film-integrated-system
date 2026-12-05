// 直した版を置く（会社ルートの plans/2026-11-22-source-viewer.md の手順4b、Q7・Q8）の、画面とサーバーで同じに使う決まり。DB・R2・DOM に触れない。
// - 新しい版は、前の版のいまの場所と同じフォルダに、名前の拡張子の前へ日本時間の日時を足した別のキーで置く（R2 を上書きしない）
// - 画面に出る名前と「アプリで開く」で落ちる名前は元のまま（行の file_name を前の版から受け継ぐ）
// - 置き場の一覧には最新の版だけを並べ、置き換えられた版は id で直に開いたときだけ見る
import {MAX_UPLOAD_BYTES, UPLOAD_PATH} from './source-upload-model.mjs';

// 置き場のキーの上限（原本の行の external_location の 500字。UTF-16 の長さで数え、DB の数え方より厳しくする）
export const REVISION_KEY_MAX = 500;
// キーの最後の部品（名前）の上限。目録の取り込み（r2-manifest.mjs の fileNameForKey）が名前 240字を超えるキーを断るので、同期で却下にならないよう合わせる
export const REVISION_NAME_MAX = 240;
const STAMP = /_\d{8}-\d{6}$/;
const two = (n) => String(n).padStart(2, '0');

// 日本時間の YYYYMMDD-HHMMSS
export function revisionStamp(now = new Date()) {
  const t = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return `${t.getUTCFullYear()}${two(t.getUTCMonth() + 1)}${two(t.getUTCDate())}-${two(t.getUTCHours())}${two(t.getUTCMinutes())}${two(t.getUTCSeconds())}`;
}

// 名前を幹と拡張子（点を含む）に分ける。先頭の点・末尾の点は拡張子にしない
function splitName(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

// 前の版のいまの場所 → 新しい版のキー。前の版自身が直した版（結びの表で新しい版として載っている）なら、幹の終わりの日時を1つだけに替え、
// そうでなければ（元の名前がたまたま日時で終わっていても）足す。キー 500字・名前 240字に収まらなければ幹を後ろから縮め（文字の途中で切らない）、
// 幹が1字も残らなければ null
export function revisionKey({location, previousIsRevision = false, now = new Date()}) {
  if (typeof location !== 'string' || !location.startsWith('current/')) return null;
  const at = location.lastIndexOf('/');
  const folder = location.slice(0, at);
  const [rawStem, ext] = splitName(location.slice(at + 1));
  const stem = previousIsRevision ? (rawStem.replace(STAMP, '') || rawStem) : rawStem;
  const tail = `_${revisionStamp(now)}${ext}`;
  const room = Math.min(REVISION_KEY_MAX - folder.length - 1, REVISION_NAME_MAX) - tail.length;
  const chars = [...stem];
  let length = stem.length;
  while (chars.length && length > room) length -= chars.pop().length;
  if (!chars.length) return null;
  return `${folder}/${chars.join('')}${tail}`;
}

// 落としたファイルの名前・種類（拡張子）が元の原本と違うか。同じなら null。拡張子の大文字小文字と NFD・NFC は同じとみる
export function revisionMismatch(originalName, pickedName) {
  const norm = (value) => String(value ?? '').normalize('NFC').trim();
  const [aStem, aExt] = splitName(norm(originalName));
  const [bStem, bExt] = splitName(norm(pickedName));
  const from = aExt.slice(1).toLowerCase();
  const to = bExt.slice(1).toLowerCase();
  const differentName = aStem !== bStem;
  const differentType = from !== to;
  return differentName || differentType ? {differentName, differentType, from, to} : null;
}

// 送る前に画面で分かる誤り。無ければ null。sha256 を渡すと、前の版と同じ中身を断る
export function revisionProblem({size, sha256 = null, previousSha256 = null}) {
  if (!(size > 0)) return '中身が空です';
  if (size > MAX_UPLOAD_BYTES) return `1つ ${MAX_UPLOAD_BYTES / 1024 / 1024}MB までです。大きいものはドライブに置いてください`;
  if (sha256 && previousSha256 && sha256 === previousSha256) return '直していません（前の版と同じ中身です）';
  return null;
}

// 画面の request() に渡す道（/api は request が付ける）。受け口は「＋原本」と同じで、replaces に前の版の id を渡す
export function revisionRequestPath({replaces, mediaType}) {
  const query = new URLSearchParams({replaces: String(replaces)});
  if (mediaType) query.set('type', mediaType);
  return `${UPLOAD_PATH.replace(/^\/api/, '')}?${query}`;
}

// 版の結び（{previous_id, document_id} の行）→ 原本の id ごとの {previousId, nextId}
export function revisionLinks(rows) {
  const links = new Map();
  const at = (id) => {
    if (!links.has(id)) links.set(id, {previousId: null, nextId: null});
    return links.get(id);
  };
  for (const row of rows || []) {
    const previousId = Number(row.previous_id);
    const documentId = Number(row.document_id);
    at(previousId).nextId = documentId;
    at(documentId).previousId = previousId;
  }
  return links;
}

// 置き換えられた版か（新しい版がある）
export const isSuperseded = (item) => item?.nextId != null;

// 1通の版の並び（古い順の id）と位置・前後・最新。items は置き場の一覧（previousId・nextId を持つ）。無ければ null
export function versionsOf(items, id) {
  const byId = new Map((items || []).map((item) => [item.id, item]));
  if (!byId.has(id)) return null;
  const seen = new Set([id]);
  const before = [];
  for (let cur = byId.get(id).previousId; cur != null && byId.has(cur) && !seen.has(cur); cur = byId.get(cur).previousId) { seen.add(cur); before.unshift(cur); }
  const after = [];
  for (let cur = byId.get(id).nextId; cur != null && byId.has(cur) && !seen.has(cur); cur = byId.get(cur).nextId) { seen.add(cur); after.push(cur); }
  const chain = [...before, id, ...after];
  const index = before.length;
  return {chain, index, total: chain.length, previousId: index > 0 ? chain[index - 1] : null,
    nextId: index < chain.length - 1 ? chain[index + 1] : null, latestId: chain[chain.length - 1]};
}

// 見る画面の版の一覧（会社ルートの plans/2026-11-30-business-data-versions.md の Q4 案2。FR-CORE-DATA-083）。versions は versionsOf の形。
// 新しい順に {id, number（1 が最も古い）, receivedOn, byteLength, current（いま開いている版）}。版が2つ未満なら空
export function versionRows(items, versions) {
  if (!versions || versions.total < 2) return [];
  const byId = new Map((items || []).map((item) => [item.id, item]));
  return versions.chain.map((id, index) => ({id, number: index + 1, receivedOn: byId.get(id)?.receivedOn ?? null,
    byteLength: byId.get(id)?.byteLength ?? null, current: index === versions.index})).reverse();
}

// 見る画面で直した版を置けない理由（置けるなら null）。落としたファイルが受け取れないときに1行で出す
// 置き場の原本かは、いまの場所（current/ で始まる）か、場所を持たない画面（許可申請）では external で渡す
export function revisionBlocker({canRevise = false, superseded = false, location = null, external = typeof location === 'string' && location.startsWith('current/')} = {}) {
  if (!canRevise) return '直した版を置く権限がありません';
  if (superseded) return '新しい版があります。新しい版を開いて置いてください';
  if (!external) return '直した版を置けるのは、置き場（R2）の原本だけです';
  return null;
}

// 見る画面の並び（フォルダのファイル。置き換えられた版は入っていない）で古い版を開くとき、最新の版の位置に古い版を置く。
// 最新の版を開く・版の無い原本ならそのまま。最新の版が並びに無ければ、その1通だけの並びにする
export function versionInPlace(files, item, latestId) {
  if (latestId == null || item.id === latestId) return files;
  const at = files.findIndex((file) => file.id === latestId);
  if (at < 0) return [item];
  return files.map((file, index) => index === at ? item : file);
}

// 版の結びの行（{previous_id, document_id}）から、その原本の最新の版の id（新しい版が無ければ自分）。壊れた結び（輪）でも止まる
export function latestVersionId(rows, id) {
  const links = revisionLinks(rows);
  const seen = new Set([id]);
  let cur = id;
  for (let next = links.get(cur)?.nextId; next != null && !seen.has(next); next = links.get(cur)?.nextId) { seen.add(next); cur = next; }
  return cur;
}

// 落とされたファイルの数 → 受け取れないときの1行（1つなら null）
export function dropProblem(count) {
  if (!(count > 0)) return null;
  return count > 1 ? '1つだけ置けます' : null;
}

// 読み直しの世代。start(then) で印を受け取り、settle(印) は最後に始めた読み直しのときだけ、それまでに預かった移動（then）を全部返す
// （古い応答は一覧に採らず null。その then は捨てずに預かったまま、最後に採る結果で実行する）。fail(印) は最新の読み直しの失敗で、預かりは残す
export function requestGenerations() {
  let latest = 0;
  let pending = [];
  return {
    start: (then = null) => { latest += 1; if (typeof then === 'function') pending.push(then); return latest; },
    isLatest: (token) => token === latest,
    settle: (token) => {
      if (token !== latest) return null;
      const thens = pending;
      pending = [];
      return thens;
    },
    fail: (token) => token === latest,
  };
}
