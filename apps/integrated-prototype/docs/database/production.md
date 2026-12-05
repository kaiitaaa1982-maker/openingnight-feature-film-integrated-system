<!-- 生成物。直さない。正本は DB の定義（src/**/*.sql）と docs/database/dictionary.json。作り直しは node scripts/build-db-docs.mjs -->
# 制作（production）の表

[目次へ戻る](README.md)

## ER 図

```mermaid
erDiagram
  budget_driver_marks {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER budget_version_id FK "予算書の版（budget_versions）"
    TEXT category_code FK "費目の区分（A〜K）"
    INTEGER line_no FK "区分の中の行番号"
  }
  budget_outlook_settings {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER budget_version_id FK "予算書の版（budget_versions）"
    INTEGER base_revision_id FK "基準稿（script_revisions）。空は指定なし"
  }
  cast_cm_conflicts {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER cast_id FK "キャスト（cast_members）"
  }
  cast_managers {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER cast_id FK "キャスト（cast_members）"
  }
  cast_members {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER agency_partner_id FK "事務所（partners）"
  }
  cast_ng_days {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER cast_id FK "キャスト（cast_members）"
    INTEGER receipt_id FK "受け取り（cast_ng_receipts。追加の行だけ）"
    INTEGER withdraws_id FK "取り下げの行が指す追加の行（cast_ng_days）"
  }
  cast_ng_receipts {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER cast_id FK "キャスト（cast_members）"
  }
  cast_role_links {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER cast_id FK "キャスト（cast_members）"
    INTEGER ends_link_id FK "外しの行が指す結び付きの行（cast_role_links）"
  }
  day_scene_assignments {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER shooting_day_id FK "撮影日（shooting_days）"
    INTEGER scene_id FK "シーン（scenes）"
  }
  notebook_posts {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER space_id FK "スペース"
    INTEGER corrects_post_id FK "訂正元の連絡"
  }
  notebook_receipts {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER post_id FK "連絡"
  }
  notebook_spaces {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
  }
  outlook_advices {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER budget_version_id FK "予算書の版（budget_versions）"
    INTEGER revision_id FK "今の稿（script_revisions）"
    INTEGER base_revision_id FK "基準稿（script_revisions）。空は指定なし"
  }
  permit_applicant_versions {
    INTEGER id PK "行のID"
  }
  permit_application_documents {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER application_id FK "申請（permit_applications）"
    INTEGER document_id FK "原本（source_documents）"
  }
  permit_application_versions {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER application_id FK "申請（permit_applications）"
    INTEGER office_id FK "提出先（permit_offices）"
  }
  permit_applications {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
  }
  permit_office_versions {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER office_id FK "提出先（permit_offices）"
  }
  permit_offices {
    INTEGER id PK "行のID"
  }
  post_cuts {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER project_id FK "案件（projects）"
    INTEGER work_id FK "作品（works）"
  }
  post_deliverable_events {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER item_id FK "納品物の行（post_deliverable_items）"
  }
  post_deliverable_items {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER project_id FK "案件（projects）"
    INTEGER work_id FK "作品（works）"
    INTEGER committee_contract_id FK "委員会の契約（committee_contracts。任意）"
    INTEGER committee_term_version_id FK "委員会の契約の条件版（committee_term_versions。任意）"
    INTEGER sales_deliverable_id FK "取引先への納品（sales_deliverables。任意）"
  }
  post_note_actions {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER note_id FK "指摘（post_notes）"
    INTEGER fixed_cut_id FK "直した版（post_cuts。任意）"
  }
  post_notes {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER cut_id FK "見た版（post_cuts）"
  }
  post_schedule_versions {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER project_id FK "案件"
    INTEGER work_id FK "作品"
  }
  post_task_events {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER task_id FK "タスク（post_tasks）"
  }
  post_tasks {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER project_id FK "案件（projects）"
    INTEGER work_id FK "作品（works）"
  }
  prep_tasks {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER project_id FK "案件（projects）"
    INTEGER work_id FK "作品（works）"
    INTEGER shooting_day_id FK "関係する撮影日（shooting_days）。空でもよい"
    INTEGER scene_id FK "関係するシーン（scenes）。空でもよい"
  }
  preprod_document_placements {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER document_id FK "原本（source_documents）"
    INTEGER shooting_day_id FK "撮影日（任意）"
    INTEGER scene_id FK "シーン（任意）"
  }
  production_appearances {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    INTEGER scene_id PK, FK "シーン（scenes）"
    TEXT character_key PK, FK "役（production_characters）"
  }
  production_arrangement_versions {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER partner_id FK "取引先（partners。任意）"
  }
  production_calls {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    INTEGER day_id PK, FK "撮影日（shooting_days）"
    TEXT character_key PK, FK "役（production_characters）"
  }
  production_character_prep_versions {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
  }
  production_character_tier_heads {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
  }
  production_character_tiers {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（production_character_tier_heads）"
    TEXT character_key PK "役（production_characters の key）"
  }
  production_characters {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT key PK "役の識別子。画面では自動の値、台本の確定では「role:役名」"
  }
  production_day_slots {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    INTEGER day_id PK, FK "撮影日（shooting_days）"
    TEXT key PK "項目の識別子（画面で自動に作る）"
  }
  production_location_equipment {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT location_key PK, FK "ロケ地（production_location_layouts）"
    TEXT zone_key FK "区画（production_location_zones）"
    TEXT equipment_key PK "備品の識別子（ロケ地の中で一意。保存をまたいで変わらない）"
  }
  production_location_layout_photos {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT location_key PK, FK "ロケ地（production_location_layouts）"
    INTEGER photo_no PK "番号（ロケ地の中で1から）"
    TEXT zone_key FK "区画（production_location_zones。備品の画像なら空）"
    TEXT equipment_key FK "備品（production_location_equipment。区画の写真なら空）"
    INTEGER document_id FK "原本（source_documents）"
  }
  production_location_layouts {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT location_key PK "ロケ地（production_locations の key）"
  }
  production_location_parkings {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT location_key PK, FK "ロケ地（production_locations）"
    INTEGER parking_no PK "番号（1から。並び順）"
  }
  production_location_plans {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT location_key PK, FK "ロケ地（production_locations）"
  }
  production_location_point_photos {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT location_key PK, FK "ロケ地（production_locations）"
    TEXT point_key PK, FK "地点（production_location_points）"
    INTEGER photo_no PK "番号（1から。並び順）"
    INTEGER document_id FK "写真の原本（source_documents）"
  }
  production_location_points {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT location_key PK, FK "ロケ地（production_locations）"
    TEXT point_key PK "地点の識別子（保存をまたいで変わらない）"
  }
  production_location_scout_stops {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT scout_key PK, FK "ロケハン（production_location_scouts）"
    INTEGER stop_no PK "順（1から）"
    TEXT location_key FK "ロケ地（production_locations）"
    TEXT point_key FK "地点（production_location_points）"
  }
  production_location_scouts {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT scout_key PK "ロケハンの識別子"
  }
  production_location_wires {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT location_key PK, FK "配置図（production_location_layouts）"
    INTEGER wire_no PK "番号（1から）"
  }
  production_location_zones {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT location_key PK, FK "配置図（production_location_layouts）"
    TEXT zone_key PK "区画の識別子（保存をまたいで変わらない）"
  }
  production_locations {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT key PK "ロケ地の識別子（画面で自動に作る）"
  }
  production_looks {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT key PK "衣装・メイクの識別子（画面で自動に作る）"
    TEXT character_key FK "役（production_characters）"
  }
  production_revisions {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
  }
  production_road_use_details {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT request_key PK, FK "道路使用の依頼の識別子（production_road_use_requests）"
  }
  production_road_use_leads {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT request_key PK, FK "道路使用の依頼の識別子（production_road_use_requests）"
  }
  production_road_use_marks {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT request_key PK, FK "道路使用の依頼の識別子（production_road_use_requests）"
    INTEGER mark_no PK "依頼の中の印の並び（1〜20）"
  }
  production_road_use_phrases {
    INTEGER org_id PK "組織（organizations）。データの持ち主"
    INTEGER phrase_no PK "組織の中の定型文の番号（1〜100 は最初から入っている文、足した文は 101 から）"
    INTEGER version PK "番号ごとの版（1から。止めると1つ足す）"
  }
  production_road_use_requests {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    TEXT request_key PK "依頼の識別子（UUID）"
    INTEGER sketch_document_id FK "線を手で引いたスクショの原本（source_documents）"
    INTEGER application_id FK "下書きの許可申請（permit_applications）"
  }
  production_room_assignment_rows {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品"
    INTEGER day_id PK, FK "撮影日"
    TEXT location_key PK, FK "ロケ地（production_room_assignments）"
    TEXT character_key PK "役（production_characters の key）"
  }
  production_room_assignments {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    INTEGER day_id PK, FK "撮影日（shooting_days）"
    TEXT location_key PK, FK "ロケ地の配置図（production_location_layouts）"
  }
  production_scene_details {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    INTEGER scene_id PK, FK "シーン（scenes）"
    TEXT location_key FK "ロケ地（production_locations）"
  }
  production_scene_looks {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    INTEGER scene_id PK, FK "シーン（scenes）"
    TEXT look_key PK, FK "衣装・メイク（production_looks）"
  }
  production_transition_marks {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    INTEGER day_id PK, FK "撮影日（shooting_days）"
    INTEGER scene_id PK, FK "シーン（scenes）"
  }
  prop_item_versions {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER item_id FK "品目（prop_items）"
    INTEGER meeting_id FK "この版を決めた打ち合わせ（prop_meetings）。打ち合わせの外で直した版は NULL"
  }
  prop_items {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
  }
  prop_meetings {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
  }
  road_use_ai_calls {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
  }
  road_use_ai_results {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER call_id FK "頼んだ回（road_use_ai_calls）"
  }
  scene_art_item_versions {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER scene_id FK "シーン（任意）"
  }
  scene_shoot_plan_versions {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER scene_id FK "シーン"
  }
  scenes {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER project_id FK "案件（projects）"
    INTEGER work_id FK "作品（works）"
  }
  script_review_agreements {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER review_id FK "確認版（workflow_script_reviews）"
  }
  script_revision_scene_roles {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER revision_id FK "稿（script_revisions）"
    INTEGER scene_id FK "稿のシーン（script_revision_scenes）"
  }
  script_revision_scenes {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER revision_id FK "稿（script_revisions）"
  }
  script_revisions {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER source_document_id FK "原本（source_documents）。任意"
  }
  script_scene_matches {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER revision_id FK "結ぶ側の稿（script_revisions）"
    TEXT scene_no FK "結ぶ側のシーン番号"
    INTEGER prev_revision_id FK "前の稿（script_revisions。種類が same のときだけ）"
    TEXT prev_scene_no FK "前の稿のシーン番号（種類が same のときだけ）"
  }
  shooting_day_records {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER project_id FK "案件（projects）"
    INTEGER work_id FK "作品（works）"
    INTEGER shooting_day_id FK "撮影日（shooting_days）"
    INTEGER source_document_id FK "置いた原本（source_documents）"
  }
  shooting_day_report_items {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER project_id FK "案件（projects）"
    INTEGER work_id FK "作品（works）"
    INTEGER shooting_day_id FK "撮影日（shooting_days）"
    INTEGER scene_id FK "関わるシーン（任意）"
    INTEGER record_id FK "読み取った日報の原本（任意）"
    INTEGER replaces_id FK "直した・取り下げた前の項目"
  }
  shooting_days {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER project_id FK "案件（projects）"
    INTEGER work_id FK "作品（works）"
  }
  shooting_scene_reads {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER project_id FK "案件（projects）"
    INTEGER work_id FK "作品（works）"
    INTEGER shooting_day_id FK "撮影日（shooting_days。1つの束は1つの撮影日だけ）"
    INTEGER scene_id FK "シーン（scenes）"
    INTEGER source_document_id FK "香盤の原本（source_documents。任意）"
  }
  shooting_scene_result_reads {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER scene_id FK "シーン（scenes。結果の行と同じ）"
    INTEGER result_id PK, FK "撮影の結果の行（shooting_scene_results）"
  }
  shooting_scene_results {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER project_id FK "案件（projects）"
    INTEGER work_id FK "作品（works）"
    INTEGER shooting_day_id FK "撮影日（shooting_days）"
    INTEGER scene_id FK "シーン（scenes）"
    INTEGER postponed_to_day_id FK "順延の移し先の撮影日（同じ作品の別の日。無ければ未割当）"
  }
  shooting_transition_rule_versions {
    INTEGER id PK "行のID"
  }
  work_role_grants {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（works）"
    INTEGER ends_grant_id FK "終了の行が指す付与の行（work_role_grants）"
  }
  work_template_files {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER template_id FK "ひな型（work_templates）"
    INTEGER document_id FK "共通の原本（source_documents）"
  }
  work_template_folder_revisions {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER folder_id FK "フォルダ（work_template_folders）"
  }
  work_template_folders {
    INTEGER id PK "行のID"
  }
  work_template_moves {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER template_id FK "ひな型（work_templates）"
    INTEGER folder_id FK "移した先のフォルダ（work_template_folders）"
  }
  work_template_versions {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER template_id FK "ひな型（work_templates）"
  }
  work_templates {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER folder_id FK "フォルダ（work_template_folders）"
    INTEGER copied_from_template_id FK "複製元のひな型（任意）"
  }
  workflow_raw_artifacts {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER project_id FK "案件（projects）"
    INTEGER work_id FK "作品（works）"
  }
  workflow_schedule_previews {
    TEXT token PK "日程案の識別子（確定のときに送る）"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER artifact_id FK "台本の原本（workflow_raw_artifacts）"
    INTEGER review_id FK "元にした台本の確認（workflow_script_reviews）"
  }
  workflow_script_commit_days {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER commit_id PK, FK "台本の登録確定（workflow_script_commits）"
    INTEGER work_id FK "作品（works）"
    INTEGER shooting_day_id PK, FK "撮影日（shooting_days）"
  }
  workflow_script_commit_scenes {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER commit_id PK, FK "台本の登録確定（workflow_script_commits）"
    INTEGER work_id FK "作品（works）"
    INTEGER scene_id PK, FK "作ったシーン（scenes）"
  }
  workflow_script_commits {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER artifact_id FK "台本の原本（workflow_raw_artifacts）"
    INTEGER review_id FK "確定に使った台本の確認（workflow_script_reviews）"
  }
  workflow_script_reviews {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER artifact_id FK "台本の原本（workflow_raw_artifacts）"
    INTEGER work_id FK "作品（works）"
  }
  budget_driver_marks }o--|| budget_version_lines : "budget_version_id,category_code,line_no"
  budget_driver_marks }o--|| works : "work_id"
  budget_outlook_settings }o--o| script_revisions : "work_id,base_revision_id"
  budget_outlook_settings }o--|| budget_versions : "budget_version_id"
  budget_outlook_settings }o--|| works : "work_id"
  cast_cm_conflicts }o--|| cast_members : "cast_id"
  cast_managers }o--|| cast_members : "cast_id"
  cast_members }o--o| partners : "agency_partner_id"
  cast_ng_days }o--o| cast_ng_days : "withdraws_id"
  cast_ng_days }o--o| cast_ng_receipts : "receipt_id"
  cast_ng_days }o--|| cast_members : "cast_id"
  cast_ng_receipts }o--|| cast_members : "cast_id"
  cast_role_links }o--o| cast_role_links : "ends_link_id"
  cast_role_links }o--|| cast_members : "cast_id"
  cast_role_links }o--|| works : "work_id"
  day_scene_assignments }o--|| scenes : "work_id,scene_id"
  day_scene_assignments }o--|| shooting_days : "work_id,shooting_day_id"
  notebook_posts }o--o| notebook_posts : "space_id,corrects_post_id"
  notebook_posts }o--|| notebook_spaces : "work_id,space_id"
  notebook_receipts }o--|| notebook_posts : "post_id"
  notebook_spaces }o--|| works : "work_id"
  outlook_advices }o--o| script_revisions : "work_id,base_revision_id"
  outlook_advices }o--|| script_revisions : "work_id,revision_id"
  outlook_advices }o--|| budget_versions : "budget_version_id"
  outlook_advices }o--|| works : "work_id"
  permit_application_documents }o--|| source_documents : "document_id"
  permit_application_documents }o--|| permit_applications : "application_id"
  permit_application_versions }o--|| permit_offices : "office_id"
  permit_application_versions }o--|| permit_applications : "application_id"
  permit_applications }o--|| works : "work_id"
  permit_office_versions }o--|| permit_offices : "office_id"
  post_cuts }o--|| works : "project_id,work_id"
  post_deliverable_events }o--|| post_deliverable_items : "work_id,item_id"
  post_deliverable_items }o--o| sales_deliverables : "sales_deliverable_id"
  post_deliverable_items }o--o| committee_term_versions : "committee_contract_id,committee_term_version_id"
  post_deliverable_items }o--|| works : "project_id,work_id"
  post_note_actions }o--o| post_cuts : "work_id,fixed_cut_id"
  post_note_actions }o--|| post_notes : "work_id,note_id"
  post_notes }o--|| post_cuts : "work_id,cut_id"
  post_schedule_versions }o--|| works : "project_id,work_id"
  post_task_events }o--|| post_tasks : "work_id,task_id"
  post_tasks }o--|| works : "project_id,work_id"
  prep_tasks }o--o| scenes : "work_id,scene_id"
  prep_tasks }o--o| shooting_days : "work_id,shooting_day_id"
  prep_tasks }o--|| works : "project_id,work_id"
  preprod_document_placements }o--o| scenes : "work_id,scene_id"
  preprod_document_placements }o--o| shooting_days : "work_id,shooting_day_id"
  preprod_document_placements }o--|| source_documents : "document_id"
  preprod_document_placements }o--|| works : "work_id"
  production_appearances }o--|| production_characters : "work_id,character_key"
  production_appearances }o--|| scenes : "work_id,scene_id"
  production_arrangement_versions }o--o| partners : "partner_id"
  production_arrangement_versions }o--|| works : "work_id"
  production_calls }o--|| production_characters : "work_id,character_key"
  production_calls }o--|| shooting_days : "work_id,day_id"
  production_character_prep_versions }o--|| works : "work_id"
  production_character_tier_heads }o--|| works : "work_id"
  production_character_tiers }o--|| production_character_tier_heads : "work_id"
  production_characters }o--|| works : "work_id"
  production_day_slots }o--|| shooting_days : "work_id,day_id"
  production_location_equipment }o--|| production_location_zones : "work_id,location_key,zone_key"
  production_location_layout_photos }o--|| source_documents : "document_id"
  production_location_layout_photos }o--o| production_location_equipment : "work_id,location_key,equipment_key"
  production_location_layout_photos }o--o| production_location_zones : "work_id,location_key,zone_key"
  production_location_layouts }o--|| works : "work_id"
  production_location_parkings }o--|| production_locations : "work_id,location_key"
  production_location_plans }o--|| production_locations : "work_id,location_key"
  production_location_point_photos }o--|| source_documents : "document_id"
  production_location_point_photos }o--|| production_location_points : "work_id,location_key,point_key"
  production_location_points }o--|| production_locations : "work_id,location_key"
  production_location_scout_stops }o--|| production_location_points : "work_id,location_key,point_key"
  production_location_scout_stops }o--|| production_location_scouts : "work_id,scout_key"
  production_location_scouts }o--|| works : "work_id"
  production_location_wires }o--|| production_location_layouts : "work_id,location_key"
  production_location_zones }o--|| production_location_layouts : "work_id,location_key"
  production_locations }o--|| works : "work_id"
  production_looks }o--|| production_characters : "work_id,character_key"
  production_revisions }o--|| works : "work_id"
  production_road_use_details }o--|| production_road_use_requests : "work_id,request_key"
  production_road_use_leads }o--|| production_road_use_requests : "work_id,request_key"
  production_road_use_marks }o--|| production_road_use_requests : "work_id,request_key"
  production_road_use_requests }o--o| permit_applications : "application_id"
  production_road_use_requests }o--o| source_documents : "sketch_document_id"
  production_road_use_requests }o--|| works : "work_id"
  production_room_assignment_rows }o--|| production_room_assignments : "work_id,day_id,location_key"
  production_room_assignments }o--|| production_location_layouts : "work_id,location_key"
  production_room_assignments }o--|| shooting_days : "work_id,day_id"
  production_scene_details }o--o| production_locations : "work_id,location_key"
  production_scene_details }o--|| scenes : "work_id,scene_id"
  production_scene_looks }o--|| production_looks : "work_id,look_key"
  production_scene_looks }o--|| scenes : "work_id,scene_id"
  production_transition_marks }o--|| scenes : "work_id,scene_id"
  production_transition_marks }o--|| shooting_days : "work_id,day_id"
  prop_item_versions }o--o| prop_meetings : "meeting_id"
  prop_item_versions }o--|| prop_items : "item_id"
  prop_items }o--|| works : "work_id"
  prop_meetings }o--|| works : "work_id"
  road_use_ai_calls }o--|| works : "work_id"
  road_use_ai_results }o--|| road_use_ai_calls : "call_id"
  scene_art_item_versions }o--o| scenes : "work_id,scene_id"
  scene_art_item_versions }o--|| works : "work_id"
  scene_shoot_plan_versions }o--|| scenes : "work_id,scene_id"
  scene_shoot_plan_versions }o--|| works : "work_id"
  scenes }o--|| works : "project_id,work_id"
  scenes }o--|| projects : "project_id"
  script_review_agreements }o--|| workflow_script_reviews : "work_id,review_id"
  script_revision_scene_roles }o--|| script_revision_scenes : "revision_id,scene_id"
  script_revision_scenes }o--|| script_revisions : "work_id,revision_id"
  script_revisions }o--o| source_documents : "source_document_id"
  script_revisions }o--|| works : "work_id"
  script_scene_matches }o--o| script_revision_scenes : "prev_revision_id,prev_scene_no"
  script_scene_matches }o--|| script_revision_scenes : "revision_id,scene_no"
  script_scene_matches }o--|| script_revisions : "work_id,revision_id"
  shooting_day_records }o--o| source_documents : "source_document_id"
  shooting_day_records }o--|| shooting_days : "work_id,shooting_day_id"
  shooting_day_records }o--|| works : "project_id,work_id"
  shooting_day_report_items }o--o| shooting_day_report_items : "replaces_id"
  shooting_day_report_items }o--o| shooting_day_records : "record_id"
  shooting_day_report_items }o--o| scenes : "work_id,scene_id"
  shooting_day_report_items }o--|| shooting_days : "work_id,shooting_day_id"
  shooting_day_report_items }o--|| works : "project_id,work_id"
  shooting_days }o--|| works : "project_id,work_id"
  shooting_scene_reads }o--o| source_documents : "source_document_id"
  shooting_scene_reads }o--|| scenes : "work_id,scene_id"
  shooting_scene_reads }o--|| shooting_days : "work_id,shooting_day_id"
  shooting_scene_reads }o--|| works : "project_id,work_id"
  shooting_scene_result_reads }o--|| scenes : "work_id,scene_id"
  shooting_scene_result_reads }o--|| shooting_scene_results : "result_id"
  shooting_scene_results }o--|| scenes : "work_id,scene_id"
  shooting_scene_results }o--o| shooting_days : "work_id,postponed_to_day_id"
  shooting_scene_results }o--|| shooting_days : "work_id,shooting_day_id"
  shooting_scene_results }o--|| works : "project_id,work_id"
  work_role_grants }o--o| work_role_grants : "ends_grant_id"
  work_role_grants }o--|| works : "work_id"
  work_template_files }o--|| source_documents : "document_id"
  work_template_files }o--|| work_templates : "template_id"
  work_template_folder_revisions }o--|| work_template_folders : "folder_id"
  work_template_moves }o--|| work_template_folders : "folder_id"
  work_template_moves }o--|| work_templates : "template_id"
  work_template_versions }o--|| work_templates : "template_id"
  work_templates }o--o| work_templates : "copied_from_template_id"
  work_templates }o--|| work_template_folders : "folder_id"
  workflow_raw_artifacts }o--|| works : "project_id,work_id"
  workflow_schedule_previews }o--|| workflow_script_reviews : "review_id"
  workflow_schedule_previews }o--|| workflow_raw_artifacts : "artifact_id"
  workflow_script_commit_days }o--|| shooting_days : "work_id,shooting_day_id"
  workflow_script_commit_days }o--|| workflow_script_commits : "commit_id"
  workflow_script_commit_scenes }o--|| scenes : "work_id,scene_id"
  workflow_script_commit_scenes }o--|| workflow_script_commits : "commit_id"
  workflow_script_commits }o--|| workflow_script_reviews : "review_id"
  workflow_script_commits }o--|| workflow_raw_artifacts : "artifact_id"
  workflow_script_reviews }o--|| workflow_raw_artifacts : "work_id,artifact_id"
```

主キーと参照の列だけを載せる。組織（organizations・memberships）への参照は省く。

## 表の一覧

| 表 | 論理名 | 説明 |
|---|---|---|
| [budget_driver_marks](#budget_driver_marks) | 予算書の行の量の印 | 予算書の行が、台本から数えたどの量（シーン数・夜シーン数・撮影日数など）に比例するかの印。driver が fixed の行は印を外す。追記だけで、同じ行の最新の印が有効。予算書の版と作品の案件が同じでなければ入れられない。 |
| [budget_outlook_settings](#budget_outlook_settings) | 予算の見通しの設定 | 見通しの前提（基準稿と、1日の撮影分）。予算書の版ごと・作品ごと。追記だけで最新が有効。後の行に値の無い欄は前の行の値を残す。 |
| [cast_cm_conflicts](#cast_cm_conflicts) | キャストの CM の競合案件 | キャストの CM の競合案件（何件でも。業種・社名・期間は必須、商品名は備考）。キャストを直すたびに入れ直す。 |
| [cast_managers](#cast_managers) | キャストのマネージャー | キャストのマネージャー（何人でも。連絡先つき）。キャストを直すたびに入れ直す。 |
| [cast_members](#cast_members) | キャスト | 役を演じる人。組織の中で1人1件で、作品をまたいで使う。版の番号つきで上書きし、直した項目の名前だけを監査の記録に残す。 |
| [cast_ng_days](#cast_ng_days) | キャストの NG 日 | NG 日を1日1行で持つ。時間帯（終日・午前・午後・夕方以降・時刻の範囲）と確からしさ（確定・調整できるかもしれない）つき。取り下げるときは元の行を指す取り下げの行を足す。いまの NG 日は取り下げの無い行から導く。追記だけで、変更・削除はできない。 |
| [cast_ng_receipts](#cast_ng_receipts) | キャストの NG 日の受け取り | 事務所などから NG 日を受け取った1回。受け取った期間・受け取った日・経路を持つ。NG 日が1日も無い受け取り（期間の全部に出られる）も残す。追記だけで、変更・削除はできない。 |
| [cast_role_links](#cast_role_links) | 役とキャストの結び付き | 作品の役（production_characters.key）とキャストの結び付き。1つの役にいま1人。外すときは元の行を指す外しの行を足す。追記だけ。役の行への外部キーは持たない（制作画面の保存が役の行を入れ直すため）。 |
| [day_scene_assignments](#day_scene_assignments) | 撮影日ごとのシーン | 撮影日1日に割り当てたシーン1つと、その撮影順・予定・実績を表す。撮影日を更新すると、その日の割り当てを消して作り直す。 |
| [notebook_posts](#notebook_posts) | 連絡帳の連絡 | 型（定型の連絡）・欄の値・本文・添付・デザインを持つ連絡。追記だけで、直すときは訂正の連絡を出す。 |
| [notebook_receipts](#notebook_receipts) | 連絡帳の既読と了解 | 連絡×人×種類（既読・了解）で1行。追記だけ。 |
| [notebook_spaces](#notebook_spaces) | 連絡帳のスペース | 作品ごとの連絡のスペース（全体・部署・任意の組）。追記だけ。 |
| [outlook_advices](#outlook_advices) | 予算の進言 | ラインプロデューサーから企画側のプロデューサーへの進言。稿・予算書の版・基準稿・前提・見通しの結果・工夫の案・本文を、出した時点で固定して残す。結果はサーバーが計算し直した値で、送られた値ではない。追記だけで、変更・削除はできない。 |
| [permit_applicant_versions](#permit_applicant_versions) | 許可申請の申請者の版 | 組織ごとの許可申請の申請者（住所・会社名・代表者の肩書と名前・電話）の版。道路使用許可申請書の表紙に入れる。追記だけで、いちばん新しい版を使う。本番の組織の値は代表が画面から入れる（会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順6）。 |
| [permit_application_documents](#permit_application_documents) | 許可申請の原本の結び付き | 申請と共通の原本（source_documents）の結び付き（申請書・略図・地図・許可証・通知書）。同じ原本は1つの申請に1回。追記だけ。 |
| [permit_application_versions](#permit_application_versions) | 許可申請の版 | 申請の中身（提出先・場所・使う期間・申請日・受け取り予定日・受け取った日・状態・手数料）。申請ごとの連番で追記だけで、いまの中身は最新の版。状態を変えるときも版を足す。 |
| [permit_applications](#permit_applications) | 許可申請 | 撮影の許可申請の1件（作品と種類）。中身は版の表に持つ。書き換えない。 |
| [permit_office_versions](#permit_office_versions) | 許可申請の提出先の設定の版 | 提出先ごとの受け取りまでの日数（中N日）と、期間でまとめて申請できる上限の日数。提出先ごとの連番で追記だけ。わからない値は NULL。 |
| [permit_offices](#permit_offices) | 許可申請の提出先 | 道路使用許可・公園や施設の使用許可を出す先（警察署・役所・施設の管理者）。組織の中で名前は一意。書き換えない。 |
| [post_cuts](#post_cuts) | 編集の版 | 作品・話ごとに積む編集の版（途中・確定・完成）。視聴のリンク（Vimeo の非公開リンクなど。https だけ）を持つ。足すだけ |
| [post_deliverable_events](#post_deliverable_events) | 納品物の状態の記録 | 納品物の状態（未・制作中・確認中・要再納品・納品済み）の記録。今の状態は最後の行から導く。足すだけ |
| [post_deliverable_items](#post_deliverable_items) | 納品物の行 | 契約の納入の条項・取引先の納品ガイド・手で足した納品物の行。委員会の契約の条件版と、取引先への納品（sales_deliverables）を指せる。足すだけ |
| [post_note_actions](#post_note_actions) | 指摘への対応 | 指摘への対応の記録（直した・見送り・保留・戻す）。指摘の今の状態は最後の行から導く。見送りは理由が必須。足すだけ |
| [post_notes](#post_notes) | ポスプロの指摘 | 版を見て出た指示の構造化されたメモ（TC・観点・誰から・担当・内容）。人の名前は持たない。足すだけ |
| [post_schedule_versions](#post_schedule_versions) | 仕上げ予定の版 | 作品別カレンダーの予定と日別の備考・仮指定。編集ごとに版を追加する。 |
| [post_task_events](#post_task_events) | タスクの記録 | タスクの済み・戻す・期日の変更の記録。今の状態は行の順に読んで導く。足すだけ |
| [post_tasks](#post_tasks) | ポスプロの工程のタスク | 工程（編集・音・カラコレ・試写・完成試写・その他）ごとのタスク。済み・期日の変更は post_task_events から導く。足すだけ |
| [prep_tasks](#prep_tasks) | 撮影準備の作業 | 撮影に向けた準備の作業1件を表す。撮影日やシーンに結びつけてもよく、日々スケの画面で登録・更新する。 |
| [preprod_document_placements](#preprod_document_placements) | プリプロの保管庫の置き場 | 共通の原本（source_documents）を、どの作品のどの種類の置き場に置いたかの記録。追記だけで、いまの置き場は原本×作品ごとの最新の行。 |
| [production_appearances](#production_appearances) | 出演（シーン×役） | どのシーンにどの役が出るかを1行ずつ持つ。台本の確定で出演者から作り、制作の画面の保存で入れ直す。 |
| [production_arrangement_versions](#production_arrangement_versions) | 手配の版 | 撮影機材・特機・照明・録音機材・トラック・ロケバス・車両とドライバーの手配。手配の識別子ごとの連番で追記だけ。いまの手配は最新の版。金額は持たない（経費の行で持つ）。 |
| [production_calls](#production_calls) | 役の入り時間 | 撮影日ごとに、役の入り時間・支度完了・バラしの時刻を1行ずつ持つ。制作の画面で保存するたびに入れ直す。 |
| [production_character_prep_versions](#production_character_prep_versions) | 役の準備の分の版 | 作品の役ごとの準備（メイク直しなど）の分を、役ごとに 1 から続く版で持つ（追記だけ）。最小と最大が両方 NULL は未確定で決まりの幅で見積もり、両方 0 は準備の時間を取らない人。役の表は制作の保存で入れ直すので、外部キーで結ばず作品と役のキーで持つ。 |
| [production_character_tier_heads](#production_character_tier_heads) | 役の格の版 | 作品の役の格の版（1作品1行）。格の保存を版で止める。 |
| [production_character_tiers](#production_character_tiers) | 役の格 | 役ごとの格（主演・準主演・脇役・その他）。部屋割りの基準 R3。行の無い役は格が未設定（推し量って埋めない）。役へは外部キーを張らず、消えた役の格は読むときに使わない。 |
| [production_characters](#production_characters) | 役 | 作品に出てくる役を1行ずつ持つ。制作の画面で保存するたびに作品の分を消して入れ直し、台本の確定では出演者名から自動で足す。 |
| [production_day_slots](#production_day_slots) | 日々スケの項目 | 撮影日の中の、シーン以外の項目（移動・食事など）を1行ずつ持つ。予定と実績の時刻を持ち、制作の画面の保存で入れ直す。 |
| [production_location_equipment](#production_location_equipment) | 区画の備品 | 区画に結ぶ備品の行（名前・数・メモ）。小道具・美術の表とは別。区画を消すと一緒に消える。 |
| [production_location_layout_photos](#production_location_layout_photos) | 区画の写真・備品の画像 | 区画に結んだ写真と、備品の画像（備品1つに1枚）。中身は共通の原本の表に置き、ここは原本の ID だけを持つ。区画か備品のどちらか1つを指し、消すと結び付きも消える（原本は残る）。 |
| [production_location_layouts](#production_location_layouts) | ロケ地の配置図 | ロケ地1か所の配置図の頭。版と喫煙スペースの有無（有・無・未確認。既定は未確認で推し量らない）を持つ。保存は配置図ごとの版で止める。制作の保存がロケ地を消して入れ直すのでロケ地へ外部キーを張らず、配置図の保存がロケ地の有無を同じ保存の中で確かめ、ロケ地を外す制作の保存が配置図も消す。 |
| [production_location_parkings](#production_location_parkings) | ロケ地の駐車場 | ロケ地1か所の駐車場を1件ずつ持つ。番号が並び順。料金・拠点からの距離・車の高さの注意はメモに書く。QR コードは地図のリンクから画面で描き、画像は持たない。制作の画面の保存で作品の分を消して入れ直し、駐車場を送らないロケ地は今の行を残す。ロケ地を消すと一緒に消える。 |
| [production_location_plans](#production_location_plans) | ロケ地の見取り図 | ロケ地1か所の手描きの見取り図を1行で持つ。制作の画面で保存するたびに入れ直す。 |
| [production_location_point_photos](#production_location_point_photos) | 地点の写真 | 地点に結んだロケハンの写真。中身は共通の原本の表に置き、ここは原本の ID と並び順だけを持つ。地点を消すと結び付きも消える（原本は残る）。制作の保存は地点を入れ直すので、残る地点の結び付きは同じ保存の中で入れ直す。 |
| [production_location_points](#production_location_points) | ロケ地の地点 | ロケ地1か所の地点（Google マップのポイント）を1件ずつ持つ。識別子は保存をまたいで変わらず、番号が並び順。座標は緯度・経度を100万倍した整数で、両方あるか両方無い。読めない座標は空のまま。制作の画面の保存で作品の分を消して入れ直し、地点を送らないロケ地は今の行を残す。ロケ地を消すと一緒に消える。 |
| [production_location_scout_stops](#production_location_scout_stops) | ロケハンの地点 | ロケハンで見て回る地点の順。地点は制作のロケ地マップの地点を指し、ロケハンが使っている地点は消せない（制作の保存は同じ保存の中でこの行を消して入れ直す）。滞在と次の地点までの移動の分（空は未定）と、移動の出所（地図・手）を持つ。ロケハンを消すと一緒に消える。 |
| [production_location_scouts](#production_location_scouts) | ロケハン | 作品ごとのロケハン1回（日付・出発の時刻と場所・出発から1か所目までの移動の分・同行・メモ）。保存はロケハンごとの版で止める。到着の時刻は持たず、画面と印刷が出発・滞在・移動から導く。わからない値は空のまま。 |
| [production_location_wires](#production_location_wires) | 配置図の配線 | 配置図の上の配線の線（電源・映像・音声）。点の並びを JSON で持つ。長さ・本数は持たない。配置図を消すと一緒に消える。 |
| [production_location_zones](#production_location_zones) | 配置図の区画 | 配置図の上の区画（演出ベース・録音ベース・撮影部と照明部の機材置き場・機材部屋・制作ベース・控室・メイクルーム・喫煙所・その他）。位置と大きさは見取り図の座標（0〜10000 の1万分率）。定員は控室とメイクルームだけ。配置図を消すと一緒に消える。 |
| [production_locations](#production_locations) | ロケ地 | 作品で使うロケ地を1行ずつ持つ。制作の画面で保存するたびに作品の分を消して入れ直す。 |
| [production_looks](#production_looks) | 衣装・メイク | 役ごとの衣装・メイクの組み合わせ（衣装番号）を1行ずつ持つ。制作の画面で保存するたびに入れ直す。 |
| [production_revisions](#production_revisions) | 制作情報の版 | 作品ごとに、制作情報（役・ロケ地・香盤の詳細など）の版の番号を1行で持つ。保存と台本の確定のたびに番号を1つ上げ、同時の保存の衝突を見分けるのに使う。 |
| [production_road_use_details](#production_road_use_details) | 道路使用の依頼の車両と使うシーン | 道路使用の依頼ごとの「撮影で車両を使うか」（使わない・使う・未確認）と、使うシーン（その作品の香盤のシーン番号の並び。台本の抜粋に使う）。分からなければ未確認のまま残し、略図と出す前に確かめる所に出す。依頼の行と同じ作業中のデータで、依頼を直すたびに入れ直す（会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順3）。 |
| [production_road_use_leads](#production_road_use_leads) | 道路使用の依頼の現場責任者 | 道路使用の依頼ごとの現場責任者（住所・名前・電話）。申請書の表紙の現場責任者の欄に入れる。依頼の行と同じ作業中のデータで、依頼を直すたびに入れ直す。行が無い依頼は未確認と読み、出す前に確かめる所に出す。監査には字数だけを残す（会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順6）。 |
| [production_road_use_marks](#production_road_use_marks) | 道路使用の依頼のカメラと被写体の印 | 制作部が道路使用の依頼の地図の上に置く、カメラの位置と向き・被写体の位置の印（手順書の決まり H。brain の D-070 の3）。略図に描く。AI は推し量らない。依頼の行と同じ作業中のデータで、依頼を直すたびに全部入れ直す（依頼の版で止め、監査は依頼の行の audit_log に直す前と後の印の数を残す）。 |
| [production_road_use_phrases](#production_road_use_phrases) | 道路使用の申請書の定型文 | 組織ごとの道路使用の申請書の定型文（目的（表紙の撮影の概要）・方法・略図の注意事項）。画面で足す・止める。選んだ文はそのまま書類に入り、AI は残りの文だけを書く（会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順2）。行は足すだけで、番号ごとに版を重ねる。最新の版の active が 0 なら止めた文。番号の 1〜100 は最初から入っている文（アプリの BUILTIN_PHRASES）で、止めたときだけ行が入る。 |
| [production_road_use_requests](#production_road_use_requests) | 道路使用の依頼 | 制作部がロケ地の地点の上に引いた線（またはスクショの上の手書き）で「この道のこの範囲を使いたい」と申請する人へ出す依頼。Claude Code が作った道路使用許可の申請の下書き（permit_applications の準備の版）を指す。寸法は人が現地で測った値だけを持つ。状態と形（線・日付・寸法）は版を進めて上書きする（docs/rules/database.md の「状態は行を足す」の例外。ロケハン・配置図と同じ作業中の制作のデータで、正本の記録は申請の版〈permit_application_versions。追記だけ〉が持つため）。代わりに、出す・直す・下書き・取り下げのたびに前後の状態と形を audit_log に残す。 |
| [production_room_assignment_rows](#production_room_assignment_rows) | 部屋割りの行 | 部屋割りの1人ずつの行。部屋（控室の区画）・当てた基準の番号・出どころ（システムの案か人の直しか）・直した理由。区画と役へは外部キーを張らず、消えた区画・出なくなった役は読むときに要確認にする。 |
| [production_room_assignments](#production_room_assignments) | 部屋割り | 撮影日×ロケ地の部屋割りの頭。版と確定（誰がいつ・確定した時点の入力の指紋）。確定は要確認が0のときだけ。配置図を消すと一緒に消える。 |
| [production_scene_details](#production_scene_details) | シーンの詳細 | シーン（scenes）1つに、ページ数・予定尺・ロケ地を足す行。制作の画面の保存で入れ直し、台本の確定でも予定尺とページ数を入れる。 |
| [production_scene_looks](#production_scene_looks) | シーンの衣装・メイク | どのシーンでどの衣装・メイクを使うかを1行ずつ持つ。出演する役のシーンにだけ付けられ、制作の画面の保存で入れ直す。 |
| [production_transition_marks](#production_transition_marks) | 切り替えの印 | 撮影日×シーンの切り替えの印（前のシーンから続く流れか・準備が要る役）。日々スケの JSON の取り込みと制作の画面が書き、制作の保存で作品の分を入れ直す（印を送らない保存では今の印を残す）。印の無いシーンは行を持たない。 |
| [prop_item_versions](#prop_item_versions) | 小道具の品目の版 | 品目の中身（シーン・撮影日・場面・品目・数・種別・部署・担当・状態・次の行動・期限・出典・台本の記述・メモ）。品目ごとの連番で追記だけで、いまの中身は最新の版。打ち合わせで決めた版はその回を指す。 |
| [prop_items](#prop_items) | 小道具の品目 | 小道具の品目の1件（作品と鍵）。中身は版の表に持つ。書き換えない。 |
| [prop_meetings](#prop_meetings) | 小道具の打ち合わせ | 小道具の打ち合わせの1回（作品・日付・題・出た部署・メモ）。その回で決めた品目の版がこの行を指す。書き換えない。 |
| [road_use_ai_calls](#road_use_ai_calls) | 道路使用の申請書の文章を AI に頼んだ回 | 画面の「申請書を作る」で Claude API に申請書の目的・方法と略図の注意事項の文を頼む前に1行足す（brain の D-070）。組織ごとの1日（日本時間）の回数の上限は、番号（seq）を 1 から数えて (組織・日・番号) を一意にすることで守る（同時に押されても上限を超えない）。入力は要約だけを持ち、依頼のメモの本文は残さない。金額は持たない。追記だけで、書き換えと削除はトリガーが断る。 |
| [road_use_ai_results](#road_use_ai_results) | 道路使用の申請書の文章を AI に頼んだ結果 | road_use_ai_calls の1回ごとの結果を1行足す（brain の D-070）。ok は検査を通して書類に使った文を持つ。rejected は決まり A の語・URL・数字などの検査で断った、failed は呼び出しの失敗。結果の行が無い回は、呼び出しの途中で止まった回。追記だけで、書き換えと削除はトリガーが断る。 |
| [scene_art_item_versions](#scene_art_item_versions) | 美術の項目の版 | 飾り・小道具・作り物の項目。項目の識別子ごとの連番で追記だけ。シーンは任意。 |
| [scene_shoot_plan_versions](#scene_shoot_plan_versions) | シーンの撮影の方針の版 | シーンごとの撮影の手法と要る機材のメモ。シーンごとの連番で追記だけ。 |
| [scenes](#scenes) | シーン | 作品の台本の1シーン。台本の取込を確定したときや制作の画面で作り、版を確かめて書き換える。撮影日への割り当てや準備タスクがついたシーンは、案件・作品を変えられない |
| [script_review_agreements](#script_review_agreements) | 台本の確認版への合意 | 台本の確認版（workflow_script_reviews）ごとに、監督・助監督・脚本家の役目を持つ人が役目ごとに押した合意。新しい確認版には引き継がない。追記だけ。 |
| [script_revision_scene_roles](#script_revision_scene_roles) | 台本の稿のシーンの出演 | 稿のシーンに出る役の名前を1行ずつ持つ。役の名前は台本の文字のまま（人の名前ではない）。追記だけ。 |
| [script_revision_scenes](#script_revision_scenes) | 台本の稿のシーン | 稿ごとの1シーン1行。S#・昼夜・場所・あらすじ・尺・頁を持つ。追記だけ。順（ord）は1から飛ばず、シーン数を超えない。 |
| [script_revisions](#script_revisions) | 台本の稿 | 作品ごとの連番の版として登録した台本の稿（決定稿・改稿・差し込みを含む1冊）。ラベル・受け取った日・シーン数を持つ。追記だけで、変更・削除・番号の飛びはできない。 |
| [script_scene_matches](#script_scene_matches) | 台本の稿のシーンの結び | S# が動いた場面を、人が前の稿のどの場面と同じと決めたか（またはそのシーンを新しい場面と決めたか）の記録。追記だけで、同じ場面への結びは最新の行が有効。結ぶ先は直前の稿に限る。 |
| [shooting_day_records](#shooting_day_records) | 撮影日の記録の原本 | 撮影日×種類（日々スケの確定版・5部署の日報・スクリプター記録）ごとの原本の記録（追記だけ）。原本そのものは共通の原本の表（source_documents）に置き、この表はその ID を指す。「不要」は理由つきの行で残す |
| [shooting_day_report_items](#shooting_day_report_items) | 日報の項目 | 部署の日報の項目（申し送り・問題・事故とけが・経費の手がかり・そのほか。数字は持たない。追記だけ）。直しと取り下げは前の行を指す新しい行。事故・けがは書ける人だけが読める |
| [shooting_days](#shooting_days) | 撮影日 | 作品の撮影日1日分を班ごとに表す。台本の日程の確定か日々スケの画面で作り、同じ作品・日付・班は1行だけ。 |
| [shooting_scene_reads](#shooting_scene_reads) | 香盤の読みの記録 | AI が香盤の画像を読んだ記録（追記だけ。変更・削除は DB が断る）。1回の取り込み（読みの束）で、撮影日×シーンごとに別のモデルの独立した2回の読みを持つ。2回が一致した（読めず を除く）シーンだけ撮影の結果を足し、割れたシーンは読みの記録だけを残して人に聞く（要確認） |
| [shooting_scene_result_reads](#shooting_scene_result_reads) | 撮影の結果と読みの束の結び | AI が入れた撮影の結果の行と、その根拠の読みの束の結び（追記だけ）。この行がある結果の行が AI の入れた結果。結べるのは、別のモデルの2回の読みが一致し、その読みを読み替えた結果（撮れた→撮影完了・一部→一部・撮れず→移し先の無い順延）の行だけ（DB のトリガーが断る） |
| [shooting_scene_results](#shooting_scene_results) | 撮影の結果 | 撮影日×シーンごとの撮影の結果（撮影完了・一部・順延・欠番。追記だけ）。いまの結果は連番の最も大きい行。割当の ID は保存のたびに変わるので撮影日とシーンに結ぶ。day_scene_assignments.outcome は読むだけの写しとし、こちらを正本にする |
| [shooting_transition_rule_versions](#shooting_transition_rule_versions) | 切り替えの決まりの版 | 組織ごとの撮影の切り替えの所要時間（連続・シーン替え・衣装替え・昼→夜・準備・移動）を、種類ごとに 1 から続く版で持つ（追記だけ）。いまの値は種類ごとに最新の版で、行の無い種類は計算の既定値（brain の wiki/10_manual/shooting-transition-times.md）で見る。 |
| [work_role_grants](#work_role_grants) | 作品ごとの役目 | 作品×人×役目の付与と終了。役目を外すときは書き換えず、元の付与の行を指す終了の行を足す。いまの役目は終了の無い付与の行。追記だけ。 |
| [work_template_files](#work_template_files) | 業務ひな型の原本 | Word・Excel・PowerPoint の原本（共通の原本 source_documents を指す）の置き直しの履歴。置き直すと番号が増え、古い原本も残る。追記だけ。 |
| [work_template_folder_revisions](#work_template_folder_revisions) | 業務ひな型のフォルダの直し | フォルダの改名・説明の更新・やめる／戻すの履歴。追記だけ。最新の行が現在の値。 |
| [work_template_folders](#work_template_folders) | 業務ひな型のフォルダ | 業務の種類ごとのフォルダ（宿の手配・ロケハン・撮影許可の依頼など。利用者が足していく）。追記だけ。名前・説明は作ったときの値で、直しは work_template_folder_revisions に足す。 |
| [work_template_moves](#work_template_moves) | 業務ひな型の移動 | ひな型を別のフォルダへ移した履歴。追記だけ。最新の行が現在のフォルダ（無ければ work_templates.folder_id）。 |
| [work_template_versions](#work_template_versions) | 業務ひな型の版 | ひな型の版ごとの中身（部品の並び・穴の定義・出どころ・Google ドライブの出どころ）。2版目からは理由が要る。追記だけ。 |
| [work_templates](#work_templates) | 業務ひな型 | フォルダの中のひな型1通の本体。中身は版（work_template_versions）に持つ。追記だけ。 |
| [workflow_raw_artifacts](#workflow_raw_artifacts) | 受領した原本 | 取り込んだ台本または売上報告のファイル1つを、原本のまま1行で持つ。取り込みの画面で書き、変更も削除もできない。 |
| [workflow_schedule_previews](#workflow_schedule_previews) | 日程案（確定前） | 確認済みの台本から作った撮影の日程案を、確定の前に1行で持つ。作った本人が15分のうちに1回だけ確定に使え、使うと consumed を1にする。 |
| [workflow_script_commit_days](#workflow_script_commit_days) | 台本確定の撮影日 | 台本の確定のとき、日程案の日ごとに、同じ日付・同じ班の撮影日を1行ずつ持つ（新しく作った日と、もとからあった日）。確定の記録を書いたときにトリガーが自動で入れる。 |
| [workflow_script_commit_scenes](#workflow_script_commit_scenes) | 台本確定のシーン | 台本の確定で作ったシーンを1行ずつ持つ。確定の記録を書いたときにトリガーが自動で入れる。 |
| [workflow_script_commits](#workflow_script_commits) | 台本の登録確定 | 台本の日程案を確定し、シーン・撮影日・割り当てを作った記録を1行で持つ。原本1つにつき1回だけ書く。 |
| [workflow_script_reviews](#workflow_script_reviews) | 台本の確認（版） | 台本の原本から読み取ったシーンの一覧を、人が確かめて直した版を1行で持つ。確かめるたびに版を積み、変更も削除もできない。 |

## budget_driver_marks

**予算書の行の量の印** — 予算書の行が、台本から数えたどの量（シーン数・夜シーン数・撮影日数など）に比例するかの印。driver が fixed の行は印を外す。追記だけで、同じ行の最新の印が有効。予算書の版と作品の案件が同じでなければ入れられない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 4 | budget_version_id | INTEGER | 予算書の版（budget_versions） | 不可 | - | FK（複合）→ budget_version_lines |
| 5 | category_code | TEXT（列挙） | 費目の区分（A〜K） | 不可 | - | FK（複合）→ budget_version_lines、値: A / B / C / D / E / F / G / H / I / J / K |
| 6 | line_no | INTEGER | 区分の中の行番号 | 不可 | - | FK（複合）→ budget_version_lines、CHECK: typeof(line_no)='integer' AND line_no BETWEEN 1 AND 1000 |
| 7 | driver | TEXT（列挙） | 量の種類（fixed 固定・scene_count・total_minutes・location_count・night_scenes・cast_count・shoot_days・cast_person_days・props_count・props_vehicle） | 不可 | - | 値: fixed / scene_count / total_minutes / location_count / night_scenes / cast_count / shoot_days / cast_person_days / props_count / props_vehicle |
| 8 | basis | TEXT（列挙） | 比べ方（ratio 基準稿との比・qty 予算書の想定量との比べ。driver が fixed のときは空） | 可 | - | 値: ratio / qty |
| 9 | marked_by | INTEGER | 印を付けた利用者（users） | 不可 | - | FK（複合）→ memberships |
| 10 | marked_at | TEXT | 印を付けた日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, marked_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, budget_version_id, category_code, line_no) → budget_version_lines(org_id, version_id, category_code, line_no)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- CHECK: (driver='fixed' AND basis IS NULL) OR (driver<>'fixed' AND basis IS NOT NULL)
- 索引 budget_driver_marks_line_idx: (org_id, work_id, budget_version_id, category_code, line_no)
- 索引 budget_driver_marks_user_idx: (org_id, marked_by)
- 索引 budget_driver_marks_version_idx: (org_id, budget_version_id, category_code, line_no)
- トリガー budget_driver_marks_no_delete: 削除の前
- トリガー budget_driver_marks_no_update: 更新の前
- トリガー budget_driver_marks_same_project: 追加の前

## budget_outlook_settings

**予算の見通しの設定** — 見通しの前提（基準稿と、1日の撮影分）。予算書の版ごと・作品ごと。追記だけで最新が有効。後の行に値の無い欄は前の行の値を残す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ script_revisions、FK（複合）→ works |
| 4 | budget_version_id | INTEGER | 予算書の版（budget_versions） | 不可 | - | FK（複合）→ budget_versions |
| 5 | base_revision_id | INTEGER | 基準稿（script_revisions）。空は指定なし | 可 | - | FK（複合）→ script_revisions |
| 6 | day_minutes | INTEGER | 1日の撮影分（分。30〜1440）。空は未入力 | 可 | - | CHECK: day_minutes IS NULL OR (typeof(day_minutes)='integer' AND day_minutes BETWEEN 30 AND 1440) |
| 7 | set_by | INTEGER | 設定した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 8 | set_at | TEXT | 設定した日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, set_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, base_revision_id) → script_revisions(org_id, work_id, id)
- 複合の参照: (org_id, budget_version_id) → budget_versions(org_id, id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- CHECK: base_revision_id IS NOT NULL OR day_minutes IS NOT NULL
- 索引 budget_outlook_settings_base_idx: (org_id, work_id, base_revision_id)
- 索引 budget_outlook_settings_scope_idx: (org_id, work_id, budget_version_id)
- 索引 budget_outlook_settings_user_idx: (org_id, set_by)
- トリガー budget_outlook_settings_no_delete: 削除の前
- トリガー budget_outlook_settings_no_update: 更新の前
- トリガー budget_outlook_settings_same_project: 追加の前

## cast_cm_conflicts

**キャストの CM の競合案件** — キャストの CM の競合案件（何件でも。業種・社名・期間は必須、商品名は備考）。キャストを直すたびに入れ直す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | cast_id | INTEGER | キャスト（cast_members） | 不可 | - | FK（複合）→ cast_members |
| 4 | sort_no | INTEGER | 並び順 | 不可 | - | CHECK: sort_no BETWEEN 1 AND 50 |
| 5 | industry | TEXT | 業種 | 不可 | - | CHECK: length(trim(industry)) BETWEEN 1 AND 60 |
| 6 | company | TEXT | 社名 | 不可 | - | CHECK: length(trim(company)) BETWEEN 1 AND 120 |
| 7 | starts_on | TEXT | 開始日 | 不可 | - | CHECK: length(starts_on)=10 AND substr(starts_on,5,1)='-' AND substr(starts_on,8,1)='-' AND ltrim(substr(starts_on,1,4)\|\|substr(starts_on,6,2)\|\|substr(starts_on,9,2),'0123456789')='' AND substr(starts_on,6,2) BETWEEN '01' AND '12' AND substr(starts_on,9,2) BETWEEN '01' AND '31' |
| 8 | ends_on | TEXT | 終了日 | 不可 | - | CHECK: length(ends_on)=10 AND substr(ends_on,5,1)='-' AND substr(ends_on,8,1)='-' AND ltrim(substr(ends_on,1,4)\|\|substr(ends_on,6,2)\|\|substr(ends_on,9,2),'0123456789')='' AND substr(ends_on,6,2) BETWEEN '01' AND '12' AND substr(ends_on,9,2) BETWEEN '01' AND '31' |
| 9 | note | TEXT | 備考（商品名など） | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 500 |

表の制約:

- 複合の一意: (org_id, cast_id, sort_no)
- 複合の参照: (org_id, cast_id) → cast_members(org_id, id)
- CHECK: starts_on<=ends_on

## cast_managers

**キャストのマネージャー** — キャストのマネージャー（何人でも。連絡先つき）。キャストを直すたびに入れ直す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | cast_id | INTEGER | キャスト（cast_members） | 不可 | - | FK（複合）→ cast_members |
| 4 | sort_no | INTEGER | 並び順 | 不可 | - | CHECK: sort_no BETWEEN 1 AND 20 |
| 5 | name | TEXT | 名前 | 不可 | - | CHECK: length(trim(name)) BETWEEN 1 AND 120 |
| 6 | phone | TEXT | 電話 | 可 | - | CHECK: phone IS NULL OR length(phone) BETWEEN 1 AND 40 |
| 7 | email | TEXT | メール | 可 | - | CHECK: email IS NULL OR length(email) BETWEEN 3 AND 254 |

表の制約:

- 複合の一意: (org_id, cast_id, sort_no)
- 複合の参照: (org_id, cast_id) → cast_members(org_id, id)

## cast_members

**キャスト** — 役を演じる人。組織の中で1人1件で、作品をまたいで使う。版の番号つきで上書きし、直した項目の名前だけを監査の記録に残す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | name | TEXT | 名前 | 不可 | - | CHECK: length(trim(name)) BETWEEN 1 AND 120 |
| 4 | name_kana | TEXT | 読み | 可 | - | CHECK: name_kana IS NULL OR length(name_kana) BETWEEN 1 AND 120 |
| 5 | phone | TEXT | 電話 | 可 | - | CHECK: phone IS NULL OR length(phone) BETWEEN 1 AND 40 |
| 6 | email | TEXT | メール | 可 | - | CHECK: email IS NULL OR length(email) BETWEEN 3 AND 254 |
| 7 | agency_partner_id | INTEGER | 事務所（partners） | 可 | - | FK（複合）→ partners |
| 8 | favorite_food | TEXT | 好きな食べ物 | 可 | - | CHECK: favorite_food IS NULL OR length(favorite_food) BETWEEN 1 AND 500 |
| 9 | smokes | INTEGER（真偽 0/1） | タバコを吸うか（1 はい・0 いいえ・空は未確認） | 可 | - | - |
| 10 | can_smoke_on_screen | INTEGER（真偽 0/1） | 劇中で吸えるか（1 はい・0 いいえ・空は未確認） | 可 | - | - |
| 11 | notes | TEXT | 備考（銘柄など） | 可 | - | CHECK: notes IS NULL OR length(notes) BETWEEN 1 AND 2000 |
| 12 | version | INTEGER | 版の番号 | 不可 | 1 | CHECK: version>0 |
| 13 | created_by | INTEGER | 作った利用者（users） | 不可 | - | FK（複合）→ memberships |
| 14 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 15 | updated_by | INTEGER | 最後に直した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 16 | updated_at | TEXT | 最後に直した日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, updated_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, agency_partner_id) → partners(org_id, id)
- 索引 cast_members_org_idx: (org_id, name)

## cast_ng_days

**キャストの NG 日** — NG 日を1日1行で持つ。時間帯（終日・午前・午後・夕方以降・時刻の範囲）と確からしさ（確定・調整できるかもしれない）つき。取り下げるときは元の行を指す取り下げの行を足す。いまの NG 日は取り下げの無い行から導く。追記だけで、変更・削除はできない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | cast_id | INTEGER | キャスト（cast_members） | 不可 | - | FK（複合）→ cast_members |
| 4 | kind | TEXT（列挙） | 行の種類（add 追加・withdraw 取り下げ） | 不可 | - | 値: add / withdraw |
| 5 | receipt_id | INTEGER | 受け取り（cast_ng_receipts。追加の行だけ） | 可 | - | FK（複合）→ cast_ng_receipts |
| 6 | withdraws_id | INTEGER | 取り下げの行が指す追加の行（cast_ng_days） | 可 | - | FK（複合）→ cast_ng_days |
| 7 | ng_date | TEXT | NG の日 | 不可 | - | CHECK: length(ng_date)=10 AND substr(ng_date,5,1)='-' AND substr(ng_date,8,1)='-' AND ltrim(substr(ng_date,1,4)\|\|substr(ng_date,6,2)\|\|substr(ng_date,9,2),'0123456789')='' AND substr(ng_date,6,2) BETWEEN '01' AND '12' AND substr(ng_date,9,2) BETWEEN '01' AND '31' |
| 8 | time_band | TEXT（列挙） | 時間帯（all_day 終日・morning 午前・afternoon 午後・evening 夕方以降・range 時刻の範囲。追加の行だけ） | 可 | - | 値: all_day / morning / afternoon / evening / range |
| 9 | time_from | TEXT | 時刻の範囲の始まり（HH:MM。時間帯が時刻の範囲のときだけ） | 可 | - | CHECK: time_from IS NULL OR (length(time_from)=5 AND substr(time_from,3,1)=':' AND ltrim(substr(time_from,1,2)\|\|substr(time_from,4,2),'0123456789')='' AND substr(time_from,1,2) BETWEEN '00' AND '23' AND substr(time_from,4,2) BETWEEN '00' AND '59') |
| 10 | time_to | TEXT | 時刻の範囲の終わり（HH:MM。時間帯が時刻の範囲のときだけ） | 可 | - | CHECK: time_to IS NULL OR (length(time_to)=5 AND substr(time_to,3,1)=':' AND ltrim(substr(time_to,1,2)\|\|substr(time_to,4,2),'0123456789')='' AND substr(time_to,1,2) BETWEEN '00' AND '23' AND substr(time_to,4,2) BETWEEN '00' AND '59') |
| 11 | certainty | TEXT（列挙） | 確からしさ（firm 確定・tentative 調整できるかもしれない。追加の行だけ） | 可 | - | 値: firm / tentative |
| 12 | reason | TEXT | 取り下げの理由 | 可 | - | CHECK: reason IS NULL OR length(reason) BETWEEN 1 AND 500 |
| 13 | entered_by | INTEGER | 入れた利用者（users） | 不可 | - | FK（複合）→ memberships |
| 14 | entered_at | TEXT | 入れた日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, withdraws_id)
- 複合の参照: (org_id, entered_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, withdraws_id) → cast_ng_days(org_id, id)
- 複合の参照: (org_id, receipt_id) → cast_ng_receipts(org_id, id)
- 複合の参照: (org_id, cast_id) → cast_members(org_id, id)
- CHECK: (kind='add' AND receipt_id IS NOT NULL AND withdraws_id IS NULL AND time_band IS NOT NULL AND certainty IS NOT NULL) OR (kind='withdraw' AND receipt_id IS NULL AND withdraws_id IS NOT NULL AND time_band IS NULL AND certainty IS NULL)
- CHECK: (time_band='range' AND time_from IS NOT NULL AND time_to IS NOT NULL AND time_from<time_to) OR ((time_band IS NULL OR time_band<>'range') AND time_from IS NULL AND time_to IS NULL)
- 索引 cast_ng_days_cast_idx: (org_id, cast_id, ng_date)
- トリガー cast_ng_days_in_period: 追加の前
- トリガー cast_ng_days_no_delete: 削除の前
- トリガー cast_ng_days_no_update: 更新の前
- トリガー cast_ng_days_withdraw_target: 追加の前

## cast_ng_receipts

**キャストの NG 日の受け取り** — 事務所などから NG 日を受け取った1回。受け取った期間・受け取った日・経路を持つ。NG 日が1日も無い受け取り（期間の全部に出られる）も残す。追記だけで、変更・削除はできない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | cast_id | INTEGER | キャスト（cast_members） | 不可 | - | FK（複合）→ cast_members |
| 4 | period_from | TEXT | 受け取った期間の始まり | 不可 | - | CHECK: length(period_from)=10 AND substr(period_from,5,1)='-' AND substr(period_from,8,1)='-' AND ltrim(substr(period_from,1,4)\|\|substr(period_from,6,2)\|\|substr(period_from,9,2),'0123456789')='' AND substr(period_from,6,2) BETWEEN '01' AND '12' AND substr(period_from,9,2) BETWEEN '01' AND '31' |
| 5 | period_to | TEXT | 受け取った期間の終わり | 不可 | - | CHECK: length(period_to)=10 AND substr(period_to,5,1)='-' AND substr(period_to,8,1)='-' AND ltrim(substr(period_to,1,4)\|\|substr(period_to,6,2)\|\|substr(period_to,9,2),'0123456789')='' AND substr(period_to,6,2) BETWEEN '01' AND '12' AND substr(period_to,9,2) BETWEEN '01' AND '31' |
| 6 | received_on | TEXT | 受け取った日 | 不可 | - | CHECK: length(received_on)=10 AND substr(received_on,5,1)='-' AND substr(received_on,8,1)='-' AND ltrim(substr(received_on,1,4)\|\|substr(received_on,6,2)\|\|substr(received_on,9,2),'0123456789')='' AND substr(received_on,6,2) BETWEEN '01' AND '12' AND substr(received_on,9,2) BETWEEN '01' AND '31' |
| 7 | channel | TEXT（列挙） | 受け取った経路（agency 事務所・self 本人・phone 電話・email メール・other その他） | 不可 | - | 値: agency / self / phone / email / other |
| 8 | note | TEXT | 備考 | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 500 |
| 9 | entered_by | INTEGER | 入れた利用者（users） | 不可 | - | FK（複合）→ memberships |
| 10 | entered_at | TEXT | 入れた日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, entered_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, cast_id) → cast_members(org_id, id)
- CHECK: period_from<=period_to
- 索引 cast_ng_receipts_cast_idx: (org_id, cast_id)
- トリガー cast_ng_receipts_no_delete: 削除の前
- トリガー cast_ng_receipts_no_update: 更新の前

## cast_role_links

**役とキャストの結び付き** — 作品の役（production_characters.key）とキャストの結び付き。1つの役にいま1人。外すときは元の行を指す外しの行を足す。追記だけ。役の行への外部キーは持たない（制作画面の保存が役の行を入れ直すため）。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 4 | character_key | TEXT | 役の ID（production_characters.key） | 不可 | - | CHECK: length(character_key) BETWEEN 1 AND 320 |
| 5 | cast_id | INTEGER | キャスト（cast_members） | 不可 | - | FK（複合）→ cast_members |
| 6 | kind | TEXT（列挙） | 行の種類（link 結び付き・unlink 外し） | 不可 | - | 値: link / unlink |
| 7 | ends_link_id | INTEGER | 外しの行が指す結び付きの行（cast_role_links） | 可 | - | FK（複合）→ cast_role_links |
| 8 | linked_by | INTEGER | 結んだ・外した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 9 | linked_at | TEXT | 結んだ・外した日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, ends_link_id)
- 複合の参照: (org_id, ends_link_id) → cast_role_links(org_id, id)
- 複合の参照: (org_id, linked_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, cast_id) → cast_members(org_id, id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- CHECK: (kind='link' AND ends_link_id IS NULL) OR (kind='unlink' AND ends_link_id IS NOT NULL)
- 索引 cast_role_links_cast_idx: (org_id, cast_id)
- 索引 cast_role_links_work_idx: (org_id, work_id)
- トリガー cast_role_links_no_delete: 削除の前
- トリガー cast_role_links_no_update: 更新の前
- トリガー cast_role_links_one_cast: 追加の前
- トリガー cast_role_links_unlink_target: 追加の前

## day_scene_assignments

**撮影日ごとのシーン** — 撮影日1日に割り当てたシーン1つと、その撮影順・予定・実績を表す。撮影日を更新すると、その日の割り当てを消して作り直す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ scenes、FK（複合）→ shooting_days |
| 4 | shooting_day_id | INTEGER | 撮影日（shooting_days） | 不可 | - | FK（複合）→ shooting_days |
| 5 | scene_id | INTEGER | シーン（scenes） | 不可 | - | FK（複合）→ scenes |
| 6 | sequence_order | INTEGER | その日の撮影順（1から） | 不可 | - | CHECK: sequence_order>0 |
| 7 | planned_start | TEXT | 予定の開始日時（日本時間。撮影日か翌日） | 可 | - | - |
| 8 | planned_end | TEXT | 予定の終了日時 | 可 | - | - |
| 9 | actual_start | TEXT | 実際の開始日時 | 可 | - | - |
| 10 | actual_end | TEXT | 実際の終了日時 | 可 | - | - |
| 11 | outcome | TEXT（列挙） | 撮影結果（予定・一部撮影・撮影済み・未撮影） | 不可 | planned | 値: planned / partial / shot / not_shot |
| 12 | notes | TEXT | 備考 | 可 | - | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, shooting_day_id, scene_id)
- 複合の一意: (org_id, shooting_day_id, sequence_order)
- 複合の参照: (org_id, work_id, scene_id) → scenes(org_id, work_id, id)
- 複合の参照: (org_id, work_id, shooting_day_id) → shooting_days(org_id, work_id, id)
- CHECK: planned_end IS NULL OR planned_start IS NULL OR planned_end>planned_start
- CHECK: actual_end IS NULL OR actual_start IS NULL OR actual_end>actual_start

## notebook_posts

**連絡帳の連絡** — 型（定型の連絡）・欄の値・本文・添付・デザインを持つ連絡。追記だけで、直すときは訂正の連絡を出す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ notebook_spaces |
| 4 | space_id | INTEGER | スペース | 不可 | - | FK（複合）→ notebook_posts、FK（複合）→ notebook_spaces |
| 5 | template | TEXT（列挙） | 型 | 不可 | - | 値: daily / change / fitting / location / call / free |
| 6 | title | TEXT | 題 | 不可 | - | CHECK: length(trim(title)) BETWEEN 1 AND 200 |
| 7 | fields_json | TEXT | 欄の名前と値 | 不可 | - | CHECK: json_valid(fields_json) AND json_type(fields_json)='array' AND length(fields_json)<=20000 |
| 8 | body | TEXT | 本文 | 可 | - | CHECK: body IS NULL OR length(body) BETWEEN 1 AND 5000 |
| 9 | attachments_json | TEXT | 添付（source_documents の ID） | 不可 | [] | CHECK: json_valid(attachments_json) AND json_type(attachments_json)='array' AND length(attachments_json)<=2000 |
| 10 | design | TEXT（列挙） | デザイン | 不可 | - | 値: simple / table / print |
| 11 | needs_ack | INTEGER（真偽 0/1） | 了解を求めるか | 不可 | - | - |
| 12 | corrects_post_id | INTEGER | 訂正元の連絡 | 可 | - | FK（複合）→ notebook_posts |
| 13 | posted_by | INTEGER | 出した人 | 不可 | - | FK（複合）→ memberships |
| 14 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, space_id, id)
- 複合の参照: (org_id, posted_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, space_id, corrects_post_id) → notebook_posts(org_id, space_id, id)
- 複合の参照: (org_id, work_id, space_id) → notebook_spaces(org_id, work_id, id)
- 索引 notebook_posts_author_idx: (org_id, posted_by)
- 索引 notebook_posts_corrects_idx: (org_id, space_id, corrects_post_id)
- 索引 notebook_posts_space_idx: (org_id, space_id, id)
- 索引 notebook_posts_work_idx: (org_id, work_id, space_id)
- トリガー notebook_posts_no_delete: 削除の前
- トリガー notebook_posts_no_update: 更新の前

## notebook_receipts

**連絡帳の既読と了解** — 連絡×人×種類（既読・了解）で1行。追記だけ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | post_id | INTEGER | 連絡 | 不可 | - | FK（複合）→ notebook_posts |
| 4 | user_id | INTEGER | 人 | 不可 | - | FK（複合）→ memberships |
| 5 | kind | TEXT（列挙） | 種類（既読・了解） | 不可 | - | 値: read / ack |
| 6 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, post_id, user_id, kind)
- 複合の参照: (org_id, user_id) → memberships(org_id, user_id)
- 複合の参照: (org_id, post_id) → notebook_posts(org_id, id)
- 索引 notebook_receipts_post_idx: (org_id, post_id)
- 索引 notebook_receipts_user_idx: (org_id, user_id)
- トリガー notebook_receipts_no_delete: 削除の前
- トリガー notebook_receipts_no_update: 更新の前

## notebook_spaces

**連絡帳のスペース** — 作品ごとの連絡のスペース（全体・部署・任意の組）。追記だけ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 4 | kind | TEXT（列挙） | 種類（全体・部署・組） | 不可 | - | 値: all / department / group |
| 5 | name | TEXT | 名前 | 不可 | - | CHECK: length(trim(name)) BETWEEN 1 AND 80 |
| 6 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 7 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, work_id, id)
- 複合の一意: (org_id, work_id, name)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- 索引 notebook_spaces_author_idx: (org_id, created_by)
- トリガー notebook_spaces_no_delete: 削除の前
- トリガー notebook_spaces_no_update: 更新の前

## outlook_advices

**予算の進言** — ラインプロデューサーから企画側のプロデューサーへの進言。稿・予算書の版・基準稿・前提・見通しの結果・工夫の案・本文を、出した時点で固定して残す。結果はサーバーが計算し直した値で、送られた値ではない。追記だけで、変更・削除はできない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ script_revisions、FK（複合）→ script_revisions、FK（複合）→ works |
| 4 | budget_version_id | INTEGER | 予算書の版（budget_versions） | 不可 | - | FK（複合）→ budget_versions |
| 5 | revision_id | INTEGER | 今の稿（script_revisions） | 不可 | - | FK（複合）→ script_revisions |
| 6 | base_revision_id | INTEGER | 基準稿（script_revisions）。空は指定なし | 可 | - | FK（複合）→ script_revisions |
| 7 | day_minutes | INTEGER | 固定した時点の1日の撮影分（分）。空は未入力 | 可 | - | CHECK: day_minutes IS NULL OR (typeof(day_minutes)='integer' AND day_minutes BETWEEN 30 AND 1440) |
| 8 | signal | TEXT（列挙） | 信号（ok 収まる・within_contingency 予備費の範囲・over 予備費を超える・unknown 前提が足りない） | 不可 | - | 値: ok / within_contingency / over / unknown |
| 9 | incomplete | INTEGER（真偽 0/1） | 数を出せなかった行があるか（0 なし・1 あり） | 不可 | - | - |
| 10 | delta_yen | INTEGER | 見込みの差額（円）。信号が unknown のときは空 | 可 | - | CHECK: delta_yen IS NULL OR (typeof(delta_yen)='integer' AND delta_yen BETWEEN -1000000000000 AND 1000000000000) |
| 11 | ideas_json | TEXT | 工夫の案（text と、作品の中身に触れるかの touchesContent の配列） | 不可 | - | CHECK: json_valid(ideas_json) AND json_type(ideas_json)='array' AND length(ideas_json) BETWEEN 2 AND 20000 |
| 12 | body | TEXT | 本文。任意 | 可 | - | CHECK: body IS NULL OR length(trim(body)) BETWEEN 1 AND 4000 |
| 13 | result_json | TEXT | 固定した見通しの結果（印のある行・差額の大きい行・駆動量・数を出せなかった行） | 不可 | - | CHECK: json_valid(result_json) AND json_type(result_json)='object' AND length(result_json) BETWEEN 2 AND 120000 |
| 14 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 15 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, base_revision_id) → script_revisions(org_id, work_id, id)
- 複合の参照: (org_id, work_id, revision_id) → script_revisions(org_id, work_id, id)
- 複合の参照: (org_id, budget_version_id) → budget_versions(org_id, id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- CHECK: ideas_json<>'[]' OR body IS NOT NULL
- 索引 outlook_advices_base_idx: (org_id, work_id, base_revision_id)
- 索引 outlook_advices_budget_idx: (org_id, budget_version_id)
- 索引 outlook_advices_revision_idx: (org_id, work_id, revision_id)
- 索引 outlook_advices_user_idx: (org_id, created_by)
- 索引 outlook_advices_work_idx: (org_id, work_id, id)
- トリガー outlook_advices_no_delete: 削除の前
- トリガー outlook_advices_no_update: 更新の前
- トリガー outlook_advices_same_project: 追加の前

## permit_applicant_versions

**許可申請の申請者の版** — 組織ごとの許可申請の申請者（住所・会社名・代表者の肩書と名前・電話）の版。道路使用許可申請書の表紙に入れる。追記だけで、いちばん新しい版を使う。本番の組織の値は代表が画面から入れる（会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順6）。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | version_no | INTEGER | 組織の中の版（1から） | 不可 | - | CHECK: typeof(version_no)='integer' AND version_no>0 |
| 4 | address | TEXT | 申請者の住所（60字まで。表紙の枠に収まる長さ） | 可 | - | CHECK: address IS NULL OR length(address) BETWEEN 1 AND 60 |
| 5 | company | TEXT | 会社名（40字まで） | 可 | - | CHECK: company IS NULL OR length(company) BETWEEN 1 AND 40 |
| 6 | representative | TEXT | 代表者の肩書と名前（40字まで） | 可 | - | CHECK: representative IS NULL OR length(representative) BETWEEN 1 AND 40 |
| 7 | tel | TEXT | 電話（20字まで） | 可 | - | CHECK: tel IS NULL OR length(tel) BETWEEN 1 AND 20 |
| 8 | created_by | INTEGER | 版を足した利用者 | 不可 | - | FK（複合）→ memberships |
| 9 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, version_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 permit_applicant_versions_author_idx: (org_id, created_by)
- トリガー permit_applicant_versions_no_delete: 削除の前
- トリガー permit_applicant_versions_no_update: 更新の前

## permit_application_documents

**許可申請の原本の結び付き** — 申請と共通の原本（source_documents）の結び付き（申請書・略図・地図・許可証・通知書）。同じ原本は1つの申請に1回。追記だけ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | application_id | INTEGER | 申請（permit_applications） | 不可 | - | FK（複合）→ permit_applications |
| 4 | document_id | INTEGER | 原本（source_documents） | 不可 | - | FK（複合）→ source_documents |
| 5 | role | TEXT（列挙） | 書類の種類（application 申請書・sketch 略図・map 地図・permit 許可証・notice 通知書・other その他） | 不可 | - | 値: application / sketch / map / permit / notice / other |
| 6 | linked_by | INTEGER | 結び付けた利用者（users） | 不可 | - | FK（複合）→ memberships |
| 7 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, application_id, document_id)
- 複合の参照: (org_id, linked_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, document_id) → source_documents(org_id, id)
- 複合の参照: (org_id, application_id) → permit_applications(org_id, id)
- 索引 permit_application_documents_author_idx: (org_id, linked_by)
- 索引 permit_application_documents_document_idx: (org_id, document_id)
- トリガー permit_application_documents_no_delete: 削除の前
- トリガー permit_application_documents_no_update: 更新の前

## permit_application_versions

**許可申請の版** — 申請の中身（提出先・場所・使う期間・申請日・受け取り予定日・受け取った日・状態・手数料）。申請ごとの連番で追記だけで、いまの中身は最新の版。状態を変えるときも版を足す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | application_id | INTEGER | 申請（permit_applications） | 不可 | - | FK（複合）→ permit_applications |
| 4 | version_no | INTEGER | 版の番号（申請ごとの連番） | 不可 | - | CHECK: typeof(version_no)='integer' AND version_no>0 |
| 5 | office_id | INTEGER | 提出先（permit_offices） | 不可 | - | FK（複合）→ permit_offices |
| 6 | place | TEXT | 場所 | 不可 | - | CHECK: length(trim(place)) BETWEEN 1 AND 300 |
| 7 | starts_on | TEXT | 使う期間の始め | 不可 | - | CHECK: length(starts_on)=10 AND substr(starts_on,5,1)='-' AND substr(starts_on,8,1)='-' AND ltrim(substr(starts_on,1,4)\|\|substr(starts_on,6,2)\|\|substr(starts_on,9,2),'0123456789')='' |
| 8 | ends_on | TEXT | 使う期間の終わり | 不可 | - | CHECK: length(ends_on)=10 AND substr(ends_on,5,1)='-' AND substr(ends_on,8,1)='-' AND ltrim(substr(ends_on,1,4)\|\|substr(ends_on,6,2)\|\|substr(ends_on,9,2),'0123456789')='' |
| 9 | applied_on | TEXT | 申請日（窓口に出した日） | 可 | - | CHECK: applied_on IS NULL OR (length(applied_on)=10 AND substr(applied_on,5,1)='-' AND substr(applied_on,8,1)='-' AND ltrim(substr(applied_on,1,4)\|\|substr(applied_on,6,2)\|\|substr(applied_on,9,2),'0123456789')='') |
| 10 | pickup_on | TEXT | 受け取り予定日 | 可 | - | CHECK: pickup_on IS NULL OR (length(pickup_on)=10 AND substr(pickup_on,5,1)='-' AND substr(pickup_on,8,1)='-' AND ltrim(substr(pickup_on,1,4)\|\|substr(pickup_on,6,2)\|\|substr(pickup_on,9,2),'0123456789')='') |
| 11 | received_on | TEXT | 許可証などを受け取った日 | 可 | - | CHECK: received_on IS NULL OR (length(received_on)=10 AND substr(received_on,5,1)='-' AND substr(received_on,8,1)='-' AND ltrim(substr(received_on,1,4)\|\|substr(received_on,6,2)\|\|substr(received_on,9,2),'0123456789')='') |
| 12 | state | TEXT（列挙） | 状態（draft 準備・submitted 提出・permitted 許可・returned 差戻・withdrawn 取下・done 済み） | 不可 | - | 値: draft / submitted / permitted / returned / withdrawn / done |
| 13 | fee_yen | INTEGER | 手数料（円）。NULL は未確定 | 可 | - | CHECK: fee_yen IS NULL OR (typeof(fee_yen)='integer' AND fee_yen BETWEEN 0 AND 9007199254740991) |
| 14 | note | TEXT | メモ | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 2000 |
| 15 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 16 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, application_id, version_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, office_id) → permit_offices(org_id, id)
- 複合の参照: (org_id, application_id) → permit_applications(org_id, id)
- CHECK: ends_on>=starts_on
- CHECK: state IN ('draft','withdrawn') OR applied_on IS NOT NULL
- CHECK: received_on IS NULL OR state IN ('permitted','done')
- CHECK: pickup_on IS NULL OR applied_on IS NULL OR pickup_on>=applied_on
- CHECK: received_on IS NULL OR applied_on IS NULL OR received_on>=applied_on
- 索引 permit_application_versions_author_idx: (org_id, created_by)
- 索引 permit_application_versions_office_idx: (org_id, office_id)
- トリガー permit_application_versions_no_delete: 削除の前
- トリガー permit_application_versions_no_update: 更新の前
- トリガー permit_application_versions_sequence: 追加の前

## permit_applications

**許可申請** — 撮影の許可申請の1件（作品と種類）。中身は版の表に持つ。書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 4 | application_key | TEXT | 申請の識別子（作るときに申請と最初の版を1回で書くための一意の鍵） | 不可 | - | CHECK: length(application_key) BETWEEN 1 AND 64 |
| 5 | kind | TEXT（列挙） | 種類（road 道路・park 公園・facility 施設） | 不可 | - | 値: road / park / facility |
| 6 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 7 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, application_key)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- 索引 permit_applications_author_idx: (org_id, created_by)
- 索引 permit_applications_work_idx: (org_id, work_id)
- トリガー permit_applications_no_delete: 削除の前
- トリガー permit_applications_no_update: 更新の前

## permit_office_versions

**許可申請の提出先の設定の版** — 提出先ごとの受け取りまでの日数（中N日）と、期間でまとめて申請できる上限の日数。提出先ごとの連番で追記だけ。わからない値は NULL。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | office_id | INTEGER | 提出先（permit_offices） | 不可 | - | FK（複合）→ permit_offices |
| 4 | version_no | INTEGER | 版の番号（提出先ごとの連番） | 不可 | - | CHECK: typeof(version_no)='integer' AND version_no>0 |
| 5 | lead_business_days | INTEGER | 受け取りまでの日数（中N日。申請の翌日から N 日の窓口の開く日をはさむ）。NULL は未確定 | 可 | - | CHECK: lead_business_days IS NULL OR (typeof(lead_business_days)='integer' AND lead_business_days BETWEEN 0 AND 30) |
| 6 | max_span_days | INTEGER | 期間でまとめて申請できる上限の日数。NULL は未確定 | 可 | - | CHECK: max_span_days IS NULL OR (typeof(max_span_days)='integer' AND max_span_days BETWEEN 1 AND 366) |
| 7 | note | TEXT | メモ | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 2000 |
| 8 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 9 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, office_id, version_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, office_id) → permit_offices(org_id, id)
- 索引 permit_office_versions_author_idx: (org_id, created_by)
- トリガー permit_office_versions_no_delete: 削除の前
- トリガー permit_office_versions_no_update: 更新の前
- トリガー permit_office_versions_sequence: 追加の前

## permit_offices

**許可申請の提出先** — 道路使用許可・公園や施設の使用許可を出す先（警察署・役所・施設の管理者）。組織の中で名前は一意。書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | name | TEXT | 提出先の名前 | 不可 | - | CHECK: length(trim(name)) BETWEEN 1 AND 120 |
| 4 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 5 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, name)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 permit_offices_author_idx: (org_id, created_by)
- トリガー permit_offices_no_delete: 削除の前
- トリガー permit_offices_no_update: 更新の前

## post_cuts

**編集の版** — 作品・話ごとに積む編集の版（途中・確定・完成）。視聴のリンク（Vimeo の非公開リンクなど。https だけ）を持つ。足すだけ

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | project_id | INTEGER | 案件（projects） | 不可 | - | FK（複合）→ works |
| 4 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 5 | episode_no | INTEGER | 話の番号（シリーズのとき。無ければ空） | 可 | - | CHECK: episode_no IS NULL OR (typeof(episode_no)='integer' AND episode_no BETWEEN 1 AND 999) |
| 6 | variant | TEXT | 出し先の版（地上波版・配信版など。任意） | 可 | - | CHECK: variant IS NULL OR length(trim(variant)) BETWEEN 1 AND 60 |
| 7 | label | TEXT | 版の名前（v3 など） | 不可 | - | CHECK: length(trim(label)) BETWEEN 1 AND 40 |
| 8 | kind | TEXT（列挙） | work 途中／locked 確定（ピクチャーロック）／final 完成 | 不可 | - | 値: work / locked / final |
| 9 | delivered_on | TEXT | 上がった日 | 可 | - | CHECK: delivered_on IS NULL OR (length(delivered_on)=10 AND substr(delivered_on,5,1)='-' AND substr(delivered_on,8,1)='-' AND ltrim(substr(delivered_on,1,4)\|\|substr(delivered_on,6,2)\|\|substr(delivered_on,9,2),'0123456789')='') |
| 10 | runtime_seconds | INTEGER | 尺（秒） | 可 | - | CHECK: runtime_seconds IS NULL OR (typeof(runtime_seconds)='integer' AND runtime_seconds BETWEEN 1 AND 86400) |
| 11 | review_url | TEXT | 視聴のリンク（https。合言葉は持たない） | 可 | - | CHECK: review_url IS NULL OR (length(review_url) BETWEEN 12 AND 500 AND substr(review_url,1,8)='https://') |
| 12 | created_by | INTEGER | 版を足した利用者（memberships） | 不可 | - | FK（複合）→ memberships |
| 13 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, work_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, project_id, work_id) → works(org_id, project_id, id)
- 索引 post_cuts_author_idx: (org_id, created_by)
- 索引 post_cuts_work_idx: (org_id, project_id, work_id)
- トリガー post_cuts_no_delete: 削除の前
- トリガー post_cuts_no_update: 更新の前

## post_deliverable_events

**納品物の状態の記録** — 納品物の状態（未・制作中・確認中・要再納品・納品済み）の記録。今の状態は最後の行から導く。足すだけ

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ post_deliverable_items |
| 4 | item_id | INTEGER | 納品物の行（post_deliverable_items） | 不可 | - | FK（複合）→ post_deliverable_items |
| 5 | status | TEXT（列挙） | pending 未／making 制作中／in_review 確認中／redo 要再納品／delivered 納品済み | 不可 | - | 値: pending / making / in_review / redo / delivered |
| 6 | on_date | TEXT | その状態になった日 | 不可 | - | CHECK: length(on_date)=10 AND substr(on_date,5,1)='-' AND substr(on_date,8,1)='-' AND ltrim(substr(on_date,1,4)\|\|substr(on_date,6,2)\|\|substr(on_date,9,2),'0123456789')='' |
| 7 | note | TEXT | メモ（任意） | 可 | - | CHECK: note IS NULL OR length(trim(note)) BETWEEN 1 AND 500 |
| 8 | created_by | INTEGER | 記録した利用者（memberships） | 不可 | - | FK（複合）→ memberships |
| 9 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, item_id) → post_deliverable_items(org_id, work_id, id)
- 索引 post_deliverable_events_author_idx: (org_id, created_by)
- 索引 post_deliverable_events_item_idx: (org_id, work_id, item_id)
- トリガー post_deliverable_events_no_delete: 削除の前
- トリガー post_deliverable_events_no_update: 更新の前

## post_deliverable_items

**納品物の行** — 契約の納入の条項・取引先の納品ガイド・手で足した納品物の行。委員会の契約の条件版と、取引先への納品（sales_deliverables）を指せる。足すだけ

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | project_id | INTEGER | 案件（projects） | 不可 | - | FK（複合）→ works |
| 4 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 5 | source_kind | TEXT（列挙） | contract 契約の納入の条項／guide 取引先の納品ガイド／manual 手で足した | 不可 | - | 値: contract / guide / manual |
| 6 | committee_contract_id | INTEGER | 委員会の契約（committee_contracts。任意） | 可 | - | FK（複合）→ committee_term_versions |
| 7 | committee_term_version_id | INTEGER | 委員会の契約の条件版（committee_term_versions。任意） | 可 | - | FK（複合）→ committee_term_versions |
| 8 | sales_deliverable_id | INTEGER | 取引先への納品（sales_deliverables。任意） | 可 | - | FK（複合）→ sales_deliverables |
| 9 | section | TEXT | 区分（本編・その他） | 可 | - | CHECK: section IS NULL OR length(trim(section)) BETWEEN 1 AND 40 |
| 10 | name | TEXT | 物件の名前 | 不可 | - | CHECK: length(trim(name)) BETWEEN 1 AND 200 |
| 11 | episode_no | INTEGER | 話の番号（任意） | 可 | - | CHECK: episode_no IS NULL OR (typeof(episode_no)='integer' AND episode_no BETWEEN 1 AND 999) |
| 12 | spec | TEXT | 仕様（任意） | 可 | - | CHECK: spec IS NULL OR length(trim(spec)) BETWEEN 1 AND 1000 |
| 13 | owner | TEXT | 持ち主の業務（ポスプロ・プロダクション・契約） | 可 | - | CHECK: owner IS NULL OR length(trim(owner)) BETWEEN 1 AND 40 |
| 14 | created_by | INTEGER | 行を足した利用者（memberships） | 不可 | - | FK（複合）→ memberships |
| 15 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, work_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, sales_deliverable_id) → sales_deliverables(org_id, id)
- 複合の参照: (org_id, committee_contract_id, committee_term_version_id) → committee_term_versions(org_id, contract_id, id)
- 複合の参照: (org_id, project_id, work_id) → works(org_id, project_id, id)
- CHECK: committee_term_version_id IS NULL OR committee_contract_id IS NOT NULL
- 索引 post_deliverable_items_author_idx: (org_id, created_by)
- 索引 post_deliverable_items_sales_idx: (org_id, sales_deliverable_id)
- 索引 post_deliverable_items_term_idx: (org_id, committee_contract_id, committee_term_version_id)
- 索引 post_deliverable_items_work_idx: (org_id, project_id, work_id)
- トリガー post_deliverable_items_no_delete: 削除の前
- トリガー post_deliverable_items_no_update: 更新の前

## post_note_actions

**指摘への対応** — 指摘への対応の記録（直した・見送り・保留・戻す）。指摘の今の状態は最後の行から導く。見送りは理由が必須。足すだけ

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ post_cuts、FK（複合）→ post_notes |
| 4 | note_id | INTEGER | 指摘（post_notes） | 不可 | - | FK（複合）→ post_notes |
| 5 | result | TEXT（列挙） | fixed 直した／skipped 見送り／hold 保留／reopen 戻す | 不可 | - | 値: fixed / skipped / hold / reopen |
| 6 | fixed_cut_id | INTEGER | 直した版（post_cuts。任意） | 可 | - | FK（複合）→ post_cuts |
| 7 | reason | TEXT | 理由（見送りは必須） | 可 | - | CHECK: reason IS NULL OR length(trim(reason)) BETWEEN 1 AND 1000 |
| 8 | created_by | INTEGER | 対応した利用者（memberships） | 不可 | - | FK（複合）→ memberships |
| 9 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, fixed_cut_id) → post_cuts(org_id, work_id, id)
- 複合の参照: (org_id, work_id, note_id) → post_notes(org_id, work_id, id)
- CHECK: result<>'skipped' OR reason IS NOT NULL
- 索引 post_note_actions_author_idx: (org_id, created_by)
- 索引 post_note_actions_cut_idx: (org_id, work_id, fixed_cut_id)
- 索引 post_note_actions_note_idx: (org_id, work_id, note_id)
- トリガー post_note_actions_no_delete: 削除の前
- トリガー post_note_actions_no_update: 更新の前

## post_notes

**ポスプロの指摘** — 版を見て出た指示の構造化されたメモ（TC・観点・誰から・担当・内容）。人の名前は持たない。足すだけ

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ post_cuts |
| 4 | cut_id | INTEGER | 見た版（post_cuts） | 不可 | - | FK（複合）→ post_cuts |
| 5 | tc_in_seconds | INTEGER | TC のイン（秒） | 不可 | - | CHECK: typeof(tc_in_seconds)='integer' AND tc_in_seconds BETWEEN 0 AND 86400 |
| 6 | tc_out_seconds | INTEGER | TC のアウト（秒。任意。イン以降） | 可 | - | CHECK: tc_out_seconds IS NULL OR (typeof(tc_out_seconds)='integer' AND tc_out_seconds BETWEEN 0 AND 86400) |
| 7 | viewpoint | TEXT | 観点（つながり・バレなど） | 不可 | - | CHECK: length(trim(viewpoint)) BETWEEN 1 AND 40 |
| 8 | from_role | TEXT | 誰から（立場の語） | 不可 | - | CHECK: length(trim(from_role)) BETWEEN 1 AND 40 |
| 9 | assignee | TEXT | 担当（編集・整音など） | 不可 | - | CHECK: length(trim(assignee)) BETWEEN 1 AND 40 |
| 10 | body | TEXT | 指示の内容 | 不可 | - | CHECK: length(trim(body)) BETWEEN 1 AND 2000 |
| 11 | created_by | INTEGER | メモを残した利用者（memberships） | 不可 | - | FK（複合）→ memberships |
| 12 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, work_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, cut_id) → post_cuts(org_id, work_id, id)
- CHECK: tc_out_seconds IS NULL OR tc_out_seconds>=tc_in_seconds
- 索引 post_notes_author_idx: (org_id, created_by)
- 索引 post_notes_cut_idx: (org_id, work_id, cut_id)
- トリガー post_notes_no_delete: 削除の前
- トリガー post_notes_no_update: 更新の前

## post_schedule_versions

**仕上げ予定の版** — 作品別カレンダーの予定と日別の備考・仮指定。編集ごとに版を追加する。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | project_id | INTEGER | 案件 | 不可 | - | FK（複合）→ works |
| 4 | work_id | INTEGER | 作品 | 不可 | - | FK（複合）→ works |
| 5 | event_key | TEXT | 予定を識別するキー | 不可 | - | - |
| 6 | version | INTEGER | 予定の版番号 | 不可 | - | CHECK: version > 0 |
| 7 | title | TEXT | 活動内容の表示名 | 不可 | - | CHECK: length(trim(title)) BETWEEN 1 AND 160 |
| 8 | start_on | TEXT | 開始予定日 | 不可 | - | - |
| 9 | end_on | TEXT | 終了予定日 | 不可 | - | - |
| 10 | day_details | TEXT | 日ごとの備考と仮予定の指定 | 不可 | - | - |
| 11 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 12 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, work_id, event_key, version)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, project_id, work_id) → works(org_id, project_id, id)
- CHECK: end_on >= start_on
- トリガー post_schedule_no_delete: 削除の前
- トリガー post_schedule_no_update: 更新の前

## post_task_events

**タスクの記録** — タスクの済み・戻す・期日の変更の記録。今の状態は行の順に読んで導く。足すだけ

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ post_tasks |
| 4 | task_id | INTEGER | タスク（post_tasks） | 不可 | - | FK（複合）→ post_tasks |
| 5 | kind | TEXT（列挙） | done 済み／undone 戻す／due 期日の変更 | 不可 | - | 値: done / undone / due |
| 6 | due_on | TEXT | 新しい期日（due のときだけ） | 可 | - | CHECK: due_on IS NULL OR (length(due_on)=10 AND substr(due_on,5,1)='-' AND substr(due_on,8,1)='-' AND ltrim(substr(due_on,1,4)\|\|substr(due_on,6,2)\|\|substr(due_on,9,2),'0123456789')='') |
| 7 | on_date | TEXT | 記録した日（日本時間） | 不可 | - | CHECK: length(on_date)=10 AND substr(on_date,5,1)='-' AND substr(on_date,8,1)='-' AND ltrim(substr(on_date,1,4)\|\|substr(on_date,6,2)\|\|substr(on_date,9,2),'0123456789')='' |
| 8 | created_by | INTEGER | 記録した利用者（memberships） | 不可 | - | FK（複合）→ memberships |
| 9 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, task_id) → post_tasks(org_id, work_id, id)
- CHECK: (kind='due' AND due_on IS NOT NULL) OR (kind<>'due' AND due_on IS NULL)
- 索引 post_task_events_author_idx: (org_id, created_by)
- 索引 post_task_events_task_idx: (org_id, work_id, task_id)
- トリガー post_task_events_no_delete: 削除の前
- トリガー post_task_events_no_update: 更新の前

## post_tasks

**ポスプロの工程のタスク** — 工程（編集・音・カラコレ・試写・完成試写・その他）ごとのタスク。済み・期日の変更は post_task_events から導く。足すだけ

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | project_id | INTEGER | 案件（projects） | 不可 | - | FK（複合）→ works |
| 4 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 5 | phase | TEXT（列挙） | edit 編集／sound 音／color カラコレ／screening 試写／final_screening 完成試写／delivery 納品物／other その他 | 不可 | - | 値: edit / sound / color / screening / final_screening / delivery / other |
| 6 | episode_no | INTEGER | 話の番号（任意） | 可 | - | CHECK: episode_no IS NULL OR (typeof(episode_no)='integer' AND episode_no BETWEEN 1 AND 999) |
| 7 | name | TEXT | タスクの名前 | 不可 | - | CHECK: length(trim(name)) BETWEEN 1 AND 200 |
| 8 | due_on | TEXT | 最初の期日（任意） | 可 | - | CHECK: due_on IS NULL OR (length(due_on)=10 AND substr(due_on,5,1)='-' AND substr(due_on,8,1)='-' AND ltrim(substr(due_on,1,4)\|\|substr(due_on,6,2)\|\|substr(due_on,9,2),'0123456789')='') |
| 9 | assignee | TEXT | 担当（会社か立場。任意） | 可 | - | CHECK: assignee IS NULL OR length(trim(assignee)) BETWEEN 1 AND 60 |
| 10 | created_by | INTEGER | タスクを足した利用者（memberships） | 不可 | - | FK（複合）→ memberships |
| 11 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, work_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, project_id, work_id) → works(org_id, project_id, id)
- 索引 post_tasks_author_idx: (org_id, created_by)
- 索引 post_tasks_work_idx: (org_id, project_id, work_id)
- トリガー post_tasks_no_delete: 削除の前
- トリガー post_tasks_no_update: 更新の前

## prep_tasks

**撮影準備の作業** — 撮影に向けた準備の作業1件を表す。撮影日やシーンに結びつけてもよく、日々スケの画面で登録・更新する。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | project_id | INTEGER | 案件（projects） | 不可 | - | FK（複合）→ works |
| 4 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ scenes、FK（複合）→ shooting_days、FK（複合）→ works |
| 5 | shooting_day_id | INTEGER | 関係する撮影日（shooting_days）。空でもよい | 可 | - | FK（複合）→ shooting_days |
| 6 | scene_id | INTEGER | 関係するシーン（scenes）。空でもよい | 可 | - | FK（複合）→ scenes |
| 7 | title | TEXT | 作業の名前 | 不可 | - | CHECK: length(trim(title)) BETWEEN 1 AND 200 |
| 8 | owner_label | TEXT | 担当者の名前（文字で入れる） | 可 | - | - |
| 9 | due_on | TEXT | 期限 | 可 | - | - |
| 10 | status | TEXT（列挙） | 準備の状態（未準備・準備済み・保留） | 不可 | pending | 値: pending / ready / blocked |
| 11 | note | TEXT | 備考 | 可 | - | - |
| 12 | version | INTEGER | 更新のたびに1増える番号（同時更新の検出用） | 不可 | 1 | - |
| 13 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 14 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, scene_id) → scenes(org_id, work_id, id)
- 複合の参照: (org_id, work_id, shooting_day_id) → shooting_days(org_id, work_id, id)
- 複合の参照: (org_id, project_id, work_id) → works(org_id, project_id, id)

## preprod_document_placements

**プリプロの保管庫の置き場** — 共通の原本（source_documents）を、どの作品のどの種類の置き場に置いたかの記録。追記だけで、いまの置き場は原本×作品ごとの最新の行。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ scenes、FK（複合）→ shooting_days、FK（複合）→ works |
| 4 | document_id | INTEGER | 原本（source_documents） | 不可 | - | FK（複合）→ source_documents |
| 5 | category | TEXT（列挙） | 置き場の種類 | 不可 | - | 値: script / schedule / daily / costume / location / cast / still / design / contract / other |
| 6 | episode | TEXT | 話 | 可 | - | CHECK: episode IS NULL OR length(trim(episode)) BETWEEN 1 AND 40 |
| 7 | dated_on | TEXT | 日付 | 可 | - | CHECK: dated_on IS NULL OR (length(dated_on)=10 AND substr(dated_on,5,1)='-' AND substr(dated_on,8,1)='-' AND ltrim(substr(dated_on,1,4)\|\|substr(dated_on,6,2)\|\|substr(dated_on,9,2),'0123456789')='') |
| 8 | origin_path | TEXT | 元の置き場（落としたフォルダの名前） | 可 | - | CHECK: origin_path IS NULL OR length(trim(origin_path)) BETWEEN 1 AND 500 |
| 9 | shooting_day_id | INTEGER | 撮影日（任意） | 可 | - | FK（複合）→ shooting_days |
| 10 | scene_id | INTEGER | シーン（任意） | 可 | - | FK（複合）→ scenes |
| 11 | note | TEXT | メモ | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 2000 |
| 12 | placed_by | INTEGER | 置いた人 | 不可 | - | FK（複合）→ memberships |
| 13 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, placed_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, scene_id) → scenes(org_id, work_id, id)
- 複合の参照: (org_id, work_id, shooting_day_id) → shooting_days(org_id, work_id, id)
- 複合の参照: (org_id, document_id) → source_documents(org_id, id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- 索引 preprod_document_placements_author_idx: (org_id, placed_by)
- 索引 preprod_document_placements_day_idx: (org_id, work_id, shooting_day_id)
- 索引 preprod_document_placements_document_idx: (org_id, document_id)
- 索引 preprod_document_placements_scene_idx: (org_id, work_id, scene_id)
- 索引 preprod_document_placements_work_idx: (org_id, work_id, document_id)
- トリガー preprod_document_placements_no_delete: 削除の前
- トリガー preprod_document_placements_no_update: 更新の前

## production_appearances

**出演（シーン×役）** — どのシーンにどの役が出るかを1行ずつ持つ。台本の確定で出演者から作り、制作の画面の保存で入れ直す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_characters、FK（複合）→ scenes |
| 3 | scene_id | INTEGER | シーン（scenes） | 不可 | - | PK（複合）、FK（複合）→ scenes |
| 4 | character_key | TEXT | 役（production_characters） | 不可 | - | PK（複合）、FK（複合）→ production_characters |

表の制約:

- 複合の主キー: (org_id, work_id, scene_id, character_key)
- 複合の参照: (org_id, work_id, character_key) → production_characters(org_id, work_id, key)
- 複合の参照: (org_id, work_id, scene_id) → scenes(org_id, work_id, id)

## production_arrangement_versions

**手配の版** — 撮影機材・特機・照明・録音機材・トラック・ロケバス・車両とドライバーの手配。手配の識別子ごとの連番で追記だけ。いまの手配は最新の版。金額は持たない（経費の行で持つ）。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 4 | arrangement_key | TEXT | 手配の識別子（版をまたいで同じ） | 不可 | - | CHECK: length(arrangement_key) BETWEEN 1 AND 64 |
| 5 | version_no | INTEGER | 版の番号（識別子ごとの連番） | 不可 | - | CHECK: typeof(version_no)='integer' AND version_no>0 |
| 6 | kind | TEXT（列挙） | 種類 | 不可 | - | 値: camera / grip / lighting / sound / truck / location_bus / vehicle / other |
| 7 | partner_id | INTEGER | 取引先（partners。任意） | 可 | - | FK（複合）→ partners |
| 8 | item | TEXT | 品目 | 不可 | - | CHECK: length(trim(item)) BETWEEN 1 AND 200 |
| 9 | quantity | INTEGER | 数量 | 可 | - | CHECK: quantity IS NULL OR (typeof(quantity)='integer' AND quantity BETWEEN 0 AND 100000) |
| 10 | unit | TEXT | 単位 | 可 | - | CHECK: unit IS NULL OR length(trim(unit)) BETWEEN 1 AND 20 |
| 11 | capacity | INTEGER | 定員（車両） | 可 | - | CHECK: capacity IS NULL OR (typeof(capacity)='integer' AND capacity BETWEEN 1 AND 1000) |
| 12 | starts_on | TEXT | 使う期間の開始日 | 可 | - | CHECK: starts_on IS NULL OR (length(starts_on)=10 AND substr(starts_on,5,1)='-' AND substr(starts_on,8,1)='-' AND ltrim(substr(starts_on,1,4)\|\|substr(starts_on,6,2)\|\|substr(starts_on,9,2),'0123456789')='') |
| 13 | ends_on | TEXT | 使う期間の終了日 | 可 | - | CHECK: ends_on IS NULL OR (length(ends_on)=10 AND substr(ends_on,5,1)='-' AND substr(ends_on,8,1)='-' AND ltrim(substr(ends_on,1,4)\|\|substr(ends_on,6,2)\|\|substr(ends_on,9,2),'0123456789')='') |
| 14 | deadline_on | TEXT | 手配の締切 | 可 | - | CHECK: deadline_on IS NULL OR (length(deadline_on)=10 AND substr(deadline_on,5,1)='-' AND substr(deadline_on,8,1)='-' AND ltrim(substr(deadline_on,1,4)\|\|substr(deadline_on,6,2)\|\|substr(deadline_on,9,2),'0123456789')='') |
| 15 | state | TEXT（列挙） | 状態（仮押さえ・確定・取消） | 不可 | - | 値: hold / confirmed / cancelled |
| 16 | note | TEXT | メモ | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 2000 |
| 17 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 18 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, work_id, arrangement_key, version_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, partner_id) → partners(org_id, id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- CHECK: ends_on IS NULL OR starts_on IS NULL OR ends_on>=starts_on
- 索引 production_arrangement_versions_author_idx: (org_id, created_by)
- 索引 production_arrangement_versions_partner_idx: (org_id, partner_id)
- 索引 production_arrangement_versions_work_idx: (org_id, work_id, arrangement_key)
- トリガー production_arrangement_versions_no_delete: 削除の前
- トリガー production_arrangement_versions_no_update: 更新の前
- トリガー production_arrangement_versions_sequence: 追加の前

## production_calls

**役の入り時間** — 撮影日ごとに、役の入り時間・支度完了・バラしの時刻を1行ずつ持つ。制作の画面で保存するたびに入れ直す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_characters、FK（複合）→ shooting_days |
| 3 | day_id | INTEGER | 撮影日（shooting_days） | 不可 | - | PK（複合）、FK（複合）→ shooting_days |
| 4 | character_key | TEXT | 役（production_characters） | 不可 | - | PK（複合）、FK（複合）→ production_characters |
| 5 | call_time | TEXT | 入り時間（撮影日か翌日の日時） | 可 | - | - |
| 6 | ready_time | TEXT | 支度完了の時刻（撮影日か翌日の日時） | 可 | - | - |
| 7 | note | TEXT | 備考 | 可 | - | - |
| 8 | wrap_time | TEXT | バラし（解散）の時刻（撮影日か翌日の日時。入りより後） | 可 | - | - |

表の制約:

- 複合の主キー: (org_id, work_id, day_id, character_key)
- 複合の参照: (org_id, work_id, character_key) → production_characters(org_id, work_id, key)
- 複合の参照: (org_id, work_id, day_id) → shooting_days(org_id, work_id, id)
- CHECK: wrap_time IS NULL OR call_time IS NULL OR wrap_time>call_time

## production_character_prep_versions

**役の準備の分の版** — 作品の役ごとの準備（メイク直しなど）の分を、役ごとに 1 から続く版で持つ（追記だけ）。最小と最大が両方 NULL は未確定で決まりの幅で見積もり、両方 0 は準備の時間を取らない人。役の表は制作の保存で入れ直すので、外部キーで結ばず作品と役のキーで持つ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 4 | character_key | TEXT | 役のキー（production_characters の key） | 不可 | - | CHECK: length(trim(character_key)) BETWEEN 1 AND 100 |
| 5 | version_no | INTEGER | 版（役ごとに1から） | 不可 | - | CHECK: typeof(version_no)='integer' AND version_no>0 |
| 6 | prep_min_minutes | INTEGER | 準備の最小の分。NULL は未確定 | 可 | - | CHECK: prep_min_minutes IS NULL OR (typeof(prep_min_minutes)='integer' AND prep_min_minutes BETWEEN 0 AND 1440) |
| 7 | prep_max_minutes | INTEGER | 準備の最大の分。NULL は未確定 | 可 | - | CHECK: prep_max_minutes IS NULL OR (typeof(prep_max_minutes)='integer' AND prep_max_minutes BETWEEN 0 AND 1440) |
| 8 | note | TEXT | 根拠のメモ | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 500 |
| 9 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 10 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, work_id, character_key, version_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- CHECK: (prep_min_minutes IS NULL AND prep_max_minutes IS NULL) OR (prep_min_minutes IS NOT NULL AND prep_max_minutes IS NOT NULL AND prep_max_minutes>=prep_min_minutes)
- 索引 production_character_prep_versions_author_idx: (org_id, created_by)
- トリガー production_character_prep_versions_no_delete: 削除の前
- トリガー production_character_prep_versions_no_update: 更新の前
- トリガー production_character_prep_versions_sequence: 追加の前

## production_character_tier_heads

**役の格の版** — 作品の役の格の版（1作品1行）。格の保存を版で止める。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ works |
| 3 | version | INTEGER | 版（1から。保存のたびに1つ進む） | 不可 | - | CHECK: typeof(version)='integer' AND version>0 |
| 4 | updated_by | INTEGER | 最後に直した利用者 | 不可 | - | FK（複合）→ memberships |
| 5 | updated_at | TEXT | 最後に直した時刻 | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, work_id)
- 複合の参照: (org_id, updated_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id) → works(org_id, id)

## production_character_tiers

**役の格** — 役ごとの格（主演・準主演・脇役・その他）。部屋割りの基準 R3。行の無い役は格が未設定（推し量って埋めない）。役へは外部キーを張らず、消えた役の格は読むときに使わない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（production_character_tier_heads） | 不可 | - | PK（複合）、FK（複合）→ production_character_tier_heads |
| 3 | character_key | TEXT | 役（production_characters の key） | 不可 | - | PK（複合）、CHECK: length(character_key) BETWEEN 1 AND 200 |
| 4 | tier | TEXT（列挙） | 格（lead＝主演・second_lead＝準主演・supporting＝脇役・other＝その他） | 不可 | - | 値: lead / second_lead / supporting / other |
| 5 | updated_by | INTEGER | 付けた利用者 | 不可 | - | FK（複合）→ memberships |
| 6 | updated_at | TEXT | 付けた時刻 | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, work_id, character_key)
- 複合の参照: (org_id, updated_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id) → production_character_tier_heads(org_id, work_id)

## production_characters

**役** — 作品に出てくる役を1行ずつ持つ。制作の画面で保存するたびに作品の分を消して入れ直し、台本の確定では出演者名から自動で足す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ works |
| 3 | key | TEXT | 役の識別子。画面では自動の値、台本の確定では「role:役名」 | 不可 | - | PK（複合） |
| 4 | name | TEXT | 役名。作品の中で重ならない | 不可 | - | - |
| 5 | short_name | TEXT | 略称（香盤の列の見出しに使う） | 可 | - | - |
| 6 | actor_name | TEXT | 演じる俳優の名前 | 可 | - | - |
| 7 | note | TEXT | 備考 | 可 | - | - |

表の制約:

- 複合の主キー: (org_id, work_id, key)
- 複合の一意: (org_id, work_id, name)
- 複合の参照: (org_id, work_id) → works(org_id, id)

## production_day_slots

**日々スケの項目** — 撮影日の中の、シーン以外の項目（移動・食事など）を1行ずつ持つ。予定と実績の時刻を持ち、制作の画面の保存で入れ直す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ shooting_days |
| 3 | day_id | INTEGER | 撮影日（shooting_days） | 不可 | - | PK（複合）、FK（複合）→ shooting_days |
| 4 | key | TEXT | 項目の識別子（画面で自動に作る） | 不可 | - | PK（複合） |
| 5 | after_scene_order | INTEGER | 置く位置。0＝最初、n＝その日のn番目のシーンの後 | 不可 | - | CHECK: after_scene_order>=0 |
| 6 | kind | TEXT（列挙） | move＝移動、meal＝食事、wrap＝撤収、prep＝準備、other＝その他 | 不可 | - | 値: move / meal / wrap / prep / other |
| 7 | label | TEXT | 項目名 | 不可 | - | - |
| 8 | planned_start | TEXT | 予定の開始日時（撮影日か翌日。YYYY-MM-DDTHH:MM） | 可 | - | - |
| 9 | planned_end | TEXT | 予定の終了日時（開始より後） | 可 | - | - |
| 10 | actual_start | TEXT | 実績の開始日時 | 可 | - | - |
| 11 | actual_end | TEXT | 実績の終了日時（開始より後） | 可 | - | - |
| 12 | note | TEXT | 備考 | 可 | - | - |

表の制約:

- 複合の主キー: (org_id, work_id, day_id, key)
- 複合の参照: (org_id, work_id, day_id) → shooting_days(org_id, work_id, id)
- CHECK: planned_end IS NULL OR planned_start IS NULL OR planned_end>planned_start
- CHECK: actual_end IS NULL OR actual_start IS NULL OR actual_end>actual_start

## production_location_equipment

**区画の備品** — 区画に結ぶ備品の行（名前・数・メモ）。小道具・美術の表とは別。区画を消すと一緒に消える。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_location_zones |
| 3 | location_key | TEXT | ロケ地（production_location_layouts） | 不可 | - | PK（複合）、FK（複合）→ production_location_zones |
| 4 | zone_key | TEXT | 区画（production_location_zones） | 不可 | - | FK（複合）→ production_location_zones |
| 5 | equipment_key | TEXT | 備品の識別子（ロケ地の中で一意。保存をまたいで変わらない） | 不可 | - | PK（複合）、CHECK: length(equipment_key) BETWEEN 1 AND 40 |
| 6 | equipment_no | INTEGER | 区画の中の番号（1から） | 不可 | - | CHECK: typeof(equipment_no)='integer' AND equipment_no>0 |
| 7 | name | TEXT | 名前 | 不可 | - | CHECK: length(trim(name)) BETWEEN 1 AND 80 |
| 8 | quantity | INTEGER | 数（1〜9999） | 不可 | - | CHECK: typeof(quantity)='integer' AND quantity BETWEEN 1 AND 9999 |
| 9 | note | TEXT | メモ | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 200 |

表の制約:

- 複合の主キー: (org_id, work_id, location_key, equipment_key)
- 複合の一意: (org_id, work_id, location_key, zone_key, equipment_no)
- 複合の参照: (org_id, work_id, location_key, zone_key) → production_location_zones(org_id, work_id, location_key, zone_key)

## production_location_layout_photos

**区画の写真・備品の画像** — 区画に結んだ写真と、備品の画像（備品1つに1枚）。中身は共通の原本の表に置き、ここは原本の ID だけを持つ。区画か備品のどちらか1つを指し、消すと結び付きも消える（原本は残る）。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_location_equipment、FK（複合）→ production_location_zones |
| 3 | location_key | TEXT | ロケ地（production_location_layouts） | 不可 | - | PK（複合）、FK（複合）→ production_location_equipment、FK（複合）→ production_location_zones |
| 4 | photo_no | INTEGER | 番号（ロケ地の中で1から） | 不可 | - | PK（複合）、CHECK: typeof(photo_no)='integer' AND photo_no>0 |
| 5 | zone_key | TEXT | 区画（production_location_zones。備品の画像なら空） | 可 | - | FK（複合）→ production_location_zones |
| 6 | equipment_key | TEXT | 備品（production_location_equipment。区画の写真なら空） | 可 | - | FK（複合）→ production_location_equipment |
| 7 | document_id | INTEGER | 原本（source_documents） | 不可 | - | FK（複合）→ source_documents |
| 8 | created_by | INTEGER | 結んだ人 | 不可 | - | FK（複合）→ memberships |
| 9 | created_at | TEXT | 結んだ時刻 | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, work_id, location_key, photo_no)
- 複合の一意: (org_id, work_id, location_key, zone_key, document_id)
- 複合の一意: (org_id, work_id, location_key, equipment_key)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, document_id) → source_documents(org_id, id)
- 複合の参照: (org_id, work_id, location_key, equipment_key) → production_location_equipment(org_id, work_id, location_key, equipment_key)
- 複合の参照: (org_id, work_id, location_key, zone_key) → production_location_zones(org_id, work_id, location_key, zone_key)
- CHECK: (zone_key IS NOT NULL AND equipment_key IS NULL) OR (zone_key IS NULL AND equipment_key IS NOT NULL)

## production_location_layouts

**ロケ地の配置図** — ロケ地1か所の配置図の頭。版と喫煙スペースの有無（有・無・未確認。既定は未確認で推し量らない）を持つ。保存は配置図ごとの版で止める。制作の保存がロケ地を消して入れ直すのでロケ地へ外部キーを張らず、配置図の保存がロケ地の有無を同じ保存の中で確かめ、ロケ地を外す制作の保存が配置図も消す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ works |
| 3 | location_key | TEXT | ロケ地（production_locations の key） | 不可 | - | PK（複合）、CHECK: length(location_key) BETWEEN 1 AND 320 |
| 4 | version | INTEGER | 版（保存・写真の変更のたびに1つ進む） | 不可 | - | CHECK: typeof(version)='integer' AND version>0 |
| 5 | smoking | TEXT（列挙） | 喫煙スペース（yes＝有・no＝無・unverified＝未確認） | 不可 | unverified | 値: yes / no / unverified |
| 6 | created_by | INTEGER | 作った人 | 不可 | - | FK（複合）→ memberships |
| 7 | created_at | TEXT | 作った時刻 | 不可 | 現在時刻 | - |
| 8 | updated_by | INTEGER | 直した人 | 不可 | - | FK（複合）→ memberships |
| 9 | updated_at | TEXT | 直した時刻 | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, work_id, location_key)
- 複合の参照: (org_id, updated_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id) → works(org_id, id)

## production_location_parkings

**ロケ地の駐車場** — ロケ地1か所の駐車場を1件ずつ持つ。番号が並び順。料金・拠点からの距離・車の高さの注意はメモに書く。QR コードは地図のリンクから画面で描き、画像は持たない。制作の画面の保存で作品の分を消して入れ直し、駐車場を送らないロケ地は今の行を残す。ロケ地を消すと一緒に消える。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_locations |
| 3 | location_key | TEXT | ロケ地（production_locations） | 不可 | - | PK（複合）、FK（複合）→ production_locations |
| 4 | parking_no | INTEGER | 番号（1から。並び順） | 不可 | - | PK（複合）、CHECK: typeof(parking_no)='integer' AND parking_no>0 |
| 5 | name | TEXT | 地点名 | 不可 | - | CHECK: length(trim(name)) BETWEEN 1 AND 160 |
| 6 | address | TEXT | 住所 | 可 | - | CHECK: address IS NULL OR length(address) BETWEEN 1 AND 500 |
| 7 | map_url | TEXT | 地図のリンク（https:// で始まるものだけ） | 可 | - | CHECK: map_url IS NULL OR (length(map_url) BETWEEN 9 AND 1000 AND substr(map_url,1,8)='https://') |
| 8 | note | TEXT | メモ（料金・距離・車の高さの注意など） | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 1000 |

表の制約:

- 複合の主キー: (org_id, work_id, location_key, parking_no)
- 複合の参照: (org_id, work_id, location_key) → production_locations(org_id, work_id, key)

## production_location_plans

**ロケ地の見取り図** — ロケ地1か所の手描きの見取り図を1行で持つ。制作の画面で保存するたびに入れ直す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_locations |
| 3 | location_key | TEXT | ロケ地（production_locations） | 不可 | - | PK（複合）、FK（複合）→ production_locations |
| 4 | strokes_json | TEXT | 描いた線（ペン・太さ・0〜1の座標）の一覧のJSON | 不可 | - | CHECK: json_valid(strokes_json) AND json_type(strokes_json)='array' AND length(strokes_json)<=262144 |

表の制約:

- 複合の主キー: (org_id, work_id, location_key)
- 複合の参照: (org_id, work_id, location_key) → production_locations(org_id, work_id, key)

## production_location_point_photos

**地点の写真** — 地点に結んだロケハンの写真。中身は共通の原本の表に置き、ここは原本の ID と並び順だけを持つ。地点を消すと結び付きも消える（原本は残る）。制作の保存は地点を入れ直すので、残る地点の結び付きは同じ保存の中で入れ直す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_location_points |
| 3 | location_key | TEXT | ロケ地（production_locations） | 不可 | - | PK（複合）、FK（複合）→ production_location_points |
| 4 | point_key | TEXT | 地点（production_location_points） | 不可 | - | PK（複合）、FK（複合）→ production_location_points |
| 5 | photo_no | INTEGER | 番号（1から。並び順） | 不可 | - | PK（複合）、CHECK: typeof(photo_no)='integer' AND photo_no>0 |
| 6 | document_id | INTEGER | 写真の原本（source_documents） | 不可 | - | FK（複合）→ source_documents |
| 7 | created_by | INTEGER | 結んだ人 | 不可 | - | FK（複合）→ memberships |
| 8 | created_at | TEXT | 結んだ時刻 | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, work_id, location_key, point_key, photo_no)
- 複合の一意: (org_id, work_id, location_key, point_key, document_id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, document_id) → source_documents(org_id, id)
- 複合の参照: (org_id, work_id, location_key, point_key) → production_location_points(org_id, work_id, location_key, point_key)

## production_location_points

**ロケ地の地点** — ロケ地1か所の地点（Google マップのポイント）を1件ずつ持つ。識別子は保存をまたいで変わらず、番号が並び順。座標は緯度・経度を100万倍した整数で、両方あるか両方無い。読めない座標は空のまま。制作の画面の保存で作品の分を消して入れ直し、地点を送らないロケ地は今の行を残す。ロケ地を消すと一緒に消える。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_locations |
| 3 | location_key | TEXT | ロケ地（production_locations） | 不可 | - | PK（複合）、FK（複合）→ production_locations |
| 4 | point_key | TEXT | 地点の識別子（保存をまたいで変わらない） | 不可 | - | PK（複合）、CHECK: length(point_key) BETWEEN 1 AND 80 |
| 5 | point_no | INTEGER | 番号（1から。並び順） | 不可 | - | CHECK: typeof(point_no)='integer' AND point_no>0 |
| 6 | name | TEXT | 地点名 | 不可 | - | CHECK: length(trim(name)) BETWEEN 1 AND 160 |
| 7 | lat_e6 | INTEGER | 緯度の100万倍（-90000000〜90000000） | 可 | - | CHECK: lat_e6 IS NULL OR (typeof(lat_e6)='integer' AND lat_e6 BETWEEN -90000000 AND 90000000) |
| 8 | lng_e6 | INTEGER | 経度の100万倍（-180000000〜180000000） | 可 | - | CHECK: lng_e6 IS NULL OR (typeof(lng_e6)='integer' AND lng_e6 BETWEEN -180000000 AND 180000000) |
| 9 | map_url | TEXT | 地図のリンク（https:// で始まるものだけ） | 可 | - | CHECK: map_url IS NULL OR (length(map_url) BETWEEN 9 AND 2000 AND substr(map_url,1,8)='https://') |
| 10 | note | TEXT | メモ | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 1000 |

表の制約:

- 複合の主キー: (org_id, work_id, location_key, point_key)
- 複合の一意: (org_id, work_id, location_key, point_no)
- 複合の参照: (org_id, work_id, location_key) → production_locations(org_id, work_id, key)
- CHECK: (lat_e6 IS NULL AND lng_e6 IS NULL) OR (lat_e6 IS NOT NULL AND lng_e6 IS NOT NULL)

## production_location_scout_stops

**ロケハンの地点** — ロケハンで見て回る地点の順。地点は制作のロケ地マップの地点を指し、ロケハンが使っている地点は消せない（制作の保存は同じ保存の中でこの行を消して入れ直す）。滞在と次の地点までの移動の分（空は未定）と、移動の出所（地図・手）を持つ。ロケハンを消すと一緒に消える。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_location_points、FK（複合）→ production_location_scouts |
| 3 | scout_key | TEXT | ロケハン（production_location_scouts） | 不可 | - | PK（複合）、FK（複合）→ production_location_scouts |
| 4 | stop_no | INTEGER | 順（1から） | 不可 | - | PK（複合）、CHECK: typeof(stop_no)='integer' AND stop_no>0 |
| 5 | location_key | TEXT | ロケ地（production_locations） | 不可 | - | FK（複合）→ production_location_points |
| 6 | point_key | TEXT | 地点（production_location_points） | 不可 | - | FK（複合）→ production_location_points |
| 7 | stay_minutes | INTEGER | 滞在の分（0〜720） | 可 | - | CHECK: stay_minutes IS NULL OR (typeof(stay_minutes)='integer' AND stay_minutes BETWEEN 0 AND 720) |
| 8 | travel_minutes | INTEGER | 次の地点までの移動の分（0〜720。空は未定） | 可 | - | CHECK: travel_minutes IS NULL OR (typeof(travel_minutes)='integer' AND travel_minutes BETWEEN 0 AND 720) |
| 9 | travel_source | TEXT（列挙） | 移動の出所（map＝地図の API・manual＝人が入れた） | 可 | - | 値: map / manual |
| 10 | note | TEXT | メモ | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 500 |

表の制約:

- 複合の主キー: (org_id, work_id, scout_key, stop_no)
- 複合の参照: (org_id, work_id, location_key, point_key) → production_location_points(org_id, work_id, location_key, point_key)
- 複合の参照: (org_id, work_id, scout_key) → production_location_scouts(org_id, work_id, scout_key)
- CHECK: (travel_minutes IS NULL AND travel_source IS NULL) OR (travel_minutes IS NOT NULL AND travel_source IS NOT NULL)

## production_location_scouts

**ロケハン** — 作品ごとのロケハン1回（日付・出発の時刻と場所・出発から1か所目までの移動の分・同行・メモ）。保存はロケハンごとの版で止める。到着の時刻は持たず、画面と印刷が出発・滞在・移動から導く。わからない値は空のまま。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ works |
| 3 | scout_key | TEXT | ロケハンの識別子 | 不可 | - | PK（複合）、CHECK: length(scout_key) BETWEEN 1 AND 64 |
| 4 | version | INTEGER | 版（保存のたびに1つ進む） | 不可 | - | CHECK: typeof(version)='integer' AND version>0 |
| 5 | scout_date | TEXT | 日付（YYYY-MM-DD） | 不可 | - | CHECK: length(scout_date)=10 AND substr(scout_date,5,1)='-' AND substr(scout_date,8,1)='-' AND ltrim(substr(scout_date,1,4)\|\|substr(scout_date,6,2)\|\|substr(scout_date,9,2),'0123456789')='' AND substr(scout_date,6,2) BETWEEN '01' AND '12' AND substr(scout_date,9,2) BETWEEN '01' AND '31' |
| 6 | depart_time | TEXT | 出発の時刻（HH:MM） | 可 | - | CHECK: depart_time IS NULL OR (length(depart_time)=5 AND substr(depart_time,3,1)=':' AND ltrim(substr(depart_time,1,2)\|\|substr(depart_time,4,2),'0123456789')='' AND substr(depart_time,1,2) BETWEEN '00' AND '23' AND substr(depart_time,4,2) BETWEEN '00' AND '59') |
| 7 | depart_place | TEXT | 出発の場所 | 可 | - | CHECK: depart_place IS NULL OR length(depart_place) BETWEEN 1 AND 160 |
| 8 | first_travel_minutes | INTEGER | 出発から1か所目までの移動の分（0〜720） | 可 | - | CHECK: first_travel_minutes IS NULL OR (typeof(first_travel_minutes)='integer' AND first_travel_minutes BETWEEN 0 AND 720) |
| 9 | members | TEXT | 同行 | 可 | - | CHECK: members IS NULL OR length(members) BETWEEN 1 AND 500 |
| 10 | note | TEXT | メモ | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 1000 |
| 11 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 12 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 13 | updated_by | INTEGER | 直した人 | 不可 | - | FK（複合）→ memberships |
| 14 | updated_at | TEXT | 直した時刻 | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, work_id, scout_key)
- 複合の参照: (org_id, updated_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id) → works(org_id, id)

## production_location_wires

**配置図の配線** — 配置図の上の配線の線（電源・映像・音声）。点の並びを JSON で持つ。長さ・本数は持たない。配置図を消すと一緒に消える。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_location_layouts |
| 3 | location_key | TEXT | 配置図（production_location_layouts） | 不可 | - | PK（複合）、FK（複合）→ production_location_layouts |
| 4 | wire_no | INTEGER | 番号（1から） | 不可 | - | PK（複合）、CHECK: typeof(wire_no)='integer' AND wire_no>0 |
| 5 | kind | TEXT（列挙） | 種類（power＝電源・video＝映像・audio＝音声） | 不可 | - | 値: power / video / audio |
| 6 | points_json | TEXT | 点の並び（[[x,y],…]。2〜100点。0〜10000） | 不可 | - | CHECK: length(points_json) BETWEEN 13 AND 1500 AND substr(points_json,1,2)='[[' |

表の制約:

- 複合の主キー: (org_id, work_id, location_key, wire_no)
- 複合の参照: (org_id, work_id, location_key) → production_location_layouts(org_id, work_id, location_key)

## production_location_zones

**配置図の区画** — 配置図の上の区画（演出ベース・録音ベース・撮影部と照明部の機材置き場・機材部屋・制作ベース・控室・メイクルーム・喫煙所・その他）。位置と大きさは見取り図の座標（0〜10000 の1万分率）。定員は控室とメイクルームだけ。配置図を消すと一緒に消える。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_location_layouts |
| 3 | location_key | TEXT | 配置図（production_location_layouts） | 不可 | - | PK（複合）、FK（複合）→ production_location_layouts |
| 4 | zone_key | TEXT | 区画の識別子（保存をまたいで変わらない） | 不可 | - | PK（複合）、CHECK: length(zone_key) BETWEEN 1 AND 40 |
| 5 | zone_no | INTEGER | 番号（並び順。1から） | 不可 | - | CHECK: typeof(zone_no)='integer' AND zone_no>0 |
| 6 | kind | TEXT（列挙） | 種類（director_base・sound_base・camera_gear・lighting_gear・gear_room・production_base・green_room・makeup_room・smoking・other） | 不可 | - | 値: director_base / sound_base / camera_gear / lighting_gear / gear_room / production_base / green_room / makeup_room / smoking / other |
| 7 | name | TEXT | 名前 | 不可 | - | CHECK: length(trim(name)) BETWEEN 1 AND 40 |
| 8 | x_e4 | INTEGER | 左の位置（0〜9999） | 不可 | - | CHECK: typeof(x_e4)='integer' AND x_e4 BETWEEN 0 AND 9999 |
| 9 | y_e4 | INTEGER | 上の位置（0〜9999） | 不可 | - | CHECK: typeof(y_e4)='integer' AND y_e4 BETWEEN 0 AND 9999 |
| 10 | w_e4 | INTEGER | 幅（1〜10000） | 不可 | - | CHECK: typeof(w_e4)='integer' AND w_e4 BETWEEN 1 AND 10000 |
| 11 | h_e4 | INTEGER | 高さ（1〜10000） | 不可 | - | CHECK: typeof(h_e4)='integer' AND h_e4 BETWEEN 1 AND 10000 |
| 12 | capacity | INTEGER | 定員（人。1〜20。控室とメイクルームだけ） | 可 | - | CHECK: capacity IS NULL OR (typeof(capacity)='integer' AND capacity BETWEEN 1 AND 20) |
| 13 | note | TEXT | メモ | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 500 |

表の制約:

- 複合の主キー: (org_id, work_id, location_key, zone_key)
- 複合の一意: (org_id, work_id, location_key, zone_no)
- 複合の参照: (org_id, work_id, location_key) → production_location_layouts(org_id, work_id, location_key)
- CHECK: x_e4+w_e4<=10000 AND y_e4+h_e4<=10000
- CHECK: capacity IS NULL OR kind IN ('green_room','makeup_room')

## production_locations

**ロケ地** — 作品で使うロケ地を1行ずつ持つ。制作の画面で保存するたびに作品の分を消して入れ直す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ works |
| 3 | key | TEXT | ロケ地の識別子（画面で自動に作る） | 不可 | - | PK（複合） |
| 4 | name | TEXT | ロケ地名。作品の中で重ならない | 不可 | - | - |
| 5 | address | TEXT | 住所 | 可 | - | - |
| 6 | floor | TEXT | 階 | 可 | - | - |
| 7 | green_room | TEXT | 控室 | 可 | - | - |
| 8 | parking | TEXT | 駐車場 | 可 | - | - |
| 9 | facilities | TEXT | 設備 | 可 | - | - |
| 10 | contact | TEXT | 連絡先 | 可 | - | - |
| 11 | note | TEXT | 備考 | 可 | - | - |

表の制約:

- 複合の主キー: (org_id, work_id, key)
- 複合の一意: (org_id, work_id, name)
- 複合の参照: (org_id, work_id) → works(org_id, id)

## production_looks

**衣装・メイク** — 役ごとの衣装・メイクの組み合わせ（衣装番号）を1行ずつ持つ。制作の画面で保存するたびに入れ直す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_characters |
| 3 | key | TEXT | 衣装・メイクの識別子（画面で自動に作る） | 不可 | - | PK（複合） |
| 4 | character_key | TEXT | 役（production_characters） | 不可 | - | FK（複合）→ production_characters |
| 5 | label | TEXT | 衣装番号。同じ役の中で重ならない | 不可 | - | - |
| 6 | makeup | TEXT | メイク | 可 | - | - |
| 7 | props | TEXT | 持ち道具 | 可 | - | - |
| 8 | shoes | TEXT | 靴 | 可 | - | - |
| 9 | accessories | TEXT | 装飾品 | 可 | - | - |
| 10 | note | TEXT | 備考 | 可 | - | - |

表の制約:

- 複合の主キー: (org_id, work_id, key)
- 複合の一意: (org_id, work_id, character_key, label)
- 複合の参照: (org_id, work_id, character_key) → production_characters(org_id, work_id, key)

## production_revisions

**制作情報の版** — 作品ごとに、制作情報（役・ロケ地・香盤の詳細など）の版の番号を1行で持つ。保存と台本の確定のたびに番号を1つ上げ、同時の保存の衝突を見分けるのに使う。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ works |
| 3 | version | INTEGER | 制作情報の版の番号。保存のたびに1増える | 不可 | 1 | CHECK: version>0 |

表の制約:

- 複合の主キー: (org_id, work_id)
- 複合の参照: (org_id, work_id) → works(org_id, id)

## production_road_use_details

**道路使用の依頼の車両と使うシーン** — 道路使用の依頼ごとの「撮影で車両を使うか」（使わない・使う・未確認）と、使うシーン（その作品の香盤のシーン番号の並び。台本の抜粋に使う）。分からなければ未確認のまま残し、略図と出す前に確かめる所に出す。依頼の行と同じ作業中のデータで、依頼を直すたびに入れ直す（会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順3）。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_road_use_requests |
| 3 | request_key | TEXT | 道路使用の依頼の識別子（production_road_use_requests） | 不可 | - | PK（複合）、FK（複合）→ production_road_use_requests、CHECK: length(request_key) BETWEEN 1 AND 64 |
| 4 | vehicle_use | TEXT（列挙） | 撮影で車両を使うか（unverified 未確認・none 使わない・use 使う） | 不可 | - | 値: unverified / none / use |
| 5 | vehicle_count | INTEGER | 使う車両の台数（1〜50。使うときだけ。分からなければ空） | 可 | - | CHECK: vehicle_count IS NULL OR vehicle_count BETWEEN 1 AND 50 |
| 6 | vehicle_note | TEXT | 車両の一言（例: 劇用車1台が走る。40字まで。使うときだけ） | 可 | - | CHECK: vehicle_note IS NULL OR length(vehicle_note) BETWEEN 1 AND 40 |
| 7 | scenes_json | TEXT | 使うシーンの番号（scenes.scene_no）の JSON の文字の配列 | 不可 | - | CHECK: length(scenes_json) BETWEEN 2 AND 2000 |

表の制約:

- 複合の主キー: (org_id, work_id, request_key)
- 複合の参照: (org_id, work_id, request_key) → production_road_use_requests(org_id, work_id, request_key)
- CHECK: vehicle_use='use' OR (vehicle_count IS NULL AND vehicle_note IS NULL)

## production_road_use_leads

**道路使用の依頼の現場責任者** — 道路使用の依頼ごとの現場責任者（住所・名前・電話）。申請書の表紙の現場責任者の欄に入れる。依頼の行と同じ作業中のデータで、依頼を直すたびに入れ直す。行が無い依頼は未確認と読み、出す前に確かめる所に出す。監査には字数だけを残す（会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順6）。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_road_use_requests |
| 3 | request_key | TEXT | 道路使用の依頼の識別子（production_road_use_requests） | 不可 | - | PK（複合）、FK（複合）→ production_road_use_requests、CHECK: length(request_key) BETWEEN 1 AND 64 |
| 4 | lead_name | TEXT | 現場責任者の名前（40字まで） | 可 | - | CHECK: lead_name IS NULL OR length(lead_name) BETWEEN 1 AND 40 |
| 5 | lead_address | TEXT | 現場責任者の住所（200字まで） | 可 | - | CHECK: lead_address IS NULL OR length(lead_address) BETWEEN 1 AND 200 |
| 6 | lead_tel | TEXT | 現場責任者の電話（30字まで） | 可 | - | CHECK: lead_tel IS NULL OR length(lead_tel) BETWEEN 1 AND 30 |

表の制約:

- 複合の主キー: (org_id, work_id, request_key)
- 複合の参照: (org_id, work_id, request_key) → production_road_use_requests(org_id, work_id, request_key)

## production_road_use_marks

**道路使用の依頼のカメラと被写体の印** — 制作部が道路使用の依頼の地図の上に置く、カメラの位置と向き・被写体の位置の印（手順書の決まり H。brain の D-070 の3）。略図に描く。AI は推し量らない。依頼の行と同じ作業中のデータで、依頼を直すたびに全部入れ直す（依頼の版で止め、監査は依頼の行の audit_log に直す前と後の印の数を残す）。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_road_use_requests |
| 3 | request_key | TEXT | 道路使用の依頼の識別子（production_road_use_requests） | 不可 | - | PK（複合）、FK（複合）→ production_road_use_requests、CHECK: length(request_key) BETWEEN 1 AND 64 |
| 4 | mark_no | INTEGER | 依頼の中の印の並び（1〜20） | 不可 | - | PK（複合）、CHECK: mark_no BETWEEN 1 AND 20 |
| 5 | kind | TEXT（列挙） | 種類（camera カメラ・subject 被写体） | 不可 | - | 値: camera / subject |
| 6 | label | TEXT | 印の名前（シーンの番号など。20字まで。改行・制御文字なし） | 不可 | - | CHECK: length(label) BETWEEN 1 AND 20 |
| 7 | lat_e6 | INTEGER | 緯度の100万倍の整数 | 不可 | - | CHECK: lat_e6 BETWEEN -90000000 AND 90000000 |
| 8 | lng_e6 | INTEGER | 経度の100万倍の整数 | 不可 | - | CHECK: lng_e6 BETWEEN -180000000 AND 180000000 |
| 9 | heading_deg | INTEGER | カメラの向き（北が0・時計回りの度。0〜359。無ければ未確認。被写体は持たない） | 可 | - | CHECK: heading_deg IS NULL OR heading_deg BETWEEN 0 AND 359 |

表の制約:

- 複合の主キー: (org_id, work_id, request_key, mark_no)
- 複合の参照: (org_id, work_id, request_key) → production_road_use_requests(org_id, work_id, request_key)
- CHECK: kind='camera' OR heading_deg IS NULL

## production_road_use_phrases

**道路使用の申請書の定型文** — 組織ごとの道路使用の申請書の定型文（目的（表紙の撮影の概要）・方法・略図の注意事項）。画面で足す・止める。選んだ文はそのまま書類に入り、AI は残りの文だけを書く（会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順2）。行は足すだけで、番号ごとに版を重ねる。最新の版の active が 0 なら止めた文。番号の 1〜100 は最初から入っている文（アプリの BUILTIN_PHRASES）で、止めたときだけ行が入る。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | phrase_no | INTEGER | 組織の中の定型文の番号（1〜100 は最初から入っている文、足した文は 101 から） | 不可 | - | PK（複合）、CHECK: phrase_no BETWEEN 1 AND 100000 |
| 3 | version | INTEGER | 番号ごとの版（1から。止めると1つ足す） | 不可 | - | PK（複合）、CHECK: version BETWEEN 1 AND 1000 |
| 4 | kind | TEXT（列挙） | 種類（purpose 目的・method 方法・note 略図の注意事項） | 不可 | - | 値: purpose / method / note |
| 5 | text | TEXT | 文（100字まで。改行なし。決まり A の語を含まない） | 不可 | - | CHECK: length(text) BETWEEN 1 AND 100 |
| 6 | active | INTEGER（真偽 0/1） | 使えるか（1 使える・0 止めた） | 不可 | - | - |
| 7 | created_by | INTEGER | 行を足した利用者 | 不可 | - | FK（複合）→ memberships |
| 8 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, phrase_no, version)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- トリガー production_road_use_phrases_no_delete: 削除の前
- トリガー production_road_use_phrases_no_update: 更新の前

## production_road_use_requests

**道路使用の依頼** — 制作部がロケ地の地点の上に引いた線（またはスクショの上の手書き）で「この道のこの範囲を使いたい」と申請する人へ出す依頼。Claude Code が作った道路使用許可の申請の下書き（permit_applications の準備の版）を指す。寸法は人が現地で測った値だけを持つ。状態と形（線・日付・寸法）は版を進めて上書きする（docs/rules/database.md の「状態は行を足す」の例外。ロケハン・配置図と同じ作業中の制作のデータで、正本の記録は申請の版〈permit_application_versions。追記だけ〉が持つため）。代わりに、出す・直す・下書き・取り下げのたびに前後の状態と形を audit_log に残す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ works |
| 3 | request_key | TEXT | 依頼の識別子（UUID） | 不可 | - | PK（複合）、CHECK: length(request_key) BETWEEN 1 AND 64 |
| 4 | location_key | TEXT | ロケ地の識別子（production_locations.key。外部キーは張らない） | 不可 | - | CHECK: length(location_key) BETWEEN 1 AND 320 |
| 5 | point_key | TEXT | 地点の識別子（production_location_points.point_key。外部キーは張らない） | 不可 | - | CHECK: length(point_key) BETWEEN 1 AND 80 |
| 6 | version | INTEGER | 版（1から。保存のたびに1つ進む。If-Match で止める） | 不可 | - | CHECK: typeof(version)='integer' AND version>0 |
| 7 | state | TEXT（列挙） | 状態（requested 依頼中・drafted 下書き済み・withdrawn 取り下げ） | 不可 | requested | 値: requested / drafted / withdrawn |
| 8 | lines_json | TEXT | 地図の上に引いた線（[[[緯度×100万,経度×100万],…],…] の JSON） | 可 | - | CHECK: lines_json IS NULL OR length(lines_json) BETWEEN 2 AND 60000 |
| 9 | sketch_document_id | INTEGER | 線を手で引いたスクショの原本（source_documents） | 可 | - | FK（複合）→ source_documents |
| 10 | sketch_strokes_json | TEXT | スクショの上の手書きの線（見取り図と同じ形の JSON） | 可 | - | CHECK: sketch_strokes_json IS NULL OR length(sketch_strokes_json) BETWEEN 2 AND 120000 |
| 11 | starts_on | TEXT | 使う日の始め | 不可 | - | CHECK: length(starts_on)=10 AND substr(starts_on,5,1)='-' AND substr(starts_on,8,1)='-' AND ltrim(substr(starts_on,1,4)\|\|substr(starts_on,6,2)\|\|substr(starts_on,9,2),'0123456789')='' AND substr(starts_on,6,2) BETWEEN '01' AND '12' AND substr(starts_on,9,2) BETWEEN '01' AND '31' |
| 12 | ends_on | TEXT | 使う日の終わり | 不可 | - | CHECK: length(ends_on)=10 AND substr(ends_on,5,1)='-' AND substr(ends_on,8,1)='-' AND ltrim(substr(ends_on,1,4)\|\|substr(ends_on,6,2)\|\|substr(ends_on,9,2),'0123456789')='' AND substr(ends_on,6,2) BETWEEN '01' AND '12' AND substr(ends_on,9,2) BETWEEN '01' AND '31' |
| 13 | start_time | TEXT | 使う時刻の始め（HH:MM） | 可 | - | CHECK: start_time IS NULL OR (length(start_time)=5 AND substr(start_time,3,1)=':' AND ltrim(substr(start_time,1,2)\|\|substr(start_time,4,2),'0123456789')='' AND substr(start_time,1,2) BETWEEN '00' AND '23' AND substr(start_time,4,2) BETWEEN '00' AND '59') |
| 14 | end_time | TEXT | 使う時刻の終わり（HH:MM） | 可 | - | CHECK: end_time IS NULL OR (length(end_time)=5 AND substr(end_time,3,1)=':' AND ltrim(substr(end_time,1,2)\|\|substr(end_time,4,2),'0123456789')='' AND substr(end_time,1,2) BETWEEN '00' AND '23' AND substr(end_time,4,2) BETWEEN '00' AND '59') |
| 15 | sidewalk_width_cm | INTEGER | 歩道の幅（cm。現地で測った値。測る前は NULL） | 可 | - | CHECK: sidewalk_width_cm IS NULL OR (typeof(sidewalk_width_cm)='integer' AND sidewalk_width_cm BETWEEN 1 AND 10000) |
| 16 | use_width_cm | INTEGER | 撮影で使う幅（cm。現地で測った値） | 可 | - | CHECK: use_width_cm IS NULL OR (typeof(use_width_cm)='integer' AND use_width_cm BETWEEN 1 AND 10000) |
| 17 | length_cm | INTEGER | 撮影で使う長さ（cm。現地で測った値。地図の線の長さは入れない） | 可 | - | CHECK: length_cm IS NULL OR (typeof(length_cm)='integer' AND length_cm BETWEEN 1 AND 500000) |
| 18 | note | TEXT | メモ | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 1000 |
| 19 | application_id | INTEGER | 下書きの許可申請（permit_applications） | 可 | - | FK（複合）→ permit_applications |
| 20 | requested_by | INTEGER | 依頼を出した利用者 | 不可 | - | FK（複合）→ memberships |
| 21 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 22 | updated_by | INTEGER | 最後に直した利用者 | 不可 | - | FK（複合）→ memberships |
| 23 | updated_at | TEXT | 最後に直した時刻 | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, work_id, request_key)
- 複合の参照: (org_id, updated_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, requested_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, application_id) → permit_applications(org_id, id)
- 複合の参照: (org_id, sketch_document_id) → source_documents(org_id, id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- CHECK: ends_on>=starts_on
- CHECK: lines_json IS NOT NULL OR sketch_strokes_json IS NOT NULL
- CHECK: sketch_strokes_json IS NULL OR sketch_document_id IS NOT NULL
- CHECK: state<>'drafted' OR application_id IS NOT NULL

## production_room_assignment_rows

**部屋割りの行** — 部屋割りの1人ずつの行。部屋（控室の区画）・当てた基準の番号・出どころ（システムの案か人の直しか）・直した理由。区画と役へは外部キーを張らず、消えた区画・出なくなった役は読むときに要確認にする。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品 | 不可 | - | PK（複合）、FK（複合）→ production_room_assignments |
| 3 | day_id | INTEGER | 撮影日 | 不可 | - | PK（複合）、FK（複合）→ production_room_assignments |
| 4 | location_key | TEXT | ロケ地（production_room_assignments） | 不可 | - | PK（複合）、FK（複合）→ production_room_assignments |
| 5 | character_key | TEXT | 役（production_characters の key） | 不可 | - | PK（複合）、CHECK: length(character_key) BETWEEN 1 AND 200 |
| 6 | row_no | INTEGER | 並び（1から） | 不可 | - | CHECK: typeof(row_no)='integer' AND row_no>0 |
| 7 | zone_key | TEXT | 部屋（production_location_zones の控室。空は部屋が決まっていない） | 可 | - | CHECK: zone_key IS NULL OR length(zone_key) BETWEEN 1 AND 40 |
| 8 | rules | TEXT | 当てた基準の番号（R1〜R10。「R2・R5」の形） | 可 | - | CHECK: rules IS NULL OR (length(rules) BETWEEN 2 AND 20 AND substr(rules,1,1)='R' AND ltrim(rules,'R0123456789・')='') |
| 9 | source | TEXT（列挙） | 出どころ（auto＝保存のときにサーバーが作り直した案と同じ行・manual＝人が直した） | 不可 | - | 値: auto / manual |
| 10 | reason | TEXT | 直した理由（1行200字まで。人が直した行だけ） | 可 | - | - |

表の制約:

- 複合の主キー: (org_id, work_id, day_id, location_key, character_key)
- 複合の一意: (org_id, work_id, day_id, location_key, row_no)
- 複合の参照: (org_id, work_id, day_id, location_key) → production_room_assignments(org_id, work_id, day_id, location_key)
- CHECK: reason IS NULL OR (length(trim(reason)) BETWEEN 1 AND 200 AND source='manual')

## production_room_assignments

**部屋割り** — 撮影日×ロケ地の部屋割りの頭。版と確定（誰がいつ・確定した時点の入力の指紋）。確定は要確認が0のときだけ。配置図を消すと一緒に消える。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_location_layouts、FK（複合）→ shooting_days |
| 3 | day_id | INTEGER | 撮影日（shooting_days） | 不可 | - | PK（複合）、FK（複合）→ shooting_days |
| 4 | location_key | TEXT | ロケ地の配置図（production_location_layouts） | 不可 | - | PK（複合）、FK（複合）→ production_location_layouts |
| 5 | version | INTEGER | 版（1から） | 不可 | - | CHECK: typeof(version)='integer' AND version>0 |
| 6 | confirmed_by | INTEGER | 確定した利用者（確定していなければ空） | 可 | - | FK（複合）→ memberships |
| 7 | confirmed_at | TEXT | 確定した時刻（確定していなければ空） | 可 | - | - |
| 8 | confirmed_inputs | TEXT | 確定した時点の割り振りの入力（出る人・格・入り・控室と定員）の指紋（16桁の16進。確定していなければ空） | 可 | - | CHECK: confirmed_inputs IS NULL OR (length(confirmed_inputs)=16 AND ltrim(confirmed_inputs,'0123456789abcdef')='') |
| 9 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 10 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 11 | updated_by | INTEGER | 最後に直した利用者 | 不可 | - | FK（複合）→ memberships |
| 12 | updated_at | TEXT | 最後に直した時刻 | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, work_id, day_id, location_key)
- 複合の参照: (org_id, updated_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, confirmed_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, location_key) → production_location_layouts(org_id, work_id, location_key)
- 複合の参照: (org_id, work_id, day_id) → shooting_days(org_id, work_id, id)
- CHECK: (confirmed_by IS NULL AND confirmed_at IS NULL AND confirmed_inputs IS NULL) OR (confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL AND confirmed_inputs IS NOT NULL)

## production_scene_details

**シーンの詳細** — シーン（scenes）1つに、ページ数・予定尺・ロケ地を足す行。制作の画面の保存で入れ直し、台本の確定でも予定尺とページ数を入れる。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_locations、FK（複合）→ scenes |
| 3 | scene_id | INTEGER | シーン（scenes） | 不可 | - | PK（複合）、FK（複合）→ scenes |
| 4 | page_eighths | INTEGER | 台本のページ数（1/8ページ単位。8で1ページ） | 可 | - | CHECK: page_eighths IS NULL OR page_eighths>=0 |
| 5 | estimated_minutes | INTEGER | 予定尺（分） | 可 | - | CHECK: estimated_minutes IS NULL OR estimated_minutes>0 |
| 6 | location_key | TEXT | ロケ地（production_locations） | 可 | - | FK（複合）→ production_locations |
| 7 | note | TEXT | 備考 | 可 | - | - |

表の制約:

- 複合の主キー: (org_id, work_id, scene_id)
- 複合の参照: (org_id, work_id, location_key) → production_locations(org_id, work_id, key)
- 複合の参照: (org_id, work_id, scene_id) → scenes(org_id, work_id, id)

## production_scene_looks

**シーンの衣装・メイク** — どのシーンでどの衣装・メイクを使うかを1行ずつ持つ。出演する役のシーンにだけ付けられ、制作の画面の保存で入れ直す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ production_looks、FK（複合）→ scenes |
| 3 | scene_id | INTEGER | シーン（scenes） | 不可 | - | PK（複合）、FK（複合）→ scenes |
| 4 | look_key | TEXT | 衣装・メイク（production_looks） | 不可 | - | PK（複合）、FK（複合）→ production_looks |

表の制約:

- 複合の主キー: (org_id, work_id, scene_id, look_key)
- 複合の参照: (org_id, work_id, look_key) → production_looks(org_id, work_id, key)
- 複合の参照: (org_id, work_id, scene_id) → scenes(org_id, work_id, id)

## production_transition_marks

**切り替えの印** — 撮影日×シーンの切り替えの印（前のシーンから続く流れか・準備が要る役）。日々スケの JSON の取り込みと制作の画面が書き、制作の保存で作品の分を入れ直す（印を送らない保存では今の印を残す）。印の無いシーンは行を持たない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ scenes、FK（複合）→ shooting_days |
| 3 | day_id | INTEGER | 撮影日（shooting_days） | 不可 | - | PK（複合）、FK（複合）→ shooting_days |
| 4 | scene_id | INTEGER | シーン（scenes） | 不可 | - | PK（複合）、FK（複合）→ scenes |
| 5 | continuous | INTEGER | 前のシーンから続く流れなら1 | 不可 | 0 | CHECK: typeof(continuous)='integer' AND continuous IN (0,1) |
| 6 | prep_keys_json | TEXT | 準備が要る役のキーの JSON の配列（その撮影日にそのシーンへ出る役だけ） | 不可 | [] | CHECK: json_valid(prep_keys_json) AND json_type(prep_keys_json)='array' AND length(prep_keys_json)<=4000 |

表の制約:

- 複合の主キー: (org_id, work_id, day_id, scene_id)
- 複合の参照: (org_id, work_id, scene_id) → scenes(org_id, work_id, id)
- 複合の参照: (org_id, work_id, day_id) → shooting_days(org_id, work_id, id)

## prop_item_versions

**小道具の品目の版** — 品目の中身（シーン・撮影日・場面・品目・数・種別・部署・担当・状態・次の行動・期限・出典・台本の記述・メモ）。品目ごとの連番で追記だけで、いまの中身は最新の版。打ち合わせで決めた版はその回を指す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | item_id | INTEGER | 品目（prop_items） | 不可 | - | FK（複合）→ prop_items |
| 4 | version_no | INTEGER | 版の番号（品目ごとの連番） | 不可 | - | CHECK: typeof(version_no)='integer' AND version_no>0 |
| 5 | scene_label | TEXT | シーン（「#31・#32」のように複数を書ける文字） | 可 | - | CHECK: scene_label IS NULL OR length(scene_label) BETWEEN 1 AND 60 |
| 6 | shoot_on | TEXT | 撮影日 | 可 | - | CHECK: shoot_on IS NULL OR (length(shoot_on)=10 AND substr(shoot_on,5,1)='-' AND substr(shoot_on,8,1)='-' AND ltrim(substr(shoot_on,1,4)\|\|substr(shoot_on,6,2)\|\|substr(shoot_on,9,2),'0123456789')='') |
| 7 | place | TEXT | 場面 | 可 | - | CHECK: place IS NULL OR length(place) BETWEEN 1 AND 120 |
| 8 | name | TEXT | 品目 | 不可 | - | CHECK: length(trim(name)) BETWEEN 1 AND 200 |
| 9 | quantity | TEXT | 数（「1（予備1）」「多めに」のような文字） | 可 | - | CHECK: quantity IS NULL OR length(quantity) BETWEEN 1 AND 40 |
| 10 | kind | TEXT（列挙） | 種別（hand 持ち道具・consumable 消え物・dressing 装飾・costume 衣装・vehicle 車両・other その他） | 不可 | - | 値: hand / consumable / dressing / costume / vehicle / other |
| 11 | department | TEXT（列挙） | 担当の部署（production 制作部・producer プロデューサー部・direction 演出部・art 美術・costume 衣装・other その他）。未割当のときは NULL | 可 | - | 値: production / producer / direction / art / costume / other |
| 12 | owner_label | TEXT | 担当の人（自由記述） | 可 | - | CHECK: owner_label IS NULL OR length(owner_label) BETWEEN 1 AND 80 |
| 13 | state | TEXT（列挙） | 状態（unassigned 未割当・adjust 要調整・arranging 手配中・ready 用意済み・unneeded 不要） | 不可 | - | 値: unassigned / adjust / arranging / ready / unneeded |
| 14 | next_action | TEXT | 次の行動 | 可 | - | CHECK: next_action IS NULL OR length(next_action) BETWEEN 1 AND 300 |
| 15 | due_on | TEXT | 次の行動の期限 | 可 | - | CHECK: due_on IS NULL OR (length(due_on)=10 AND substr(due_on,5,1)='-' AND substr(due_on,8,1)='-' AND ltrim(substr(due_on,1,4)\|\|substr(due_on,6,2)\|\|substr(due_on,9,2),'0123456789')='') |
| 16 | source | TEXT（列挙） | 出典（script 台本・meeting 打ち合わせ・both 両方・callsheet 日々スケ・manual 手入力） | 不可 | - | 値: script / meeting / both / callsheet / manual |
| 17 | script_note | TEXT | 台本の記述の要約 | 可 | - | CHECK: script_note IS NULL OR length(script_note) BETWEEN 1 AND 500 |
| 18 | memo | TEXT | メモ | 可 | - | CHECK: memo IS NULL OR length(memo) BETWEEN 1 AND 1000 |
| 19 | meeting_id | INTEGER | この版を決めた打ち合わせ（prop_meetings）。打ち合わせの外で直した版は NULL | 可 | - | FK（複合）→ prop_meetings |
| 20 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 21 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, item_id, version_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, meeting_id) → prop_meetings(org_id, id)
- 複合の参照: (org_id, item_id) → prop_items(org_id, id)
- CHECK: state<>'unassigned' OR department IS NULL
- 索引 prop_item_versions_author_idx: (org_id, created_by)
- 索引 prop_item_versions_meeting_idx: (org_id, meeting_id)
- トリガー prop_item_versions_no_delete: 削除の前
- トリガー prop_item_versions_no_update: 更新の前
- トリガー prop_item_versions_same_work: 追加の前
- トリガー prop_item_versions_sequence: 追加の前

## prop_items

**小道具の品目** — 小道具の品目の1件（作品と鍵）。中身は版の表に持つ。書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 4 | item_key | TEXT | 品目の鍵（作品の中で一意。取込で同じ品目を二重に入れないために使う） | 不可 | - | CHECK: length(item_key) BETWEEN 1 AND 64 |
| 5 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 6 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, work_id, item_key)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- 索引 prop_items_author_idx: (org_id, created_by)
- トリガー prop_items_no_delete: 削除の前
- トリガー prop_items_no_update: 更新の前

## prop_meetings

**小道具の打ち合わせ** — 小道具の打ち合わせの1回（作品・日付・題・出た部署・メモ）。その回で決めた品目の版がこの行を指す。書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 4 | held_on | TEXT | 打ち合わせの日 | 不可 | - | CHECK: length(held_on)=10 AND substr(held_on,5,1)='-' AND substr(held_on,8,1)='-' AND ltrim(substr(held_on,1,4)\|\|substr(held_on,6,2)\|\|substr(held_on,9,2),'0123456789')='' |
| 5 | title | TEXT | 題 | 不可 | - | CHECK: length(trim(title)) BETWEEN 1 AND 120 |
| 6 | departments | TEXT | 出た部署（production 制作部・producer プロデューサー部・direction 演出部・art 美術・costume 衣装・other その他 をカンマでつないだもの） | 可 | - | CHECK: departments IS NULL OR length(departments) BETWEEN 1 AND 200 |
| 7 | note | TEXT | メモ | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 2000 |
| 8 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 9 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- 索引 prop_meetings_author_idx: (org_id, created_by)
- 索引 prop_meetings_work_idx: (org_id, work_id)
- トリガー prop_meetings_no_delete: 削除の前
- トリガー prop_meetings_no_update: 更新の前

## road_use_ai_calls

**道路使用の申請書の文章を AI に頼んだ回** — 画面の「申請書を作る」で Claude API に申請書の目的・方法と略図の注意事項の文を頼む前に1行足す（brain の D-070）。組織ごとの1日（日本時間）の回数の上限は、番号（seq）を 1 から数えて (組織・日・番号) を一意にすることで守る（同時に押されても上限を超えない）。入力は要約だけを持ち、依頼のメモの本文は残さない。金額は持たない。追記だけで、書き換えと削除はトリガーが断る。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | day | TEXT | 回数を数える日（日本時間の日付 YYYY-MM-DD） | 不可 | - | CHECK: length(day) = 10 AND substr(day,5,1) = '-' AND substr(day,8,1) = '-' AND ltrim(substr(day,1,4) \|\| substr(day,6,2) \|\| substr(day,9,2), '0123456789') = '' |
| 4 | seq | INTEGER | その日の組織の何回目か（1〜1000） | 不可 | - | CHECK: seq BETWEEN 1 AND 1000 |
| 5 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 6 | request_key | TEXT | 道路使用の依頼の識別子（production_road_use_requests.request_key。外部キーは張らない） | 不可 | - | CHECK: length(request_key) BETWEEN 1 AND 64 |
| 7 | request_version | INTEGER | 頼んだときの依頼の版 | 不可 | - | CHECK: request_version > 0 |
| 8 | input_json | TEXT | AI へ渡した入力の要約（場所・期間・区間の数・寸法を測ったか・地図からの長さ・作品名・メモの字数） | 不可 | - | CHECK: length(input_json) BETWEEN 2 AND 4000 |
| 9 | created_by | INTEGER | 押した人（memberships の利用者） | 不可 | - | FK（複合）→ memberships |
| 10 | created_at | TEXT | 頼んだ日時（UTC） | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, day, seq)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- トリガー road_use_ai_calls_no_delete: 削除の前
- トリガー road_use_ai_calls_no_update: 更新の前

## road_use_ai_results

**道路使用の申請書の文章を AI に頼んだ結果** — road_use_ai_calls の1回ごとの結果を1行足す（brain の D-070）。ok は検査を通して書類に使った文を持つ。rejected は決まり A の語・URL・数字などの検査で断った、failed は呼び出しの失敗。結果の行が無い回は、呼び出しの途中で止まった回。追記だけで、書き換えと削除はトリガーが断る。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | call_id | INTEGER | 頼んだ回（road_use_ai_calls） | 不可 | - | FK（複合）→ road_use_ai_calls |
| 4 | model | TEXT | 答えたモデルの名前 | 不可 | - | CHECK: length(model) BETWEEN 1 AND 80 |
| 5 | status | TEXT（列挙） | 結果（ok 文を使った・rejected 検査で断った・failed 呼び出しの失敗） | 不可 | - | 値: ok / rejected / failed |
| 6 | reason | TEXT | 断った・失敗したわけ（ok のときは無い） | 可 | - | CHECK: reason IS NULL OR length(reason) BETWEEN 1 AND 200 |
| 7 | output_json | TEXT | 検査を通して使った文（ok のときだけ） | 可 | - | CHECK: output_json IS NULL OR length(output_json) BETWEEN 2 AND 8000 |
| 8 | input_tokens | INTEGER | 入力のトークンの数（分からなければ無い） | 可 | - | CHECK: input_tokens IS NULL OR input_tokens >= 0 |
| 9 | output_tokens | INTEGER | 出力のトークンの数（分からなければ無い） | 可 | - | CHECK: output_tokens IS NULL OR output_tokens >= 0 |
| 10 | created_at | TEXT | 結果を残した日時（UTC） | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, call_id)
- 複合の参照: (org_id, call_id) → road_use_ai_calls(org_id, id)
- CHECK: (status='ok' AND output_json IS NOT NULL AND reason IS NULL) OR (status<>'ok' AND reason IS NOT NULL AND output_json IS NULL)
- トリガー road_use_ai_results_no_delete: 削除の前
- トリガー road_use_ai_results_no_update: 更新の前

## scene_art_item_versions

**美術の項目の版** — 飾り・小道具・作り物の項目。項目の識別子ごとの連番で追記だけ。シーンは任意。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ scenes、FK（複合）→ works |
| 4 | item_key | TEXT | 項目の識別子（版をまたいで同じ） | 不可 | - | CHECK: length(item_key) BETWEEN 1 AND 64 |
| 5 | version_no | INTEGER | 版の番号（識別子ごとの連番） | 不可 | - | CHECK: typeof(version_no)='integer' AND version_no>0 |
| 6 | scene_id | INTEGER | シーン（任意） | 可 | - | FK（複合）→ scenes |
| 7 | kind | TEXT（列挙） | 種類（飾り・小道具・作り物） | 不可 | - | 値: dressing / prop / build |
| 8 | content | TEXT | 中身 | 不可 | - | CHECK: length(trim(content)) BETWEEN 1 AND 500 |
| 9 | owner_label | TEXT | 担当 | 可 | - | CHECK: owner_label IS NULL OR length(trim(owner_label)) BETWEEN 1 AND 80 |
| 10 | delivery_on | TEXT | 搬入の日 | 可 | - | CHECK: delivery_on IS NULL OR (length(delivery_on)=10 AND substr(delivery_on,5,1)='-' AND substr(delivery_on,8,1)='-' AND ltrim(substr(delivery_on,1,4)\|\|substr(delivery_on,6,2)\|\|substr(delivery_on,9,2),'0123456789')='') |
| 11 | state | TEXT（列挙） | 状態（未決・手配中・済・取消） | 不可 | - | 値: open / arranging / done / cancelled |
| 12 | note | TEXT | メモ | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 2000 |
| 13 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 14 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, work_id, item_key, version_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, scene_id) → scenes(org_id, work_id, id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- 索引 scene_art_item_versions_author_idx: (org_id, created_by)
- 索引 scene_art_item_versions_scene_idx: (org_id, work_id, scene_id)
- 索引 scene_art_item_versions_work_idx: (org_id, work_id, item_key)
- トリガー scene_art_item_versions_no_delete: 削除の前
- トリガー scene_art_item_versions_no_update: 更新の前
- トリガー scene_art_item_versions_sequence: 追加の前

## scene_shoot_plan_versions

**シーンの撮影の方針の版** — シーンごとの撮影の手法と要る機材のメモ。シーンごとの連番で追記だけ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ scenes、FK（複合）→ works |
| 4 | scene_id | INTEGER | シーン | 不可 | - | FK（複合）→ scenes |
| 5 | version_no | INTEGER | 版の番号（識別子ごとの連番） | 不可 | - | CHECK: typeof(version_no)='integer' AND version_no>0 |
| 6 | methods | TEXT | 撮影の手法 | 可 | - | CHECK: methods IS NULL OR length(trim(methods)) BETWEEN 1 AND 200 |
| 7 | equipment | TEXT | 要る機材（手配の品目を書くと噛み合いを確かめる） | 可 | - | CHECK: equipment IS NULL OR length(trim(equipment)) BETWEEN 1 AND 500 |
| 8 | note | TEXT | メモ | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 2000 |
| 9 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 10 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, work_id, scene_id, version_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, scene_id) → scenes(org_id, work_id, id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- 索引 scene_shoot_plan_versions_author_idx: (org_id, created_by)
- 索引 scene_shoot_plan_versions_scene_idx: (org_id, work_id, scene_id)
- トリガー scene_shoot_plan_versions_no_delete: 削除の前
- トリガー scene_shoot_plan_versions_no_update: 更新の前
- トリガー scene_shoot_plan_versions_sequence: 追加の前

## scenes

**シーン** — 作品の台本の1シーン。台本の取込を確定したときや制作の画面で作り、版を確かめて書き換える。撮影日への割り当てや準備タスクがついたシーンは、案件・作品を変えられない

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | project_id | INTEGER | 案件（projects） | 不可 | - | FK（複合）→ works、FK（複合）→ projects |
| 4 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 5 | scene_no | TEXT | シーン番号（作品の中で一意） | 不可 | - | - |
| 6 | day_night | TEXT（列挙） | 昼夜。D＝昼、N＝夜、DN＝薄暮 | 可 | - | 値: D / N / DN |
| 7 | location | TEXT | 場所 | 可 | - | - |
| 8 | synopsis | TEXT | シーンの内容 | 不可 | （空文字） | - |
| 9 | status | TEXT（列挙） | 状態。draft＝下書き、ready＝撮影準備済み、shot＝撮影済み | 不可 | draft | 値: draft / ready / shot |
| 10 | version | INTEGER | 行の版。更新のたびに1つ進み、同時の更新を見つける | 不可 | 1 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, project_id, work_id, scene_no)
- 複合の参照: (org_id, project_id, work_id) → works(org_id, project_id, id)
- 複合の参照: (org_id, project_id) → projects(org_id, id)
- 索引 scenes_org_work_id_uidx: (org_id, work_id, id) 一意
- トリガー scene_scope_locked_by_field: 更新（org_id,project_id,work_id）の前

## script_review_agreements

**台本の確認版への合意** — 台本の確認版（workflow_script_reviews）ごとに、監督・助監督・脚本家の役目を持つ人が役目ごとに押した合意。新しい確認版には引き継がない。追記だけ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ workflow_script_reviews |
| 4 | review_id | INTEGER | 確認版（workflow_script_reviews） | 不可 | - | FK（複合）→ workflow_script_reviews |
| 5 | role_code | TEXT（列挙） | 合意した役目（director 監督・assistant_director 助監督・writer 脚本家） | 不可 | - | 値: director / assistant_director / writer |
| 6 | user_id | INTEGER | 合意した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 7 | agreed_at | TEXT | 合意した日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, review_id, role_code, user_id)
- 複合の参照: (org_id, user_id) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, review_id) → workflow_script_reviews(org_id, work_id, id)
- 索引 script_review_agreements_work_idx: (org_id, work_id, review_id)
- トリガー script_review_agreements_holder: 追加の前
- トリガー script_review_agreements_no_delete: 削除の前
- トリガー script_review_agreements_no_update: 更新の前

## script_revision_scene_roles

**台本の稿のシーンの出演** — 稿のシーンに出る役の名前を1行ずつ持つ。役の名前は台本の文字のまま（人の名前ではない）。追記だけ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | revision_id | INTEGER | 稿（script_revisions） | 不可 | - | FK（複合）→ script_revision_scenes |
| 4 | scene_id | INTEGER | 稿のシーン（script_revision_scenes） | 不可 | - | FK（複合）→ script_revision_scenes |
| 5 | ord | INTEGER | シーンの中の順（1から連番） | 不可 | - | CHECK: typeof(ord)='integer' AND ord BETWEEN 1 AND 60 |
| 6 | role_name | TEXT | 役の名前（台本の文字のまま） | 不可 | - | CHECK: length(trim(role_name)) BETWEEN 1 AND 120 |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, scene_id, ord)
- 複合の一意: (org_id, scene_id, role_name)
- 複合の参照: (org_id, revision_id, scene_id) → script_revision_scenes(org_id, revision_id, id)
- トリガー script_revision_scene_roles_no_delete: 削除の前
- トリガー script_revision_scene_roles_no_update: 更新の前
- トリガー script_revision_scene_roles_order: 追加の前

## script_revision_scenes

**台本の稿のシーン** — 稿ごとの1シーン1行。S#・昼夜・場所・あらすじ・尺・頁を持つ。追記だけ。順（ord）は1から飛ばず、シーン数を超えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ script_revisions |
| 4 | revision_id | INTEGER | 稿（script_revisions） | 不可 | - | FK（複合）→ script_revisions |
| 5 | ord | INTEGER | 稿の中の登場順（1から連番） | 不可 | - | CHECK: typeof(ord)='integer' AND ord BETWEEN 1 AND 500 |
| 6 | scene_no | TEXT | シーン番号（S#。稿の中で一意） | 不可 | - | CHECK: length(trim(scene_no)) BETWEEN 1 AND 80 |
| 7 | day_night | TEXT（列挙） | 昼夜（D 昼・N 夜・DN 昼夜）。不明は空 | 可 | - | 値: D / N / DN |
| 8 | location | TEXT | 場所。不明は空 | 可 | - | CHECK: location IS NULL OR length(trim(location)) BETWEEN 1 AND 300 |
| 9 | synopsis | TEXT | あらすじ。任意 | 可 | - | CHECK: synopsis IS NULL OR length(trim(synopsis)) BETWEEN 1 AND 1000 |
| 10 | estimated_minutes | INTEGER | 尺の見込み（分）。不明は空 | 可 | - | CHECK: estimated_minutes IS NULL OR (typeof(estimated_minutes)='integer' AND estimated_minutes BETWEEN 1 AND 10000) |
| 11 | page_eighths | INTEGER | 頁（8分の1頁を1とする整数）。不明は空 | 可 | - | CHECK: page_eighths IS NULL OR (typeof(page_eighths)='integer' AND page_eighths BETWEEN 1 AND 100000) |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, revision_id, id)
- 複合の一意: (org_id, revision_id, ord)
- 複合の一意: (org_id, revision_id, scene_no)
- 複合の参照: (org_id, work_id, revision_id) → script_revisions(org_id, work_id, id)
- トリガー script_revision_scenes_no_delete: 削除の前
- トリガー script_revision_scenes_no_update: 更新の前
- トリガー script_revision_scenes_order: 追加の前
- トリガー script_revision_scenes_within_count: 追加の前

## script_revisions

**台本の稿** — 作品ごとの連番の版として登録した台本の稿（決定稿・改稿・差し込みを含む1冊）。ラベル・受け取った日・シーン数を持つ。追記だけで、変更・削除・番号の飛びはできない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 4 | revision_no | INTEGER | 稿の番号（作品ごとの連番） | 不可 | - | CHECK: typeof(revision_no)='integer' AND revision_no>0 |
| 5 | label | TEXT | 稿のラベル（例 決定稿＋差し込み） | 不可 | - | CHECK: length(trim(label)) BETWEEN 1 AND 100 |
| 6 | received_on | TEXT | 稿を受け取った日 | 可 | - | CHECK: received_on IS NULL OR (length(received_on)=10 AND substr(received_on,5,1)='-' AND substr(received_on,8,1)='-' AND ltrim(substr(received_on,1,4)\|\|substr(received_on,6,2)\|\|substr(received_on,9,2),'0123456789')='' AND substr(received_on,6,2) BETWEEN '01' AND '12' AND substr(received_on,9,2) BETWEEN '01' AND '31') |
| 7 | note | TEXT | メモ | 可 | - | CHECK: note IS NULL OR length(trim(note)) BETWEEN 1 AND 1000 |
| 8 | source_document_id | INTEGER | 原本（source_documents）。任意 | 可 | - | FK（複合）→ source_documents |
| 9 | scene_count | INTEGER | 登録したシーン数（シーンの行の数と DB が突き合わせる） | 不可 | - | CHECK: typeof(scene_count)='integer' AND scene_count BETWEEN 1 AND 500 |
| 10 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 11 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, work_id, revision_no)
- 複合の一意: (org_id, work_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, source_document_id) → source_documents(org_id, id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- 索引 script_revisions_author_idx: (org_id, created_by)
- 索引 script_revisions_document_idx: (org_id, source_document_id)
- トリガー script_revisions_no_delete: 削除の前
- トリガー script_revisions_no_update: 更新の前
- トリガー script_revisions_sequence: 追加の前

## script_scene_matches

**台本の稿のシーンの結び** — S# が動いた場面を、人が前の稿のどの場面と同じと決めたか（またはそのシーンを新しい場面と決めたか）の記録。追記だけで、同じ場面への結びは最新の行が有効。結ぶ先は直前の稿に限る。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ script_revisions |
| 4 | revision_id | INTEGER | 結ぶ側の稿（script_revisions） | 不可 | - | FK（複合）→ script_revision_scenes、FK（複合）→ script_revisions |
| 5 | scene_no | TEXT | 結ぶ側のシーン番号 | 不可 | - | FK（複合）→ script_revision_scenes |
| 6 | kind | TEXT（列挙） | 結びの種類（same 前の稿の場面と同じ・new 新しい場面） | 不可 | - | 値: same / new |
| 7 | prev_revision_id | INTEGER | 前の稿（script_revisions。種類が same のときだけ） | 可 | - | FK（複合）→ script_revision_scenes |
| 8 | prev_scene_no | TEXT | 前の稿のシーン番号（種類が same のときだけ） | 可 | - | FK（複合）→ script_revision_scenes |
| 9 | matched_by | INTEGER | 結んだ利用者（users） | 不可 | - | FK（複合）→ memberships |
| 10 | matched_at | TEXT | 結んだ日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, matched_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, prev_revision_id, prev_scene_no) → script_revision_scenes(org_id, revision_id, scene_no)
- 複合の参照: (org_id, revision_id, scene_no) → script_revision_scenes(org_id, revision_id, scene_no)
- 複合の参照: (org_id, work_id, revision_id) → script_revisions(org_id, work_id, id)
- CHECK: (kind='same' AND prev_revision_id IS NOT NULL AND prev_scene_no IS NOT NULL) OR (kind='new' AND prev_revision_id IS NULL AND prev_scene_no IS NULL)
- 索引 script_scene_matches_prev_idx: (org_id, prev_revision_id, prev_scene_no)
- 索引 script_scene_matches_revision_idx: (org_id, revision_id, scene_no)
- 索引 script_scene_matches_user_idx: (org_id, matched_by)
- 索引 script_scene_matches_work_idx: (org_id, work_id)
- トリガー script_scene_matches_no_delete: 削除の前
- トリガー script_scene_matches_no_update: 更新の前
- トリガー script_scene_matches_previous: 追加の前

## shooting_day_records

**撮影日の記録の原本** — 撮影日×種類（日々スケの確定版・5部署の日報・スクリプター記録）ごとの原本の記録（追記だけ）。原本そのものは共通の原本の表（source_documents）に置き、この表はその ID を指す。「不要」は理由つきの行で残す

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | project_id | INTEGER | 案件（projects） | 不可 | - | FK（複合）→ works |
| 4 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ shooting_days、FK（複合）→ works |
| 5 | shooting_day_id | INTEGER | 撮影日（shooting_days） | 不可 | - | FK（複合）→ shooting_days |
| 6 | kind | TEXT（列挙） | schedule 日々スケ／ad 助監督部／art 美術部／camera 撮影部／sound 録音部／production 制作部／script スクリプター | 不可 | - | 値: schedule / ad / art / camera / sound / production / script |
| 7 | seq | INTEGER | 撮影日×種類ごとの連番 | 不可 | - | CHECK: typeof(seq)='integer' AND seq>0 |
| 8 | status | TEXT（列挙） | placed 置いた／not_needed 不要 | 不可 | - | 値: placed / not_needed |
| 9 | source_document_id | INTEGER | 置いた原本（source_documents） | 可 | - | FK（複合）→ source_documents |
| 10 | reason | TEXT | 不要の理由 | 可 | - | CHECK: reason IS NULL OR length(trim(reason)) BETWEEN 1 AND 500 |
| 11 | created_by | INTEGER | 置いた利用者（memberships） | 不可 | - | FK（複合）→ memberships |
| 12 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, shooting_day_id, kind, seq)
- 複合の一意: (org_id, shooting_day_id, kind, source_document_id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, source_document_id) → source_documents(org_id, id)
- 複合の参照: (org_id, work_id, shooting_day_id) → shooting_days(org_id, work_id, id)
- 複合の参照: (org_id, project_id, work_id) → works(org_id, project_id, id)
- CHECK: (status='placed' AND source_document_id IS NOT NULL AND reason IS NULL) OR (status='not_needed' AND source_document_id IS NULL AND reason IS NOT NULL)
- 索引 shooting_day_records_author_idx: (org_id, created_by)
- 索引 shooting_day_records_document_idx: (org_id, source_document_id)
- 索引 shooting_day_records_work_idx: (org_id, work_id, shooting_day_id)
- トリガー shooting_day_records_no_delete: 削除の前
- トリガー shooting_day_records_no_update: 更新の前
- トリガー shooting_day_records_sequence: 追加の前

## shooting_day_report_items

**日報の項目** — 部署の日報の項目（申し送り・問題・事故とけが・経費の手がかり・そのほか。数字は持たない。追記だけ）。直しと取り下げは前の行を指す新しい行。事故・けがは書ける人だけが読める

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | project_id | INTEGER | 案件（projects） | 不可 | - | FK（複合）→ works |
| 4 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ scenes、FK（複合）→ shooting_days、FK（複合）→ works |
| 5 | shooting_day_id | INTEGER | 撮影日（shooting_days） | 不可 | - | FK（複合）→ shooting_days |
| 6 | department | TEXT（列挙） | ad 助監督部／art 美術部／camera 撮影部／sound 録音部／production 制作部 | 不可 | - | 値: ad / art / camera / sound / production |
| 7 | item_type | TEXT（列挙） | handover 申し送り／problem 問題／incident 事故・けが／expense_hint 経費の手がかり／other そのほか | 不可 | - | 値: handover / problem / incident / expense_hint / other |
| 8 | status | TEXT（列挙） | active いまの項目／withdrawn 取り下げ | 不可 | - | 値: active / withdrawn |
| 9 | body | TEXT | 本文 | 可 | - | CHECK: body IS NULL OR length(trim(body)) BETWEEN 1 AND 2000 |
| 10 | scene_id | INTEGER | 関わるシーン（任意） | 可 | - | FK（複合）→ scenes |
| 11 | record_id | INTEGER | 読み取った日報の原本（任意） | 可 | - | FK（複合）→ shooting_day_records |
| 12 | replaces_id | INTEGER | 直した・取り下げた前の項目 | 可 | - | FK（複合）→ shooting_day_report_items |
| 13 | created_by | INTEGER | 書いた利用者（memberships） | 不可 | - | FK（複合）→ memberships |
| 14 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, replaces_id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, replaces_id) → shooting_day_report_items(org_id, id)
- 複合の参照: (org_id, record_id) → shooting_day_records(org_id, id)
- 複合の参照: (org_id, work_id, scene_id) → scenes(org_id, work_id, id)
- 複合の参照: (org_id, work_id, shooting_day_id) → shooting_days(org_id, work_id, id)
- 複合の参照: (org_id, project_id, work_id) → works(org_id, project_id, id)
- CHECK: (status='active' AND body IS NOT NULL) OR (status='withdrawn' AND body IS NULL AND replaces_id IS NOT NULL)
- 索引 shooting_day_report_items_author_idx: (org_id, created_by)
- 索引 shooting_day_report_items_record_idx: (org_id, record_id)
- 索引 shooting_day_report_items_scene_idx: (org_id, work_id, scene_id)
- 索引 shooting_day_report_items_work_idx: (org_id, work_id, shooting_day_id)
- トリガー shooting_day_report_items_no_delete: 削除の前
- トリガー shooting_day_report_items_no_update: 更新の前
- トリガー shooting_day_report_items_record: 追加の前
- トリガー shooting_day_report_items_same_day: 追加の前

## shooting_days

**撮影日** — 作品の撮影日1日分を班ごとに表す。台本の日程の確定か日々スケの画面で作り、同じ作品・日付・班は1行だけ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | project_id | INTEGER | 案件（projects） | 不可 | - | FK（複合）→ works |
| 4 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 5 | shoot_date | TEXT | 撮影日 | 不可 | - | - |
| 6 | unit | TEXT | 班の名前（同じ日に複数の班がありうる） | 不可 | - | CHECK: length(trim(unit)) BETWEEN 1 AND 80 |
| 7 | label | TEXT | 撮影日の表示名 | 不可 | - | CHECK: length(trim(label)) BETWEEN 1 AND 160 |
| 8 | notes | TEXT | 備考 | 可 | - | - |
| 9 | version | INTEGER | 更新のたびに1増える番号（同時更新の検出用） | 不可 | 1 | - |
| 10 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 11 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 12 | crew_count | INTEGER | その日のスタッフの数（食事の数に足す。制作の画面で入れる） | 可 | - | CHECK: crew_count IS NULL OR crew_count BETWEEN 0 AND 9999 |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, work_id, id)
- 複合の一意: (org_id, work_id, shoot_date, unit)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, project_id, work_id) → works(org_id, project_id, id)
- トリガー shooting_day_scope_immutable: 更新（org_id,project_id,work_id）の前

## shooting_scene_reads

**香盤の読みの記録** — AI が香盤の画像を読んだ記録（追記だけ。変更・削除は DB が断る）。1回の取り込み（読みの束）で、撮影日×シーンごとに別のモデルの独立した2回の読みを持つ。2回が一致した（読めず を除く）シーンだけ撮影の結果を足し、割れたシーンは読みの記録だけを残して人に聞く（要確認）

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | project_id | INTEGER | 案件（projects） | 不可 | - | FK（複合）→ works |
| 4 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ scenes、FK（複合）→ shooting_days、FK（複合）→ works |
| 5 | shooting_day_id | INTEGER | 撮影日（shooting_days。1つの束は1つの撮影日だけ） | 不可 | - | FK（複合）→ shooting_days |
| 6 | scene_id | INTEGER | シーン（scenes） | 不可 | - | FK（複合）→ scenes |
| 7 | read_key | TEXT | 読みの束の鍵（同じ1回の取り込み。(鍵, シーン, 何回目) で組織で一意。送られなければ受け口が作る） | 不可 | - | CHECK: length(read_key) BETWEEN 1 AND 100 AND ltrim(read_key,'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.:')='' |
| 8 | read_no | INTEGER | 何回目の読みか（1・2。2回目は1回目と別のモデルだけ） | 不可 | - | CHECK: typeof(read_no)='integer' AND read_no IN (1,2) |
| 9 | model | TEXT | 読んだモデルの名前 | 不可 | - | CHECK: length(trim(model)) BETWEEN 1 AND 100 |
| 10 | reading | TEXT（列挙） | 読んだ結果（shot 撮れた／partial 一部／not_shot 撮れず／unreadable 読めず） | 不可 | - | 値: shot / partial / not_shot / unreadable |
| 11 | prior_result_seq | INTEGER | 読みを入れたときの、その撮影日×シーンの結果の連番の最大（無ければ 0。読みのあとに人が足した結果の行を見分ける） | 不可 | - | CHECK: typeof(prior_result_seq)='integer' AND prior_result_seq>=0 |
| 12 | source_document_id | INTEGER | 香盤の原本（source_documents。任意） | 可 | - | FK（複合）→ source_documents |
| 13 | created_by | INTEGER | 入れた利用者（memberships） | 不可 | - | FK（複合）→ memberships |
| 14 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, read_key, scene_id, read_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, source_document_id) → source_documents(org_id, id)
- 複合の参照: (org_id, work_id, scene_id) → scenes(org_id, work_id, id)
- 複合の参照: (org_id, work_id, shooting_day_id) → shooting_days(org_id, work_id, id)
- 複合の参照: (org_id, project_id, work_id) → works(org_id, project_id, id)
- 索引 shooting_scene_reads_author_idx: (org_id, created_by)
- 索引 shooting_scene_reads_day_idx: (org_id, shooting_day_id, scene_id)
- 索引 shooting_scene_reads_document_idx: (org_id, source_document_id)
- 索引 shooting_scene_reads_work_idx: (org_id, work_id, shooting_day_id, scene_id)
- トリガー shooting_scene_reads_independent: 追加の前
- トリガー shooting_scene_reads_no_delete: 削除の前
- トリガー shooting_scene_reads_no_update: 更新の前
- トリガー shooting_scene_reads_one_day: 追加の前

## shooting_scene_result_reads

**撮影の結果と読みの束の結び** — AI が入れた撮影の結果の行と、その根拠の読みの束の結び（追記だけ）。この行がある結果の行が AI の入れた結果。結べるのは、別のモデルの2回の読みが一致し、その読みを読み替えた結果（撮れた→撮影完了・一部→一部・撮れず→移し先の無い順延）の行だけ（DB のトリガーが断る）

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ scenes |
| 3 | scene_id | INTEGER | シーン（scenes。結果の行と同じ） | 不可 | - | FK（複合）→ scenes |
| 4 | result_id | INTEGER | 撮影の結果の行（shooting_scene_results） | 不可 | - | PK（複合）、FK（複合）→ shooting_scene_results |
| 5 | read_key | TEXT | 読みの束の鍵（shooting_scene_reads。1つの束は1つのシーンに1行まで） | 不可 | - | CHECK: length(read_key) BETWEEN 1 AND 100 |
| 6 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, result_id)
- 複合の一意: (org_id, read_key, scene_id)
- 複合の参照: (org_id, work_id, scene_id) → scenes(org_id, work_id, id)
- 複合の参照: (org_id, result_id) → shooting_scene_results(org_id, id)
- 索引 shooting_scene_result_reads_work_idx: (org_id, work_id, scene_id)
- トリガー shooting_scene_result_reads_agree: 追加の前
- トリガー shooting_scene_result_reads_no_delete: 削除の前
- トリガー shooting_scene_result_reads_no_update: 更新の前

## shooting_scene_results

**撮影の結果** — 撮影日×シーンごとの撮影の結果（撮影完了・一部・順延・欠番。追記だけ）。いまの結果は連番の最も大きい行。割当の ID は保存のたびに変わるので撮影日とシーンに結ぶ。day_scene_assignments.outcome は読むだけの写しとし、こちらを正本にする

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | project_id | INTEGER | 案件（projects） | 不可 | - | FK（複合）→ works |
| 4 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ scenes、FK（複合）→ shooting_days、FK（複合）→ shooting_days、FK（複合）→ works |
| 5 | shooting_day_id | INTEGER | 撮影日（shooting_days） | 不可 | - | FK（複合）→ shooting_days |
| 6 | scene_id | INTEGER | シーン（scenes） | 不可 | - | FK（複合）→ scenes |
| 7 | seq | INTEGER | 撮影日×シーンごとの連番 | 不可 | - | CHECK: typeof(seq)='integer' AND seq>0 |
| 8 | result | TEXT（列挙） | shot 撮影完了／partial 一部／postponed 順延／dropped 欠番 | 不可 | - | 値: shot / partial / postponed / dropped |
| 9 | postponed_to_day_id | INTEGER | 順延の移し先の撮影日（同じ作品の別の日。無ければ未割当） | 可 | - | FK（複合）→ shooting_days |
| 10 | actual_start | TEXT | 実績の開始（HH:MM） | 可 | - | CHECK: actual_start IS NULL OR (length(actual_start)=5 AND substr(actual_start,3,1)=':' AND ltrim(substr(actual_start,1,2)\|\|substr(actual_start,4,2),'0123456789')='' AND substr(actual_start,1,2)<='29' AND substr(actual_start,4,2)<='59') |
| 11 | actual_end | TEXT | 実績の終了（HH:MM） | 可 | - | CHECK: actual_end IS NULL OR (length(actual_end)=5 AND substr(actual_end,3,1)=':' AND ltrim(substr(actual_end,1,2)\|\|substr(actual_end,4,2),'0123456789')='' AND substr(actual_end,1,2)<='29' AND substr(actual_end,4,2)<='59') |
| 12 | note | TEXT | メモ | 可 | - | CHECK: note IS NULL OR length(trim(note)) BETWEEN 1 AND 1000 |
| 13 | created_by | INTEGER | 記録した利用者（memberships） | 不可 | - | FK（複合）→ memberships |
| 14 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, shooting_day_id, scene_id, seq)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, scene_id) → scenes(org_id, work_id, id)
- 複合の参照: (org_id, work_id, postponed_to_day_id) → shooting_days(org_id, work_id, id)
- 複合の参照: (org_id, work_id, shooting_day_id) → shooting_days(org_id, work_id, id)
- 複合の参照: (org_id, project_id, work_id) → works(org_id, project_id, id)
- CHECK: result='postponed' OR postponed_to_day_id IS NULL
- CHECK: postponed_to_day_id IS NULL OR postponed_to_day_id<>shooting_day_id
- CHECK: actual_start IS NULL OR actual_end IS NULL OR actual_end>actual_start
- 索引 shooting_scene_results_author_idx: (org_id, created_by)
- 索引 shooting_scene_results_moved_idx: (org_id, work_id, postponed_to_day_id)
- 索引 shooting_scene_results_scene_idx: (org_id, work_id, scene_id)
- 索引 shooting_scene_results_work_idx: (org_id, work_id, shooting_day_id)
- トリガー shooting_scene_results_no_delete: 削除の前
- トリガー shooting_scene_results_no_update: 更新の前
- トリガー shooting_scene_results_sequence: 追加の前

## shooting_transition_rule_versions

**切り替えの決まりの版** — 組織ごとの撮影の切り替えの所要時間（連続・シーン替え・衣装替え・昼→夜・準備・移動）を、種類ごとに 1 から続く版で持つ（追記だけ）。いまの値は種類ごとに最新の版で、行の無い種類は計算の既定値（brain の wiki/10_manual/shooting-transition-times.md）で見る。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | kind | TEXT（列挙） | 切り替えの種類（continuous・scene_change・look_change・day_to_night・cast_prep・location_move） | 不可 | - | 値: continuous / scene_change / look_change / day_to_night / cast_prep / location_move |
| 4 | version_no | INTEGER | 版（種類ごとに1から） | 不可 | - | CHECK: typeof(version_no)='integer' AND version_no>0 |
| 5 | min_minutes | INTEGER | 最小の分（0〜1440） | 不可 | - | CHECK: typeof(min_minutes)='integer' AND min_minutes BETWEEN 0 AND 1440 |
| 6 | max_minutes | INTEGER | 最大の分。NULL は上限が決まっていない | 可 | - | - |
| 7 | note | TEXT | 根拠のメモ（誰がいつ決めたか） | 可 | - | CHECK: note IS NULL OR length(note) BETWEEN 1 AND 500 |
| 8 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 9 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, kind, version_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- CHECK: max_minutes IS NULL OR (typeof(max_minutes)='integer' AND max_minutes BETWEEN 0 AND 1440 AND max_minutes>=min_minutes)
- 索引 shooting_transition_rule_versions_author_idx: (org_id, created_by)
- トリガー shooting_transition_rule_versions_no_delete: 削除の前
- トリガー shooting_transition_rule_versions_no_update: 更新の前
- トリガー shooting_transition_rule_versions_sequence: 追加の前

## work_role_grants

**作品ごとの役目** — 作品×人×役目の付与と終了。役目を外すときは書き換えず、元の付与の行を指す終了の行を足す。いまの役目は終了の無い付与の行。追記だけ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 4 | user_id | INTEGER | 役目を持つ利用者（users） | 不可 | - | FK（複合）→ memberships |
| 5 | role_code | TEXT（列挙） | 役目（director 監督・assistant_director 助監督・writer 脚本家・producer プロデューサー・line_producer 制作プロデューサー・production_dept 制作部・art 美術・costume 衣装・script_supervisor スクリプター・catering 食事の担当・health_viewer 健康情報の閲覧） | 不可 | - | 値: director / assistant_director / writer / producer / line_producer / production_dept / art / costume / script_supervisor / catering / health_viewer |
| 6 | seat | TEXT（列挙） | 助監督の席次（chief チーフ・second セカンド・third サード。助監督のときだけ） | 可 | - | 値: chief / second / third |
| 7 | kind | TEXT（列挙） | 行の種類（grant 付与・end 終了） | 不可 | - | 値: grant / end |
| 8 | ends_grant_id | INTEGER | 終了の行が指す付与の行（work_role_grants） | 可 | - | FK（複合）→ work_role_grants |
| 9 | reason | TEXT | 付けた・外した理由 | 可 | - | CHECK: reason IS NULL OR length(reason) BETWEEN 1 AND 500 |
| 10 | granted_by | INTEGER | 付けた・外した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 11 | granted_at | TEXT | 付けた・外した日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, ends_grant_id)
- 複合の参照: (org_id, ends_grant_id) → work_role_grants(org_id, id)
- 複合の参照: (org_id, granted_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, user_id) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- CHECK: (kind='grant' AND ends_grant_id IS NULL) OR (kind='end' AND ends_grant_id IS NOT NULL)
- CHECK: seat IS NULL OR role_code='assistant_director'
- 索引 work_role_grants_user_idx: (org_id, user_id)
- 索引 work_role_grants_work_idx: (org_id, work_id)
- トリガー work_role_grants_end_target: 追加の前
- トリガー work_role_grants_no_delete: 削除の前
- トリガー work_role_grants_no_update: 更新の前
- トリガー work_role_grants_one_active: 追加の前

## work_template_files

**業務ひな型の原本** — Word・Excel・PowerPoint の原本（共通の原本 source_documents を指す）の置き直しの履歴。置き直すと番号が増え、古い原本も残る。追記だけ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | template_id | INTEGER | ひな型（work_templates） | 不可 | - | FK（複合）→ work_templates |
| 4 | file_no | INTEGER | 原本の番号（1から連番） | 不可 | - | CHECK: file_no>0 |
| 5 | document_id | INTEGER | 共通の原本（source_documents） | 不可 | - | FK（複合）→ source_documents |
| 6 | drive_ref | TEXT | Google ドライブのファイル ID かリンク（任意） | 可 | - | CHECK: drive_ref IS NULL OR length(trim(drive_ref)) BETWEEN 1 AND 500 |
| 7 | reason | TEXT | 置き直した理由（2回目から必須） | 可 | - | CHECK: reason IS NULL OR length(trim(reason)) BETWEEN 1 AND 500 |
| 8 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 9 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, template_id, file_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, document_id) → source_documents(org_id, id)
- 複合の参照: (org_id, template_id) → work_templates(org_id, id)
- CHECK: file_no=1 OR reason IS NOT NULL
- 索引 work_template_files_author_idx: (org_id, created_by)
- 索引 work_template_files_document_idx: (org_id, document_id)
- トリガー work_template_files_no_delete: 削除の前
- トリガー work_template_files_no_update: 更新の前
- トリガー work_template_files_sequence: 追加の前

## work_template_folder_revisions

**業務ひな型のフォルダの直し** — フォルダの改名・説明の更新・やめる／戻すの履歴。追記だけ。最新の行が現在の値。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | folder_id | INTEGER | フォルダ（work_template_folders） | 不可 | - | FK（複合）→ work_template_folders |
| 4 | rev_no | INTEGER | 直しの番号（1から連番） | 不可 | - | CHECK: rev_no>0 |
| 5 | name | TEXT | 直したあとの名前（現在の名前どうしは重ならない） | 不可 | - | CHECK: length(trim(name)) BETWEEN 1 AND 80 |
| 6 | description | TEXT | 直したあとの説明（任意） | 可 | - | CHECK: description IS NULL OR length(trim(description)) BETWEEN 1 AND 300 |
| 7 | retired | INTEGER（真偽 0/1） | やめたフォルダか（1=やめた。一覧から外すだけで中のひな型は残る） | 不可 | 0 | - |
| 8 | reason | TEXT | 直した理由（任意） | 可 | - | CHECK: reason IS NULL OR length(trim(reason)) BETWEEN 1 AND 500 |
| 9 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 10 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, folder_id, rev_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, folder_id) → work_template_folders(org_id, id)
- 索引 work_template_folder_revisions_author_idx: (org_id, created_by)
- トリガー work_template_folder_revisions_name_unique: 追加の前
- トリガー work_template_folder_revisions_no_delete: 削除の前
- トリガー work_template_folder_revisions_no_update: 更新の前
- トリガー work_template_folder_revisions_sequence: 追加の前

## work_template_folders

**業務ひな型のフォルダ** — 業務の種類ごとのフォルダ（宿の手配・ロケハン・撮影許可の依頼など。利用者が足していく）。追記だけ。名前・説明は作ったときの値で、直しは work_template_folder_revisions に足す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | name | TEXT | 作ったときのフォルダの名前（いまの名前は最新の直しにある。現在の名前どうしは組織の中で重ならない） | 不可 | - | CHECK: length(trim(name)) BETWEEN 1 AND 80 |
| 4 | description | TEXT | 作ったときの説明（任意） | 可 | - | CHECK: description IS NULL OR length(trim(description)) BETWEEN 1 AND 300 |
| 5 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 6 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 work_template_folders_author_idx: (org_id, created_by)
- トリガー work_template_folders_name_unique: 追加の前
- トリガー work_template_folders_no_delete: 削除の前
- トリガー work_template_folders_no_update: 更新の前

## work_template_moves

**業務ひな型の移動** — ひな型を別のフォルダへ移した履歴。追記だけ。最新の行が現在のフォルダ（無ければ work_templates.folder_id）。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | template_id | INTEGER | ひな型（work_templates） | 不可 | - | FK（複合）→ work_templates |
| 4 | move_no | INTEGER | 移動の番号（1から連番） | 不可 | - | CHECK: move_no>0 |
| 5 | folder_id | INTEGER | 移した先のフォルダ（work_template_folders） | 不可 | - | FK（複合）→ work_template_folders |
| 6 | reason | TEXT | 移した理由（任意） | 可 | - | CHECK: reason IS NULL OR length(trim(reason)) BETWEEN 1 AND 500 |
| 7 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 8 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, template_id, move_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, folder_id) → work_template_folders(org_id, id)
- 複合の参照: (org_id, template_id) → work_templates(org_id, id)
- 索引 work_template_moves_author_idx: (org_id, created_by)
- 索引 work_template_moves_folder_idx: (org_id, folder_id)
- トリガー work_template_moves_no_delete: 削除の前
- トリガー work_template_moves_no_update: 更新の前
- トリガー work_template_moves_sequence: 追加の前

## work_template_versions

**業務ひな型の版** — ひな型の版ごとの中身（部品の並び・穴の定義・出どころ・Google ドライブの出どころ）。2版目からは理由が要る。追記だけ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | template_id | INTEGER | ひな型（work_templates） | 不可 | - | FK（複合）→ work_templates |
| 4 | version_no | INTEGER | 版の番号（1から連番） | 不可 | - | CHECK: version_no>0 |
| 5 | name | TEXT | ひな型の名前 | 不可 | - | CHECK: length(trim(name)) BETWEEN 1 AND 120 |
| 6 | purpose | TEXT | 何のためか | 可 | - | CHECK: purpose IS NULL OR length(trim(purpose)) BETWEEN 1 AND 500 |
| 7 | scene | TEXT | 使う場面 | 可 | - | CHECK: scene IS NULL OR length(trim(scene)) BETWEEN 1 AND 500 |
| 8 | blocks_json | TEXT | 部品の並び（JSON配列。見出し・本文・チェックリスト・項目の表・表。行ごとの条件を持てる） | 不可 | [] | CHECK: json_valid(blocks_json) AND json_type(blocks_json)='array' AND length(blocks_json)<=60000 |
| 9 | variables_json | TEXT | 穴の定義（JSON配列。キー・名前・種類・必須・選択肢） | 不可 | [] | CHECK: json_valid(variables_json) AND json_type(variables_json)='array' AND length(variables_json)<=20000 |
| 10 | source_json | TEXT | 出どころ（JSON。種類・名前・メモ。未確認なら unverified） | 不可 | {"kind":"unverified"} | CHECK: json_valid(source_json) AND json_type(source_json)='object' AND length(source_json)<=4000 |
| 11 | drive_ref | TEXT | Google ドライブのファイル ID かリンク（任意。取得や同期はしない出どころの印） | 可 | - | CHECK: drive_ref IS NULL OR length(trim(drive_ref)) BETWEEN 1 AND 500 |
| 12 | retired | INTEGER（真偽 0/1） | やめた版か（1=やめた。一覧から外すだけで版は残る） | 不可 | 0 | - |
| 13 | reason | TEXT | 直した理由（2版目から必須） | 可 | - | CHECK: reason IS NULL OR length(trim(reason)) BETWEEN 1 AND 500 |
| 14 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 15 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, template_id, version_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, template_id) → work_templates(org_id, id)
- CHECK: version_no=1 OR reason IS NOT NULL
- 索引 work_template_versions_author_idx: (org_id, created_by)
- トリガー work_template_versions_no_delete: 削除の前
- トリガー work_template_versions_no_update: 更新の前
- トリガー work_template_versions_sequence: 追加の前

## work_templates

**業務ひな型** — フォルダの中のひな型1通の本体。中身は版（work_template_versions）に持つ。追記だけ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | folder_id | INTEGER | フォルダ（work_template_folders） | 不可 | - | FK（複合）→ work_template_folders |
| 4 | copied_from_template_id | INTEGER | 複製元のひな型（任意） | 可 | - | FK（複合）→ work_templates |
| 5 | copied_from_version_no | INTEGER | 複製元の版 | 可 | - | CHECK: copied_from_version_no IS NULL OR copied_from_version_no>0 |
| 6 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 7 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, copied_from_template_id) → work_templates(org_id, id)
- 複合の参照: (org_id, folder_id) → work_template_folders(org_id, id)
- CHECK: (copied_from_template_id IS NULL AND copied_from_version_no IS NULL) OR (copied_from_template_id IS NOT NULL AND copied_from_version_no IS NOT NULL)
- 索引 work_templates_author_idx: (org_id, created_by)
- 索引 work_templates_copied_idx: (org_id, copied_from_template_id)
- 索引 work_templates_folder_idx: (org_id, folder_id)
- トリガー work_templates_no_delete: 削除の前
- トリガー work_templates_no_update: 更新の前

## workflow_raw_artifacts

**受領した原本** — 取り込んだ台本または売上報告のファイル1つを、原本のまま1行で持つ。取り込みの画面で書き、変更も削除もできない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | project_id | INTEGER | 案件（projects） | 不可 | - | FK（複合）→ works |
| 4 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ works |
| 5 | kind | TEXT（列挙） | script＝台本、sales_report＝売上報告 | 不可 | - | 値: script / sales_report |
| 6 | file_name | TEXT | ファイル名 | 不可 | - | - |
| 7 | media_type | TEXT | ファイルの種類（画面から送られた値。空欄あり） | 可 | - | - |
| 8 | byte_length | INTEGER | ファイルの大きさ（バイト） | 不可 | - | CHECK: byte_length>0 |
| 9 | raw_sha256 | TEXT | 原本の照合値（SHA-256）。同じ原本の二重取込を止める | 不可 | - | - |
| 10 | original_base64 | TEXT | 原本のファイルそのもの（base64） | 不可 | - | - |
| 11 | extractor_name | TEXT | 読み取りに使った部品の名前 | 不可 | - | - |
| 12 | extractor_version | TEXT | 読み取りに使った部品の版 | 不可 | - | - |
| 13 | extraction_json | TEXT | 読み取った中身（文やシートの表）のJSON | 不可 | - | - |
| 14 | extraction_status | TEXT（列挙） | extracted＝読み取り済み、ocr_pending＝画像PDFの文字認識待ち | 不可 | - | 値: extracted / ocr_pending |
| 15 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 16 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, work_id, id)
- 複合の一意: (org_id, kind, raw_sha256)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, project_id, work_id) → works(org_id, project_id, id)
- トリガー workflow_raw_artifacts_immutable: 更新の前
- トリガー workflow_raw_artifacts_no_delete: 削除の前

## workflow_schedule_previews

**日程案（確定前）** — 確認済みの台本から作った撮影の日程案を、確定の前に1行で持つ。作った本人が15分のうちに1回だけ確定に使え、使うと consumed を1にする。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | token | TEXT | 日程案の識別子（確定のときに送る） | 可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | artifact_id | INTEGER | 台本の原本（workflow_raw_artifacts） | 不可 | - | FK（複合）→ workflow_raw_artifacts |
| 4 | review_id | INTEGER | 元にした台本の確認（workflow_script_reviews） | 不可 | - | FK（複合）→ workflow_script_reviews |
| 5 | work_id | INTEGER | 作品（works） | 不可 | - | - |
| 6 | user_id | INTEGER | 日程案を作った利用者（users）。本人だけが確定できる | 不可 | - | - |
| 7 | input_json | TEXT | 撮影日・時間予算・出演者と場所の候補日・班のJSON | 不可 | - | - |
| 8 | input_hash | TEXT | 入力の照合値 | 不可 | - | - |
| 9 | proposal_json | TEXT | 日程案（日ごとのシーン・入らないシーン）のJSON | 不可 | - | - |
| 10 | proposal_hash | TEXT | 日程案の照合値 | 不可 | - | - |
| 11 | consumed | INTEGER（真偽 0/1） | 0＝未使用、1＝確定に使った | 不可 | 0 | - |
| 12 | expires_at | TEXT | 使える期限の日時 | 不可 | - | - |
| 13 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の参照: (org_id, review_id) → workflow_script_reviews(org_id, id)
- 複合の参照: (org_id, artifact_id) → workflow_raw_artifacts(org_id, id)

## workflow_script_commit_days

**台本確定の撮影日** — 台本の確定のとき、日程案の日ごとに、同じ日付・同じ班の撮影日を1行ずつ持つ（新しく作った日と、もとからあった日）。確定の記録を書いたときにトリガーが自動で入れる。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | commit_id | INTEGER | 台本の登録確定（workflow_script_commits） | 不可 | - | PK（複合）、FK（複合）→ workflow_script_commits |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ shooting_days |
| 4 | shooting_day_id | INTEGER | 撮影日（shooting_days） | 不可 | - | PK（複合）、FK（複合）→ shooting_days |
| 5 | proposal_index | INTEGER | 日程案の中の日の順番（0から） | 不可 | - | - |

表の制約:

- 複合の主キー: (org_id, commit_id, shooting_day_id)
- 複合の一意: (org_id, commit_id, proposal_index)
- 複合の参照: (org_id, work_id, shooting_day_id) → shooting_days(org_id, work_id, id)
- 複合の参照: (org_id, commit_id) → workflow_script_commits(org_id, id)

## workflow_script_commit_scenes

**台本確定のシーン** — 台本の確定で作ったシーンを1行ずつ持つ。確定の記録を書いたときにトリガーが自動で入れる。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | commit_id | INTEGER | 台本の登録確定（workflow_script_commits） | 不可 | - | PK（複合）、FK（複合）→ workflow_script_commits |
| 3 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ scenes |
| 4 | scene_id | INTEGER | 作ったシーン（scenes） | 不可 | - | PK（複合）、FK（複合）→ scenes |
| 5 | source_index | INTEGER | 確認済みのシーン一覧での順番（0から） | 不可 | - | - |

表の制約:

- 複合の主キー: (org_id, commit_id, scene_id)
- 複合の一意: (org_id, commit_id, source_index)
- 複合の参照: (org_id, work_id, scene_id) → scenes(org_id, work_id, id)
- 複合の参照: (org_id, commit_id) → workflow_script_commits(org_id, id)

## workflow_script_commits

**台本の登録確定** — 台本の日程案を確定し、シーン・撮影日・割り当てを作った記録を1行で持つ。原本1つにつき1回だけ書く。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | artifact_id | INTEGER | 台本の原本（workflow_raw_artifacts） | 不可 | - | FK（複合）→ workflow_raw_artifacts |
| 4 | review_id | INTEGER | 確定に使った台本の確認（workflow_script_reviews） | 不可 | - | FK（複合）→ workflow_script_reviews |
| 5 | work_id | INTEGER | 作品（works） | 不可 | - | - |
| 6 | preview_token | TEXT | 使った日程案（workflow_schedule_previews） | 不可 | - | Unique |
| 7 | proposal_hash | TEXT | 確定した日程案の照合値 | 不可 | - | - |
| 8 | committed_by | INTEGER | 確定した利用者（users） | 不可 | - | - |
| 9 | committed_at | TEXT | 確定した日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, artifact_id)
- 複合の参照: (org_id, review_id) → workflow_script_reviews(org_id, id)
- 複合の参照: (org_id, artifact_id) → workflow_raw_artifacts(org_id, id)
- トリガー workflow_script_commit_link_days: 追加の後
- トリガー workflow_script_commit_link_scenes: 追加の後

## workflow_script_reviews

**台本の確認（版）** — 台本の原本から読み取ったシーンの一覧を、人が確かめて直した版を1行で持つ。確かめるたびに版を積み、変更も削除もできない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | artifact_id | INTEGER | 台本の原本（workflow_raw_artifacts） | 不可 | - | FK（複合）→ workflow_raw_artifacts |
| 4 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ workflow_raw_artifacts |
| 5 | version_no | INTEGER | 原本ごとの確認の版の番号 | 不可 | - | - |
| 6 | scenes_json | TEXT | 確かめたシーンの一覧（番号・昼夜・場所・出演・予定尺など）のJSON | 不可 | - | - |
| 7 | review_hash | TEXT | 確かめた中身の照合値 | 不可 | - | - |
| 8 | reviewed_by | INTEGER | 確かめた利用者（users） | 不可 | - | FK（複合）→ memberships |
| 9 | reviewed_at | TEXT | 確かめた日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, work_id, id)
- 複合の一意: (org_id, artifact_id, version_no)
- 複合の一意: (org_id, artifact_id, review_hash)
- 複合の参照: (org_id, reviewed_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, artifact_id) → workflow_raw_artifacts(org_id, work_id, id)
- トリガー workflow_script_reviews_immutable: 更新の前
- トリガー workflow_script_reviews_no_delete: 削除の前
