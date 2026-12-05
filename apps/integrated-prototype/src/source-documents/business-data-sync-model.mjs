// 置き場（R2）の状況と同期の記録の、入力の判定と集計だけを行う純関数。DB・R2・現在時刻には触れない（「今」は引数で受け取る）。
// 会社ルートの plans/2026-11-30-business-data-versions.md の手順4・5。要件 FR-CORE-DATA-085・086
import {unknownFieldErrors} from '../core/request-fields.mjs';
import {sourceKeyOfVersion} from './r2-versions-model.mjs';

export const SYNC_RUN_FIELDS = Object.freeze(['ranAt', 'status', 'stage', 'counts']);
export const SYNC_RUN_COUNT_FIELDS = Object.freeze(['uploadedNew', 'replaced', 'unchanged', 'importedNew', 'versionsNew', 'rejected']);
export const SYNC_STAGES = Object.freeze(['upload', 'versions', 'import']);
// 同期は1時間ごと。最後の済んだ同期がこれより前なら「止まっている」（PC が眠っている・同期が失敗し続けている）
export const SYNC_STALE_MS = 3 * 60 * 60 * 1000;
const ISO = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,7})?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

// 同期を始めた日時は、受け口の「今」より先を受けない（先の日時を送ると「揃っています」が続いてしまう）。PC の時計のずれは10分まで許す
export const SYNC_FUTURE_MS = 10 * 60 * 1000;

// 同期の記録の本文を読む。{run, errors}。errors が空のときだけ run を使う。now は受け口の「今」
export function normalizeSyncRun(input, now = null) {
  const errors = [];
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return {run: null, errors: [{field: null, message: '本文は JSON のオブジェクトにしてください'}]};
  errors.push(...unknownFieldErrors(input, SYNC_RUN_FIELDS));
  const {ranAt, status, stage = null, counts = {}} = input;
  if (typeof ranAt !== 'string' || !ISO.test(ranAt) || !Number.isFinite(Date.parse(ranAt))) errors.push({field: 'ranAt', message: '同期を始めた日時を時差つきの ISO 8601 で入れてください'});
  else if (now && Date.parse(ranAt) - now.getTime() > SYNC_FUTURE_MS) errors.push({field: 'ranAt', message: '同期を始めた日時が今より先です。PC の時計を確かめてください'});
  if (!['ok', 'failed'].includes(status)) errors.push({field: 'status', message: 'status は ok か failed にしてください'});
  if (status === 'ok' && stage !== null) errors.push({field: 'stage', message: '済んだ同期に止まった段は入れません'});
  if (status === 'failed' && !SYNC_STAGES.includes(stage)) errors.push({field: 'stage', message: `止まった段は ${SYNC_STAGES.join('・')} のどれかにしてください`});
  if (counts === null || typeof counts !== 'object' || Array.isArray(counts)) errors.push({field: 'counts', message: 'counts は件数のオブジェクトにしてください'});
  else {
    errors.push(...unknownFieldErrors(counts, SYNC_RUN_COUNT_FIELDS, {field: 'counts'}));
    for (const field of SYNC_RUN_COUNT_FIELDS) {
      const value = counts[field] ?? 0;
      if (!Number.isSafeInteger(value) || value < 0) errors.push({field: `counts.${field}`, message: '件数は0以上の整数にしてください'});
    }
  }
  if (errors.length) return {run: null, errors};
  return {run: {ranAt, status, stage: status === 'ok' ? null : stage,
    counts: Object.fromEntries(SYNC_RUN_COUNT_FIELDS.map((field) => [field, counts[field] ?? 0]))}, errors};
}

// 同期の状態。none: 記録が無い / ok: 最後の同期が済み、3時間以内 / stopped: 最後の同期が止まった、か最後の済んだ同期が3時間より前
// runs は新しい順。戻り値は {state, lastRun, lastOkAt}
export function syncState(runs, now) {
  if (!runs.length) return {state: 'none', lastRun: null, lastOkAt: null};
  const lastRun = runs[0];
  const lastOk = runs.find((run) => run.status === 'ok') ?? null;
  const lastOkAt = lastOk?.ranAt ?? null;
  const fresh = lastOkAt != null && now.getTime() - Date.parse(lastOkAt) <= SYNC_STALE_MS;
  return {state: lastRun.status === 'ok' && fresh ? 'ok' : 'stopped', lastRun, lastOkAt};
}

// 場所のフォルダ（current/ を外した上から2段まで）。前の版（versions/）は元の場所のフォルダに数える。置き場の外は null
export function storageFolderOf(location) {
  const source = typeof location === 'string' && location.startsWith('versions/') ? sourceKeyOfVersion(location) : location;
  if (typeof source !== 'string' || !source.startsWith('current/')) return null;
  const folders = source.slice('current/'.length).split('/').slice(0, -1);
  return folders.length ? folders.slice(0, 2).join('/') : '';
}

const isVersion = (row) => row.superseded || (typeof row.location === 'string' && row.location.startsWith('versions/'));

// 置き場の状況。rows は store の readSourceStorageRows の行。原本＝最新の版（置き換えられていない・versions/ に無い）、前の版＝それ以外、大きさ＝全部の和。
// フォルダは大きさの大きい順、種類は件数の多い順。置き場（current/・versions/）の外の原本は数えない
export function storageSummary(rows) {
  const totals = {documents: 0, versions: 0, bytes: 0};
  const folders = new Map();
  const kinds = new Map();
  for (const row of rows) {
    const folder = storageFolderOf(row.location);
    if (folder == null) continue;
    const version = isVersion(row);
    totals.bytes += row.byteLength;
    totals[version ? 'versions' : 'documents'] += 1;
    if (!folders.has(folder)) folders.set(folder, {folder, documents: 0, versions: 0, bytes: 0});
    const f = folders.get(folder);
    f.bytes += row.byteLength;
    f[version ? 'versions' : 'documents'] += 1;
    if (!version) {
      if (!kinds.has(row.kind)) kinds.set(row.kind, {kind: row.kind, documents: 0, bytes: 0});
      const k = kinds.get(row.kind);
      k.documents += 1;
      k.bytes += row.byteLength;
    }
  }
  const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return {totals,
    folders: [...folders.values()].sort((a, b) => b.bytes - a.bytes || byName(a.folder, b.folder)),
    kinds: [...kinds.values()].sort((a, b) => b.documents - a.documents || byName(a.kind, b.kind))};
}
