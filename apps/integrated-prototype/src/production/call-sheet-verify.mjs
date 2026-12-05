// 日々スケを取り込んだすぐあとに、制作情報を読み戻して JSON と欄ごとに照らす（FR-PROD-SCHED-133。精度 (b) 保存。
// 会社ルートの plans/2026-11-27-data-accuracy-check.md の手順7「システムで完結させる」）。
// 画面（CallSheetImport.jsx）と道具（scripts/import-call-sheets.mjs）が同じこの1つを呼ぶ。比べ方は call-sheet-compare-model.mjs の compareCallSheets。
// 既定で返すのは数と、ずれた欄の場所（日付・S#・役の番号）と欄の名前だけで、値（人名・あらすじなど）は返さない（道具の出力）。
// 画面だけは withValues で、ずれた欄の JSON の値とシステムの値を受け取って並べる（FR-PROD-SCHED-134。代表 2026-12-05「A で」）。
// 値はブラウザの中で画面に出すだけで、道具の出力・ログには載せない。lines はどちらでも値を含まない。
// call(method, path) は /api からの道で受け口を呼び、JSON を返す（call-sheet-import.mjs と同じ形）。
import {compareCallSheets, compareReportLines} from './call-sheet-compare-model.mjs';

export async function verifyImportedCallSheets(call, source, workId, {withValues = false} = {}) {
  const production = await call('GET', `/production?workId=${workId}`);
  const {checked, matched, mismatched, missing, problems, fields} = compareCallSheets(source, production, {withValues});
  const report = {checked, matched, mismatched, missing, fields,
    problems: problems.map(({area, where, field, kind, expected, actual}) => ({area, where, field, kind, ...(withValues ? {expected, actual} : {})}))};
  return {...report, ok: problems.length === 0, lines: compareReportLines(report)};
}
