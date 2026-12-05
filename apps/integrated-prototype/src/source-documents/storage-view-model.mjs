// 「置き場」の画面（BusinessDataStorage.jsx）の表示の純関数。受け口 GET /api/source-documents/storage の応答を、画面の語と並びに直す。
// 会社ルートの plans/2026-11-30-business-data-versions.md の Q4 案B。要件 FR-CORE-DATA-085。DB・R2 に触れない。「今」は引数で受け取る
export const KIND_LABELS = Object.freeze({sales_report: '売上報告', contract: '契約', estimate: '見積', invoice: '請求', receipt: '領収',
  bank_statement: '口座明細', schedule: '予定', script: '台本', budget: '予算', planning_deck: '企画書',
  delivery_guide: '納品', media: '映像', image: '画像', audio: '音声', other: 'その他'});
export const STAGE_LABELS = Object.freeze({upload: 'ドライブ → R2', versions: '前の版の取り込み', import: 'システムへの取り込み'});

// 大きさ（表示だけ。保存や計算に戻さない）
export function sizeText(bytes) {
  if (!Number.isSafeInteger(bytes) || bytes < 0) return '';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

// 日本時間の「11/30 14:02」
export function jstText(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const t = new Date(ms + 9 * 60 * 60 * 1000);
  const two = (n) => String(n).padStart(2, '0');
  return `${t.getUTCMonth() + 1}/${t.getUTCDate()} ${two(t.getUTCHours())}:${two(t.getUTCMinutes())}`;
}

// 「6時間前」「25分前」「2日前」
export function agoText(iso, now) {
  const ms = now.getTime() - Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) return `${Math.max(minutes, 0)}分前`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)}時間前`;
  return `${Math.floor(minutes / (24 * 60))}日前`;
}

// 上の帯。tone: ok（揃っている）・stop（止まっている。赤）・none（記録が無い）
export function syncBanner(sync, now) {
  if (!sync || sync.state === 'none') return {tone: 'none', tag: '同期の記録なし', big: 'まだ同期していません', line: ''};
  const last = sync.lastRun;
  if (sync.state === 'ok') return {tone: 'ok', tag: '揃っています', big: 'ドライブ ＝ R2 ＝ システム', line: `最後の同期 ${jstText(last.ranAt)}`};
  const okPart = sync.lastOkAt ? `最後に揃った ${jstText(sync.lastOkAt)}（${agoText(sync.lastOkAt, now)}）` : '一度も揃っていません';
  const reason = last.status === 'failed' ? `止まった段: ${STAGE_LABELS[last.stage] ?? last.stage}` : 'PC が眠っているか、同期が動いていません';
  return {tone: 'stop', tag: '! 止まっています', big: 'ドライブ ≠ システム', line: `${okPart} ・ ${reason}`};
}

// フォルダの表の行。割合の棒は最も大きいフォルダを 100 とした幅（表示だけ）
export function folderRows(folders) {
  const max = folders.reduce((m, f) => Math.max(m, f.bytes), 0);
  return folders.map((f) => ({...f, label: f.folder === '' ? '（直下）' : f.folder, size: sizeText(f.bytes), width: max > 0 ? (f.bytes / max) * 100 : 0}));
}

export function kindRows(kinds) {
  return kinds.map((k) => ({...k, label: KIND_LABELS[k.kind] ?? k.kind, size: sizeText(k.bytes)}));
}

// 同期の記録の行
export function runRows(runs) {
  return runs.map((run) => ({id: run.id, at: jstText(run.ranAt), ...run.counts,
    result: run.status === 'ok' ? '済み' : `止まった（${STAGE_LABELS[run.stage] ?? run.stage}）`, failed: run.status !== 'ok'}));
}
