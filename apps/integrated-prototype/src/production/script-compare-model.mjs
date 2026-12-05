// 台本のシーンの JSON（「まず登録」・台本の確定に送るシーンの一覧の形）と、登録したあとの制作情報（GET /api/production の返り値）を欄ごとに突き合わせる。純関数。
// 会社ルートの plans/2026-11-27-data-accuracy-check.md の手順3（精度 (b) 保存）。登録（src/production.mjs の productionCommitStatements と
// script-register-store.mjs の registerScript）が JSON の欄をどの値にするかをたどる: scenes の昼夜・場所・あらすじ、シーンの詳細の予定の分・頁、
// 出演の名前ごとの役と出演の行。役は名前で比べる（登録は役の識別子を「role:名前」にするが、日々スケの取り込みなどで別の識別子の同じ名前の役もありうる）。
// 文字の欄は全角と半角・空白の揺れを同じとみる（call-sheet-compare-model の textKey）。報告の場所は S# だけにし、値（あらすじ・人名など）は withValues のときだけ載せる。
import {textKey} from './call-sheet-compare-model.mjs';
const same = (a, b) => (a ?? null) === (b ?? null);
const sameSet = (a, b) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
const clean = (value) => (value == null ? null : String(value).trim() || null);
const sameText = (a, b) => textKey(a) === textKey(b);
const number = (value) => (value == null || value === '' ? null : Number(value));

// 一覧そのものか {scenes: [...]} を受け取る（登録の要求の本文をそのまま保存した JSON も読めるように）
export function scriptScenesOf(source) {
  const scenes = Array.isArray(source) ? source : source?.scenes;
  if (!Array.isArray(scenes) || !scenes.length) throw new Error('台本の JSON は、シーンの一覧か {scenes: [...]} にしてください');
  return scenes.map((raw, index) => {
    const sceneNo = clean(raw?.sceneNo);
    if (!sceneNo) throw new Error(`${index + 1}件目のシーンに sceneNo がありません`);
    const dayNight = clean(raw.dayNight);
    return {sceneNo, dayNight: dayNight ? dayNight.toUpperCase() : null, location: clean(raw.location), synopsis: clean(raw.synopsis) ?? '',
      cast: [...new Set((Array.isArray(raw.cast) ? raw.cast : []).map(clean).filter(Boolean))],
      estimatedMinutes: number(raw.estimatedMinutes), pageEighths: number(raw.pageEighths)};
  });
}

export function compareScript(source, production, {withValues = false} = {}) {
  const problems = [];
  let checked = 0;
  const check = (where, field, expected, actual, equal = same(expected, actual)) => {
    checked += 1;
    if (equal) return;
    const missing = actual === undefined;
    problems.push({area: 'scene', where, field, kind: missing ? 'missing' : 'mismatch', ...(withValues ? {expected, actual: missing ? null : actual} : {})});
  };
  const characterName = new Map((production.characters || []).map((c) => [c.key, c.name]));
  const sceneByNo = new Map((production.scenes || []).map((s) => [s.scene_no, s]));
  const detailOf = new Map((production.sceneDetails || []).map((d) => [Number(d.scene_id), d]));
  for (const scene of scriptScenesOf(source)) {
    const where = `S#${scene.sceneNo}`, row = sceneByNo.get(scene.sceneNo);
    if (!row) { check(where, 'scene_no', scene.sceneNo, undefined); continue; }
    check(where, 'day_night', scene.dayNight, row.day_night ?? null);
    check(where, 'location', scene.location, clean(row.location), sameText(scene.location, clean(row.location)));
    check(where, 'synopsis', scene.synopsis, row.synopsis ?? '', sameText(scene.synopsis, row.synopsis ?? ''));
    const detail = detailOf.get(Number(row.id));
    check(where, 'estimated_minutes', scene.estimatedMinutes, detail ? number(detail.estimated_minutes) : null);
    check(where, 'page_eighths', scene.pageEighths, detail ? number(detail.page_eighths) : null);
    const actualCast = (production.appearances || []).filter((a) => Number(a.scene_id) === Number(row.id)).map((a) => characterName.get(a.character_key) ?? a.character_key);
    check(where, 'cast', scene.cast, actualCast, sameSet(scene.cast, actualCast));
  }
  const mismatched = problems.filter((p) => p.kind === 'mismatch').length;
  return {checked, matched: checked - problems.length, mismatched, missing: problems.length - mismatched, problems};
}
