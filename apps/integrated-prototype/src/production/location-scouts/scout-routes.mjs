// ロケハン香盤の受け口（移行 20261126T1946。会社ルートの plans/2026-11-23-location-scout.md の手順4）。
// - GET    /api/production/:workId/location-scouts              作品のロケハンの一覧（日付・出発の順。地点は番号の順）
// - POST   /api/production/:workId/location-scouts              ロケハンを足す（版1）
// - PUT    /api/production/:workId/location-scouts/:scoutKey    ロケハンを丸ごと直す（If-Match に読んだ版。違えば 409）
// - DELETE /api/production/:workId/location-scouts/:scoutKey    ロケハンを消す（If-Match に読んだ版）
// 制作の保存（PUT /api/production/:workId。地点を消して入れ直す）とは別の版で持ち、互いの保存で相手の未保存を 409 にしない。
// 見られるのは制作のデータを読める人、書けるのは制作の保存と同じ人（workFor は production.mjs から受け取る）。地点は保存済みの地点だけを選べる
import {SCOUT_LIMITS, normalizeScout, pointRef, scoutsFromRows} from './scout-model.mjs';
import {
  countLocationScouts, createLocationScout, deleteLocationScout, readLocationPointRows, readLocationScout, readLocationScoutRows, readLocationScoutStopRows, updateLocationScout,
} from '../production-store.mjs';
import {dbErrorKind, isGuardViolation} from '../../data-platform/db-errors.mjs';

const FORBIDDEN = '作品の制作編集権限がありません';
const STALE = 'ほかの人が先にこのロケハンを直しました。読み直してください';
const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);
const scoutKeyOf = (raw) => (typeof raw === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(raw) ? raw : null);
const versionOf = (header) => (header != null && /^\d+$/.test(header.trim()) && Number.isSafeInteger(Number(header)) ? Number(header) : null);

export function registerLocationScoutRoutes(app, {db, bad, body, workFor}) {
  async function pointRefs(orgId, workId) {
    return new Set((await readLocationPointRows(db, orgId, workId)).map((r) => pointRef(r.location_key, r.point_key)));
  }
  async function normalized(c, orgId, workId) {
    let input;
    try { input = await body(c); } catch (error) { return {error: bad(c, 'ロケハンを確認してください', 400, undefined, error)}; }
    try { return {scout: normalizeScout(input, {pointRefs: await pointRefs(orgId, workId)})}; } catch (error) { return {error: bad(c, error.message, error.unknownFields ? 400 : 422, error.unknownFields, error)}; }
  }
  // 書く前に消えた地点（制作の保存が間に入った）は参照が止める。版の止めとは文言を分ける。入力の範囲は先に normalizeScout が確かめるので、CHECK の違反は版の止めだけ
  const writeFailure = (c, error) => {
    // 版の止め（版が違えば UPDATE が 0 を書いて CHECK で止まる・行が無ければ transaction_guards）
    if (isGuardViolation(error) || dbErrorKind(error) === 'check') return bad(c, STALE, 409, undefined, error);
    if (dbErrorKind(error) === 'foreign_key') return bad(c, '選んだ地点がロケハンの地点から消えました。読み直してください', 409, undefined, error);
    throw error;
  };

  app.get('/api/production/:workId/location-scouts', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId'));
    if (!workId) return bad(c, '作品を確認してください', 400);
    if (!await workFor(identity, workId)) return bad(c, '作品への権限がありません', 403);
    const [scouts, stops] = await Promise.all([readLocationScoutRows(db, identity.org_id, workId), readLocationScoutStopRows(db, identity.org_id, workId)]);
    return c.json({ok: true, scouts: scoutsFromRows(scouts, stops), canWrite: Boolean(await workFor(identity, workId, true))});
  });

  app.post('/api/production/:workId/location-scouts', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId'));
    if (!workId) return bad(c, '作品を確認してください', 400);
    if (!await workFor(identity, workId, true)) return bad(c, FORBIDDEN, 403);
    const {scout, error} = await normalized(c, identity.org_id, workId);
    if (error) return error;
    if (await countLocationScouts(db, identity.org_id, workId) >= SCOUT_LIMITS.perWork) return bad(c, `ロケハンは1作品${SCOUT_LIMITS.perWork}回までです`, 409);
    const scoutKey = globalThis.crypto.randomUUID();
    try { await createLocationScout(db, {orgId: identity.org_id, workId, userId: identity.user_id, scoutKey, scout}); } catch (failure) { return writeFailure(c, failure); }
    return c.json({ok: true, key: scoutKey, version: 1}, 201);
  });

  app.put('/api/production/:workId/location-scouts/:scoutKey', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId')), scoutKey = scoutKeyOf(c.req.param('scoutKey'));
    if (!workId || !scoutKey) return bad(c, 'ロケハンを確認してください', 400);
    if (!await workFor(identity, workId, true)) return bad(c, FORBIDDEN, 403);
    const expected = versionOf(c.req.header('If-Match'));
    if (expected == null) return bad(c, 'If-Matchに読んだ版が必要です', 428);
    const current = await readLocationScout(db, identity.org_id, workId, scoutKey);
    if (!current) return bad(c, 'ロケハンがありません', 404);
    if (Number(current.version) !== expected) return bad(c, STALE, 409);
    const {scout, error} = await normalized(c, identity.org_id, workId);
    if (error) return error;
    let version;
    try { version = await updateLocationScout(db, {orgId: identity.org_id, workId, userId: identity.user_id, scoutKey, expected, scout}); } catch (failure) { return writeFailure(c, failure); }
    return c.json({ok: true, key: scoutKey, version});
  });

  app.delete('/api/production/:workId/location-scouts/:scoutKey', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId')), scoutKey = scoutKeyOf(c.req.param('scoutKey'));
    if (!workId || !scoutKey) return bad(c, 'ロケハンを確認してください', 400);
    if (!await workFor(identity, workId, true)) return bad(c, FORBIDDEN, 403);
    const expected = versionOf(c.req.header('If-Match'));
    if (expected == null) return bad(c, 'If-Matchに読んだ版が必要です', 428);
    const current = await readLocationScout(db, identity.org_id, workId, scoutKey);
    if (!current) return bad(c, 'ロケハンがありません', 404);
    if (Number(current.version) !== expected) return bad(c, STALE, 409);
    try { await deleteLocationScout(db, {orgId: identity.org_id, workId, userId: identity.user_id, scoutKey, expected}); } catch (failure) { return writeFailure(c, failure); }
    return c.json({ok: true});
  });
}
