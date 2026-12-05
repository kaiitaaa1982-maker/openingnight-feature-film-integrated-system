// ロケ香盤の1枚（純関数。表は読まない）。要件 docs/requirements/production/line-producer-outlook.md の FR-PROD-LPO-010〜013。
// 稿のシーンごとに、S#・場所・昼夜・出演・小道具・撮影日を1行にする。小道具のシーンの文字（「#31・#32」「#18〜#22」「#6Fla」）は、稿の S# と照らして結ぶ。
// ギャラ・契約額・連絡先・健康に関わる項目は扱わない（役に結んだキャストの名前と、NG 日の重なりだけ）。
import {PROP_KINDS, PROP_STATES} from '../../preprod/props/props-model.mjs';
import {ngOverlaps} from '../cast/cast-ng-model.mjs';
import {DAY_NIGHT} from './revision-model.mjs';

// S# の揃え方: 全角→半角、先頭の「S」「S#」「#」を外す（稿は「12」、小道具は「S12」「#12」と書かれていても結べるように）
const norm = (text) => String(text ?? '').normalize('NFKC').trim().replace(/^S?#?/i, '').toUpperCase();
const numberOf = (text) => { const m = /^(\d+)/.exec(norm(text)); return m ? Number(m[1]) : null; };
const stripZeros = (text) => norm(text).replace(/^0+(?=\d)/, '');

// 小道具のシーンの文字から、S# の指し方を読む。読めない文字（「全編」など）は捨て、1つも読めなければ空
export function parseSceneRefs(label) {
  // 範囲の記号（〜 ~ - – — ー −）の前後の空白は詰める（「12 〜 14」を3つに割らない）
  const text = String(label ?? '').normalize('NFKC').replace(/\s*([〜~\-‐‑–—ー−])\s*/g, '$1');
  const tokens = text.split(/[・,、\s]+/).map((t) => t.trim()).filter(Boolean);
  const refs = [];
  for (const token of tokens) {
    const range = /^S?#?(\d+)[A-Za-z]*[〜~\-‐‑–—ー−]S?#?(\d+)[A-Za-z]*$/i.exec(token);
    if (range) {
      const lo = Number(range[1]);
      const hi = Number(range[2]);
      // 「12-1」のように後ろの数が小さいものは、範囲ではなく枝番の S#（12-1）として読む
      if (hi > lo) refs.push({kind: 'range', lo, hi});
      else refs.push({kind: 'single', key: stripZeros(`${range[1]}-${range[2]}`)});
      continue;
    }
    const single = /^S?#?(\d+)([A-Za-z]*)$/i.exec(token);
    if (single) refs.push({kind: 'single', key: stripZeros(`${single[1]}${single[2]}`)});
  }
  return refs;
}

const refHits = (ref, sceneNo) => (ref.kind === 'single' ? stripZeros(sceneNo) === ref.key : numberOf(sceneNo) != null && numberOf(sceneNo) >= ref.lo && numberOf(sceneNo) <= ref.hi);

// 小道具のいまの版（{id, name, kind, state, quantity, sceneLabel}）を、稿のシーンへ結ぶ。status: ok（稿に当たる）・dangling（今の稿に無い S# だけを指す）・unknown（シーンが読めない）
export function linkProps(props, scenes) {
  return (props || []).map((prop) => {
    const refs = parseSceneRefs(prop.sceneLabel);
    if (refs.length === 0) return {...prop, status: 'unknown', sceneNos: []};
    const sceneNos = scenes.filter((s) => refs.some((ref) => refHits(ref, s.sceneNo))).map((s) => s.sceneNo);
    return {...prop, status: sceneNos.length ? 'ok' : 'dangling', sceneNos};
  });
}

const propView = (p) => ({id: p.id, name: p.name, kind: p.kind, kindLabel: PROP_KINDS[p.kind] ?? p.kind, state: p.state, stateLabel: PROP_STATES[p.state] ?? p.state, quantity: p.quantity ?? null});

const countBy = (items, field) => items.reduce((acc, item) => ({...acc, [item[field]]: (acc[item[field]] || 0) + 1}), {});

// scenes: 稿のシーン（登場順）。linked: linkProps の結果。dateRows: [{sceneNo, dayId, date}]（日々スケで割り当て済みの撮影日）
// castContext: {characters: [{key, name}], links: [{workId, characterKey, castId}], castNames: Map(castId → 名前), ngDays, today, workId}。estimate: estimateShootingDays の結果
export function buildSheet({scenes, linked, dateRows, castContext, estimate}) {
  const datesOf = new Map();
  for (const row of dateRows || []) datesOf.set(row.sceneNo, [...new Map([...(datesOf.get(row.sceneNo) || []), {dayId: row.dayId, date: row.date}].map((d) => [d.dayId, d])).values()]);
  const included = (linked || []).filter((p) => p.state !== 'unneeded');
  const rows = scenes.map((scene) => {
    const here = included.filter((p) => p.status === 'ok' && p.sceneNos.includes(scene.sceneNo));
    return {
      ord: scene.ord, sceneNo: scene.sceneNo, dayNight: scene.dayNight, dayNightLabel: scene.dayNight ? DAY_NIGHT[scene.dayNight] : null,
      location: scene.location, synopsis: scene.synopsis, estimatedMinutes: scene.estimatedMinutes, pageEighths: scene.pageEighths,
      cast: scene.cast.map((role) => ({role, castName: castContext.castNameOf?.(role) ?? null})),
      props: {count: here.length, byState: countBy(here, 'state'), items: here.map(propView)},
      shootDates: (datesOf.get(scene.sceneNo) || []).map((d) => d.date).sort(),
    };
  });
  const status = castStatus({scenes, rows, dateRows, castContext, estimate});
  return {
    rows,
    propsDangling: (linked || []).filter((p) => p.status === 'dangling').map(propView),
    propsUnknown: (linked || []).filter((p) => p.status === 'unknown').map(propView),
    propsUnneeded: (linked || []).filter((p) => p.state === 'unneeded').length,
    castStatus: status.roles, ngOverlaps: status.overlaps,
  };
}

// 役ごとの出演状況: 出演シーン数・日々スケの日数・案の日数・NG 日の重なり。人の名前は役に結んだキャストの名前だけ
function castStatus({scenes, rows, dateRows, castContext, estimate}) {
  const keyOfRole = new Map((castContext.characters || []).map((c) => [c.name, c.key]));
  const roles = new Map();
  for (const scene of scenes) for (const role of scene.cast) roles.set(role, [...(roles.get(role) || []), scene.sceneNo]);
  const assigned = new Set((dateRows || []).map((r) => r.sceneNo));
  const scheduleRows = [];
  for (const scene of scenes) {
    for (const row of (dateRows || []).filter((r) => r.sceneNo === scene.sceneNo)) {
      for (const role of scene.cast) {
        const characterKey = keyOfRole.get(role);
        if (characterKey) scheduleRows.push({work_id: castContext.workId, day_id: row.dayId, shoot_date: row.date, scene_id: scene.id, scene_no: scene.sceneNo, character_key: characterKey});
      }
    }
  }
  const overlaps = ngOverlaps({ngDays: castContext.ngDays, links: castContext.links, schedule: scheduleRows, castNames: castContext.castNames, today: castContext.today});
  const list = [...roles.entries()].map(([role, sceneNos]) => {
    const dates = [...new Set(rows.filter((r) => sceneNos.includes(r.sceneNo)).flatMap((r) => r.shootDates))].sort();
    const unassignedScenes = sceneNos.filter((no) => !assigned.has(no)).length;
    const estimatedDays = estimate?.ok ? estimate.days.filter((d) => d.roles.includes(role)).length : null;
    const characterKey = keyOfRole.get(role) ?? null;
    return {
      role, castName: castContext.castNameOf?.(role) ?? null, sceneCount: sceneNos.length, sceneNos,
      scheduledDays: dates.length, dates, unassignedScenes, estimatedDays,
      days: dates.length > 0 ? dates.length : estimatedDays, daysSource: dates.length > 0 ? 'schedule' : estimatedDays != null ? 'estimate' : null,
      ngOverlaps: characterKey ? overlaps.filter((o) => o.characterKey === characterKey).map((o) => ({date: o.date, certainty: o.certainty, certaintyLabel: o.certaintyLabel, timeBandLabel: o.timeBandLabel, sceneNos: o.sceneNos})) : [],
    };
  }).sort((a, b) => b.sceneCount - a.sceneCount || a.role.localeCompare(b.role, 'ja'));
  return {roles: list, overlaps};
}
