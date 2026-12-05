// 放送の売上とウィンドウ（作品×放送局）の一覧の純関数。ブラウザ・node・Worker 共通。
// 定型業務の「放送売上管理表」（作品×局の契約額・月別の売上）と「放送ウィンドウ管理表」（解禁・期限・許諾回数・実績）を1つの表にする。
// - 1行＝作品×放送局×契約。契約は放送の販売契約（sales_agreements。最新の条件版の販路が放送）で、放送枠の agreement_id でつなぐ。
//   契約の無い放送枠は「作品×局」で1行にまとめる（契約期間・契約額は空欄）
// - 放送ウィンドウは作品のリリースウィンドウのうち放送の系統（解禁日・期限・告知解禁日）
// - 許諾回数は、その契約を指す取引先別リストの明細の放送の条件（broadcast_entry_term_versions）。無ければ未確認（null）
// - 予定回数は生きている放送枠（中止・差戻しを除く）の予定回数の和。放送実績は実放送の回数の和と最終放送日
// - 売上は放送枠に紐付けた売上明細（有効な報告）の税抜。月別は計上月で、選んだ年度の月だけ。売上合計は期間を問わない
// - 放送枠に紐付いていない放送の売上（最新の流通分類が放送の系統の明細）は、作品×取引先で1行の「枠なし」にする。
//   契約・許諾回数・予定回数・放送回数はわからないので空欄（未確認）。枠なしの行は、枠・契約の行のあとに作品・局の順で並べる。
//   これで年度の合計は、見てよい作品の放送の売上（紐付けた売上＋枠なし）の年度の合計になる
// - 年度に出す行は、契約期間か放送枠の月が年度と重なるか、年度の月に売上がある行
// - 状態は契約期間と基準日で決める: 開始前・期間中・期間終了。契約開始日が無ければ未確認
// 金額は整数円。和は BigInt で取り、安全な整数か確かめて Number に戻す（docs/rules/money.md）。
import {isYm, monthList, monthCount, ymText, ymOf} from './intervals.mjs';

export const LEDGER_MAX_MONTHS = 12;
export const LEDGER_STATUSES = Object.freeze({
  before: '開始前',
  active: '期間中',
  expired: '期間終了',
  unknown: '未確認',
});
const DEAD_SLOT = new Set(['cancelled', 'rejected']);

// 期間（from・to は 'YYYY-MM'）を確かめる。→ {value: {from, to, months}} か {error}
export function normalizeLedgerQuery(query = {}) {
  const from = String(query.from ?? ''), to = String(query.to ?? '');
  if (!isYm(from) || !isYm(to)) return {error: '期間（from・to）を 2026-05 の形（年-月）で指定してください'};
  if (to < from) return {error: '期間の終わりは始まり以降の月にしてください'};
  if (monthCount(from, to) > LEDGER_MAX_MONTHS) return {error: `期間は${LEDGER_MAX_MONTHS}か月までです`};
  return {value: {from, to, months: monthList(from, to)}};
}

// 契約期間と基準日（'YYYY-MM-DD'）から状態を決める。開始日が無ければ未確認、終了日が無ければ開始後はずっと期間中
export function ledgerStatus(start, end, today) {
  if (!start) return 'unknown';
  if (today < start) return 'before';
  if (end && today > end) return 'expired';
  return 'active';
}

function sumYen(values) {
  let total = 0n;
  for (const v of values) total += BigInt(v);
  const n = Number(total);
  if (!Number.isSafeInteger(n)) throw Error('金額の合計が扱える範囲を超えました');
  return n;
}

// 期間（月の粒度）が年度と重なるか。終了日が無いときは開始以降ずっと
const monthOverlap = (start, end, from, to) => Boolean(start) && ymOf(start) <= to && (!end || ymOf(end) >= from);

// 作品のリリースウィンドウのうち放送の系統から、表に出す1つを選ぶ（解禁日の早いもの。同じなら種別キー broadcast を先に）
export function pickBroadcastWindow(windows) {
  const list = [...windows].sort((a, b) => String(a.start_on ?? '9999').localeCompare(String(b.start_on ?? '9999'))
    || Number(b.type_key === 'broadcast') - Number(a.type_key === 'broadcast'));
  return list[0] || null;
}

// source: {works, agreements, slots, airings, sales, unlinked, licensed, windows}（store の読み取りを、見てよい作品で絞ったもの。unlinked は枠なしの放送の売上）
// options: {from, to, months, today}
export function buildBroadcastLedger(source, {from, to, months, today}) {
  const works = new Map(source.works.map((w) => [w.id, w]));
  const agreements = new Map(source.agreements.filter((a) => works.has(a.work_id)).map((a) => [a.agreement_id, a]));
  const licensed = new Map(source.licensed.map((t) => [t.agreement_id, t.licensed_runs]));
  const airings = new Map(source.airings.map((a) => [a.slot_id, a]));
  const windowsByWork = new Map();
  for (const w of source.windows) {
    if (!works.has(w.work_id)) continue;
    if (!windowsByWork.has(w.work_id)) windowsByWork.set(w.work_id, []);
    windowsByWork.get(w.work_id).push(w);
  }
  const unlinkedByGroup = new Map();
  for (const u of source.unlinked || []) {
    if (!works.has(u.work_id)) continue;
    const key = `u:${u.work_id}:${u.partner_id}`;
    if (!unlinkedByGroup.has(key)) unlinkedByGroup.set(key, {work_id: u.work_id, partner_id: u.partner_id, partner_name: u.partner_name, lines: []});
    unlinkedByGroup.get(key).lines.push(u);
  }
  const salesBySlot = new Map();
  for (const s of source.sales) {
    if (!salesBySlot.has(s.slot_id)) salesBySlot.set(s.slot_id, []);
    salesBySlot.get(s.slot_id).push(s);
  }

  const groups = new Map();
  const groupOf = (key, init) => {
    if (!groups.has(key)) groups.set(key, {...init, slots: []});
    return groups.get(key);
  };
  for (const a of agreements.values()) {
    groupOf(`a:${a.agreement_id}`, {work_id: a.work_id, partner_id: a.partner_id, partner_name: a.partner_name, agreement: a});
  }
  for (const s of source.slots) {
    if (!works.has(s.work_id)) continue;
    const a = s.agreement_id != null ? agreements.get(s.agreement_id) : null;
    const group = a ? groups.get(`a:${a.agreement_id}`)
      : groupOf(`s:${s.work_id}:${s.customer_partner_id ?? `name:${String(s.station_name).normalize('NFKC').trim()}`}`,
        {work_id: s.work_id, partner_id: s.customer_partner_id ?? null, partner_name: s.station_name, agreement: null});
    group.slots.push(s);
  }

  const monthIndex = new Map(months.map((m, i) => [m, i]));
  const rows = [];
  for (const [key, g] of groups) {
    const work = works.get(g.work_id);
    const window = pickBroadcastWindow(windowsByWork.get(g.work_id) || []);
    const a = g.agreement;
    const live = g.slots.filter((s) => !DEAD_SLOT.has(s.status));
    const air = g.slots.map((s) => airings.get(s.slot_id)).filter(Boolean);
    const lines = g.slots.flatMap((s) => salesBySlot.get(s.slot_id) || []);
    const monthly = months.map(() => []);
    for (const line of lines) {
      const at = monthIndex.get(line.accounting_month);
      if (at !== undefined) monthly[at].push(line.amount_ex_tax);
    }
    const start = a?.license_start ?? null, end = a?.license_end ?? null;
    const inYear = monthly.some((list) => list.length > 0) || monthOverlap(start, end, from, to)
      || g.slots.some((s) => s.broadcast_month >= from && s.broadcast_month <= to);
    if (!inYear) continue;
    rows.push({
      key,
      work_id: g.work_id, work_code: work.code, work_title: work.title,
      partner_id: g.partner_id, partner_name: g.partner_name,
      contract_code: a?.contract_code ?? null,
      window_start: window?.start_on ?? null, window_end: window?.end_on ?? null, window_announce: window?.announce_on ?? null,
      contract_start: start, contract_end: end,
      licensed_runs: a ? licensed.get(a.agreement_id) ?? null : null,
      planned_runs: live.length ? live.reduce((n, s) => n + Number(s.planned_runs), 0) : null,
      aired_runs: air.reduce((n, x) => n + Number(x.runs), 0),
      last_aired_on: air.map((x) => x.last_aired_on).filter(Boolean).sort().at(-1) ?? null,
      contract_amount: a?.expected_amount_yen ?? null,
      sales_total: sumYen(lines.map((l) => l.amount_ex_tax)),
      months: monthly.map((list) => (list.length ? sumYen(list) : null)),
      year_total: sumYen(monthly.flat()),
      status: ledgerStatus(start, end, today),
      no_slot: false,
    });
  }
  for (const [key, g] of unlinkedByGroup) {
    const monthly = months.map(() => []);
    for (const line of g.lines) {
      const at = monthIndex.get(line.accounting_month);
      if (at !== undefined) monthly[at].push(line.amount_ex_tax);
    }
    if (!monthly.some((list) => list.length > 0)) continue;
    const work = works.get(g.work_id);
    const window = pickBroadcastWindow(windowsByWork.get(g.work_id) || []);
    rows.push({
      key,
      work_id: g.work_id, work_code: work.code, work_title: work.title,
      partner_id: g.partner_id, partner_name: g.partner_name,
      contract_code: null,
      window_start: window?.start_on ?? null, window_end: window?.end_on ?? null, window_announce: window?.announce_on ?? null,
      contract_start: null, contract_end: null,
      licensed_runs: null, planned_runs: null, aired_runs: null, last_aired_on: null,
      contract_amount: null,
      sales_total: sumYen(g.lines.map((l) => l.amount_ex_tax)),
      months: monthly.map((list) => (list.length ? sumYen(list) : null)),
      year_total: sumYen(monthly.flat()),
      status: 'unknown',
      no_slot: true,
    });
  }
  rows.sort((x, y) => Number(x.no_slot) - Number(y.no_slot) || String(x.work_code).localeCompare(String(y.work_code)) || String(x.partner_name).localeCompare(String(y.partner_name), 'ja')
    || String(x.contract_start ?? '').localeCompare(String(y.contract_start ?? '')) || x.key.localeCompare(y.key));

  const counts = Object.fromEntries(Object.keys(LEDGER_STATUSES).map((k) => [k, rows.filter((r) => r.status === k).length]));
  counts.no_slot = rows.filter((r) => r.no_slot).length;
  const known = rows.filter((r) => r.contract_amount != null);
  const totals = {
    contract_amount: sumYen(known.map((r) => r.contract_amount)),
    contract_amount_unknown: rows.length - known.length,
    sales_total: sumYen(rows.map((r) => r.sales_total)),
    months: months.map((_, i) => sumYen(rows.map((r) => r.months[i] ?? 0))),
    year_total: sumYen(rows.map((r) => r.year_total)),
    aired_runs: rows.reduce((n, r) => n + (r.aired_runs ?? 0), 0),
  };
  return {months, rows, counts, totals};
}

// 表の列（画面の DataGrid と Excel で同じ）。月の列は m0〜m11
export function ledgerColumns(months) {
  return [
    {key: 'work_code', label: '作品コード', type: 'code', sticky: true},
    {key: 'work_title', label: '作品', type: 'text', sticky: true},
    {key: 'partner_name', label: '放送局', type: 'text'},
    {key: 'status_label', label: '状態', type: 'text'},
    {key: 'slot_label', label: '放送枠', type: 'text'},
    {key: 'window_start', label: '放送解禁日', type: 'date'},
    {key: 'window_end', label: '放送期限', type: 'date'},
    {key: 'window_announce', label: '告知解禁日', type: 'date'},
    {key: 'contract_code', label: '契約コード', type: 'code'},
    {key: 'contract_start', label: '契約開始', type: 'date'},
    {key: 'contract_end', label: '契約終了', type: 'date'},
    {key: 'licensed_runs', label: '許諾回数', type: 'int'},
    {key: 'planned_runs', label: '予定回数', type: 'int'},
    {key: 'aired_runs', label: '放送回数', type: 'int'},
    {key: 'last_aired_on', label: '最終放送日', type: 'date'},
    {key: 'contract_amount', label: '契約額（税抜）', type: 'yen'},
    {key: 'sales_total', label: '売上合計（税抜）', type: 'yen'},
    ...months.map((m, i) => ({key: `m${i}`, label: ymText(m), type: 'yen'})),
    {key: 'year_total', label: '年度の合計', type: 'yen'},
  ];
}

// 表の行（列のキーにそろえる）。売上の無い月は 0（画面は「—」）、実放送の無い行の最終放送日は「—」にする。
// 空欄の「未確認」は、わからない値（契約額・許諾回数・契約期間、枠なしの行の回数）にだけ残す。放送枠の列は「あり」か「枠なし」
export function ledgerTableRows(result) {
  return result.rows.map((r) => ({
    ...r, status_label: LEDGER_STATUSES[r.status], slot_label: r.no_slot ? '枠なし' : 'あり',
    last_aired_on: r.aired_runs === 0 ? '—' : r.last_aired_on,
    ...Object.fromEntries(r.months.map((v, i) => [`m${i}`, v ?? 0])),
  }));
}

// Excel のシート定義（src/xlsx-report.mjs の encodeReportXlsx・画面の ReportOutputBar が読む形）
export function ledgerSheet(result, {title, conditions = [], dataAsOf = null, notes = []}) {
  const t = result.totals;
  return {
    name: '放送の売上とウィンドウ', title, conditions, dataAsOf,
    columns: ledgerColumns(result.months), rows: ledgerTableRows(result), freezeCols: 3,
    totals: [{label: '合計', values: {
      contract_amount: t.contract_amount, sales_total: t.sales_total, aired_runs: t.aired_runs, year_total: t.year_total,
      ...Object.fromEntries(t.months.map((v, i) => [`m${i}`, v])),
    }}],
    notes,
  };
}
