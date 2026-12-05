// 見るための写しを画面へ返す受け口（サムネイル・PowerPoint の PDF の写し・Google の文書の写し）と、Google の文書の目印の一覧を取り込む受け口（会社ルートの plans/2026-11-22-source-viewer.md の手順8。
// 手順書17 の 11c・12e。手順8b。FR-CORE-DATA-075〜078）。置き場は読む口（readBusinessObject）だけを使い、書き込み・削除の口は持たない。
//
// - キーは、サーバーが決めた組織（identity.org_id）で絞って読んだ行からだけ作る（原本は source_documents.sha256 → derivedKey、
//   Google の文書は source_gdrive_documents のいまの行 → gdriveKey）。画面から届いてよいのは行の id だけ
// - 読める人は原本の中身の受け口と同じ（管理者・編集者）。写しだけ緩めない
// - 写しが無い・原本が無い・他の組織の行・inline の原本は、どれも同じ 404 の文で返す（写しの有無から他の組織の行の有無を推せない）
// - デモの組織（businessDataRefusal）は置き場に触れずに 403（FR-CORE-DATA-068）
import {getSourceDocument} from './source-documents-store.mjs';
import {sourceContentHeaders} from './source-media-model.mjs';
import {sourceContentResponse} from './source-content.mjs';
import {
  derivedKey, hasDerivedThumb, hasDerivedPdf, pdfCopyFileName, PDF_COPY_CSP, GDRIVE_EXPORTS, GDRIVE_COPY_MAX_BYTES, PDF_COPY_MAX_BYTES, THUMB_CACHE_CONTROL, THUMB_MAX_BYTES, DERIVED_FILES,
} from './derived-copy-model.mjs';
import {parseGdriveIndex, gdriveCopyKey, gdriveCopyFileName, GDRIVE_INDEX_MAX_CHARS, REJECTED_SHOWN} from './gdrive-index-model.mjs';
import {addGdriveDocuments, readGdriveDocumentsByFileId, readLatestGdriveDocument, MAX_GDRIVE_INDEX_ROWS} from './gdrive-documents-store.mjs';
import {unknownFieldErrors} from '../core/request-fields.mjs';

const NONE = '写しがありません';
const READERS = ['admin', 'editor'];
const IMPORT_FIELDS = ['index', 'dryRun'];
const MEDIA_OF_KIND = new Map(Object.values(GDRIVE_EXPORTS).map((e) => [e.kind, e.mediaType]));

const release = (object) => { object?.body?.cancel?.().catch?.(() => {}); };
const positiveId = (value) => (/^[1-9]\d{0,15}$/.test(String(value ?? '')) && Number.isSafeInteger(Number(value)) ? Number(value) : null);

export function registerDerivedCopyRoutes(app, {db, bad, readBusinessObject = null, businessDataRefusal = null}) {
  // 格子のサムネイル（derived/v1/<原本の SHA-256>/thumb.webp）。これだけブラウザが private のまま5分覚える（THUMB_CACHE_CONTROL）
  app.get('/api/source-documents/:id/thumb', async (c) => {
    const identity = c.get('identity');
    if (!READERS.includes(identity.role)) return bad(c, '原本の一覧への権限がありません', 403);
    const id = positiveId(c.req.param('id'));
    if (!id) return bad(c, '原本を確認してください', 400);
    if (businessDataRefusal) return bad(c, businessDataRefusal, 403);
    if (!readBusinessObject) return bad(c, NONE, 404);
    const document = await getSourceDocument(db, identity.org_id, id);
    if (!document || document.storage !== 'external' || !hasDerivedThumb({location: document.external_location, fileName: document.file_name})) return bad(c, NONE, 404);
    const object = await readBusinessObject(derivedKey(document.sha256, 'thumb'));
    if (!object) return bad(c, NONE, 404);
    if (!(Number(object.size) > 0 && Number(object.size) <= THUMB_MAX_BYTES)) { release(object); return bad(c, NONE, 404); }
    return sourceContentResponse(c, bad, {status: 200, body: object.body, headers: {
      ...sourceContentHeaders({mediaType: DERIVED_FILES.thumb.mediaType, fileName: DERIVED_FILES.thumb.name}),
      'cache-control': THUMB_CACHE_CONTROL, 'content-length': String(object.size),
    }});
  });

  // PowerPoint の PDF の写し（derived/v1/<原本の SHA-256>/view.pdf。手順8b・FR-CORE-DATA-078）。原本を別の形にした写しなので no-store。
  // 画面は、グラフ・SmartArt・複雑な図形が主のスライドがある PowerPoint のときだけ読み、pdf.js で canvas に描く（スクリプト・リンクは動かさない）
  app.get('/api/source-documents/:id/view-pdf', async (c) => {
    const identity = c.get('identity');
    if (!READERS.includes(identity.role)) return bad(c, '原本の一覧への権限がありません', 403);
    const id = positiveId(c.req.param('id'));
    if (!id) return bad(c, '原本を確認してください', 400);
    if (businessDataRefusal) return bad(c, businessDataRefusal, 403);
    if (!readBusinessObject) return bad(c, NONE, 404);
    const document = await getSourceDocument(db, identity.org_id, id);
    if (!document || document.storage !== 'external' || !hasDerivedPdf({location: document.external_location, fileName: document.file_name})) return bad(c, NONE, 404);
    const object = await readBusinessObject(derivedKey(document.sha256, 'pdf'));
    if (!object) return bad(c, NONE, 404);
    if (!(Number(object.size) > 0 && Number(object.size) <= PDF_COPY_MAX_BYTES)) { release(object); return bad(c, NONE, 404); }
    return sourceContentResponse(c, bad, {status: 200, body: object.body, headers: {
      ...sourceContentHeaders({mediaType: DERIVED_FILES.pdf.mediaType, fileName: pdfCopyFileName(document.file_name)}),
      'content-length': String(object.size), 'content-security-policy': PDF_COPY_CSP,
    }});
  });

  // Google の文書の写し（derived/v1/gdrive/<ファイル ID>/<最終更新>/view.docx など）。目印の行のいまの版だけ。原本を別の形にした写しなので no-store
  app.get('/api/source-documents/gdrive/:id/copy', async (c) => {
    const identity = c.get('identity');
    if (!READERS.includes(identity.role)) return bad(c, '原本の一覧への権限がありません', 403);
    const id = positiveId(c.req.param('id'));
    if (!id) return bad(c, '原本を確認してください', 400);
    if (businessDataRefusal) return bad(c, businessDataRefusal, 403);
    if (!readBusinessObject) return bad(c, NONE, 404);
    const row = await readLatestGdriveDocument(db, identity.org_id, id);
    if (!row) return bad(c, NONE, 404);
    let key;
    try { key = gdriveCopyKey(row); } catch { return bad(c, NONE, 404); } // DB の CHECK を通った行で起きるのは形の崩れだけ。無いのと同じに返す
    const object = await readBusinessObject(key);
    if (!object) return bad(c, NONE, 404);
    if (!(Number(object.size) > 0 && Number(object.size) <= GDRIVE_COPY_MAX_BYTES)) { release(object); return bad(c, NONE, 404); }
    return sourceContentResponse(c, bad, {status: 200, body: object.body, headers: {
      ...sourceContentHeaders({mediaType: MEDIA_OF_KIND.get(row.kind), fileName: gdriveCopyFileName(row.location, row.kind), download: c.req.query('download') === '1'}),
      'content-length': String(object.size),
    }});
  });

  // 手元の gdrive-index-*.tsv を取り込む（管理者だけ。置き場には触れない）。組織は取り込んだ管理者の組織。dryRun は数えるだけで書かない
  app.post('/api/source-documents/import-gdrive-index', async (c) => {
    const identity = c.get('identity');
    if (identity.role !== 'admin') return bad(c, 'Google の文書の一覧は管理者だけが取り込めます', 403);
    if (businessDataRefusal) return bad(c, businessDataRefusal, 403);
    let input;
    // 読めない JSON の誤り（SyntaxError）は bad に渡さない。誤りの文は本文の断片を含み、DB の誤りの見分け（dbErrorBody）がその文を読んで応答に載せうる
    try { input = await c.req.json(); } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return bad(c, 'JSON本文を確認してください', 400);
    }
    const unknown = unknownFieldErrors(input, IMPORT_FIELDS);
    if (unknown.length) return bad(c, '知らない欄があります', 400, {errors: unknown});
    if (!input || typeof input.index !== 'string' || typeof input.dryRun !== 'boolean') {
      return bad(c, 'index に TSV の文字列、dryRun に真偽値を入れてください', 400);
    }
    if (input.index.length > GDRIVE_INDEX_MAX_CHARS) return bad(c, `一覧は${GDRIVE_INDEX_MAX_CHARS.toLocaleString('en-US')}字ずつに分けて送ってください`, 413, {maxChars: GDRIVE_INDEX_MAX_CHARS});
    const rows = parseGdriveIndex(input.index);
    if (rows.length > MAX_GDRIVE_INDEX_ROWS) {
      return bad(c, `有効行は${MAX_GDRIVE_INDEX_ROWS}行ずつに分けて送ってください`, 413, {maxRows: MAX_GDRIVE_INDEX_ROWS, validRows: rows.length});
    }
    const current = new Map((await readGdriveDocumentsByFileId(db, identity.org_id, rows.map((row) => row.fileId))).map((row) => [row.file_id, row]));
    const counts = {new: 0, updated: 0, same: 0, older: 0, superseded: rows.superseded, rejected: rows.rejected.length};
    const adding = [];
    for (const row of rows) {
      const known = current.get(row.fileId);
      if (!known) { counts.new += 1; adding.push(row); }
      else if (known.modified_time > row.modifiedTime) counts.older += 1;
      else if (known.modified_time === row.modifiedTime && known.location === row.location) counts.same += 1;
      else { counts.updated += 1; adding.push(row); }
    }
    // written: 実際に足した行の数（予行は 0）。同時に同じ文書を取り込んだ側に先を越された行は足さず、counts.lost に数える
    const written = input.dryRun ? 0 : await addGdriveDocuments(db, {orgId: identity.org_id, userId: identity.user_id, rows: adding});
    if (!input.dryRun) counts.lost = adding.length - written;
    return c.json({ok: true, dryRun: input.dryRun, counts, written, rejected: rows.rejected.slice(0, REJECTED_SHOWN)});
  });
}
