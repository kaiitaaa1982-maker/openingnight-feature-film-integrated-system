// ロケ地の配置図（区画・配線・備品）と喫煙スペースの受け口（移行 20261126T1947。会社ルートの plans/2026-11-23-location-scout.md の手順5a）。
// - GET    /api/production/:workId/location-layouts[?locationKey=]                     作品の配置図（区画は番号順で、写真・備品・備品の画像つき。配線は点の並び）
// - PUT    /api/production/:workId/location-layouts/:locationKey                       配置図を丸ごと保存する（If-Match に読んだ版。新しい配置図は 0。違えば 409）
// - DELETE /api/production/:workId/location-layouts/:locationKey                       配置図を消す（If-Match。区画・備品・配線・写真の結び付きも消える。原本は残る）
// - POST   /api/production/:workId/location-layouts/:locationKey/photos                区画に写真を結ぶ・備品の画像を置く（If-Match に読んだ版。版を1つ進める）
// - DELETE /api/production/:workId/location-layouts/:locationKey/photos/:documentId    写真・画像を外す（原本は消えない。If-Match・版を1つ進める）
// - GET    /api/production/:workId/location-layouts/photos/:documentId                 結んだ写真の中身（{fileName, mimeType, base64}）
// 制作の保存（PUT /api/production/:workId。ロケ地を消して入れ直す）とは別の版で持ち、互いの保存で相手の未保存を 409 にしない。
// 制作の保存は配置図に触れない。中身のある配置図のロケ地を外す保存は 422 で断り（先にここで配置図を消す）、中身の無い配置図だけを同じ batch で消す（layout-store.mjs の layoutRemovalStatements）。
// 見られるのは制作のデータを読める人、書けるのは制作の保存と同じ人（workFor は production.mjs から受け取る）。写真の形式と大きさは地点の写真と同じ
import {getSourceDocument, registerImageDocument} from '../../source-documents/source-documents-store.mjs';
import {PHOTO_REFUSED} from '../location-points-model.mjs';
import {LAYOUT_LIMITS, layoutsFromRows, normalizeLayout, normalizeLayoutPhotoInput} from './layout-model.mjs';
import {addLayoutPhoto, deleteLayout, readLayoutPhotoDocument, readLayoutRows, readLocationExists, removeLayoutPhoto, saveLayout} from './layout-store.mjs';
import {dbErrorKind, isGuardViolation, isUniqueViolation} from '../../data-platform/db-errors.mjs';
import {servedMediaType} from '../../source-documents/source-media-model.mjs';

const FORBIDDEN = '作品の制作編集権限がありません';
const STALE = 'ほかの人が先にこの配置図を直しました。読み直してください';
const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);
const locationKeyOf = (raw) => (typeof raw === 'string' && raw.trim() && raw.length <= 320 && !/[\u0000-\u001f]/.test(raw) ? raw.trim() : null);
const todayInJapan = (now = new Date()) => new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const versionOf = (header) => (header != null && /^\d+$/.test(header.trim()) && Number.isSafeInteger(Number(header)) ? Number(header) : null);
function toBase64(bytes) {
  let out = '';
  for (let index = 0; index < bytes.length; index += 0x8000) out += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(out);
}

export function registerLocationLayoutRoutes(app, {db, bad, body, workFor}) {
  // 書く前の共通の確かめ: 作品・権限・ロケ地・If-Match。読んだ配置図（無ければ版0）を返す
  async function prepare(c, {needHead = false} = {}) {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId')), locationKey = locationKeyOf(c.req.param('locationKey'));
    if (!workId || !locationKey) return {error: bad(c, '配置図を確認してください', 400)};
    if (!await workFor(identity, workId, true)) return {error: bad(c, FORBIDDEN, 403)};
    const expected = versionOf(c.req.header('If-Match'));
    if (expected == null) return {error: bad(c, 'If-Matchに読んだ版が必要です', 428)};
    if (!await readLocationExists(db, identity.org_id, workId, locationKey)) return {error: bad(c, 'ロケ地が保存されていません。先に制作情報を保存してください', 404)};
    const rows = await readLayoutRows(db, identity.org_id, workId, locationKey);
    if (needHead && !rows.heads.length) return {error: bad(c, '配置図がありません', 404)};
    const current = Number(rows.heads[0]?.version ?? 0);
    if (current !== expected) return {error: bad(c, STALE, 409)};
    return {identity, workId, locationKey, expected, rows};
  }
  // 版の止め（版が違う・頭が無い・ロケ地が無い）は transaction_guards、新しい配置図が先に作られたのは一意の衝突で、どちらも 409。
  // 区画・備品が消えた（参照の違反）は 404。ほかの違反（入力の判定を通ったあとの CHECK など）は投げ直して共通の受け止め口（500）へ
  const writeFailure = (c, error) => {
    if (isGuardViolation(error) || isUniqueViolation(error, 'production_location_layouts')) return bad(c, STALE, 409, undefined, error);
    if (dbErrorKind(error) === 'foreign_key') return bad(c, '区画か備品が消えました。読み直してください', 404, undefined, error);
    throw error;
  };

  app.get('/api/production/:workId/location-layouts', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId'));
    if (!workId) return bad(c, '作品を確認してください', 400);
    if (!await workFor(identity, workId)) return bad(c, '作品への権限がありません', 403);
    const filter = c.req.query('locationKey');
    const rows = await readLayoutRows(db, identity.org_id, workId, filter == null ? null : locationKeyOf(filter) ?? '');
    return c.json({ok: true, layouts: layoutsFromRows(rows), canWrite: Boolean(await workFor(identity, workId, true))});
  });

  app.put('/api/production/:workId/location-layouts/:locationKey', async (c) => {
    const ready = await prepare(c);
    if (ready.error) return ready.error;
    const {identity, workId, locationKey, expected, rows} = ready;
    let normalized;
    try {
      normalized = normalizeLayout(await body(c), {savedZoneKeys: rows.zones.map((z) => z.zone_key), savedEquipmentKeys: rows.equipment.map((e) => e.equipment_key)});
    } catch (error) { return bad(c, error.message, error.unknownFields ? 400 : 422, error.unknownFields, error); }
    let version;
    try {
      version = await saveLayout(db, {orgId: identity.org_id, workId, userId: identity.user_id, locationKey, expected, normalized, photoRows: rows.photos});
    } catch (error) { return writeFailure(c, error); }
    return c.json({ok: true, version});
  });

  app.delete('/api/production/:workId/location-layouts/:locationKey', async (c) => {
    const ready = await prepare(c, {needHead: true});
    if (ready.error) return ready.error;
    const {identity, workId, locationKey, expected} = ready;
    try { await deleteLayout(db, {orgId: identity.org_id, workId, userId: identity.user_id, locationKey, expected}); } catch (error) { return writeFailure(c, error); }
    return c.json({ok: true});
  });

  app.post('/api/production/:workId/location-layouts/:locationKey/photos', async (c) => {
    const ready = await prepare(c);
    if (ready.error) return ready.error;
    const {identity, workId, locationKey, expected, rows} = ready;
    let input;
    try { input = normalizeLayoutPhotoInput(await body(c)); } catch (error) { return bad(c, error.message, 400, error.unknownFields, error); }
    if (input.zoneKey != null) {
      if (!rows.zones.some((z) => z.zone_key === input.zoneKey)) return bad(c, '区画が保存されていません。先に配置図を保存してください', 404);
      if (rows.photos.filter((p) => p.zone_key === input.zoneKey).length >= LAYOUT_LIMITS.photosPerZone) return bad(c, `写真は1つの区画に${LAYOUT_LIMITS.photosPerZone}枚までです`, 409);
    } else if (!rows.equipment.some((e) => e.equipment_key === input.equipmentKey)) return bad(c, '備品が保存されていません。先に配置図を保存してください', 404);
    // 版は prepare が先に確かめた（古ければ原本を受け取らない）。写真でない既存の原本と同じ中身なら結ばない（有無も ID も返さない）
    let document;
    try {
      document = await registerImageDocument(db, {orgId: identity.org_id, userId: identity.user_id, fileName: input.fileName, mediaType: input.mimeType, receivedOn: todayInJapan(), bytes: input.bytes});
    } catch (error) {
      if (error?.name === 'SourceDocumentError') return bad(c, error.message, 400, undefined, error);
      throw error;
    }
    if (!document) return bad(c, PHOTO_REFUSED, 400);
    if (input.zoneKey != null && rows.photos.some((p) => p.zone_key === input.zoneKey && Number(p.document_id) === Number(document.id))) return bad(c, 'この写真はこの区画に結び済みです', 409);
    const photoNo = rows.photos.reduce((max, p) => Math.max(max, Number(p.photo_no)), 0) + 1;
    let version;
    try {
      version = await addLayoutPhoto(db, {orgId: identity.org_id, workId, userId: identity.user_id, locationKey, expected, photoNo, zoneKey: input.zoneKey, equipmentKey: input.equipmentKey, documentId: document.id});
    } catch (error) {
      if (isUniqueViolation(error, 'production_location_layout_photos')) return bad(c, STALE, 409, undefined, error);
      return writeFailure(c, error);
    }
    return c.json({ok: true, documentId: document.id, photoNo, version}, 201);
  });

  app.delete('/api/production/:workId/location-layouts/:locationKey/photos/:documentId', async (c) => {
    const documentId = positiveId(c.req.param('documentId'));
    if (!documentId) return bad(c, '外す写真を確認してください', 400);
    const ready = await prepare(c);
    if (ready.error) return ready.error;
    const {identity, workId, locationKey, expected, rows} = ready;
    if (!rows.photos.some((p) => Number(p.document_id) === documentId)) return bad(c, '写真がありません', 404);
    let version;
    try { version = await removeLayoutPhoto(db, {orgId: identity.org_id, workId, userId: identity.user_id, locationKey, expected, documentId}); } catch (error) { return writeFailure(c, error); }
    return c.json({ok: true, version});
  });

  app.get('/api/production/:workId/location-layouts/photos/:documentId', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId')), documentId = positiveId(c.req.param('documentId'));
    if (!workId || !documentId) return bad(c, '写真を確認してください', 400);
    if (!await workFor(identity, workId)) return bad(c, '作品への権限がありません', 403);
    // この作品の配置図に結んだ写真だけを返す（別の作品・別の業務の原本は、有無を見せず同じ 404）
    if (!await readLayoutPhotoDocument(db, identity.org_id, workId, documentId)) return bad(c, '写真がありません', 404);
    const document = await getSourceDocument(db, identity.org_id, documentId, {withContent: true});
    if (!document?.bytes) return bad(c, '写真がありません', 404);
    c.header('Cache-Control', 'private, no-store');
    return c.json({ok: true, documentId, fileName: document.file_name, mimeType: servedMediaType(document.media_type), base64: toBase64(document.bytes)});
  });
}
