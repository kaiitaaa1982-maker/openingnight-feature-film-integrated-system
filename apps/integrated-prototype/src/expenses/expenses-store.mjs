// 経費（expenses）の領域の DB の読み書き。いまは制作費の版（移行 0016。フェーズ1の仕様書 #5。要件 docs/requirements/expenses/production-cost.md）を置く。
// SQL と組織（org_id）の絞り込みと batch だけを持ち、出資の記録の選び方・入力の判定・登録できる人は model
// （production-cost/production-cost-model.mjs）、権限の確かめは受け口（production-cost/production-cost-routes.mjs）に任せる。
// 作品（works）・作品の費用の版（work_finance_versions）・委員会の契約と条件版（committee_*）・取引先（partners）は、まだ領域フォルダへ
// 移していない古い形の表なので、ここから直接読む（docs/rules/architecture.md の「ほかの領域の表」）。
// 書き込みは文を返す関数（*Statements）を1回の batch で書き、同じ batch で audit_log に1行残す（金額は残さない。docs/rules/logging.md）
import {allIn, rowsByReadKind, unionAllReads} from '../sql-in.mjs';
import {budgetMoneyStatements} from '../planning/budget/budget-store.mjs';
import {contractProductionScope, latestContractVersionsStatement, projectBriefsStatement} from '../planning/planning-store.mjs';

const AUDIT_INSERT = 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)';
const VERSION_COLUMNS = `version_no,source_kind,amount_yen,tax_basis,production_part_yen,pa_part_yen,work_finance_revision,committee_term_version_id,
  contract_reference,contract_signed_on,counterparty_partner_id,contract_amount_yen,contract_tax_basis,tax_conversion,added_yen,burden_type,note,created_by,created_at`;
const VERSION_INSERT = `INSERT INTO production_cost_versions(org_id,work_id,version_no,source_kind,amount_yen,tax_basis,production_part_yen,pa_part_yen,
    work_finance_revision,committee_term_version_id,contract_reference,contract_signed_on,counterparty_partner_id,contract_amount_yen,contract_tax_basis,tax_conversion,
    added_yen,burden_type,note,created_by)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`;

// ---------- 作品と取引先（古い形の表） ----------

// 組織の作品（無ければ null）。受け口が作品の案件で財務の権限を確かめる
export async function readWork(db, orgId, workId) {
  return db.get('SELECT id,project_id,code,title FROM works WHERE org_id=? AND id=?', [orgId, workId]);
}

// 組織の取引先（無ければ null）。契約の相手を書く前に組織の中にあるかを確かめる（docs/rules/dialect.md の「参照先が無い」）
export async function readPartner(db, orgId, partnerId) {
  return db.get('SELECT id,code,name FROM partners WHERE org_id=? AND id=?', [orgId, partnerId]);
}

// ---------- 出資の記録 ----------

// 作品の出資の記録: 作品の費用の最新の版（無ければ null）と、作品の委員会の契約ごとの最新の条件版の製作費総額・出資額の合計・出資の行の数
// （条件版の無い契約は term_version_id が null）。どれを制作費にするかは model の investmentSource が決める
export async function readInvestmentRecords(db, orgId, workId) {
  const [finance, committees] = await Promise.all([
    db.get(`SELECT revision,own_investment_yen,own_investment_tax_basis,own_investment_status,committee_term_version_id FROM work_finance_versions
      WHERE org_id=? AND work_id=? ORDER BY revision DESC LIMIT 1`, [orgId, workId]),
    db.all(`SELECT c.id AS contract_id,t.id AS term_version_id,t.version_no,f.production_cost_yen AS funding_yen,
        (SELECT COALESCE(SUM(i.amount_yen),0) FROM committee_term_investments i WHERE i.org_id=t.org_id AND i.term_version_id=t.id) AS investment_total_yen,
        (SELECT COUNT(*) FROM committee_term_investments i WHERE i.org_id=t.org_id AND i.term_version_id=t.id) AS investment_count
      FROM committee_contracts c
      LEFT JOIN committee_term_versions t ON t.org_id=c.org_id AND t.contract_id=c.id
        AND t.version_no=(SELECT MAX(x.version_no) FROM committee_term_versions x WHERE x.org_id=c.org_id AND x.contract_id=c.id)
      LEFT JOIN committee_term_funding f ON f.org_id=t.org_id AND f.term_version_id=t.id
      WHERE c.org_id=? AND c.work_id=? ORDER BY c.id`, [orgId, workId]),
  ]);
  const num = (value) => (value === null || value === undefined ? null : Number(value));
  return {
    finance: finance ?? null,
    committees: committees.map((r) => ({contractId: Number(r.contract_id), termVersionId: num(r.term_version_id), versionNo: num(r.version_no),
      fundingYen: num(r.funding_yen), investmentTotalYen: Number(r.investment_total_yen), investmentCount: Number(r.investment_count)})),
  };
}

// ---------- 制作費の版 ----------

// 作品の版の全部（版の番号の順）
export async function readProductionCostVersions(db, orgId, workId) {
  return db.all(`SELECT ${VERSION_COLUMNS} FROM production_cost_versions WHERE org_id=? AND work_id=? ORDER BY version_no`, [orgId, workId]);
}

// 作品ごとの最新の版（その時点の制作費）。版の無い作品は行が無い（「制作費の版なし」。0円で埋めない）。
// 作品別収支（フェーズ1 #6b）と会社の入口の例外（#15）が読む
export async function readLatestProductionCosts(db, orgId, workIds) {
  return allIn(db, `SELECT v.work_id,${VERSION_COLUMNS.split(',').map((c) => `v.${c.trim()}`).join(',')} FROM production_cost_versions v
    WHERE v.org_id=? AND v.work_id IN (:in)
      AND v.version_no=(SELECT MAX(x.version_no) FROM production_cost_versions x WHERE x.org_id=v.org_id AND x.work_id=v.work_id)`,
  {before: [orgId], ids: workIds, sortBy: (a, b) => Number(a.work_id) - Number(b.work_id)});
}

// 版を1つ足す文（版の行と変更の記録 audit_log の1行。1回の batch で書く）。version は model の normalize*VersionInput の value。
// 版の番号（versionNo）がほかの書き込みに先を越されていれば、DB の production_cost_versions_sequence が断る
export function productionCostVersionStatements(orgId, workId, version, {createdBy}) {
  const contract = version.contract ?? {};
  const addition = version.addition ?? {};
  return [
    {sql: VERSION_INSERT, params: [orgId, workId, version.versionNo, version.sourceKind, version.amountYen, version.taxBasis,
      version.breakdown?.productionYen ?? null, version.breakdown?.paYen ?? null, version.workFinanceRevision ?? null, version.committeeTermVersionId ?? null,
      contract.reference ?? null, contract.signedOn ?? null, contract.counterpartyPartnerId ?? null, contract.amountYen ?? null, contract.taxBasis ?? null,
      contract.taxConversion ?? null, addition.addedYen ?? null, addition.burdenType ?? null, version.note ?? null, createdBy]},
    {sql: AUDIT_INSERT, params: [orgId, createdBy, 'append', 'production_cost_version', `${workId}:${version.versionNo}`,
      JSON.stringify({workId, versionNo: version.versionNo, sourceKind: version.sourceKind})]},
  ];
}

// 書く時点で作品に出資の記録（作品の費用の最新の版の自社の出資額か、委員会の契約）があれば、同じ batch を止める文（transaction_guards の
// CHECK が断る。isGuardViolation で見分ける）。契約書から手で入れる版（FR-EXP-PCOST-039）を、読んだあとに入った出資の記録と並べないため
export function noInvestmentRecordGuard(orgId, workId) {
  return {sql: `INSERT INTO transaction_guards(value) SELECT 0 WHERE EXISTS(SELECT 1 FROM committee_contracts c WHERE c.org_id=? AND c.work_id=?)
    OR EXISTS(SELECT 1 FROM work_finance_versions f WHERE f.org_id=? AND f.work_id=? AND f.own_investment_yen IS NOT NULL
      AND f.revision=(SELECT MAX(x.revision) FROM work_finance_versions x WHERE x.org_id=f.org_id AND x.work_id=f.work_id))`,
  params: [orgId, workId, orgId, workId]};
}

// 版を足す。guards は版の行より先に流す止めの文（noInvestmentRecordGuard など）
export async function addProductionCostVersion(db, orgId, workId, version, {createdBy, guards = []}) {
  await db.batch([...guards, ...productionCostVersionStatements(orgId, workId, version, {createdBy})]);
  return version.versionNo;
}

// ---------- 制作の実費の行（移行 0068。会社ルートの plans/2026-11-20-genba-inbox.md の手順8） ----------
// 行・取消・確認の3表はどれも追記だけ。いまの行・未確認の印・合計は model（production-actual/actual-lines-model.mjs）が導く。
// 書き込みは1回の batch で書き、同じ batch で audit_log に1行残す（件数と番号だけで、金額・支払先・内容は残さない）

const ACTUAL_LINE_COLUMNS = `id,entry_key,spent_on,category_code,payee_partner_id,payee_name,description,inc_tax_yen,ex_tax_yen,tax_yen,source_document_id,
  shooting_day_id,entry_method,ai_read_json,created_by,created_at`;
const ACTUAL_LINE_INSERT = `INSERT INTO production_actual_lines(org_id,project_id,work_id,entry_key,spent_on,category_code,payee_partner_id,payee_name,description,
    inc_tax_yen,ex_tax_yen,tax_yen,source_document_id,shooting_day_id,entry_method,ai_read_json,created_by)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`;

// 作品の実費の行・取消・確認を1つの時点で読む（行は番号の順）
export async function readActualLineRecords(db, orgId, workId) {
  const [lines, voids, checks] = await db.readBatch([
    {sql: `SELECT ${ACTUAL_LINE_COLUMNS} FROM production_actual_lines WHERE org_id=? AND work_id=? ORDER BY id`, params: [orgId, workId]},
    {sql: 'SELECT line_id,reason,replacement_line_id,created_by,created_at FROM production_actual_line_voids WHERE org_id=? AND work_id=? ORDER BY line_id', params: [orgId, workId]},
    {sql: 'SELECT line_id,checked_by,checked_at FROM production_actual_line_checks WHERE org_id=? AND work_id=? ORDER BY line_id', params: [orgId, workId]},
  ]);
  return {lines, voids, checks};
}

// 案件の全作品の実費の行・取消・確認を1つの時点で読む（案件の「お金」の1枚。行は作品の ID を持つ。会社ルートの plans/2026-11-28-production-money-line.md の手順3）
export async function readProjectActualLineRecords(db, orgId, projectId) {
  const [lines, voids, checks] = await db.readBatch([
    {sql: `SELECT work_id,${ACTUAL_LINE_COLUMNS} FROM production_actual_lines WHERE org_id=? AND project_id=? ORDER BY id`, params: [orgId, projectId]},
    {sql: `SELECT v.line_id,v.reason,v.replacement_line_id,v.created_by,v.created_at FROM production_actual_line_voids v
      JOIN production_actual_lines l ON l.org_id=v.org_id AND l.id=v.line_id WHERE v.org_id=? AND l.project_id=? ORDER BY v.line_id`, params: [orgId, projectId]},
    {sql: `SELECT k.line_id,k.checked_by,k.checked_at FROM production_actual_line_checks k
      JOIN production_actual_lines l ON l.org_id=k.org_id AND l.id=k.line_id WHERE k.org_id=? AND l.project_id=? ORDER BY k.line_id`, params: [orgId, projectId]},
  ]);
  return {lines, voids, checks};
}

// 組織の中にもう使われている取り込みの鍵（同じ取り込みの2回目を断る。要件の要確認14）
export async function readUsedEntryKeys(db, orgId, entryKeys) {
  const rows = await allIn(db, 'SELECT entry_key FROM production_actual_lines WHERE org_id=? AND entry_key IN (:in)', {before: [orgId], ids: entryKeys});
  return rows.map((row) => row.entry_key);
}

// 組織の取引先のうち、渡した番号にあるもの（古い形の表 partners）
export async function readPartnerIds(db, orgId, partnerIds) {
  const rows = await allIn(db, 'SELECT id FROM partners WHERE org_id=? AND id IN (:in)', {before: [orgId], ids: partnerIds});
  return rows.map((row) => Number(row.id));
}

// 組織の取引先のうち、渡した番号にあるものの名前（取り分の額の受け取り手の名前。古い形の表 partners）
export async function readPartnerNames(db, orgId, partnerIds) {
  if (!partnerIds.length) return [];
  return allIn(db, 'SELECT id,name FROM partners WHERE org_id=? AND id IN (:in)', {before: [orgId], ids: partnerIds});
}

// 作品の撮影日のうち、渡した番号にあるもの（古い形の表 shooting_days。別の作品の撮影日は返さない）
export async function readWorkShootingDayIds(db, orgId, workId, dayIds) {
  const rows = await allIn(db, 'SELECT id FROM shooting_days WHERE org_id=? AND work_id=? AND id IN (:in)', {before: [orgId, workId], ids: dayIds});
  return rows.map((row) => Number(row.id));
}

function actualLineInsert(orgId, work, line, {createdBy}) {
  return {sql: ACTUAL_LINE_INSERT, params: [orgId, work.project_id, work.id, line.entryKey, line.spentOn, line.categoryCode, line.payeePartnerId, line.payeeName,
    line.description, line.incTaxYen, line.exTaxYen, line.taxYen, line.sourceDocumentId, line.shootingDayId, line.entryMethod, line.aiReadJson, createdBy]};
}

// 行を足す（1回の batch。行ごとの取り込みの鍵は受け口が決めて渡す）。返り値は足した行の番号（渡した順）
export async function addActualLines(db, orgId, work, lines, {createdBy}) {
  const results = await db.batch([
    ...lines.map((line) => actualLineInsert(orgId, work, line, {createdBy})),
    {sql: AUDIT_INSERT, params: [orgId, createdBy, 'append', 'production_actual_line', String(work.id),
      JSON.stringify({workId: work.id, count: lines.length, ai: lines.filter((line) => line.entryMethod === 'ai').length})]},
  ]);
  return results.slice(0, lines.length).map((result) => Number(result.rows[0].id));
}

// 行を取り消す（理由つき）。replacement があれば同じ batch で置き換えの行を足し、取消の行から取り込みの鍵で引いて指す。返り値は置き換えの行の番号か null
export async function voidActualLine(db, orgId, work, lineId, {reason, replacement = null}, {createdBy}) {
  const statements = [];
  if (replacement) statements.push(actualLineInsert(orgId, work, replacement, {createdBy}));
  statements.push(
    {sql: `INSERT INTO production_actual_line_voids(org_id,work_id,line_id,reason,replacement_line_id,created_by)
      VALUES(?,?,?,?,${replacement ? '(SELECT r.id FROM production_actual_lines r WHERE r.org_id=? AND r.entry_key=?)' : 'NULL'},?)`,
    params: [orgId, work.id, lineId, reason, ...(replacement ? [orgId, replacement.entryKey] : []), createdBy]},
    {sql: AUDIT_INSERT, params: [orgId, createdBy, 'void', 'production_actual_line', `${work.id}:${lineId}`,
      JSON.stringify({workId: work.id, lineId, replaced: Boolean(replacement)})]},
  );
  const results = await db.batch(statements);
  return replacement ? Number(results[0].rows[0].id) : null;
}

// 行をまとめて確かめる（1回の batch）。同じ行の確認が先に入っていれば飛ばす（主キーの衝突は何もしない）。返り値は書いた件数
export async function checkActualLines(db, orgId, workId, lineIds, {checkedBy}) {
  const results = await db.batch([
    ...lineIds.map((lineId) => ({sql: `INSERT INTO production_actual_line_checks(org_id,work_id,line_id,checked_by) VALUES(?,?,?,?)
      ON CONFLICT(org_id,line_id) DO NOTHING`, params: [orgId, workId, lineId, checkedBy]})),
    {sql: AUDIT_INSERT, params: [orgId, checkedBy, 'check', 'production_actual_line', String(workId), JSON.stringify({workId, count: lineIds.length})]},
  ]);
  return results.slice(0, lineIds.length).reduce((sum, result) => sum + Number(result.changes ?? 0), 0);
}

// ---------- 取り分の条件の版と、取引先の法人か個人か（移行 20261129T0803。会社ルートの plans/2026-11-28-production-money-line.md の手順7） ----------
// 版と子の行（受け取り手・フィー・行き先）は追記だけ。いまの条件は最新の版。取引先の法人か個人かは取引先ごとの連番の追記だけで、最新の行がいまの型
// （行の無い取引先は model が unverified と読む）。どの読み取りも org_id で絞る

const TERMS_VERSION_INSERT = `INSERT INTO remainder_terms_versions(org_id,project_id,version_no,fee_placement,receiving_account,deficit_bearing,source_document_id,
    contract_check,party_count,fee_count,destination_count,contract_version_no,created_by)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`;
const TERMS_PARTY_INSERT = `INSERT INTO remainder_terms_parties(org_id,project_id,version_no,seq,side,partner_id,legal_form_seq,role,deficit_share_bps)
  VALUES(?,?,?,?,?,?,?,?,?)`;
const TERMS_FEE_INSERT = 'INSERT INTO remainder_terms_fees(org_id,project_id,version_no,seq,party_seq,fee_yen) VALUES(?,?,?,?,?,?)';
const TERMS_DESTINATION_INSERT = `INSERT INTO remainder_terms_destinations(org_id,project_id,version_no,seq,kind,party_seq,share_bps,amount_yen,pool_holding,pool_target,pool_work_id)
  VALUES(?,?,?,?,?,?,?,?,?,?,?)`;
const LEGAL_FORM_INSERT = 'INSERT INTO partner_legal_forms(org_id,partner_id,seq,legal_form,created_by) VALUES(?,?,?,?,?)';

// 案件の条件の版の全部と子の行（版の番号・連番の順）。読み取りの一括（同じ時点）で読む。受け取り手の行は、その版を足した時点の法人か個人か
// （行の legal_form_seq が指す partner_legal_forms の行の legal_form。無ければ NULL）をつないで返す
export async function readRemainderTermsRecords(db, orgId, projectId) {
  const [versions, parties, fees, destinations] = await db.readBatch([
    {sql: `SELECT version_no,fee_placement,receiving_account,deficit_bearing,source_document_id,contract_check,party_count,fee_count,destination_count,
        contract_version_no,created_by,created_at
      FROM remainder_terms_versions WHERE org_id=? AND project_id=? ORDER BY version_no`, params: [orgId, projectId]},
    {sql: `SELECT r.version_no,r.seq,r.side,r.partner_id,r.legal_form_seq,f.legal_form,r.role,r.deficit_share_bps FROM remainder_terms_parties r
      LEFT JOIN partner_legal_forms f ON f.org_id=r.org_id AND f.partner_id=r.partner_id AND f.seq=r.legal_form_seq
      WHERE r.org_id=? AND r.project_id=? ORDER BY r.version_no,r.seq`, params: [orgId, projectId]},
    {sql: 'SELECT version_no,seq,party_seq,fee_yen FROM remainder_terms_fees WHERE org_id=? AND project_id=? ORDER BY version_no,seq', params: [orgId, projectId]},
    {sql: `SELECT version_no,seq,kind,party_seq,share_bps,amount_yen,pool_holding,pool_target,pool_work_id FROM remainder_terms_destinations
      WHERE org_id=? AND project_id=? ORDER BY version_no,seq`, params: [orgId, projectId]},
  ]);
  return {versions, parties, fees, destinations};
}

// 組織の取引先（受け取り手を選ぶ一覧。古い形の表 partners）と、いまの法人か個人か（最新の行。無ければ null）・その連番
export async function readPartnerOptions(db, orgId) {
  return db.all(`SELECT p.id,p.code,p.name,f.legal_form,f.seq AS legal_form_seq FROM partners p
    LEFT JOIN partner_legal_forms f ON f.org_id=p.org_id AND f.partner_id=p.id
      AND f.seq=(SELECT MAX(x.seq) FROM partner_legal_forms x WHERE x.org_id=p.org_id AND x.partner_id=p.id)
    WHERE p.org_id=? ORDER BY p.code,p.id`, [orgId]);
}

// 渡した案件の作品（プールの送り先を選ぶ一覧。古い形の表 works）
export async function readWorkOptions(db, orgId, projectIds) {
  return allIn(db, 'SELECT id,project_id,code,title FROM works WHERE org_id=? AND project_id IN (:in)',
    {before: [orgId], ids: projectIds, sortBy: (a, b) => String(a.code).localeCompare(String(b.code)) || Number(a.id) - Number(b.id)});
}

// 条件の版を1つ足す文（版・受け取り手・フィー・行き先と、取引先の法人か個人かを直した行、変更の記録 audit_log。1回の batch で書く）。
// value は remainder-terms-model の normalizeTermsInput の value に、受け口が足した contractVersionNo（その時点の受託制作の契約の最新の版の番号。無ければ null。
// 移行 20261130T2211。最新でなければ DB の remainder_terms_versions_contract_version が断る）を持たせたもの。legalForms は {partnerId, seq（足す連番）, legalForm} の一覧（いまの型と違う行だけ）。
// legalFormSeqOf は取引先の ID → 受け取り手の行に持たせる法人か個人かの連番（legalForms で足す行の連番か、いまの最新の連番。型の行が無ければ null）。
// ほかの画面が先に型を足していれば、DB の remainder_terms_parties_legal_form（最新の連番でない）か partner_legal_forms_sequence が断る。
// 版の番号は画面が見ていた版の次（ほかの画面が先に足していれば DB の remainder_terms_versions_sequence が断り、ほかの行も入らない）。
// 記録の detail_json は案件の ID・版の番号・行の数だけにし、金額・割合・受け取り手の名前を残さない（docs/rules/logging.md。FR-EXP-REMAIN-018）
export function remainderTermsStatements(orgId, projectId, value, {createdBy, legalForms = [], legalFormSeqOf = new Map()}) {
  const versionNo = value.previousVersionNo + 1;
  return [
    ...legalForms.map((f) => ({sql: LEGAL_FORM_INSERT, params: [orgId, f.partnerId, f.seq, f.legalForm, createdBy]})),
    ...legalForms.map((f) => ({sql: AUDIT_INSERT, params: [orgId, createdBy, 'append', 'partner_legal_form', `${f.partnerId}:${f.seq}`,
      JSON.stringify({partnerId: f.partnerId, seq: f.seq})]})),
    {sql: TERMS_VERSION_INSERT, params: [orgId, projectId, versionNo, value.feePlacement, value.receivingAccount, value.deficitBearing, value.sourceDocumentId,
      value.contractChecked ? 'checked' : 'unchecked', value.parties.length, value.fees.length, value.destinations.length, value.contractVersionNo ?? null, createdBy]},
    ...value.parties.map((p) => ({sql: TERMS_PARTY_INSERT, params: [orgId, projectId, versionNo, p.seq, p.side, p.partnerId,
      p.side === 'external' ? legalFormSeqOf.get(p.partnerId) ?? null : null, p.role, p.deficitShareBps]})),
    ...value.fees.map((f) => ({sql: TERMS_FEE_INSERT, params: [orgId, projectId, versionNo, f.seq, f.partySeq, f.feeYen]})),
    ...value.destinations.map((d) => ({sql: TERMS_DESTINATION_INSERT, params: [orgId, projectId, versionNo, d.seq, d.kind, d.partySeq, d.shareBps, d.amountYen,
      d.poolHolding, d.poolTarget, d.poolWorkId]})),
    {sql: AUDIT_INSERT, params: [orgId, createdBy, 'append', 'remainder_terms_version', `${projectId}:${versionNo}`,
      JSON.stringify({projectId, versionNo, partyCount: value.parties.length, feeCount: value.fees.length, destinationCount: value.destinations.length})]},
  ];
}

export async function addRemainderTermsVersion(db, orgId, projectId, value, {createdBy, legalForms = [], legalFormSeqOf = new Map()}) {
  await db.batch(remainderTermsStatements(orgId, projectId, value, {createdBy, legalForms, legalFormSeqOf}));
  return value.previousVersionNo + 1;
}

// ---------- 締め（実費の確定の記録。移行 20261130T2211。会社ルートの plans/2026-11-28-production-money-line.md の手順9） ----------
// 締めの記録と行は追記だけ。いまの締めは最新の番号の記録。額は受け口が取り分の額の純関数（remainder-close-model の closingRecord）で出した値を写すだけで、
// ここでは計算しない。どの読み取りも org_id で絞る

const CLOSING_INSERT = `INSERT INTO remainder_closings(org_id,project_id,closing_no,budget_version_no,terms_version_no,contract_version_no,fee_placement,budget_ex_tax_yen,
    commission_yen,self_fee_yen,own_share_yen,actual_ex_tax_yen,actual_line_count,remainder_yen,company_part_yen,company_keep_yen,line_count,closed_by)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`;
const CLOSING_LINE_INSERT = `INSERT INTO remainder_closing_lines(org_id,project_id,closing_no,seq,kind,destination_seq,party_seq,partner_id,role,legal_form,share_bps,amount_yen,
    pool_holding,pool_target,pool_work_id,yen)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`;

// 案件の締めの記録の全部と行（番号・連番の順）。読み取りの一括（同じ時点）で読む
export async function readRemainderClosingRecords(db, orgId, projectId) {
  const [closings, lines] = await db.readBatch([
    {sql: `SELECT closing_no,budget_version_no,terms_version_no,contract_version_no,fee_placement,budget_ex_tax_yen,commission_yen,self_fee_yen,own_share_yen,
        actual_ex_tax_yen,actual_line_count,remainder_yen,company_part_yen,company_keep_yen,line_count,closed_by,closed_at
      FROM remainder_closings WHERE org_id=? AND project_id=? ORDER BY closing_no`, params: [orgId, projectId]},
    {sql: `SELECT closing_no,seq,kind,destination_seq,party_seq,partner_id,role,legal_form,share_bps,amount_yen,pool_holding,pool_target,pool_work_id,yen
      FROM remainder_closing_lines WHERE org_id=? AND project_id=? ORDER BY closing_no,seq`, params: [orgId, projectId]},
  ]);
  return {closings, lines};
}

// 読んだあとに案件の実費の行・取消・確認が足されたら、同じ batch を止める文（transaction_guards の CHECK が断る。isGuardViolation で見分ける）。
// 3表とも追記だけなので、行の数が読んだ時点と同じなら変わっていない（FR-EXP-REMAIN-032）
export function actualLinesUnchangedGuard(orgId, projectId, {lineCount, voidCount, checkCount}) {
  return {sql: `INSERT INTO transaction_guards(value) SELECT 0 WHERE
      (SELECT COUNT(*) FROM production_actual_lines l WHERE l.org_id=? AND l.project_id=?)<>?
      OR (SELECT COUNT(*) FROM production_actual_line_voids v JOIN production_actual_lines l ON l.org_id=v.org_id AND l.id=v.line_id
        WHERE v.org_id=? AND l.project_id=?)<>?
      OR (SELECT COUNT(*) FROM production_actual_line_checks k JOIN production_actual_lines l ON l.org_id=k.org_id AND l.id=k.line_id
        WHERE k.org_id=? AND l.project_id=?)<>?`,
  params: [orgId, projectId, lineCount, orgId, projectId, voidCount, orgId, projectId, checkCount]};
}

// 締めの記録を1つ足す文（記録・行と、変更の記録 audit_log。同じ batch で書く）。record は remainder-close-model の closingRecord の値。
// 締めの番号は画面が見ていた最新の次（ほかの画面が先に締めていれば DB の remainder_closings_current が断り、行も入らない）。
// 記録の detail_json は案件の ID・番号・版の番号・行の数だけにし、金額・割合・受け取り手の名前を残さない（docs/rules/logging.md。FR-EXP-REMAIN-018）
export function remainderClosingStatements(orgId, projectId, closingNo, record, {closedBy}) {
  return [
    {sql: CLOSING_INSERT, params: [orgId, projectId, closingNo, record.budgetVersionNo, record.termsVersionNo, record.contractVersionNo, record.feePlacement,
      record.budgetExTaxYen, record.commissionYen, record.selfFeeYen, record.ownShareYen, record.actualExTaxYen, record.actualLineCount, record.remainderYen,
      record.companyPartYen, record.companyKeepYen, record.lines.length, closedBy]},
    ...record.lines.map((line) => ({sql: CLOSING_LINE_INSERT, params: [orgId, projectId, closingNo, line.seq, line.kind, line.destinationSeq, line.partySeq,
      line.partnerId, line.role, line.legalForm, line.shareBps, line.amountYen, line.poolHolding, line.poolTarget, line.poolWorkId, line.yen]})),
    {sql: AUDIT_INSERT, params: [orgId, closedBy, 'append', 'remainder_closing', `${projectId}:${closingNo}`,
      JSON.stringify({projectId, closingNo, budgetVersionNo: record.budgetVersionNo, termsVersionNo: record.termsVersionNo,
        contractVersionNo: record.contractVersionNo, lineCount: record.lines.length})]},
  ];
}

// 案件ごとの止めの行（移行 20261130T2211 の remainder_close_marks。締めの材料の書き込みのたびにトリガーが1つ進める）。無ければ null
export async function readCloseMark(db, orgId, projectId) {
  const row = await db.get('SELECT change_count FROM remainder_close_marks WHERE org_id=? AND project_id=?', [orgId, projectId]);
  return row ? Number(row.change_count) : null;
}

// 止めの行が無い案件（移行のあとに表を戻した DB など）に、0 の行を入れる。ある案件は何もしない
export async function ensureCloseMark(db, orgId, projectId) {
  await db.run(`INSERT INTO remainder_close_marks(org_id,project_id,change_count) SELECT p.org_id,p.id,0 FROM projects p WHERE p.org_id=? AND p.id=?
    ON CONFLICT (org_id,project_id) DO NOTHING`, [orgId, projectId]);
}

// 締めの batch の最初に流す文: 止めの行を進め（PostgreSQL では行のロックで、同じ案件の材料の書き込みの commit を待つ）、
// 読んだ時点の値（mark）の次になっていなければ batch ごと止める（transaction_guards。FR-EXP-REMAIN-032）
export function closeMarkStatements(orgId, projectId, mark) {
  return [
    {sql: 'UPDATE remainder_close_marks SET change_count=change_count+1 WHERE org_id=? AND project_id=?', params: [orgId, projectId]},
    {sql: `INSERT INTO transaction_guards(value) SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM remainder_close_marks m
        WHERE m.org_id=? AND m.project_id=? AND m.change_count=?)`, params: [orgId, projectId, mark + 1]},
  ];
}

// 締めの記録を足す（1回の batch）。最初に止めの行を進めて読んだ時点から変わっていないかを確かめ（closeMarkStatements）、
// 次に before（「決める」と一緒に足す条件の版の文 remainderTermsStatements と、読んだあとの実費の変わりを止める actualLinesUnchangedGuard）、
// 最後に記録を書く。どれかが断れば、版も記録も書かない（FR-EXP-REMAIN-032・046）。
// 仕訳は postJournal が core に入ったときに、この batch に足す（docs/requirements/accounting/company-profit.md の FR-ACCT-PROFIT-023 と「出金・入金の計画への約束」）
export async function addRemainderClosing(db, orgId, projectId, closingNo, record, {closedBy, mark, before = []}) {
  if (!Number.isSafeInteger(mark)) throw new Error('締めの止めの値を読んでから書きます');
  await db.batch([...closeMarkStatements(orgId, projectId, mark), ...before, ...remainderClosingStatements(orgId, projectId, closingNo, record, {closedBy})]);
  return closingNo;
}

// ---------- 渡す（移行 20261204T0608 の remainder_payouts。会社ルートの plans/2026-11-28-production-money-line.md の手順12） ----------
// 締めの記録の個人の行と、その取り分を払う経費の行（古い形の表 expenses と、その請求書・会計の版・出金・取消）を結ぶ。経費の表は経費の領域で、
// まだ領域フォルダへ移していない古い形の表なので、ここから直接読む（docs/rules/architecture.md の「ほかの領域の表」）

// 案件の渡すの結びと、案件の経費の事実（行・請求書の明細があるか・最新の請求書の版の出金予定日・会計の版・出金・取消）。読み取りの一括（同じ時点）で読む。
// 経費は案件の全部を読む（取消の置き換えは同じ案件の経費に限る〈expense_void_replacement_scope〉ので、置き換えの先も案件の中にある）
export async function readRemainderPayoutRecords(db, orgId, projectId) {
  const [payouts, expenses, details, invoices, accounting, payments, voids] = await db.readBatch([
    {sql: `SELECT closing_no,line_seq,payout_no,expense_id,created_by,created_at FROM remainder_payouts WHERE org_id=? AND project_id=?
      ORDER BY closing_no,line_seq,payout_no`, params: [orgId, projectId]},
    {sql: `SELECT id,partner_id,work_id,incurred_on,accounting_month,actual_ex_tax,tax_amount,actual_inc_tax FROM expenses WHERE org_id=? AND project_id=? ORDER BY id`,
      params: [orgId, projectId]},
    {sql: `SELECT d.expense_id,d.invoice_id FROM expense_details d JOIN expenses e ON e.org_id=d.org_id AND e.id=d.expense_id WHERE d.org_id=? AND e.project_id=?`,
      params: [orgId, projectId]},
    {sql: `SELECT d.expense_id,v.version_no,v.active,v.due_on FROM expense_details d JOIN expenses e ON e.org_id=d.org_id AND e.id=d.expense_id
      JOIN expense_invoice_versions v ON v.org_id=d.org_id AND v.invoice_id=d.invoice_id WHERE d.org_id=? AND e.project_id=? ORDER BY d.expense_id,v.version_no`,
      params: [orgId, projectId]},
    {sql: `SELECT a.expense_id,a.version_no,a.active,a.withholding_state,a.withholding_yen FROM expense_accounting_versions a
      JOIN expenses e ON e.org_id=a.org_id AND e.id=a.expense_id WHERE a.org_id=? AND e.project_id=? ORDER BY a.expense_id,a.version_no`, params: [orgId, projectId]},
    {sql: `SELECT p.id,p.expense_id,p.paid_on,p.amount_yen,p.reverses_id,x.withheld_yen FROM expense_payments p JOIN expenses e ON e.org_id=p.org_id AND e.id=p.expense_id
      LEFT JOIN expense_payment_accounting x ON x.org_id=p.org_id AND x.payment_id=p.id WHERE p.org_id=? AND e.project_id=? ORDER BY p.expense_id,p.paid_on,p.id`,
      params: [orgId, projectId]},
    {sql: `SELECT v.expense_id,v.voided_on,v.replacement_expense_id FROM expense_line_voids v JOIN expenses e ON e.org_id=v.org_id AND e.id=v.expense_id
      WHERE v.org_id=? AND e.project_id=? ORDER BY v.expense_id`, params: [orgId, projectId]},
  ]);
  return {payouts, expenses, details, invoices, accounting, payments, voids};
}

// 次の経費の ID（表全体の次の ID。経費の登録〈src/expense-sheet/expense-service.mjs の makeExpense〉と同じ決め方。取り合いに負けたら主キーが断る）
export async function readNextExpenseId(db) {
  const row = await db.get('SELECT COALESCE(MAX(id),0)+1 AS id FROM expenses');
  return Number(row.id);
}

const PAYOUT_EXPENSE_INSERT = `INSERT INTO expenses(id,org_id,project_id,work_id,partner_id,incurred_on,accounting_month,category,description,budget_yen,
    actual_ex_tax,tax_amount,actual_inc_tax) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`;
const PAYOUT_INSERT = 'INSERT INTO remainder_payouts(org_id,project_id,closing_no,line_seq,payout_no,expense_id,created_by) VALUES(?,?,?,?,?,?,?)';

// 渡す（1回の batch）: 案件の止めの行を進めて読んだ時点から締めの材料と締めが変わっていないかを確かめ（closeMarkStatements）、経費の行を1つ足し、
// 締めの行と結び、変更の記録を残す。経費の値は remainder-payout-model の payoutExpense が決めた値（ここでは決めない）。
// 結びの決まり（連番・最新の締めの個人の行・生きている結びが無い・経費が行に合う）は DB のトリガーが断る。
// 記録の detail_json は案件の ID・締めと行と結びの番号・経費の ID だけにし、金額・受け取り手の名前を残さない（docs/rules/logging.md。FR-EXP-REMAIN-018）
export async function addRemainderPayout(db, orgId, projectId, {closingNo, lineSeq, payoutNo, expense, mark, createdBy}) {
  if (!Number.isSafeInteger(mark)) throw new Error('締めの止めの値を読んでから書きます');
  await db.batch([
    ...closeMarkStatements(orgId, projectId, mark),
    {sql: PAYOUT_EXPENSE_INSERT, params: [expense.id, orgId, projectId, expense.workId, expense.partnerId, expense.incurredOn, expense.accountingMonth, expense.category,
      expense.description, null, expense.exTaxYen, expense.taxYen, expense.incTaxYen]},
    {sql: PAYOUT_INSERT, params: [orgId, projectId, closingNo, lineSeq, payoutNo, expense.id, createdBy]},
    {sql: AUDIT_INSERT, params: [orgId, createdBy, 'append', 'remainder_payout', `${projectId}:${closingNo}:${lineSeq}:${payoutNo}`,
      JSON.stringify({projectId, closingNo, lineSeq, payoutNo, expenseId: expense.id})]},
  ]);
  return {payoutNo, expenseId: expense.id};
}

// 渡すの取消（1回の batch）: 結んだ経費の行を取消にする（expense_line_voids。置き換えなし。出金が残っていれば DB の expense_void_paid が断る）。
// guards は経費の側の止め（請求書を整えた経費は、経費の取消の受け口と同じ決済の止めと会計の版の止め。src/expense-sheet の部品で作り、受け口が渡す）。
// 結びの行は消さない（追記だけ）。取り消した結びは「生きていない」と読み、同じ行にまた渡せる
export async function cancelRemainderPayout(db, orgId, projectId, {closingNo, lineSeq, payoutNo, expenseId, voidedOn, reason, guards = [], createdBy}) {
  await db.batch([
    ...guards,
    {sql: 'INSERT INTO expense_line_voids(org_id,created_by,reason,expense_id,voided_on,replacement_expense_id) VALUES(?,?,?,?,?,NULL)',
      params: [orgId, createdBy, reason, expenseId, voidedOn]},
    {sql: AUDIT_INSERT, params: [orgId, createdBy, 'append', 'remainder_payout_cancel', `${projectId}:${closingNo}:${lineSeq}:${payoutNo}`,
      JSON.stringify({projectId, closingNo, lineSeq, payoutNo, expenseId})]},
  ]);
}

// 請求書をまだ整えていない（明細の無い）経費の取消の止め: 読んだあとに経費の側で整えられたら batch ごと止める（整えた経費は経費の取消と同じ止めを通す）
export function payoutExpenseBareGuard(orgId, expenseId) {
  return {sql: 'INSERT INTO transaction_guards(value) SELECT 0 WHERE EXISTS(SELECT 1 FROM expense_details d WHERE d.org_id=? AND d.expense_id=?)',
    params: [orgId, expenseId]};
}

// 組織の渡すの結びが指す経費と、そこから置き換えの取消をたどった先の経費の ID（会社の BS で、取り分の支払の経費を受託制作の預り金から引くため。
// src/pl-bs/pl-bs-data.mjs が読む）。置き換えた経費も取り分の支払で、元の経費の取消（取消月の負の額）と置き換えの先の経費の両方を預り金で振り替える。
// 鎖のたどり方は移行 20261204T0608 のトリガー remainder_payouts_live と同じ（UNION は同じ経費を2度たどらない）
export async function readRemainderPayoutExpenseIds(db, orgId) {
  const rows = await db.all(`WITH RECURSIVE payout_chain AS (
      SELECT expense_id FROM remainder_payouts WHERE org_id=?
      UNION SELECT v.replacement_expense_id FROM payout_chain c JOIN expense_line_voids v ON v.org_id=? AND v.expense_id=c.expense_id
      WHERE v.replacement_expense_id IS NOT NULL)
    SELECT expense_id FROM payout_chain ORDER BY expense_id`, [orgId, orgId]);
  return rows.map((row) => Number(row.expense_id));
}

export function latestLineLedger(db, orgId, projectId) {
  return db.get('SELECT version_no,ledger_json FROM line_ledger_versions WHERE org_id=? AND project_id=? ORDER BY version_no DESC LIMIT 1', [orgId, projectId]);
}

export function appendLineLedger(db, orgId, projectId, version, ledger, userId) {
  return db.batch([
    {sql:'INSERT INTO line_ledger_versions(org_id,project_id,version_no,ledger_json,created_by) VALUES(?,?,?,?,?)',params:[orgId,projectId,version,JSON.stringify(ledger),userId]},
    {sql:AUDIT_INSERT,params:[orgId,userId,'append','line_ledger_version',String(projectId),JSON.stringify({version})]},
  ]);
}

// ---------- 受託制作の案件をまとめて読む（会社の PL の受託の段と会社への利益額。会社ルートの plans/2026-11-28-production-money-line.md の手順11） ----------
// scope は見てよい案件の副問い合わせ（受け口が渡す。src/app.mjs の permittedProjectScope）。その中の型「受託制作」の案件だけを読む
// （企画の store の contractProductionScope を、文の頭の WITH contract_money_scope に1回だけ置く）。案件 ID を値として並べず、14の読み取りを
// 1つの文（UNION ALL。sql-in.mjs の unionAllReads）にまとめるので、案件の数によらず1文。読むのは額と「締めたままか」の判定に使う列だけで、
// 支払先の名前・内容・原本・作った人などは読まない（取り分の受け取り手の取引先の ID・役・法人か個人かは、締めの記録といまの材料が同じかを
// 比べるのに要るので読む。応答には出さない。test/company-contract.test.mjs が応答のキーを許可の一覧で確かめる）

export const CONTRACT_MONEY_SCOPE = 'contract_money_scope';
const SCOPE_REF = Object.freeze({sql: `SELECT id FROM ${CONTRACT_MONEY_SCOPE}`, params: []});
// 読み取りの並び（readContractMoneyRecords の返り値のキー）
export const CONTRACT_MONEY_KEYS = Object.freeze(['projects', 'budgetVersions', 'budgetFixes', 'budgetLines', 'contracts', 'actualLines', 'actualVoids',
  'actualChecks', 'termsVersions', 'termsParties', 'termsFees', 'termsDestinations', 'closings', 'closingLines']);
// 文字の列（UNION ALL の NULL の型）
export const CONTRACT_MONEY_TEXT_COLUMNS = Object.freeze(['code', 'title', 'action', 'category_code', 'fee_placement', 'deficit_bearing', 'contract_check', 'side',
  'legal_form', 'role', 'kind', 'pool_holding', 'pool_target', 'closed_at']);

const own = (sql, fields) => ({sql, params: [], fields, scoped: true});
// 経費の領域の表の読み取り（org_id は文ごとに1つ。範囲は WITH の名前で引く）
function expensesMoneyReads() {
  const s = SCOPE_REF.sql;
  return [
    own(`SELECT project_id,work_id,id,category_code,inc_tax_yen,ex_tax_yen,tax_yen FROM production_actual_lines WHERE org_id=? AND project_id IN (${s})`,
      ['project_id', 'work_id', 'id', 'category_code', 'inc_tax_yen', 'ex_tax_yen', 'tax_yen']),
    own(`SELECT l.project_id,v.line_id,v.replacement_line_id FROM production_actual_line_voids v
      JOIN production_actual_lines l ON l.org_id=v.org_id AND l.id=v.line_id WHERE v.org_id=? AND l.project_id IN (${s})`, ['project_id', 'line_id', 'replacement_line_id']),
    own(`SELECT l.project_id,k.line_id FROM production_actual_line_checks k
      JOIN production_actual_lines l ON l.org_id=k.org_id AND l.id=k.line_id WHERE k.org_id=? AND l.project_id IN (${s})`, ['project_id', 'line_id']),
    own(`SELECT project_id,version_no,fee_placement,deficit_bearing,contract_check,party_count,fee_count,destination_count,contract_version_no
      FROM remainder_terms_versions WHERE org_id=? AND project_id IN (${s})`,
    ['project_id', 'version_no', 'fee_placement', 'deficit_bearing', 'contract_check', 'party_count', 'fee_count', 'destination_count', 'contract_version_no']),
    own(`SELECT r.project_id,r.version_no,r.seq,r.side,r.partner_id,f.legal_form,r.role,r.deficit_share_bps FROM remainder_terms_parties r
      LEFT JOIN partner_legal_forms f ON f.org_id=r.org_id AND f.partner_id=r.partner_id AND f.seq=r.legal_form_seq
      WHERE r.org_id=? AND r.project_id IN (${s})`, ['project_id', 'version_no', 'seq', 'side', 'partner_id', 'legal_form', 'role', 'deficit_share_bps']),
    own(`SELECT project_id,version_no,seq,party_seq,fee_yen FROM remainder_terms_fees WHERE org_id=? AND project_id IN (${s})`,
      ['project_id', 'version_no', 'seq', 'party_seq', 'fee_yen']),
    own(`SELECT project_id,version_no,seq,kind,party_seq,share_bps,amount_yen,pool_holding,pool_target,pool_work_id FROM remainder_terms_destinations
      WHERE org_id=? AND project_id IN (${s})`,
    ['project_id', 'version_no', 'seq', 'kind', 'party_seq', 'share_bps', 'amount_yen', 'pool_holding', 'pool_target', 'pool_work_id']),
    own(`SELECT project_id,closing_no,budget_version_no,terms_version_no,contract_version_no,fee_placement,budget_ex_tax_yen,commission_yen,self_fee_yen,own_share_yen,
        actual_ex_tax_yen,actual_line_count,remainder_yen,company_part_yen,company_keep_yen,line_count,closed_at
      FROM remainder_closings WHERE org_id=? AND project_id IN (${s})`,
    ['project_id', 'closing_no', 'budget_version_no', 'terms_version_no', 'contract_version_no', 'fee_placement', 'budget_ex_tax_yen', 'commission_yen', 'self_fee_yen',
      'own_share_yen', 'actual_ex_tax_yen', 'actual_line_count', 'remainder_yen', 'company_part_yen', 'company_keep_yen', 'line_count', 'closed_at']),
    own(`SELECT project_id,closing_no,seq,kind,destination_seq,party_seq,partner_id,role,legal_form,share_bps,amount_yen,pool_holding,pool_target,pool_work_id,yen
      FROM remainder_closing_lines WHERE org_id=? AND project_id IN (${s})`,
    ['project_id', 'closing_no', 'seq', 'kind', 'destination_seq', 'party_seq', 'partner_id', 'role', 'legal_form', 'share_bps', 'amount_yen', 'pool_holding',
      'pool_target', 'pool_work_id', 'yen']),
  ];
}

// 受託制作のお金の材料の14の読み取り（CONTRACT_MONEY_KEYS の順）と、文の頭に置く範囲（WITH）。会社への利益額は、組織の事実の文と同じ1文にまとめる
// （accounting-store。SQL の本数を10に保つ）。どの読み取りも org_id で絞る
export function contractMoneyReads(orgId, scope) {
  const withScope = (read) => ({sql: read.sql, params: [orgId, ...read.params], fields: read.fields});
  const reads = [projectBriefsStatement(orgId, SCOPE_REF), ...budgetMoneyStatements(orgId, SCOPE_REF), latestContractVersionsStatement(orgId, SCOPE_REF),
    ...expensesMoneyReads().map(withScope)];
  const cp = contractProductionScope(orgId, scope);
  return {reads, withClause: {name: CONTRACT_MONEY_SCOPE, sql: cp.sql, params: cp.params}};
}

// 14の読み取りの行（rowsByReadKind で分けたもの。CONTRACT_MONEY_KEYS の順）を、読む側の並び（版・締めの番号の順）の記録にする
export function contractMoneyRecordsFromRows(groups) {
  const byNumber = (...keys) => (a, b) => {
    for (const key of keys) {
      const d = Number(a[key]) - Number(b[key]);
      if (d) return d;
    }
    return 0;
  };
  const out = Object.fromEntries(CONTRACT_MONEY_KEYS.map((key, i) => [key, [...(groups[i] ?? [])]]));
  out.projects.sort((a, b) => (String(a.code) < String(b.code) ? -1 : String(a.code) > String(b.code) ? 1 : Number(a.id) - Number(b.id)));
  out.budgetVersions.sort(byNumber('project_id', 'version_no'));
  out.budgetFixes.sort(byNumber('project_id', 'seq'));
  out.actualLines.sort(byNumber('id'));
  out.termsVersions.sort(byNumber('project_id', 'version_no'));
  for (const key of ['termsParties', 'termsFees', 'termsDestinations']) out[key].sort(byNumber('project_id', 'version_no', 'seq'));
  out.closings.sort(byNumber('project_id', 'closing_no'));
  out.closingLines.sort(byNumber('project_id', 'closing_no', 'seq'));
  return out;
}

// 見てよい受託制作の案件の、お金の1枚の材料（予算書の版・確定の記録・版ごと区分ごとの予算書の行・契約の最新の版・実費の行と取消と確認・
// 条件の版と子の行・締めの記録と行）を1つの文で読む（会社の PL の材料）。組み立ては money-sources-model の contractMoneySourcesByProject
export async function readContractMoneyRecords(db, orgId, scope) {
  const {reads, withClause} = contractMoneyReads(orgId, scope);
  const [rows] = await db.readBatch([unionAllReads(reads, {textColumns: CONTRACT_MONEY_TEXT_COLUMNS, withClause})]);
  return contractMoneyRecordsFromRows(rowsByReadKind(rows, reads.length));
}
