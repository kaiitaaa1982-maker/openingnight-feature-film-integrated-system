// ロイヤリティの条件版の下書き（2回の読み）と人の判定の受け口（会社ルートの plans/2026-11-23-deal-terms-language.md の「段 B1 の作り」。
// 要件 docs/requirements/settlement/royalty-deal.md の FR-SETL-DEAL-017〜023。移行 20261127T0900_royalty_term_drafts）。
//   POST /api/royalty/agreements/:id/term-drafts     2回の読み {first: {model, deal}, second: {model, deal}, sourceDocumentId?} を突き合わせて下書きを足す。
//                                                    どちらかの条件書に誤りがあれば何も書かずに 422。AI のサービストークンも呼べる（src/auth/ai-allowlist-model.mjs）
//                                                    同じモデル・同じ中身の2つの条件書・契約の作品か企画に結び付いていない原本は 400。突き合わせの JSON が 96KB を超えれば 413
//   GET  /api/royalty/term-drafts?state=&agreementId=  下書きの一覧（state の既定は判定待ち pending。all・approved・returned）
//   GET  /api/royalty/term-drafts/:draftId           下書き1件（2つの読みの原文・一致した値・割れた欄・人が見るもの・判定）
//   POST /api/royalty/term-drafts/:draftId/approve   承認。人のログインだけ。割れた欄・読めなかった欄を人が埋め、条件版を足す処理と判定と audit を1回で書く
//   POST /api/royalty/term-drafts/:draftId/return    差し戻し。人のログインだけ。理由が要る
//   POST /api/royalty/term-drafts/:draftId/preview   承認の画面の予行（段 B2。FR-SETL-DEAL-026）。本文は承認と同じ {values, reason?, unsupportedHandled?}。
//                                                    承認と同じ読み取りと確かめで人の値を当て、条件書の予行と同じ計算で額を返す。何も書かない（版も判定も audit も足さない）。
//                                                    人のログインだけ（AI の許可の一覧に載せない。AI は条件書の予行 …/terms/preview を使う）
// 権限は条件版を足す受け口・予行と同じ（制作担当は 403、契約の作品の財務権限が要る。別の組織の契約・下書きは 404）。registerRoyaltyRoutes が部品を渡す。
// 承認・差し戻しは、サービストークンと人のログインの印（auth_kind: person）の無い要求を、役割が管理者でも 403 にする（代表 2026-11-25 Q3「承認は人のログインだけ」）
import {
  normalizeDraftInput, checkDraftReads, normalizeApproveInput, normalizeReturnInput, planApproval, planDraftPreview, pendingFields, draftState, viaOf, draftJsonColumns,
  sourceContentPath, DRAFT_STATES, DRAFT_JSON_MAX_BYTES,
} from './royalty-term-draft-model.mjs';
import {nextDraftId, nextDecisionId, insertDraft, listDrafts, getDraft, approveDraft, returnDraft, DRAFT_LIST_LIMIT} from './royalty-term-draft-store.mjs';
import {financeWorkIds} from './royalty-data.mjs';
import {getSourceDocument} from '../source-documents/source-documents-store.mjs';
import {isPlacedInWork} from '../preprod/vault-store.mjs';
import {readDocumentForProject} from '../planning/kikaku/kikaku-store.mjs';
import {isPersonIdentity} from '../planning/budget/budget-read-routes.mjs';
import {isUniqueViolation} from '../data-platform/db-errors.mjs';
import {ROYALTY_DEAL_LANGUAGE_ID} from './royalty-deal-language.mjs';
import {DEAL_PREVIEW_MAX_BYTES, DEAL_PREVIEW_FAILED, previewAmounts} from './royalty-deal-routes.mjs';
import {proposedTerm} from './royalty-deal-preview-model.mjs';

// 本文の上限。条件書2つ（予行の1つの上限 64KB の2倍）
export const DRAFT_MAX_BYTES = 128 * 1024;
// 条件書1つの上限（予行の本文の上限と同じ。下書きの表の原文の列の CHECK もこの大きさ）と、判定の本文の上限
export const DEAL_MAX_BYTES = DEAL_PREVIEW_MAX_BYTES;
export const DECISION_MAX_BYTES = 64 * 1024;
export const NOT_PERSON = '条件版の下書きの承認・差し戻しは、人のログインだけが行えます（AI のトークンでは行えません）';
export const PREVIEW_NOT_PERSON = '承認の画面の予行は、人のログインだけが行えます（AI は条件書の予行 POST /api/royalty/agreements/:id/terms/preview を使ってください）';
const PREVIEW_INVALID = '予行できません。errors を直してから送ってください';
export const DECIDED = 'この下書きは判定済みです（承認・差し戻しは1回だけ）。直すときは新しい下書きを足してください';
const DRAFT_NOT_FOUND = '条件版の下書きが見つかりません';
const READS_INVALID = '条件書に誤りがあるので、下書きを足しませんでした。problems を直して、2回とも確かめるが通ってから送ってください';
const APPROVE_INVALID = '承認できません。errors を直してから送ってください';
const APPROVE_MUST_RETURN = '承認できません。2回の読みで一致した欄に誤りがあり、承認では直せません。差し戻して（returnPath）、読み直した下書きを足してください';
export const SOURCE_NOT_LINKED = '契約書の原本は、この契約の作品の保管庫（プリプロ）か、契約の企画の原本に置いたものから選んでください';

const positiveId = (value) => (/^\d+$/.test(String(value ?? '')) && Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null);
const parse = (text, fallback) => (text == null ? fallback : JSON.parse(text));

function draftView(row, {full = false} = {}) {
  const split = parse(row.split_json, []);
  const needsPerson = parse(row.needs_person_json, {unread: [], unsupported: []});
  const agreed = parse(row.agreed_json, {});
  const decision = row.decision_id ? {
    id: Number(row.decision_id), decision: row.decision, reason: row.decision_reason ?? null, filled: parse(row.filled_json, null),
    unsupportedHandled: Number(row.unsupported_handled) === 1, termVersionId: row.term_version_id == null ? null : Number(row.term_version_id), decidedAt: row.decided_at,
    decidedBy: row.decided_by == null ? null : Number(row.decided_by), decidedByName: row.decided_by_name ?? null,
  } : null;
  const view = {
    id: Number(row.id), agreementId: Number(row.agreement_id), format: ROYALTY_DEAL_LANGUAGE_ID, state: draftState(decision),
    models: {first: row.first_model, second: row.second_model}, sourceDocumentId: row.source_document_id == null ? null : Number(row.source_document_id),
    createdBy: Number(row.created_by), createdVia: row.created_via, createdAt: row.created_at,
    agreed, split, needsPerson, pending: pendingFields(split, needsPerson),
    counts: {agreed: Object.keys(agreed).length, split: split.length, unread: needsPerson.unread.length, unsupported: needsPerson.unsupported.length},
    decision,
  };
  if (row.agreement_code !== undefined) view.agreement = {code: row.agreement_code, title: row.agreement_title, holderName: row.holder_name ?? null};
  if (full) view.reads = {first: {model: row.first_model, deal: parse(row.first_deal_json, null)}, second: {model: row.second_model, deal: parse(row.second_deal_json, null)}};
  return view;
}

export function registerRoyaltyTermDraftRoutes(app, {db, ctx, handle, agreementFor, fail, termStatements, nextId, batchLimit}) {
  const tooLarge = () => fail(`2回の読みの本文は ${DRAFT_MAX_BYTES / 1024}KB までです。契約1つの条件書を2つだけ送ってください`, 413);
  const personOnly = (i, message = NOT_PERSON) => { if (!isPersonIdentity(i)) throw fail(message, 403); };

  // 原本がこの契約の作品の保管庫（preprod_document_placements）か、契約の案件の企画の原本（planning_documents・planning_materials）に結び付いているか。
  // 原本の置き場・保管庫・企画の「開く」と同じく、結び付きの表で見る（組織にあるだけでは足りない）
  async function contractDocument(i, agreement, documentId) {
    if (!(await getSourceDocument(db, i.org_id, documentId))) return false;
    if (await isPlacedInWork(db, i.org_id, agreement.workId, documentId)) return true;
    return Boolean(await readDocumentForProject(db, i.org_id, agreement.projectId, documentId));
  }
  // 下書きを読み、契約の財務権限を確かめる（別の組織・無い下書きは 404）
  async function draftFor(i, raw) {
    const id = positiveId(raw);
    if (!id) throw fail(DRAFT_NOT_FOUND, 404);
    const row = await getDraft(db, i.org_id, id);
    if (!row) throw fail(DRAFT_NOT_FOUND, 404);
    const {agreement} = await agreementFor(i, row.agreement_id);
    return {row, agreement};
  }
  // 判定を書く batch が断られたとき: 同時にほかの判定が入っていれば 409（判定済み）、ほかは投げ直す（handle が DB の文から 409 にする）
  async function decisionConflict(i, row, error) {
    if (isUniqueViolation(error, 'royalty_term_draft_decisions') && (await getDraft(db, i.org_id, Number(row.id)))?.decision_id) return fail(DECIDED, 409);
    return error;
  }
  // 判定の本文を読む（知らない欄は 400。JSON でなければ本文を返さずに 400）
  async function decisionBody(c, normalize) {
    let raw;
    if (Number(c.req.header('content-length')) > DECISION_MAX_BYTES) throw fail(`判定の本文は ${DECISION_MAX_BYTES / 1024}KB までです`, 413);
    const text = await c.req.text();
    if (new TextEncoder().encode(text).byteLength > DECISION_MAX_BYTES) throw fail(`判定の本文は ${DECISION_MAX_BYTES / 1024}KB までです`, 413);
    try { raw = JSON.parse(text); } catch { throw fail('本文が JSON として読めません。JSON のオブジェクト（{…}）で送ってください', 400); }
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw fail('本文は JSON のオブジェクト（{…}）で送ってください（例 {"reason": "覚書"}）', 400);
    const read = normalize(raw);
    if (read.unknown.length) throw fail(read.unknown.map((e) => `${e.field}: ${e.message}`).join(' ／ '), 400, {errors: read.unknown});
    return read;
  }

  app.post('/api/royalty/agreements/:id/term-drafts', handle(async (c, i) => {
    if (Number(c.req.header('content-length')) > DRAFT_MAX_BYTES) throw tooLarge();
    const {agreement} = await agreementFor(i, c.req.param('id'));
    const text = await c.req.text();
    if (new TextEncoder().encode(text).byteLength > DRAFT_MAX_BYTES) throw tooLarge();
    let raw;
    try { raw = JSON.parse(text); } catch { throw fail(`本文が JSON として読めません。{first: {model, deal}, second: {model, deal}} の形で、条件書（${ROYALTY_DEAL_LANGUAGE_ID}）を2つ送ってください`, 400); }
    const input = normalizeDraftInput(raw);
    if (!input.ok) throw fail(input.errors.map((e) => e.message).join(' ／ '), 400, {errors: input.errors});
    const {first, second, sourceDocumentId} = input.value;
    for (const read of [first, second]) {
      if (new TextEncoder().encode(JSON.stringify(read.deal)).byteLength > DEAL_MAX_BYTES) throw fail(`条件書は1つ ${DEAL_MAX_BYTES / 1024}KB までです。契約1つの条件だけを書いてください`, 413);
    }
    if (sourceDocumentId !== null && !(await contractDocument(i, agreement, sourceDocumentId))) {
      throw fail(SOURCE_NOT_LINKED, 400, {errors: [{field: 'sourceDocumentId', message: SOURCE_NOT_LINKED}]});
    }
    const checked = checkDraftReads({agreement, first, second});
    if (!checked.ok) return c.json({ok: false, error: READS_INVALID, wrote: false, problems: checked.problems, truncated: checked.truncated}, 422);
    const {reconciled} = checked;
    const json = draftJsonColumns(reconciled);
    if (json.oversize.length) {
      throw fail(`割れた欄・人が見るもの（書けない条件 ${reconciled.needsPerson.unsupported.length} 件・読めない欄 ${reconciled.needsPerson.unread.length} 件）が多く、1つの下書きに入る大きさ（${DRAFT_JSON_MAX_BYTES / 1024}KB）を超えます。`
        + '書けない条件は契約書の条ごとに1件にまとめ、要約を短くして読み直してください', 413, {oversize: json.oversize});
    }
    const id = await nextDraftId(db);
    try {
      await insertDraft(db, {id, orgId: i.org_id, agreementId: agreement.id, userId: i.user_id, via: viaOf(i), first, second, reconciled, sourceDocumentId,
        auditDetail: {agreementId: agreement.id, models: [first.model, second.model], agreed: Object.keys(reconciled.agreed).length, split: reconciled.split.length,
          unread: reconciled.needsPerson.unread.length, unsupported: reconciled.needsPerson.unsupported.length, sourceDocumentId, via: viaOf(i)}});
    } catch (error) {
      if (isUniqueViolation(error, 'royalty_term_drafts')) throw fail('同時に下書きが足されました。もう一度送ってください', 409);
      throw error;
    }
    return c.json({ok: true, wrote: true, draft: draftView(await getDraft(db, i.org_id, id))}, 201);
  }));

  app.get('/api/royalty/term-drafts', handle(async (c, i) => {
    const state = c.req.query('state') || 'pending';
    if (state !== 'all' && !DRAFT_STATES.includes(state)) throw fail(`state は ${[...DRAFT_STATES, 'all'].join('・')} のどれかです`);
    const rawAgreement = c.req.query('agreementId');
    const agreementId = rawAgreement ? positiveId(rawAgreement) : null;
    if (rawAgreement && !agreementId) throw fail('契約の指定を読み取れません');
    const works = await financeWorkIds(db, i, ctx);
    const {rows, more} = await listDrafts(db, i.org_id, {workIds: works, state, agreementId});
    const drafts = rows.map((row) => draftView(row));
    return c.json({ok: true, state, drafts, count: drafts.length, limit: DRAFT_LIST_LIMIT, more});
  }));

  // 下書きに結んだ契約書の原本（見る画面で開く先と、名前・大きさ・種類）。結んでいない・組織に無ければ null
  async function sourceOf(i, agreement, documentId) {
    if (documentId == null) return null;
    const document = await getSourceDocument(db, i.org_id, documentId);
    if (!document) return null;
    const external = document.storage === 'external';
    const inVault = await isPlacedInWork(db, i.org_id, agreement.workId, documentId);
    const inPlanning = !inVault || external ? Boolean(await readDocumentForProject(db, i.org_id, agreement.projectId, documentId)) : false;
    return {id: document.id, fileName: document.file_name, byteLength: document.byte_length, mediaType: document.media_type ?? null, external,
      contentPath: sourceContentPath({documentId: document.id, workId: agreement.workId, projectId: agreement.projectId, inVault, inPlanning, external})};
  }

  app.get('/api/royalty/term-drafts/:draftId', handle(async (c, i) => {
    const {row, agreement} = await draftFor(i, c.req.param('draftId'));
    const latest = agreement.terms.at(-1) ?? null;
    const draft = draftView(row, {full: true});
    // 承認で足した版の番号（判定の行は版の ID を持つ）
    if (draft.decision?.termVersionId != null) draft.decision.versionNo = agreement.terms.find((term) => Number(term.id) === draft.decision.termVersionId)?.versionNo ?? null;
    return c.json({ok: true, draft, source: await sourceOf(i, agreement, draft.sourceDocumentId),
      agreement: {id: agreement.id, code: agreement.code, title: agreement.title, workTitle: agreement.workTitle, holderName: agreement.holderName, category: agreement.category},
      order: {previousVersionNo: latest?.versionNo ?? null, previousEffectiveFrom: latest?.effectiveFrom ?? null, reasonRequired: Boolean(latest)}});
  }));

  app.post('/api/royalty/term-drafts/:draftId/preview', handle(async (c, i) => {
    personOnly(i, PREVIEW_NOT_PERSON);
    const input = await decisionBody(c, normalizeApproveInput);
    const {row, agreement} = await draftFor(i, c.req.param('draftId'));
    if (row.decision_id) throw fail(DECIDED, 409);
    if (input.errors.length) throw fail(PREVIEW_INVALID, 422, {errors: input.errors});
    const view = draftView(row);
    const plan = planDraftPreview({draft: view, input: input.value, terms: agreement.terms});
    if (plan.errors.length) {
      throw fail(plan.mustReturn ? APPROVE_MUST_RETURN : PREVIEW_INVALID, 422,
        {errors: plan.errors, mustReturn: plan.mustReturn, returnPath: plan.mustReturn ? `/api/royalty/term-drafts/${view.id}/return` : null});
    }
    try {
      const preview = await previewAmounts({db, ctx, i, agreement, term: proposedTerm(plan.value, agreement.terms), unsupportedCount: view.counts.unsupported});
      return c.json({ok: true, draftId: view.id, wrote: false, input: plan.value, preview});
    } catch (error) {
      if (error?.status) throw error;
      throw fail(DEAL_PREVIEW_FAILED, 422);
    }
  }));

  app.post('/api/royalty/term-drafts/:draftId/approve', handle(async (c, i) => {
    personOnly(i);
    const input = await decisionBody(c, normalizeApproveInput);
    const {row, agreement} = await draftFor(i, c.req.param('draftId'));
    if (row.decision_id) throw fail(DECIDED, 409);
    if (input.errors.length) throw fail(APPROVE_INVALID, 422, {errors: input.errors});
    const view = draftView(row);
    const plan = planApproval({draft: view, input: input.value, terms: agreement.terms});
    if (plan.errors.length) {
      // 誤りが2回の読みで一致した欄にあるときは、承認では直せないので差し戻しの道を返す
      throw fail(plan.mustReturn ? APPROVE_MUST_RETURN : APPROVE_INVALID, 422,
        {errors: plan.errors, mustReturn: plan.mustReturn, returnPath: plan.mustReturn ? `/api/royalty/term-drafts/${view.id}/return` : null});
    }
    const termId = await nextId('royalty_term_versions');
    const statements = termStatements(i, agreement.id, termId, plan.value);
    if (statements.length + 3 > batchLimit) throw fail(`1回に登録できる行数（${batchLimit}行）を超えます。費目を減らしてください`, 413);
    try {
      await approveDraft(db, {termStatements: statements, decisionId: await nextDecisionId(db), orgId: i.org_id, draftId: view.id, reason: plan.value.reason,
        filled: plan.filled, unsupportedHandled: input.value.unsupportedHandled, termVersionId: termId, userId: i.user_id,
        termAudit: {agreementId: agreement.id, effectiveFrom: plan.value.effectiveFrom, calcMethod: plan.value.calcMethod, draftId: view.id},
        decisionAudit: {agreementId: agreement.id, termVersionId: termId, filledFields: Object.keys(plan.filled), unsupported: view.counts.unsupported}});
    } catch (error) {
      throw await decisionConflict(i, row, error);
    }
    const versionNo = (agreement.terms.at(-1)?.versionNo ?? 0) + 1;
    return c.json({ok: true, draftId: view.id, state: 'approved', termVersionId: termId, versionNo}, 201);
  }));

  app.post('/api/royalty/term-drafts/:draftId/return', handle(async (c, i) => {
    personOnly(i);
    const input = await decisionBody(c, normalizeReturnInput);
    const {row, agreement} = await draftFor(i, c.req.param('draftId'));
    if (row.decision_id) throw fail(DECIDED, 409);
    if (input.errors.length) throw fail(input.errors.map((e) => e.message).join(' ／ '), 422, {errors: input.errors});
    try {
      await returnDraft(db, {decisionId: await nextDecisionId(db), orgId: i.org_id, draftId: Number(row.id), reason: input.value.reason, userId: i.user_id,
        decisionAudit: {agreementId: agreement.id}});
    } catch (error) {
      throw await decisionConflict(i, row, error);
    }
    return c.json({ok: true, draftId: Number(row.id), state: 'returned'}, 201);
  }));
}
