// 台本の「まず登録」の決まり（純関数。表は読まない）。
// 登録は日程を入れない。確かめていない印（補った値・読めない値）は止めずに数え、登録の控えと応答に残して、あとで確かめられるようにする。
import {FIELD_LABELS} from '../script-structuring/script-structuring-model.mjs';

export const REGISTER_ALGORITHM = 'register-only-1';

// 控えに残す中身。日程案と同じ形（input・proposal）で、撮影日は空、全シーンを「日程はあとで」の未割当として持つ
export function registerRecord(scenes, unchecked) {
  return {
    input: {registerOnly: true, unit: null, dates: [], uncheckedCount: unchecked.length,
      unchecked: unchecked.map(({sceneNo, field}) => ({sceneNo, field}))},
    proposal: {name: '登録のみ（日程はあとで）', algorithmVersion: REGISTER_ALGORITHM, days: [], conflicts: [],
      unassigned: scenes.map((scene) => ({sceneNo: scene.sceneNo, reason: '日程はあとで決める'})), commitAllowed: true},
  };
}

// 確かめていない印の短い説明（「S#3の場所、S#5の昼夜 ほか2件」）
export function uncheckedSummary(unchecked, shown = 3) {
  if (!unchecked.length) return '';
  const head = unchecked.slice(0, shown).map(({sceneNo, field}) => `S#${sceneNo}の${FIELD_LABELS[field] || field}`).join('、');
  return unchecked.length > shown ? `${head} ほか${unchecked.length - shown}件` : head;
}

// 登録できたときの文。印が残っていれば、残ったことと数を必ず言う
export function registerMessage({sceneCount, roleCount, unchecked}) {
  const base = `シーン${sceneCount}件と役${roleCount}件を香盤に登録しました。撮影日はまだ入っていません`;
  return unchecked.length ? `${base}。確かめていない印が${unchecked.length}件残っています（${uncheckedSummary(unchecked)}）` : base;
}
