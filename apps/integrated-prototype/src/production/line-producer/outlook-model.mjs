// 予算の見通し（純関数。表は読まない）。要件 docs/requirements/production/line-producer-outlook.md の FR-PROD-LPO-031〜038。
// 予算書の行ごとに、台本から数えた量（駆動量）への印（driver と比べ方 basis）を付け、稿が変わったときに何がいくら動くかを導く。
// 印の無い行は予算書の額のまま（固定）。数を出せない行（前提が足りない）は差に入れず、理由・件数・予算額を別に返す。0円で埋めない。
// 保存しない: 読むたびに稿・予算書の版・印・基準稿・前提から計算し直す（進言だけが、出した時点の結果を固定して残す）。
import {BUDGET_CATEGORIES, budgetTotals} from '../../planning/budget/budget-model.mjs';
import {DRIVER_KEYS, driverOf} from './drivers-model.mjs';
import {ratioAmountYen, qtyDeltaYen, sumYen} from './money-outlook.mjs';

// 1行の見込みの増減の上限（円）。進言に固定する総額の差の上限（advice-model.mjs の MAX_DELTA_YEN）と同じ
export const MAX_ROW_DELTA_YEN = 1_000_000_000_000;
import {NIGHT_CODES} from './revision-model.mjs';

export const BASES = Object.freeze({ratio: '基準稿との比', qty: '予算書の想定量との比べ'});
export const SIGNALS = Object.freeze({ok: '収まる', within_contingency: '予備費の範囲', over: '予備費を超える', unknown: '前提が足りない'});
export const MARK_DRIVERS = Object.freeze(['fixed', ...DRIVER_KEYS]);
export const TOP_ROWS = 10;

const key = (categoryCode, lineNo) => `${categoryCode}\u0001${lineNo}`;

// 印の行（id の大きい行が新しい）から、予算書の行ごとのいまの印を選ぶ。driver が fixed の行は印なし
export function effectiveMarks(rows) {
  const out = new Map();
  for (const row of [...(rows || [])].sort((a, b) => Number(a.id) - Number(b.id))) out.set(key(row.category_code ?? row.categoryCode, Number(row.line_no ?? row.lineNo)), {driver: row.driver, basis: row.basis ?? null});
  return out;
}

// 設定の行（id の大きい行が新しい）から、いまの基準稿と1日の撮影分を選ぶ。後の行に値が無い欄は前の行の値を残す
export function effectiveSettings(rows) {
  let baseRevisionId = null;
  let dayMinutes = null;
  for (const row of [...(rows || [])].sort((a, b) => Number(a.id) - Number(b.id))) {
    const base = row.base_revision_id ?? row.baseRevisionId;
    const minutes = row.day_minutes ?? row.dayMinutes;
    if (base != null) baseRevisionId = Number(base);
    if (minutes != null) dayMinutes = Number(minutes);
  }
  return {baseRevisionId, dayMinutes};
}

// 行1つの見込み。now・base は computeDrivers の結果（base は基準稿が無ければ null）
function projectLine(line, mark, now, base) {
  const amountYen = line.amountExTaxYen;
  const view = {categoryCode: line.categoryCode, lineNo: line.lineNo, name: line.name, amountYen, driver: null, driverLabel: null, basis: null, nowQty: null, baseQty: null};
  if (!mark || mark.driver === 'fixed') return {...view, status: 'fixed', projectedYen: amountYen, deltaYen: 0, reason: null};
  const driver = driverOf(mark.driver);
  const out = {...view, driver: mark.driver, driverLabel: driver.label, basis: mark.basis, unit: driver.unit};
  const unknown = (reason) => ({...out, status: 'unknown', projectedYen: null, deltaYen: null, reason});
  const nowDriver = now[mark.driver];
  if (!nowDriver || nowDriver.value == null) return unknown(`今の稿の${driver.label}を数えられません（${nowDriver?.reason ?? '未確認'}）`);
  out.nowQty = nowDriver.value;
  // 一部の場面に値が無いまま数えた量（尺・場所・昼夜の未入力、日数の下限）は、少なく数えている可能性として行に残す
  const partials = [nowDriver.partial ? `今の稿: ${nowDriver.partial}` : null];
  // 1行の増減は ±1兆円まで。超える行は数えない（行ごとに止めれば、全行の和が安全な整数を超えて受け口が落ちることがない）
  const capped = (deltaYen, next) => (Math.abs(deltaYen) > MAX_ROW_DELTA_YEN ? unknown(`見込額の差が大きすぎて数えられません（±${MAX_ROW_DELTA_YEN / 1_000_000_000_000}兆円まで）`) : next(deltaYen));
  const done = (computed) => ({...out, ...computed, status: 'computed', reason: null, partial: partials.filter(Boolean).length ? partials.filter(Boolean) : null});
  try {
  if (mark.basis === 'ratio') {
    const baseDriver = base?.[mark.driver];
    if (!base) return unknown('基準稿が指定されていません');
    if (!baseDriver || baseDriver.value == null) return unknown(`基準稿の${driver.label}を数えられません（${baseDriver?.reason ?? '未確認'}）`);
    out.baseQty = baseDriver.value;
    if (baseDriver.value === 0) return unknown(`基準稿の${driver.label}が0のため、比で出せません`);
    if (baseDriver.partial) partials.push(`基準稿: ${baseDriver.partial}`);
    const projectedYen = ratioAmountYen(amountYen, nowDriver.value, baseDriver.value);
    return capped(projectedYen - amountYen, (deltaYen) => done({projectedYen, deltaYen}));
  }
  if (mark.basis === 'qty') {
    if (line.unit == null || String(line.unit).trim() === '') return unknown('予算書の行に単位が入っていないため、想定量と比べられません');
    if (String(line.unit).trim() !== driver.unit) return unknown(`予算書の行の単位（${line.unit}）が${driver.label}の単位（${driver.unit}）と違うため、想定量と比べられません`);
    if (line.unitPriceYen == null) return unknown('予算書の行に単価が入っていないため、想定量と比べられません');
    if (line.qtyMilli == null) return unknown('予算書の行に数量が入っていないため、想定量と比べられません');
    // 予算書の額が単価×数量と合わない行でも、台本が想定量のままなら差は0になるよう、額に「単価 ×（今の量 − 想定量）」を足す
    const deltaYen = qtyDeltaYen(line.unitPriceYen, nowDriver.value, line.qtyMilli);
    const projectedYen = amountYen + deltaYen;
    if (projectedYen < 0) return unknown('予算書の額が単価×想定量より小さく、見込額が負になるため数えられません');
    // 予算書の行の想定量（数量の千分の一の整数）を、見せるために添える
    out.baseQty = line.qtyMilli / 1000;
    return capped(deltaYen, () => done({projectedYen, deltaYen}));
  }
  return unknown('比べ方が選ばれていません');
  } catch (error) {
    // 額が大きすぎて整数として確かめられない行は、全体を止めず、その行だけ数えない
    return unknown(`金額が大きすぎて数えられません（${error.message}）`);
  }
}

// 信号: 差が0以下なら収まる、予備費以下なら予備費の範囲、超えれば予備費を超える。印が無い・数を出せた行が無いときは前提が足りない
export function signalOf({computedRows, deltaYen, contingencyYen}) {
  if (computedRows === 0) return 'unknown';
  if (deltaYen <= 0) return 'ok';
  return deltaYen <= contingencyYen ? 'within_contingency' : 'over';
}

// lines: 予算書の行（lineView）。version: {managementFeeYen, contingencyYen, taxRateBps}。marks: effectiveMarks の結果
// now・base: computeDrivers の結果（base は基準稿が無ければ null）
export function buildOutlook({lines, version, marks, now, base}) {
  const rows = lines.map((line) => projectLine(line, marks.get(key(line.categoryCode, line.lineNo)), now, base));
  const marked = rows.filter((r) => r.status !== 'fixed');
  const computed = rows.filter((r) => r.status === 'computed');
  const unknownRows = rows.filter((r) => r.status === 'unknown');
  const deltaYen = sumYen(computed.map((r) => r.deltaYen));
  const budget = budgetTotals({lines, managementFeeYen: version.managementFeeYen, contingencyYen: version.contingencyYen, taxRateBps: version.taxRateBps});
  const categories = BUDGET_CATEGORIES.map((category) => {
    const own = rows.filter((r) => r.categoryCode === category.code);
    const ownUnknown = own.filter((r) => r.status === 'unknown');
    return {code: category.code, name: category.name, budgetYen: sumYen(own.map((r) => r.amountYen)), deltaYen: sumYen(own.filter((r) => r.status === 'computed').map((r) => r.deltaYen)),
      markedRows: own.filter((r) => r.status !== 'fixed').length, unknownRows: ownUnknown.length, unknownBudgetYen: sumYen(ownUnknown.map((r) => r.amountYen))};
  });
  const signal = signalOf({computedRows: computed.length, deltaYen, contingencyYen: version.contingencyYen});
  return {
    rows, categories,
    totals: {
      budgetDirectYen: budget.directYen, managementFeeYen: budget.managementFeeYen, contingencyYen: budget.contingencyYen,
      budgetTotalExTaxYen: budget.totalExTaxYen, projectedTotalExTaxYen: sumYen([budget.totalExTaxYen, deltaYen]), deltaYen,
      markedRows: marked.length, computedRows: computed.length, unknownRows: unknownRows.length, unknownBudgetYen: sumYen(unknownRows.map((r) => r.amountYen)),
      // 数えた行のうち、尺・場所・昼夜が一部の場面で空のまま数えた量を使った行（少なく数えている可能性がある）
      partialRows: computed.filter((r) => r.partial).length,
      // 予備費のうち、見込みの増えた分を引いた残り（数を出せない行があるときは確かめられないので出さない）
      contingencyLeftYen: unknownRows.length === 0 && computed.length > 0 ? budget.contingencyYen - deltaYen : null,
    },
    signal, signalLabel: SIGNALS[signal], incomplete: unknownRows.length > 0, partial: computed.some((r) => r.partial),
    topRows: computed.filter((r) => r.deltaYen > 0).sort((a, b) => b.deltaYen - a.deltaYen || a.categoryCode.localeCompare(b.categoryCode) || a.lineNo - b.lineNo).slice(0, TOP_ROWS),
    unknownList: unknownRows,
  };
}

// 駆動量ごとの、基準稿から今の稿への増減
export function driverChanges(now, base) {
  return DRIVER_KEYS.map((k) => {
    const n = now[k];
    const b = base ? base[k] : null;
    return {key: k, label: n.label, unit: n.unit, nowQty: n.value, baseQty: b ? b.value : null,
      deltaQty: n.value != null && b && b.value != null ? n.value - b.value : null, nowReason: n.reason, baseReason: b ? b.reason : null, partial: n.partial};
  });
}

const touchesNight = (changes) => changes.find((c) => c.field === 'dayNight' && (NIGHT_CODES.includes(c.from) !== NIGHT_CODES.includes(c.to)));

// 稿の差分（revision-diff-model の diffRevisions の結果）から、駆動量ごとに効いた場面の S# を返す（FR-PROD-LPO-038）
export function driverEffects(diff) {
  const added = diff.added;
  const removed = diff.removed;
  const changedBy = (fields) => diff.changed.filter((c) => c.changes.some((x) => fields.includes(x.field))).map((c) => c.sceneNo);
  const nos = (list) => list.map((s) => s.sceneNo);
  const withMinutes = (list) => list.filter((s) => s.estimatedMinutes != null);
  return {
    scene_count: {added: nos(added), removed: nos(removed), changed: []},
    total_minutes: {added: nos(withMinutes(added)), removed: nos(withMinutes(removed)), changed: changedBy(['estimatedMinutes'])},
    location_count: {added: nos(added.filter((s) => s.location != null)), removed: nos(removed.filter((s) => s.location != null)), changed: changedBy(['location'])},
    night_scenes: {added: nos(added.filter((s) => NIGHT_CODES.includes(s.dayNight))), removed: nos(removed.filter((s) => NIGHT_CODES.includes(s.dayNight))),
      changed: diff.changed.filter((c) => touchesNight(c.changes)).map((c) => c.sceneNo)},
    cast_count: {added: nos(added.filter((s) => s.cast.length)), removed: nos(removed.filter((s) => s.cast.length)), changed: changedBy(['cast'])},
    shoot_days: {added: nos(added), removed: nos(removed), changed: changedBy(['location', 'dayNight', 'estimatedMinutes'])},
    cast_person_days: {added: nos(added.filter((s) => s.cast.length)), removed: nos(removed.filter((s) => s.cast.length)), changed: changedBy(['cast', 'location', 'dayNight', 'estimatedMinutes'])},
    props_count: {added: [], removed: [], changed: []},
    props_vehicle: {added: [], removed: [], changed: []},
  };
}
