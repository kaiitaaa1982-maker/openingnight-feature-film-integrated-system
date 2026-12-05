// 置き場（R2）の状況（GET /api/source-documents/storage）と、同期の記録を足す受け口（POST /api/source-documents/sync-runs）。R2 には接続しない。
// 会社ルートの plans/2026-11-30-business-data-versions.md の手順4・5。要件 FR-CORE-DATA-085・086。
// 状況は DB の原本の記録だけから数える（R2 の一覧は読まない。brain の D-043）。同期の記録は代表の PC の同期が AI（サービストークン）の経路で足す
import {normalizeSyncRun, storageSummary, syncState} from './business-data-sync-model.mjs';
import {addBusinessDataSyncRun, readBusinessDataSyncRuns} from './business-data-sync-store.mjs';
import {readSourceStorageRows} from './source-documents-store.mjs';

export function registerBusinessDataStorageRoutes(app, {db, bad, businessDataRefusal = null, now = () => new Date()}) {
  app.get('/api/source-documents/storage', async (c) => {
    const identity = c.get('identity');
    if (!['admin', 'editor'].includes(identity.role)) return bad(c, '原本の一覧への権限がありません', 403);
    const [rows, runs] = await Promise.all([readSourceStorageRows(db, identity.org_id), readBusinessDataSyncRuns(db, identity.org_id, {limit: 24})]);
    return c.json({ok: true, sync: syncState(runs, now()), runs, ...storageSummary(rows)});
  });
  app.post('/api/source-documents/sync-runs', async (c) => {
    const identity = c.get('identity');
    if (identity.role !== 'admin') return bad(c, '同期の記録は管理者だけが足せます', 403);
    if (businessDataRefusal) return bad(c, businessDataRefusal, 403);
    let input;
    try { input = await c.req.json(); } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return bad(c, 'JSON本文を確認してください', 400);
    }
    const {run, errors} = normalizeSyncRun(input, now());
    if (errors.length) return bad(c, errors.map((e) => (e.field ? `${e.field}: ${e.message}` : e.message)).join('。'), 400, {errors});
    const id = await addBusinessDataSyncRun(db, {orgId: identity.org_id, userId: identity.user_id, run});
    return c.json({ok: true, id}, 201);
  });
}
