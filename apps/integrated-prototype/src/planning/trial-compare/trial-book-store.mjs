// 企画の売上試算の写し（移行 20261127T0405_planning_trial_books の4表）の DB の読み書き。要件 docs/requirements/planning/trial-compare.md。
// 版と子の行（シナリオ・流通の内訳・月）は1回の batch で書く。子の行は版の番号から版の ID を引き（版の ID を先に読まない）、
// 行の数によらず表ごとに1文（json_each）で入れる（D1 の1回の batch は500文まで）。版の番号の取り合いは DB のトリガーが断る（受け口が 409 にする）。
// 変更の記録 audit_log に1行残す（金額は残さない）。読み書きはどれも org_id で絞る
const AUDIT_INSERT = 'INSERT INTO audit_log(org_id,user_id,action,entity_type,entity_id,detail_json) VALUES(?,?,?,?,?,?)';
const BOOK_ID = '(SELECT b.id FROM planning_trial_books b WHERE b.org_id=? AND b.project_id=? AND b.version_no=?)';

// 案件ごとの写しの版の頭（古い順）
export async function readTrialBookHeads(db, orgId, projectIds) {
  if (!projectIds.length) return [];
  return db.all(`SELECT b.id,b.project_id,b.version_no,b.form,b.document_id,b.horizon_from,b.horizon_to,b.reason,b.created_at,s.file_name
    FROM planning_trial_books b JOIN source_documents s ON s.org_id=b.org_id AND s.id=b.document_id
    WHERE b.org_id=? AND b.project_id IN (${projectIds.map(() => '?').join(',')}) ORDER BY b.project_id,b.version_no`, [orgId, ...projectIds]);
}

// 1つの版の子の行
export async function readTrialBookParts(db, orgId, bookId) {
  const p = [orgId, bookId];
  const [scenarios, channels, months] = await Promise.all([
    db.all('SELECT scenario_no,label,schedule_label,revenue_yen,total_cost_yen FROM planning_trial_book_scenarios WHERE org_id=? AND version_id=? ORDER BY scenario_no', p),
    db.all('SELECT scenario_no,line_no,label,amount_yen FROM planning_trial_book_channels WHERE org_id=? AND version_id=? ORDER BY scenario_no,line_no', p),
    db.all('SELECT scenario_no,month,paid_in_yen,investment_yen FROM planning_trial_book_months WHERE org_id=? AND version_id=? ORDER BY scenario_no,month', p),
  ]);
  return {scenarios, channels, months};
}

// この案件で、この原本から作った版があるか
export async function readTrialBookByDocument(db, orgId, projectId, documentId) {
  return db.get('SELECT id,version_no FROM planning_trial_books WHERE org_id=? AND project_id=? AND document_id=?', [orgId, projectId, documentId]);
}

// 案件の企画の試算の原本（planning_documents の kind='trial'）か
export async function isProjectTrialDocument(db, orgId, projectId, documentId) {
  const row = await db.get(`SELECT 1 AS ok FROM planning_documents WHERE org_id=? AND project_id=? AND document_id=? AND kind='trial'`, [orgId, projectId, documentId]);
  return Boolean(row);
}

// 写しの版を1つ足す。book は trial-book-model.mjs の readTrialWorkbook の返り値に versionNo・documentId・reason を足したもの
export async function addTrialBook(db, orgId, projectId, book, {createdBy}) {
  const key = [orgId, projectId, book.versionNo];
  const scenarios = book.scenarios.map((s) => ({n: s.scenarioNo, label: s.label, schedule: s.scheduleLabel, revenue: s.revenueYen, cost: s.totalCostYen}));
  const channels = book.scenarios.flatMap((s) => s.channels.map((row) => ({n: s.scenarioNo, line: row.lineNo, label: row.label, amount: row.amountYen})));
  const months = book.scenarios.flatMap((s) => s.months.map((row) => ({n: s.scenarioNo, month: row.month, paid: row.paidInYen, invest: row.investmentYen})));
  await db.batch([
    {sql: `INSERT INTO planning_trial_books(org_id,project_id,version_no,form,document_id,horizon_from,horizon_to,reason,created_by) VALUES(?,?,?,?,?,?,?,?,?)`,
      params: [orgId, projectId, book.versionNo, book.form, book.documentId, book.horizon.from, book.horizon.to, book.reason, createdBy]},
    {sql: `INSERT INTO planning_trial_book_scenarios(org_id,project_id,version_id,scenario_no,label,schedule_label,revenue_yen,total_cost_yen)
      SELECT ?,?,${BOOK_ID},CAST(json_extract(j.value,'$.n') AS INTEGER),json_extract(j.value,'$.label'),json_extract(j.value,'$.schedule'),
        CAST(json_extract(j.value,'$.revenue') AS INTEGER),CAST(json_extract(j.value,'$.cost') AS INTEGER) FROM json_each(?) j`,
      params: [orgId, projectId, ...key, JSON.stringify(scenarios)]},
    ...(channels.length ? [{sql: `INSERT INTO planning_trial_book_channels(org_id,version_id,scenario_no,line_no,label,amount_yen)
      SELECT ?,${BOOK_ID},CAST(json_extract(j.value,'$.n') AS INTEGER),CAST(json_extract(j.value,'$.line') AS INTEGER),json_extract(j.value,'$.label'),
        CAST(json_extract(j.value,'$.amount') AS INTEGER) FROM json_each(?) j`,
      params: [orgId, ...key, JSON.stringify(channels)]}] : []),
    ...(months.length ? [{sql: `INSERT INTO planning_trial_book_months(org_id,version_id,scenario_no,month,paid_in_yen,investment_yen)
      SELECT ?,${BOOK_ID},CAST(json_extract(j.value,'$.n') AS INTEGER),json_extract(j.value,'$.month'),CAST(json_extract(j.value,'$.paid') AS INTEGER),
        CAST(json_extract(j.value,'$.invest') AS INTEGER) FROM json_each(?) j`,
      params: [orgId, ...key, JSON.stringify(months)]}] : []),
    {sql: AUDIT_INSERT, params: [orgId, createdBy, 'append', 'planning_trial_book', `${projectId}:${book.versionNo}`,
      JSON.stringify({projectId, versionNo: book.versionNo, documentId: book.documentId, form: book.form, scenarioCount: scenarios.length})]},
  ]);
  return book.versionNo;
}
