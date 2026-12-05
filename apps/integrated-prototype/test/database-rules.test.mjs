// docs/rules/database.md の「移行の決まり」のうち、機械で守れる部分を確かめる。
// main に入った移行は書き換えない（中身の指紋で守る）。適用済みの連番は4桁で、予約した欠番以外の抜けも重複も無い。
// 新しいファイルは UTC の YYYYMMDDTHHMM_英小文字.sql。辞書順が「連番のあと時刻」にならない名前は落とす。
// 0022 だけは別の枝（#145 の稟議の払込の取消）が使うので、この枝にファイルが無くても連番とみなす。
// 0022 のファイルがこの枝にもあるときは、ふつうの連番（0021 の次が 0022、その次が 0023）に戻る。
// 新しい移行を足す PR では、下の一覧に指紋を1行足す（足し忘れもこのテストが見つける）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {migrationNameProblems} from '../scripts/migration-names.mjs';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

// ファイル名と、改行を LF にそろえた中身の SHA-256。
const MERGED = new Map([
  ['0011_cloud_analytics.sql', 'f2194222ccd3753187e16ecab3326c6f67f11e3f4b3f1670aea3025c08708a3f'],
  ['0001_initial.sql', '73ff55a61e48904c4c3306fb21dc43773a80fa209f77cd71bde3e2b44d36b423'],
  ['0002_ux_extensions.sql', 'b7bba18a3b029a18d7ff9cb13da20ec491d8d3a672a3eeefd2b5b89f068bdcc6'],
  ['0003_royalty_committee.sql', '0c5bb1e3dbfe10dec4442d9ad4f1028a513c8dd74f8bbb2321f4930382cd9b6b'],
  ['0004_eigyo_sales_sheet.sql', '40331ee69cb7ab23778828ea33f9f24d519f6ab9ce4895ace6cb5ff72f6ecb66'],
  ['0005_sales_proposals.sql', 'd5e15d3322766ce5e2eb398d51e49fda88733753866d6def9c2c72ddadb37704'],
  ['0006_broadcast_windows.sql', 'd36f3856eb1f0cea8d53f21a9e12e1e0da27da9036c909a616e4453dbf04b28a'],
  ['0007_pl_bs.sql', '54ab01f5421563686da06ac8c95a626d606f50a4aba4ff25fca600d5bff33652'],
  ['0008_broadcast_proposal_drafts.sql', '9f1f958667d4f53b208929a0d0f2daa0a74658a7304131eae598591ea0d14c14'],
  ['0009_req5_master_extensions.sql', '168cd4c050debbdc4cd5431a4775f830b48b92c8748f53c3df483e1fed0fb36e'],
  ['0010_req6_expenses.sql', 'e124b800c7199b73b8e4986c754f41f8ef3dac657fd4b8341147c336fa050ae7'],
  // フェーズ1 #10（案件の型・稼ぎ方・段階）。番号はマージの直前に main の次の番号へ振り直す（計画の「別セッション」の節）
  ['0012_planning_project_classification.sql', 'a8e830590e38655552d68eb38c29ac51d9b24455d5c752ee851fbc435a10d8ef'],
  // フェーズ1 #10b（受託制作の契約の版）。番号は 0012 と同じくマージの直前に振り直す
  ['0013_contract_production_versions.sql', '6b6670592142330d91eaa388ba9062435379c4f6b5e9f500babffe592fd989f4'],
  // フェーズ1 #11（予実の目標・計画の版と期間、行動の設定）。番号は 0012 と同じくマージの直前に振り直す
  ['0014_yojitsu_targets_plans_settings.sql', '0b8dc32f82d58208fc2d6f255a8a2a8989f8336da42b82ad8764aaa10c006db4'],
  // フェーズ1 #13（予実の予測の版と活動記録）。番号は 0012 と同じくマージの直前に振り直す
  ['0015_yojitsu_forecasts_activities.sql', 'f5574507b9814979f22400fc19d551d9b91b1a764d7afbb4dfafa78f12f11cdb'],
  // フェーズ1 #5（制作費の版）。番号は 0012 と同じくマージの直前に振り直す
  ['0016_production_cost_versions.sql', '31a8c470195f8df05acd402851579915cf351047c436172212e2821eb514091f'],
  // 行動指標の計画 段B #9（指標マスタ）。番号は 0012 と同じくマージの直前に振り直す
  ['0017_kpi_metric_master.sql', 'ebb290449bca42c03dc75a8e9b2813233aa11f85756f45c1aaf5c2dc02023621'],
  // フェーズ1 #14（予実の語を選ぶ設定と月の設定）。番号は 0012 と同じくマージの直前に振り直す
  ['0018_yojitsu_choice_settings.sql', '99b78a0ce7c46810115c36e6e9afba0c747d50de2e15de1d5766f6930086485a'],
  // 行動指標の計画 段B #4（稟議の版）。番号は 0012 と同じくマージの直前に振り直す
  ['0019_investment_approval_versions.sql', 'e955f84ca513327d51605ae5beb9b5d5cb3cf588fc6be89464956a0b54dcab87'],
  ['0020_sales_activity_results.sql', '62764fb9a368ec67e194f978d2c79550f986bc94e9085d7d317402489a0d38a4'],
  // フォルダ型の画面の最初の一切れ U1（1通の原本の条件の版・報告の取消の記録）。#131 の仮の 0019 を 0021 へ振り直した
  ['0021_folder_source_terms_report_voids.sql', 'eeb43d8da48b8304b207b2a0f6e7957d411b240323fb423f5db13dd9bc7cd128'],
  // フォルダ型の画面 U2a 後半（検査の決まりの版・正解表・検査の結果・抜き取りの記録）。0022 は #145 が別枝で使う
  ['0023_folder_check_versions_cases_runs.sql', 'ad8b0f8c9ee6fd14e0cdc1deb3bc325639c6bcffdd34cd0509394d15a33e7c6d'],
  ['0024_budget_books.sql', '17921e1c5b47af673ae0bd0e8efee79f19bdbfdb74710cf9b41b744f41581ec8'],
  // 業務を問わない共通の原本の表（会社ルートの plans/2026-10-22-folder-parallel-design.md の X-1）
  ['0025_source_documents.sql', '88b2ba17d7aff0e813d5d461f61cbe31727947b278f12dd0da38d322412985b0'],
  // 支払う MG（買付分）のマスタ（会社ルートの plans/2026-10-22-folder-mg-buy.md の香盤表 #3）。番号 0026 は調整役から受け取った
  ['0026_acq_mg_master.sql', '06a801802c3334ddac9b169aef2bc1796117010b004e238319db199fa6e91087'],
  // 支払う MG の支払の記録。番号 0027 は調整役から受け取った（予算書の型は 0028）
  ['0027_acq_mg_payments.sql', 'd9c82c1daaf508c28228e6b2f530109010ddc0e57e409e5583f0006fc1a7321d'],
  ['0028_budget_templates_line_items.sql', '47ab93c5921e7c420a414c58875c809878cb909fe543acc600a040e896eb836a'],
  // 経費管理のフォルダ（置いた月・外した記録・月の締め）。0029〜0040 は先に並ぶ別の枝（C:\ONwt\MIGRATION-ORDER.md）
  ['0041_expense_folders.sql', '44544b31c0ebb06d10e9afc3cbbf081acbf9758b457d15fc805c7ca164a50d81'],
  // 製作委員会の型と式の部品・日程の版・収支の台帳。番号 0042〜0044 は調整役から受け取った
  ['0042_committee_terms_formula.sql', 'f14ac8117c2bda2db361c130060d4dbb140a8e9d1f4565b653a1296070409c98'],
  ['0043_committee_schedule_versions.sql', '0c217bfdb63e669b6beecea64964b28d7c2d7e367d2a8da89f1ac3f6cbaae90e'],
  ['0044_committee_ledger_entries.sql', 'edb539a4f86039ff25c6aeca8048125e5d3cf7a45ac082face2a7257265bbe73'],
  ['0045_cashbook.sql', '543c6bc8e0614f380c8b148493c7d80c2c2593fb4f0c31de263c61bb7cc25803'],
  // 製造（会社ルートの plans/2026-10-24-folder-seizou.md）。番号 0046 は調整役から受け取った
  ['0046_manufacturing.sql', 'd6ed016a94301b0619a2e97981619395b15f9eada24008eaf26fccb4373fe537'],
  ['0047_produce_tasks.sql', 'f94080646f80ab74d123a370ead1e1c1f7535760c0247d9779e912786e287ee7'],
  // ポストプロダクション（会社ルートの plans/2026-10-22-folder-postprod.md）。番号 0048 は調整役から受け取った
  ['0048_post_production.sql', '903ece094f233489d7f3c6f75b76881b5157a62cbb3e1bd663a2de57f4a4b609'],
  // 営業管理の最初の切れ（1回の提案・評価・要因・接点の言葉）。番号 0049 は調整役から受け取った（0025〜0036 は同じ日の別の PR）
  ['0049_sales_proposals_reviews_notes.sql', 'bc4b3ab71908551b50f4e74e02b776a932bd266f94c512d469924c171931028a'],
  // 企画（企画の項目と体制・3段の試算・担当・原本の結び付き・素材と事実）。番号 0050 は調整役から受け取った
  ['0050_kikaku.sql', 'b8c3b5fb7967a7cde87f35f284fea56597b816bd9614317914d8166c35fdf2d5'],
  ['0051_shooting_day_records.sql', '633ac4603071553d6f1615fdda4534b3274cc1f2571887badf8da5b15607969b'],
  ['0052_chotatsu.sql', '2b74edbc6a572f28984b3678f6d82de63204c9f17b8bd3a8c8c9f03ba3415e6a'],
  ['0053_preprod_arrangements_art.sql', '81b900a3fe3a40e3753220618c27e9d22fb66ef67b55cf06982ba2fc433ff486'],
  ['0054_preprod_document_placements.sql', '16b9c2f9dd65141b81782ce289d896b9be34fcd4d032ae3efef11924d618b492'],
  ['0055_notebook.sql', '6e37e585010b9973255c30d4962b6b7708b9cef539294c91fec9271546c8c5cf'],
  ['0056_source_document_moves.sql', '2bd2b460282c212ef9aec09e7936b0169a1364d65a8f164d29c4787fe301febe'],
  ['0057_work_templates.sql', 'd8490c99aa7eb7b0446163a49af1b5eae6bb05444a63fdffd1cbde8a004f3a22'],
  ['0058_production_wrap_crew.sql', 'd40a920f86dd824b12dc8aea746cefb670b452aeb5811a6c3bfdc78e7a63797a'],
  // 組織の本番・デモの印（会社ルートの plans/2026-11-06-real-demo-split.md の手順2）
  ['0059_organization_kind.sql', 'cc75f12761f69b31bd404b6aeee2b89e5eaf018845410aeda5181bfff835d354'],
  // 撮影の許可申請（会社ルートの plans/2026-11-06-real-demo-split.md の手順8）
  ['0060_permit_applications.sql', 'a24e886b573b1d5dd3ffd613cf1a86b948b36ac7c5cad6a59a3328d0fa6adc76'],
  // 小道具の品目と打ち合わせ（会社ルートの plans/2026-11-09-props-meeting.md）
  ['0061_prop_items.sql', 'e6e4041daec768b819d6e5e2c10ac8fa9f66a99708621fd8ace21d5af6debc3a'],
  // 予算書の読み取りの定義と、既存の組織への初期値（会社ルートの plans/2026-11-12-ingest-definitions.md の手順4。番号は仮）
  ['0066_budget_read_definitions.sql', '53a4b734622d304c1115f8ae25e82b59f981db511da48da7110be4ed8c26c4b2'],
  ['0067_budget_read_seeds.sql', 'e9c7b7cf8f655ce319eb0abd0e8cad8ac100cad7a7e0200938027f66256092d3'],
  // 制作の実費の行と取消・確認（会社ルートの plans/2026-11-20-genba-inbox.md の手順8。番号は仮）
  ['0068_production_actual_lines.sql', 'a75a3a3a3aea6086945dc118478f82e99a01186b4746d9939acec6736c595434'],
  // 香盤の読みの記録と、撮影の結果の行と読みの束の結び（会社ルートの plans/2026-11-20-genba-inbox.md の手順7。番号は仮）
  ['0069_shooting_scene_reads.sql', '82f67e5fd200bbd09f9fa3b29531caa45e4619f8407d6e1a03f520ed785dee53'],
  // 予算書の読み取りの定義の予行（会社ルートの plans/2026-11-12-ingest-definitions.md の手順5。番号は仮。0068・0069 は #318 が使う）
  ['0070_budget_read_previews.sql', '462991a02194ca542e282e27fde85afd2bce00188652ce2df54f94838ff31a75'],
  // ロケ地の下の駐車場（会社ルートの plans/2026-11-22-location-parking.md の手順2。番号は仮）
  ['0071_production_location_parkings.sql', '71453ced664497acc785a96d855b2fcff28b8a1b13598822db2ea73fbc65f326'],
  // 原本の版の結び（会社ルートの plans/2026-11-22-source-viewer.md の手順4b。時刻つきの名前）
  ['20261125T2054_source_document_revisions.sql', '019f9bcb06bb2fed6431ff628cd5507ca2d849c162d63fca0a82af46d29e50b9'],
  // ロケ地の下の地点と写真の結び付き（会社ルートの plans/2026-11-23-location-scout.md の手順3）
  ['20261126T1945_production_location_points.sql', 'ee2078dec628b94e1bdca0a58050574b083cd5b5c16084dd9afd4676231c8c37'],
  // ロケハン香盤（会社ルートの plans/2026-11-23-location-scout.md の手順4）
  ['20261126T1946_production_location_scouts.sql', 'a1035d0222e58dcf8d1cdfa19138725d33e540109422bd7b7791e4cc68bcbdf1'],
  // ロケ地の配置図（区画・配線・備品・区画の写真）と喫煙スペース（会社ルートの plans/2026-11-23-location-scout.md の手順5a）
  ['20261126T1947_production_location_layouts.sql', '1905f9a52a2640cf57f7f1a09e0fbc0e2fc13608a6b6d4c69a8d2a676921c298'],
  // 役の格と部屋割り（会社ルートの plans/2026-11-23-location-scout.md の手順5b）
  ['20261126T1948_production_room_assignments.sql', 'd3fce8b6f442028a0a0be39105b3dc69e47eafb7189220aa2d949c83f0fddc1a'],
  // 道路使用の依頼（会社ルートの plans/2026-11-23-location-scout.md の手順6）
  ['20261126T1949_production_road_use_requests.sql', '2c03f29df02ad9d49f636e31bdfea60386465567e8cddd7ed7fef4176646243d'],
  // 報酬の行（会社ルートの plans/2026-10-08-phase1-five-second-yojitsu.md の香盤表 #17）
  ['20261126T2350_compensation_lines.sql', '9343109d34355118afce98eabbb3ba8addbbfaf074887bb1b0483b017e952bb2'],
  // 企画の骨子（会社ルートの plans/2026-11-23-kikaku-outline.md）
  ['20261127T0001_planning_outlines.sql', '8ae33c3c6b9eed606b74dc138ba8175245eb5d68a95a605da72ec2c57082deed'],
  // 企画の売上試算の写し（会社ルートの plans/2026-11-27-work-scenario-compare.md）
  ['20261127T0405_planning_trial_books.sql', '08a7ddf9b8ae88637fe432132e8c56fcf84b9269bf36fabc36dbce7f0486812d'],
  // ロイヤリティの条件版の下書き（2回の読み）と判定（会社ルートの plans/2026-11-23-deal-terms-language.md の段 B1）
  ['20261127T0900_royalty_term_drafts.sql', 'dc15f91bf2ec222b59cf0278f16314be1a43076e1fb75175bd6356c581981797'],
  // Google の文書の目印（会社ルートの plans/2026-11-22-source-viewer.md の手順8）
  ['20261127T0901_source_gdrive_documents.sql', 'c4f3165e466aff339a84fd84903fff8159ab3e31e689bf239f2feeba87c755cf'],
  // 撮影の切り替えの決まりと役の準備の分（会社ルートの plans/2026-11-24-shooting-transitions.md の手順3b）
  ['20261127T0930_shooting_transitions.sql', '3e5122ee20351653056df9b7a7f51f610223c4472828e1796f79417dafadb4f8'],
  // 取引先別リストのサービスの流通ID・並び順の列（2026-11-27 代表の判断 H-2。名前の頭の「流通ID｜」をやめる）
  ['20261127T1230_partner_list_service_columns.sql', 'b23698d55952160b11b12281dd65fbf4b156d47d51eebccdd22bf0e60853188c'],
  // 流通マスタの流通ID R007（レンタル・納品。2026-11-27 代表の判断）
  ['20261127T2249_distribution_r007_rental_delivery.sql', 'd0a819e7ed93b4144c7d32ef4ddaa4145ddac1ffb754b6277d0495f64ce9fdfb'],
  // 報酬の行の AI への委任（会社ルートの plans/2026-11-28-ai-compensation-entry.md）
  ['20261128T0622_compensation_delegations.sql', '6dbae4c94da002095b7dbc6c981d14ea0c4c56ceea4b5fce7a2694217468aabb'],
  // 受託費率を未入力・0〜100% で持つ受託制作の契約の版（会社ルートの plans/2026-11-28-production-money-line.md の手順7）
  ['20261129T0802_contract_production_open_rate.sql', 'ce119ea31fb4c555c124af0850e677dfe4bb74bea2b57abc766f95445cf12695'],
  // 取り分の条件の版と取引先の法人か個人か（同じ計画の手順7）
  ['20261129T0803_remainder_terms.sql', '25cc99ef822adbc817c6835c58d0c37aa4b876b62f6890b97b546751671dc97d'],
  // 作品ごとの役目（会社ルートの plans/2026-11-11-cast-list.md の PR-A。main の最後の移行のあとに置く）
  ['20261130T0538_work_roles.sql', '4222de4d89265988723fe47ec0ab76db8e23f88ded3415cd2a2207d5805ed6b5'],
  // 締め（実費の確定の記録）と、条件の版が確かめた時点の契約の版の番号（会社ルートの plans/2026-11-28-production-money-line.md の手順9）
  ['20261130T2211_remainder_closings.sql', 'c80f87c3bee6a66aac858ee6791b77b12367e4c89524058094a27b94b5cdead3'],
  ['20261201T0913_road_use_ai_runs.sql', 'f1e9f7d8a9b867085ed8144782a451ce78d0622683e5b54054ee94504265a87d'],
  // 置き場（R2）の同期の記録（会社ルートの plans/2026-11-30-business-data-versions.md）
  ['20261201T1617_business_data_sync_runs.sql', 'b08715a1a6938c0278c907c64c8bf6c9f464a29fa61384ef464084e4262cd747'],
  ['20261202T0300_road_use_marks.sql', '47a038bb865d1293e4508a37beb43c367e415073702a3f1314b5bf5c06064399'],
  ['20261202T0400_road_use_phrases.sql', '108c51f419cc469749a98749c09878d0bcf30f3a253a2a2649daa01d3b80ad84'],
  ['20261202T0500_road_use_details.sql', '6208396ff328bd756f072cbdec4933dd2923cfa73ea23e77f1a52660bb619071'],
  // キャスト一覧（会社ルートの plans/2026-11-11-cast-list.md の PR-B。main の最後の移行のあとに置く）
  ['20261202T0600_cast_members.sql', '9ec2ffcb240f5b3ab7014f99f40592492652c7367c5d5710b6b05b680e10d87a'],
  // キャストの NG 日（会社ルートの plans/2026-11-11-cast-list.md の PR-C。#298 の 0071 を時刻つきの名前に移した）
  ['20261203T0036_cast_ng_days.sql', '3eb7a8e4fbbec178190280f4b473f3859f0e7b0d22804e6bb889403d42887de4'],
  // 台本の確認版への合意（要件 docs/requirements/production/schedule-commit.md の FR-PROD-SCHED-065・066。#300 の 0072 を時刻つきに移した。同じ分が重なったので 0037）
  ['20261203T0037_script_agreements.sql', '7ba3e3c3280f614f70bfa0765f0f0fef4470cfa16597cb801deb4609f35735c0'],
  ['20261204T1010_script_revisions.sql', '2f91624e0719f2bcd4e2fcdcfc382d7cd50d5bb9a838e3f913b63bfb5dd122f4'],
  ['20261203T0800_post_schedule.sql', '74073d354e675e297eff8f7088e101a19bfe582b3cda4afa73cf16bcc4ec1285'],
  ['20261203T1200_line_ledgers.sql', '321f77c713934e834f6e86e4916ec0aa9502840df51a7b09f1b0d00dcc029f4b'],
  ['20261204T0100_road_use_applicant.sql', 'a8b8a16aa029742d437f354fe6de1ab8a2fc2ed6a7799d8b5dfbe64e1c82bed4'],
  // 渡す（締めの記録の個人の行と経費の行の結び。会社ルートの plans/2026-11-28-production-money-line.md の手順12）
  ['20261204T0608_remainder_payouts.sql', '975dbf00d5e49664204bef5bc7636b500c7d1b8d246b3724e24a85648fd55dfd'],
]);

const fingerprint = text => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');

// #145 が別枝で 0022 を使う。この枝にそのファイルが無いときだけ、22 を飛ばして次の番号を連番とみなす。
// 0029〜0040 と 0042〜0048 は 2026-10-24 の波で先に入る別の枝（C:/ONwt/MIGRATION-ORDER.md）。main に寄せたら消す。
// 62・64・65 はキャストの枝（作品の役目・キャスト一覧・NG 日）、63 は香盤の版（#266）の予約。予算書の読み取りの定義（0066・0067。番号は仮）は、この枝に無いときだけ飛ばす。
const RESERVED_MISSING = new Set([22, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 62, 63, 64, 65]);

export function numberingProblems(names) {
  return migrationNameProblems(names, {reservedMissing: RESERVED_MISSING});
}

const files = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();

test('移行の名前は連番が先・時刻が後で、番号の抜けも重複も無い', () => {
  assert.deepEqual(numberingProblems(files), []);
});

test('main に入った移行は書き換えていない', () => {
  const changed = [...MERGED].filter(([name, hash]) =>
    files.includes(name) && fingerprint(readFileSync(join(dir, name), 'utf8')) !== hash).map(([name]) => name);
  assert.deepEqual(changed, [], '書き換えずに、次の移行を足して直す');
});

test('main に入った移行は消していない', () => {
  assert.deepEqual([...MERGED.keys()].filter(name => !files.includes(name)), []);
});

test('新しい移行は指紋の一覧に載っている', () => {
  assert.deepEqual(files.filter(name => !MERGED.has(name)), [], '足した移行の指紋を MERGED に1行足す');
});

test('番号の検査は抜けと重複と名前の崩れを見逃さない', () => {
  assert.deepEqual(numberingProblems(['0001_a.sql', '0002_b.sql']), []);
  assert.equal(numberingProblems(['0001_a.sql', '0003_b.sql']).length, 1);
  assert.equal(numberingProblems(['0001_a.sql', '0001_b.sql']).length, 1);
  assert.match(numberingProblems(['0001_a.sql', '0001_b.sql']).join('\n'), /重複/);
  assert.equal(numberingProblems(['1_a.sql']).length, 1);
});

test('時刻つきの名前は連番の後ろに置き、同じ時刻と逆順と実在しない時刻は落とす', () => {
  const plain = {reservedMissing: new Set()};
  assert.deepEqual(migrationNameProblems(['0001_a.sql', '0002_b.sql', '20261124T0800_c.sql', '20261124T0801_d.sql'], plain), []);
  assert.match(migrationNameProblems(['20261124T0800_a.sql', '20261124T0800_b.sql'], plain).join('\n'), /重複/);
  const reverse = migrationNameProblems(['0001_a.sql', '20261124T0800_b.sql', '3000_c.sql'], plain);
  assert.ok(reverse.some((line) => line.includes('逆順')), reverse.join('\n'));
  assert.equal(migrationNameProblems(['0001_a.sql', '20261124T0800_b.sql', '0099_c.sql'], plain).some((line) => line.includes('逆順')), false);
  for (const bad of ['20260230T0800_a.sql', '20261124T2500_a.sql', '20260229T0000_a.sql', '20251124T0800_a.sql']) {
    assert.equal(migrationNameProblems([bad], plain).length, 1, bad);
  }
  assert.deepEqual(migrationNameProblems(['20280229T0000_a.sql'], plain), []);
});

test('0022 は別の枝が使う番号なので、ファイルが無くても 0023 を連番とみなし、0022 があればふつうの連番に戻る', () => {
  const through21 = [];
  for (let n = 1; n <= 21; n += 1) through21.push(`${String(n).padStart(4, '0')}_x.sql`);
  assert.deepEqual(numberingProblems([...through21, '0023_y.sql']), []);
  assert.deepEqual(numberingProblems([...through21, '0022_z.sql', '0023_y.sql']), []);
  assert.equal(numberingProblems([...through21, '0024_y.sql']).length, 1);
  assert.equal(numberingProblems([...through21, '0022_z.sql', '0024_y.sql']).length, 1);
});
