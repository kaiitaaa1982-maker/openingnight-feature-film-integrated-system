// 売上管理表（旧の売上管理表の形）の行を組む純関数。年間売上の受け口の2つの軸（method・management）の結果から作る。
// - 上の段: 販売方式ごとの月別と実績合計・全体に占める比。並びは SALES_METHODS の順、調整金額は最後、続けて合計
// - 下の段: 部門 › 各社（取引先）› サービス名 › 販売方式 の行に月別と実績合計。部門の名前は部門の最初の行だけに出す。
//   部門の比は各社のまとまり（同じ部門の同じ取引先の行）の和を部門の和で割った値で、まとまりの最初の行だけに出す（旧の表と同じ）
// 調整金額（流通ID F001）は下の段に出さない（上の段だけ）。
import {SALES_DEPARTMENTS, SALES_METHODS} from './annual-sales-model.mjs';

const sum = (values) => values.reduce((a, b) => a + b, 0);
const share = (part, whole) => (whole ? part / whole : null);

export function managementSummary(methodResult) {
  const byKey = new Map((methodResult?.rows || []).map((row) => [row.keys[0], row]));
  const months = methodResult?.months || [];
  const empty = months.map(() => 0);
  const grand = methodResult?.totals?.total ?? 0;
  const rows = SALES_METHODS.filter((m) => m.key === 'adjust' || byKey.has(m.key) || ['broadcast', 'svod', 'tvod', 'est', 'avod'].includes(m.key)).map((m) => {
    const row = byKey.get(m.key);
    const values = row ? row.values : empty;
    return {key: m.key, label: m.label, values, total: row ? row.total : 0, share: m.key === 'adjust' ? null : share(row ? row.total : 0, grand), adjust: m.key === 'adjust'};
  });
  return {months, rows, total: {label: '合計', values: methodResult?.totals?.values || empty, total: grand}};
}

export function managementDetail(managementResult) {
  const months = managementResult?.months || [];
  const order = new Map(SALES_DEPARTMENTS.map((d, index) => [d.key, index]));
  const rows = (managementResult?.rows || []).filter((row) => row.labels[3] !== '調整金額' && row.labels[3] !== '調整');
  rows.sort((a, b) => (order.get(a.keys[0]) ?? 99) - (order.get(b.keys[0]) ?? 99)
    || a.labels[1].localeCompare(b.labels[1], 'ja') || a.labels[2].localeCompare(b.labels[2], 'ja') || a.labels[3].localeCompare(b.labels[3], 'ja'));
  const deptTotal = new Map(), groupTotal = new Map();
  for (const row of rows) {
    deptTotal.set(row.keys[0], (deptTotal.get(row.keys[0]) || 0) + row.total);
    const g = `${row.keys[0]}|${row.keys[1]}`;
    groupTotal.set(g, (groupTotal.get(g) || 0) + row.total);
  }
  const out = [];
  let lastDept = null, lastGroup = null;
  for (const row of rows) {
    const g = `${row.keys[0]}|${row.keys[1]}`;
    const firstOfDept = row.keys[0] !== lastDept;
    const firstOfGroup = g !== lastGroup;
    out.push({key: row.key, department: firstOfDept ? row.labels[0] : '', partner: row.labels[1], service: row.labels[2], method: row.labels[3],
      values: row.values, total: row.total, departmentShare: firstOfGroup ? share(groupTotal.get(g), deptTotal.get(row.keys[0])) : null, firstOfDept});
    lastDept = row.keys[0];
    lastGroup = g;
  }
  return {months, rows: out, departmentTotals: Object.fromEntries(deptTotal)};
}

// 上の段の合計と下の段＋調整の和が同じか（どちらも年間売上の同じ明細から作る。ずれたら画面と Excel に出す）
export function managementCheck(summary, detail) {
  const adjust = summary.rows.find((row) => row.adjust)?.total || 0;
  const detailSum = sum(detail.rows.map((row) => row.total));
  return {diff: summary.total.total - (detailSum + adjust)};
}
