// ロケ香盤・見通し・進言の受け口が使う、番号の読み取りと誤りの応答の部品
export const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);

// 入力の検査の誤り（{where, message}）を、400 の応答にする（全部の誤りを details.problems に返す）
export const problemsResponse = (bad, c, problems) => bad(c, `${problems.length}件の誤りがあります。${problems[0].where ? `${problems[0].where}: ` : ''}${problems[0].message}`, 400, {problems});

export const DAY_MINUTES_RANGE = Object.freeze({min: 30, max: 1440});
// 1日の撮影分（分）。空は null、範囲の外・整数でない値は undefined（呼び出し側が 400 にする）
export function readDayMinutes(raw) {
  if (raw == null || String(raw).trim() === '') return null;
  const text = String(raw).normalize('NFKC').trim();
  const value = /^\d+$/.test(text) ? Number(text) : NaN;
  return Number.isSafeInteger(value) && value >= DAY_MINUTES_RANGE.min && value <= DAY_MINUTES_RANGE.max ? value : undefined;
}
