// ロケハンの画面（ページ ID `ロケハン`）の4つの段と、地点ごとの道路使用の札。純関数。
// 会社ルートの plans/2026-11-23-location-scout.md の手順10（モックの案B）。試験は test/location-scout-steps-model.test.mjs
import {PERMIT_STATES} from '../../preprod/permits/permit-model.mjs';

export const SCOUT_STEPS = Object.freeze([
  Object.freeze({id: 'points', label: '地点'}),
  Object.freeze({id: 'route', label: '回る順'}),
  Object.freeze({id: 'road', label: '道路使用'}),
  Object.freeze({id: 'permit', label: '許可申請'}),
]);
// 画面の中で中身を出す段。許可申請は別の画面へ移る
export const SCOUT_PANEL_STEPS = Object.freeze(['points', 'route', 'road']);

// URL の step を読む。無い・知らない値なら、地点が1つも無いときは「地点」、あれば「回る順」
export function scoutStep(value, {hasPoints = false} = {}) {
  if (SCOUT_PANEL_STEPS.includes(value)) return value;
  return hasPoints ? 'route' : 'points';
}

// 香盤・日々スケの古いタブ（ロケ地マップ・ロケハン）の URL を、ロケハンの画面の段に読み替える。当たらなければ null
export function legacyTabStep(tab) {
  // Object.prototype のキー（tab=constructor など）を段にしないよう、自分の持つキーだけを見る
  const map = {location: 'points', scout: 'route'};
  return typeof tab === 'string' && Object.hasOwn(map, tab) ? map[tab] : null;
}

export const pointRef = (locationKey, pointKey) => `${locationKey}\u0000${pointKey}`;

// 1つの地点の道路使用の札。取り下げた依頼は数えない。
// 差戻の申請があればそれを先に出す（赤）。ほかは依頼の一覧の並び（依頼中 → 下書き済み、使う日の順）の先頭
export function roadTag(requests = []) {
  const active = (requests || []).filter((r) => r.state !== 'withdrawn');
  if (!active.length) return {kind: 'none', label: '＋ 依頼', red: false, permitId: null, requestKey: null, more: 0};
  const main = active.find((r) => r.application?.state === 'returned') || active[0];
  const app = main.application;
  return {
    kind: app ? 'permit' : 'request',
    label: app ? (PERMIT_STATES[app.state] || app.state) : '依頼中',
    red: app?.state === 'returned',
    permitId: app ? app.id : null,
    requestKey: main.key,
    more: active.length - 1,
  };
}

// 地点ごとの札。キーは pointRef(ロケ地, 地点)
export function roadTagsByPoint(requests = []) {
  const groups = new Map();
  for (const r of requests) {
    if (!r.locationKey || !r.pointKey) continue; // 地点の分からない依頼は、どの地点の札にも混ぜない
    const ref = pointRef(r.locationKey, r.pointKey);
    if (!groups.has(ref)) groups.set(ref, []);
    groups.get(ref).push(r);
  }
  return new Map([...groups].map(([ref, list]) => [ref, roadTag(list)]));
}

// 段ごとの件数の文字。locations は制作の読み取りのロケ地（points を持つ）、scouts はロケハンの一覧、requests は作品の道路使用の依頼
export function stepCounts({locations = [], scouts = null, requests = null} = {}) {
  const points = locations.flatMap((l) => (Array.isArray(l?.points) ? l.points : []));
  const noCoords = points.filter((p) => p.lat == null || p.lng == null).length;
  const active = requests == null ? null : requests.filter((r) => r.state !== 'withdrawn');
  const unmeasured = active == null ? 0 : active.filter((r) => (r.unmeasured || []).length > 0).length;
  const byState = new Map();
  for (const r of active || []) {
    if (!r.application) continue;
    const label = PERMIT_STATES[r.application.state] || r.application.state;
    byState.set(label, (byState.get(label) || 0) + 1);
  }
  const order = Object.values(PERMIT_STATES);
  const permitText = [...byState].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([label, n]) => `${label} ${n}`).join('・');
  return {
    points: points.length ? `${points.length}か所${noCoords ? `・座標なし ${noCoords}` : ''}` : 'なし',
    route: scouts == null ? '—' : scouts.length ? `${scouts.length}件` : 'なし',
    road: active == null ? '—' : active.length ? `依頼 ${active.length}${unmeasured ? `・未測定 ${unmeasured}` : ''}` : 'なし',
    permit: active == null ? '—' : permitText || 'なし',
    alert: {points: noCoords > 0, road: unmeasured > 0, permit: byState.has(PERMIT_STATES.returned)},
  };
}
