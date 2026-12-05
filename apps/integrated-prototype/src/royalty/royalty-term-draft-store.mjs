// ロイヤリティの条件版の下書き（royalty_term_drafts）と判定（royalty_term_draft_decisions）の DB の読み書き（移行 20261127T0900_royalty_term_drafts）。
// 2表とも追記だけ（直す・消すはトリガーが断る）。書くたびに同じ batch で audit_log に1行残す（条件の値・契約書の中身は残さず、ID と件数まで）。
// 承認は、条件版を足す文（royalty-routes.mjs の termStatements）と判定の行と audit を1回の batch で書く。業務の判断はしない（royalty-term-draft-model.mjs）
import {allIn} from '../sql-in.mjs';

const AUDIT_INSERT = 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)';
const DECISION_COLUMNS = 'x.id AS decision_id,x.decision,x.reason AS decision_reason,x.filled_json,x.unsupported_handled,x.term_version_id,x.decided_by,x.decided_at';

export async function nextDraftId(db) {
  return Number((await db.get('SELECT COALESCE(MAX(id),0)+1 AS id FROM royalty_term_drafts')).id);
}
export async function nextDecisionId(db) {
  return Number((await db.get('SELECT COALESCE(MAX(id),0)+1 AS id FROM royalty_term_draft_decisions')).id);
}

// 下書きを1行足す。reconciled は royalty-term-draft-model.mjs の reconcileReads の結果、first・second は {model, deal}
export async function insertDraft(db, {id, orgId, agreementId, userId, via, first, second, reconciled, sourceDocumentId, auditDetail}) {
  await db.batch([
    {sql: `INSERT INTO royalty_term_drafts(id,org_id,agreement_id,format,first_model,second_model,first_deal_json,second_deal_json,agreed_json,split_json,needs_person_json,
        source_document_id,created_by,created_via) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      params: [id, orgId, agreementId, 'royalty-deal/1', first.model, second.model, JSON.stringify(first.deal), JSON.stringify(second.deal),
        JSON.stringify(reconciled.agreed), JSON.stringify(reconciled.split), JSON.stringify(reconciled.needsPerson),
        sourceDocumentId, userId, via]},
    {sql: AUDIT_INSERT, params: [orgId, userId, 'create', 'royalty_term_draft', String(id), JSON.stringify(auditDetail)]},
  ]);
}

// 下書きの一覧で1回に返す数の上限（共通の原本の一覧の受け口と同じ200件）
export const DRAFT_LIST_LIMIT = 200;
const STATE_WHERE = Object.freeze({pending: ' AND x.id IS NULL', approved: " AND x.decision='approved'", returned: " AND x.decision='returned'", all: ''});

// 下書きの一覧（新しい順。原文の条件書は読まない）。workIds は見てよい作品（作品の財務権限。呼ぶ側が決める）、state は pending・approved・returned・all、
// agreementId で1つの契約に絞る。絞りは DB で行い、limit より1件多く読んで、超えたかを more で返す
export async function listDrafts(db, orgId, {workIds, state = 'pending', agreementId = null, limit = DRAFT_LIST_LIMIT}) {
  if (!Object.hasOwn(STATE_WHERE, state)) throw new Error(`listDrafts: 知らない state ${state}`);
  const rows = await allIn(db, `SELECT d.id,d.agreement_id,a.work_id,a.agreement_code,a.title AS agreement_title,p.name AS holder_name,d.first_model,d.second_model,d.agreed_json,d.split_json,d.needs_person_json,
      d.source_document_id,d.created_by,d.created_via,d.created_at,${DECISION_COLUMNS}
    FROM royalty_term_drafts d JOIN royalty_agreements a ON a.org_id=d.org_id AND a.id=d.agreement_id
    LEFT JOIN partners p ON p.org_id=a.org_id AND p.id=a.holder_partner_id
    LEFT JOIN royalty_term_draft_decisions x ON x.org_id=d.org_id AND x.draft_id=d.id
    WHERE d.org_id=? AND a.work_id IN (:in)${STATE_WHERE[state]}${agreementId === null ? '' : ' AND d.agreement_id=?'} ORDER BY d.id DESC LIMIT ?`,
  {before: [orgId], ids: [...workIds], after: [...(agreementId === null ? [] : [agreementId]), limit + 1]});
  // 作品の数が多いと分けて読むので、つないだあとに並べ直して上限で切る
  const sorted = rows.sort((a, b) => Number(b.id) - Number(a.id));
  return {rows: sorted.slice(0, limit), more: sorted.length > limit};
}

// 下書き1件（原文の条件書と判定を含む。判定した人の表示名は承認の画面に出す）。無ければ null
export async function getDraft(db, orgId, id) {
  return db.get(`SELECT d.*,${DECISION_COLUMNS},u.display_name AS decided_by_name
    FROM royalty_term_drafts d LEFT JOIN royalty_term_draft_decisions x ON x.org_id=d.org_id AND x.draft_id=d.id
    LEFT JOIN users u ON u.id=x.decided_by
    WHERE d.org_id=? AND d.id=?`, [orgId, id]);
}

const decisionStatement = ({id, orgId, draftId, decision, reason, filled, unsupportedHandled, termVersionId, userId}) => ({
  sql: `INSERT INTO royalty_term_draft_decisions(id,org_id,draft_id,decision,reason,filled_json,unsupported_handled,term_version_id,decided_by)
    VALUES(?,?,?,?,?,?,?,?,?)`,
  params: [id, orgId, draftId, decision, reason, filled === null ? null : JSON.stringify(filled), unsupportedHandled ? 1 : 0, termVersionId, userId],
});

// 承認: 条件版を足す文（termStatements の結果）・判定の行・audit（版を足した記録と判定の記録）を1回の batch で書く
export async function approveDraft(db, {termStatements, decisionId, orgId, draftId, reason, filled, unsupportedHandled, termVersionId, userId, termAudit, decisionAudit}) {
  await db.batch([
    ...termStatements,
    decisionStatement({id: decisionId, orgId, draftId, decision: 'approved', reason, filled, unsupportedHandled, termVersionId, userId}),
    {sql: AUDIT_INSERT, params: [orgId, userId, 'append', 'royalty_term_version', String(termVersionId), JSON.stringify(termAudit)]},
    {sql: AUDIT_INSERT, params: [orgId, userId, 'approve', 'royalty_term_draft', String(draftId), JSON.stringify(decisionAudit)]},
  ]);
}

// 差し戻し: 判定の行と audit を1回の batch で書く
export async function returnDraft(db, {decisionId, orgId, draftId, reason, userId, decisionAudit}) {
  await db.batch([
    decisionStatement({id: decisionId, orgId, draftId, decision: 'returned', reason, filled: null, unsupportedHandled: false, termVersionId: null, userId}),
    {sql: AUDIT_INSERT, params: [orgId, userId, 'return', 'royalty_term_draft', String(draftId), JSON.stringify(decisionAudit)]},
  ]);
}
