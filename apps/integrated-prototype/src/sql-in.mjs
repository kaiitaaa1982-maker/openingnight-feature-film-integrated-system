// Cloudflare D1 は1つの問い合わせに渡せる値（?）が100個まで。IN (...) に並べる値が多いときは分けて問い合わせ、結果をつなぐ。
// SQL の中の「(:in)」を値の数だけの (?,?,…) に置き換える。前後の値は before・after に渡す。
// 分けて読むと ORDER BY は分けた単位でしか効かないため、並び順が要るときは呼び出し側で並べ直す（sortBy を渡してもよい）。
export const IN_CHUNK = 80;

export async function allIn(db, sql, {before = [], ids = [], after = [], size = IN_CHUNK, sortBy} = {}) {
  if (!sql.includes('(:in)')) throw new Error('allIn: SQL に (:in) がありません');
  const list = [...new Set(ids)];
  if (!list.length) return [];
  const rows = [];
  for (let start = 0; start < list.length; start += size) {
    const part = list.slice(start, start + size);
    rows.push(...await db.all(sql.replace('(:in)', `(${part.map(() => '?').join(',')})`), [...before, ...part, ...after]));
  }
  return sortBy ? rows.sort(sortBy) : rows;
}

// 形の違う読み取りを、種別つきの1文（UNION ALL）にまとめる（帳票の受け口の SQL の本数を保つ。会社への利益額の組織の事実の文など）。
// reads は {sql, params, fields}（fields はその読み取りが返す列）。列はすべての読み取りの列の和で、無い列は NULL を入れる（textColumns の列は
// 文字の NULL、ほかは整数の NULL。PostgreSQL の UNION は列の型をそろえるため）。行は read_kind（reads の並びの番号）を持つ。
// withClause（{name, sql, params}）を渡すと、文の頭に WITH name AS (sql) を置き、どの読み取りからも (SELECT id FROM name) で引ける（範囲の値を1回だけ渡す。
// D1 の1文の値は100個まで）。行の並びは決めないので、読む側が並べる
export function unionAllReads(reads, {textColumns = [], withClause = null} = {}) {
  const columns = [...new Set(reads.flatMap((read) => read.fields))];
  const text = new Set(textColumns);
  const body = reads.map((read, i) => `SELECT ${i} AS read_kind, ${columns.map((column) =>
    `${read.fields.includes(column) ? `r.${column}` : text.has(column) ? 'CAST(NULL AS TEXT)' : 'CAST(NULL AS INTEGER)'} AS ${column}`).join(', ')}
    FROM (${read.sql}) r`).join('\nUNION ALL\n');
  const head = withClause ? `WITH ${withClause.name} AS (${withClause.sql})\n` : '';
  return {sql: `${head}${body}`, params: [...(withClause?.params ?? []), ...reads.flatMap((read) => read.params)]};
}

// unionAllReads の結果の行を、読み取りの番号ごとの配列にする（read_kind は落とさない）
export function rowsByReadKind(rows, count) {
  const out = Array.from({length: count}, () => []);
  for (const row of rows) out[Number(row.read_kind)]?.push(row);
  return out;
}
