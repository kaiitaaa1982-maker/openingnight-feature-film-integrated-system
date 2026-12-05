// 台本から規則どおりに数える9つの量（駆動量。純関数）。要件 docs/requirements/production/line-producer-outlook.md の FR-PROD-LPO-030。
// 数えられないものは value を null にして reason を返す（0で埋めない）。一部の場面に値が無いときは value を出したうえで partial の注記を付ける。
import {NIGHT_CODES} from './revision-model.mjs';

// key・表示名・単位。単位は予算書の行の単位と比べる（qty の比べ方は、行の単位が駆動量の単位と同じ行だけに使える）
export const DRIVERS = Object.freeze([
  {key: 'scene_count', label: 'シーン数', unit: '場面'},
  {key: 'total_minutes', label: '総分', unit: '分'},
  {key: 'location_count', label: 'ロケ地の数', unit: 'か所'},
  {key: 'night_scenes', label: '夜シーン数', unit: '夜'},
  {key: 'cast_count', label: '出演人数', unit: '人'},
  {key: 'shoot_days', label: '撮影日数（案）', unit: '日'},
  {key: 'cast_person_days', label: '出演のべ日数（案）', unit: '人日'},
  {key: 'props_count', label: '小道具の点数', unit: '点'},
  {key: 'props_vehicle', label: '車両の点数', unit: '点'},
]);
export const DRIVER_KEYS = Object.freeze(DRIVERS.map((d) => d.key));
export const driverOf = (key) => DRIVERS.find((d) => d.key === key) ?? null;

const NEEDS_DAY_MINUTES = '撮影日の案が出せないため数えられません（1日の撮影分が未入力です）';

// scenes: 稿のシーン。props: その稿に結んだ小道具 [{state, kind, status: 'ok'|'unknown'|'dangling'}]（登録が無ければ空）。estimate: estimateShootingDays の結果
export function computeDrivers({scenes, props = [], estimate}) {
  const n = (key, value, extra = {}) => ({...driverOf(key), value, reason: null, partial: null, ...extra});
  const none = (key, reason) => n(key, null, {reason});
  const out = {};

  out.scene_count = n('scene_count', scenes.length);

  const withMinutes = scenes.filter((s) => s.estimatedMinutes != null);
  out.total_minutes = withMinutes.length === 0 ? none('total_minutes', 'どの場面にも尺が入っていません')
    : n('total_minutes', withMinutes.reduce((sum, s) => sum + s.estimatedMinutes, 0), {partial: withMinutes.length < scenes.length ? `尺の無い場面が${scenes.length - withMinutes.length}あります（0分として数えています）` : null});

  const locations = new Set(scenes.filter((s) => s.location != null).map((s) => s.location));
  out.location_count = locations.size === 0 ? none('location_count', 'どの場面にも場所が入っていません')
    : n('location_count', locations.size, {partial: locations.size && scenes.some((s) => s.location == null) ? `場所の無い場面が${scenes.filter((s) => s.location == null).length}あります` : null});

  const known = scenes.filter((s) => s.dayNight != null);
  out.night_scenes = known.length === 0 ? none('night_scenes', 'どの場面にも昼夜が入っていません')
    : n('night_scenes', known.filter((s) => NIGHT_CODES.includes(s.dayNight)).length, {partial: known.length < scenes.length ? `昼夜の無い場面が${scenes.length - known.length}あります` : null});

  const roles = new Set(scenes.flatMap((s) => s.cast));
  out.cast_count = roles.size === 0 ? none('cast_count', 'どの場面にも出演が入っていません') : n('cast_count', roles.size);

  // 日数の案が下限になる理由（未入力の場面・1日の撮影分を超える場面）を、注記の文に出す
  const lowerBoundWhy = (subject) => {
    if (!estimate?.ok || !estimate.lowerBound) return null;
    const why = [];
    if (estimate.unknownMinuteScenes || estimate.unknownLocationScenes || estimate.unknownDayNightScenes) why.push('尺・場所・昼夜が未入力の場面がある');
    if (estimate.overlong?.length) why.push(`1日の撮影分（${estimate.dayMinutes}分）を超える場面がある（S# ${estimate.overlong.slice(0, 5).join('・')}${estimate.overlong.length > 5 ? ' ほか' : ''}）`);
    return `${why.join('・')}ため、${subject}は下限の目安です`;
  };
  out.shoot_days = estimate?.ok ? n('shoot_days', estimate.dayCount, {partial: lowerBoundWhy('日数')}) : none('shoot_days', estimate?.reason ?? NEEDS_DAY_MINUTES);
  out.cast_person_days = estimate?.ok ? n('cast_person_days', estimate.castPersonDays, {partial: lowerBoundWhy('のべ日数')}) : none('cast_person_days', estimate?.reason ?? NEEDS_DAY_MINUTES);

  const counted = props.filter((p) => p.state !== 'unneeded' && p.status !== 'dangling');
  const unknownProps = counted.filter((p) => p.status === 'unknown').length;
  if (props.length === 0) {
    out.props_count = none('props_count', '小道具が登録されていません');
    out.props_vehicle = none('props_vehicle', '小道具が登録されていません');
  } else {
    const partial = unknownProps ? `シーンが読めない品目が${unknownProps}あります（どの稿にも数えています）` : null;
    out.props_count = n('props_count', counted.length, {partial});
    out.props_vehicle = n('props_vehicle', counted.filter((p) => p.kind === 'vehicle').length, {partial});
  }
  return out;
}
