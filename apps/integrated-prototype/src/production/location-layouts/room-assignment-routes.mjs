// 役の格と部屋割りの受け口（移行 20261126T1948。会社ルートの plans/2026-11-23-location-scout.md の手順5b）。
// - GET /api/production/:workId/room-assignments?locationKey=             ロケ地の撮影日ごとの出る人（R6）・格・入り・部屋割りと、区画と配置図の版・格の版
// - PUT /api/production/:workId/room-assignments/:dayId/:locationKey      撮影日×ロケ地の部屋割りを丸ごと保存する（If-Match に読んだ版。新しいのは 0。違えば 409）。
//                                                                          本文 {rows, confirm, productionVersion}。confirm が true なら確定の印を付け（要確認が0のときだけ。
//                                                                          残っていれば 422 と理由）、無ければ外す。productionVersion は画面が読んだ制作の版（違えば 409）
// - PUT /api/production/:workId/character-tiers                           役の格を変える（If-Match に読んだ格の版。tier が null なら外す）
// 割り振りの案は画面が純関数（room-assignment-model.mjs の assignRooms）で作り、人が直して保存する（案を人の確認なしに確定しない）。
// 保存のときはサーバーが同じ純関数で案を作り直し、案と同じ行だけを auto（番号つき）で残す。ほかの行は人の直し（manual・番号なし）にする。
// 確定した時点の入力の指紋を持ち、読むときに今の入力と違うか要確認があれば「確定のあとに変わった」を要確認に足す。
// 保存は配置図の版で止め、区画（控室と定員）を読んだ時点のまま確かめる。見られるのは制作のデータを読める人、書けるのは制作の保存と同じ人
import {assignRooms, assignmentChecks, normalizeRoomAssignment, normalizeTiers, reconcileWithProposal, roomDaysView, roomInputsKey} from './room-assignment-model.mjs';
import {readCharacterKeys, readRoomSources, readShootingDay, saveRoomAssignment, saveTiers} from './room-assignment-store.mjs';
import {readLocationExists} from './layout-store.mjs';
import {isGuardViolation, isUniqueViolation} from '../../data-platform/db-errors.mjs';

const FORBIDDEN = '作品の制作編集権限がありません';
const STALE = 'ほかの人が先に部屋割りか配置図を直しました。読み直してください';
const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);
const locationKeyOf = (raw) => (typeof raw === 'string' && raw.trim() && raw.length <= 320 && !/[\u0000-\u001f]/.test(raw) ? raw.trim() : null);
const versionOf = (header) => (header != null && /^\d+$/.test(header.trim()) && Number.isSafeInteger(Number(header)) ? Number(header) : null);

export function registerRoomAssignmentRoutes(app, {db, bad, body, workFor}) {
  app.get('/api/production/:workId/room-assignments', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId')), locationKey = locationKeyOf(c.req.query('locationKey'));
    if (!workId || !locationKey) return bad(c, 'ロケ地を確認してください', 400);
    if (!await workFor(identity, workId)) return bad(c, '作品への権限がありません', 403);
    const src = await readRoomSources(db, identity.org_id, workId, locationKey);
    return c.json({ok: true, locationKey, ...roomDaysView(src, locationKey), canWrite: Boolean(await workFor(identity, workId, true))});
  });

  app.put('/api/production/:workId/room-assignments/:dayId/:locationKey', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId')), dayId = positiveId(c.req.param('dayId')), locationKey = locationKeyOf(c.req.param('locationKey'));
    if (!workId || !dayId || !locationKey) return bad(c, '部屋割りを確認してください', 400);
    if (!await workFor(identity, workId, true)) return bad(c, FORBIDDEN, 403);
    const expected = versionOf(c.req.header('If-Match'));
    if (expected == null) return bad(c, 'If-Matchに読んだ版が必要です', 428);
    if (!await readShootingDay(db, identity.org_id, workId, dayId)) return bad(c, '撮影日がありません', 404);
    if (!await readLocationExists(db, identity.org_id, workId, locationKey)) return bad(c, 'ロケ地が保存されていません。先に制作情報を保存してください', 404);
    const src = await readRoomSources(db, identity.org_id, workId, locationKey);
    if (src.layoutVersion == null) return bad(c, '配置図がありません。先に控室を置いて配置図を保存してください', 404);
    const view = roomDaysView(src, locationKey), day = view.days.find((d) => d.dayId === dayId);
    if (!day) return bad(c, 'この撮影日はこのロケ地のシーンがありません', 404);
    if ((day.assignment?.version ?? 0) !== expected) return bad(c, STALE, 409);
    const input = await body(c);
    if (input?.productionVersion != null && input.productionVersion !== view.productionVersion) return bad(c, '制作情報が変わりました。読み直してください', 409);
    let normalized;
    try { normalized = normalizeRoomAssignment(input, {people: day.people, zones: view.zones}); } catch (error) { return bad(c, error.message, error.unknownFields ? 400 : 422, error.unknownFields, error); }
    const rows = reconcileWithProposal(normalized.rows, assignRooms({people: day.people, zones: view.zones}).rows);
    let confirmedInputs = null;
    if (normalized.confirm) {
      const checks = assignmentChecks({people: day.people, zones: view.zones,
        rows: rows.map((r) => ({characterKey: r.character_key, zoneKey: r.zone_key, rules: r.rules, source: r.source, reason: r.reason}))});
      if (checks.alerts) return bad(c, '要確認が残っているので確定できません', 422, {alerts: checks.items.filter((i) => i.alert).map((i) => i.message)});
      confirmedInputs = roomInputsKey({people: day.people, zones: view.zones});
    }
    let version;
    try {
      version = await saveRoomAssignment(db, {orgId: identity.org_id, workId, userId: identity.user_id, dayId, locationKey, expected, layoutVersion: src.layoutVersion,
        productionVersion: view.productionVersion, rows, confirmedInputs});
    } catch (error) {
      if (isGuardViolation(error) || isUniqueViolation(error, 'production_room_assignments')) return bad(c, STALE, 409, undefined, error);
      throw error;
    }
    return c.json({ok: true, version, confirmed: normalized.confirm});
  });

  app.put('/api/production/:workId/character-tiers', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId'));
    if (!workId) return bad(c, '作品を確認してください', 400);
    if (!await workFor(identity, workId, true)) return bad(c, FORBIDDEN, 403);
    const expected = versionOf(c.req.header('If-Match'));
    if (expected == null) return bad(c, 'If-Matchに読んだ版が必要です', 428);
    let tiers;
    try { tiers = normalizeTiers(await body(c), {characterKeys: await readCharacterKeys(db, identity.org_id, workId)}); } catch (error) { return bad(c, error.message, error.unknownFields ? 400 : 422, error.unknownFields, error); }
    let version;
    try { version = await saveTiers(db, {orgId: identity.org_id, workId, userId: identity.user_id, expected, tiers}); } catch (error) {
      if (isGuardViolation(error) || isUniqueViolation(error, 'production_character_tier_heads')) return bad(c, 'ほかの人が先に格を直しました。読み直してください', 409, undefined, error);
      throw error;
    }
    return c.json({ok: true, version});
  });
}
