// 報酬の画面（ページ ID `報酬`、`?p=compensation`。要件 FR-ACCT-COMP-009）の論理。DB と画面を読まない純関数:
// 受け口 GET /api/accounting/compensation の行と表 → 共通の表（EditSheet）の行と列、変えたセル → 送る本文（足す・取消と置き換え）、
// 月の書き方のそろえ方、上の1行（期間の報酬・利益額・利益額−報酬）。
// 記録は追記だけ: 保存した行を直すと取消と置き換えの行、消すと取消。戻すでは送らない。金額は整数の円で、和は受け口が出す
import {MAX_COMPENSATION_ROWS} from './compensation-model.mjs';

export const MARKS = Object.freeze({unverified: '未確認', reviewed: '確認済', draft: '未保存', reversed: '取消', aiUnverified: 'AI・未確認'});
export const EDIT_FIELDS = Object.freeze(['month', 'kind', 'amount', 'paidOn', 'basis', 'status']);
export const FIELD_LABELS = Object.freeze({month: '月', kind: '種類', amount: '額', paidOn: '支給日', basis: '根拠', status: '状態'});
export const REQUIRED_FIELDS = Object.freeze(['month', 'kind', 'amount', 'basis']);
export const ROW_KEY_PREFIX = 'row:';
const DRAFT_KEY_PREFIX = 'new:';

const blank = (value) => value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
const text = (value) => (blank(value) ? '' : String(value).trim());
const toHalf = (value) => String(value).replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));

// 月の書き方をそろえる（2026-11・2026/11・2026.11・2026年11月・全角の数字）。読めなければ元の文字のまま返し、受け口が断る
export function normalizeMonth(value) {
  const raw = toHalf(text(value));
  const match = raw.match(/^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*月?$/);
  if (!match) return raw;
  const month = Number(match[2]);
  return month >= 1 && month <= 12 ? `${match[1]}-${String(month).padStart(2, '0')}` : raw;
}

export const kindOptions = (kinds = []) => kinds.map((kind) => ({value: kind.key, label: kind.label}));
export const statusOptions = (statuses = {}) => Object.entries(statuses).map(([value, label]) => ({value, label}));

// 保存した行（受け口の rows の1行）の札。取消の行と取り消された行は「取消」、AI が委任で入れた未確認の行は「AI・未確認」（FR-ACCT-COMP-013）
const markOf = (row) => {
  if (!row.live) return MARKS.reversed;
  if (row.enteredByAi && row.status === 'unverified') return MARKS.aiUnverified;
  return MARKS[row.status] ?? row.status;
};

// 保存した行（受け口の rows の1行）→ 表の行。取消の行と取り消された行は読むだけにする
export function detailRow(row) {
  return {
    id: `${ROW_KEY_PREFIX}${row.id}`, rowId: row.id, month: row.month, kind: row.kind, amount: row.amountYen, paidOn: row.paidOn ?? '', basis: row.basis,
    status: row.status, mark: markOf(row), live: Boolean(row.live),
  };
}

export const detailRows = (rows = []) => rows.map(detailRow);

// 明細に並べる保存した行と、隠した取消の行の数。既定はいま効いている行だけで、取消の行と取り消された行は showReversed のときだけ並べる
// （状態を直すと取消と置き換えの行が足され、表が3倍に見えるため。代表 2026-11-28「１だけでいいですよ」）
export function visibleDetailRows(saved = [], {showReversed = false} = {}) {
  const all = detailRows(saved);
  const live = all.filter((row) => row.live);
  return {rows: showReversed ? all : live, hidden: all.length - live.length};
}

export function draftRow(n, {month = ''} = {}) {
  return {id: `${DRAFT_KEY_PREFIX}${n}`, draft: true, month, kind: '', amount: null, paidOn: '', basis: '', status: 'reviewed', mark: MARKS.draft, live: false};
}

export const isDraft = (row) => row?.draft === true;
const isBlankDraft = (row) => ['month', 'kind', 'amount', 'paidOn', 'basis'].every((field) => blank(row[field]));
export const draftReady = (row) => REQUIRED_FIELDS.every((field) => !blank(row[field]));

// 下書き・置き換えの行 → 足す行の本文
export function entryFromRow(row) {
  return {month: normalizeMonth(row.month), kind: row.kind, amountYen: row.amount, paidOn: blank(row.paidOn) ? null : text(row.paidOn), basis: text(row.basis), status: row.status || 'unverified'};
}

export const reverseReason = (fields = []) => `表で直した: ${EDIT_FIELDS.filter((field) => fields.includes(field)).map((field) => FIELD_LABELS[field]).join('・')}`;

// 部品が渡した変更 → 送るもの。saved は受け口の rows。
// - 下書き: 1つでもさわったら、欄のそろった下書きを全部足す（50行ずつ）
// - 保存した行（いまの行だけ）: 直した行ごとに取消と置き換えを1つ。必須の欄を空にした変更は送らず理由を返す
// - 戻す（action 'undo'）: 下書きだけに当てる
export function planChange({edits = [], action = 'edit', rows = [], saved = []} = {}) {
  const drafts = rows.filter(isDraft).filter((row) => !isBlankDraft(row));
  const draftKeys = new Set(rows.filter(isDraft).map((row) => row.id));
  const touched = edits.some((edit) => draftKeys.has(edit.key));
  const ready = touched ? drafts.filter(draftReady) : [];
  const posts = [];
  for (let at = 0; at < ready.length; at += MAX_COMPENSATION_ROWS) {
    const group = ready.slice(at, at + MAX_COMPENSATION_ROWS);
    posts.push({keys: group.map((row) => row.id), entries: group.map(entryFromRow)});
  }
  const replaces = [];
  const errors = [];
  if (action !== 'undo') {
    const fieldsByKey = new Map();
    for (const edit of edits) {
      if (edit.type !== 'cell' || !String(edit.key).startsWith(ROW_KEY_PREFIX) || !EDIT_FIELDS.includes(edit.field)) continue;
      if (!fieldsByKey.has(edit.key)) fieldsByKey.set(edit.key, new Set());
      fieldsByKey.get(edit.key).add(edit.field);
    }
    const byId = new Map(saved.map((row) => [row.id, row]));
    const rowByKey = new Map(rows.map((row) => [row.id, row]));
    for (const [key, set] of fieldsByKey) {
      const row = rowByKey.get(key);
      const original = row ? byId.get(row.rowId) : null;
      if (!row || !original) continue;
      if (!original.live) {
        errors.push({key, message: '取り消した行は直せません。新しい行を足してください'});
        continue;
      }
      const before = detailRow(original);
      const fields = [...set].filter((field) => text(before[field]) !== text(row[field]));
      if (!fields.length) continue;
      const empty = REQUIRED_FIELDS.filter((field) => blank(row[field]));
      if (empty.length) {
        errors.push({key, message: `${empty.map((field) => FIELD_LABELS[field]).join('・')}は空にできません（行ごと消すときは「取り消す」）`});
        continue;
      }
      replaces.push({key, rowId: original.id, body: {reason: reverseReason(fields), replacement: entryFromRow(row)}});
    }
  }
  return {drafts, posts, replaces, errors};
}

export function rowIdOfKey(key) {
  const raw = String(key ?? '');
  if (!raw.startsWith(ROW_KEY_PREFIX)) return null;
  const id = raw.slice(ROW_KEY_PREFIX.length);
  return /^\d+$/.test(id) && Number(id) > 0 ? Number(id) : null;
}

// 取消の対象: 選んだ行のうち、いまの行
export function reverseTargets({saved = [], rowKeys = []} = {}) {
  const live = new Set(saved.filter((row) => row.live && row.reversesId === null).map((row) => row.id));
  const rowIds = [...new Set(rowKeys.map(rowIdOfKey).filter((id) => id !== null))].filter((id) => live.has(id));
  return {rowIds, count: rowIds.length};
}

// 明細の列（EditSheet の列の形）。直せるのは月・種類・額・支給日・根拠・状態
export function detailColumns({kinds = [], statuses = {}, year} = {}) {
  return [
    {key: 'month', label: '月', width: 100},
    {key: 'kind', label: '種類', type: 'choice', width: 200, options: kindOptions(kinds)},
    {key: 'amount', label: '額', type: 'yen', width: 130},
    {key: 'paidOn', label: '支給日', type: 'date', year, width: 110},
    {key: 'basis', label: '根拠', width: 240},
    {key: 'status', label: '状態', type: 'choice', width: 110, options: statusOptions(statuses)},
    {key: 'mark', label: '札', width: 90, readOnly: true, badge: (row) => (row.mark === MARKS.draft ? 'stop' : row.mark === MARKS.reviewed ? 'weak' : 'plain')},
  ];
}

const monthLabel = (month) => {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month ?? ''));
  return match ? `${match[1]}/${Number(match[2])}` : String(month ?? '');
};

// 月別のシート（読むだけ）: 行＝種類・報酬計・利益額・利益額−報酬、列＝月と期間の計。利益額は会社全体を見られる人だけ
export function monthlySheet(view) {
  const months = view?.months ?? [];
  const columns = [{key: 'label', label: '項目', width: 220},
    ...months.map((month, i) => ({key: `m${i}`, label: monthLabel(month), type: 'yen', width: 120, total: 'none'})),
    {key: 'total', label: '計', type: 'yen', width: 130, total: 'none'}];
  const line = (id, label, amounts, total, extra = {}) => ({id, label, ...Object.fromEntries(amounts.map((v, i) => [`m${i}`, v])), total, ...extra});
  const rows = [
    ...(view?.kinds ?? []).map((kind) => line(`kind:${kind.kind}`, kind.label, kind.amounts, kind.total)),
    line('total', '報酬計', view?.total?.amounts ?? [], view?.total?.total ?? 0),
  ];
  if (view?.profit) {
    rows.push(line('profit', '利益額', view.profit.amounts, view.profit.total));
    rows.push(line('margin', '利益額−報酬', view.margin.amounts, view.margin.total));
  }
  return {columns, rows};
}

// 上の1行: 期間の報酬・利益額・利益額−報酬（負なら赤字の印）
export function headline(view) {
  const margin = view?.margin?.total ?? null;
  return {months: (view?.months ?? []).length, compensation: view?.total?.total ?? 0, profit: view?.profit?.total ?? null, margin, deficit: margin !== null && margin < 0};
}

export function failureText(error) {
  const message = String(error?.message || '保存できませんでした');
  const details = Array.isArray(error?.details) ? error.details : Array.isArray(error?.details?.errors) ? error.details.errors : [];
  const first = details.find((item) => item && typeof item.message === 'string');
  return first && !message.includes(first.message) ? `${message}（${first.message}）` : message;
}
