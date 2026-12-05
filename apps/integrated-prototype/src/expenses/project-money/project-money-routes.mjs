// 案件の「お金」の1枚の受け口（会社ルートの plans/2026-11-28-production-money-line.md の手順3。要件 docs/requirements/expenses/production-cost.md の
// FR-EXP-PCOST-054〜060）。読むだけで、書き込みの受け口は持たない。
//   GET /api/expenses/projects/:projectId/money   予算書の版・案件の全作品の実費の行・残金・5段の鎖・止まっている段・取り分の条件の版の要約・
//                                                   取り分の額（型「受託制作」の案件だけ。行き先ごとの額・会社に残る額・超過のときの負担。手順8）・
//                                                   締めの記録と締められないわけ（close。手順9。書けるかは canClose）・渡すの状態（hand。手順12。
//                                                   書けるかは canHand）
// 残金から引く自社の取り分は、取り分の条件の版（手順7。経費の store の readRemainderTermsRecords）と受託制作の契約の最新の版（企画の store）から
// remainder-terms-model の ownShareOf が決める（FR-EXP-REMAIN-019・020）。取り分の額は同じ材料から remainder-amounts-model が読むたびに出し、
// 保存しない（FR-EXP-REMAIN-021）。
// 読める人は実費の受け口と同じ（actualLinesAccess。管理者と、案件の財務の権限を持つ編集担当）。制作担当・権限の無い案件・別の組織の案件は、
// 有無を見せず同じ 403 にする。予算書の表は企画の store（budget-store.mjs）、実費の行は経費の store から読む（docs/rules/architecture.md の「ほかの領域の表」）
import {readBudgetFixes, readBudgetLines, readBudgetVersions, readProjectWorks} from '../../planning/budget/budget-store.mjs';
import {readLatestContractVersions, readProjectClassifications} from '../../planning/planning-store.mjs';
import {readPartnerNames, readProjectActualLineRecords, readRemainderClosingRecords, readRemainderPayoutRecords, readRemainderTermsRecords, readWorkOptions}
  from '../expenses-store.mjs';
import {actualLinesAccess} from '../production-actual/actual-lines-model.mjs';
import {closeAccess} from '../remainder-close/remainder-close-model.mjs';
import {buildProjectMoney} from './project-money-model.mjs';
import {budgetTargetOf, closingPartnerIds, contractSummaryOf, latestTermsPartnerIds, projectMoneySources} from './money-sources-model.mjs';
import {amountsIssueLine} from './remainder-amounts-model.mjs';

export const MONEY_FORBIDDEN = 'この案件のお金への権限がありません';
export const MONEY_STALE = '読んでいる間に予算書の版が変わりました。読み直してください';

// 案件のお金（お金の1枚・案件の PL・BS）を読めるか。2つの受け口が同じこの判定を使う（FR-EXP-PCOST-060・FR-EXP-PLBS-015）。
// 制作担当には案件を読む前に断る（有無を見せない。文は権限の無い案件と同じ）。番号の形が違えば 400。案件の型を読み、財務の権限のある案件
// （permittedProjects の財務の側）と照らして、読める人（actualLinesAccess。管理者と、案件の財務の権限を持つ編集担当）でなければ、
// 無い案件・別の組織の案件と同じ 403。返り値は {error, status} か {projectId, project, finance}（finance は財務の権限のある案件の ID）
export async function readMoneyAccess({db, identity, raw, permittedProjects}) {
  if (identity.role === 'production') return {error: MONEY_FORBIDDEN, status: 403};
  const projectId = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(projectId) || projectId <= 0) return {error: '案件の番号を確かめてください', status: 400};
  const [project] = await readProjectClassifications(db, identity.org_id, [projectId]);
  const finance = (await permittedProjects(db, identity, true)).map((row) => Number(row.id));
  const access = actualLinesAccess({role: identity.role, financeProject: Boolean(project) && finance.includes(projectId), via: identity.via ?? null});
  if (!project || !access.read) return {error: MONEY_FORBIDDEN, status: 403};
  return {projectId, project, finance};
}

// 予算書の版と確定の記録を別々に読むので、間に版が足されると食い違う。1回だけ読み直し、まだ合わなければ null（受け口は 409。500 にしない）
export async function readProjectMoneySourcesSettled(db, orgId, projectId) {
  return (await readProjectMoneySources(db, orgId, projectId)) ?? (await readProjectMoneySources(db, orgId, projectId));
}

// 受託制作の契約の最新の版の率と受託費（＝制作委託費。無ければ null）と、版が揃っているか（節目の欠けた版・同じ番号が2つの表に並んだ版は complete が false）
export async function readLatestContract(db, orgId, projectId) {
  const [row] = await readLatestContractVersions(db, orgId, [projectId]);
  return contractSummaryOf(row ?? null);
}

// 予算書の版・確定の記録・作品・実費の行・条件の版・契約の版・締めの記録・渡すの結びと経費の事実（計画の手順12）を読み、残金に使う版の行と、
// いまの条件の版と締めの記録の受け取り手の取引先の名前も読む。
// 組み立ては純関数（money-sources-model の budgetTargetOf・projectMoneySources。会社の受託の段がまとめて読むときも同じ関数を通す）。
// 確定の記録が指す版が版の一覧に無い（読んだ間に版が足された）ときは null。取り分の条件の受け口（remainder-terms-routes.mjs）も、
// 超過かを見るのに同じ読み取りを使う（null なら1回だけ読み直す）
export async function readProjectMoneySources(db, orgId, projectId) {
  const [versionRows, fixRows, works, actual, termsRecords, contractRows, closingRecords, payoutRecords] = await Promise.all([readBudgetVersions(db, orgId, projectId),
    readBudgetFixes(db, orgId, projectId), readProjectWorks(db, orgId, projectId), readProjectActualLineRecords(db, orgId, projectId),
    readRemainderTermsRecords(db, orgId, projectId), readLatestContractVersions(db, orgId, [projectId]), readRemainderClosingRecords(db, orgId, projectId),
    readRemainderPayoutRecords(db, orgId, projectId)]);
  const budget = budgetTargetOf({versionRows, fixRows});
  if (budget.stale) return null;
  const budgetLineRows = budget.targetVersion ? await readBudgetLines(db, orgId, budget.targetVersion.id) : [];
  const partnerIds = [...new Set([...latestTermsPartnerIds(termsRecords), ...closingPartnerIds(closingRecords)])];
  const partnerNames = new Map((await readPartnerNames(db, orgId, partnerIds)).map((p) => [Number(p.id), p.name]));
  return projectMoneySources({budget, budgetLineRows, works, actual, termsRecords, contractRow: contractRows[0] ?? null, closingRecords, partnerNames, payoutRecords});
}

export function registerProjectMoneyRoutes(app, {db, bad, permittedProjects}) {
  if (!app || !db || typeof bad !== 'function' || typeof permittedProjects !== 'function') {
    throw new Error('project money routes require app, db, bad and permittedProjects');
  }

  app.get('/api/expenses/projects/:projectId/money', async (c) => {
    const identity = c.get('identity');
    const gate = await readMoneyAccess({db, identity, raw: c.req.param('projectId'), permittedProjects});
    if (gate.error) return bad(c, gate.error, gate.status);
    const {projectId, project, finance} = gate;
    const sources = await readProjectMoneySourcesSettled(db, identity.org_id, projectId);
    if (!sources) return bad(c, MONEY_STALE, 409);
    const contractProduction = project.project_type === 'contract_production';
    const view = buildProjectMoney({...sources, contractProduction, terms: sources.termsVersion});
    // 材料の食い違いで会社に残る額・負担・行き先の額を出せなかったときは、1枚ごと 500 にせず、その節だけを「出せない」で返し、
    // 理由の語と組織・案件の ID だけをログに残す（金額・割合・名前は残さない。docs/rules/logging.md）
    const issue = amountsIssueLine(view.amounts, {orgId: identity.org_id, projectId});
    if (issue) console.error(issue);
    // プールの送り先の作品の名前は、条件の画面が選ぶ一覧と同じ、財務の権限のある案件の作品だけ（ほかの作品は名前を出さない）
    const poolWorkIds = new Set((view.amounts?.destinations ?? []).map((d) => d.poolWorkId).filter((id) => id !== null));
    const poolWorks = poolWorkIds.size ? (await readWorkOptions(db, identity.org_id, finance)).filter((w) => poolWorkIds.has(Number(w.id)))
      .map((w) => ({id: Number(w.id), title: w.title})) : [];
    // 締める（「決める」）を押せるか。書けるのは管理者の人のログインだけ（FR-EXP-REMAIN-034。押せない人には出さない）
    const canClose = contractProduction && closeAccess({role: identity.role, financeProject: finance.includes(projectId), authKind: identity.auth_kind ?? null,
      via: identity.via ?? null}).write;
    // 渡す（経費の行を起こして結ぶ）・取り消すも、締めと同じ人だけ（FR-EXP-REMAIN-034。計画の手順12）
    return c.json({ok: true, project: {id: projectId, code: project.code, title: project.title, contractProduction}, works: sources.works, poolWorks,
      terms: sources.terms, canClose, canHand: canClose, ...view});
  });
}
