// 日々スケの JSON（言語 call-sheet/1）と、取り込んだあとの制作情報（GET /api/production の返り値）を欄ごとに突き合わせる。純関数。
// 会社ルートの plans/2026-11-27-data-accuracy-check.md の手順2（精度 (b) 保存）。取り込み（call-sheet-import.mjs）が JSON の欄を
// どの値にするかを同じ部品（sceneSpecs・planSheet・expandCast）でたどり、「入るはずの値」と「入った値」を比べる。
// 役とロケ地は取り込みが同じ名前のいまある識別子へ寄せるので、識別子でなく名前で比べる。文字の欄は全角と半角・空白の揺れを同じとみる（textKey）。
// 報告の場所は日付・S#・役の番号（source.characters の何番目か）だけにし、値（人名・あらすじなど）は withValues のときだけ載せる。
import {expandCast, planSheet, sceneSpecs} from './call-sheet-import.mjs';

const at = (date, clock) => (clock ? `${date}T${clock}` : null);
const eighths = (pages) => (pages == null ? null : Math.round(pages * 8));
const same = (a, b) => (a ?? null) === (b ?? null);
const sameSet = (a, b) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
// 文字の欄（あらすじ・場所・帯の名前）は表記の揺れを同じとみる: 全角と半角（NFKC。「４」と「4」、全角の空白）と、空白の続き・前後の空白
export const textKey = (value) => (value == null ? null : String(value).normalize('NFKC').replace(/\s+/gu, ' ').trim());
const sameText = (a, b) => textKey(a) === textKey(b);

// 各日の最後に出た版（取り込みと同じ選び方）
const latestSheets = (sheets) => [...new Map(sheets.map((sheet) => [sheet.date, sheet])).values()];

export function compareCallSheets(source, production, {withValues = false} = {}) {
  const problems = [];
  let checked = 0;
  // 欄の種類（area.field）ごとの比べた数とずれの数。画面の照合の表（call-sheet-verify-view.mjs）が使う。値は持たない
  const fields = new Map();
  const check = (area, where, field, expected, actual, equal = same(expected, actual)) => {
    checked += 1;
    const tally = fields.get(`${area}.${field}`) || fields.set(`${area}.${field}`, {area, field, checked: 0, problems: 0}).get(`${area}.${field}`);
    tally.checked += 1;
    if (equal) return;
    tally.problems += 1;
    const missing = actual === undefined;
    problems.push({area, where, field, kind: missing ? 'missing' : 'mismatch', ...(withValues ? {expected, actual: missing ? null : actual} : {})});
  };

  const roleNo = new Map(source.characters.map((c, index) => [c.key, index + 1]));
  const sourceName = new Map(source.characters.map((c) => [c.key, c.name]));
  const names = (keys) => expandCast(source, keys).map((key) => sourceName.get(key) ?? key);
  const characterName = new Map((production.characters || []).map((c) => [c.key, c.name]));
  const locationName = new Map((production.locations || []).map((l) => [l.key, l.name]));
  const sourceLocationName = new Map(source.locations.map((l) => [l.key, l.name]));
  const sceneByNo = new Map((production.scenes || []).map((s) => [s.scene_no, s]));
  const sceneNoOf = new Map((production.scenes || []).map((s) => [s.id, s.scene_no]));
  const detailOf = new Map((production.sceneDetails || []).map((d) => [d.scene_id, d]));

  // シーン（各 S# の最後に出た行の値）
  const specs = sceneSpecs(source.sheets);
  const latest = latestSheets(source.sheets);
  const castOf = new Map([...specs].map(([no, spec]) => [no, new Set(names(spec.cast))]));
  for (const sheet of latest) for (const row of sheet.rows) if (row.again) for (const no of row.s) for (const name of names(row.cast || [])) castOf.get(no)?.add(name);
  for (const spec of specs.values()) {
    const where = `S#${spec.sceneNo}`, scene = sceneByNo.get(spec.sceneNo);
    if (!scene) { check('scene', where, 'scene_no', spec.sceneNo, undefined); continue; }
    check('scene', where, 'day_night', spec.dayNight, scene.day_night);
    check('scene', where, 'location', spec.location, scene.location, sameText(spec.location, scene.location));
    check('scene', where, 'synopsis', spec.synopsis, scene.synopsis ?? '', sameText(spec.synopsis ?? '', scene.synopsis ?? ''));
    const detail = detailOf.get(scene.id);
    check('scene', where, 'page_eighths', eighths(spec.pages), detail ? detail.page_eighths : undefined);
    // loc の無い行は取り込みがいまのロケ地を残すので比べない
    if (spec.loc) check('scene', where, 'loc', sourceLocationName.get(spec.loc), detail ? locationName.get(detail.location_key) : undefined);
    const actualCast = (production.appearances || []).filter((a) => a.scene_id === scene.id).map((a) => characterName.get(a.character_key) ?? a.character_key);
    const expectedCast = [...castOf.get(spec.sceneNo)];
    check('scene', where, 'cast', expectedCast, actualCast, sameSet(expectedCast, actualCast));
  }

  // 撮影日（各日の最新の版）: 並び・予定の時刻・帯・入り時間・切り替えの印
  for (const sheet of latest) {
    const day = (production.days || []).find((d) => d.shoot_date === sheet.date && d.unit === source.work.unit);
    if (!day) { check('day', sheet.date, 'shoot_date', sheet.date, undefined); continue; }
    const {assignments, slots} = planSheet(source, sheet);
    const actual = [...(day.assignments || [])].sort((a, b) => a.sequence_order - b.sequence_order);
    check('day', sheet.date, 'assignments', assignments.length, actual.length);
    assignments.forEach((a, index) => {
      const row = actual[index], where = `${sheet.date} #${index + 1}`;
      check('day', where, 'scene', a.sceneNo, row ? sceneNoOf.get(row.scene_id) : undefined);
      check('day', where, 'planned_start', at(sheet.date, a.start), row ? row.planned_start : undefined);
      check('day', where, 'planned_end', at(sheet.date, a.end), row ? row.planned_end : undefined);
    });
    const daySlots = (production.daySlots || []).filter((s) => s.day_id === day.id);
    slots.forEach((slot, index) => {
      const row = daySlots.find((s) => s.key === `slot-${index + 1}`), where = `${sheet.date} 帯${index + 1}`;
      check('slot', where, 'kind', slot.kind, row ? row.kind : undefined);
      check('slot', where, 'label', slot.label, row ? row.label : undefined, row ? sameText(slot.label, row.label) : false);
      check('slot', where, 'after_scene_order', slot.after, row ? row.after_scene_order : undefined);
      check('slot', where, 'planned_start', at(sheet.date, slot.start), row ? row.planned_start : undefined);
      check('slot', where, 'planned_end', at(sheet.date, slot.end), row ? row.planned_end : undefined);
    });
    const dayCalls = (production.calls || []).filter((c) => c.day_id === day.id);
    for (const entry of sheet.calls) for (const key of expandCast(source, entry.who)) {
      const row = dayCalls.find((c) => (characterName.get(c.character_key) ?? c.character_key) === (sourceName.get(key) ?? key));
      const where = `${sheet.date} 役${roleNo.get(key) ?? '?'}`, callTime = at(sheet.date, entry.time);
      check('call', where, 'call_time', callTime, row ? row.call_time : undefined);
      check('call', where, 'ready_time', entry.ready ? callTime : null, row ? row.ready_time : undefined);
    }
    // 印: 連続か準備が要る役がある行だけに印があり、無い行には印が無い
    const marks = (production.transitionMarks || []).filter((m) => m.day_id === day.id);
    for (const row of sheet.rows) {
      if (row.slot || row.again || !row.s) continue;
      const prep = [...new Set(names(row.prep || []))];
      for (const no of row.s) {
        const mark = marks.find((m) => sceneNoOf.get(m.scene_id) === no), where = `${sheet.date} S#${no}`;
        check('mark', where, 'continuous', row.continuous === true, mark ? Boolean(mark.continuous) : false);
        const actualPrep = mark ? (mark.prep_keys || []).map((k) => characterName.get(k) ?? k) : [];
        check('mark', where, 'prep', prep, actualPrep, sameSet(prep, actualPrep));
      }
    }
  }

  const mismatched = problems.filter((p) => p.kind === 'mismatch').length, missing = problems.length - mismatched;
  return {checked, matched: checked - problems.length, mismatched, missing, problems, fields: [...fields.values()]};
}

// 照合の報告を数と欄の名前だけの行にする（値は載せない）
export function compareReportLines(report) {
  const lines = [`照合: ${report.checked}欄・一致 ${report.matched}・不一致 ${report.mismatched}・欠け ${report.missing}`];
  const byField = new Map();
  for (const p of report.problems) byField.set(`${p.area}.${p.field}`, (byField.get(`${p.area}.${p.field}`) || 0) + 1);
  for (const [field, count] of [...byField].sort()) lines.push(`  ${field}: ${count}`);
  for (const p of report.problems.slice(0, 50)) lines.push(`  - ${p.kind === 'missing' ? '欠け' : '不一致'} ${p.where} ${p.area}.${p.field}`);
  if (report.problems.length > 50) lines.push(`  …ほか ${report.problems.length - 50}件`);
  return lines;
}
