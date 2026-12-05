import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrateReportFamilies } from './local-migrations.mjs';
import { migrateMgCloseDays } from './mg-migration.mjs';
import { migrateCommitteeChannels } from './committee-channel-migration.mjs';
import { attachDbError } from './data-platform/db-errors.mjs';
import { assertReadBatch } from './data-platform/pg-db.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const schemaSql = readFileSync(resolve(here, 'schema.sql'), 'utf8');
export const reportingSql = readFileSync(resolve(here, 'reporting.sql'), 'utf8');
export const distributionMasterSql = readFileSync(resolve(here, 'distribution-master.sql'), 'utf8');
export const catalogSql = readFileSync(resolve(here, 'catalog.sql'), 'utf8');
export const workflowSql = readFileSync(resolve(here, 'workflow.sql'), 'utf8');
export const mgSql = readFileSync(resolve(here, 'mg.sql'), 'utf8');
export const taxSql = readFileSync(resolve(here, 'tax.sql'), 'utf8');
export const workbenchSql = readFileSync(resolve(here, 'workbench.sql'), 'utf8');
export const channelSalesSql = readFileSync(resolve(here, 'channel-sales.sql'), 'utf8');
export const sourceControlsSql = readFileSync(resolve(here, 'source-controls.sql'), 'utf8');

export const broadcastSql = readFileSync(resolve(here, 'broadcast.sql'), 'utf8');
export const productionSql = readFileSync(resolve(here, 'production.sql'), 'utf8');
export const reportDimensionsSql = readFileSync(resolve(here, 'report-dimensions.sql'), 'utf8');

export const rightsPaymentsSql = readFileSync(resolve(here, 'rights-payments.sql'), 'utf8');
export const committeeFinanceSql = readFileSync(resolve(here, 'committee-finance.sql'), 'utf8');
export const jointCommitteeSql = readFileSync(resolve(here, 'committee-joint.sql'), 'utf8');
// 使いやすさ改修の追加表。D1 へは migrations/0002_ux_extensions.sql（scripts/build-ux-migration.mjs がこの順で連結）で適用する。
export const UX_SQL_FILES = Object.freeze(['ux-extensions.sql', 'report-issuance.sql', 'progress/expected-reports.sql']);
export const uxExtensionsSql = UX_SQL_FILES.map((name) => readFileSync(resolve(here, name), 'utf8')).join('\n');
// ロイヤリティ・製作委員会の月次・原本の付け替え（2026-09-25）の追加表。D1 へは migrations/0003_royalty_committee.sql（同じスクリプトが連結）で適用する。
export const R3_SQL_FILES = Object.freeze(['royalty/royalty.sql', 'committee/committee-extras.sql', 'sales-source.sql', 'session-org.sql']);
export const r3ExtensionsSql = R3_SQL_FILES.map((name) => readFileSync(resolve(here, name), 'utf8')).join('\n');
// 営業基幹・全作品のウィンドウ・取引先別リスト・売上集計シート（2026-09-25）の追加表。D1 へは migrations/0004_eigyo_sales_sheet.sql
// （同じスクリプトが連結）で適用する。後から足す表は、この一覧の後ろに足して node scripts/build-ux-migration.mjs で 0004 を作り直す
export const R4_SQL_FILES = Object.freeze(['sales-ops/release-windows.sql', 'sales-ops/partner-lists.sql', 'sales-sheet/sales-sheet.sql', 'sales-ops/distribution-additions.sql']);
export const r4ExtensionsSql = R4_SQL_FILES.map((name) => readFileSync(resolve(here, name), 'utf8')).join('\n');
// 営業基幹の提案資料（2026-09-26）の追加表（提案資料に出す作品情報の版）。D1 へは migrations/0005_sales_proposals.sql
// （同じスクリプトが連結）で適用する。0004 の後に当てる
export const R5_SQL_FILES = Object.freeze(['sales-ops/proposal-profiles.sql']);
export const r5ExtensionsSql = R5_SQL_FILES.map((name) => readFileSync(resolve(here, name), 'utf8')).join('\n');
// 番販・放送の放送履歴表・アベイルズリスト・放送ウィンドウ提案（2026-09-26）の追加表（放送局の種別・明細ごとの許諾回数とホールドバック）。
// D1 へは migrations/0006_broadcast_windows.sql（同じスクリプトが連結）で適用する。0004 の後に当てる（取引先別リストの明細を参照する）
export const R6_SQL_FILES = Object.freeze(['broadcast/broadcast-windows.sql']);
export const r6ExtensionsSql = R6_SQL_FILES.map((name) => readFileSync(resolve(here, name), 'utf8')).join('\n');
// PL・BS（管理会計の試算）の法人情報・勘定科目・手入力の額・経費の出金・出資の払込（2026-09-26）の追加表。D1 へは migrations/0007_pl_bs.sql
// （同じスクリプトが連結）で適用する。0006 の後に当てる（どれも追加だけ）
export const R7_SQL_FILES = Object.freeze(['pl-bs/pl-bs.sql']);
export const r7ExtensionsSql = R7_SQL_FILES.map((name) => readFileSync(resolve(here, name), 'utf8')).join('\n');
// 放送ウィンドウ提案から作った放送枠の下書きの記録と、合意に至らず削除した記録（2026-09-26）の追加表。D1 へは migrations/0008_broadcast_proposal_drafts.sql
// （同じスクリプトが連結）で適用する。0007 の後に当てる（放送枠・取引先・商品を参照する。どれも追加だけ）
export const R8_SQL_FILES = Object.freeze(['broadcast/proposal-drafts.sql']);
export const r8ExtensionsSql = R8_SQL_FILES.map((name) => readFileSync(resolve(here, name), 'utf8')).join('\n');
export const R9_SQL_FILES = Object.freeze(['master-extensions/work-master.sql', 'master-extensions/product-master.sql']);
export const r9ExtensionsSql = R9_SQL_FILES.map((name) => readFileSync(resolve(here, name), 'utf8')).join('\n');

export const R10_SQL_FILES = Object.freeze(['expense-accounting/expense-accounting.sql', 'expense-sheet/expense-sheet.sql', 'expense-sheet/expense-import.sql']);
export const r10ExtensionsSql = R10_SQL_FILES.map(name => readFileSync(resolve(here,name),'utf8')).join('\n');
// 案件の型・稼ぎ方・段階（フェーズ1 #10）。表の定義の正本は移行のファイル（0011 と同じ）。projects に列を足す移行なので、
// 手元の DB にも D1 と同じく1回だけ当てる（下の LocalDatabase。番号はマージの直前に振り直すので、そのときこの名前も直す）
export const PLANNING_MIGRATION = '0012_planning_project_classification.sql';
export const planningMigrationSql = readFileSync(resolve(here, '../migrations', PLANNING_MIGRATION), 'utf8');
// 受託制作の契約の版（フェーズ1 #10b）。作るだけの文なので 0011 と同じく毎回当てる（0012 の projects の型の列を読むので、そのあと）。
// 番号はマージの直前に振り直すので、そのときこの名前も直す
export const CONTRACT_PRODUCTION_MIGRATION = '0013_contract_production_versions.sql';
export const contractProductionMigrationSql = readFileSync(resolve(here, '../migrations', CONTRACT_PRODUCTION_MIGRATION), 'utf8');
// 案件収支の予実の目標・計画の版と期間、行動の設定（フェーズ1 #11）。設定の変数の参照表の行を INSERT で入れるので、0012 と同じく
// まだ当てていない DB にだけ1回当てる（0013 のあと）。番号はマージの直前に振り直すので、そのときこの名前も直す
export const YOJITSU_MIGRATION = '0014_yojitsu_targets_plans_settings.sql';
export const yojitsuMigrationSql = readFileSync(resolve(here, '../migrations', YOJITSU_MIGRATION), 'utf8');
// 案件収支の予実の案件×月の予測の版と活動記録（フェーズ1 #13）。作るだけの文なので 0013 と同じく毎回当てる（0014 のあと。0012 の区分マスタ・
// 行動のステップを参照する）。番号はマージの直前に振り直すので、そのときこの名前も直す
export const YOJITSU_FORECAST_MIGRATION = '0015_yojitsu_forecasts_activities.sql';
export const yojitsuForecastMigrationSql = readFileSync(resolve(here, '../migrations', YOJITSU_FORECAST_MIGRATION), 'utf8');
// 制作費の版（フェーズ1 #5）。作るだけの文なので 0015 と同じく毎回当てる（0015 のあと。作品・作品の費用の版・委員会の条件版・取引先を参照する）。
// 番号はマージの直前に振り直すので、そのときこの名前も直す
export const PRODUCTION_COST_MIGRATION = '0016_production_cost_versions.sql';
export const productionCostMigrationSql = readFileSync(resolve(here, '../migrations', PRODUCTION_COST_MIGRATION), 'utf8');
// 指標マスタ（行動指標の計画 段B #9）。設定の変数の参照表に行を INSERT で足すので、0014 と同じくまだ当てていない DB にだけ1回当てる
// （0016 のあと。0012 の稼ぎ方・行動のステップと 0014 の設定の変数を参照する）。番号はマージの直前に振り直すので、そのときこの名前も直す
export const KPI_METRIC_MIGRATION = '0017_kpi_metric_master.sql';
export const kpiMetricMigrationSql = readFileSync(resolve(here, '../migrations', KPI_METRIC_MIGRATION), 'utf8');
// 案件収支の予実の語を選ぶ設定と月の設定（採用するシナリオ・月別の表の範囲・締めた月。フェーズ1 #14）。作るだけの文なので 0015 と同じく毎回当てる
// （0017 のあと）。番号はマージの直前に振り直すので、そのときこの名前も直す
export const YOJITSU_CHOICE_MIGRATION = '0018_yojitsu_choice_settings.sql';
export const yojitsuChoiceMigrationSql = readFileSync(resolve(here, '../migrations', YOJITSU_CHOICE_MIGRATION), 'utf8');
// 稟議の版（行動指標の計画 段B #4）。作るだけの文なので 0015 と同じく毎回当てる（0018 のあと。0012 の案件の稼ぎ方を読む）。
// 番号はマージの直前に振り直すので、そのときこの名前も直す
export const INVESTMENT_APPROVAL_MIGRATION = '0019_investment_approval_versions.sql';
export const investmentApprovalMigrationSql = readFileSync(resolve(here, '../migrations', INVESTMENT_APPROVAL_MIGRATION), 'utf8');
export const SALES_ACTIVITY_RESULTS_MIGRATION = '0020_sales_activity_results.sql';
export const salesActivityResultsMigrationSql = readFileSync(resolve(here, '../migrations', SALES_ACTIVITY_RESULTS_MIGRATION), 'utf8');
// フォルダ型の画面の最初の一切れ（区切り U1）の1通の原本の条件の版と、報告の取消の記録。作るだけの文なので 0015 と同じく毎回当てる
// （0020 のあと。原本の表〈0003〉・報告・取引先を参照する）。#131 の仮の 0019 を 0021 へ振り直した
export const FOLDER_SOURCE_MIGRATION = '0021_folder_source_terms_report_voids.sql';
export const folderSourceMigrationSql = readFileSync(resolve(here, '../migrations', FOLDER_SOURCE_MIGRATION), 'utf8');
// フォルダ型の画面 U2a 後半の表3〜6（検査の決まりの版・正解表・検査の結果・抜き取りの記録）。作るだけの文なので 0021 と同じく毎回当てる。
// 0022 は別枝（#145 の稟議の払込の取消）が使うので、この枝の次の番号は 0023。
export const FOLDER_CHECK_MIGRATION = '0023_folder_check_versions_cases_runs.sql';
export const folderCheckMigrationSql = readFileSync(resolve(here, '../migrations', FOLDER_CHECK_MIGRATION), 'utf8');
// 予算書作成の4表（版・行・検査の結果・確定の記録）。作るだけの文なので 0023 と同じく毎回当てる。番号 0024 は調整役から受け取った
export const BUDGET_MIGRATION = '0024_budget_books.sql';
export const budgetMigrationSql = readFileSync(resolve(here, '../migrations', BUDGET_MIGRATION), 'utf8');
// 業務を問わない共通の原本の表（会社ルートの plans/2026-10-22-folder-parallel-design.md の X-1）。作るだけの文なので 0024 と同じく毎回当てる（0024 のあと）
export const SOURCE_DOCUMENTS_MIGRATION = '0025_source_documents.sql';
export const sourceDocumentsMigrationSql = readFileSync(resolve(here, '../migrations', SOURCE_DOCUMENTS_MIGRATION), 'utf8');
// 支払う MG（買付分）のマスタ（会社ルートの plans/2026-10-22-folder-mg-buy.md の香盤表 #3）。作るだけの文なので 0025 と同じく毎回当てる（0025 のあと）。番号 0026 は調整役から受け取った
export const ACQ_MG_MIGRATION = '0026_acq_mg_master.sql';
export const acqMgMigrationSql = readFileSync(resolve(here, '../migrations', ACQ_MG_MIGRATION), 'utf8');
// 支払う MG の支払の記録（0026 のあと）。番号 0027 は調整役から受け取った（予算書の型は 0028）。作るだけの文なので毎回当てる
export const ACQ_MG_PAYMENTS_MIGRATION = '0027_acq_mg_payments.sql';
export const acqMgPaymentsMigrationSql = readFileSync(resolve(here, '../migrations', ACQ_MG_PAYMENTS_MIGRATION), 'utf8');
// 予算書の型（テンプレ）と行の内訳の5表。作るだけの文なので毎回当てる。番号 0028 は調整役から受け取った
export const BUDGET_TEMPLATE_MIGRATION = '0028_budget_templates_line_items.sql';
export const budgetTemplateMigrationSql = readFileSync(resolve(here, '../migrations', BUDGET_TEMPLATE_MIGRATION), 'utf8');
// 経費管理のフォルダ（置いた月・外した記録・月の締め）。作るだけの文なので 0024 と同じく毎回当てる。番号 0041 は調整役から受け取った
export const EXPENSE_FOLDER_MIGRATION = '0041_expense_folders.sql';
export const expenseFolderMigrationSql = readFileSync(resolve(here, '../migrations', EXPENSE_FOLDER_MIGRATION), 'utf8');
// 会計の最初の組（口座・明細・仕訳）の5表。作るだけの文なので毎回当てる。番号 0045 は調整役から（C:/ONwt/MIGRATION-ORDER.md）
export const CASHBOOK_MIGRATION = '0045_cashbook.sql';
export const cashbookMigrationSql = readFileSync(resolve(here, '../migrations', CASHBOOK_MIGRATION), 'utf8');
// 製作委員会の契約の型と式の部品・日程の版・収支の台帳（要件 docs/requirements/settlement/committee.md）。作るだけの文なので毎回当てる。
// 番号 0042〜0044 は調整役から受け取った（委員会の契約と条件版〈0001・0003〉・取引先・所属を参照する）
export const COMMITTEE_LEDGER_MIGRATIONS = ['0042_committee_terms_formula.sql', '0043_committee_schedule_versions.sql', '0044_committee_ledger_entries.sql'];
export const committeeLedgerMigrationSql = COMMITTEE_LEDGER_MIGRATIONS.map((name) => readFileSync(resolve(here, '../migrations', name), 'utf8')).join('\n');
// 営業管理の最初の切れ（1回の提案・結果と自己評価・効いた要因・接点の言葉）。作るだけの文なので 0024 と同じく毎回当てる。番号 0049 は調整役から受け取った
export const SALES_PROPOSAL_MIGRATION = '0049_sales_proposals_reviews_notes.sql';
export const salesProposalMigrationSql = readFileSync(resolve(here, '../migrations', SALES_PROPOSAL_MIGRATION), 'utf8');
// 企画の10表（企画の項目と体制・3段の試算・案件の担当者・原本の結び付き・素材と事実）。作るだけの文なので毎回当てる。番号 0050 は調整役から受け取った
export const KIKAKU_MIGRATION = '0050_kikaku.sql';
export const kikakuMigrationSql = readFileSync(resolve(here, '../migrations', KIKAKU_MIGRATION), 'utf8');
// プロダクションの撮影の記録の3表（撮影の結果・撮影日の記録の原本・日報の項目）。作るだけの文なので 0025 と同じく毎回当てる（0025 の共通の原本の表を指す）。番号 0051 は調整役から受け取った
export const SHOOTING_RECORDS_MIGRATION = '0051_shooting_day_records.sql';
export const shootingRecordsMigrationSql = readFileSync(resolve(here, '../migrations', SHOOTING_RECORDS_MIGRATION), 'utf8');

// 製造の8表（商品・版・工程の記録・発注書・明細・段・納品・経費の結び）。作るだけの文なので毎回当てる。番号 0046 は調整役から受け取った
export const MANUFACTURING_MIGRATION = '0046_manufacturing.sql';
export const manufacturingMigrationSql = readFileSync(resolve(here, '../migrations', MANUFACTURING_MIGRATION), 'utf8');
// プロデュース管理の進行表の7表（チケットの版・記録・チェック項目・掲示板・関連する場所・テンプレート）。作るだけの文なので毎回当てる。番号 0047 は調整役から受け取った
export const PRODUCE_MIGRATION = '0047_produce_tasks.sql';
export const produceMigrationSql = readFileSync(resolve(here, '../migrations', PRODUCE_MIGRATION), 'utf8');
// ポストプロダクションの7表（版・指摘・対応・工程のタスクと記録・納品物と記録）。作るだけの文なので毎回当てる。番号 0048 は調整役から受け取った
export const POST_MIGRATION = '0048_post_production.sql';
export const postMigrationSql = readFileSync(resolve(here, '../migrations', POST_MIGRATION), 'utf8');
// 調達（フォルダ台帳 F19）の表。作るだけの文なので 0025 と同じく毎回当てる（番号 0052 は調整役から受け取った）
export const CHOTATSU_MIGRATION = '0052_chotatsu.sql';
export const chotatsuMigrationSql = readFileSync(resolve(here, '../migrations', CHOTATSU_MIGRATION), 'utf8');
// プリプロの手配・美術・シーンの撮影の方針（会社ルートの plans/2026-10-22-folder-preprod.md の PP6・PP7）。作るだけの文なので 0024 と同じく毎回当てる。番号 0053 は調整役から受け取った（0052 のあと）
export const PREPROD_ARRANGEMENTS_MIGRATION = '0053_preprod_arrangements_art.sql';
export const preprodArrangementsMigrationSql = readFileSync(resolve(here, '../migrations', PREPROD_ARRANGEMENTS_MIGRATION), 'utf8');
// プリプロの保管庫の置き場の記録（会社ルートの plans/2026-10-22-folder-preprod.md の PP4）。0053 のあとに毎回当てる。番号 0054 は調整役から受け取った
export const PREPROD_VAULT_MIGRATION = '0054_preprod_document_placements.sql';
export const preprodVaultMigrationSql = readFileSync(resolve(here, '../migrations', PREPROD_VAULT_MIGRATION), 'utf8');
// 現場の連絡帳（調整役の X-23。共通の部品 src/notebook/）。0054 のあとに毎回当てる。番号 0055 は調整役から受け取った
export const NOTEBOOK_MIGRATION = '0055_notebook.sql';
export const notebookMigrationSql = readFileSync(resolve(here, '../migrations', NOTEBOOK_MIGRATION), 'utf8');
// 原本の場所の移動（0056）。作るだけの文なので0055のあとに毎回当てる。
export const SOURCE_DOCUMENT_MOVES_MIGRATION = '0056_source_document_moves.sql';
export const sourceDocumentMovesMigrationSql = readFileSync(resolve(here, '../migrations', SOURCE_DOCUMENT_MOVES_MIGRATION), 'utf8');
// 制作部の業務のひな型の4表（フォルダ・ひな型・版・Office の原本の結び）。作るだけの文なので0056のあとに毎回当てる。番号 0057 は仮（調整役が決める）
export const WORK_TEMPLATES_MIGRATION = '0057_work_templates.sql';
export const workTemplatesMigrationSql = readFileSync(resolve(here, '../migrations', WORK_TEMPLATES_MIGRATION), 'utf8');
// キャストのバラしの時刻と撮影日のスタッフの数（0058・ALTER TABLE の2文）。列がまだ無い DB にだけ、1つのトランザクションで当てる
export const PRODUCTION_WRAP_CREW_MIGRATION = '0058_production_wrap_crew.sql';
export const productionWrapCrewMigrationSql = readFileSync(resolve(here, '../migrations', PRODUCTION_WRAP_CREW_MIGRATION), 'utf8');
// 組織の本番・デモの印（0059・ALTER TABLE の1文。既存の組織は demo）。列がまだ無い DB にだけ、1つのトランザクションで当てる
export const ORGANIZATION_KIND_MIGRATION = '0059_organization_kind.sql';
export const organizationKindMigrationSql = readFileSync(resolve(here, '../migrations', ORGANIZATION_KIND_MIGRATION), 'utf8');
// 撮影の許可申請（提出先・その設定の版・申請・申請の版・原本の結び付きの5表）。作るだけの文なので0059のあとに毎回当てる。番号 0060 は調整役から受け取った
export const PERMIT_APPLICATIONS_MIGRATION = '0060_permit_applications.sql';
export const permitApplicationsMigrationSql = readFileSync(resolve(here, '../migrations', PERMIT_APPLICATIONS_MIGRATION), 'utf8');
// 小道具の品目・その版・打ち合わせの3表（会社ルートの plans/2026-11-09-props-meeting.md）。作るだけの文なので0060のあとに毎回当てる。番号 0061 は仮（調整役が決める）
export const PROP_ITEMS_MIGRATION = '0061_prop_items.sql';
export const propItemsMigrationSql = readFileSync(resolve(here, '../migrations', PROP_ITEMS_MIGRATION), 'utf8');
// 予算書の読み取りの定義・その版・承認・予算書の版が読まれた定義の版の4表（会社ルートの plans/2026-11-12-ingest-definitions.md の手順4）。
// 作るだけの文なので0061のあとに毎回当てる。初期値を既存の組織に入れる 0067 は当てない（試作の組織には受け口が種から入れる）。番号 0066・0067 は仮（調整役が決める）
export const BUDGET_READ_DEFINITIONS_MIGRATION = '0066_budget_read_definitions.sql';
export const budgetReadDefinitionsMigrationSql = readFileSync(resolve(here, '../migrations', BUDGET_READ_DEFINITIONS_MIGRATION), 'utf8');
// 制作の実費の行・その取消・確認の3表（会社ルートの plans/2026-11-20-genba-inbox.md の手順8）。作るだけの文なので0066のあとに毎回当てる。番号 0068 は仮（調整役が決める）
export const PRODUCTION_ACTUAL_LINES_MIGRATION = '0068_production_actual_lines.sql';
export const productionActualLinesMigrationSql = readFileSync(resolve(here, '../migrations', PRODUCTION_ACTUAL_LINES_MIGRATION), 'utf8');
// 香盤の読みの記録と、撮影の結果の行と読みの束の結び（会社ルートの plans/2026-11-20-genba-inbox.md の手順7）。作るだけの文なので0068のあとに毎回当てる。番号 0069 は仮（調整役が決める）
export const SHOOTING_SCENE_READS_MIGRATION = '0069_shooting_scene_reads.sql';
export const shootingSceneReadsMigrationSql = readFileSync(resolve(here, '../migrations', SHOOTING_SCENE_READS_MIGRATION), 'utf8');
// 予算書の読み取りの定義の版の予行（会社ルートの plans/2026-11-12-ingest-definitions.md の手順5）。作るだけの文なので0069のあとに毎回当てる。番号 0070 は仮（調整役が決める。0068・0069 は現場の記録 #318）
export const BUDGET_READ_PREVIEWS_MIGRATION = '0070_budget_read_previews.sql';
export const budgetReadPreviewsMigrationSql = readFileSync(resolve(here, '../migrations', BUDGET_READ_PREVIEWS_MIGRATION), 'utf8');
// ロケ地の下の駐車場（会社ルートの plans/2026-11-22-location-parking.md の手順2）。作るだけの文なので0070のあとに毎回当てる。番号 0071 は仮（調整役が決める）
export const LOCATION_PARKINGS_MIGRATION = '0071_production_location_parkings.sql';
export const locationParkingsMigrationSql = readFileSync(resolve(here, '../migrations', LOCATION_PARKINGS_MIGRATION), 'utf8');
// 原本の版の結び（会社ルートの plans/2026-11-22-source-viewer.md の手順4b）。作るだけの文なので連番の 0071 のあとに毎回当てる（時刻つきの名前。docs/rules/database.md）
export const SOURCE_DOCUMENT_REVISIONS_MIGRATION = '20261125T2054_source_document_revisions.sql';
export const sourceDocumentRevisionsMigrationSql = readFileSync(resolve(here, '../migrations', SOURCE_DOCUMENT_REVISIONS_MIGRATION), 'utf8');
// ロケ地の下の地点と、地点に結んだ写真（会社ルートの plans/2026-11-23-location-scout.md の手順3）。作るだけの文なので0071のあとに毎回当てる
export const LOCATION_POINTS_MIGRATION = '20261126T1945_production_location_points.sql';
export const locationPointsMigrationSql = readFileSync(resolve(here, '../migrations', LOCATION_POINTS_MIGRATION), 'utf8');
// ロケハン香盤（会社ルートの plans/2026-11-23-location-scout.md の手順4）。作るだけの文なので20261126T1945のあとに毎回当てる
export const LOCATION_SCOUTS_MIGRATION = '20261126T1946_production_location_scouts.sql';
export const locationScoutsMigrationSql = readFileSync(resolve(here, '../migrations', LOCATION_SCOUTS_MIGRATION), 'utf8');
// ロケ地の配置図（区画・配線・備品）と喫煙スペース（会社ルートの plans/2026-11-23-location-scout.md の手順5a）。作るだけの文なので20261126T1946のあとに毎回当てる
export const LOCATION_LAYOUTS_MIGRATION = '20261126T1947_production_location_layouts.sql';
export const locationLayoutsMigrationSql = readFileSync(resolve(here, '../migrations', LOCATION_LAYOUTS_MIGRATION), 'utf8');
// 役の格と部屋割り（会社ルートの plans/2026-11-23-location-scout.md の手順5b）。作るだけの文なので20261126T1947のあとに毎回当てる
export const ROOM_ASSIGNMENTS_MIGRATION = '20261126T1948_production_room_assignments.sql';
export const roomAssignmentsMigrationSql = readFileSync(resolve(here, '../migrations', ROOM_ASSIGNMENTS_MIGRATION), 'utf8');
// 道路使用の依頼（会社ルートの plans/2026-11-23-location-scout.md の手順6）。作るだけの文なので20261126T1948のあとに毎回当てる
export const ROAD_USE_REQUESTS_MIGRATION = '20261126T1949_production_road_use_requests.sql';
export const roadUseRequestsMigrationSql = readFileSync(resolve(here, '../migrations', ROAD_USE_REQUESTS_MIGRATION), 'utf8');
// 報酬の行（会社ルートの plans/2026-10-08-phase1-five-second-yojitsu.md の香盤表 #17）。作るだけの文なので20261126T1949のあとに毎回当てる（時刻つきの名前。docs/rules/database.md）
export const COMPENSATION_LINES_MIGRATION = '20261126T2350_compensation_lines.sql';
export const compensationLinesMigrationSql = readFileSync(resolve(here, '../migrations', COMPENSATION_LINES_MIGRATION), 'utf8');
// 報酬の行を AI に入れさせる委任（会社ルートの plans/2026-11-28-ai-compensation-entry.md）。作るだけの文なので報酬の行のあとに毎回当てる
export const COMPENSATION_DELEGATIONS_MIGRATION = '20261128T0622_compensation_delegations.sql';
export const compensationDelegationsMigrationSql = readFileSync(resolve(here, '../migrations', COMPENSATION_DELEGATIONS_MIGRATION), 'utf8');
// 企画の骨子（会社ルートの plans/2026-11-23-kikaku-outline.md）。作るだけの文なので20261126T1949のあとに毎回当てる
export const PLANNING_OUTLINES_MIGRATION = '20261127T0001_planning_outlines.sql';
export const planningOutlinesMigrationSql = readFileSync(resolve(here, '../migrations', PLANNING_OUTLINES_MIGRATION), 'utf8');
// 企画の売上試算の写し（会社ルートの plans/2026-11-27-work-scenario-compare.md）。作るだけの文なので20261127T0001のあとに毎回当てる
export const TRIAL_BOOKS_MIGRATION = '20261127T0405_planning_trial_books.sql';
export const trialBooksMigrationSql = readFileSync(resolve(here, '../migrations', TRIAL_BOOKS_MIGRATION), 'utf8');
// ロイヤリティの条件の版の下書き（2回の読み）と人の判定（会社ルートの plans/2026-11-23-deal-terms-language.md の段 B1）。作るだけの文なので20261127T0405のあとに毎回当てる
export const ROYALTY_TERM_DRAFTS_MIGRATION = '20261127T0900_royalty_term_drafts.sql';
export const royaltyTermDraftsMigrationSql = readFileSync(resolve(here, '../migrations', ROYALTY_TERM_DRAFTS_MIGRATION), 'utf8');
// Google の文書の目印（会社ルートの plans/2026-11-22-source-viewer.md の手順8）。作るだけの文なので20261127T0900のあとに毎回当てる
export const SOURCE_GDRIVE_DOCUMENTS_MIGRATION = '20261127T0901_source_gdrive_documents.sql';
export const sourceGdriveDocumentsMigrationSql = readFileSync(resolve(here, '../migrations', SOURCE_GDRIVE_DOCUMENTS_MIGRATION), 'utf8');
// 撮影の切り替えの所要時間の決まりと役ごとの準備の分（会社ルートの plans/2026-11-24-shooting-transitions.md の手順3b）。作るだけの文なので20261127T0901のあとに毎回当てる
export const SHOOTING_TRANSITIONS_MIGRATION = '20261127T0930_shooting_transitions.sql';
export const shootingTransitionsMigrationSql = readFileSync(resolve(here, '../migrations', SHOOTING_TRANSITIONS_MIGRATION), 'utf8');
// 取引先別リストのサービスの流通ID・並び順の列（ALTER TABLE の2文と流通ID を確かめるトリガー）。列がまだ無い DB にだけ、1つのトランザクションで当てる。
// 文は外へ出さない（試験が名前の順に全部の *Sql を当てるとき、partner_lists を作る r4ExtensionsSql より先に当たらないように）
export const PARTNER_LIST_SERVICE_COLUMNS_MIGRATION = '20261127T1230_partner_list_service_columns.sql';
const partnerListServiceColumnsMigrationSql = readFileSync(resolve(here, '../migrations', PARTNER_LIST_SERVICE_COLUMNS_MIGRATION), 'utf8');
// 流通マスタの流通ID R007（レンタル・納品）。まだ無い DB にだけ足す文（WHERE NOT EXISTS）なので毎回当てる（流通マスタの表のあと）。
// 文は外へ出さない（試験が名前の順に全部の *Sql を当てるとき、流通マスタの表より先に当たらないように）
export const DISTRIBUTION_R007_MIGRATION = '20261127T2249_distribution_r007_rental_delivery.sql';
const distributionR007MigrationSql = readFileSync(resolve(here, '../migrations', DISTRIBUTION_R007_MIGRATION), 'utf8');
// 受託制作の契約の版の受託費率（＝制作委託費率）を未入力・0〜10000 bps で持つ新しい版の表（会社ルートの plans/2026-11-28-production-money-line.md の手順7）と、
// 取り分の条件の版・取引先の法人か個人か（同じ手順7）。作るだけの文なので毎回当てる（0013 の版の表と取引先・作品・原本の表のあと）。
// 文は外へ出さない（試験が名前の順に全部の *Sql を当てるとき、0013 の表より先に当たらないように）
export const CONTRACT_PRODUCTION_OPEN_RATE_MIGRATION = '20261129T0802_contract_production_open_rate.sql';
const contractProductionOpenRateMigrationSql = readFileSync(resolve(here, '../migrations', CONTRACT_PRODUCTION_OPEN_RATE_MIGRATION), 'utf8');
export const REMAINDER_TERMS_MIGRATION = '20261129T0803_remainder_terms.sql';
const remainderTermsMigrationSql = readFileSync(resolve(here, '../migrations', REMAINDER_TERMS_MIGRATION), 'utf8');
// 作品ごとの役目（作品×人×役目の付与と終了を追記する1表）。作るだけの文なので取り分の条件の版のあとに毎回当てる（時刻つきの名前。docs/rules/database.md）
export const WORK_ROLES_MIGRATION = '20261130T0538_work_roles.sql';
export const workRolesMigrationSql = readFileSync(resolve(here, '../migrations', WORK_ROLES_MIGRATION), 'utf8');
// 締め（実費の確定の記録）と、条件の版が確かめた時点の契約の版の番号の列（会社ルートの plans/2026-11-28-production-money-line.md の手順9）。
// 条件の版の表へ列を足す文（ALTER TABLE … ADD COLUMN）を含むので、列がまだ無い DB にだけ、1つのトランザクションで当てる（取り分の条件の版のあと）
export const REMAINDER_CLOSINGS_MIGRATION = '20261130T2211_remainder_closings.sql';
const remainderClosingsMigrationSql = readFileSync(resolve(here, '../migrations', REMAINDER_CLOSINGS_MIGRATION), 'utf8');
// 道路使用の申請書の文章を AI に書かせた記録（brain の D-070。表を作るだけの移行なので、何度当てても同じ）
export const ROAD_USE_AI_RUNS_MIGRATION = '20261201T0913_road_use_ai_runs.sql';
const roadUseAiRunsMigrationSql = readFileSync(resolve(here, '../migrations', ROAD_USE_AI_RUNS_MIGRATION), 'utf8');
// 置き場（R2）の同期の記録（会社ルートの plans/2026-11-30-business-data-versions.md の手順4）。作るだけの文なので報酬の委任のあとに毎回当てる
export const BUSINESS_DATA_SYNC_RUNS_MIGRATION = '20261201T1617_business_data_sync_runs.sql';
export const businessDataSyncRunsMigrationSql = readFileSync(resolve(here, '../migrations', BUSINESS_DATA_SYNC_RUNS_MIGRATION), 'utf8');
// 道路使用の依頼に人が置くカメラと被写体の印（表を作るだけの移行）
export const ROAD_USE_MARKS_MIGRATION = '20261202T0300_road_use_marks.sql';
const roadUseMarksMigrationSql = readFileSync(resolve(here, '../migrations', ROAD_USE_MARKS_MIGRATION), 'utf8');
// 道路使用の申請書の定型文（表を作るだけの移行）
export const ROAD_USE_PHRASES_MIGRATION = '20261202T0400_road_use_phrases.sql';
const roadUsePhrasesMigrationSql = readFileSync(resolve(here, '../migrations', ROAD_USE_PHRASES_MIGRATION), 'utf8');
// 道路使用の依頼の車両と使うシーン（表を作るだけの移行）
export const ROAD_USE_DETAILS_MIGRATION = '20261202T0500_road_use_details.sql';
const roadUseDetailsMigrationSql = readFileSync(resolve(here, '../migrations', ROAD_USE_DETAILS_MIGRATION), 'utf8');
// キャスト一覧（キャスト・マネージャー・CM の競合案件・役との結び付きの4表）。作るだけの文なので道路使用の依頼の車両のあとに毎回当てる（時刻つきの名前。docs/rules/database.md）
export const CAST_MEMBERS_MIGRATION = '20261202T0600_cast_members.sql';
export const castMembersMigrationSql = readFileSync(resolve(here, '../migrations', CAST_MEMBERS_MIGRATION), 'utf8');
// キャストの NG 日の台帳（受け取りと NG 日の2表）。作るだけの文なのでキャスト一覧のあとに毎回当てる（時刻つきの名前。docs/rules/database.md）
export const CAST_NG_DAYS_MIGRATION = '20261203T0036_cast_ng_days.sql';
export const castNgDaysMigrationSql = readFileSync(resolve(here, '../migrations', CAST_NG_DAYS_MIGRATION), 'utf8');
// 台本の確認版への合意（1表）。作るだけの文なのでキャストの NG 日のあとに毎回当てる（時刻つきの名前。docs/rules/database.md）
export const SCRIPT_AGREEMENTS_MIGRATION = '20261203T0037_script_agreements.sql';
export const scriptAgreementsMigrationSql = readFileSync(resolve(here, '../migrations', SCRIPT_AGREEMENTS_MIGRATION), 'utf8');
const postScheduleMigrationSql = readFileSync(resolve(here, '../migrations/20261203T0800_post_schedule.sql'), 'utf8');
// 台本の稿・ロケ香盤・予算の見通し・進言（7表）。作るだけの文なので毎回当てる（時刻つきの名前。docs/rules/database.md）
const scriptRevisionsMigrationSql = readFileSync(resolve(here, '../migrations/20261204T1010_script_revisions.sql'), 'utf8');

export class LocalDatabase {
  // init: false は、表の定義も試作用の行も流さずに開く（本番の写しの上で書き込みを記録するとき。写しに行を黙って足さない）
  constructor(filename = resolve(here, '../data/integrated.sqlite'), { init = true } = {}) {
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
    this.raw = new DatabaseSync(filename);
    this.raw.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
    if (!init) return;
    migrateReportFamilies(this.raw);
    migrateCommitteeChannels(this.raw,schemaSql);
    this.raw.exec(schemaSql);
    this.raw.exec(productionSql);
    this.raw.exec(reportingSql);
    this.raw.exec(workflowSql);
    this.raw.exec(distributionMasterSql);
    this.raw.exec(catalogSql);
    this.raw.exec(taxSql);
    this.raw.exec(workbenchSql);
    this.raw.exec(channelSalesSql);
    this.raw.exec(sourceControlsSql);
    this.raw.exec(broadcastSql);
    this.raw.exec(reportDimensionsSql);
    this.raw.exec(rightsPaymentsSql);
    this.raw.exec(committeeFinanceSql);
    this.raw.exec(jointCommitteeSql);
    this.raw.exec(uxExtensionsSql);
    this.raw.exec(r3ExtensionsSql);
    this.raw.exec(r4ExtensionsSql);
    this.raw.exec(r5ExtensionsSql);
    this.raw.exec(r6ExtensionsSql);
    // 手入力の額の消費税額（0007 の作成中に足した列）。先に作った作業用の DB にだけ列を足す（本番の D1 は 0007 で列ごと作る）
    const manualColumns=new Set(this.raw.prepare('PRAGMA table_info(gl_manual_amounts)').all().map(row=>row.name));
    if(manualColumns.size&&!manualColumns.has('tax_yen'))this.raw.exec('ALTER TABLE gl_manual_amounts ADD COLUMN tax_yen INTEGER NOT NULL DEFAULT 0');
    this.raw.exec(r7ExtensionsSql);
    this.raw.exec(r8ExtensionsSql);
    this.raw.exec(r9ExtensionsSql);
    this.raw.exec(r10ExtensionsSql);
    this.raw.exec(readFileSync(resolve(here, '../migrations/0011_cloud_analytics.sql'), 'utf8'));
    const draftColumns=new Set(this.raw.prepare('PRAGMA table_info(workbench_drafts)').all().map(row=>row.name));
    if(!draftColumns.has('source_artifact_id'))this.raw.exec('ALTER TABLE workbench_drafts ADD COLUMN source_artifact_id TEXT REFERENCES workbench_source_artifacts(id)');
    if(!draftColumns.has('lookup_refs_json'))this.raw.exec("ALTER TABLE workbench_drafts ADD COLUMN lookup_refs_json TEXT NOT NULL DEFAULT '[]'");
    const recipeColumns=new Set(this.raw.prepare('PRAGMA table_info(workbench_recipe_versions)').all().map(row=>row.name));
    if(!recipeColumns.has('lookup_refs_json'))this.raw.exec("ALTER TABLE workbench_recipe_versions ADD COLUMN lookup_refs_json TEXT NOT NULL DEFAULT '[]'");
    migrateMgCloseDays(this.raw,mgSql);
    this.raw.exec(mgSql);
    // 移行 0012（ALTER TABLE と参照表の行を含む）は、projects に型の列がまだ無い DB にだけ、1つのトランザクションで当てる
    const projectColumns=new Set(this.raw.prepare('PRAGMA table_info(projects)').all().map(row=>row.name));
    if(!projectColumns.has('project_type'))this.transaction('BEGIN IMMEDIATE',()=>this.raw.exec(planningMigrationSql));
    this.raw.exec(contractProductionMigrationSql);
    // 移行 0014（参照表の行を含む）は、設定の変数の表がまだ無い DB にだけ、1つのトランザクションで当てる
    const variableColumns=this.raw.prepare('PRAGMA table_info(yojitsu_variables)').all();
    if(!variableColumns.length)this.transaction('BEGIN IMMEDIATE',()=>this.raw.exec(yojitsuMigrationSql));
    this.raw.exec(yojitsuForecastMigrationSql);
    this.raw.exec(productionCostMigrationSql);
    // 移行 0017（参照表の行を含む）は、指標マスタの版の表がまだ無い DB にだけ、1つのトランザクションで当てる
    const metricColumns=this.raw.prepare('PRAGMA table_info(kpi_metric_versions)').all();
    if(!metricColumns.length)this.transaction('BEGIN IMMEDIATE',()=>this.raw.exec(kpiMetricMigrationSql));
    this.raw.exec(yojitsuChoiceMigrationSql);
    this.raw.exec(investmentApprovalMigrationSql);
    const activityColumns = new Set(this.raw.prepare('PRAGMA table_info(sales_activities)').all().map((row) => row.name));
    if (!activityColumns.has('result')) this.transaction('BEGIN IMMEDIATE', () => this.raw.exec(salesActivityResultsMigrationSql));
    this.raw.exec(folderSourceMigrationSql);
    this.raw.exec(folderCheckMigrationSql);
    this.raw.exec(budgetMigrationSql);
    this.raw.exec(sourceDocumentsMigrationSql);
    this.raw.exec(acqMgMigrationSql);
    this.raw.exec(acqMgPaymentsMigrationSql);
    this.raw.exec(budgetTemplateMigrationSql);
    this.raw.exec(expenseFolderMigrationSql);
    this.raw.exec(committeeLedgerMigrationSql);
    this.raw.exec(cashbookMigrationSql);
    this.raw.exec(manufacturingMigrationSql);
    this.raw.exec(produceMigrationSql);
    this.raw.exec(postMigrationSql);
    this.raw.exec(salesProposalMigrationSql);
    this.raw.exec(kikakuMigrationSql);
    this.raw.exec(shootingRecordsMigrationSql);
    this.raw.exec(chotatsuMigrationSql);
    this.raw.exec(preprodArrangementsMigrationSql);
    this.raw.exec(preprodVaultMigrationSql);
    this.raw.exec(notebookMigrationSql);
    this.raw.exec(sourceDocumentMovesMigrationSql);
    this.raw.exec(workTemplatesMigrationSql);
    const callColumns = new Set(this.raw.prepare('PRAGMA table_info(production_calls)').all().map((row) => row.name));
    if (!callColumns.has('wrap_time')) this.transaction('BEGIN IMMEDIATE', () => this.raw.exec(productionWrapCrewMigrationSql));
    const orgColumns = new Set(this.raw.prepare('PRAGMA table_info(organizations)').all().map((row) => row.name));
    if (!orgColumns.has('kind')) this.transaction('BEGIN IMMEDIATE', () => this.raw.exec(organizationKindMigrationSql));
    this.raw.exec(permitApplicationsMigrationSql);
    this.raw.exec(propItemsMigrationSql);
    this.raw.exec(budgetReadDefinitionsMigrationSql);
    this.raw.exec(productionActualLinesMigrationSql);
    this.raw.exec(shootingSceneReadsMigrationSql);
    this.raw.exec(budgetReadPreviewsMigrationSql);
    this.raw.exec(locationParkingsMigrationSql);
    this.raw.exec(sourceDocumentRevisionsMigrationSql);
    this.raw.exec(locationPointsMigrationSql);
    this.raw.exec(locationScoutsMigrationSql);
    this.raw.exec(locationLayoutsMigrationSql);
    this.raw.exec(roomAssignmentsMigrationSql);
    this.raw.exec(roadUseRequestsMigrationSql);
    this.raw.exec(compensationLinesMigrationSql);
    this.raw.exec(planningOutlinesMigrationSql);
    this.raw.exec(trialBooksMigrationSql);
    this.raw.exec(royaltyTermDraftsMigrationSql);
    this.raw.exec(sourceGdriveDocumentsMigrationSql);
    this.raw.exec(shootingTransitionsMigrationSql);
    const listColumns = new Set(this.raw.prepare('PRAGMA table_info(partner_lists)').all().map((row) => row.name));
    if (!listColumns.has('distribution_code')) this.transaction('BEGIN IMMEDIATE', () => this.raw.exec(partnerListServiceColumnsMigrationSql));
    this.raw.exec(distributionR007MigrationSql);
    this.raw.exec(compensationDelegationsMigrationSql);
    this.raw.exec(contractProductionOpenRateMigrationSql);
    this.raw.exec(remainderTermsMigrationSql);
    this.raw.exec(workRolesMigrationSql);
    const termsColumns = new Set(this.raw.prepare('PRAGMA table_info(remainder_terms_versions)').all().map((row) => row.name));
    if (!termsColumns.has('contract_version_no')) this.transaction('BEGIN IMMEDIATE', () => this.raw.exec(remainderClosingsMigrationSql));
    this.raw.exec(roadUseAiRunsMigrationSql);
    this.raw.exec(businessDataSyncRunsMigrationSql);
    this.raw.exec(roadUseMarksMigrationSql);
    this.raw.exec(roadUsePhrasesMigrationSql);
    this.raw.exec(roadUseDetailsMigrationSql);
    this.raw.exec(castMembersMigrationSql);
    this.raw.exec(readFileSync(resolve(here, "../migrations/20261203T1200_line_ledgers.sql"), "utf8"));
    // 道路使用の申請書の申請者と現場責任者（表を作るだけの移行）
    this.raw.exec(readFileSync(resolve(here, "../migrations/20261204T0100_road_use_applicant.sql"), "utf8"));
    this.raw.exec(castNgDaysMigrationSql);
    this.raw.exec(scriptAgreementsMigrationSql);
    this.raw.exec(postScheduleMigrationSql);
    // 渡す（個人へ払う残金の取り分を経費の行に結ぶ。会社ルートの plans/2026-11-28-production-money-line.md の手順12）。表を作るだけの移行で、締めの記録と経費の表のあと
    this.raw.exec(readFileSync(resolve(here, '../migrations/20261204T0608_remainder_payouts.sql'), 'utf8'));
    // 台本の稿・ロケ香盤・予算の見通し・進言（plans/2026-12-04-line-producer-outlook.md）。移行の名前の時刻の順に当てる
    this.raw.exec(scriptRevisionsMigrationSql);
  }
  // 入口の4つと読み取りの一括（FR-CORE-DATA-003・009）。エラーには共通のエラーの種類を付ける（src/data-platform/db-errors.mjs）。
  // 新しい行の ID は INSERT … RETURNING id を get で受け取る（lastInsertRowid は返さない。docs/rules/dialect.md）
  async all(sql, params = []) { return this.sync(() => this.raw.prepare(sql).all(...params)); }
  async get(sql, params = []) { return this.sync(() => this.raw.prepare(sql).get(...params) ?? null); }
  async run(sql, params = []) { return this.sync(() => ({ changes: Number(this.raw.prepare(sql).run(...params).changes) })); }
  // 1つのトランザクションで書く。RETURNING のある文は、その行を rows で返す（D1 の batch の results と同じ）
  async batch(statements) {
    return this.transaction('BEGIN IMMEDIATE', () => statements.map(({ sql, params = [] }) => {
      const statement = this.raw.prepare(sql);
      if (!statement.columns().length) return { changes: Number(statement.run(...params).changes), rows: [] };
      const rows = statement.all(...params);
      return { changes: rows.length, rows };
    }));
  }
  // 複数の読み取りを1つの時点で返す（文ごとの行の配列）。node:sqlite は同期なので、1つの読み取りのトランザクションに入れる。
  // 書き込みの文は先に断り、一括のあいだは PRAGMA query_only で DB も書き込みを断る（PostgreSQL の READ ONLY と同じく、手元の試験で混入に気づく）
  async readBatch(statements) {
    assertReadBatch(statements);
    this.raw.exec('PRAGMA query_only=ON');
    try {
      return this.transaction('BEGIN', () => statements.map(({ sql, params = [] }) => this.raw.prepare(sql).all(...params)));
    } finally {
      this.raw.exec('PRAGMA query_only=OFF');
    }
  }
  sync(fn) {
    try { return fn(); } catch (error) { throw attachDbError(error); }
  }
  transaction(begin, fn) {
    this.raw.exec(begin);
    try {
      const out = fn();
      this.raw.exec('COMMIT');
      return out;
    } catch (error) {
      this.raw.exec('ROLLBACK');
      throw attachDbError(error);
    }
  }
  close() { this.raw.close(); }
}

