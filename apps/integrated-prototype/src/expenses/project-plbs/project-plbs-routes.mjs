// 案件の PL・BS の受け口（会社ルートの plans/2026-11-28-production-money-line.md の手順10。要件 docs/requirements/expenses/project-plbs.md の
// FR-EXP-PLBS-001〜015）。読むだけで、書き込みの受け口は持たない。
//   GET /api/expenses/projects/:projectId/plbs   案件の PL（いまの列と最新の締めの列）と BS（縦1列と説明のつかない差額）。型「受託制作」でない案件は applicable が false
// 材料はお金の1枚と同じ読み取り（project-money-routes の readProjectMoneySources）で読み、お金の1枚の純関数（buildProjectMoney）を通してから、
// 案件の PL・BS の純関数（project-plbs-model の projectPlBs）に渡す。額は保存しない（FR-EXP-PLBS-003）。BS のつなぐ材料のうち、渡した額は渡すの結びと
// 経費の出金から（計画の手順12。お金の1枚の hand.bs）渡し、案件の口座の現預金・未収・仮払・未払の実費は記録の形が入るまで渡さない（未接続。出金・入金の計画）。
// 読める人の判定はお金の1枚と同じ関数（project-money-routes の readMoneyAccess。管理者と、案件の財務の権限を持つ編集担当）。制作担当・権限の無い案件・
// 別の組織の案件・無い案件は、有無を見せず同じ 403（FR-EXP-PLBS-015）。材料の食い違いのログはお金の1枚の受け口が残す（ここでは残さない。docs/rules/logging.md）
import {buildProjectMoney} from '../project-money/project-money-model.mjs';
import {MONEY_STALE, readMoneyAccess, readProjectMoneySourcesSettled} from '../project-money/project-money-routes.mjs';
import {projectPlBs} from './project-plbs-model.mjs';

export function registerProjectPlBsRoutes(app, {db, bad, permittedProjects}) {
  if (!app || !db || typeof bad !== 'function' || typeof permittedProjects !== 'function') {
    throw new Error('project PL/BS routes require app, db, bad and permittedProjects');
  }

  app.get('/api/expenses/projects/:projectId/plbs', async (c) => {
    const identity = c.get('identity');
    // 読める人の判定と、読み直しの1回は、お金の1枚と同じ関数（project-money-routes の readMoneyAccess・readProjectMoneySourcesSettled）
    const gate = await readMoneyAccess({db, identity, raw: c.req.param('projectId'), permittedProjects});
    if (gate.error) return bad(c, gate.error, gate.status);
    const {projectId, project} = gate;
    const sources = await readProjectMoneySourcesSettled(db, identity.org_id, projectId);
    if (!sources) return bad(c, MONEY_STALE, 409);
    const contractProduction = project.project_type === 'contract_production';
    const money = buildProjectMoney({...sources, contractProduction, terms: sources.termsVersion});
    // 渡した額（計画の手順12）。いまの締めに渡すの結びが無ければ渡さない（未接続。0 を渡さない取り決め。FR-EXP-PLBS-013・019・021）
    const plbs = projectPlBs({money, terms: sources.termsVersion, connections: money.hand?.bs ? {handed: money.hand.bs} : {}});
    return c.json({ok: true, project: {id: projectId, code: project.code, title: project.title, contractProduction},
      budget: {state: money.budget.state, versionNo: money.budget.versionNo}, termsVersionNo: sources.termsVersion?.versionNo ?? null, ...plbs});
  });
}
