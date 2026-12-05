// 共通の原本を選ぶ一覧と、1通の中身（外の置き場は readBusinessObject で読む。source-content.mjs）、画面から足す受け口（addBusinessObject で足すだけ。source-upload.mjs）。
import {listSourceDocuments, SourceDocumentError} from './source-documents-store.mjs';
import {readSourceContent, sourceContentResponse} from './source-content.mjs';
import {readAcqSourceLinks} from '../acquisition/acq-mg-store.mjs';
import {readPlanningSourceLinks} from '../planning/kikaku/kikaku-store.mjs';
import {readLocationPointSourceLinks, readShootingSourceLinks} from '../production/production-store.mjs';
import {readLayoutPhotoSourceLinks} from '../production/location-layouts/layout-store.mjs';
import {readChotatsuSourceLinks} from '../acquisition/chotatsu/chotatsu-store.mjs';
import {readVaultSourceLinks} from '../preprod/vault-store.mjs';
import {readPermitSourceLinks} from '../preprod/permits/permit-store.mjs';
import {sourceTreeItems} from './source-tree-model.mjs';
import {addSourceUpload, addSourceRevision, UPLOAD_PATH} from './source-upload.mjs';
import {readSourceDocumentRevisions} from './source-documents-store.mjs';
import {listLatestGdriveDocuments} from './gdrive-documents-store.mjs';
import {gdriveTreeItem} from './gdrive-index-model.mjs';

// businessDataRefusal: Worker がデモの組織の要求に渡す断る文。上げる・外の置き場の中身は 403（FR-CORE-DATA-068。business-data-bucket.mjs）
export function registerSourceDocumentRoutes(app, {db, bad, readBusinessObject = null, addBusinessObject = null, businessDataRefusal = null}) {
  // 置く先・名前は問い合わせの文字列、中身は本文（application/octet-stream）、SHA-256 は x-content-sha256。本文は溜めずに置き場へ流す。
  // replaces があれば直した版（その原本の新しい版。置く先と名前は前の版から決める。FR-CORE-DATA-071）
  app.post(UPLOAD_PATH, async (c) => {
    const identity = c.get('identity');
    if (!['admin', 'editor'].includes(identity.role)) return bad(c, '原本を足す権限がありません', 403);
    const replaces = c.req.query('replaces');
    const result = replaces != null ? await addSourceRevision(db, identity, {
      replaces, mediaType: c.req.query('type') || null, sha256: c.req.header('x-content-sha256'), contentLength: c.req.header('content-length'),
    }, c.req.raw.body, {addBusinessObject, businessDataRefusal}) : await addSourceUpload(db, identity, {
      folder: c.req.query('folder'), name: c.req.query('name'), kind: c.req.query('kind') || null, mediaType: c.req.query('type') || null,
      sha256: c.req.header('x-content-sha256'), contentLength: c.req.header('content-length'),
    }, c.req.raw.body, {addBusinessObject, businessDataRefusal});
    if (result.status !== 201) return bad(c, result.body.error, result.status, result.body.id ? {id: result.body.id} : undefined);
    return c.json(result.body, 201);
  });
  app.get('/api/source-documents/tree', async (c) => {
    const identity = c.get('identity');
    if (!['admin', 'editor'].includes(identity.role)) return bad(c, '原本の一覧への権限がありません', 403);
    const orgId = identity.org_id;
    const [documents, revisions, gdrive, acq, planning, shooting, chotatsu, vault, permits, points, layouts] = await Promise.all([
      listSourceDocuments(db, orgId), readSourceDocumentRevisions(db, orgId), listLatestGdriveDocuments(db, orgId), readAcqSourceLinks(db, orgId), readPlanningSourceLinks(db, orgId),
      readShootingSourceLinks(db, orgId), readChotatsuSourceLinks(db, orgId), readVaultSourceLinks(db, orgId), readPermitSourceLinks(db, orgId),
      readLocationPointSourceLinks(db, orgId), readLayoutPhotoSourceLinks(db, orgId),
    ]);
    // derived: 写し（サムネイル）を置き場から読めるか。デモの組織・置き場につながっていないときは false で、格子は今の形（画像は元のファイル、ほかは種類の札）。
    // Google の文書の目印（FR-CORE-DATA-076）は原本の行の後ろに足す（id は g<行の id>。結び付きは数えない）
    return c.json({ok: true, derived: Boolean(readBusinessObject) && !businessDataRefusal, items: [...sourceTreeItems(documents, [
      {table: 'acq_mg_documents', pageId: 'MG 買付', rows: acq},
      {table: 'planning_documents', pageId: '企画', rows: planning},
      {table: 'shooting_day_records', pageId: '撮影の記録', rows: shooting},
      {table: 'chotatsu_documents', pageId: '調達', rows: chotatsu},
      {table: 'preprod_document_placements', pageId: 'プリプロ', rows: vault},
      {table: 'permit_application_documents', pageId: '許可申請', rows: permits},
      {table: 'production_location_point_photos', pageId: '制作', rows: points},
      {table: 'production_location_layout_photos', pageId: '制作', rows: layouts},
    ], revisions), ...gdrive.map(gdriveTreeItem)]});
  });
  app.get('/api/source-documents/:id/content', async (c) => {
    const identity = c.get('identity');
    if (!['admin', 'editor'].includes(identity.role)) return bad(c, '原本の一覧への権限がありません', 403);
    const id = Number(c.req.param('id'));
    if (!Number.isSafeInteger(id) || id <= 0) return bad(c, '原本を確認してください', 400);
    const result = await readSourceContent(db, identity.org_id, id, {readBusinessObject, businessDataRefusal, download: c.req.query('download') === '1',
      range: c.req.header('range') ?? null, ifRange: c.req.header('if-range') ?? null});
    return sourceContentResponse(c, bad, result);
  });
  app.get('/api/source-documents', async (c) => {
    const identity = c.get('identity');
    if (!['admin', 'editor'].includes(identity.role)) return bad(c, '原本の一覧への権限がありません', 403);
    try {
      // 業務の画面で原本を選ぶ一覧なので、最新の版だけ（古い版を指す既存の記録は付け替えず、id で読む経路は今のまま）
      const rows = await listSourceDocuments(db, identity.org_id, {q: c.req.query('q') ?? null, kind: c.req.query('kind') || null, limit: 200, latestOnly: true});
      const items = rows.map((d) => ({id: d.id, kind: d.kind, fileName: d.file_name, byteLength: d.byte_length, sha256: d.sha256,
        storage: d.storage, externalLocation: d.storage === 'external' ? d.external_location : null, receivedOn: d.received_on}));
      return c.json({ok: true, items});
    } catch (error) {
      if (error instanceof SourceDocumentError) return bad(c, error.message, 400);
      throw error;
    }
  });
}
