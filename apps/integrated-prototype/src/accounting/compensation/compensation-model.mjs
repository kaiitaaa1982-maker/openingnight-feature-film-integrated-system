// 報酬の行（フェーズ1 #17「報酬と利益の並び」。要件 docs/requirements/accounting/compensation.md）の純関数。
// 入力の読み取り、取消を除いたいまの行、本人の月×種類の表と年の列、会社の PL へ渡す月×科目の合計、期間ごとの12か月の合計を導く。
// DB・時刻・環境変数を読まない（docs/rules/architecture.md）。額は整数の円で、足し算は sumOf（BigInt）で行う
import {addMonth, isMonth, monthsFromTo, sumOf} from '../../reports/pl-bs-model.mjs';
import {unknownFieldErrors} from '../../core/request-fields.mjs';

export const COMPENSATION_DEFINITION_VERSION = 'compensation.2026-11-25';
export const MAX_COMPENSATION_ROWS = 50;
export const MAX_COMPENSATION_YEN = 1000000000;
// 受け口の本文で受け付ける欄（docs/rules/architecture.md「受け口の本文の知らない欄」。FR-ACCT-COMP-010）
export const ENTRY_FIELDS = Object.freeze(['month', 'kind', 'amountYen', 'paidOn', 'basis', 'status']);
export const ADD_FIELDS = Object.freeze(['entries', 'ownerUserId']);
export const DELEGATION_FIELDS = Object.freeze(['allowed']);
export const REVERSE_FIELDS = Object.freeze(['reason', 'replacement']);

// 報酬の種類と、会社の PL で載せる科目（DEFAULT_ACCOUNTS の code。src/reports/pl-bs-model.mjs）。
// 給与は基本給・職能手当（日割りを含む）、時間外は時間外・深夜。通勤費は旅費交通費、ほかは給与手当。会社が負担する社会保険（法定福利費 6230）は明細に無いので、この表では持たない
export const COMPENSATION_KINDS = Object.freeze([
  {key: 'salary', label: '給与', accountCode: '6220'},
  {key: 'overtime', label: '時間外', accountCode: '6220'},
  {key: 'rent_allowance', label: '家賃補助', accountCode: '6220'},
  {key: 'other_allowance', label: '手当', accountCode: '6220'},
  {key: 'commute', label: '通勤費', accountCode: '6270'},
].map((row) => Object.freeze(row)));
const KIND = new Map(COMPENSATION_KINDS.map((row) => [row.key, row]));
export const STATUS_LABELS = Object.freeze({unverified: '未確認', reviewed: '確認済み'});
export const COMPENSATION_NOTES = Object.freeze({
  employer_insurance: '会社が負担する社会保険（法定福利費）は給与明細に無いので入れていません。PL では手入力の「法定福利費」で補ってください',
  profit_scope: '利益額は会社への利益額（計上の基準・税別・給与を引く前）で、会社全体を見る権限がある人にだけ並べます。売上・経費の記録の無い月は0円です',
  unverified: '未確認の行を含みます',
  ai_entered: 'AI が入れた行を含みます（未確認。確かめたら状態を確認済みに直してください）',
});

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
// 実在する日付か（2026-02-31・2026-04-31 を断る）。暦の計算だけで、時刻・時差を読まない
export function isRealDate(value) {
  if (!DATE.test(String(value ?? ''))) return false;
  const [y, m, d] = String(value).split('-').map(Number);
  const days = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  return d <= days;
}

function text(value, max) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length >= 1 && trimmed.length <= max ? trimmed : null;
}

// 送られた行（[{month, kind, amountYen, paidOn, basis, status}]）を読む。誤りは行ごとに返し、1つでもあれば rows を返さない
export function readCompensationEntries(input) {
  const unknown = unknownFieldErrors(input, ADD_FIELDS);
  if (unknown.length) return {ok: false, errors: unknown.map((e) => ({row: 0, field: e.field, message: `${e.field}: ${e.message}`}))};
  const owner = input?.ownerUserId;
  if (owner !== undefined && owner !== null && !(Number.isSafeInteger(owner) && owner > 0)) {
    return {ok: false, errors: [{row: 0, field: 'ownerUserId', message: 'ownerUserId は利用者の id（1以上の整数）で送ってください'}]};
  }
  const list = Array.isArray(input?.entries) ? input.entries : null;
  if (!list || !list.length) return {ok: false, errors: [{row: 0, field: 'entries', message: '入れる行を1行以上送ってください'}]};
  if (list.length > MAX_COMPENSATION_ROWS) return {ok: false, errors: [{row: 0, field: 'entries', message: `1回に入れられるのは${MAX_COMPENSATION_ROWS}行までです`}]};
  const errors = [];
  const rows = list.map((raw, index) => {
    const row = index + 1;
    const fail = (field, message) => errors.push({row, field, message: `${row}行目: ${message}`});
    for (const e of unknownFieldErrors(raw, ENTRY_FIELDS)) fail(e.field, `${e.field}: ${e.message}`);
    const month = String(raw?.month ?? '');
    if (!isMonth(month)) fail('month', '月を「2026-11」の形で入れてください（働いた月）');
    const kind = String(raw?.kind ?? '');
    if (!KIND.has(kind)) fail('kind', `種類は ${COMPENSATION_KINDS.map((k) => k.label).join('・')} のどれかです`);
    const amount = raw?.amountYen;
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_COMPENSATION_YEN) fail('amountYen', '額を1円以上の整数の円で入れてください');
    const paidOn = raw?.paidOn === undefined || raw?.paidOn === null || raw?.paidOn === '' ? null : String(raw.paidOn);
    if (paidOn !== null && !isRealDate(paidOn)) fail('paidOn', '支給日を「2026-11-25」の形で入れてください（無ければ空欄）');
    const basis = text(raw?.basis, 500);
    if (!basis) fail('basis', '根拠（明細の名前・計算の仕方）を500文字以内で入れてください');
    const status = raw?.status === undefined || raw?.status === null || raw?.status === '' ? 'unverified' : String(raw.status);
    if (!Object.hasOwn(STATUS_LABELS, status)) fail('status', '状態は「未確認」か「確認済み」です');
    return {month, kind, amount, paidOn, basis, status};
  });
  return errors.length ? {ok: false, errors} : {ok: true, rows, ownerUserId: owner ?? null};
}

// 取消の本文（{reason, replacement}）の知らない欄の誤り。置き換えの行の中は readCompensationEntries が見る
export function reverseInputErrors(input) {
  return unknownFieldErrors(input, REVERSE_FIELDS).map((e) => ({row: 0, field: e.field, message: `${e.field}: ${e.message}`}));
}

// 取り消されていない行（取消の行と、取り消された元の行を除く）
export function liveCompensationRows(rows) {
  const reversed = new Set(rows.filter((row) => row.reverses_id != null).map((row) => Number(row.reverses_id)));
  return rows.filter((row) => row.reverses_id == null && !reversed.has(Number(row.id)));
}

// 期間（from〜to）の月。from・to を省けば、いまの行の最初の月〜最後の月（行が無ければ空）
export function compensationMonths(rows, {from = null, to = null} = {}) {
  const months = rows.map((row) => row.month).sort();
  const start = from ?? months[0] ?? null;
  const end = to ?? months.at(-1) ?? null;
  if (!start || !end || start > end) return [];
  return monthsFromTo(start, end);
}

// 本人の月×種類の表。rows は受け口が本人の行だけを読んで渡す（取消を含む）。profitByMonth は 月 → 利益額の円（会社全体を見られない人は null）
export function compensationView(rows, {from = null, to = null, profitByMonth = null, profitNotes = []} = {}) {
  const live = liveCompensationRows(rows);
  const months = compensationMonths(live, {from, to});
  const inMonth = (month) => live.filter((row) => row.month === month);
  const amountOf = (list) => sumOf(list.map((row) => Number(row.amount_yen)), '報酬の額');
  const kinds = COMPENSATION_KINDS.filter((kind) => live.some((row) => row.kind === kind.key)).map((kind) => {
    const amounts = months.map((month) => amountOf(inMonth(month).filter((row) => row.kind === kind.key)));
    return {kind: kind.key, label: kind.label, accountCode: kind.accountCode, amounts, total: sumOf(amounts, kind.label)};
  });
  const totals = months.map((month) => amountOf(inMonth(month)));
  const profits = profitByMonth ? months.map((month) => profitByMonth.get(month) ?? 0) : null;
  const notes = ['employer_insurance', 'profit_scope'];
  if (live.some((row) => row.status !== 'reviewed')) notes.push('unverified');
  if (live.some((row) => row.created_by != null && row.owner_user_id != null && Number(row.created_by) !== Number(row.owner_user_id))) notes.push('ai_entered');
  return {
    definitionVersion: COMPENSATION_DEFINITION_VERSION, months, kinds,
    total: {amounts: totals, total: sumOf(totals, '報酬の合計')},
    profit: profits ? {amounts: profits, total: sumOf(profits, '利益額'), basis: 'accrual'} : null,
    // 利益額 − 報酬（月ごとと期間の計）。赤字か黒字かを月で見る（比は本人の倍率の API が出す。ここでは出さない）
    margin: profits ? {amounts: profits.map((p, i) => sumOf([p, -totals[i]], '利益額−報酬')), total: sumOf([sumOf(profits, '利益額'), -sumOf(totals, '報酬の合計')], '利益額−報酬')} : null,
    rows: rows.map((row) => ({id: Number(row.id), month: row.month, kind: row.kind, kindLabel: KIND.get(row.kind)?.label ?? row.kind, amountYen: Number(row.amount_yen),
      paidOn: row.paid_on ?? null, basis: row.basis, status: row.status, statusLabel: STATUS_LABELS[row.status] ?? row.status,
      reversesId: row.reverses_id == null ? null : Number(row.reverses_id),
      enteredByAi: row.created_by != null && row.owner_user_id != null && Number(row.created_by) !== Number(row.owner_user_id), live: live.some((x) => Number(x.id) === Number(row.id)), createdAt: row.created_at ?? null})),
    // 利益額の注記（会社への利益額が引いていない費目など。利益額−報酬はその分だけ大きく出る）をそのまま並べる
    notes: [...notes.map((code) => ({code, text: COMPENSATION_NOTES[code]})), ...(profits ? profitNotes.map((text, i) => ({code: `profit_${i + 1}`, text: `利益額: ${text}`})) : [])],
  };
}

// 会社の PL へ渡す月×科目の合計（組織の全員のいまの行の和）。[{month, accountCode, amountYen, unverified}]。個人の行・本人の名前は渡さない
export function plMonthlyTotals(rows) {
  const by = new Map();
  for (const row of liveCompensationRows(rows)) {
    const accountCode = KIND.get(row.kind)?.accountCode;
    if (!accountCode) throw new Error(`報酬の種類を読めない行があります: ${row.kind}`);
    const key = `${row.month}|${accountCode}`;
    const entry = by.get(key) ?? {month: row.month, accountCode, values: [], unverified: false};
    entry.values.push(Number(row.amount_yen));
    entry.unverified ||= row.status !== 'reviewed';
    by.set(key, entry);
  }
  return [...by.values()].sort((a, b) => a.month.localeCompare(b.month) || a.accountCode.localeCompare(b.accountCode))
    .map(({month, accountCode, values, unverified}) => ({month, accountCode, amountYen: sumOf(values, '報酬の月の合計'), unverified}));
}

// 期間ごとの12か月（始まりの月から11か月後まで）の報酬の合計。periods は [{id, startsOn}]。行の無い期間は null（0円で埋めない）
export function annualCompensationTotals(rows, periods) {
  const live = liveCompensationRows(rows);
  return new Map(periods.map((period) => {
    const start = String(period.startsOn).slice(0, 7);
    if (!isMonth(start)) return [Number(period.id), null];
    const end = addMonth(start, 11);
    const inside = live.filter((row) => row.month >= start && row.month <= end);
    return [Number(period.id), inside.length ? sumOf(inside.map((row) => Number(row.amount_yen)), '年の報酬') : null];
  }));
}

// 委任の本文（{allowed: true|false}）を読む。FR-ACCT-COMP-012
export function readDelegationInput(input) {
  const unknown = unknownFieldErrors(input, DELEGATION_FIELDS);
  if (unknown.length) return {ok: false, errors: unknown.map((e) => ({row: 0, field: e.field, message: `${e.field}: ${e.message}`}))};
  if (typeof input?.allowed !== 'boolean') return {ok: false, errors: [{row: 0, field: 'allowed', message: 'allowed を true（AI に入れさせる）か false（やめる）で送ってください'}]};
  return {ok: true, allowed: input.allowed};
}

// 委任の記録（本人の行。id の順）と本人の所属から、いま委任しているか。最新の行で決まり、行が無ければ委任していない。
// 本人の所属が無い・期限切れ・制作担当（本人が報酬の画面を見られない）なら、委任の行が残っていても委任していないとみなす
export const delegationActive = (rows = [], {membership = null, now = null} = {}) => {
  if (!membership || membership.role === 'production') return false;
  if (membership.expires_at && !(Date.parse(membership.expires_at) > Date.parse(now))) return false;
  const latest = [...rows].sort((a, b) => Number(a.id) - Number(b.id)).at(-1);
  return Boolean(latest) && Number(latest.allowed) === 1;
};

// AI が足す行のうち、いまの行（取消を除く）か同じ本文の前の行と、月・種類・額・根拠が同じ行の番号（1から）。FR-ACCT-COMP-015
export function duplicateEntryRows(entries = [], existing = []) {
  const keyOf = (month, kind, amount, basis) => JSON.stringify([month, kind, Number(amount), String(basis ?? '').trim()]);
  const seen = new Set(liveCompensationRows(existing).map((row) => keyOf(row.month, row.kind, row.amount_yen, row.basis)));
  const found = [];
  entries.forEach((entry, index) => {
    const key = keyOf(entry.month, entry.kind, entry.amount, entry.basis);
    if (seen.has(key)) found.push(index + 1);
    seen.add(key);
  });
  return found;
}
