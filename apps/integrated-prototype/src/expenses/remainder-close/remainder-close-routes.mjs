// 締め（実費の確定の記録）の受け口（会社ルートの plans/2026-11-28-production-money-line.md の手順9。要件 docs/requirements/expenses/remainder-share.md の
// FR-EXP-REMAIN-018・030〜034・038・046）。
//   POST /api/expenses/projects/:projectId/remainder-closings   締めの記録を1つ足す（追記だけ）。本文に条件の版（terms）があれば、同じ batch で版も足す
//                                                                （お金の1枚の行き先のカードで直して「決める」。要件の要確認2 の (b)）
// 締めの記録・締められないわけ・画面が送り返す値は、お金の1枚の受け口（GET …/money の close）が返す（読める人は1枚と同じ）。
// 書けるのは管理者の人のログインだけ（AI の書き込みの許可の一覧に載せない。FR-EXP-REMAIN-034）。制作担当・権限の無い案件・別の組織の案件・無い案件は、
// 有無を見せず同じ 403。型「受託制作」でない案件は 409（DB も断る）。額はお金の1枚と同じ材料から remainder-amounts-model が出した値を写すだけで、ここで計算しない。
// 画面が見ていた材料（締めの番号・版の番号・残金・会社に残る額）と読み直した材料が違えば何も書かずに 409、締められないわけがあれば何も書かずに 409 と
// わけの一覧を返す。読んでから書くまでに実費の行・予算書の確定・条件の版・契約の版が変わったら、同じ batch の止め（transaction_guards とトリガー）で何も書かない
import {readProjectClassifications} from '../../planning/planning-store.mjs';
import {actualLinesUnchangedGuard, addRemainderClosing, ensureCloseMark, readCloseMark, remainderTermsStatements} from '../expenses-store.mjs';
import {buildProjectMoney} from '../project-money/project-money-model.mjs';
import {readProjectMoneySources} from '../project-money/project-money-routes.mjs';
import {prepareTermsVersion, termsLostRace} from '../remainder-terms/remainder-terms-routes.mjs';
import {ownShareOf} from '../remainder-terms/remainder-terms-model.mjs';
import {closeAccess, closingRecord, expectChanges, normalizeCloseInput} from './remainder-close-model.mjs';
import {dbErrorKind, isDbConflict, isGuardViolation, isUniqueViolation} from '../../data-platform/db-errors.mjs';

const FORBIDDEN = 'この案件の締めへの権限がありません';
const WRITE_FORBIDDEN = '締めるのは、管理者が人のログインで入ったときだけです';
const NOT_CONTRACT = '受託制作の案件ではありません（締めは型「受託制作」の案件だけに持ちます）';
const STALE_VIEW = '読んでいる間に、実費・予算書・条件・契約か締めの記録が変わりました。読み直してから決めてください';
const CANNOT_CLOSE = '締められません。知らせの所を直してから決めてください';
const NOT_WRITTEN = '締めの記録を書けませんでした（材料が記録の決まりに合いません）。読み直してから決めてください';
// 締めの番号の取り合いに負けた書き込み・締める時点の最新でない版を指す締め（DB のトリガー）。どちらも 409
const closingLostRace = (error) => (dbErrorKind(error) === 'raise' && error.message.includes('stale remainder closing'))
  || isUniqueViolation(error, 'remainder_closings');

export function registerRemainderCloseRoutes(app, {db, bad, body, permittedProjects}) {
  if (!app || !db || typeof bad !== 'function' || typeof body !== 'function' || typeof permittedProjects !== 'function') {
    throw new Error('remainder close routes require app, db, bad, body and permittedProjects');
  }

  app.post('/api/expenses/projects/:projectId/remainder-closings', async (c) => {
    const identity = c.get('identity');
    // 制作担当には案件を読む前に断る（有無を見せない。文は権限の無い案件と同じ）
    if (identity.role === 'production') return bad(c, FORBIDDEN, 403);
    const raw = c.req.param('projectId');
    const projectId = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(projectId) || projectId <= 0) return bad(c, '案件の番号を確かめてください', 400);
    const [project] = await readProjectClassifications(db, identity.org_id, [projectId]);
    const finance = (await permittedProjects(db, identity, true)).map((row) => Number(row.id));
    const access = closeAccess({role: identity.role, financeProject: Boolean(project) && finance.includes(projectId),
      authKind: identity.auth_kind ?? null, via: identity.via ?? null});
    if (!project || !access.read) return bad(c, FORBIDDEN, 403);
    // 書けるか（403）を、受託制作の案件か（409）より先に見る（書けない人に案件の型を見せない）
    if (!access.write) return bad(c, WRITE_FORBIDDEN, 403);
    if (project.project_type !== 'contract_production') return bad(c, NOT_CONTRACT, 409);

    const input = normalizeCloseInput(await body(c));
    if (!input.ok) return bad(c, '締めの本文を確かめてください', 400, {errors: input.errors});
    const sent = input.value;
    // 案件の止めの行を、ほかの材料より先に読む（読んだあとに材料が commit されれば止めの値が進み、締めの batch が断る。FR-EXP-REMAIN-032）
    let mark = await readCloseMark(db, identity.org_id, projectId);
    if (mark === null) {
      await ensureCloseMark(db, identity.org_id, projectId);
      mark = await readCloseMark(db, identity.org_id, projectId);
    }
    if (mark === null) return bad(c, STALE_VIEW, 409, {reason: 'mark'});
    // 「決める」と一緒に足す条件の版（行き先のカードで直した行・確かめ直した印）。条件の版の受け口と同じ確かめを通す
    const prepared = sent.terms ? await prepareTermsVersion(db, {orgId: identity.org_id, projectId, finance, raw: sent.terms}) : null;
    if (prepared?.error) return bad(c, prepared.error.message, prepared.error.status, prepared.error.details);

    // 版と確定の記録を別々に読むので、間に版が足されると食い違う。1回だけ読み直し、まだ合わなければ 409
    const sources = (await readProjectMoneySources(db, identity.org_id, projectId)) ?? (await readProjectMoneySources(db, identity.org_id, projectId));
    if (!sources) return bad(c, STALE_VIEW, 409);
    const terms = prepared ? prepared.draft : sources.termsVersion;
    const contract = sources.contract;
    const view = buildProjectMoney({...sources, contractProduction: true, ownShare: ownShareOf({terms, contract}), terms, contract});
    const close = view.close;
    // 画面が見ていた材料と同じか（版を一緒に足すときの条件の版の番号は、足す前の版の番号と比べる）
    const current = {...close.expect, termsVersionNo: prepared ? prepared.value.previousVersionNo : close.expect.termsVersionNo};
    const changed = [...(sent.previousClosingNo === close.latestNo ? [] : ['previousClosingNo']), ...expectChanges(sent, current)];
    if (changed.length) return bad(c, STALE_VIEW, 409, {changed});
    const problems = close.state === 'closed' ? [{kind: 'unchanged', closingNo: close.latestNo}] : close.problems;
    if (problems.length) return bad(c, CANNOT_CLOSE, 409, {problems});

    const record = closingRecord({view, terms, contract});
    const closingNo = close.latestNo + 1;
    const before = [
      ...(prepared ? remainderTermsStatements(identity.org_id, projectId, prepared.value,
        {createdBy: identity.user_id, legalForms: prepared.legalForms, legalFormSeqOf: prepared.legalFormSeqOf}) : []),
      actualLinesUnchangedGuard(identity.org_id, projectId, {lineCount: sources.lines.length, voidCount: sources.voids.length, checkCount: sources.checks.length}),
    ];
    try {
      await addRemainderClosing(db, identity.org_id, projectId, closingNo, record, {closedBy: identity.user_id, mark, before});
    } catch (error) {
      // 読んだあとの変化（止めの行・実費の止め・番号の取り合い・最新でない版）は読み直しの 409、ほかの DB の制約の違反も 500 にせず理由の語つきの 409。
      // 応答の dbError は種類・表・列の名前だけで、値と額は返さない（受け止め口を通らないのでログにも出ない）
      if (isGuardViolation(error)) return bad(c, STALE_VIEW, 409, {reason: 'changed'}, error);
      if (termsLostRace(error) || closingLostRace(error)) return bad(c, STALE_VIEW, 409, {reason: 'stale'}, error);
      if (isDbConflict(error)) return bad(c, NOT_WRITTEN, 409, {reason: dbErrorKind(error)}, error);
      throw error;
    }
    return c.json({ok: true, projectId, closingNo, termsVersionNo: record.termsVersionNo, termsAdded: Boolean(prepared)}, 201);
  });
}
