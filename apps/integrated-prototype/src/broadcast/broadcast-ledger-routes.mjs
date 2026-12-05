// 放送の売上とウィンドウ（作品×放送局）の一覧の受け口。読み取りだけ。
// GET /api/broadcast/ledger?from=YYYY-MM&to=YYYY-MM[&asOf=YYYY-MM-DD]（期間は12か月まで。状態の基準日の既定は日本時間の今日）
// 売上の金額を出すので、ほかの売上の帳票と同じく財務の権限（案件の財務権限）がある作品だけを出す。制作担当は 403。
// Excel は画面が同じ行から作る（帳票センターの出力。列と行は broadcast-ledger-model.mjs の ledgerSheet）。
import {readBroadcastLedgerSource, readOrgWorks} from './broadcast-ledger-store.mjs';
import {buildBroadcastLedger, normalizeLedgerQuery} from './broadcast-ledger-model.mjs';
import {todayJst} from '../sales-ops/partner-list-model.mjs';
import {isIsoDate} from './intervals.mjs';

export function registerBroadcastLedgerRoutes(app, {db, bad, permittedProjects}) {
  app.get('/api/broadcast/ledger', async (c) => {
    const i = c.get('identity');
    if (i.role === 'production') return bad(c, '放送の売上は財務担当の帳票です', 403);
    const projects = await permittedProjects(db, i, true);
    if (!projects.length) return bad(c, '帳票への財務権限がありません', 403);
    const query = normalizeLedgerQuery({from: c.req.query('from'), to: c.req.query('to')});
    if (query.error) return bad(c, query.error, 400);
    const asOf = c.req.query('asOf');
    if (asOf && !isIsoDate(asOf)) return bad(c, '基準日は 2026-05-31 の形で指定してください', 400);
    const ids = new Set(projects.map((p) => p.id));
    const works = (await readOrgWorks(db, i.org_id)).filter((w) => ids.has(w.project_id));
    const source = await readBroadcastLedgerSource(db, i.org_id);
    const today = asOf || todayJst();
    const result = buildBroadcastLedger({...source, works}, {...query.value, today});
    return c.json({ok: true, ...result, from: query.value.from, to: query.value.to, asOf: today,
      dataAsOf: {latestImportAt: source.latestImportAt, generatedAt: new Date().toISOString()}});
  });
}
