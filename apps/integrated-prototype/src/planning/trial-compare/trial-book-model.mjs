// 企画の売上試算（xlsx）のシートの値を、シナリオ（試算の列）ごとの権利元収入・総事業費・流通の内訳・月ごとの入金と出資にする純関数。
// 要件 docs/requirements/planning/trial-compare.md（FR-PLAN-TRIAL-001〜006）。計画は会社ルートの plans/2026-11-27-work-scenario-compare.md。
// 入力はシートの並び [{name, cells: Map(セル位置 → {row, col, value, formula})}]（予算書の readBudgetWorkbook と同じ形。xlsx はここで開かない）。
// - 読める形は2つ。4シートの型（簡易試算3パターン＋回収スケジュール）と3段の型（表紙＋回収スケジュール）。どちらも見出しの名前で探し、位置では探さない
// - シナリオの名前は試算に書いてあるまま持つ（even・good・MAX へ読み替えない）。回収スケジュールの短い名前（例 最低ライン）は、要約の名前（例 最低ライン（歌舞伎町黒社会））の頭で当てる
// - 数式の値が保存されていないセル（Python で作って Excel で保存していない試算）は、0 と読まずに断る
// - 額は Excel の計算の小数なので、セルごとに円へ丸める（ちょうど半分は偶数へ。予実の試算の写しと同じ trialValueToYen）
// - 照合: 流通の内訳の和と権利元収入の差が「内訳の数 ÷ 2」円を超えたら断る（セルごとの丸めの差は1つ0.5円まで）。出資の和と総事業費の差が1円を超えたら断る
// DB・時刻・環境変数を読まない（docs/rules/architecture.md）
import {trialValueToYen} from '../../revenue/yojitsu/trial-import-model.mjs';

export const TRIAL_FORMS = Object.freeze([
  Object.freeze({code: 'four_sheet', label: '4シートの型', summarySheet: '簡易試算3パターン', headerLabel: '項目', revenueLabel: '総権利元収入', costLabel: '総事業費'}),
  Object.freeze({code: 'three_stage', label: '3段の型', summarySheet: '表紙', headerLabel: '流通の大別', revenueLabel: '権利元収入の合計', costLabel: '総事業費'}),
]);
export const TRIAL_FORM_CODES = Object.freeze(TRIAL_FORMS.map((form) => form.code));
export const SCHEDULE_SHEET = '回収スケジュール';
export const MAX_SCENARIOS = 12;
export const MAX_CHANNELS = 40;
const SCHEDULE_HEADER = 'シナリオ';
const MONTH_HEADER = '月';
const PAID_IN = '入金';
const INVESTMENT = '出資';
const SERIAL_MIN = 40000;
const SERIAL_MAX = 60000;
// 要約の見出しで、シナリオの列の終わりを示す語（単位の列・前作の列）
const STOP_HEADER = /^(単位|前作)/;

export class TrialBookError extends Error {
  constructor(field, message) {
    super(message);
    this.name = 'TrialBookError';
    this.field = field;
  }
}

const fail = (field, message) => { throw new TrialBookError(field, message); };
// 照らすための文字（全角・半角をそろえる）と、見せるための文字（書いてあるまま。空白だけ詰める）
const label = (value) => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const textOf = (cell) => (cell && typeof cell.value === 'string' ? label(cell.value) : '');
const shownOf = (cell) => (cell && typeof cell.value === 'string' ? cell.value.replace(/\s+/g, ' ').trim() : '');

// シートを 行 → 列 → セル の Map にする
function gridOf(sheet) {
  const rows = new Map();
  for (const cell of sheet.cells.values()) {
    if (!rows.has(cell.row)) rows.set(cell.row, new Map());
    rows.get(cell.row).set(cell.col, cell);
  }
  const order = [...rows.keys()].sort((a, b) => a - b);
  return {rows, order, at: (row, col) => rows.get(row)?.get(col) ?? null};
}

// 数式があって値の無いセル（Excel で計算して保存していない）
function unsavedFormulaCells(sheet) {
  return [...sheet.cells.values()].filter((cell) => cell.formula !== null && cell.formula !== undefined && cell.value === null && !cell.error);
}

function yenAt(cell, field) {
  if (!cell || typeof cell.value !== 'number') fail(field, '数の値がありません');
  const yen = trialValueToYen(cell.value);
  if (yen === null) fail(field, '数の値を円として読めません');
  return yen;
}

// Excel の日付の通し番号（1899-12-30 からの日数）→ YYYY-MM。月初の日でなければ null
function serialMonth(serial) {
  if (!Number.isSafeInteger(serial) || serial <= SERIAL_MIN || serial >= SERIAL_MAX) return null;
  const date = new Date(Date.UTC(1899, 11, 30 + serial)).toISOString().slice(0, 10);
  return date.endsWith('-01') ? date.slice(0, 7) : null;
}

// 要約のシート: 見出しの行のシナリオの列、流通の内訳の行、権利元収入の行、総事業費の行
function readSummary(sheet, form) {
  const grid = gridOf(sheet);
  const headerRow = grid.order.find((row) => textOf(grid.at(row, 1)) === form.headerLabel);
  if (headerRow === undefined) fail(`${form.summarySheet}.header`, `「${form.headerLabel}」の見出しの行がありません`);
  const scenarios = [];
  for (let col = 2; ; col += 1) {
    const name = textOf(grid.at(headerRow, col));
    if (!name || STOP_HEADER.test(name)) break;
    scenarios.push({col, key: name, label: shownOf(grid.at(headerRow, col))});
    if (scenarios.length > MAX_SCENARIOS) fail(`${form.summarySheet}.header`, `シナリオは${MAX_SCENARIOS}列までです`);
  }
  if (!scenarios.length) fail(`${form.summarySheet}.header`, '見出しの行にシナリオの列がありません');
  if (new Set(scenarios.map((s) => s.key)).size !== scenarios.length) fail(`${form.summarySheet}.header`, 'シナリオの名前が重なっています');

  const below = grid.order.filter((row) => row > headerRow);
  const revenueRow = below.find((row) => textOf(grid.at(row, 1)).startsWith(form.revenueLabel));
  if (revenueRow === undefined) fail(`${form.summarySheet}.revenue`, `「${form.revenueLabel}」の行がありません`);
  const costRow = below.find((row) => row > revenueRow && textOf(grid.at(row, 1)).startsWith(form.costLabel));
  if (costRow === undefined) fail(`${form.summarySheet}.cost`, `「${form.costLabel}」の行がありません`);
  const channelRows = below.filter((row) => row < revenueRow && textOf(grid.at(row, 1)));
  if (!channelRows.length) fail(`${form.summarySheet}.channels`, '流通の内訳の行がありません');
  if (channelRows.length > MAX_CHANNELS) fail(`${form.summarySheet}.channels`, `流通の内訳は${MAX_CHANNELS}行までです`);
  const channelLabels = channelRows.map((row) => shownOf(grid.at(row, 1)));
  if (new Set(channelRows.map((row) => textOf(grid.at(row, 1)))).size !== channelLabels.length) fail(`${form.summarySheet}.channels`, '流通の内訳の名前が重なっています');

  return scenarios.map((scenario) => {
    const at = (row, what) => yenAt(grid.at(row, scenario.col), `${form.summarySheet}.${scenario.label}.${what}`);
    const channels = channelRows.map((row, i) => ({lineNo: i + 1, label: channelLabels[i], amountYen: at(row, channelLabels[i])}));
    const revenueYen = at(revenueRow, form.revenueLabel);
    const totalCostYen = at(costRow, form.costLabel);
    if (totalCostYen <= 0) fail(`${form.summarySheet}.${scenario.label}.cost`, '総事業費は正の額です');
    const diff = Math.abs(channels.reduce((n, row) => n + row.amountYen, 0) - revenueYen);
    if (diff * 2 > channels.length) {
      fail(`${form.summarySheet}.${scenario.label}.revenue`, `流通の内訳の和と${form.revenueLabel}が ${diff}円 合いません`);
    }
    return {key: scenario.key, label: scenario.label, revenueYen, totalCostYen, channels};
  });
}

// 回収スケジュールの月の列（見出しの行の、月初の日付が最初に出る列から右）
function monthColumns(grid, headerRow) {
  const header = [...grid.rows.get(headerRow).values()].sort((a, b) => a.col - b.col);
  const first = header.find((cell) => serialMonth(cell.value) !== null);
  if (!first) fail(`${SCHEDULE_SHEET}.header`, '見出しに月（月初の日付）がありません');
  const months = [];
  for (const cell of header.filter((c) => c.col >= first.col)) {
    const month = serialMonth(cell.value);
    if (month === null) fail(`${SCHEDULE_SHEET}.header`, `見出しの月の列に、月初の日付でない値があります（${cell.ref}）`);
    if (months.length && month <= months.at(-1).month) fail(`${SCHEDULE_SHEET}.header`, `見出しの月が古い順に並んでいません（${cell.ref}）`);
    months.push({col: cell.col, month});
  }
  return months;
}

// 1行の月の値（0 の月は持たない）。入金は負を断り、出資は負の額で書く試算もあるので絶対値にする
function monthValues(grid, row, months, kind, field) {
  const values = new Map();
  for (const {col, month} of months) {
    const cell = grid.at(row, col);
    if (!cell || cell.value === null || cell.value === '') continue;
    const yen = yenAt(cell, `${field}.${month}`);
    if (yen === 0) continue;
    if (kind === PAID_IN && yen < 0) fail(`${field}.${month}`, '入金が負の額です');
    values.set(month, Math.abs(yen));
  }
  return values;
}

// 回収スケジュール。並びは2つ:
//  - 4シートの型: 見出しの1列目が「シナリオ」。1列目がシナリオの短い名前で2列目が「入金」「出資」の行
//  - 3段の型: 見出しの1列目が「月」。1列目が「出資」の行（どのシナリオにも同じ）と、1列目が「入金 <シナリオの名前>」の行
// 返り値 {months, byName: Map(照らす名前 → {paidIn, investment})}
function readSchedule(sheet) {
  const grid = gridOf(sheet);
  const byName = new Map();
  const put = (name, key, values) => {
    const entry = byName.get(name) ?? {paidIn: null, investment: null};
    if (entry[key]) fail(`${SCHEDULE_SHEET}.${name}`, `「${key === 'paidIn' ? PAID_IN : INVESTMENT}」の行が2つあります`);
    entry[key] = values;
    byName.set(name, entry);
  };
  const scenarioHeader = grid.order.find((row) => textOf(grid.at(row, 1)) === SCHEDULE_HEADER);
  if (scenarioHeader !== undefined) {
    const months = monthColumns(grid, scenarioHeader);
    for (const row of grid.order.filter((r) => r > scenarioHeader)) {
      const name = textOf(grid.at(row, 1));
      const kind = textOf(grid.at(row, 2));
      if (!name || (kind !== PAID_IN && kind !== INVESTMENT)) continue;
      put(name, kind === PAID_IN ? 'paidIn' : 'investment', monthValues(grid, row, months, kind, `${SCHEDULE_SHEET}.${name}.${kind}`));
    }
    return {months: months.map((m) => m.month), byName};
  }
  const monthHeader = grid.order.find((row) => textOf(grid.at(row, 1)) === MONTH_HEADER);
  if (monthHeader === undefined) fail(`${SCHEDULE_SHEET}.header`, `1列目が「${SCHEDULE_HEADER}」か「${MONTH_HEADER}」の見出しの行がありません`);
  const months = monthColumns(grid, monthHeader);
  let shared = null;
  for (const row of grid.order.filter((r) => r > monthHeader)) {
    const head = textOf(grid.at(row, 1));
    if (head === INVESTMENT) {
      if (shared) fail(`${SCHEDULE_SHEET}.${INVESTMENT}`, `「${INVESTMENT}」の行が2つあります`);
      shared = monthValues(grid, row, months, INVESTMENT, `${SCHEDULE_SHEET}.${INVESTMENT}`);
    } else if (head.startsWith(`${PAID_IN} `)) {
      const name = head.slice(PAID_IN.length + 1).trim();
      if (name) put(name, 'paidIn', monthValues(grid, row, months, PAID_IN, `${SCHEDULE_SHEET}.${name}.${PAID_IN}`));
    }
  }
  if (!shared) fail(`${SCHEDULE_SHEET}.${INVESTMENT}`, `「${INVESTMENT}」の行がありません`);
  for (const entry of byName.values()) entry.investment = shared;
  return {months: months.map((m) => m.month), byName};
}

// 要約の名前に当たる回収スケジュールの短い名前（同じ名前か、名前の頭で後ろが括弧）。当たる名前のうち一番長いもの
function scheduleNameFor(summaryLabel, names) {
  const hits = names.filter((name) => summaryLabel === name || (summaryLabel.startsWith(name) && /^[（(]/.test(summaryLabel.slice(name.length))));
  return hits.sort((a, b) => b.length - a.length)[0] ?? null;
}

// シートの並びから試算を読む。返り値 {form, scenarios:[{scenarioNo, label, scheduleLabel, revenueYen, totalCostYen, channels, months:[{month, paidInYen, investmentYen}]}], horizon:{from, to}}
export function readTrialWorkbook(sheets) {
  if (!Array.isArray(sheets)) fail('sheets', 'シートの並びがありません');
  const byName = new Map(sheets.map((sheet) => [label(sheet.name), sheet]));
  const schedule = byName.get(SCHEDULE_SHEET);
  const form = TRIAL_FORMS.find((f) => byName.has(f.summarySheet));
  if (!form || !schedule) {
    fail('sheets', `読める試算の形ではありません（${TRIAL_FORMS.map((f) => `${f.label}は「${f.summarySheet}」と「${SCHEDULE_SHEET}」`).join('、')}のシートが要ります）`);
  }
  const summarySheet = byName.get(form.summarySheet);
  for (const sheet of [summarySheet, schedule]) {
    const unsaved = unsavedFormulaCells(sheet);
    if (unsaved.length) {
      fail(`${label(sheet.name)}.formula`, `数式の値が保存されていません（${label(sheet.name)} の ${unsaved.slice(0, 3).map((c) => c.ref).join('・')} ほか ${unsaved.length}セル）。Excel で開いて保存してから入れてください`);
    }
  }
  const summary = readSummary(summarySheet, form);
  const plan = readSchedule(schedule);
  const names = [...plan.byName.keys()];
  const used = new Set();
  const scenarios = summary.map((scenario, i) => {
    const scheduleLabel = scheduleNameFor(scenario.key, names);
    if (!scheduleLabel) fail(`${SCHEDULE_SHEET}.${scenario.label}`, `「${scenario.label}」に当たる行が${SCHEDULE_SHEET}にありません`);
    if (used.has(scheduleLabel)) fail(`${SCHEDULE_SHEET}.${scheduleLabel}`, `「${scheduleLabel}」が2つのシナリオに当たります`);
    used.add(scheduleLabel);
    const entry = plan.byName.get(scheduleLabel);
    if (!entry.paidIn || !entry.investment) fail(`${SCHEDULE_SHEET}.${scheduleLabel}`, `「${PAID_IN}」と「${INVESTMENT}」の行が要ります`);
    const monthKeys = [...new Set([...entry.paidIn.keys(), ...entry.investment.keys()])].sort();
    const months = monthKeys.map((month) => ({month, paidInYen: entry.paidIn.get(month) ?? 0, investmentYen: entry.investment.get(month) ?? 0}));
    const investmentYen = months.reduce((n, row) => n + row.investmentYen, 0);
    if (Math.abs(investmentYen - scenario.totalCostYen) > 1) {
      fail(`${SCHEDULE_SHEET}.${scheduleLabel}.${INVESTMENT}`, `出資の和（${investmentYen}円）と${form.costLabel}（${scenario.totalCostYen}円）が合いません`);
    }
    const {key, ...shown} = scenario;
    return {scenarioNo: i + 1, ...shown, scheduleLabel, months};
  });
  return {form: form.code, scenarios, horizon: {from: plan.months[0], to: plan.months.at(-1)}};
}
