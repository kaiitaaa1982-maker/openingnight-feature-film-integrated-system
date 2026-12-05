// Google の文書の目印の一覧（代表の PC の同期の道具が手元に書く gdrive-index-*.tsv。core scripts/ops/business-data-gdrive.mjs）を読む純関数と、
// 目印の行から写しを引くときの決まり（会社ルートの plans/2026-11-22-source-viewer.md の手順8、手順書17 の手順12e。FR-CORE-DATA-076・077）。
// DB・R2・受け口・DOM・時刻には触れない。
//
// - 一覧の列は 場所・ファイル ID・種類・最終更新・版・写しのキー・状態・印 の8列。使うのは場所・ファイル ID・種類・最終更新の4つだけ。
//   一覧の写しのキー・状態は信じない（キーは受け口が gdriveKey で作り直す。写しの有無は置き場に聞く）
// - 道具は表の計算ソフトで式に読まれないよう = + - @ で始まる欄の先頭に ' を付けて書く（tsvCell）。読むときに外す
// - 同じ文書（ファイル ID）が2行以上あれば、最終更新のいちばん新しい行だけを採る（古い版の写しを指す行を作らない）
import {businessDataKeyAllowed} from './business-data-keys-model.mjs';
import {sourceDocumentLocationError} from './source-document-names-model.mjs';
import {gdriveExportForPointer, gdriveKey} from './derived-copy-model.mjs';

// 一覧の文字数の上限。1回に入れる行は 400 まで（gdrive-documents-store.mjs の MAX_GDRIVE_INDEX_ROWS。D1 の1回の batch の 500 文から100を残す）。
// 1行は 場所（フォルダ5段×約30字＋名前でふつう300字まで）・ファイル ID（44字）・種類・最終更新（24字）・版・写しのキー（約90字）・状態・印で約510字なので、
// 余裕を見て1行640字 × 400行 = 256,000字。これを超える本文は読まずに 413（JSON の本文そのものはアプリ全体の上限 512,000 バイトで先に止まる）
export const GDRIVE_INDEX_MAX_CHARS = 400 * 640;
// 断った行を応答に載せる数（先頭から）。総数は counts.rejected
export const REJECTED_SHOWN = 50;
export const GDRIVE_INDEX_HEADER = 'location\tfile_id\tkind\tmodified_time\tversion\tkey\tstate\tnote';
const KINDS = new Set(['docx', 'xlsx', 'pptx']);
const FILE_ID = /^[A-Za-z0-9_-]{10,128}$/;
const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

// 道具の tsvCell の逆（' のあとが = + - @ のときだけ外す）
export const untsvCell = (text) => (/^'[=+\-@]/.test(text) ? text.slice(1) : text);

// 最終更新を UTC・ミリ秒までの ISO 8601（24字）に揃える。読めなければ null。
// 年月日と時分秒を組み立て直して一致を確かめ、存在しない日付（2月30日）・24時・60秒・繰り上がる時差は壊れた行として断る（Date.parse は繰り上げて読むので使わない）
export function normalizedModifiedTime(value) {
  const match = RFC3339.exec(String(value ?? ''));
  if (!match) return null;
  const [, y, mo, d, h, mi, s, fraction = '', zone] = match;
  const [year, month, day, hour, minute, second] = [y, mo, d, h, mi, s].map(Number);
  const local = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (local.getUTCFullYear() !== year || local.getUTCMonth() !== month - 1 || local.getUTCDate() !== day
    || local.getUTCHours() !== hour || local.getUTCMinutes() !== minute || local.getUTCSeconds() !== second) return null;
  let offset = 0;
  if (zone !== 'Z') {
    const [zh, zm] = zone.slice(1).split(':').map(Number);
    if (zh > 23 || zm > 59) return null;
    offset = (zone[0] === '-' ? -1 : 1) * (zh * 60 + zm);
  }
  const millis = local.getTime() + Number((fraction.slice(1) + '000').slice(0, 3)) - offset * 60000;
  const iso = new Date(millis).toISOString();
  return iso.length === 24 ? iso : null;
}

// → 有効な行の配列（{location, fileId, kind, modifiedTime}）。断った行は配列の rejected（非列挙）に {line, reason}。
// 行番号は見出し・空行も含む元の番号。同じファイル ID の古い行は superseded（非列挙）に数える
export function parseGdriveIndex(text) {
  if (typeof text !== 'string') throw new TypeError('一覧は TSV の文字列で渡してください');
  const rows = [];
  const rejected = [];
  let superseded = 0;
  Object.defineProperty(rows, 'rejected', {value: rejected});
  const lines = text.replace(/^﻿/, '').split(/\r\n|\n|\r/);
  if (lines.at(-1) === '') lines.pop();
  const latest = new Map();
  for (const [index, line] of lines.entries()) {
    if (index === 0 && line === GDRIVE_INDEX_HEADER) continue;
    const columns = line.split('\t');
    if (columns.length !== 8) { rejected.push({line: index + 1, reason: '一覧は場所・ファイル ID・種類・最終更新・版・写しのキー・状態・印の8列にしてください'}); continue; }
    const [location, fileId, kind, modified] = columns.slice(0, 4).map(untsvCell);
    const reasons = [];
    if (!businessDataKeyAllowed(location)) reasons.push('場所は current/ で始まる置き場のキーにしてください');
    else {
      const locationError = sourceDocumentLocationError(location);
      if (locationError) reasons.push(locationError);
    }
    if (!FILE_ID.test(fileId)) reasons.push('ファイル ID は英数字と - _ の10〜128字にしてください');
    if (!KINDS.has(kind)) reasons.push('種類は docx・xlsx・pptx のどれかにしてください');
    else if (gdriveExportForPointer(location)?.kind !== kind) reasons.push('場所の拡張子（.gdoc・.gsheet・.gslides）と種類が合いません');
    const modifiedTime = normalizedModifiedTime(modified);
    if (!modifiedTime) reasons.push('最終更新は時差を含む RFC 3339 の日時にしてください');
    if (reasons.length) { rejected.push({line: index + 1, reason: reasons.join('。')}); continue; }
    const row = {location, fileId, kind, modifiedTime};
    // 同じ文書は最終更新の新しい行。同じ最終更新なら一覧の後ろの行が勝つ（DB の「後から取り込んだ行が勝つ」と揃える）
    const known = latest.get(fileId);
    if (known && known.modifiedTime > modifiedTime) { superseded += 1; continue; }
    if (known) superseded += 1;
    latest.set(fileId, row);
  }
  rows.push(...latest.values());
  Object.defineProperty(rows, 'superseded', {value: superseded});
  return rows;
}

// 同じ文書の行のうち、いま使う1行（最終更新がいちばん新しい行、同じなら後から取り込んだ＝revision の大きい行）。行は DB の形（modified_time・revision）
export function latestGdriveRow(rows) {
  let best = null;
  for (const row of rows || []) {
    if (!best || row.modified_time > best.modified_time || (row.modified_time === best.modified_time && Number(row.revision) > Number(best.revision))) best = row;
  }
  return best;
}

// 目印の行から写しのキー（サーバーが決めた行の値だけで作る。画面から届いた値は使わない）
export const gdriveCopyKey = (row) => gdriveKey(row.file_id, row.modified_time, row.kind);

// 写しを返すときの名前（目印の名前の拡張子を写しの拡張子に替える。企画書.gdoc → 企画書.docx）
export function gdriveCopyFileName(location, kind) {
  const name = String(location ?? '').split('/').at(-1) || 'document';
  const dot = name.lastIndexOf('.');
  return `${dot > 0 ? name.slice(0, dot) : name}.${kind}`;
}

// 置き場の木に並べる1件（GET /api/source-documents/tree の items に足す）。id は原本の行と重ならない文字（g<行の id>）。
// 大きさ・SHA-256 は持たない（写しの大きさは置き場に聞くまで分からない）。結び付きは数えない（linkedCount: null）
export function gdriveTreeItem(row) {
  const location = row.location;
  // fileIdTail: 同じ場所に別の文書が2つあるとき、詳細で見分けるためのドライブのファイル ID の末尾
  return {id: `g${Number(row.id)}`, gdrive: true, viewAs: row.kind, fileName: location.split('/').at(-1), location, sha256: null, fileIdTail: String(row.file_id ?? '').slice(-6),
    byteLength: null, kind: 'other', receivedOn: String(row.modified_time).slice(0, 10), modifiedTime: row.modified_time,
    links: [], ownLinkedCount: 0, previousId: null, nextId: null, version: 1, previousLinks: [], linkedCount: null, unlinked: false};
}

// 画面の id（g12）→ 行の id。形が違えば null
export function gdriveRowId(value) {
  const match = /^g([1-9]\d{0,15})$/.exec(String(value ?? ''));
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) ? id : null;
}
