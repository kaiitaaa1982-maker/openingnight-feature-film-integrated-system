// 道路使用の依頼の受け口（移行 20261126T1949。会社ルートの plans/2026-11-23-location-scout.md の手順6・判断2・3・裁定 S1）。
// - GET  /api/road-use-requests[?state=requested&limit=]                    見える作品の依頼（使う日の早い順に limit 件まで。既定100・上限200。超えたら truncated）
// - GET  /api/production/:workId/road-use-requests[?locationKey=&pointKey=]  作品の依頼
// - POST /api/production/:workId/road-use-requests                         依頼を出す（本文 {locationKey, pointKey, lines, sketchStrokes, sketchImage, startsOn, endsOn, startTime, endTime, note, 寸法}）
// - PUT  /api/production/:workId/road-use-requests/:key                    直す（If-Match。下書き済みで線・日付を変えると依頼中へ戻る。寸法とメモだけなら戻らない。
//                                                                           結んだ申請を人が提出の段へ進めたあとは、線・日付の直しを 409 で断る）
// - POST /api/production/:workId/road-use-requests/:key/withdraw           取り下げる（If-Match。申請そのものは許可申請の画面で人が取り下げる）
// - POST /api/production/:workId/road-use-requests/:key/draft              申請の下書きを入れる（If-Match。許可申請の draft の版＋書類＋依頼を下書き済みに、を1回で）
// - POST /api/production/:workId/road-use-requests/:key/application        画面の「申請書を作る」（人だけ・If-Match。本文 {officeId, place}。申請書と略図の PDF を作って下書きと同じく結ぶ。brain の D-070）
// - GET  /api/production/:workId/road-use-requests/:key/line.svg           線の図（略図の下地）。サーバー用の地図の鍵があれば Google の航空写真に道路名を重ねた絵の上に線・番号・方位・縮尺・出典
//                                                                           （見出し X-Line-Map: aerial）、無い・取れないときは白い地（X-Line-Map: plain）。鍵と地図の URL は応答に出さない
// - GET  /api/production/:workId/road-use-requests/sketch/:documentId       スクショの中身（{fileName, mimeType, base64}）
// - POST /api/production/:workId/road-use-phrases                           申請書の定型文を足す（本文 {kind, text}。組織の定型文。作品の制作を直せる人）
// - POST /api/production/:workId/road-use-phrases/:no/stop                  定型文を止める（止めた版を足す。最初から入っている文も止められる）
//   いま使える定型文は、作品の依頼の一覧（GET …/road-use-requests）の phrases に載せる
// 見るのは制作のデータを読める人、出す・直す・取り下げるのは制作の保存と同じ人（workFor は production.mjs から受け取る）。
// サービストークン（identity.via が service_token。AI）は、読むことと下書きを入れることだけができる。依頼は人が出し、寸法は人が測って入れる。
// 下書きはいつも準備（draft）の版で、提出先は人が入れた提出先の id で選ぶ（AI は提出先を足さない）。書類の原本は、判定と版の確かめを全部通してから受け取る
import {getSourceDocument, registerImageDocument, registerSourceDocument} from '../../source-documents/source-documents-store.mjs';
import {PHOTO_REFUSED} from '../location-points-model.mjs';
import {applicantView, checkSpan} from '../../preprod/permits/permit-model.mjs';
import {findApplication, findOffice, latestOfficeVersion, readApplicant, readApplicationVersions} from '../../preprod/permits/permit-store.mjs';
import {
  AI_REQUEST_REFUSED, APPLICATION_ADVANCED, LINE_MAP_ATTRIBUTION, ROAD_USE_LIMITS, ROAD_USE_STATES, changesShape, isServiceToken, lineMapSvg, lineMapView, lineSvg, LINE_MAP_KINDS, normalizeDraftInput, normalizeRequestInput, normalizeSketchImage,
  detailsFromRow, leadFromRow, leadMissing, mergeDetails, requestView, sortRequests,
} from './road-use-model.mjs';
import {addAiResult, addPhrase, countAiCalls, readPhraseRows, stopPhrase, readRequestMarks, readRequestDetails, readRequestLead, readWorkSceneNos, readWorkScripts, reserveAiCall, createRequest, readOrgWorks, readPointExists, readRequestRows, readSketchDocument, readViewContext, updateRequest, withdrawRequest} from './road-use-store.mjs';
import {draftApplication} from './road-use-flow.mjs';
import {EXCERPT_LIMITS, excerptChecks, excerptPlan} from './script-excerpt-model.mjs';
import {readScriptOriginal} from '../production-store.mjs';
import {PHRASE_MAX_ACTIVE, activePhrases, checkPickedFits, composeTexts, methodRoom, normalizePhraseInput, phraseKey, withTitle, pickPhrases, stopVersion} from './road-use-phrases-model.mjs';
import {PACKAGE_ATTACH, aerialDrawing, aiInput, applicationChecks, applicationFields, checkAiShape, checkAiTexts, checkMethodWords, checkTexts, documentFileNames, japanDay, normalizeApplicationInput, pdfBytesFrom, sectionLabels, sketchDrawing, templateTexts} from './road-use-application-model.mjs';
import {isDbConflict, isGuardViolation} from '../../data-platform/db-errors.mjs';
import {servedMediaType} from '../../source-documents/source-media-model.mjs';

const FORBIDDEN = '作品の制作編集権限がありません';
const RENDER_REASON = '[road-use] '; // python/road_use_documents.py の REASON_PREFIX と同じ
const STALE = 'ほかの人が先にこの依頼か地点を直しました。読み直してください';
const NO_POINT = '地点が保存されていません。先に制作情報を保存してください';
const HOLIDAYS = Object.freeze([]);
export const LIST_LIMIT = Object.freeze({default: 100, max: 200});
const positiveId = (raw) => (/^\d+$/.test(String(raw ?? '')) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : null);
const keyOf = (raw, max = 320) => (typeof raw === 'string' && raw.trim() && raw.length <= max && !/[\u0000-\u001f]/.test(raw) ? raw.trim() : null);
const versionOf = (header) => (header != null && /^\d+$/.test(header.trim()) && Number.isSafeInteger(Number(header)) ? Number(header) : null);
const todayInJapan = (now = new Date()) => new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const newKey = () => globalThis.crypto.randomUUID();
function toBase64(bytes) {
  let out = '';
  for (let index = 0; index < bytes.length; index += 0x8000) out += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(out);
}

// lineMapImage は line-map-image.mjs の createLineMapImagePort が作る口（サーバー用の地図の鍵が無ければ null）
// renderRoadUseDocuments は申請書と略図の PDF を作る口（本番は Container、手元は road-use-documents-local.mjs。無ければ「申請書を作る」は 503）
// roadUseAi は申請書の文章を AI に書かせる口 {writeTexts, dailyLimit}（brain の D-070。鍵か上限が無ければ null で、決まった文で作る）
export function registerRoadUseRoutes(app, {db, bad, body, workFor, permittedProjects, lineMapImage = null, renderRoadUseDocuments = null, roadUseAi = null}) {
  const aiReady = Boolean(roadUseAi?.writeTexts && Number.isSafeInteger(roadUseAi.dailyLimit) && roadUseAi.dailyLimit > 0);
  // 組織の今日の AI の残りの回数（日本時間の0時から数える）
  const aiRemaining = async (orgId) => (aiReady ? Math.max(0, roadUseAi.dailyLimit - await countAiCalls(db, orgId, japanDay(new Date()))) : 0);
  // 依頼の行を、作品の題・地点・ロケ地・申請の最新の版・提出先と合わせて読む形にする（1回の読み取りの一括）
  async function views(orgId, rows) {
    if (!rows.length) return [];
    const workIds = [...new Set(rows.map((r) => Number(r.work_id)))];
    const applicationIds = [...new Set(rows.map((r) => r.application_id).filter((id) => id != null).map(Number))];
    const {works, locations, points, versions, offices, marks, details, leads} = await readViewContext(db, orgId, {workIds, applicationIds});
    const leadOf = new Map(leads.map((d) => [`${d.work_id}\u0000${d.request_key}`, d]));
    const detailsOf = new Map(details.map((d) => [`${d.work_id}\u0000${d.request_key}`, d]));
    const marksOf = new Map();
    for (const mark of marks) { const k = `${mark.work_id}\u0000${mark.request_key}`; if (!marksOf.has(k)) marksOf.set(k, []); marksOf.get(k).push(mark); }
    const titleOf = new Map(works.map((w) => [Number(w.id), w.title]));
    const locationOf = new Map(locations.map((l) => [`${l.work_id}\u0000${l.key}`, l]));
    const pointOf = new Map(points.map((p) => [`${p.work_id}\u0000${p.location_key}\u0000${p.point_key}`, p]));
    const versionOfApp = new Map(versions.map((v) => [Number(v.application_id), v]));
    const officeOf = new Map(offices.map((o) => [Number(o.id), o]));
    const today = todayInJapan();
    return rows.map((row) => {
      const latest = row.application_id == null ? null : versionOfApp.get(Number(row.application_id)) ?? null;
      const application = latest ? {...latest, id: row.application_id} : null;
      return {...requestView(row, {point: pointOf.get(`${row.work_id}\u0000${row.location_key}\u0000${row.point_key}`) ?? null,
        location: locationOf.get(`${row.work_id}\u0000${row.location_key}`) ?? null, application, office: latest ? officeOf.get(Number(latest.office_id)) : null, today, holidays: HOLIDAYS,
        marks: marksOf.get(`${row.work_id}\u0000${row.request_key}`) ?? [], details: detailsOf.get(`${row.work_id}\u0000${row.request_key}`) ?? null,
        lead: leadOf.get(`${row.work_id}\u0000${row.request_key}`) ?? null}),
      workTitle: titleOf.get(Number(row.work_id)) ?? null};
    });
  }
  // 書く前の確かめ: 作品・権限・If-Match・依頼。人だけ（既定）か、AI も（下書き）
  async function prepare(c, {aiAllowed = false} = {}) {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId')), key = keyOf(c.req.param('key'), 64);
    if (!workId || !key) return {error: bad(c, '依頼を確認してください', 400)};
    if (!aiAllowed && isServiceToken(identity)) return {error: bad(c, AI_REQUEST_REFUSED, 403)};
    if (!await workFor(identity, workId, true)) return {error: bad(c, FORBIDDEN, 403)};
    const expected = versionOf(c.req.header('If-Match'));
    if (expected == null) return {error: bad(c, 'If-Matchに読んだ版が必要です', 428)};
    const [row] = await readRequestRows(db, identity.org_id, {workId, key});
    if (!row) return {error: bad(c, '依頼がありません', 404)};
    if (Number(row.version) !== expected) return {error: bad(c, STALE, 409)};
    return {identity, workId, key, expected, row};
  }
  // 使うシーンが作品の香盤にあるか（allowed は前から入っていた番号。香盤から消えたあとも、残したまま直せる）。→ 香盤に無い番号
  async function unknownScenes(orgId, workId, scenes, allowed = []) {
    if (!scenes?.length) return [];
    const known = new Set(await readWorkSceneNos(db, orgId, workId));
    return scenes.filter((no) => !known.has(no) && !allowed.includes(no));
  }
  // 書類を作る口の大きさの上限の誤り（cloud-extractor-client.mjs）と、一式の本文の上限（地図の絵と台本の原本の合計。base64 で 8MB に収める）
  const SIZE_REASONS = ['書類の中身が大きすぎます', '書類が大きすぎます'];
  const PACKAGE_INPUT_BYTES = 5_000_000;
  // 作品の登録した台本（PDF だけ）を、台本の抜粋の頁を決める形にする。読めない読み取りの台本は使わない
  async function scriptSources(orgId, workId) {
    const out = [];
    for (const row of await readWorkScripts(db, orgId, workId)) {
      if (!(row.media_type === 'application/pdf' || /\.pdf$/i.test(String(row.file_name || '')))) continue;
      try { out.push({id: Number(row.id), fileName: row.file_name, byteLength: Number(row.byte_length), extraction: JSON.parse(row.extraction_json), reviewScenes: JSON.parse(row.scenes_json)}); } catch { /* 読めない台本は抜粋に使わない（人が確かめる所に出る） */ }
    }
    return out;
  }
  // AI（サービストークン）には現場責任者の名前・住所・電話を返さない（第三者の個人情報。そろっているかだけ）
  const forCaller = (identity, list) => (isServiceToken(identity) ? list.map((r) => ({...r, lead: null, leadFilled: !leadMissing(r.lead)})) : list);
  // 版・状態・地点の止め（transaction_guards）と、許可申請の版の連番のトリガーの拒否（PostgreSQL の READ COMMITTED で起きうる）は 409
  const writeFailure = (c, error) => {
    if (isGuardViolation(error) || isDbConflict(error)) return bad(c, STALE, 409, undefined, error);
    throw error;
  };
  // スクショの写真を受け取る（写真でない同じ中身の原本があれば null）
  const registerSketch = (identity, image) => registerImageDocument(db, {orgId: identity.org_id, userId: identity.user_id, fileName: image.fileName, mediaType: image.mimeType,
    receivedOn: todayInJapan(), bytes: image.bytes});

  app.get('/api/road-use-requests', async (c) => {
    const identity = c.get('identity');
    const state = c.req.query('state') || null;
    if (state != null && !Object.hasOwn(ROAD_USE_STATES, state)) return bad(c, '状態を確認してください', 400);
    const rawLimit = c.req.query('limit');
    const limit = rawLimit == null ? LIST_LIMIT.default : positiveId(rawLimit);
    if (!limit || limit > LIST_LIMIT.max) return bad(c, `件数は 1〜${LIST_LIMIT.max} です`, 400);
    // 見える作品を先に決め（案件の権限は1回だけ読む）、その作品の依頼だけを limit+1 件読む
    const allowed = new Set((await permittedProjects(db, identity, false)).map((p) => p.id));
    const workIds = (await readOrgWorks(db, identity.org_id)).filter((w) => allowed.has(w.project_id)).map((w) => Number(w.id));
    const rows = workIds.length ? await readRequestRows(db, identity.org_id, {workIds, state, limit: limit + 1}) : [];
    const page = rows.slice(0, limit);
    const shown = await views(identity.org_id, page);
    const works = [];
    for (const workId of new Set(page.map((r) => Number(r.work_id)))) {
      works.push({id: workId, title: shown.find((v) => v.workId === workId)?.workTitle ?? null, canWrite: !isServiceToken(identity) && Boolean(await workFor(identity, workId, true))});
    }
    return c.json({ok: true, today: todayInJapan(), requests: sortRequests(forCaller(identity, shown)), works, limit, truncated: rows.length > limit});
  });

  app.get('/api/production/:workId/road-use-requests', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId'));
    if (!workId) return bad(c, '作品を確認してください', 400);
    if (!await workFor(identity, workId)) return bad(c, '作品への権限がありません', 403);
    const locationKey = c.req.query('locationKey'), pointKey = c.req.query('pointKey');
    const rows = (await readRequestRows(db, identity.org_id, {workId}))
      .filter((r) => (locationKey == null || r.location_key === locationKey) && (pointKey == null || r.point_key === pointKey));
    return c.json({ok: true, requests: sortRequests(forCaller(identity, await views(identity.org_id, rows))),
      canWrite: !isServiceToken(identity) && Boolean(await workFor(identity, workId, true)),
      // 「申請書を作る」の文章を AI が書くか（鍵と上限があるときだけ）と、組織の今日の残りの回数
      aiTexts: {enabled: aiReady, dailyLimit: aiReady ? roadUseAi.dailyLimit : 0, remaining: await aiRemaining(identity.org_id)},
      // 申請書の定型文（組織でいま使える文。選んだ文はそのまま書類に入る）
      phrases: activePhrases(await readPhraseRows(db, identity.org_id)),
      // 使うシーンを選ぶ候補（作品の香盤のシーン番号）
      sceneNos: await readWorkSceneNos(db, identity.org_id, workId)});
  });

  // 定型文を足す・止める（組織の定型文。作品の制作を直せる人。AI は 403）
  async function phraseWriter(c) {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId'));
    if (!workId) return {error: bad(c, '作品を確認してください', 400)};
    if (isServiceToken(identity)) return {error: bad(c, AI_REQUEST_REFUSED, 403)};
    if (!await workFor(identity, workId, true)) return {error: bad(c, FORBIDDEN, 403)};
    return {identity};
  }
  app.post('/api/production/:workId/road-use-phrases', async (c) => {
    const ready = await phraseWriter(c);
    if (ready.error) return ready.error;
    let input;
    try { input = normalizePhraseInput(await body(c)); } catch (error) { return bad(c, error.message, error.unknownFields ? 400 : 422, error.unknownFields, error); }
    const phrases = activePhrases(await readPhraseRows(db, ready.identity.org_id));
    if (phrases.some((p) => p.kind === input.kind && phraseKey(p.text) === phraseKey(input.text))) return bad(c, '同じ定型文があります', 409);
    // 上限は足した文の数（最初から入っている文は数えない）
    if (phrases.filter((p) => !p.builtin).length >= PHRASE_MAX_ACTIVE) return bad(c, `足せる定型文は${PHRASE_MAX_ACTIVE}までです。使わない文を止めてから足してください`, 422);
    try {
      const no = await addPhrase(db, {orgId: ready.identity.org_id, userId: ready.identity.user_id, ...input});
      return c.json({ok: true, no, ...input}, 201);
    } catch (error) {
      if (isDbConflict(error)) return bad(c, 'ほかの人が同時に定型文を足しました。もう一度押してください', 409, undefined, error);
      throw error;
    }
  });
  app.post('/api/production/:workId/road-use-phrases/:no/stop', async (c) => {
    const ready = await phraseWriter(c);
    if (ready.error) return ready.error;
    const no = positiveId(c.req.param('no'));
    if (!no) return bad(c, '定型文を確認してください', 400);
    const next = stopVersion(await readPhraseRows(db, ready.identity.org_id), no);
    if (!next) return bad(c, '定型文がありません（もう止めたかもしれません）', 404);
    try {
      await stopPhrase(db, {orgId: ready.identity.org_id, userId: ready.identity.user_id, no, ...next});
      return c.json({ok: true, no});
    } catch (error) {
      if (isDbConflict(error)) return bad(c, 'ほかの人が同時に止めました。開き直してください', 409, undefined, error);
      throw error;
    }
  });

  app.post('/api/production/:workId/road-use-requests', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId'));
    if (!workId) return bad(c, '作品を確認してください', 400);
    if (isServiceToken(identity)) return bad(c, AI_REQUEST_REFUSED, 403);
    if (!await workFor(identity, workId, true)) return bad(c, FORBIDDEN, 403);
    let input, row, image, locationKey, pointKey;
    try {
      input = await body(c);
      locationKey = keyOf(input?.locationKey); pointKey = keyOf(input?.pointKey, 80);
      if (!locationKey || !pointKey) throw new Error('地点を確認してください');
      image = normalizeSketchImage(input.sketchImage);
      row = normalizeRequestInput(input, {hasSketchImage: Boolean(image), withPlace: true});
    } catch (error) { return bad(c, error.message, error.unknownFields ? 400 : 422, error.unknownFields, error); }
    if (!await readPointExists(db, identity.org_id, workId, locationKey, pointKey)) return bad(c, NO_POINT, 404);
    const missingScenes = await unknownScenes(identity.org_id, workId, row.scenes);
    if (missingScenes.length) return bad(c, `香盤に無いシーンです（${missingScenes.join('・')}）`, 422);
    let sketchDocumentId = null;
    if (image) {
      const document = await registerSketch(identity, image);
      if (!document) return bad(c, PHOTO_REFUSED, 400);
      sketchDocumentId = document.id;
    }
    const key = newKey();
    // 同じ batch の中で地点があるかを確かめ直す（読んだあとに制作の保存が地点を消したら止める）
    try { await createRequest(db, {orgId: identity.org_id, workId, userId: identity.user_id, key, locationKey, pointKey, row, sketchDocumentId, details: mergeDetails(null, row)}); }
    catch (error) { if (isGuardViolation(error)) return bad(c, NO_POINT, 409, undefined, error); throw error; }
    return c.json({ok: true, key, version: 1}, 201);
  });

  app.put('/api/production/:workId/road-use-requests/:key', async (c) => {
    const ready = await prepare(c);
    if (ready.error) return ready.error;
    const {identity, workId, key, expected, row: current} = ready;
    if (current.state === 'withdrawn') return bad(c, '取り下げた依頼は直せません。新しく依頼してください', 409);
    let next, image;
    try {
      const input = await body(c);
      image = normalizeSketchImage(input?.sketchImage);
      next = normalizeRequestInput(input, {hasSketchImage: Boolean(image) || current.sketch_document_id != null});
    } catch (error) { return bad(c, error.message, error.unknownFields ? 400 : 422, error.unknownFields, error); }
    const currentMarks = await readRequestMarks(db, identity.org_id, workId, key);
    const currentDetails = await readRequestDetails(db, identity.org_id, workId, key);
    const missingScenes = await unknownScenes(identity.org_id, workId, next.scenes, detailsFromRow(currentDetails).scenes);
    if (missingScenes.length) return bad(c, `香盤に無いシーンです（${missingScenes.join('・')}）`, 422);
    const currentLead = await readRequestLead(db, identity.org_id, workId, key);
    const shapeChanged = changesShape(current, next, image != null, currentMarks, currentDetails, currentLead);
    // 結んだ申請を人が提出の段へ進めたあとは、線・日付・スクショを変えない（出した申請と食い違う。新しく依頼する）。寸法とメモは直せる
    if (shapeChanged && current.application_id != null) {
      const latest = (await readApplicationVersions(db, identity.org_id, Number(current.application_id))).at(-1);
      if (latest && latest.state !== 'draft') return bad(c, APPLICATION_ADVANCED, 409);
    }
    if (!await readPointExists(db, identity.org_id, workId, current.location_key, current.point_key)) return bad(c, '依頼の地点がありません。ロケハンの地点を確かめてください', 422);
    let sketchDocumentId;
    if (image) {
      const document = await registerSketch(identity, image);
      if (!document) return bad(c, PHOTO_REFUSED, 400);
      sketchDocumentId = document.id;
    }
    // 下書きのあとに線・スクショ・日付・時刻を変えたら依頼中へ戻す（次の下書きは同じ申請の新しい版になる）
    const state = current.state === 'drafted' && !shapeChanged ? 'drafted' : 'requested';
    let version;
    try { version = await updateRequest(db, {orgId: identity.org_id, workId, userId: identity.user_id, key, expected, row: next, state, sketchDocumentId, current, currentMarks,
      details: mergeDetails(currentDetails, next), beforeDetails: detailsFromRow(currentDetails), beforeLead: leadFromRow(currentLead)}); }
    catch (error) { return writeFailure(c, error); }
    return c.json({ok: true, version, state});
  });

  app.post('/api/production/:workId/road-use-requests/:key/withdraw', async (c) => {
    const ready = await prepare(c);
    if (ready.error) return ready.error;
    const {identity, workId, key, expected, row} = ready;
    if (row.state === 'withdrawn') return bad(c, 'もう取り下げてあります', 409);
    let version;
    try { version = await withdrawRequest(db, {orgId: identity.org_id, workId, userId: identity.user_id, key, expected, current: row}); } catch (error) { return writeFailure(c, error); }
    return c.json({ok: true, version, state: 'withdrawn'});
  });

  // 下書きの共通の手順（AI の下書きと画面の「申請書を作る」）。本文は確かめ済み（officeId・place・startsOn・endsOn・note）、documents は [{role, fileName, mimeType, bytes}]
  // 1. 地点・提出先・期間・今の申請を全部確かめる（ここまでは何も書かない）
  async function checkDraft(c, {identity, workId, row}, input) {
    if (!await readPointExists(db, identity.org_id, workId, row.location_key, row.point_key)) return {error: bad(c, '依頼の地点がありません。ロケハンの地点を確かめてください', 422)};
    const office = await findOffice(db, identity.org_id, input.officeId);
    if (!office) return {error: bad(c, '提出先を確認してください（許可申請の画面で人が入れた提出先の id）', 422)};
    const setting = await latestOfficeVersion(db, identity.org_id, input.officeId);
    const span = checkSpan({startsOn: input.startsOn, endsOn: input.endsOn, maxSpanDays: setting?.max_span_days ?? null});
    if (!span.ok) return {error: bad(c, `この提出先にまとめて申請できるのは${span.max}日までです（${span.days}日）`, 422)};
    let existing = null;
    if (row.application_id != null) {
      const application = await findApplication(db, identity.org_id, Number(row.application_id));
      const versions = await readApplicationVersions(db, identity.org_id, Number(row.application_id));
      if (!application || Number(application.work_id) !== workId) return {error: bad(c, '結んだ申請を確かめてください', 409)};
      if (versions.at(-1)?.state !== 'draft') return {error: bad(c, '申請はもう準備の状態ではありません。許可申請の画面で直してください', 409)};
      existing = {id: Number(application.id), application_key: application.application_key, nextVersionNo: Number(versions.at(-1).version_no) + 1};
    }
    return {office, existing};
  }
  // 2. 書類の原本を受け取る（ここから先で batch が止まると、受け取った原本だけが残る。原本の表は追記だけで同じ中身は前の行を指すので、送り直しても増えない）。
  //    写真や契約書など別の種類の原本と同じ中身なら結ばない
  // 3. 地点・依頼の版・申請の最新が準備かを同じ batch で確かめ直して書く
  async function writeDraft(c, {identity, workId, key, expected, row}, input, existing, inputDocuments, {fromStates = ['requested']} = {}) {
    const documents = [];
    for (const document of inputDocuments) {
      const saved = await registerSourceDocument(db, {orgId: identity.org_id, userId: identity.user_id, kind: 'other', fileName: document.fileName, mediaType: document.mimeType,
        receivedOn: todayInJapan(), bytes: document.bytes}).catch((error) => { if (error?.name === 'SourceDocumentError') return {error}; throw error; });
      if (saved.error) return {error: bad(c, saved.error.message, 422, undefined, saved.error)};
      if (saved.duplicate && (await getSourceDocument(db, identity.org_id, saved.id))?.kind !== 'other') return {error: bad(c, `${document.fileName} を受け取れませんでした。中身を変えて送ってください`, 422)};
      documents.push({id: saved.id, role: document.role});
    }
    const permitRow = {office_id: input.officeId, place: input.place, starts_on: input.startsOn, ends_on: input.endsOn, applied_on: null, pickup_on: null, received_on: null,
      state: 'draft', fee_yen: null, note: input.note ?? null};
    try {
      const result = await draftApplication(db, {orgId: identity.org_id, workId, userId: identity.user_id, key, expected, current: row, existing, newKey: newKey(), row: permitRow, documents,
        via: isServiceToken(identity) ? 'service_token' : null, fromStates});
      return {result, documents};
    } catch (error) { return {error: writeFailure(c, error)}; }
  }

  app.post('/api/production/:workId/road-use-requests/:key/draft', async (c) => {
    const ready = await prepare(c, {aiAllowed: true});
    if (ready.error) return ready.error;
    const {row} = ready;
    if (row.state !== 'requested') return bad(c, row.state === 'drafted' ? '下書きは入っています。直すときは依頼を直してから' : '取り下げた依頼です', 409);
    let input;
    try { input = normalizeDraftInput(await body(c)); } catch (error) { return bad(c, error.message, error.unknownFields ? 400 : error.message.startsWith('AI は') ? 403 : 422, error.unknownFields, error); }
    const checked = await checkDraft(c, ready, input);
    if (checked.error) return checked.error;
    const written = await writeDraft(c, ready, input, checked.existing, input.documents);
    if (written.error) return written.error;
    return c.json({ok: true, ...written.result, state: 'drafted', documentIds: written.documents.map((d) => d.id)}, 201);
  });

  // 画面の「申請書を作る」（brain の D-070。人が押したときだけ）。申請書（警視庁の様式に重ねた2ページ）と略図（PDF）を作り、準備の版に結ぶ。
  // 決まった欄と略図の下地は依頼から組み立て、文章（目的・方法・注意事項）は決まった文（AI の口はまだつないでいない）。どちらも決まり A の語を検査してから書く
  app.post('/api/production/:workId/road-use-requests/:key/application', async (c) => {
    const ready = await prepare(c);
    if (ready.error) return ready.error;
    const {identity, workId, row} = ready;
    // 下書き済みの依頼は、結んだ申請がまだ準備のあいだだけ作り直せる（寸法を入れたあとなど。申請に新しい版を足す。checkDraft が準備かを確かめる）
    if (row.state === 'withdrawn') return bad(c, '取り下げた依頼です', 409);
    if (row.state === 'drafted' && row.application_id == null) return bad(c, '結んだ申請を確かめてください', 409);
    if (!renderRoadUseDocuments) return bad(c, 'この環境では書類を作れません（書類を作る仕組みがありません）', 503);
    let choice;
    try { choice = normalizeApplicationInput(await body(c)); } catch (error) { return bad(c, error.message, error.unknownFields ? 400 : 422, error.unknownFields, error); }
    const [view] = await views(identity.org_id, [row]);
    if (!view.lines.some((line) => line.length)) return bad(c, '地図に線を引いた依頼だけ書類を作れます（スクショの手書きだけの依頼は、Claude に頼んで作ります）', 422);
    const input = {officeId: choice.officeId, place: choice.place, startsOn: view.startsOn, endsOn: view.endsOn || view.startsOn, note: null};
    const checked = await checkDraft(c, ready, input);
    if (checked.error) return checked.error;
    // 選んだ定型文（無ければ null。そのまま書類に入り、AI か決まった文は残りだけを書く）
    let picked;
    const sections = sectionLabels(view.lines);
    // 作品名（書類に入れてよいときだけ。決まった文の目的と同じ判定）
    const title = templateTexts(view, {workTitle: view.workTitle}).purpose.match(/^映画「(.+)」の/)?.[1] ?? null;
    try {
      picked = pickPhrases(choice.phrases, activePhrases(await readPhraseRows(db, identity.org_id)));
      checkPickedFits(picked);
    } catch (error) { return bad(c, error.message, 422, undefined, error); }
    // 文章: AI の口と上限があれば AI に書かせ（呼ぶたびに記録の表へ1行）、無ければ決まった文。どちらも決まり A の語と長さの検査を通す
    let texts, textSource = 'template';
    if (aiReady) {
      const limitMessage = `AI が文章を書けるのは組織で1日${roadUseAi.dailyLimit}回までです。明日もう一度押してください`;
      const asked = aiInput(view, {place: input.place, workTitle: view.workTitle, fixed: picked && {...picked, purpose: picked.purpose && withTitle(picked.purpose, title), methodRoom: methodRoom(picked)}});
      // 呼ぶ前に「呼ぶ」の行を足して回数を取る（同時に押されても上限を超えない。同じ番号の取り合いは DB の一意で 409）
      let callId;
      try {
        callId = await reserveAiCall(db, {orgId: identity.org_id, day: japanDay(new Date()), limit: roadUseAi.dailyLimit, workId, key: row.request_key,
          requestVersion: Number(row.version), userId: identity.user_id, input: asked.log});
      } catch (error) {
        if (isDbConflict(error)) return bad(c, 'ほかの人が同時に AI を呼びました。もう一度押してください', 409, undefined, error);
        throw error;
      }
      if (callId == null) return bad(c, limitMessage, 429);
      const answer = await roadUseAi.writeTexts({facts: asked.facts, note: asked.note});
      const result = {orgId: identity.org_id, callId, model: answer.model || 'unknown', usage: answer.usage ?? null};
      if (!answer.texts) {
        await addAiResult(db, {...result, status: 'failed', reason: String(answer.reason || 'failed').slice(0, 200)});
        return bad(c, 'AI が文章を書けませんでした。時間をおいてもう一度押してください', 502);
      }
      try {
        const own = checkAiTexts(checkAiShape(answer.texts), {workTitle: asked.facts.workTitle, methodWords: false});
        texts = checkTexts(composeTexts(picked, own, {sections, title}));
        checkMethodWords(texts.method);
      } catch (error) {
        await addAiResult(db, {...result, status: 'rejected', reason: error.message.slice(0, 200)});
        return bad(c, `AI の文章を使えませんでした（${error.message}）。もう一度押してください`, 422);
      }
      await addAiResult(db, {...result, status: 'ok', output: texts});
      textSource = 'ai';
    } else {
      try {
        const rest = templateTexts(view, {workTitle: view.workTitle});
        // 方法の定型文を選んだときは、決まった文の方法を重ねない（定型文が方法の全部）
        texts = checkTexts(composeTexts(picked, picked?.method.length ? {...rest, method: ''} : rest, {sections, title}));
        checkMethodWords(texts.method);
      } catch (error) { return bad(c, error.message, 422, undefined, error); }
    }
    // 地図の絵は線の座標だけで頼む（題・住所は送らない）。取れなければ白い地に同じ投影で線を描く
    // 一式の2は2段広い航空写真、3の略図は線を収める大きさの白黒の地図（会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順5）
    let [picture, aerialPicture] = lineMapImage
      ? await Promise.all([lineMapImage(view.lines, {kind: 'sketch'}), lineMapImage(view.lines, {kind: 'aerial'})]) : [{reason: 'no_key'}, {reason: 'no_key'}];
    const mapView = picture.image ? picture.view : lineMapView(view.lines);

    // 一式の4 台本の抜粋: 使うシーンの頁を、作品の登録した台本の原本（PDF）から決める。抜けないシーンは人が確かめる所へ
    // 書類を作る口へ渡す本文（8MB）と結果（16MB）に収まるよう、台本の原本の合計は地図の絵の大きさを引いた残りまで
    // 2枚の絵が書類を作る口の本文に収まらないほど大きければ、航空写真を白い地に落とす（略図の絵を残す）
    const bytesOf = (p) => Math.ceil((p.image?.base64?.length ?? 0) * 3 / 4);
    if (bytesOf(picture) + bytesOf(aerialPicture) > PACKAGE_INPUT_BYTES) aerialPicture = {reason: 'too_large'};
    const aerialView = aerialPicture.image ? aerialPicture.view : lineMapView(view.lines, {zoomOut: LINE_MAP_KINDS.aerial.zoomOut});
    const imageBytes = bytesOf(picture) + bytesOf(aerialPicture);
    const scriptBudget = Math.max(0, Math.min(EXCERPT_LIMITS.bytes, PACKAGE_INPUT_BYTES - imageBytes));
    const excerpt = view.scenes?.length ? excerptPlan(await scriptSources(identity.org_id, workId), view.scenes, {...EXCERPT_LIMITS, bytes: scriptBudget}) : {parts: [], unpaged: [], tooLarge: [], tooMany: false};
    const scripts = [], used = [];
    for (const part of excerpt.parts) {
      const original = await readScriptOriginal(db, identity.org_id, part.artifactId);
      if (original?.original_base64) { scripts.push({base64: original.original_base64, pages: part.pages}); used.push(part); }
      else excerpt.unpaged.push(...part.scenes);
    }
    // 略図（窓口へ出す紙）の確かめる所には台本のファイル名を書かない
    const extraChecks = excerptChecks(excerpt, [], {paper: true});
    // 表紙の申請者（組織の設定。無ければ空で、確かめる所に出る）
    const applicant = applicantView(await readApplicant(db, identity.org_id));
    let rendered;
    try {
      const fields = applicationFields(view, {officeName: checked.office.name, place: input.place, texts, today: todayInJapan(), attach: scripts.length ? PACKAGE_ATTACH.withScript : PACKAGE_ATTACH.plain, applicant});
      const drawing = sketchDrawing(view, {mapView, image: picture.image ?? null, title: input.place, texts, attribution: LINE_MAP_ATTRIBUTION, extraChecks, applicant});
      const aerial = aerialDrawing(view, {mapView: aerialView, image: aerialPicture.image ?? null, attribution: LINE_MAP_ATTRIBUTION});
      rendered = await renderRoadUseDocuments({fields, drawing, package: {address: input.place, aerial, scripts, attachWithScript: PACKAGE_ATTACH.withScript, attachPlain: PACKAGE_ATTACH.plain}});
    } catch (error) {
      // 書類の部品が意図して断った理由（Python の頭「[road-use] 」の付いた文と、欄の組み立ての誤り）だけを見せる。ほかの誤り（場所の道・内部の文）は出さない
      const reason = String(error?.message || '');
      // 書類を作る口の大きさの上限（本文 8MB・結果 16MB）は押し直しても直らないので、人が直せる理由として返す
      if (SIZE_REASONS.includes(reason)) return bad(c, '書類が大きすぎて作れませんでした。使うシーンを減らすか、台本の抜粋を手で付けてください', 422);
      const shown = reason.startsWith(RENDER_REASON) ? reason.slice(RENDER_REASON.length) : error?.name === 'RoadUseFieldError' ? reason : null;
      // 意図して断った理由は 422（人が直せる）、部品の故障・時間切れは 502（時間をおいて押し直す）
      return shown ? bad(c, `書類を作れませんでした: ${shown.slice(0, 200)}`, 422) : bad(c, '書類を作れませんでした。時間をおいてもう一度押してください', 502);
    }
    const names = documentFileNames(view, input.place, (Number(view.application?.versionNo) || 0) + 1);
    const documents = [];
    // 一式（表紙・航空写真と住所・略図・台本の抜粋の1つの PDF）があれば、それを申請書として結ぶ。作る口が一式を返さないときは様式の2ページ
    const withPackage = rendered?.package != null;
    for (const [role, base64, fileName, maxBytes] of [['application', withPackage ? rendered.package : rendered?.application, withPackage ? names.package : names.application, withPackage ? ROAD_USE_LIMITS.packageBytes : ROAD_USE_LIMITS.documentBytes],
      ['sketch', rendered?.sketch, names.sketch, ROAD_USE_LIMITS.documentBytes]]) {
      const bytes = pdfBytesFrom(base64, {maxBytes: ROAD_USE_LIMITS.packageBytes});
      if (!bytes) return bad(c, '書類を作れませんでした（PDF になっていません）', 502);
      if (bytes.byteLength > maxBytes) return bad(c, '書類が大きすぎて作れませんでした。使うシーンを減らすか、台本の抜粋を手で付けてください', 422);
      documents.push({role, fileName, mimeType: 'application/pdf', bytes});
    }
    const skippedPages = Array.isArray(rendered?.skippedPages) ? rendered.skippedPages.filter((s) => Number.isSafeInteger(s?.page) || s?.unreadable === true) : [];
    const written = await writeDraft(c, ready, input, checked.existing, documents, {fromStates: ['requested', 'drafted']});
    if (written.error) return written.error;
    return c.json({ok: true, ...written.result, state: 'drafted', documentIds: written.documents.map((d) => d.id),
      map: picture.image ? 'aerial' : 'plain', aerial: aerialPicture.image ? 'aerial' : 'plain', texts: textSource, package: withPackage,
      excerpt: used.map((part) => ({scenes: part.scenes, pages: part.pages})),
      checks: [...applicationChecks(view, {place: input.place, applicant}), ...excerptChecks(excerpt, skippedPages)]}, 201);
  });

  app.get('/api/production/:workId/road-use-requests/:key/line.svg', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId')), key = keyOf(c.req.param('key'), 64);
    if (!workId || !key) return bad(c, '依頼を確認してください', 400);
    if (!await workFor(identity, workId)) return bad(c, '作品への権限がありません', 403);
    const [row] = await readRequestRows(db, identity.org_id, {workId, key});
    if (!row) return bad(c, '依頼がありません', 404);
    const [view] = await views(identity.org_id, [row]);
    const title = view.place || view.point?.name || '';
    const plain = lineSvg(view.lines, {title});
    if (!plain) return bad(c, '地図の線がありません（スクショの手書きだけの依頼です）', 404);
    // 地図の絵は線の座標だけで頼む（題・住所は送らない）。取れなければ白い地
    const picture = lineMapImage ? await lineMapImage(view.lines) : {reason: 'no_key'};
    const aerial = picture.image ? lineMapSvg(view.lines, {title, image: picture.image, view: picture.view}) : null;
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Line-Map', aerial ? 'aerial' : 'plain');
    if (!aerial) c.header('X-Line-Map-Reason', String(picture.reason || 'unknown').replace(/[^a-z0-9_]/g, '').slice(0, 32));
    return c.body(aerial || plain, 200, {'content-type': 'image/svg+xml; charset=utf-8'});
  });

  app.get('/api/production/:workId/road-use-requests/sketch/:documentId', async (c) => {
    const identity = c.get('identity');
    const workId = positiveId(c.req.param('workId')), documentId = positiveId(c.req.param('documentId'));
    if (!workId || !documentId) return bad(c, 'スクショを確認してください', 400);
    if (!await workFor(identity, workId)) return bad(c, '作品への権限がありません', 403);
    // この作品の依頼に結んだスクショだけを返す（ほかの原本は、有無を見せず同じ 404）
    if (!await readSketchDocument(db, identity.org_id, workId, documentId)) return bad(c, 'スクショがありません', 404);
    const document = await getSourceDocument(db, identity.org_id, documentId, {withContent: true});
    if (!document?.bytes) return bad(c, 'スクショがありません', 404);
    c.header('Cache-Control', 'private, no-store');
    return c.json({ok: true, documentId, fileName: document.file_name, mimeType: servedMediaType(document.media_type), base64: toBase64(document.bytes)});
  });
}
