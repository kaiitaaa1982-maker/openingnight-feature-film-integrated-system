// 取り分の条件の版の受け口（会社ルートの plans/2026-11-28-production-money-line.md の手順7。要件 docs/requirements/expenses/remainder-share.md の
// FR-EXP-REMAIN-001・003〜018・028・038・045）。
//   GET  /api/expenses/projects/:projectId/remainder-terms            いまの条件の版・版の一覧・欄の埋まり具合・自社の取り分・契約の版・選ぶ一覧（取引先・作品）
//   POST /api/expenses/projects/:projectId/remainder-terms/versions   条件の版を1つ足す（追記だけ。版・子の行・取引先の法人か個人か・変更の記録を1回の batch）
// 読める人は案件の「お金」の1枚と同じ（管理者と、案件の財務の権限を持つ編集担当）。書けるのは管理者の人のログインだけ（AI の書き込みの許可の一覧に載せない。
// FR-EXP-REMAIN-017）。制作担当・権限の無い案件・別の組織の案件・無い案件は、有無を見せず同じ 403（制作担当には案件を読む前に断る）。
// 型「受託制作」でない案件は 409（DB も版を断る。FR-EXP-REMAIN-001）。取り分の額（行き先ごとの額・会社に残る額）はここで返さず、お金の1枚の受け口が
// src/expenses/project-money/remainder-amounts-model.mjs で出す（計画の手順8）
import {readProjectClassifications, readContractVersions} from '../../planning/planning-store.mjs';
import {contractVersionComplete, feeYenOf, markupBpsOf} from '../../planning/contract-production/contract-production-model.mjs';
import {getSourceDocument} from '../../source-documents/source-documents-store.mjs';
import {addRemainderTermsVersion, readPartnerIds, readPartnerOptions, readRemainderTermsRecords, readWorkOptions} from '../expenses-store.mjs';
import {buildProjectMoney} from '../project-money/project-money-model.mjs';
import {readProjectMoneySources} from '../project-money/project-money-routes.mjs';
import {contractNewer, destinationIncreases, draftTerms, normalizeTermsInput, overageJudgement, overageProblems, ownShareOf, termsAccess, termsFillState, termsVersionsFromRows}
  from './remainder-terms-model.mjs';
import {dbErrorKind, isDbConflict, isUniqueViolation} from '../../data-platform/db-errors.mjs';

const FORBIDDEN = 'この案件の取り分の条件への権限がありません';
const WRITE_FORBIDDEN = '取り分の条件の版を足せるのは、管理者が人のログインで入ったときだけです';
const NOT_CONTRACT = '受託制作の案件ではありません（取り分の条件は型「受託制作」の案件だけに持ちます）';
const STALE_TEXT = 'ほかの画面で条件の版が足されました。読み直してから入れてください';
const STALE_BUDGET = '読んでいる間に予算書の版が変わりました。読み直してください';
const OVERAGE_TEXT = {over: '超過のあいだは、個人とプールの行き先を増やせません', unknown: '超過か判定できないあいだは、個人とプールの行き先を増やせません'};
// 確かめた契約の版の番号が最新でない（読んだあとに契約の版が足された。移行 20261130T2211）も同じ 409
const STALE_RAISES = ['stale remainder terms version', 'stale partner legal form', 'remainder terms contract version is not the latest'];
// 版の番号の取り合いに負けた書き込み（SQLite・D1 は番号のトリガーが断り、PostgreSQL で同時に足すと主キーの一意の違反で後の側が落ちる）。どちらも 409
export const termsLostRace = (error) => (dbErrorKind(error) === 'raise' && STALE_RAISES.some((text) => error.message.includes(text)))
  || isUniqueViolation(error, 'remainder_terms_versions') || isUniqueViolation(error, 'partner_legal_forms');

// 受託制作の契約の版（2つの表をつないだ並び）の最新の版と、その節目（率を直す版を足すときに総製作費と節目を写す）。
// 同じ番号が2つの表に並んだ版（same_version_rows が 2）は揃っていない扱い
function latestContractOf({versions, milestones}) {
  const latest = versions.at(-1);
  if (!latest) return null;
  const versionNo = Number(latest.version_no);
  const own = milestones.filter((m) => Number(m.version_no) === versionNo).map((m) => ({seq: Number(m.seq), dueOn: m.due_on, shareBps: Number(m.share_bps)}));
  const complete = contractVersionComplete({milestone_count: latest.milestone_count, recorded_milestones: own.length,
    share_total_bps: own.reduce((total, m) => total + m.shareBps, 0), same_version_rows: latest.same_version_rows});
  return {versionNo, budgetYen: Number(latest.budget_yen), markupBps: markupBpsOf(latest), feeYen: feeYenOf(latest),
    rateState: markupBpsOf(latest) === null ? 'unentered' : 'entered', complete, contractReference: latest.contract_reference ?? null, milestones: own};
}

async function readTerms(db, orgId, projectId) {
  const [records, partnerRows, contractRecords] = await Promise.all([readRemainderTermsRecords(db, orgId, projectId), readPartnerOptions(db, orgId),
    readContractVersions(db, orgId, projectId)]);
  const partnerNames = new Map(partnerRows.map((p) => [Number(p.id), p.name]));
  const versions = termsVersionsFromRows(records, {partnerNames});
  const partners = partnerRows.map((p) => ({id: Number(p.id), code: p.code, name: p.name, legalForm: p.legal_form ?? 'unverified',
    legalFormSeq: p.legal_form_seq === null || p.legal_form_seq === undefined ? 0 : Number(p.legal_form_seq)}));
  return {versions, partners, contract: latestContractOf(contractRecords)};
}

const summaryOf = (contract) => contract && {versionNo: contract.versionNo, markupBps: contract.markupBps, feeYen: contract.feeYen, complete: contract.complete};

// 条件の版を1つ足す前の確かめ（本文の読み取り・指す先が組織の中にあるか・古い画面か・超過のあいだの個人とプール・取引先の法人か個人かを直す行）。
// 条件の版の受け口と、締めの受け口（「決める」と一緒に版を足す。要件の要確認2 の (b)。src/expenses/remainder-close/remainder-close-routes.mjs）が同じに使う。
// 返り値: {error: {message, status, details}} か、{value（store に渡す版。contractVersionNo はいまの契約の最新の版の番号）, legalForms, legalFormSeqOf,
// draft（足す版を版の行と同じ形にしたもの。受け取り手の法人か個人かは足す時点の型、取引先の名前つき）, versions, contract}
export async function prepareTermsVersion(db, {orgId, projectId, finance, raw}) {
  const fail = (message, status, details) => ({error: {message, status, details}});
  const input = normalizeTermsInput(raw);
  if (!input.ok) return fail('条件の版の入力を確かめてください', 400, {errors: input.errors, problems: input.problems});
  const value = input.value;
  // 指す先（取引先・原本・作品）が組織の中にあるか（別の組織の ID は外部キーより先に、同じ 400 で断る）
  const errors = [];
  const partnerIds = [...new Set(value.parties.filter((p) => p.partnerId !== null).map((p) => p.partnerId))];
  const knownPartners = new Set(partnerIds.length ? await readPartnerIds(db, orgId, partnerIds) : []);
  value.parties.forEach((p, index) => {
    if (p.partnerId !== null && !knownPartners.has(p.partnerId)) errors.push({field: `parties.${index}.partnerId`, message: '取引先は一覧から選んでください'});
  });
  if (value.sourceDocumentId !== null && !(await getSourceDocument(db, orgId, value.sourceDocumentId))) {
    errors.push({field: 'sourceDocumentId', message: '原本は一覧から選んでください'});
  }
  // プールの送り先の作品は、GET が選ぶ一覧に出すのと同じ、財務の権限のある案件の作品だけ
  const workIds = [...new Set(value.destinations.filter((d) => d.poolWorkId !== null).map((d) => d.poolWorkId))];
  const knownWorks = new Set(workIds.length ? (await readWorkOptions(db, orgId, finance)).map((w) => Number(w.id)) : []);
  value.destinations.forEach((d, index) => {
    if (d.poolWorkId !== null && !knownWorks.has(d.poolWorkId)) errors.push({field: `destinations.${index}.poolWorkId`, message: '送り先の作品は一覧から選んでください'});
  });
  if (errors.length) return fail('条件の版の入力を確かめてください', 400, {errors, problems: []});

  const {versions, partners, contract} = await readTerms(db, orgId, projectId);
  const latestNo = versions.at(-1)?.versionNo ?? 0;
  if (value.previousVersionNo !== latestNo) return fail(STALE_TEXT, 409);
  const contractSummary = summaryOf(contract);
  // 確かめた契約の版の番号は、足す時点の契約の最新の版の番号（移行 20261130T2211。読んだあとに契約の版が足されたら DB が断る。要確認5）
  value.contractVersionNo = contractSummary?.versionNo ?? null;
  // 超過のあいだと、超過か判定できないあいだは、個人・プールの行き先を増やせない（FR-EXP-REMAIN-028）。増やす版のときだけお金の1枚と同じ材料を読み、
  // 足そうとする版の自社の取り分で残金を出す（式はお金の1枚と同じ remainderYen）。材料が食い違えば1回だけ読み直し、まだ合わなければ 409
  const increases = destinationIncreases({previous: versions.at(-1) ?? null, next: value});
  if (increases.length) {
    const sources = (await readProjectMoneySources(db, orgId, projectId)) ?? (await readProjectMoneySources(db, orgId, projectId));
    if (!sources) return fail(STALE_BUDGET, 409);
    const ownShare = ownShareOf({terms: draftTerms(value, {versionNo: latestNo + 1, contract: contractSummary}), contract: contractSummary});
    const judgement = overageJudgement({remainder: buildProjectMoney(sources).remainder, ownShare});
    const overage = overageProblems({judgement, increases});
    if (overage.length) {
      const label = (kind) => (kind === 'person' ? '個人' : 'プール');
      return fail(OVERAGE_TEXT[judgement.state], 409, {errors: overage.map((p) => ({field: 'destinations', message: `${OVERAGE_TEXT[judgement.state]}（${label(p.destinationKind)}）`})),
        problems: overage, overage: judgement});
    }
  }
  // 取引先の法人か個人かを直した行（いまの型と違うものだけ。連番はいまの最新の次）。受け取り手の行は、版を足す時点の法人か個人かの連番を持つ
  // （直した取引先は足す行の連番、ほかはいまの最新。型の行が無ければ null。FR-EXP-REMAIN-014）
  const partnerOf = new Map(partners.map((p) => [p.id, p]));
  const legalForms = [];
  const legalFormSeqOf = new Map();
  const legalFormOf = new Map();
  for (const p of value.parties) {
    if (p.side !== 'external' || legalFormSeqOf.has(p.partnerId)) continue;
    const partner = partnerOf.get(p.partnerId);
    if (!partner) continue;
    const fixed = value.parties.find((q) => q.side === 'external' && q.partnerId === p.partnerId && q.legalForm !== null)?.legalForm ?? null;
    if (fixed !== null && fixed !== partner.legalForm) {
      legalForms.push({partnerId: p.partnerId, seq: partner.legalFormSeq + 1, legalForm: fixed});
      legalFormSeqOf.set(p.partnerId, partner.legalFormSeq + 1);
      legalFormOf.set(p.partnerId, fixed);
    } else {
      legalFormSeqOf.set(p.partnerId, partner.legalFormSeq === 0 ? null : partner.legalFormSeq);
      legalFormOf.set(p.partnerId, partner.legalForm);
    }
  }
  const draft = {...draftTerms(value, {versionNo: latestNo + 1, contract: contractSummary}),
    parties: value.parties.map((p) => (p.side === 'external'
      ? {...p, legalForm: legalFormOf.get(p.partnerId) ?? 'unverified', partnerName: partnerOf.get(p.partnerId)?.name ?? null}
      : {...p, legalForm: null, partnerName: null}))};
  return {value, legalForms, legalFormSeqOf, draft, versions, contract};
}

export function registerRemainderTermsRoutes(app, {db, bad, body, permittedProjects}) {
  if (!app || !db || typeof bad !== 'function' || typeof body !== 'function' || typeof permittedProjects !== 'function') {
    throw new Error('remainder terms routes require app, db, bad, body and permittedProjects');
  }

  // 案件と、読める・書けるか。制作担当は案件を読む前に断る。権限の無い案件・別の組織・無い案件は同じ 403
  async function termsProject(c) {
    const identity = c.get('identity');
    if (identity.role === 'production') return {error: bad(c, FORBIDDEN, 403)};
    const raw = c.req.param('projectId');
    const projectId = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(projectId) || projectId <= 0) return {error: bad(c, '案件の番号を確かめてください', 400)};
    const [project] = await readProjectClassifications(db, identity.org_id, [projectId]);
    const finance = (await permittedProjects(db, identity, true)).map((row) => Number(row.id));
    const access = termsAccess({role: identity.role, financeProject: Boolean(project) && finance.includes(projectId),
      authKind: identity.auth_kind ?? null, via: identity.via ?? null});
    if (!project || !access.read) return {error: bad(c, FORBIDDEN, 403)};
    if (project.project_type !== 'contract_production') return {error: bad(c, NOT_CONTRACT, 409)};
    return {identity, project: {id: projectId, code: project.code, title: project.title}, access, finance};
  }

  app.get('/api/expenses/projects/:projectId/remainder-terms', async (c) => {
    const found = await termsProject(c);
    if (found.error) return found.error;
    const {identity, project, access, finance} = found;
    const [{versions, partners, contract}, workRows] = await Promise.all([readTerms(db, identity.org_id, project.id), readWorkOptions(db, identity.org_id, finance)]);
    const current = versions.at(-1) ?? null;
    const contractSummary = summaryOf(contract);
    return c.json({
      ok: true, project, canWrite: access.write, latestVersionNo: current?.versionNo ?? null, current,
      versions: versions.map((v) => ({versionNo: v.versionNo, contractChecked: v.contractChecked, complete: v.complete, createdAt: v.createdAt})),
      fill: termsFillState(current, {contract: contractSummary}), ownShare: ownShareOf({terms: current, contract: contractSummary}), contract,
      // いまの版を確かめたあとに契約の版が足されたか（要確認5。画面は「契約書で確かめた」を引き継がず、確かめ直して版を足す）
      contractStale: contractNewer({terms: current, contract: contractSummary}),
      partners: partners.map(({legalFormSeq, ...p}) => p), works: workRows.map((w) => ({id: Number(w.id), code: w.code, title: w.title})),
    });
  });

  app.post('/api/expenses/projects/:projectId/remainder-terms/versions', async (c) => {
    const found = await termsProject(c);
    if (found.error) return found.error;
    const {identity, project, access, finance} = found;
    if (!access.write) return bad(c, WRITE_FORBIDDEN, 403);
    const prepared = await prepareTermsVersion(db, {orgId: identity.org_id, projectId: project.id, finance, raw: await body(c)});
    if (prepared.error) return bad(c, prepared.error.message, prepared.error.status, prepared.error.details);
    const {value, legalForms, legalFormSeqOf} = prepared;
    try {
      const versionNo = await addRemainderTermsVersion(db, identity.org_id, project.id, value, {createdBy: identity.user_id, legalForms, legalFormSeqOf});
      return c.json({ok: true, projectId: project.id, versionNo, contractChecked: value.contractChecked}, 201);
    } catch (error) {
      if (termsLostRace(error)) return bad(c, STALE_TEXT, 409, undefined, error);
      // ほかの DB の制約の違反も 500 にせず、理由の語（種類）つきの 409（値は返さない。dbError は種類・表・列の名前だけ）
      if (isDbConflict(error)) return bad(c, '条件の版を書けませんでした（材料が版の決まりに合いません）。読み直してください', 409, {reason: dbErrorKind(error)}, error);
      throw error;
    }
  });
}
