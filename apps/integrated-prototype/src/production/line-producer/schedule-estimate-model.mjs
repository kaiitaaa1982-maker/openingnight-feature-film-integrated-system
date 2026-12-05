// 撮影日数の案（純関数。表は読まない）。要件 docs/requirements/production/line-producer-outlook.md の FR-PROD-LPO-014。
// 場所と昼夜（夜は N と DN）でまとめ、登場順に1日の撮影分（前提）で詰める。日程を確定するものではなく、見通しの量を出すための目安。
// 1日の撮影分が入っていなければ案を出さない（0日で埋めない）。尺の無い場面は0分として並べ、案の日数を「下限」にする。
import {NIGHT_CODES} from './revision-model.mjs';

export const MISSING_DAY_MINUTES = '1日の撮影分（分）が入っていないため、撮影日の案を出せません';
const NO_LOCATION = '（場所未入力）';

const timeBand = (dayNight) => (dayNight == null ? 'unknown' : NIGHT_CODES.includes(dayNight) ? 'night' : 'day');

// scenes: [{sceneNo, dayNight, location, estimatedMinutes, cast}]（登場順）。dayMinutes: 1日の撮影分（整数）か null
export function estimateShootingDays({scenes, dayMinutes}) {
  if (dayMinutes == null) return {ok: false, reason: MISSING_DAY_MINUTES};
  if (!Number.isSafeInteger(dayMinutes) || dayMinutes < 1) return {ok: false, reason: MISSING_DAY_MINUTES};
  const groups = new Map();
  for (const scene of scenes) {
    const key = `${scene.location ?? NO_LOCATION}\u0001${timeBand(scene.dayNight)}`;
    if (!groups.has(key)) groups.set(key, {location: scene.location ?? null, band: timeBand(scene.dayNight), scenes: []});
    groups.get(key).scenes.push(scene);
  }
  const days = [];
  const overlong = [];
  for (const group of groups.values()) {
    let current = null;
    for (const scene of group.scenes) {
      const minutes = scene.estimatedMinutes ?? 0;
      if (!current || (current.minutes > 0 && minutes > 0 && current.minutes + minutes > dayMinutes)) {
        current = {location: group.location, band: group.band, sceneNos: [], minutes: 0, roles: []};
        days.push(current);
      }
      current.sceneNos.push(scene.sceneNo);
      current.minutes += minutes;
      for (const role of scene.cast || []) if (!current.roles.includes(role)) current.roles.push(role);
      if (minutes > dayMinutes) overlong.push(scene.sceneNo);
    }
  }
  const unknownMinuteScenes = scenes.filter((s) => s.estimatedMinutes == null).length;
  return {
    ok: true, dayMinutes,
    days: days.map((day, index) => ({no: index + 1, ...day})),
    dayCount: days.length,
    castPersonDays: days.reduce((sum, day) => sum + day.roles.length, 0),
    // 尺の無い場面・場所や昼夜の無い場面、1日の撮影分を超える場面があると、日数は目安の下限になる
    lowerBound: unknownMinuteScenes > 0 || scenes.some((s) => s.location == null || s.dayNight == null) || overlong.length > 0,
    unknownMinuteScenes,
    unknownLocationScenes: scenes.filter((s) => s.location == null).length,
    unknownDayNightScenes: scenes.filter((s) => s.dayNight == null).length,
    overlong,
  };
}
