// 予算書の DB の読み書き（移行 0024。要件 docs/requirements/planning/budget-book.md）。
// 版・行・検査の結果は1回の batch で書き、行と検査の結果は版の番号から版の ID を引く（版の ID を先に読まない）。
// 確定の記録の連番・版の番号の取り合いは DB のトリガーが断る（受け口が 409 にする）。変更の記録 audit_log に1行残す（金額は残さない）
const AUDIT_INSERT = 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)';
const VERSION_ID = '(SELECT v.id FROM budget_versions v WHERE v.org_id=? AND v.project_id=? AND v.version_no=?)';

export async function readBudgetProject(db, orgId, projectId) {
  return db.get('SELECT id,code,title,status FROM projects WHERE org_id=? AND id=?', [orgId, projectId]);
}

export async function readProjectTitles(db, orgId, projectIds) {
  if (!projectIds.length) return [];
  return db.all(`SELECT id,code,title FROM projects WHERE org_id=? AND id IN (${projectIds.map(() => '?').join(',')}) ORDER BY id`, [orgId, ...projectIds]);
}

export async function readProjectWorks(db, orgId, projectId) {
  return db.all('SELECT id,code,title FROM works WHERE org_id=? AND project_id=? ORDER BY id', [orgId, projectId]);
}

export async function readBudgetVersions(db, orgId, projectId) {
  return db.all(`SELECT id,version_no,source_kind,source_file_name,previous_version_id,tax_rate_bps,management_fee_yen,contingency_yen,sheet_created_on,
    header_notes,title,reason,created_by,created_at FROM budget_versions WHERE org_id=? AND project_id=? ORDER BY version_no`, [orgId, projectId]);
}

export async function readBudgetLines(db, orgId, versionId) {
  return db.all(`SELECT category_code,line_no,work_id,department_id,name,unit_price_yen,qty_milli,unit,amount_ex_tax_yen,confirmed_source,payment_month,
    source_cell,note FROM budget_version_lines WHERE org_id=? AND version_id=? ORDER BY category_code,line_no`, [orgId, versionId]);
}

// 受託制作の案件をまとめて読む文（会社の PL の受託の段と会社への利益額。会社ルートの plans/2026-11-28-production-money-line.md の手順11）。
// scope は案件の ID の副問い合わせ（案件 ID を値として並べないので、案件の数によらず3文）。予算書の版・確定の記録（版の番号つき）と、
// 版ごと・区分ごとに足した行の税抜額（残金に使う版は読む側が budgetTarget で選ぶ。額は行のままと同じ）。どの文も返す列を fields に持つ
// （expenses-store の readContractMoneyRecords が、ほかの材料と1つの文〈UNION ALL〉にまとめる）。額の計算に使わない列は読まない
export function budgetMoneyStatements(orgId, scope) {
  return [
    {sql: `SELECT project_id,id,version_no,management_fee_yen,contingency_yen,tax_rate_bps FROM budget_versions
      WHERE org_id=? AND project_id IN (${scope.sql})`, params: [orgId, ...scope.params],
    fields: ['project_id', 'id', 'version_no', 'management_fee_yen', 'contingency_yen', 'tax_rate_bps']},
    {sql: `SELECT f.project_id,f.seq,f.action,v.version_no FROM budget_fixes f
      JOIN budget_versions v ON v.org_id=f.org_id AND v.id=f.version_id WHERE f.org_id=? AND f.project_id IN (${scope.sql})`,
    params: [orgId, ...scope.params], fields: ['project_id', 'seq', 'action', 'version_no']},
    {sql: `SELECT l.version_id,l.category_code,SUM(l.amount_ex_tax_yen) AS amount_ex_tax_yen FROM budget_version_lines l
      JOIN budget_versions v ON v.org_id=l.org_id AND v.id=l.version_id WHERE l.org_id=? AND v.project_id IN (${scope.sql})
      GROUP BY l.version_id,l.category_code`, params: [orgId, ...scope.params], fields: ['version_id', 'category_code', 'amount_ex_tax_yen']},
  ];
}

export async function readBudgetCheckRuns(db, orgId, projectId) {
  return db.all(`SELECT version_id,run_no,verdict,passed,failed,checks_json,created_at FROM budget_check_runs WHERE org_id=? AND project_id=?
    ORDER BY version_id,run_no`, [orgId, projectId]);
}

export async function readBudgetFixes(db, orgId, projectId) {
  return db.all(`SELECT f.seq,f.action,f.version_id,v.version_no,f.reason,f.created_by,f.created_at FROM budget_fixes f
    JOIN budget_versions v ON v.org_id=f.org_id AND v.id=f.version_id WHERE f.org_id=? AND f.project_id=? ORDER BY f.seq`, [orgId, projectId]);
}

// 一覧（フォルダ・予算書の一覧）に要る、案件ごとの版の最大の番号・確定の記録・最新の版の最新の検査
export async function readBudgetSummaries(db, orgId, projectIds) {
  if (!projectIds.length) return {versions: [], fixes: [], runs: []};
  const marks = projectIds.map(() => '?').join(',');
  const [versions, fixes, runs] = await Promise.all([
    db.all(`SELECT id,project_id,version_no,source_kind,management_fee_yen,contingency_yen,tax_rate_bps,created_at FROM budget_versions
      WHERE org_id=? AND project_id IN (${marks}) ORDER BY project_id,version_no`, [orgId, ...projectIds]),
    db.all(`SELECT f.project_id,f.seq,f.action,f.version_id,v.version_no FROM budget_fixes f JOIN budget_versions v ON v.org_id=f.org_id AND v.id=f.version_id
      WHERE f.org_id=? AND f.project_id IN (${marks}) ORDER BY f.project_id,f.seq`, [orgId, ...projectIds]),
    db.all(`SELECT r.project_id,r.version_id,r.verdict,r.failed,r.checks_json FROM budget_check_runs r WHERE r.org_id=? AND r.project_id IN (${marks})
      AND r.run_no=(SELECT MAX(x.run_no) FROM budget_check_runs x WHERE x.org_id=r.org_id AND x.version_id=r.version_id)`, [orgId, ...projectIds]),
  ]);
  return {versions, fixes, runs};
}

export async function readVersionLinesFor(db, orgId, versionIds) {
  if (!versionIds.length) return [];
  return db.all(`SELECT version_id,category_code,amount_ex_tax_yen FROM budget_version_lines WHERE org_id=? AND version_id IN (${versionIds.map(() => '?').join(',')})`,
    [orgId, ...versionIds]);
}

// 版・行・最初の検査の結果を1回の batch で足す。version は受け口が整えた値
export async function addBudgetVersion(db, orgId, projectId, version, {createdBy}) {
  const statements = [
    {sql: `INSERT INTO budget_versions(org_id,project_id,version_no,source_kind,source_file_name,previous_version_id,tax_rate_bps,management_fee_yen,contingency_yen,
      sheet_created_on,header_notes,title,reason,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    params: [orgId, projectId, version.versionNo, version.sourceKind, version.sourceFileName ?? null, version.previousVersionId ?? null, version.taxRateBps,
      version.managementFeeYen, version.contingencyYen, version.sheetCreatedOn ?? null, version.headerNotes ?? null, version.title ?? null, version.reason, createdBy]},
    ...version.lines.map((line) => ({
      sql: `INSERT INTO budget_version_lines(org_id,project_id,version_id,category_code,line_no,work_id,department_id,name,unit_price_yen,qty_milli,unit,
        amount_ex_tax_yen,confirmed_source,payment_month,source_cell,note) VALUES(?,?,${VERSION_ID},?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      params: [orgId, projectId, orgId, projectId, version.versionNo, line.categoryCode, line.lineNo, line.workId ?? null, line.departmentId ?? null, line.name,
        line.unitPriceYen ?? null, line.qtyMilli ?? null, line.unit ?? null, line.amountExTaxYen, line.confirmedSource, line.paymentMonth ?? null,
        line.sourceCell ?? null, line.note ?? null]})),
    ...version.lines.flatMap((line) => (line.breakdown?.items ?? []).map((item) => ({
      sql: `INSERT INTO budget_line_items(org_id,project_id,version_id,category_code,line_no,item_no,breakdown_sheet,label,qty_milli,unit_price_yen,amount_ex_tax_yen,casting_ref,source_cell,note)
        VALUES(?,?,${VERSION_ID},?,?,?,?,?,?,?,?,?,?,?)`,
      params: [orgId, projectId, orgId, projectId, version.versionNo, line.categoryCode, line.lineNo, item.itemNo, line.breakdown.sheet, item.label, item.qtyMilli ?? null,
        item.unitPriceYen ?? null, item.amountExTaxYen, item.castingRef ?? null, item.sourceCell ?? null, item.note ?? null]}))),
    ...(version.templateVersionId ? [{sql: `INSERT INTO budget_version_templates(org_id,project_id,version_id,template_version_id) VALUES(?,?,${VERSION_ID},?)`,
      params: [orgId, projectId, orgId, projectId, version.versionNo, version.templateVersionId]}] : []),
    // 予算書 xlsx から読んだ版は、読んだ定義の版を結び付ける（承認していない版は DB のトリガー budget_version_reads_approved が断る）
    ...(version.readVersionId ? [{sql: `INSERT INTO budget_version_reads(org_id,project_id,version_id,read_version_id) VALUES(?,?,${VERSION_ID},?)`,
      params: [orgId, projectId, orgId, projectId, version.versionNo, version.readVersionId]}] : []),
    checkRunStatement(orgId, projectId, version.versionNo, 1, version.check, createdBy),
    {sql: AUDIT_INSERT, params: [orgId, createdBy, 'append', 'budget_version', `${projectId}:${version.versionNo}`,
      JSON.stringify({projectId, versionNo: version.versionNo, sourceKind: version.sourceKind, lineCount: version.lines.length,
        ...(version.readVersionId ? {readVersionId: version.readVersionId} : {}),
        ...(version.skippedDefinitions?.length ? {skippedDefinitions: version.skippedDefinitions.map(({name, versionNo, readVersionId}) => ({name, versionNo, readVersionId}))} : {})})]},
  ];
  await db.batch(statements);
  return version.versionNo;
}

function checkRunStatement(orgId, projectId, versionNo, runNo, check, createdBy) {
  return {sql: `INSERT INTO budget_check_runs(org_id,project_id,version_id,run_no,verdict,passed,failed,checks_json,created_by) VALUES(?,?,${VERSION_ID},?,?,?,?,?,?)`,
    params: [orgId, projectId, orgId, projectId, versionNo, runNo, check.verdict, check.passed, check.failed, JSON.stringify(check.checks), createdBy]};
}

// 確定・取り消しの記録を1行足す（seq は読んだ最後の番号の次。取り合いは budget_fixes_sequence が断る）
export async function addBudgetFix(db, orgId, projectId, {seq, action, versionId, versionNo, reason}, {createdBy}) {
  await db.batch([
    {sql: 'INSERT INTO budget_fixes(org_id,project_id,seq,action,version_id,reason,created_by) VALUES(?,?,?,?,?,?,?)',
      params: [orgId, projectId, seq, action, versionId, reason, createdBy]},
    {sql: AUDIT_INSERT, params: [orgId, createdBy, action === 'fix' ? 'fix' : 'void', 'budget_fix', `${projectId}:${seq}`, JSON.stringify({projectId, versionNo, action})]},
  ]);
}

// ---- 型（テンプレ）と行の内訳（移行 0028）----

export async function readLineItems(db, orgId, versionId) {
  return db.all(`SELECT category_code,line_no,item_no,breakdown_sheet,label,qty_milli,unit_price_yen,amount_ex_tax_yen,casting_ref,source_cell,note
    FROM budget_line_items WHERE org_id=? AND version_id=? ORDER BY category_code,line_no,item_no`, [orgId, versionId]);
}

export async function readVersionTemplate(db, orgId, versionId) {
  return db.get(`SELECT t.id AS template_id,t.name,tv.version_no FROM budget_version_templates bt JOIN budget_template_versions tv ON tv.org_id=bt.org_id AND tv.id=bt.template_version_id
    JOIN budget_templates t ON t.org_id=tv.org_id AND t.id=tv.template_id WHERE bt.org_id=? AND bt.version_id=?`, [orgId, versionId]);
}

export async function readBudgetTemplates(db, orgId) {
  return db.all(`SELECT t.id,t.name,t.created_at,v.id AS version_id,v.version_no,v.created_at AS version_created_at,v.reason,
      (SELECT COUNT(*) FROM budget_template_items i WHERE i.org_id=v.org_id AND i.template_version_id=v.id) AS item_count,
      (SELECT COUNT(*) FROM budget_template_items i WHERE i.org_id=v.org_id AND i.template_version_id=v.id AND i.breakdown_sheet IS NOT NULL) AS breakdown_count
    FROM budget_templates t JOIN budget_template_versions v ON v.org_id=t.org_id AND v.template_id=t.id
      AND v.version_no=(SELECT MAX(x.version_no) FROM budget_template_versions x WHERE x.org_id=t.org_id AND x.template_id=t.id)
    WHERE t.org_id=? ORDER BY t.name`, [orgId]);
}

export async function readBudgetTemplate(db, orgId, templateId) {
  return db.get('SELECT id,name,created_at FROM budget_templates WHERE org_id=? AND id=?', [orgId, templateId]);
}

export async function readTemplateVersions(db, orgId, templateId) {
  return db.all(`SELECT id,version_no,source_kind,source_file_name,source_project_id,source_budget_version_id,reason,created_by,created_at
    FROM budget_template_versions WHERE org_id=? AND template_id=? ORDER BY version_no`, [orgId, templateId]);
}

export async function readTemplateItems(db, orgId, templateVersionId) {
  return db.all(`SELECT category_code,line_no,name,unit,unit_price_yen,qty_milli,breakdown_sheet,note FROM budget_template_items
    WHERE org_id=? AND template_version_id=? ORDER BY category_code,line_no`, [orgId, templateVersionId]);
}

// 型を xlsx から作るときに飛ばした読み取りの定義（名前と版だけ。定義の中身は残さない）
const skippedOf = (source) => (source.skippedDefinitions?.length ? {skippedDefinitions: source.skippedDefinitions.map(({name, versionNo, readVersionId}) => ({name, versionNo, readVersionId}))} : {});

const TEMPLATE_VERSION_ID = '(SELECT v.id FROM budget_template_versions v WHERE v.org_id=? AND v.template_id=? AND v.version_no=?)';

function templateItemStatements(orgId, templateId, versionNo, items) {
  return items.map((item) => ({sql: `INSERT INTO budget_template_items(org_id,template_version_id,category_code,line_no,name,unit,unit_price_yen,qty_milli,breakdown_sheet,note)
    VALUES(?,${TEMPLATE_VERSION_ID},?,?,?,?,?,?,?,?)`, params: [orgId, orgId, templateId, versionNo, item.categoryCode, item.lineNo, item.name, item.unit ?? null,
    item.unitPriceYen ?? null, item.qtyMilli ?? null, item.breakdownSheet ?? null, item.note ?? null]}));
}

// 型を新しく作る（型と版1と費目を1回の batch で）
// 型の ID は名前から引く（型・版・費目を1回の batch で書き、途中で落ちたら何も残さない）
export async function addBudgetTemplate(db, orgId, {name, source, items, reason}, {createdBy}) {
  const templateId = `(SELECT t.id FROM budget_templates t WHERE t.org_id=${Number(orgId)} AND t.name=?)`;
  await db.batch([
    {sql: 'INSERT INTO budget_templates(org_id,name,created_by) VALUES(?,?,?)', params: [orgId, name, createdBy]},
    {sql: `INSERT INTO budget_template_versions(org_id,template_id,version_no,source_kind,source_file_name,source_project_id,source_budget_version_id,reason,created_by)
      VALUES(?,${templateId},1,?,?,?,?,?,?)`, params: [orgId, name, source.kind, source.fileName ?? null, source.projectId ?? null, source.budgetVersionId ?? null, reason, createdBy]},
    ...items.map((item) => ({sql: `INSERT INTO budget_template_items(org_id,template_version_id,category_code,line_no,name,unit,unit_price_yen,qty_milli,breakdown_sheet,note)
      VALUES(?,(SELECT v.id FROM budget_template_versions v WHERE v.org_id=? AND v.version_no=1 AND v.template_id=${templateId}),?,?,?,?,?,?,?,?)`,
    params: [orgId, orgId, name, item.categoryCode, item.lineNo, item.name, item.unit ?? null, item.unitPriceYen ?? null, item.qtyMilli ?? null, item.breakdownSheet ?? null, item.note ?? null]})),
    {sql: 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)',
      params: [orgId, createdBy, 'append', 'budget_template', name, JSON.stringify({itemCount: items.length, source: source.kind, ...skippedOf(source)})]},
  ]);
  return Number((await db.get('SELECT id FROM budget_templates WHERE org_id=? AND name=?', [orgId, name])).id);
}

export async function addTemplateVersion(db, orgId, templateId, {versionNo, source, items, reason}, {createdBy}) {
  await db.batch([
    {sql: `INSERT INTO budget_template_versions(org_id,template_id,version_no,source_kind,source_file_name,source_project_id,source_budget_version_id,reason,created_by)
      VALUES(?,?,?,?,?,?,?,?,?)`, params: [orgId, templateId, versionNo, source.kind, source.fileName ?? null, source.projectId ?? null, source.budgetVersionId ?? null, reason, createdBy]},
    ...templateItemStatements(orgId, templateId, versionNo, items),
    {sql: 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)',
      params: [orgId, createdBy, 'append', 'budget_template_version', `${templateId}:${versionNo}`, JSON.stringify({templateId, versionNo, itemCount: items.length, source: source.kind, ...skippedOf(source)})]},
  ]);
}

// ---- 読み取りの定義（移行 0066・0067。要件 FR-PLAN-BUDGET-035〜041）----

// 組織の定義の版をすべて、版ごとの最後の判定（承認・差し戻し。無ければ NULL）と一緒に読む。使用中の版を選ぶのは budget-read-model.mjs の inUseReadVersions
export async function readBudgetReadVersions(db, orgId) {
  return db.all(`SELECT p.id AS profile_id,p.name AS profile_name,v.id AS version_id,v.version_no,v.definition_json,v.definition_hash,
      (SELECT a.action FROM budget_read_approvals a WHERE a.org_id=v.org_id AND a.version_id=v.id ORDER BY a.seq DESC LIMIT 1) AS latest_action
    FROM budget_read_profiles p JOIN budget_read_versions v ON v.org_id=p.org_id AND v.profile_id=p.id
    WHERE p.org_id=? ORDER BY p.id,v.version_no`, [orgId]);
}

// 定義の初期値（種）を組織に入れる。定義・版1・初期値の承認を、移行 0067 と同じ文で1回の batch に入れる（同じ名前の定義・版・判定があれば入れない）。
// seeds は [{name, reason, definitionJson, definitionHash}]（受け口が budget-read-seeds.mjs から作る）。
// 変更の記録 audit_log に、入れるきっかけになった利用者で1行残す（組織と件数だけ。定義の中身は残さない）
export async function addBudgetReadSeeds(db, orgId, seeds, {createdBy}) {
  await db.batch([...seeds.flatMap((seed) => [
    {sql: `INSERT INTO budget_read_profiles(org_id,name,source) SELECT o.id,?,'seed' FROM organizations o
      WHERE o.id=? AND NOT EXISTS(SELECT 1 FROM budget_read_profiles p WHERE p.org_id=o.id AND p.name=?)`, params: [seed.name, orgId, seed.name]},
    {sql: `INSERT INTO budget_read_versions(org_id,profile_id,version_no,definition_json,definition_hash,source,reason)
      SELECT p.org_id,p.id,1,?,?,'seed',? FROM budget_read_profiles p
      WHERE p.org_id=? AND p.name=? AND p.source='seed' AND NOT EXISTS(SELECT 1 FROM budget_read_versions v WHERE v.org_id=p.org_id AND v.profile_id=p.id)`,
    params: [seed.definitionJson, seed.definitionHash, seed.reason, orgId, seed.name]},
    {sql: `INSERT INTO budget_read_approvals(org_id,version_id,seq,action,source,reason)
      SELECT v.org_id,v.id,1,'approve','seed',? FROM budget_read_versions v JOIN budget_read_profiles p ON p.org_id=v.org_id AND p.id=v.profile_id
      WHERE v.org_id=? AND p.name=? AND v.version_no=1 AND v.source='seed' AND NOT EXISTS(SELECT 1 FROM budget_read_approvals a WHERE a.org_id=v.org_id AND a.version_id=v.id)`,
    params: [SEED_APPROVAL_REASON, orgId, seed.name]},
  ]), {sql: AUDIT_INSERT, params: [orgId, createdBy, 'append', 'budget_read_seed', String(orgId), JSON.stringify({orgId, definitionCount: seeds.length})]}]);
}
export const SEED_APPROVAL_REASON = '初期値: コードに直書きしていた書式を写したもの（人の承認ではない）';

// 予算書の版を読んだ定義の版（名前・版の番号・指紋）。xlsx から読んでいない版は null
export async function readVersionReadDefinition(db, orgId, versionId) {
  return db.get(`SELECT p.name,rv.version_no,rv.definition_hash FROM budget_version_reads r
    JOIN budget_read_versions rv ON rv.org_id=r.org_id AND rv.id=r.read_version_id JOIN budget_read_profiles p ON p.org_id=rv.org_id AND p.id=rv.profile_id
    WHERE r.org_id=? AND r.version_id=?`, [orgId, versionId]);
}

// ---- 読み取りの定義の版を足す・予行する・判定する（移行 0066・0070。要件 FR-PLAN-BUDGET-044〜050）----

// 定義の一覧に要る版（定義・版の番号・最後の判定・予行の回数）と、定義の版で読んだ予算書の版ごとの最新の検査
export async function readBudgetReadOverview(db, orgId) {
  const [versions, books] = await Promise.all([
    db.all(`SELECT p.id AS profile_id,p.name AS profile_name,p.source AS profile_source,v.id AS version_id,v.version_no,
        (SELECT a.action FROM budget_read_approvals a WHERE a.org_id=v.org_id AND a.version_id=v.id ORDER BY a.seq DESC LIMIT 1) AS latest_action,
        (SELECT COUNT(*) FROM budget_read_previews r WHERE r.org_id=v.org_id AND r.read_version_id=v.id) AS preview_count
      FROM budget_read_profiles p JOIN budget_read_versions v ON v.org_id=p.org_id AND v.profile_id=p.id WHERE p.org_id=? ORDER BY p.id,v.version_no`, [orgId]),
    db.all(`SELECT rv.profile_id,bv.created_at,r.checks_json FROM budget_version_reads br
      JOIN budget_read_versions rv ON rv.org_id=br.org_id AND rv.id=br.read_version_id
      JOIN budget_versions bv ON bv.org_id=br.org_id AND bv.id=br.version_id
      JOIN budget_check_runs r ON r.org_id=br.org_id AND r.version_id=br.version_id
        AND r.run_no=(SELECT MAX(x.run_no) FROM budget_check_runs x WHERE x.org_id=r.org_id AND x.version_id=r.version_id)
      WHERE br.org_id=? ORDER BY rv.profile_id,bv.id`, [orgId]),
  ]);
  return {versions, books};
}

export async function readBudgetReadProfile(db, orgId, profileId) {
  return db.get('SELECT id,name,source,created_by,created_at FROM budget_read_profiles WHERE org_id=? AND id=?', [orgId, profileId]);
}

// 定義の版（中身・指紋・足した人の表示名）を番号の順に
export async function readBudgetReadProfileVersions(db, orgId, profileId) {
  return db.all(`SELECT v.id,v.version_no,v.definition_json,v.definition_hash,v.source,v.reason,v.created_by,u.display_name AS created_by_name,v.created_at
    FROM budget_read_versions v LEFT JOIN users u ON u.id=v.created_by WHERE v.org_id=? AND v.profile_id=? ORDER BY v.version_no`, [orgId, profileId]);
}

// 定義の版の判定（承認・差し戻し）を版と連番の順に
export async function readBudgetReadDecisions(db, orgId, profileId) {
  return db.all(`SELECT a.version_id,v.version_no,a.seq,a.action,a.source,a.reason,a.created_by,u.display_name AS created_by_name,a.created_at
    FROM budget_read_approvals a JOIN budget_read_versions v ON v.org_id=a.org_id AND v.id=a.version_id LEFT JOIN users u ON u.id=a.created_by
    WHERE a.org_id=? AND v.profile_id=? ORDER BY v.version_no,a.seq`, [orgId, profileId]);
}

// 定義の版の予行（見本の原本・比べた版・指紋・件数）を版と回の順に
export async function readBudgetReadPreviews(db, orgId, profileId) {
  return db.all(`SELECT r.read_version_id,v.version_no,r.run_no,r.source_document_id,r.baseline_read_version_id,b.version_no AS baseline_version_no,
      r.result_hash,r.summary_json,r.created_by,u.display_name AS created_by_name,r.created_at
    FROM budget_read_previews r JOIN budget_read_versions v ON v.org_id=r.org_id AND v.id=r.read_version_id
    LEFT JOIN budget_read_versions b ON b.org_id=r.org_id AND b.id=r.baseline_read_version_id LEFT JOIN users u ON u.id=r.created_by
    WHERE r.org_id=? AND v.profile_id=? ORDER BY v.version_no,r.run_no`, [orgId, profileId]);
}

// 変更の記録の詳細: 定義の中身は残さない（名前は利用者が付けた業務の語なので ID と番号だけ）。AI（サービストークン）が書いたかを残す
const via = (authKind) => (authKind === 'service_token' ? {via: 'service_token'} : {});

// 定義を新しく作る（定義と版1を1回の batch で。定義の ID は名前から引く）。同じ名前の定義は一意の制約が断る
export async function addBudgetReadProfile(db, orgId, {name, definitionJson, definitionHash, reason}, {createdBy, authKind}) {
  const profileId = `(SELECT p.id FROM budget_read_profiles p WHERE p.org_id=${Number(orgId)} AND p.name=?)`;
  await db.batch([
    {sql: "INSERT INTO budget_read_profiles(org_id,name,source,created_by) VALUES(?,?,'member',?)", params: [orgId, name, createdBy]},
    {sql: `INSERT INTO budget_read_versions(org_id,profile_id,version_no,definition_json,definition_hash,source,reason,created_by)
      VALUES(?,${profileId},1,?,?,'member',?,?)`, params: [orgId, name, definitionJson, definitionHash, reason, createdBy]},
    {sql: `INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json)
      SELECT ?,?,'append','budget_read_version',CAST(p.id AS TEXT)||':1',? FROM budget_read_profiles p WHERE p.org_id=? AND p.name=?`,
    params: [orgId, createdBy, JSON.stringify({versionNo: 1, newProfile: true, definitionHash, ...via(authKind)}), orgId, name]},
  ]);
  return Number((await db.get('SELECT id FROM budget_read_profiles WHERE org_id=? AND name=?', [orgId, name])).id);
}

// 既存の定義に版を足す（番号の取り合いは budget_read_versions_sequence が断る）
export async function addBudgetReadVersion(db, orgId, profileId, {versionNo, definitionJson, definitionHash, reason}, {createdBy, authKind}) {
  await db.batch([
    {sql: `INSERT INTO budget_read_versions(org_id,profile_id,version_no,definition_json,definition_hash,source,reason,created_by)
      VALUES(?,?,?,?,?,'member',?,?)`, params: [orgId, profileId, versionNo, definitionJson, definitionHash, reason, createdBy]},
    {sql: AUDIT_INSERT, params: [orgId, createdBy, 'append', 'budget_read_version', `${profileId}:${versionNo}`,
      JSON.stringify({profileId, versionNo, definitionHash, ...via(authKind)})]},
  ]);
}

// 予行を1回足す（回の取り合いは budget_read_previews_sequence が断る）。見本の原本は source_documents の ID で指す
export async function addBudgetReadPreview(db, orgId, {profileId, versionNo, readVersionId, runNo, sourceDocumentId, baselineReadVersionId, resultHash, summary},
  {createdBy, authKind}) {
  await db.batch([
    {sql: `INSERT INTO budget_read_previews(org_id,read_version_id,run_no,source_document_id,baseline_read_version_id,result_hash,summary_json,created_by)
      VALUES(?,?,?,?,?,?,?,?)`, params: [orgId, readVersionId, runNo, sourceDocumentId, baselineReadVersionId ?? null, resultHash, JSON.stringify(summary), createdBy]},
    {sql: AUDIT_INSERT, params: [orgId, createdBy, 'append', 'budget_read_preview', `${profileId}:${versionNo}:${runNo}`,
      JSON.stringify({profileId, versionNo, runNo, sourceDocumentId, resultHash, ...via(authKind)})]},
  ]);
}

// 判定（承認・差し戻し）を1行足す（連番の取り合いは budget_read_approvals_sequence と一意の制約が断る）
// 承認は、同じ batch の先頭で「最後の予行の回が見た回のまま」「使用中の版（この版を除く承認の最新）が予行で比べた版のまま」を確かめ、
// 違えば transaction_guards の CHECK で batch ごと止める（受け口が読んでから書くまでの間に予行・判定が入った場合。受け口は 409 にする）
const DECISION_GUARD = `INSERT INTO transaction_guards(value) SELECT 0 WHERE
  COALESCE((SELECT MAX(p.run_no) FROM budget_read_previews p WHERE p.org_id=? AND p.read_version_id=?),0)<>?
  OR COALESCE((SELECT v.id FROM budget_read_versions v WHERE v.org_id=? AND v.profile_id=? AND v.id<>?
    AND (SELECT a.action FROM budget_read_approvals a WHERE a.org_id=v.org_id AND a.version_id=v.id ORDER BY a.seq DESC LIMIT 1)='approve'
    ORDER BY v.version_no DESC LIMIT 1),0)<>?`;

export async function addBudgetReadDecision(db, orgId, {profileId, versionNo, versionId, seq, action, reason, previewRunNo, resultHash, baselineReadVersionId}, {createdBy}) {
  await db.batch([
    ...(action === 'approve' ? [{sql: DECISION_GUARD, params: [orgId, versionId, previewRunNo, orgId, profileId, versionId, baselineReadVersionId ?? 0]}] : []),
    {sql: `INSERT INTO budget_read_approvals(org_id,version_id,seq,action,source,reason,created_by) VALUES(?,?,?,?,'member',?,?)`,
      params: [orgId, versionId, seq, action, reason, createdBy]},
    {sql: AUDIT_INSERT, params: [orgId, createdBy, action, 'budget_read_version', `${profileId}:${versionNo}`,
      JSON.stringify({profileId, versionNo, seq, previewRunNo: previewRunNo ?? null, resultHash: resultHash ?? null})]},
  ]);
}
