// ロケ地の地点に写真を結ぶ・外す・見る受け口（移行 20261126T1945。会社ルートの plans/2026-11-23-location-scout.md の手順3）。
// - POST   /api/production/:workId/location-points/photos               写真を上げて地点に結ぶ（本文 {locationKey, pointKey, fileName, mimeType, base64}）
// - GET    /api/production/:workId/location-points/photos/:documentId   結んだ写真の中身（{fileName, mimeType, base64}）
// - DELETE /api/production/:workId/location-points/photos/:documentId?locationKey=&pointKey=  地点から外す（原本は消えない）
// - POST   /api/production/:workId/map-link  Google マップの短いリンク（本文 {url}）を開いて座標を読む。その作品の制作を直せる人だけ（会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順2。送るのはリンクだけ）
// - GET    /api/production/map-config  画面に埋め込む地図（Google Maps JavaScript API）のブラウザ用の鍵。鍵が無ければ null で、画面は地図を出さず表だけにする
// 写真の中身は共通の原本の表（source_documents）に置く。撮影の記録の原本と同じ道（同じ中身なら前の行を指す）。
// 地点そのものは制作の保存（PUT /api/production/:workId）で書く。写真を足す・外すと制作の版が1つ進み、応答の version で返す。権限は制作の保存・読み取りと同じ（workFor は production.mjs から受け取る）
import {getSourceDocument, registerImageDocument} from '../source-documents/source-documents-store.mjs';
import {addLocationPointPhoto, readLocationPoint, readLocationPointPhotoDocument, removeLocationPointPhoto} from './production-store.mjs';
import {PHOTO_REFUSED, POINT_LIMITS, POINT_PHOTO_FIELDS, e6ToNumber, isMapsBrowserKey, normalizePointPhotoInput} from './location-points-model.mjs';
import {unknownFieldErrors} from '../core/request-fields.mjs';
import {dbErrorKind, isUniqueViolation} from '../data-platform/db-errors.mjs';
import {servedMediaType} from '../source-documents/source-media-model.mjs';

const FORBIDDEN = '作品の制作編集権限がありません';
const todayInJapan = (now = new Date()) => new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);

function toBase64(bytes) {
  let out = '';
  for (let index = 0; index < bytes.length; index += 0x8000) out += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(out);
}

export function registerLocationPointPhotoRoutes(app, {db, bad, body, workFor, mapsBrowserKey = null, resolveMapLink = null}) {
  const MAP_LINK_REASONS = {not_short: 'Google マップの短いリンク（maps.app.goo.gl）ではありません', no_redirect: 'リンクを開けませんでした。リンクを確かめてください',
    off_site: 'Google マップの外へ飛ぶリンクです', no_coords: 'リンクの先に座標がありません。Google マップでピンを長押し（PC は右クリック）して出る座標のリンクを貼ってください', failed: 'リンクを開けませんでした。時間をおいてもう一度貼ってください'};
  app.post('/api/production/:workId/map-link', async (c) => {
    const workId = positiveId(c.req.param('workId'));
    if (!workId) return bad(c, '作品を確認してください', 400);
    if (!await workFor(c.get('identity'), workId, true)) return bad(c, FORBIDDEN, 403);
    if (!resolveMapLink) return bad(c, 'この環境では短いリンクを開けません。座標のリンクを貼ってください', 503);
    let input;
    try { input = await body(c); } catch (error) { return bad(c, 'リンクを確かめてください', 400, undefined, error); }
    const unknown = input && typeof input === 'object' && !Array.isArray(input) ? Object.keys(input).filter((key) => key !== 'url') : ['body'];
    if (unknown.length) return bad(c, `受け付ける欄は url です（${unknown.join('・')}）`, 400, unknown);
    if (typeof input.url !== 'string' || input.url.length > POINT_LIMITS.mapUrl) return bad(c, 'リンクを確かめてください', 422);
    const found = await resolveMapLink(input.url);
    if (found.reason) return bad(c, MAP_LINK_REASONS[found.reason] || MAP_LINK_REASONS.failed, found.reason === 'failed' ? 502 : 422);
    return c.json({ok: true, lat: e6ToNumber(found.latE6), lng: e6ToNumber(found.lngE6), url: found.url});
  });
  // ブラウザ用の鍵は画面に渡す値（使える画面の URL は代表が Google Cloud で絞る）。中身はログにも応答の誤りにも書かない。形に合わない値は渡さない
  const browserKey = isMapsBrowserKey(mapsBrowserKey) ? mapsBrowserKey : null;
  app.get('/api/production/map-config', (c) => c.json({ok: true, browserKey}));

  app.post('/api/production/:workId/location-points/photos', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId'));
    if (!workId) return bad(c, '作品を確認してください', 400);
    if (!await workFor(identity, workId, true)) return bad(c, FORBIDDEN, 403);
    let input;
    try {
      const raw = await body(c);
      // 知らない欄は黙って捨てずに 400（docs/rules/architecture.md「受け口の本文の知らない欄」）
      const unknown = unknownFieldErrors(raw, POINT_PHOTO_FIELDS);
      if (unknown.length) return bad(c, `${unknown.map((e) => e.field).join('・')} は${unknown[0].message}`, 400, unknown);
      input = normalizePointPhotoInput(raw);
    } catch (error) { return bad(c, error.message, 400, undefined, error); }
    const point = await readLocationPoint(db, identity.org_id, workId, input.locationKey, input.pointKey);
    if (!point) return bad(c, '地点が保存されていません。先に制作情報を保存してください', 404);
    if (Number(point.photo_count) >= POINT_LIMITS.photosPerPoint) return bad(c, `写真は1つの地点に${POINT_LIMITS.photosPerPoint}枚までです`, 409);
    // 写真でない既存の原本と同じ中身なら結ばない（有無も ID も返さない。共通の原本の表は組織の中で中身が同じなら前の行を指すため）
    let document;
    try {
      document = await registerImageDocument(db, {orgId: identity.org_id, userId: identity.user_id, fileName: input.fileName,
        mediaType: input.mimeType, receivedOn: todayInJapan(), bytes: input.bytes});
    } catch (error) {
      if (error?.name === 'SourceDocumentError') return bad(c, error.message, 400, undefined, error);
      throw error;
    }
    if (!document) return bad(c, PHOTO_REFUSED, 400);
    const photoNo = Number(point.last_no) + 1;
    let version;
    try {
      version = await addLocationPointPhoto(db, {orgId: identity.org_id, workId, userId: identity.user_id, locationKey: input.locationKey, pointKey: input.pointKey,
        photoNo, documentId: document.id});
    } catch (error) {
      if (isUniqueViolation(error, 'production_location_point_photos')) return bad(c, 'この写真はこの地点に結び済みです。同時に足したときは読み直してください', 409, undefined, error);
      // 確かめたあとに、制作の保存が地点を消した（同時の保存）。先の確かめと同じ 404
      if (dbErrorKind(error) === 'foreign_key') return bad(c, '地点が保存されていません。読み直してください', 404, undefined, error);
      throw error;
    }
    return c.json({ok: true, documentId: document.id, photoNo, version}, 201);
  });

  app.get('/api/production/:workId/location-points/photos/:documentId', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId')), documentId = positiveId(c.req.param('documentId'));
    if (!workId || !documentId) return bad(c, '写真を確認してください', 400);
    if (!await workFor(identity, workId)) return bad(c, '作品への権限がありません', 403);
    // この作品の地点に結んだ写真だけを返す（別の作品・別の業務の原本は、有無を見せず同じ 404）
    if (!await readLocationPointPhotoDocument(db, identity.org_id, workId, documentId)) return bad(c, '写真がありません', 404);
    const document = await getSourceDocument(db, identity.org_id, documentId, {withContent: true});
    if (!document?.bytes) return bad(c, '写真がありません', 404);
    c.header('Cache-Control', 'private, no-store');
    return c.json({ok: true, documentId, fileName: document.file_name, mimeType: servedMediaType(document.media_type), base64: toBase64(document.bytes)});
  });

  app.delete('/api/production/:workId/location-points/photos/:documentId', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId')), documentId = positiveId(c.req.param('documentId'));
    const locationKey = c.req.query('locationKey')?.trim(), pointKey = c.req.query('pointKey')?.trim();
    if (!workId || !documentId || !locationKey || !pointKey) return bad(c, '外す写真を確認してください', 400);
    if (!await workFor(identity, workId, true)) return bad(c, FORBIDDEN, 403);
    const version = await removeLocationPointPhoto(db, {orgId: identity.org_id, workId, userId: identity.user_id, locationKey, pointKey, documentId});
    if (version == null) return bad(c, '写真がありません', 404);
    return c.json({ok: true, version});
  });
}
