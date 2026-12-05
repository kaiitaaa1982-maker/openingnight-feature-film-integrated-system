// 置き場（R2）の前の版の目録（_manifest/versions.tsv）の読み取りと、版の結びの決め方だけを行う純関数。R2・DB・現在時刻には触れない。
// 会社ルートの plans/2026-11-30-business-data-versions.md の手順2〜4。要件 docs/requirements/core/data-platform.md の FR-CORE-DATA-082〜084。
// ドライブで上書きしたファイルの前の版は、Upload（core の scripts/ops/business-data-r2.ps1）が current/ から versions/ へ写してから置き換え、この目録に1行足す。
//   キーの形: versions/<current/ からの場所>/<日本時間 YYYYMMDD-HHMMSS>_<SHA-256 の先頭12字><拡張子>（例 versions/ORG/企画/企画書.pptx/20261130-140200_0123456789ab.pptx）
//   元のキー（source_key）はキーから一意に決まる（versions/ を current/ に、最後の部品を外す）。目録の source_key がそれと違う行は断る
import {fileNameForKey, kindForKey, receivedOnForUpload} from './r2-manifest.mjs';
import {sourceDocumentLocationError} from './source-document-names-model.mjs';

export const VERSIONS_HEADER = 'key\tsize\tsha256\tuploaded_at\tsource_key\treplaced_at';
const STAMP = /^(\d{8}-\d{6})_([0-9a-f]{12})(\.[^./]+)?$/;

const partsOk = (parts) => parts.every((part) => part !== '' && part !== '.' && part !== '..');

// 前の版のキーか（形だけ。versions/ の下に元の場所と、日時_ハッシュの名前）
export function versionKeyAllowed(key) {
  if (typeof key !== 'string' || !key.startsWith('versions/') || key.length > 1024 || /[\u0000-\u001f\\]/.test(key)) return false;
  const parts = key.split('/').slice(1);
  return parts.length >= 2 && partsOk(parts) && STAMP.test(parts.at(-1));
}

// 前の版のキーから、元のキー（current/ の下）を出す。形が違えば null
export function sourceKeyOfVersion(key) {
  if (!versionKeyAllowed(key)) return null;
  return `current/${key.split('/').slice(1, -1).join('/')}`;
}

// 元のキー・置き換えた日時（YYYYMMDD-HHMMSS）・前の版の SHA-256 から、前の版のキー（Upload と同じ形。試験と手順書の見本に使う）
export function versionKeyFor(sourceKey, stamp, sha256) {
  const name = sourceKey.split('/').at(-1);
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && dot < name.length - 1 ? name.slice(dot) : '';
  return `versions/${sourceKey.slice('current/'.length)}/${stamp}_${sha256.slice(0, 12)}${ext}`;
}

// 戻り値は有効行の配列。断った行は配列の rejected（非列挙）に {line, reason} で付ける。行番号は見出し・空行も含む元の番号
// 各行は {key, byteLength, sha256, uploadedAt, sourceKey, replacedAt}
export function parseVersionsManifest(text) {
  if (typeof text !== 'string') throw new TypeError('前の版の目録は TSV の文字列で渡してください');
  const rows = [];
  const rejected = [];
  Object.defineProperty(rows, 'rejected', {value: rejected});
  const lines = text.replace(/^﻿/, '').split(/\r\n|\n|\r/);
  if (lines.at(-1) === '') lines.pop();
  for (const [index, line] of lines.entries()) {
    if (index === 0 && line === VERSIONS_HEADER) continue;
    const columns = line.split('\t');
    if (columns.length !== 6) {
      rejected.push({line: index + 1, reason: '前の版の目録はキー・大きさ・SHA-256・上げた日時・元のキー・置き換えた日時の6列にしてください'});
      continue;
    }
    const [key, size, sha256, uploadedAt, sourceKey, replacedAt] = columns;
    const reasons = [];
    if (!versionKeyAllowed(key)) reasons.push('キーは versions/<元の場所>/<日時>_<SHA-256 の先頭12字> の形にしてください');
    else if (sourceKeyOfVersion(key) !== sourceKey) reasons.push('元のキーが前の版のキーの場所と合いません');
    if (key.length > 500) reasons.push('キーは外の置き場の上限500字以内にしてください');
    const locationError = sourceDocumentLocationError(key);
    if (locationError) reasons.push(locationError);
    if (!sourceKey.startsWith('current/')) reasons.push('元のキーは current/ で始めてください');
    if (!/^\d+$/.test(size) || !Number.isSafeInteger(Number(size)) || Number(size) <= 0) reasons.push('大きさはバイト単位の正の安全な整数にしてください');
    if (!/^[0-9a-f]{64}$/.test(sha256)) reasons.push('SHA-256 は16進64字の小文字にしてください');
    else if (versionKeyAllowed(key) && STAMP.exec(key.split('/').at(-1))[2] !== sha256.slice(0, 12)) reasons.push('キーのハッシュと SHA-256 が合いません');
    try { fileNameForKey(sourceKey); } catch (error) { reasons.push(error.message); }
    try { receivedOnForUpload(uploadedAt); } catch (error) { reasons.push(error.message); }
    try { receivedOnForUpload(replacedAt); } catch { reasons.push('置き換えた日時は実在する日時と時差を含む ISO 8601 で入れてください'); }
    if (reasons.length) rejected.push({line: index + 1, reason: reasons.join('。')});
    else rows.push({key, byteLength: Number(size), sha256, uploadedAt, sourceKey, replacedAt});
  }
  return rows;
}

// 前の版の行を原本として登録するときの名前・種類・受けた日（名前と種類は元のキーから。前の版のキーの名前は日時とハッシュなので使わない）
export function versionDocumentInput(row) {
  return {kind: kindForKey(row.sourceKey), fileName: fileNameForKey(row.sourceKey), receivedOn: receivedOnForUpload(row.uploadedAt)};
}

// 1行の扱い。doc は同じ中身の原本（{id, storage, external_location}。いまの場所）か null。
// new: 新しく登録する / duplicate: 既に前の版の場所にある / move: 元のキーにあるので前の版の場所へ移す / elsewhere: 同じ中身が別の場所にある（動かさず、版の鎖にも入れない）
export function versionRowAction(row, doc) {
  if (!doc) return 'new';
  if (doc.storage !== 'external') return 'elsewhere';
  if (doc.external_location === row.key) return 'duplicate';
  if (doc.external_location === row.sourceKey) return 'move';
  return 'elsewhere';
}

// 元のキーごとの古い順の並び（置き換えた日時、同じなら上げた日時、同じなら目録の順）
export function versionGroups(rows) {
  const groups = new Map();
  rows.forEach((row, order) => {
    if (!groups.has(row.sourceKey)) groups.set(row.sourceKey, []);
    groups.get(row.sourceKey).push({row, order});
  });
  const at = (value) => Date.parse(value);
  return [...groups.entries()].map(([sourceKey, list]) => ({sourceKey,
    rows: list.sort((a, b) => at(a.row.replacedAt) - at(b.row.replacedAt) || at(a.row.uploadedAt) - at(b.row.uploadedAt) || a.order - b.order).map((item) => item.row)}));
}

// 足す版の結び。chains は原本の id の古い順の並び（null は飛ばす）の配列。revisions はいまある結び（{previous_id, document_id}）。
// 結ぶのは、隣り合う2つで、古い方の id が小さく（DB の CHECK）、古い方がまだどれの前の版でもなく、新しい方がまだどれの新しい版でもないときだけ。
// 戻り値は {links: [{previousId, documentId}], existing: 既に同じ結びがあった数, skipped: 結べなかった数}
export function versionLinks(chains, revisions = []) {
  const asPrevious = new Map(revisions.map((r) => [Number(r.previous_id), Number(r.document_id)]));
  const asDocument = new Set(revisions.map((r) => Number(r.document_id)));
  const links = [];
  let existing = 0;
  let skipped = 0;
  for (const chain of chains) {
    const ids = [];
    for (const id of chain) if (id != null && ids.at(-1) !== id) ids.push(id);
    for (let i = 1; i < ids.length; i += 1) {
      const previousId = ids[i - 1];
      const documentId = ids[i];
      if (asPrevious.get(previousId) === documentId) { existing += 1; continue; }
      if (previousId >= documentId || asPrevious.has(previousId) || asDocument.has(documentId)) { skipped += 1; continue; }
      links.push({previousId, documentId});
      asPrevious.set(previousId, documentId);
      asDocument.add(documentId);
    }
  }
  return {links, existing, skipped};
}
