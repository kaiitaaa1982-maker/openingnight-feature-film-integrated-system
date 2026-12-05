// 香盤の保存（PUT /api/production/:workId）が、いまある行を減らすかを数える（FR-CORE-DATA-067）。
// 保存は12表（地点〈移行 20261126T1945〉と切り替えの印〈移行 20261127T0930〉を含む。地点の写真は残る地点の分を入れ直す）を作品ごとに入れ直すので、本文に無い行は消える。AI（サービストークン）の経路は追加と更新だけを許し、
// 行を減らす保存は受け口が 403 にする（代表の裁定 2026-11-23「削除は人の操作」）。
// current は production-store.mjs の readProductionRowKeys、next は normalizeProduction（src/production.mjs）の結果。
// 行は表ごとの識別子（役・ロケ地・衣装は key、出演は シーン×役 など）で比べ、中身の変更は数えない

const TABLES = [
  ['characters', '役', (row) => row.key],
  ['locations', 'ロケ地', (row) => row.key],
  ['locationParkings', 'ロケ地の駐車場', (row) => `${row.location_key}\u0000${Number(row.parking_no)}`],
  ['locationPoints', 'ロケ地の地点', (row) => `${row.location_key}\u0000${row.point_key}`],
  ['locationPlans', 'ロケ地の見取り図', (row) => row.location_key],
  ['sceneDetails', 'シーンの詳細', (row) => Number(row.scene_id)],
  ['appearances', '出演', (row) => `${Number(row.scene_id)}\u0000${row.character_key}`],
  ['looks', '衣装', (row) => row.key],
  ['sceneLooks', '着用シーン', (row) => `${Number(row.scene_id)}\u0000${row.look_key}`],
  ['daySlots', '日々スケの項目', (row) => `${Number(row.day_id)}\u0000${row.key}`],
  ['calls', '入り時間', (row) => `${Number(row.day_id)}\u0000${row.character_key}`],
  ['transitionMarks', '切り替えの印', (row) => `${Number(row.day_id)}\u0000${Number(row.scene_id)}`],
];

// [{table, label, count}]。減る行が無ければ空
export function productionRemovals(current, next) {
  const out = [];
  for (const [table, label, idOf] of TABLES) {
    const kept = new Set((next[table] ?? []).map(idOf));
    const count = (current[table] ?? []).filter((row) => !kept.has(idOf(row))).length;
    if (count) out.push({table, label, count});
  }
  return out;
}

export const productionRemovalMessage = (removals) =>
  `AI のトークンでは、香盤のいまある行を減らす保存はできません（${removals.map((r) => `${r.label} ${r.count}件`).join('・')}）。行を外すのは人が画面から行ってください`;
