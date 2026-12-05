// 渡す（個人へ払う残金の取り分を、経費の行として今の出金予定・支払に乗せる）の受け口（会社ルートの plans/2026-11-28-production-money-line.md の手順12。
// 要件 docs/requirements/expenses/remainder-share.md の FR-EXP-REMAIN-018・034・047〜052）。
//   POST /api/expenses/projects/:projectId/remainder-payouts          最新の締めの記録の個人の行を1つ渡す（経費の行を1つ起こして結ぶ。同じ batch）
//   POST /api/expenses/projects/:projectId/remainder-payouts/cancel   出金の無い渡すを取り消す（結んだ経費の行を取消にする。結びの行は残す）
// 渡すの状態（渡す前・経費で整える・源泉 確定前・出金予定・一部・渡した・前の締めの差）は、お金の1枚の受け口（GET …/money の hand）が返す（読める人は1枚と同じ）。
// 書けるのは管理者の人のログインだけ（AI の書き込みの許可の一覧に載せない。FR-EXP-REMAIN-034）。制作担当・権限の無い案件・別の組織の案件・無い案件は、
// 有無を見せず同じ 403。型「受託制作」でない案件は 409。渡せない・取り消せないわけがあれば、何も書かずに 409 とわけの一覧（details.problems）を返す。
// 起こす経費の行は、税抜＝行の額・消費税 0円・作品なしで、請求書の日付・費用区分・税区分・源泉の区分は経費の側（経費集計シートの「整備」）で人が入れる
// （源泉と所得の区分は確かめるまで確定前。推測で埋めない）。実費の行には入れないので、実費の合計・残金・締めの材料は変わらない
import {readProjectClassifications} from '../../planning/planning-store.mjs';
import {addRemainderPayout, cancelRemainderPayout, ensureCloseMark, payoutExpenseBareGuard, readCloseMark, readNextExpenseId,
  readRemainderPayoutRecords} from '../expenses-store.mjs';
import {buildProjectMoney} from '../project-money/project-money-model.mjs';
import {readProjectMoneySourcesSettled} from '../project-money/project-money-routes.mjs';
import {expenseService} from '../../expense-sheet/expense-service.mjs';
import {expenseChangeGuard} from '../../expense-accounting/settlement-service.mjs';
import {cancelTarget, expenseFactsFromRows, normalizeCancelInput, normalizePayoutInput, payoutAccess, payoutExpense, payoutProblems,
  payoutsFromRows} from './remainder-payout-model.mjs';
import {dbErrorKind, isDbConflict, isGuardViolation, isUniqueViolation} from '../../data-platform/db-errors.mjs';

const FORBIDDEN = 'この案件の渡すへの権限がありません';
const WRITE_FORBIDDEN = '渡すのは、管理者が人のログインで入ったときだけです';
const NOT_CONTRACT = '受託制作の案件ではありません（渡すは型「受託制作」の案件だけに持ちます）';
const STALE_VIEW = '読んでいる間に、締め・材料か経費が変わりました。読み直してから渡してください';
const CANNOT_HAND = '渡せません。知らせの所を直してから渡してください';
const CANNOT_CANCEL = '取り消せません。知らせの所を確かめてください';
const NOT_WRITTEN = '渡すの記録を書けませんでした（記録の決まりに合いません）。読み直してください';
const CANCEL_REASON = '渡すの取消（お金の1枚）';
// 日本時間の日付（渡す日・取消の日。受け口だけが時刻を読む）
const todayJst = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
// DB のトリガーが断った渡す（連番の取り合い・最新でない締め・生きている渡す）は読み直しの 409
const PAYOUT_RAISES = Object.freeze(['remainder payout out of order', 'remainder payout needs the latest closing', 'remainder line already handed']);
const payoutLostRace = (error) => (dbErrorKind(error) === 'raise' && PAYOUT_RAISES.some((text) => error.message.includes(text)))
  || isUniqueViolation(error, ['remainder_payouts', 'expenses']);

export function registerRemainderPayoutRoutes(app, {db, bad, body, permittedProjects}) {
  if (!app || !db || typeof bad !== 'function' || typeof body !== 'function' || typeof permittedProjects !== 'function') {
    throw new Error('remainder payout routes require app, db, bad, body and permittedProjects');
  }

  // 読める人・書ける人・案件の型を確かめる（書けるか〈403〉を、受託制作の案件か〈409〉より先に見る。書けない人に案件の型を見せない）
  async function gate(c) {
    const identity = c.get('identity');
    if (identity.role === 'production') return {error: [FORBIDDEN, 403]};
    const raw = c.req.param('projectId');
    const projectId = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(projectId) || projectId <= 0) return {error: ['案件の番号を確かめてください', 400]};
    const [project] = await readProjectClassifications(db, identity.org_id, [projectId]);
    const finance = (await permittedProjects(db, identity, true)).map((row) => Number(row.id));
    const access = payoutAccess({role: identity.role, financeProject: Boolean(project) && finance.includes(projectId), authKind: identity.auth_kind ?? null,
      via: identity.via ?? null});
    if (!project || !access.read) return {error: [FORBIDDEN, 403]};
    if (!access.write) return {error: [WRITE_FORBIDDEN, 403]};
    if (project.project_type !== 'contract_production') return {error: [NOT_CONTRACT, 409]};
    return {identity, projectId};
  }

  app.post('/api/expenses/projects/:projectId/remainder-payouts', async (c) => {
    const checked = await gate(c);
    if (checked.error) return bad(c, ...checked.error);
    const {identity, projectId} = checked;
    const input = normalizePayoutInput(await body(c));
    if (!input.ok) return bad(c, '渡すの本文を確かめてください', 400, {errors: input.errors});
    // 案件の止めの行を、ほかの材料より先に読む（読んだあとに締めか材料が commit されれば止めの値が進み、渡すの batch が断る。締めと同じ。FR-EXP-REMAIN-052）
    let mark = await readCloseMark(db, identity.org_id, projectId);
    if (mark === null) {
      await ensureCloseMark(db, identity.org_id, projectId);
      mark = await readCloseMark(db, identity.org_id, projectId);
    }
    if (mark === null) return bad(c, STALE_VIEW, 409, {reason: 'mark'});
    const sources = await readProjectMoneySourcesSettled(db, identity.org_id, projectId);
    if (!sources) return bad(c, STALE_VIEW, 409);
    const view = buildProjectMoney({...sources, contractProduction: true, terms: sources.termsVersion});
    const problems = payoutProblems({hand: view.hand, input: input.value});
    if (problems.length) return bad(c, CANNOT_HAND, 409, {problems});
    const line = view.hand.lines.find((l) => l.lineSeq === input.value.lineSeq);
    const expense = payoutExpense({line, today: todayJst(), id: await readNextExpenseId(db)});
    try {
      await addRemainderPayout(db, identity.org_id, projectId, {closingNo: line.closingNo, lineSeq: line.lineSeq, payoutNo: line.nextPayoutNo, expense, mark,
        createdBy: identity.user_id});
    } catch (error) {
      // 読んだあとの変化（止めの行・連番と経費の ID の取り合い・最新でない締め・生きている渡す）は読み直しの 409、ほかの DB の制約の違反も 500 にせず理由の語つきの 409。
      // 応答の dbError は種類・表・列の名前だけで、値と額は返さない
      if (isGuardViolation(error)) return bad(c, STALE_VIEW, 409, {reason: 'changed'}, error);
      if (payoutLostRace(error)) return bad(c, STALE_VIEW, 409, {reason: 'stale'}, error);
      if (isDbConflict(error)) return bad(c, NOT_WRITTEN, 409, {reason: dbErrorKind(error)}, error);
      throw error;
    }
    return c.json({ok: true, projectId, closingNo: line.closingNo, lineSeq: line.lineSeq, payoutNo: line.nextPayoutNo, expenseId: expense.id}, 201);
  });

  app.post('/api/expenses/projects/:projectId/remainder-payouts/cancel', async (c) => {
    const checked = await gate(c);
    if (checked.error) return bad(c, ...checked.error);
    const {identity, projectId} = checked;
    const input = normalizeCancelInput(await body(c));
    if (!input.ok) return bad(c, '取消の本文を確かめてください', 400, {errors: input.errors});
    const records = await readRemainderPayoutRecords(db, identity.org_id, projectId);
    const facts = expenseFactsFromRows(records);
    const {problems, payout} = cancelTarget({payouts: payoutsFromRows(records.payouts), facts, input: input.value});
    if (problems.length) return bad(c, CANNOT_CANCEL, 409, {problems});
    const expenseId = payout.currentExpenseId;
    const voidedOn = todayJst();
    let guards;
    try {
      // 請求書を整えた経費は、経費の取消の受け口と同じ止め（決済の記録の数・会計の版の番号）を通す。整えていない経費は、整えられていないことを止めにする
      if (payout.detailed) {
        const service = expenseService({db, permittedProjects});
        const accountingVersionNo = facts.get(expenseId)?.accounting?.versionNo ?? 0;
        guards = [await expenseChangeGuard(service, identity, {voids: [{id: expenseId, on: voidedOn}]}),
          service.versionGuard(identity, 'expense_accounting_versions', 'expense_id', expenseId, accountingVersionNo)];
      } else guards = [payoutExpenseBareGuard(identity.org_id, expenseId)];
      await cancelRemainderPayout(db, identity.org_id, projectId, {closingNo: payout.closingNo, lineSeq: payout.lineSeq, payoutNo: payout.payoutNo, expenseId,
        voidedOn, reason: CANCEL_REASON, guards, createdBy: identity.user_id});
    } catch (error) {
      // 経費の側の確かめ（決済の記録との食い違い）は、その文と番号で返す
      if (Number.isInteger(error?.status) && error.status >= 400 && error.status < 500 && !error.dbError) return bad(c, error.message, error.status);
      if (isGuardViolation(error)) return bad(c, STALE_VIEW, 409, {reason: 'changed'}, error);
      if (isDbConflict(error)) return bad(c, CANNOT_CANCEL, 409, {reason: dbErrorKind(error)}, error);
      throw error;
    }
    return c.json({ok: true, projectId, closingNo: payout.closingNo, lineSeq: payout.lineSeq, payoutNo: payout.payoutNo, expenseId}, 201);
  });
}
