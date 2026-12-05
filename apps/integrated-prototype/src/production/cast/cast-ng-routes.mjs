// キャストの NG 日の受け口（要件 docs/requirements/production/cast-list.md の FR-PROD-CAST-010・011・014・030・034〜036。
// 会社ルートの plans/2026-11-11-cast-list.md の PR-C）。
// - GET  /api/production/cast/:castId/ng                 受け取りと NG 日（そのキャストが見える人なら誰でも見られる。FR-PROD-CAST-030）
// - POST /api/production/cast/:castId/ng-receipts        {periodFrom, periodTo, receivedOn, channel, note?, days}  受け取りを足す
// - POST /api/production/cast-ng-days/:dayId/withdraw    {reason?}  NG 日を1つ取り下げる（元の行は残る）
// - GET  /api/production/works/:workId/cast-ng-overlaps  作品の組んだ撮影日と、いまの NG 日の重なり（止めずに示す。FR-PROD-CAST-014）
// 足す・取り下げるのは、管理者と、そのキャストを結んだ作品で制作部・助監督の役目を持つ人だけ（連絡先と同じ。FR-PROD-CAST-030）。
import {activeLinks} from './cast-model.mjs';
import {activeNgDays, CERTAINTIES, CHANNELS, ngOverlaps, readReceiptInput, readWithdrawInput, receiptInputErrors, receiptsView, TIME_BANDS, withdrawInputErrors} from './cast-ng-model.mjs';
import {addReceipt, addWithdraw, readNgDay, readNgDayRows, readReceiptRows, readScheduleRows} from './cast-ng-store.mjs';
import {readCastRow, readCastRows, readLinkRows} from './cast-store.mjs';
import {createCastAccess} from './cast-access.mjs';
import {dbErrorKind, isDbConflict} from '../../data-platform/db-errors.mjs';

const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);
const unknownMessage = (errors) => `${errors.map((e) => e.field).join('・')}: ${errors[0].message}`;

export function registerCastNgRoutes(app, {db, bad, body, permittedProjects, today}) {
  if (!app || !db || typeof bad !== 'function' || typeof body !== 'function' || typeof permittedProjects !== 'function' || typeof today !== 'function') {
    throw new Error('cast ng routes require app, db, bad, body, permittedProjects and today');
  }
  const {scopeOf, castScope} = createCastAccess({db, permittedProjects});

  async function castFor(c, raw) {
    const identity = c.get('identity');
    const castId = positiveId(raw);
    if (!castId) return {error: bad(c, 'キャストの番号を確かめてください', 400)};
    const cast = await readCastRow(db, identity.org_id, castId);
    const access = cast ? await castScope(identity, await scopeOf(identity), castId) : null;
    if (!cast || !access.visible) return {error: bad(c, 'キャストへの権限がありません', 403)};
    return {identity, castId, access};
  }

  app.get('/api/production/cast/:castId/ng', async (c) => {
    const {identity, castId, access, error} = await castFor(c, c.req.param('castId'));
    if (error) return error;
    const [receipts, days] = await Promise.all([readReceiptRows(db, identity.org_id, castId), readNgDayRows(db, identity.org_id, castId)]);
    return c.json({ok: true, castId, receipts: receiptsView(receipts, days), canEdit: access.contacts,
      channels: CHANNELS, timeBands: TIME_BANDS, certainties: CERTAINTIES});
  });

  app.post('/api/production/cast/:castId/ng-receipts', async (c) => {
    const {identity, castId, access, error} = await castFor(c, c.req.param('castId'));
    if (error) return error;
    if (!access.contacts) return bad(c, 'NG 日を入れられるのは、管理者か、出る作品で制作部・助監督の役目を持つ人です', 403);
    const raw = await body(c);
    const unknown = receiptInputErrors(raw);
    if (unknown.length) return bad(c, unknownMessage(unknown), 400);
    let input;
    try { input = readReceiptInput(raw); } catch (err) { return bad(c, err.message, 400, undefined, err); }
    try {
      const id = await addReceipt(db, {orgId: identity.org_id, actorId: identity.user_id, castId, input});
      return c.json({ok: true, id, days: input.days.length}, 201);
    } catch (err) {
      if (dbErrorKind(err) === 'raise') return bad(c, 'NG 日が受け取った期間の外です', 409, undefined, err);
      throw err;
    }
  });

  app.post('/api/production/cast-ng-days/:dayId/withdraw', async (c) => {
    const identity = c.get('identity');
    const dayId = positiveId(c.req.param('dayId'));
    if (!dayId) return bad(c, 'NG 日の番号を確かめてください', 400);
    const day = await readNgDay(db, identity.org_id, dayId);
    const access = day && day.kind === 'add' ? await castScope(identity, await scopeOf(identity), Number(day.cast_id)) : null;
    if (!access || !access.visible) return bad(c, 'NG 日への権限がありません', 403);
    if (!access.contacts) return bad(c, 'NG 日を取り下げられるのは、管理者か、出る作品で制作部・助監督の役目を持つ人です', 403);
    if (day.withdrawn_by != null) return bad(c, 'この NG 日はもう取り下げてあります', 409);
    const raw = await body(c);
    const unknown = withdrawInputErrors(raw);
    if (unknown.length) return bad(c, unknownMessage(unknown), 400);
    let input;
    try { input = readWithdrawInput(raw); } catch (err) { return bad(c, err.message, 400, undefined, err); }
    try {
      const id = await addWithdraw(db, {orgId: identity.org_id, actorId: identity.user_id, day, reason: input.reason});
      return c.json({ok: true, id}, 201);
    } catch (err) {
      if (isDbConflict(err)) return bad(c, 'ほかの画面で、この NG 日はもう取り下げてあります', 409, undefined, err);
      throw err;
    }
  });

  app.get('/api/production/works/:workId/cast-ng-overlaps', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId'));
    if (!workId) return bad(c, '作品の番号を確かめてください', 400);
    const scope = await scopeOf(identity);
    if (!scope.visibleWorkIds.includes(workId)) return bad(c, '作品への権限がありません', 403);
    const from = today();
    const [linkRows, dayRows, schedule, casts] = await Promise.all([readLinkRows(db, identity.org_id), readNgDayRows(db, identity.org_id),
      readScheduleRows(db, identity.org_id, {workId, from}), readCastRows(db, identity.org_id)]);
    const links = activeLinks(linkRows).filter((l) => l.workId === workId);
    const overlaps = ngOverlaps({ngDays: activeNgDays(dayRows), links, schedule, castNames: new Map(casts.map((r) => [Number(r.id), r.name])), today: from});
    return c.json({ok: true, workId, today: from, overlaps});
  });
}
