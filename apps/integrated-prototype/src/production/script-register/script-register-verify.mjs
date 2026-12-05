// 台本の「まず登録」が済んだすぐあとに、制作情報を読み戻して送ったシーンと欄ごとに照らす（FR-PROD-STRUCT-018。精度 (b) 保存。
// 会社ルートの plans/2026-11-27-data-accuracy-check.md の手順7）。台本の構造化の画面（src/Workflow.jsx）が呼ぶ。
// 比べ方は script-compare-model.mjs の compareScript（FR-PROD-STRUCT-017）。返すのは数と、ずれた欄の場所（S#）と欄の名前だけで、値は返さない。
// request(path) は /api からの道で受け口を読み、JSON を返す（画面の api-client と同じ形）。
import {compareReportLines} from '../call-sheet-compare-model.mjs';
import {compareScript} from '../script-compare-model.mjs';

export async function verifyRegisteredScript(request, scenes, workId) {
  const production = await request(`/production?workId=${workId}`);
  const {checked, matched, mismatched, missing, problems} = compareScript(scenes, production);
  const report = {checked, matched, mismatched, missing, problems: problems.map(({area, where, field, kind}) => ({area, where, field, kind}))};
  return {...report, ok: problems.length === 0, lines: compareReportLines(report)};
}
