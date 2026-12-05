// 年度の売上推移（流通区分別・取引先別）。年間売上の集計（annual-sales-model の buildAnnualSales）の結果から、
// 区分別の行と、取引先別の上位 N 件＋「その他」の行を作る。DB に依存しない純関数。
// 構成比は表示用の比（年間売上の帳票と同じ。保存・計算には使わない）。

export const TOP_PARTNERS = 12;
export const OTHERS_LABEL = 'その他';

const bigSum = (values) => {
  const n = values.reduce((acc, value) => acc + BigInt(value || 0), 0n);
  if (n > BigInt(Number.MAX_SAFE_INTEGER) || n < BigInt(Number.MIN_SAFE_INTEGER)) throw new Error('金額合計が安全な整数範囲外です');
  return Number(n);
};
const share = (part, whole) => (whole ? part / whole : null);

// 区分別: 決まった並び（配信・業務用VOD・ビデオ・放送・劇場・海外・その他）で、0円の区分は出さない
export function familyRows(result, families) {
  const byKey = new Map(result.rows.map((row) => [row.keys[0], row]));
  const grand = result.totals.total;
  return families.map((f) => byKey.get(f.key)).filter(Boolean)
    .map((row) => ({key: row.keys[0], label: row.label, values: row.values, total: row.total, share: share(row.total, grand)}));
}

// 取引先別: 年度計の大きい順に上位 n 件、残りを「その他」に足す。行の和は全体の合計と一致する
export function topPartnerRows(result, {n = TOP_PARTNERS, partners = new Map()} = {}) {
  const grand = result.totals.total;
  const sorted = [...result.rows].sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, 'ja'));
  const top = sorted.slice(0, n).map((row) => ({key: String(row.keys[0]), label: row.label, sub: partners.get(row.keys[0]) || null,
    values: row.values, total: row.total, share: share(row.total, grand)}));
  const rest = sorted.slice(n);
  if (rest.length) {
    const values = result.months.map((_, index) => bigSum(rest.map((row) => row.values[index])));
    const total = bigSum(values);
    top.push({key: 'others', label: OTHERS_LABEL, sub: `${rest.length}社`, values, total, share: share(total, grand), others: true});
  }
  return top;
}

// 行の和と全体の合計の照合（差があれば帳票に出す）
export function breakdownCheck(rows, result) {
  const sum = bigSum(rows.map((row) => row.total));
  return {sum, total: result.totals.total, diff: sum - result.totals.total};
}
