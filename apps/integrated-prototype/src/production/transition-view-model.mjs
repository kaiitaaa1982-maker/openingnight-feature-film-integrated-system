// 撮影日の切り替えの確かめの画面（案B。会社ルートの plans/2026-11-24-shooting-transitions.md の手順5）の表示の計算。純関数。
// 撮影日の並びのシーンの行のあいだに、切り替えの行（空き・要る分・内訳・判定）と食事の行を挟み、シーンごとの押しと撮了の見込みを出す。
// 入力は GET /api/production の返り値の形（scenes・sceneDetails・appearances・looks・sceneLooks・daySlots・transitionMarks・transitions）。
import {checkTransitions, projectWrap, TransitionInputError, TRANSITION_KINDS} from './transition-model.mjs';

const clock = (value) => (value ? value.slice(11, 16).replace(/^0/, '') : '');

// 撮影日1日分のシーン（並びの順）。計算の入力の形にする
export function transitionScenes(day, graph) {
  const sceneOf = new Map((graph.scenes || []).map((s) => [s.id, s]));
  const detailOf = new Map((graph.sceneDetails || []).map((d) => [d.scene_id, d]));
  const lookOf = new Map((graph.looks || []).map((l) => [l.key, l]));
  const markOf = new Map((graph.transitionMarks || []).filter((m) => m.day_id === day.id).map((m) => [m.scene_id, m]));
  return [...(day.assignments || [])].sort((a, b) => a.sequence_order - b.sequence_order).map((a) => {
    const scene = sceneOf.get(a.scene_id) || {};
    const cast = (graph.appearances || []).filter((x) => x.scene_id === a.scene_id).map((x) => x.character_key).sort();
    const looks = {};
    for (const sl of graph.sceneLooks || []) if (sl.scene_id === a.scene_id && lookOf.has(sl.look_key)) looks[lookOf.get(sl.look_key).character_key] = sl.look_key;
    const mark = markOf.get(a.scene_id);
    return {id: a.scene_id, sceneNo: scene.scene_no ?? '', start: a.planned_start || null, end: a.planned_end || null,
      actualStart: a.actual_start || null, actualEnd: a.actual_end || null, dayNight: scene.day_night ?? null,
      locationKey: detailOf.get(a.scene_id)?.location_key ?? null, cast, looks,
      continuous: Boolean(mark?.continuous), prepKeys: [...(mark?.prep_keys || [])]};
  });
}

const kindsText = (hits) => [...new Set(hits.map((h) => (h.unverified ? `${TRANSITION_KINDS[h.kind]}（未確定）` : TRANSITION_KINDS[h.kind])))].join('・');
const needText = (min, max) => (max == null ? `${min}〜` : min === max ? `${min}` : `${min}〜${max}`);

// 表の行と撮了の見込み。読めない値は止めて error を返す（推し量って出さない）
export function transitionView(day, graph, {now = null} = {}) {
  const scenes = transitionScenes(day, graph);
  const meals = (graph.daySlots || []).filter((s) => s.day_id === day.id && s.kind === 'meal' && s.planned_start && s.planned_end)
    .map((s) => ({label: s.label, start: s.planned_start, end: s.planned_end}));
  const options = {rules: graph.transitions?.rules, prep: graph.transitions?.prep || {}};
  const nameOf = new Map((graph.characters || []).map((c) => [c.key, c.short_name || c.name]));
  const locationName = new Map((graph.locations || []).map((l) => [l.key, l.name]));
  let gaps, low, high;
  try {
    gaps = checkTransitions({scenes, meals}, options);
    low = projectWrap({scenes, meals}, {...options, now});
    high = projectWrap({scenes, meals}, {...options, side: 'max', now});
  } catch (error) {
    if (error instanceof TransitionInputError) return {error: `切り替えを確かめられません（${error.message}）`, rows: [], short: 0};
    throw error;
  }
  const pushOf = new Map(low.pushes.map((p) => [p.id, p.push]));
  const rows = [];
  scenes.forEach((scene, index) => {
    if (index > 0) {
      const gap = gaps[index - 1], prev = scenes[index - 1];
      const meal = meals.find((m) => m.start >= (prev.end || '') && m.end <= (scene.start || '￿'));
      if (meal) rows.push({type: 'meal', key: `meal-${scene.id}`, text: `${meal.label} ${clock(meal.start)}〜${clock(meal.end)}`});
      rows.push({type: 'gap', key: `gap-${scene.id}`, available: gap.available, need: needText(gap.min, gap.max), kinds: kindsText(gap.hits),
        verdict: gap.verdict, shortBy: gap.shortBy});
    }
    rows.push({type: 'scene', key: `scene-${scene.id}`, sceneId: scene.id, sceneNo: scene.sceneNo,
      time: scene.start && scene.end ? `${clock(scene.start)}〜${clock(scene.end)}` : '時刻未定', dayNight: scene.dayNight || '',
      location: locationName.get(scene.locationKey) || '', cast: scene.cast.map((k) => ({key: k, name: nameOf.get(k) || k})),
      continuous: scene.continuous, prepKeys: scene.prepKeys, first: index === 0, push: pushOf.get(scene.id) ?? null});
  });
  const last = scenes.at(-1);
  return {
    rows,
    short: gaps.filter((g) => g.verdict === 'short' || g.verdict === 'location_unknown').length,
    planned: last?.end ? clock(last.end) : null,
    wrapMin: low.end ? clock(low.end) : null,
    wrapMax: high.end ? clock(high.end) : high.reason === 'open_max' ? '未定' : null,
    unverified: gaps.some((g) => g.unverified),
    defaults: Object.values(graph.transitions?.sources || {}).some((s) => s == null),
  };
}

// 印を1シーン分直した transitionMarks（保存の入力の形）。連続も準備も無くなれば行を外す
export function withMark(marks, dayId, sceneId, patch) {
  const others = (marks || []).filter((m) => !(m.day_id === dayId && m.scene_id === sceneId));
  const current = (marks || []).find((m) => m.day_id === dayId && m.scene_id === sceneId) || {day_id: dayId, scene_id: sceneId, continuous: false, prep_keys: []};
  const next = {...current, ...patch, prep_keys: [...(patch.prep_keys ?? current.prep_keys ?? [])]};
  return next.continuous || next.prep_keys.length ? [...others, next] : others;
}
