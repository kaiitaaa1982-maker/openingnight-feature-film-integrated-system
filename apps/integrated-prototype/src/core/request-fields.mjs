// 受け口の本文の、知らない欄を誤りにする共通の部品（docs/rules/architecture.md「受け口の本文の知らない欄」）。
// 黙って捨てると、送った側（人の画面・AI）は書いたつもりの値が入っていないことに気づけない。
// 入力の検査関数（*-model.mjs の normalize…）が、自分の errors にこの結果を足す。DB にも画面にも触れない純関数。

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// raw の欄のうち allowed に無いものを、{field, message, allowed} の誤りの一覧にする（無ければ空の配列）。
// field: 入れ子の欄なら親の名前（例 'breakdown' → 'breakdown.extra'）。ignore: 別の誤りの文を出す欄（ここでは数えない）。
// raw がオブジェクトでなければ空の配列（形の誤りは呼び出し側の検査が出す）
export function unknownFieldErrors(raw, allowed, {field = null, ignore = []} = {}) {
  if (!isPlainObject(raw)) return [];
  const known = new Set([...allowed, ...ignore]);
  return Object.keys(raw)
    .filter((key) => !known.has(key))
    .map((key) => ({
      field: field ? `${field}.${key}` : key,
      message: `知らない欄です（受け付ける欄: ${allowed.join('・')}）`,
      allowed: [...allowed],
    }));
}
