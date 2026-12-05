// 撮影日の詳細に出すロケ地の受け口（会社ルートの plans/2026-11-23-location-scout.md の手順7）。
// - GET /api/production/:workId/shooting-days/:dayId/locations   その撮影日に使うロケ地ごとの、配置図・その日の部屋割り・地点と写真・駐車場・喫煙・その日の道路使用
// 読むだけ。見られるのは制作のデータを読める人（workFor は production.mjs から受け取る）。直すのは各工程の画面（ロケハン › 地点）。
// 写真の中身は各工程の受け口（地点 …/location-points/photos/:id、配置図 …/location-layouts/photos/:id）から読む
import {dayLocationsView} from './day-locations-model.mjs';
import {readDayLocationSources} from './day-locations-store.mjs';

const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);
const todayInJapan = (now = new Date()) => new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);

export function registerDayLocationRoutes(app, {db, bad, workFor}) {
  app.get('/api/production/:workId/shooting-days/:dayId/locations', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId')), dayId = positiveId(c.req.param('dayId'));
    if (!workId || !dayId) return bad(c, '撮影日を確認してください', 400);
    if (!await workFor(identity, workId)) return bad(c, '作品への権限がありません', 403);
    const view = dayLocationsView(await readDayLocationSources(db, identity.org_id, workId, dayId), {today: todayInJapan()});
    if (!view) return bad(c, '撮影日がありません', 404);
    return c.json({ok: true, ...view});
  });
}
