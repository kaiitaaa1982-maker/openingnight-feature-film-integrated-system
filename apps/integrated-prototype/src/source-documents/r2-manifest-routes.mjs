// 管理者が本文で渡した R2 目録を、共通の原本の表へ登録する。R2 自体には接続しない。
// businessDataRefusal（Worker がデモの組織の要求に渡す断る文。business-data-bucket.mjs）があれば、事前確認も含めて何も読まず 403（FR-CORE-DATA-068）。
import {parseManifest, kindForKey, fileNameForKey, receivedOnForUpload, countManifestMoves} from './r2-manifest.mjs';
import {findSourceDocumentsBySha256, registerSourceDocument, recordSourceDocumentMove} from './source-documents-store.mjs';
import {D1_MAX_STATEMENTS} from '../d1-limits.mjs';

// 200行。競合時の登録＋再照会で1行2文を使っても400文。移動は1行1文。
// 残り100文には現在の場所を含む一括照会（3文）と認証などを含める。
const RESERVED_STATEMENTS = 100;
export const MAX_R2_MANIFEST_ROWS = (D1_MAX_STATEMENTS - RESERVED_STATEMENTS) / 2;
// 目録の文字数の上限。1行は キー（current/ からの場所。500字まで、ふつう300字まで）・大きさ（16字まで）・SHA-256（64字）・上げた日時（約30字）で約410字なので、
// 余裕を見て1行640字 × 200行 = 128,000字（Google の文書の一覧と同じ1行の目安。gdrive-index-model.mjs）。超える本文は読まずに 413
export const MAX_R2_MANIFEST_CHARS = MAX_R2_MANIFEST_ROWS * 640;
export const REJECTED_SHOWN = 50;

export function registerR2ManifestRoutes(app, {db, bad, businessDataRefusal = null}) {
  app.post('/api/source-documents/import-r2-manifest', async (c) => {
    const identity = c.get('identity');
    if (identity.role !== 'admin') return bad(c, 'R2 の目録は管理者だけが取り込めます', 403);
    if (businessDataRefusal) return bad(c, businessDataRefusal, 403);
    let input;
    // 読めない JSON の誤り（SyntaxError）は bad に渡さない。誤りの文は本文の断片を含み、DB の誤りの見分け（dbErrorBody）がその文を読んで応答に載せうる
    try { input = await c.req.json(); } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return bad(c, 'JSON本文を確認してください', 400);
    }
    if (!input || typeof input.manifest !== 'string' || typeof input.dryRun !== 'boolean') {
      return bad(c, 'manifest に TSV の文字列、dryRun に真偽値を入れてください', 400);
    }
    if (input.manifest.length > MAX_R2_MANIFEST_CHARS) return bad(c, `目録は${MAX_R2_MANIFEST_CHARS.toLocaleString('en-US')}字ずつに分けて送ってください`, 413, {maxChars: MAX_R2_MANIFEST_CHARS});
    const rows = parseManifest(input.manifest);
    if (rows.length > MAX_R2_MANIFEST_ROWS) {
      return bad(c, `有効行は${MAX_R2_MANIFEST_ROWS}行ずつに分けて送ってください`, 413,
        {maxRows: MAX_R2_MANIFEST_ROWS, validRows: rows.length});
    }
    const counts = {new: 0, duplicate: 0, moved: 0, rejected: rows.rejected.length};
    const existing = await findSourceDocumentsBySha256(db, identity.org_id, rows.map((row) => row.sha256));
    // AI（サービストークン）の経路は新しい原本の登録だけ。既にある原本の場所を動かす行を含む本取り込みは、何も書かずに全体を断る
    // （一部だけ入れると、取り込みが済んだように見えて移動が黙って残る。予行は書かないので通す。FR-CORE-DATA-067）
    if (c.get('aiCaller') && !input.dryRun) {
      const moves = countManifestMoves(rows, existing);
      if (moves) return bad(c, `AI のトークンでは、既にある原本の場所の移動（${moves}件）を含む目録を取り込めません。予行（dryRun）で移動を確かめ、人が取り込んでください`, 403, {moved: moves});
    }
    const seen = new Map(existing.map((row) => [row.sha256, row]));
    const manifestKeys = new Set(rows.map((row) => row.key));
    for (const row of rows) {
      const document = seen.get(row.sha256);
      if (document?.storage === 'external' && document.external_location !== row.key && !manifestKeys.has(document.external_location)) {
        const moved = input.dryRun || (await recordSourceDocumentMove(db, {
          orgId: identity.org_id, userId: identity.user_id, documentId: document.id, toLocation: row.key,
        })).moved;
        // dryRunでも現在地を進め、同じ要求の残りのコピーを移動に数えない。
        document.external_location = row.key;
        counts[moved ? 'moved' : 'duplicate'] += 1;
        continue;
      }
      let duplicate = seen.has(row.sha256);
      if (!input.dryRun && !duplicate) {
        ({duplicate} = await registerSourceDocument(db, {
          orgId: identity.org_id, userId: identity.user_id,
          kind: kindForKey(row.key), fileName: fileNameForKey(row.key), receivedOn: receivedOnForUpload(row.uploadedAt),
          external: {location: row.key, byteLength: row.byteLength, sha256: row.sha256},
        }, {skipDuplicateLookup: true}));
      }
      if (!seen.has(row.sha256)) seen.set(row.sha256, {storage: 'external', external_location: row.key});
      counts[duplicate ? 'duplicate' : 'new'] += 1;
    }
    // 断った行は先頭の REJECTED_SHOWN 件だけ返す（総数は counts.rejected）
    return c.json({ok: true, counts, rejected: rows.rejected.slice(0, REJECTED_SHOWN)});
  });
}
