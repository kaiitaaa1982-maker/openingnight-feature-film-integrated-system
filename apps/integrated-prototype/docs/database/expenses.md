<!-- 生成物。直さない。正本は DB の定義（src/**/*.sql）と docs/database/dictionary.json。作り直しは node scripts/build-db-docs.mjs -->
# 経費（expenses）の表

[目次へ戻る](README.md)

## ER 図

```mermaid
erDiagram
  expense_accounting_versions {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER expense_id FK "会計を確かめた経費明細（expenses）"
    INTEGER category_version_id FK "費用区分の版（expense_category_versions）"
    INTEGER tax_category_version_id FK "税区分の版（expense_tax_category_versions）"
    INTEGER withholding_category_version_id FK "源泉区分の版（expense_withholding_category_versions）"
  }
  expense_card_debits {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER card_id FK "カード（expense_cards）"
    INTEGER cash_account_class_version_id FK "引落口座の科目の分類版（gl_account_class_versions）"
  }
  expense_card_debits_voids {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER record_id PK, FK "取り消す引落（expense_card_debits）"
  }
  expense_card_versions {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER card_id FK "カード（expense_cards）"
    INTEGER cash_account_class_version_id FK "引落口座の科目の分類版（gl_account_class_versions）"
  }
  expense_cards {
    INTEGER id PK "行のID"
  }
  expense_categories {
    INTEGER id PK "行のID"
  }
  expense_category_alias_versions {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER category_version_id FK "当てる費用区分の版（expense_category_versions）"
  }
  expense_category_versions {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER category_id FK "費用区分（expense_categories）"
    INTEGER account_class_version_id FK "費用の科目の分類版（gl_account_class_versions）"
  }
  expense_credit_links {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER expense_id PK, FK "減額の経費明細（expenses。負の額）"
    INTEGER original_expense_id FK "減額のもとになった経費明細（expenses）"
    INTEGER original_invoice_id FK "元の明細が載る請求書（expense_invoices）"
  }
  expense_details {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER expense_id PK, FK "経費明細（expenses）。1明細に1行"
    INTEGER invoice_id FK "明細が載る請求書（expense_invoices）"
    TEXT distribution_type_code FK "流通区分（distribution_types）"
    INTEGER product_id FK "商品（products）"
  }
  expense_file_placement_voids {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER placement_id PK, FK "外した置き場所（expense_file_placements）"
  }
  expense_file_placements {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER file_id FK "置いた原本（expense_source_files）"
  }
  expense_import_batches {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER file_id FK "取り込んだ原本（expense_source_files）"
  }
  expense_import_events {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER batch_id FK "取込の束（expense_import_batches）"
    INTEGER version_id FK "使った下見の版（expense_import_versions）"
  }
  expense_import_row_commits {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER row_id FK "取込の原行（expense_import_rows）"
    INTEGER version_id FK "登録に使った下見の版（expense_import_versions）"
    INTEGER expense_id FK "作った経費明細（expenses）"
  }
  expense_import_rows {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER batch_id FK "取込の束（expense_import_batches）"
  }
  expense_import_versions {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER batch_id FK "取込の束（expense_import_batches）"
  }
  expense_invoice_file_links {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER invoice_id FK "請求書（expense_invoices）"
    INTEGER file_id FK "原本（expense_source_files）"
  }
  expense_invoice_file_unlinks {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER link_id PK, FK "取り消す紐づけ（expense_invoice_file_links）"
  }
  expense_invoice_versions {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER invoice_id FK "請求書（expense_invoices）"
    INTEGER payment_term_version_id FK "使った支払条件の版（partner_payment_term_versions）"
  }
  expense_invoices {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER partner_id FK "請求書を出した支払先（partners）"
  }
  expense_line_voids {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER expense_id PK, FK "取り消す経費明細（expenses）"
    INTEGER replacement_expense_id FK "訂正後の経費明細（expenses。無いときは空）"
  }
  expense_month_closures {
    INTEGER id PK "行のID"
  }
  expense_payment_accounting {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER payment_id PK, FK "出金（expense_payments）。1出金に1行"
    INTEGER accounting_version_id FK "出金時の明細の会計版（expense_accounting_versions）"
    INTEGER cash_account_class_version_id FK "出金元の現預金科目の分類版（gl_account_class_versions。カード・相殺では空のことがある）"
  }
  expense_payment_settlements {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER payment_id PK, FK "出金（expense_payments）。1出金に1行"
    INTEGER card_version_id FK "カード払いのときのカードの条件版（expense_card_versions）"
    INTEGER counter_account_class_version_id FK "相殺した相手の科目の分類版（gl_account_class_versions）"
    INTEGER billing_invoice_id FK "相殺した売上の請求書（billing_invoices）"
    INTEGER billing_receipt_id FK "相殺で作った売上の入金（billing_receipts）"
  }
  expense_payments {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER expense_id FK "経費（expenses）"
    INTEGER reverses_id FK "取り消す出金（expense_payments）"
  }
  expense_pending_resolutions {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER pending_id FK "解消した保留（expense_pending_rows）"
    INTEGER expense_id FK "登録した経費明細（expenses）"
  }
  expense_pending_rows {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER project_id FK "案件（projects）"
  }
  expense_refund_receipts {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER credit_expense_id FK "返金のもとの減額明細（expense_credit_links）"
    INTEGER partner_id FK "返金した支払先（partners）"
    INTEGER cash_account_class_version_id FK "入金先の現預金科目の分類版（gl_account_class_versions）"
  }
  expense_refund_receipts_voids {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER record_id PK, FK "取り消す返金（expense_refund_receipts）"
  }
  expense_source_files {
    INTEGER id PK "行のID"
  }
  expense_tax_categories {
    INTEGER id PK "行のID"
  }
  expense_tax_category_versions {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER tax_category_id FK "税区分（expense_tax_categories）"
  }
  expense_withholding_allocations {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER remittance_id FK "源泉の納付（expense_withholding_remittances）"
  }
  expense_withholding_categories {
    INTEGER id PK "行のID"
  }
  expense_withholding_category_versions {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER withholding_category_id FK "源泉区分（expense_withholding_categories）"
  }
  expense_withholding_remittances {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER cash_account_class_version_id FK "納付元の現預金科目の分類版（gl_account_class_versions）"
  }
  expense_withholding_remittances_voids {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER record_id PK, FK "取り消す納付（expense_withholding_remittances）"
  }
  expenses {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER project_id FK "案件（projects）"
    INTEGER work_id FK "作品（works）。空なら案件共通の経費"
    INTEGER partner_id FK "取引先（partners）"
  }
  gl_account_class_versions {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER account_id FK "分類する勘定科目（gl_accounts）"
  }
  line_ledger_versions {
    INTEGER org_id PK, FK "組織"
    INTEGER project_id PK, FK "案件"
    INTEGER version_no PK "保存版の番号"
  }
  partner_payment_term_versions {
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER id PK "行のID"
    INTEGER partner_id FK "支払先の取引先（partners）"
  }
  production_actual_line_checks {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（行と同じ）"
    INTEGER line_id PK, FK "確かめた行（production_actual_lines）"
  }
  production_actual_line_voids {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id FK "作品（行と同じ）"
    INTEGER line_id PK, FK "取り消した行（production_actual_lines）"
    INTEGER replacement_line_id FK "置き換えの行（production_actual_lines。同じ作品の行。取消した行は指せない）"
  }
  production_actual_lines {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER project_id FK "案件（作品の案件）"
    INTEGER work_id FK "作品（works）"
    INTEGER payee_partner_id FK "支払先の取引先（partners。任意）"
    INTEGER source_document_id FK "証憑の原本（source_documents。任意）"
    INTEGER shooting_day_id FK "撮影日（shooting_days。同じ作品の撮影日だけ。任意）"
  }
  production_cost_versions {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER work_id PK, FK "作品（works）"
    INTEGER version_no PK "作品ごとの版の連番（1から）"
    INTEGER work_finance_revision FK "参照した作品の費用の版（work_finance_versions。自社の出資額から作った版だけ）"
    INTEGER committee_term_version_id FK "参照した委員会の条件版（committee_term_versions。委員会の出資額から作った版だけ）"
    INTEGER counterparty_partner_id FK "契約の相手（partners）"
  }
  remainder_close_marks {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER project_id PK, FK "案件（projects）"
  }
  remainder_closing_lines {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER project_id PK, FK "案件"
    INTEGER closing_no PK, FK "締めの番号"
    INTEGER seq PK "行の連番（1から）"
    INTEGER partner_id FK "受け取り手の取引先（partners。個人の行だけ）"
    INTEGER pool_work_id FK "送り先の作品（works。送り先が work のとき）"
  }
  remainder_closings {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER project_id PK, FK "案件（projects。型は受託制作だけ）"
    INTEGER closing_no PK "案件ごとの締めの連番（1から）"
    INTEGER budget_version_no FK "予算書の確定版の番号（締める時点の確定版）"
    INTEGER terms_version_no FK "取り分の条件の版の番号（締める時点の最新）"
  }
  remainder_payouts {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER project_id PK, FK "案件"
    INTEGER closing_no PK, FK "締めの番号"
    INTEGER line_seq PK, FK "締めの記録の行の連番（個人の行）"
    INTEGER payout_no PK "同じ行の結びの連番（1から。前の結びの経費を取り消したときだけ次を足せる）"
    INTEGER expense_id FK "取り分を払う経費の行（expenses。1つの結びにだけ使う）"
  }
  remainder_terms_destinations {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER project_id PK, FK "案件"
    INTEGER version_no PK, FK "版の番号"
    INTEGER seq PK "行き先の行の連番（1から）"
    INTEGER party_seq FK "受け取り手の行の連番（person だけ。取引先の行）"
    INTEGER pool_work_id FK "送り先の作品（works。送り先が work のとき）"
  }
  remainder_terms_fees {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER project_id PK, FK "案件"
    INTEGER version_no PK, FK "版の番号"
    INTEGER seq PK "フィーの行の連番（1から）"
    INTEGER party_seq FK "受け取り手の行の連番（remainder_terms_parties）"
  }
  remainder_terms_parties {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER project_id PK, FK "案件"
    INTEGER version_no PK, FK "版の番号"
    INTEGER seq PK "受け取り手の連番（1から）"
    INTEGER partner_id FK "取引先（partners。external だけ）"
    INTEGER legal_form_seq FK "その版を足した時点の法人か個人かの連番（partner_legal_forms の seq。external だけ。型の行が無い取引先は NULL＝unverified）"
  }
  remainder_terms_versions {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER project_id PK, FK "案件（projects。型は受託制作だけ）"
    INTEGER version_no PK "案件ごとの版の連番（1から）"
    INTEGER source_document_id FK "契約書の原本（source_documents。任意）"
  }
  expense_accounting_versions }o--o| expense_withholding_category_versions : "withholding_category_version_id"
  expense_accounting_versions }o--|| expense_tax_category_versions : "tax_category_version_id"
  expense_accounting_versions }o--|| expense_category_versions : "category_version_id"
  expense_accounting_versions }o--|| expenses : "expense_id"
  expense_card_debits }o--|| gl_account_class_versions : "cash_account_class_version_id"
  expense_card_debits }o--|| expense_cards : "card_id"
  expense_card_debits_voids }o--|| expense_card_debits : "record_id"
  expense_card_versions }o--|| gl_account_class_versions : "cash_account_class_version_id"
  expense_card_versions }o--|| expense_cards : "card_id"
  expense_category_alias_versions }o--|| expense_category_versions : "category_version_id"
  expense_category_versions }o--|| gl_account_class_versions : "account_class_version_id"
  expense_category_versions }o--|| expense_categories : "category_id"
  expense_credit_links }o--|| expense_invoices : "original_invoice_id"
  expense_credit_links }o--|| expenses : "original_expense_id"
  expense_credit_links }o--|| expenses : "expense_id"
  expense_details }o--o| products : "product_id"
  expense_details }o--|| expense_invoices : "invoice_id"
  expense_details }o--|| expenses : "expense_id"
  expense_details }o--o| distribution_types : "distribution_type_code"
  expense_file_placement_voids }o--|| expense_file_placements : "placement_id"
  expense_file_placements }o--|| expense_source_files : "file_id"
  expense_import_batches }o--|| expense_source_files : "file_id"
  expense_import_events }o--|| expense_import_versions : "version_id"
  expense_import_events }o--|| expense_import_batches : "batch_id"
  expense_import_row_commits }o--|| expenses : "expense_id"
  expense_import_row_commits }o--|| expense_import_versions : "version_id"
  expense_import_row_commits }o--|| expense_import_rows : "row_id"
  expense_import_rows }o--|| expense_import_batches : "batch_id"
  expense_import_versions }o--|| expense_import_batches : "batch_id"
  expense_invoice_file_links }o--|| expense_source_files : "file_id"
  expense_invoice_file_links }o--|| expense_invoices : "invoice_id"
  expense_invoice_file_unlinks }o--|| expense_invoice_file_links : "link_id"
  expense_invoice_versions }o--o| partner_payment_term_versions : "payment_term_version_id"
  expense_invoice_versions }o--|| expense_invoices : "invoice_id"
  expense_invoices }o--|| partners : "partner_id"
  expense_line_voids }o--o| expenses : "replacement_expense_id"
  expense_line_voids }o--|| expenses : "expense_id"
  expense_payment_accounting }o--o| gl_account_class_versions : "cash_account_class_version_id"
  expense_payment_accounting }o--|| expense_accounting_versions : "accounting_version_id"
  expense_payment_accounting }o--|| expense_payments : "payment_id"
  expense_payment_settlements }o--o| billing_receipts : "billing_receipt_id"
  expense_payment_settlements }o--o| billing_invoices : "billing_invoice_id"
  expense_payment_settlements }o--o| gl_account_class_versions : "counter_account_class_version_id"
  expense_payment_settlements }o--o| expense_card_versions : "card_version_id"
  expense_payment_settlements }o--|| expense_payments : "payment_id"
  expense_payments }o--o| expense_payments : "reverses_id"
  expense_payments }o--|| expenses : "expense_id"
  expense_pending_resolutions }o--|| expenses : "expense_id"
  expense_pending_resolutions }o--|| expense_pending_rows : "pending_id"
  expense_pending_rows }o--|| projects : "project_id"
  expense_refund_receipts }o--|| gl_account_class_versions : "cash_account_class_version_id"
  expense_refund_receipts }o--|| partners : "partner_id"
  expense_refund_receipts }o--|| expense_credit_links : "credit_expense_id"
  expense_refund_receipts_voids }o--|| expense_refund_receipts : "record_id"
  expense_tax_category_versions }o--|| expense_tax_categories : "tax_category_id"
  expense_withholding_allocations }o--|| expense_withholding_remittances : "remittance_id"
  expense_withholding_category_versions }o--|| expense_withholding_categories : "withholding_category_id"
  expense_withholding_remittances }o--|| gl_account_class_versions : "cash_account_class_version_id"
  expense_withholding_remittances_voids }o--|| expense_withholding_remittances : "record_id"
  expenses }o--o| partners : "partner_id"
  expenses }o--o| works : "project_id,work_id"
  expenses }o--|| projects : "project_id"
  gl_account_class_versions }o--|| gl_accounts : "account_id"
  line_ledger_versions }o--|| projects : "project_id"
  line_ledger_versions }o--|| projects : "project_id"
  partner_payment_term_versions }o--|| partners : "partner_id"
  production_actual_line_checks }o--|| production_actual_lines : "work_id,line_id"
  production_actual_line_voids }o--o| production_actual_lines : "work_id,replacement_line_id"
  production_actual_line_voids }o--|| production_actual_lines : "work_id,line_id"
  production_actual_lines }o--o| shooting_days : "work_id,shooting_day_id"
  production_actual_lines }o--o| source_documents : "source_document_id"
  production_actual_lines }o--o| partners : "payee_partner_id"
  production_actual_lines }o--|| works : "project_id,work_id"
  production_cost_versions }o--o| partners : "counterparty_partner_id"
  production_cost_versions }o--o| committee_term_versions : "committee_term_version_id"
  production_cost_versions }o--o| work_finance_versions : "work_id,work_finance_revision"
  production_cost_versions }o--|| works : "work_id"
  remainder_close_marks }o--|| projects : "project_id"
  remainder_closing_lines }o--o| works : "pool_work_id"
  remainder_closing_lines }o--o| partners : "partner_id"
  remainder_closing_lines }o--|| remainder_closings : "project_id,closing_no"
  remainder_closings }o--|| remainder_terms_versions : "project_id,terms_version_no"
  remainder_closings }o--|| budget_versions : "project_id,budget_version_no"
  remainder_closings }o--|| projects : "project_id"
  remainder_payouts }o--|| expenses : "expense_id"
  remainder_payouts }o--|| remainder_closing_lines : "project_id,closing_no,line_seq"
  remainder_terms_destinations }o--o| works : "pool_work_id"
  remainder_terms_destinations }o--o| remainder_terms_parties : "project_id,version_no,party_seq"
  remainder_terms_destinations }o--|| remainder_terms_versions : "project_id,version_no"
  remainder_terms_fees }o--|| remainder_terms_parties : "project_id,version_no,party_seq"
  remainder_terms_fees }o--|| remainder_terms_versions : "project_id,version_no"
  remainder_terms_parties }o--o| partner_legal_forms : "partner_id,legal_form_seq"
  remainder_terms_parties }o--o| partners : "partner_id"
  remainder_terms_parties }o--|| remainder_terms_versions : "project_id,version_no"
  remainder_terms_versions }o--o| source_documents : "source_document_id"
  remainder_terms_versions }o--|| projects : "project_id"
```

主キーと参照の列だけを載せる。組織（organizations・memberships）への参照は省く。

## 表の一覧

| 表 | 論理名 | 説明 |
|---|---|---|
| [expense_accounting_versions](#expense_accounting_versions) | 経費明細の会計確認（版） | 経費明細1件ごとの、費用区分・税区分・源泉区分と確かめた源泉額の版。案件の財務の権限がある利用者が、経費の登録・整備・取込や会計の確認のときに積む。支払済みの明細には次の版を積めない。 |
| [expense_card_debits](#expense_card_debits) | カードの引落 | カード払いの代金が口座から引き落とされた1回の記録。全案件の財務の権限がある利用者が書き、取消は expense_card_debits_voids に追記する。 |
| [expense_card_debits_voids](#expense_card_debits_voids) | カード引落の取消 | カードの引落1件を取り消した記録。取消日から効き、元の行は消さず書き換えない。 |
| [expense_card_versions](#expense_card_versions) | 経費カードの条件（版） | カードごとの名前・引落口座の科目・締め日・引落日の版。管理者が経費集計シートで積み、書き換えない。 |
| [expense_cards](#expense_cards) | 経費カード | 経費の支払に使うカード1枚を見分けるコード。管理者がカードを初めて設定するときに書き、書き換えない（条件は expense_card_versions）。 |
| [expense_categories](#expense_categories) | 費用区分 | 費用区分を見分ける組織内のコード1件。管理者が会計設定で費用区分を初めて作るときに書き、書き換えない（中身は expense_category_versions）。 |
| [expense_category_alias_versions](#expense_category_alias_versions) | 費用区分の別名（版） | 取込や旧データの費目の文字を、どの費用区分の版に当てるかの版。管理者が会計設定や費目の初期採用で積み、書き換えない。 |
| [expense_category_versions](#expense_category_versions) | 費用区分の版 | 費用区分ごとの名前・費用の科目・費用にする時期の版。管理者が経費の会計設定や費目の初期採用で積み、書き換えない。 |
| [expense_credit_links](#expense_credit_links) | 減額と元の明細 | 減額（負の額）の経費明細と、元の経費明細・元の請求書の対応。減額の証憑で経費を登録するときに作り、書き換えない。 |
| [expense_details](#expense_details) | 経費明細の補足 | 経費（expenses）1件に1行の補足。どの請求書に載るか・計上日・旧22列の品番や仕様・数量などを、経費の登録や取込のときに書き、書き換えない。 |
| [expense_file_placement_voids](#expense_file_placement_voids) | 経費の原本を外した記録 | 経費の原本ではない、または別の月へ置き直したので、置き場所を外した記録1件。原本は消さない。 |
| [expense_file_placements](#expense_file_placements) | 経費の原本を置いた月 | 経費管理のフォルダで、受け取った原本をどの月に置いたかの記録1件。1つの原本に有効な置き場所は1つで、置き直すときは外した記録を足してから新しい行を足す。 |
| [expense_import_batches](#expense_import_batches) | 経費取込の束 | 経費の Excel・CSV を1ファイル取り込んだ単位。最初の下見のときに作り、同じ中身のファイルは同じ束になる。 |
| [expense_import_events](#expense_import_events) | 経費取込の登録と取消 | 取込の束を登録した記録と、登録を取り消した記録。束ごとに登録と取消が1回ずつまでで、書き換えない。 |
| [expense_import_row_commits](#expense_import_row_commits) | 取込行と経費の対応 | 取込の原行1行と、そこから作った経費明細の対応。登録のときと、保留を解消して後から登録したときに作り、書き換えない。 |
| [expense_import_rows](#expense_import_rows) | 経費取込の原行 | 取り込んだファイルの1行を、受け取った値のまま保存したもの。最初の下見のときに作り、書き換えない。 |
| [expense_import_versions](#expense_import_versions) | 経費取込の下見（版） | 取込の下見（登録できる行と保留の行の判定）を保存した版。補足を直して下見し直すたびに積み、登録は最新の版で行う。 |
| [expense_invoice_file_links](#expense_invoice_file_links) | 請求書と原本の紐づけ | 請求書と原本ファイルを用途つきで結んだ記録。画面で結ぶほか、取込の登録のときに原本を補足資料として自動で結ぶ。 |
| [expense_invoice_file_unlinks](#expense_invoice_file_unlinks) | 原本の紐づけの取消 | 誤った紐づけを取り消した記録。原本も元の紐づけの行も消さず、書き換えない。 |
| [expense_invoice_versions](#expense_invoice_versions) | 請求書の日付・番号（版） | 請求書ごとの請求日・締め日・出金予定日・番号・種類・支払方法の版。訂正や取消のたびに積み、支払条件を後で変えても過去の版の日付は変わらない。 |
| [expense_invoices](#expense_invoices) | 経費の請求書 | 支払先から受け取った請求書・領収書など1通。経費の登録や取込で作り、支払先は書き換えない（日付や番号は expense_invoice_versions に版で持つ）。 |
| [expense_line_voids](#expense_line_voids) | 経費明細の取消 | 経費明細1件を消さずに無効にした記録。支払済みや精算に使った明細は取り消せず、訂正後の明細があればそれを指す。 |
| [expense_month_closures](#expense_month_closures) | 経費の月の締め | その月の経費の受領が揃ったという締め、または開け直しの記録1件。最新の行が今の状態。会計の締めではない。 |
| [expense_payment_accounting](#expense_payment_accounting) | 出金の源泉と現預金科目 | 出金（expense_payments）1件ごとの、控除した源泉額と出金元の現預金の科目。出金を記録するときに作る（記録済みの出金に後から付ける口もある）。書き換えず、取消のときは符号を反転した行を足す。 |
| [expense_payment_settlements](#expense_payment_settlements) | カード・相殺の支払補足 | カード払いか相殺で出金したときの補足（カードの条件版、または相殺の相手の科目・摘要・売上請求書への入金）。出金を記録するときに作り、書き換えない。 |
| [expense_payments](#expense_payments) | 経費の出金 | 1行は、経費1件の出金1回（出金日・金額・方法）。出金の合計は経費の税込額まで。取消は負の額の行を取消日に足す。変更・削除はできない。 |
| [expense_pending_resolutions](#expense_pending_resolutions) | 保留の解消 | 保留1件を経費明細として登録して解消した記録。保留1件につき1回までで、書き換えない。 |
| [expense_pending_rows](#expense_pending_rows) | 経費の保留 | 金額が未確認などで、まだ経費に登録できない入力を、そのまま保留した1件。空の金額を0円として登録しないために、財務の権限がある利用者が書く。 |
| [expense_refund_receipts](#expense_refund_receipts) | 返金の入金 | 減額の明細について、支払先から返金を受けた1回の記録。全案件の財務の権限がある利用者が書き、取消は expense_refund_receipts_voids に追記する。 |
| [expense_refund_receipts_voids](#expense_refund_receipts_voids) | 返金入金の取消 | 返金の入金1件を取り消した記録。取消日から効き、元の行は消さず書き換えない。 |
| [expense_source_files](#expense_source_files) | 経費証憑の原本 | 受け取った請求書・領収書や取込ファイルの原本1件。アップロードや取込のときに書き、同じ中身のファイルは二重に登録しない。 |
| [expense_tax_categories](#expense_tax_categories) | 経費の税区分 | 経費の税区分を見分ける組織内のコード1件。管理者が会計設定で初めて作るときに書き、書き換えない（中身は expense_tax_category_versions）。 |
| [expense_tax_category_versions](#expense_tax_category_versions) | 経費の税区分（版） | 税区分ごとの課税の種類・税率・端数処理の版。管理者が経費の会計設定で積み、書き換えない。 |
| [expense_withholding_allocations](#expense_withholding_allocations) | 源泉納付の対象月の内訳 | 源泉の納付1回を、対象の支払月ごとに割り当てた内訳。納付を記録するときに未納付の月へ自動で作り、書き換えない。 |
| [expense_withholding_categories](#expense_withholding_categories) | 源泉区分 | 源泉区分を見分ける組織内のコード1件。管理者が会計設定で初めて作るときに書き、書き換えない（中身は expense_withholding_category_versions）。 |
| [expense_withholding_category_versions](#expense_withholding_category_versions) | 源泉区分（版） | 源泉区分ごとに、源泉の対象外か、根拠を確かめた手入力の控除かを決めた版。管理者が経費の会計設定で積み、税法による自動の判定はしない。 |
| [expense_withholding_remittances](#expense_withholding_remittances) | 源泉の納付 | 預かった源泉を納めた1回の記録（納付日・額・対象の支払月・口座の科目）。全案件の財務の権限がある利用者が書き、取消は expense_withholding_remittances_voids に追記する。 |
| [expense_withholding_remittances_voids](#expense_withholding_remittances_voids) | 源泉納付の取消 | 源泉の納付1件を取り消した記録。取消日から効き、元の行は消さず書き換えない。 |
| [expenses](#expenses) | 経費 | 案件や作品にかかった経費1件（予算と実績）。経費の入力（請求書つき）や経費集計シートの取込で作る。請求書につながった行（expense_details がある行）は書き換えも削除もできず、取消と新しい経費で直す。請求書につながっていない整備前の行だけ、版を確かめて書き換える |
| [gl_account_class_versions](#gl_account_class_versions) | 勘定科目の分類（版） | 勘定科目（gl_accounts）ごとの、残高の借貸・流動か固定か・支払や消込での役割の版。管理者が経費の会計設定（初期の採用を含む）で積み、書き換えない。 |
| [line_ledger_versions](#line_ledger_versions) | 現場制作費台帳の保存版 | 案件ごとに、承認予算と発注・請求・実出金の入力明細を保存する。 |
| [partner_payment_term_versions](#partner_payment_term_versions) | 取引先の支払条件（版） | 支払先ごとの締め・支払日・支払方法の版。管理者が経費の会計設定で積み、請求書の日付を計算するときに適用開始日で選ぶ。 |
| [production_actual_line_checks](#production_actual_line_checks) | 制作の実費の行の確認 | 実費の行を人が確かめた記録（追記だけ。1行に1回まで。取消した行は確かめない）。この行の無い実費の行が「未確認」 |
| [production_actual_line_voids](#production_actual_line_voids) | 制作の実費の行の取消 | 実費の行の取消（追記だけ。1行に1回まで。理由が必須）。置き換えの行（同じ作品の行）を指せる。取消した行は合計から外れ、置き換えの行が入る |
| [production_actual_lines](#production_actual_lines) | 制作の実費の行 | 制作チームが記録する、作品で実際にかかった費用の1行1件（追記だけ。変更・削除は DB が断る。直すときは取消の行と置き換えの行）。費目は予算書の大分類 A〜K。税込は必須で、税抜と税額は分かるときだけ2つそろえて持ち、税込＝税抜＋税額（分からなければ2つとも空で「不明」）。未確認の印は持たず、確認の行が無いことから導く。AI が入れた行は読みの記録を持つ |
| [production_cost_versions](#production_cost_versions) | 制作費の版 | 成功報酬の線（閾値）にする制作費の版（追記だけ。変更・削除・同じ番号の入れ直しは DB が断る）。作品ごとの連番で、最新の version_no の版がその時点の制作費。額は税抜の整数円で、版の無い作品は「制作費の版なし」（0円で埋めない）。根拠は3種類: 出資額から作る最初の版（作品の費用の最新の版の確定した自社の出資額か、委員会の契約の最新の条件版の出資額の合計をトリガーが照らす。委員会は税の区分が不明）、出資の記録が無い作品の最初の版を契約書から手で入れる版（契約書の参照・締結日・相手・額が必須。税込の契約は税抜に戻した額と戻し方）、追加の契約で委員会・自社の払う額が増えたときの追加の版（前の版の額＋追加額。負担の種別は出資者の追加出資か借入）。内訳（制作費・P&A）は2つの和が版の額 |
| [remainder_close_marks](#remainder_close_marks) | 締めの止め（案件ごと） | 締めの材料（実費の行・取消・確認、条件の版、受託制作の契約の版、予算書の確定、締め）が書かれるたびに1つ進む、案件ごとの止めの行。締めの受け口は読む前にこの値を読み、締めの batch の最初で進めてから読んだ値の次かを確かめる（PostgreSQL では行のロックで材料の書き込みと締めを直列にする）。業務の値は持たない。進める以外の変更と削除は断る |
| [remainder_closing_lines](#remainder_closing_lines) | 締めの記録の行 | 締めの記録の行（追記だけ）。残金のときは行き先（company 会社・person 個人・pool プール）、超過のときは負担（company 会社・person 個人・client 発注元）の行ごとの額。最後の行で、行の和が残金（超過は超過の額）と、会社の行の和が会社の分と一致しなければ断る |
| [remainder_closings](#remainder_closings) | 締めの記録 | 制作を受託した案件の締め（実費の確定の記録。案件ごとの連番の追記だけ。最新の番号がいまの締め）。締めた人・日時、予算書の確定版・条件の版・契約の版の番号と、その時点の予算・制作委託費・自社のフィー・予算の内にある自社の取り分・実費の合計・残金（負は超過）・会社の分・会社に残る額を固定する。額は取り分の額の純関数が出した値を写すだけ。DB は式の恒等と、締める時点の最新の版を指すことを守る。型「受託制作」の案件だけ |
| [remainder_payouts](#remainder_payouts) | 渡すの結び | 締めの記録の個人の行と、その取り分を払う経費の行を1対1で結ぶ（追記だけ）。行ごとの連番で、前の結びの経費が取消（置き換えなし）になったときだけ同じ行に次の結びを足せる（同じ締めの行を2回渡せない）。結べるのは最新の締めの、額が1円以上の個人の行だけ。経費は同じ案件・支払先が受け取り手・税抜が行の額。渡したかは結んだ経費の出金から読む |
| [remainder_terms_destinations](#remainder_terms_destinations) | 取り分の条件の残金の行き先 | 条件の版の残金の行き先の行（追記だけ）。種類は company（会社に入れる）・person（取引先の受け取り手へ払う）・pool（次の作品へ回す）。行ごとに割合か額のどちらか一方。割合の和は 10000 を超えず、行がすべて割合の版は和がちょうど 10000 |
| [remainder_terms_fees](#remainder_terms_fees) | 取り分の条件のプロデューサーフィー | 条件の版のプロデューサーフィーの行（定額。追記だけ）。受け取り手の行を連番で指す（自社でも取引先でもよい）。1つの受け取り手に付けられるフィーの行は1つ |
| [remainder_terms_parties](#remainder_terms_parties) | 取り分の条件の受け取り手 | 条件の版の受け取り手（追記だけ）。自社（self。取引先を指さない）か取引先（external。取引先を1つ指す）で、役（制作会社・制作プロデューサー・ラインプロデューサー・プロデューサー）を持つ。取引先の行は、その版を足した時点の法人か個人か（partner_legal_forms の最新の連番）を持ち、過去の版はその時点の型で読む。赤字の負担が「受け取り手ごとの割合」の版だけ負担の割合を持てる（和は 10000 を超えず、全員分が入った版はちょうど 10000） |
| [remainder_terms_versions](#remainder_terms_versions) | 取り分の条件（版） | 制作を受託した案件の取り分の条件の版（案件ごとの連番の追記だけ。最新の版がいまの条件。型「受託制作」の案件だけ）。どの欄にも既定の値を持たず、未入力は NULL。制作委託費の率と額は持たない（受託制作の契約の版が持つ）。子の行の数を持ち、最後の行で割合の和を確かめる。「契約書で確かめた」（contract_check='checked'）の版は契約書の原本を指す |

## expense_accounting_versions

**経費明細の会計確認（版）** — 経費明細1件ごとの、費用区分・税区分・源泉区分と確かめた源泉額の版。案件の財務の権限がある利用者が、経費の登録・整備・取込や会計の確認のときに積む。支払済みの明細には次の版を積めない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | この版を登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | expense_id | INTEGER | 会計を確かめた経費明細（expenses） | 不可 | - | FK（複合）→ expenses |
| 7 | version_no | INTEGER | 明細ごとの版の連番 | 不可 | - | CHECK: version_no>0 |
| 8 | active | INTEGER（真偽 0/1） | 1＝有効、0＝この版で無効にした | 不可 | - | - |
| 9 | category_version_id | INTEGER | 費用区分の版（expense_category_versions） | 不可 | - | FK（複合）→ expense_category_versions |
| 10 | tax_category_version_id | INTEGER | 税区分の版（expense_tax_category_versions） | 不可 | - | FK（複合）→ expense_tax_category_versions |
| 11 | withholding_category_version_id | INTEGER | 源泉区分の版（expense_withholding_category_versions） | 可 | - | FK（複合）→ expense_withholding_category_versions |
| 12 | withholding_yen | INTEGER | 確かめた源泉の総額（円。未確認のときは空） | 可 | - | CHECK: withholding_yen IS NULL OR (typeof(withholding_yen)='integer' AND withholding_yen BETWEEN 0 AND 9007199254740991) |
| 13 | withholding_state | TEXT（列挙） | unverified＝源泉が未確認、confirmed＝確認済み | 不可 | - | 値: unverified / confirmed |

表の制約:

- 複合の一意: (org_id, expense_id, version_no)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, withholding_category_version_id) → expense_withholding_category_versions(org_id, id)
- 複合の参照: (org_id, tax_category_version_id) → expense_tax_category_versions(org_id, id)
- 複合の参照: (org_id, category_version_id) → expense_category_versions(org_id, id)
- 複合の参照: (org_id, expense_id) → expenses(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- CHECK: (withholding_state='unverified' AND withholding_yen IS NULL) OR (withholding_state='confirmed' AND withholding_yen IS NOT NULL AND withholding_category_version_id IS NOT NULL)
- 索引 expense_accounting_versions_author_idx: (org_id, created_by)
- 索引 expense_accounting_versions_category_version_id_idx: (org_id, category_version_id)
- 索引 expense_accounting_versions_expense_id_idx: (org_id, expense_id)
- 索引 expense_accounting_versions_tax_category_version_id_idx: (org_id, tax_category_version_id)
- 索引 expense_accounting_versions_withholding_category_version_id_idx: (org_id, withholding_category_version_id)
- トリガー expense_accounting_paid_lock: 追加の前
- トリガー expense_accounting_versions_no_delete: 削除の前
- トリガー expense_accounting_versions_no_update: 更新の前
- トリガー expense_accounting_versions_sequence: 追加の前
- トリガー expense_accounting_withholding: 追加の前

## expense_card_debits

**カードの引落** — カード払いの代金が口座から引き落とされた1回の記録。全案件の財務の権限がある利用者が書き、取消は expense_card_debits_voids に追記する。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 記録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | code | TEXT | 引落の組織内コード | 不可 | - | - |
| 7 | card_id | INTEGER | カード（expense_cards） | 不可 | - | FK（複合）→ expense_cards |
| 8 | occurred_on | TEXT | 引き落とされた日 | 不可 | - | CHECK: length(occurred_on)=10 AND date(occurred_on,'+0 days') IS NOT NULL AND date(occurred_on,'+0 days')=occurred_on |
| 9 | amount_yen | INTEGER | 引き落とされた額（円） | 不可 | - | CHECK: typeof(amount_yen)='integer' AND amount_yen BETWEEN 1 AND 9007199254740991 |
| 10 | cash_account_class_version_id | INTEGER | 引落口座の科目の分類版（gl_account_class_versions） | 不可 | - | FK（複合）→ gl_account_class_versions |

表の制約:

- 複合の一意: (org_id, code)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, cash_account_class_version_id) → gl_account_class_versions(org_id, id)
- 複合の参照: (org_id, card_id) → expense_cards(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_card_debits_card_id_idx: (org_id, card_id)
- 索引 expense_card_debits_cash_account_class_version_id_idx: (org_id, cash_account_class_version_id)
- 索引 expense_card_debits_created_by_idx: (org_id, created_by)
- トリガー expense_card_debits_cash: 追加の前
- トリガー expense_card_debits_no_delete: 削除の前
- トリガー expense_card_debits_no_update: 更新の前

## expense_card_debits_voids

**カード引落の取消** — カードの引落1件を取り消した記録。取消日から効き、元の行は消さず書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合）、FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 取り消した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | record_id | INTEGER | 取り消す引落（expense_card_debits） | 不可 | - | PK（複合）、FK（複合）→ expense_card_debits |
| 6 | voided_on | TEXT | 取消日（この日から効く。引落日より前は不可） | 不可 | - | CHECK: length(voided_on)=10 AND date(voided_on,'+0 days') IS NOT NULL AND date(voided_on,'+0 days')=voided_on |

表の制約:

- 複合の主キー: (org_id, record_id)
- 複合の参照: (org_id, record_id) → expense_card_debits(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_card_debits_voids_created_by_idx: (org_id, created_by)
- 索引 expense_card_debits_voids_record_id_idx: (org_id, record_id)
- トリガー expense_card_debits_voids_date: 追加の前
- トリガー expense_card_debits_voids_no_delete: 削除の前
- トリガー expense_card_debits_voids_no_update: 更新の前

## expense_card_versions

**経費カードの条件（版）** — カードごとの名前・引落口座の科目・締め日・引落日の版。管理者が経費集計シートで積み、書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | この版を登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | card_id | INTEGER | カード（expense_cards） | 不可 | - | FK（複合）→ expense_cards |
| 7 | version_no | INTEGER | カードごとの版の連番 | 不可 | - | CHECK: version_no>0 |
| 8 | name | TEXT | カードの名前 | 不可 | - | CHECK: length(trim(name)) BETWEEN 1 AND 100 |
| 9 | active | INTEGER（真偽 0/1） | 1＝有効、0＝使うのをやめた版 | 不可 | - | - |
| 10 | effective_from | TEXT | この条件を使い始める日 | 不可 | - | CHECK: length(effective_from)=10 AND date(effective_from,'+0 days') IS NOT NULL AND date(effective_from,'+0 days')=effective_from |
| 11 | cash_account_class_version_id | INTEGER | 引落口座の科目の分類版（gl_account_class_versions） | 不可 | - | FK（複合）→ gl_account_class_versions |
| 12 | closing_rule | TEXT（列挙） | 締めの決め方（day＝指定日、month_end＝月末） | 不可 | - | 値: day / month_end |
| 13 | closing_day | INTEGER | 締めの日（1〜31。月末のときは空） | 可 | - | - |
| 14 | payment_rule | TEXT（列挙） | 引落日の決め方（day＝指定日、month_end＝月末） | 不可 | - | 値: day / month_end |
| 15 | payment_day | INTEGER | 引落の日（1〜31。月末のときは空） | 可 | - | - |
| 16 | payment_month_offset | INTEGER | 締めから引落までの月数（0〜24） | 不可 | - | CHECK: payment_month_offset BETWEEN 0 AND 24 |

表の制約:

- 複合の一意: (org_id, card_id, version_no)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, cash_account_class_version_id) → gl_account_class_versions(org_id, id)
- 複合の参照: (org_id, card_id) → expense_cards(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- CHECK: (closing_rule='day' AND closing_day IS NOT NULL AND closing_day BETWEEN 1 AND 31) OR (closing_rule='month_end' AND closing_day IS NULL)
- CHECK: (payment_rule='day' AND payment_day IS NOT NULL AND payment_day BETWEEN 1 AND 31) OR (payment_rule='month_end' AND payment_day IS NULL)
- 索引 expense_card_versions_card_id_idx: (org_id, card_id)
- 索引 expense_card_versions_cash_account_class_version_id_idx: (org_id, cash_account_class_version_id)
- 索引 expense_card_versions_created_by_idx: (org_id, created_by)
- トリガー expense_card_cash: 追加の前
- トリガー expense_card_sequence: 追加の前
- トリガー expense_card_versions_no_delete: 削除の前
- トリガー expense_card_versions_no_update: 更新の前

## expense_cards

**経費カード** — 経費の支払に使うカード1枚を見分けるコード。管理者がカードを初めて設定するときに書き、書き換えない（条件は expense_card_versions）。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | code | TEXT | カードの組織内コード | 不可 | - | CHECK: length(trim(code)) BETWEEN 1 AND 60 |

表の制約:

- 複合の一意: (org_id, code)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_cards_created_by_idx: (org_id, created_by)
- トリガー expense_cards_no_delete: 削除の前
- トリガー expense_cards_no_update: 更新の前

## expense_categories

**費用区分** — 費用区分を見分ける組織内のコード1件。管理者が会計設定で費用区分を初めて作るときに書き、書き換えない（中身は expense_category_versions）。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | code | TEXT | 費用区分の組織内コード（初期採用は R6-INITIAL-…） | 不可 | - | CHECK: code IS NULL OR length(trim(code)) BETWEEN 1 AND 60 |

表の制約:

- 複合の一意: (org_id, code)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_categories_author_idx: (org_id, created_by)
- トリガー expense_categories_no_delete: 削除の前
- トリガー expense_categories_no_update: 更新の前

## expense_category_alias_versions

**費用区分の別名（版）** — 取込や旧データの費目の文字を、どの費用区分の版に当てるかの版。管理者が会計設定や費目の初期採用で積み、書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | この版を登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | alias_text | TEXT | 照合に使う費目の文字（全角半角と前後の空白をならす） | 不可 | - | CHECK: alias_text IS NULL OR length(trim(alias_text)) BETWEEN 1 AND 100 |
| 7 | version_no | INTEGER | 別名ごとの版の連番 | 不可 | - | CHECK: version_no>0 |
| 8 | category_version_id | INTEGER | 当てる費用区分の版（expense_category_versions） | 不可 | - | FK（複合）→ expense_category_versions |
| 9 | active | INTEGER（真偽 0/1） | 1＝有効、0＝使うのをやめた版 | 不可 | - | - |

表の制約:

- 複合の一意: (org_id, alias_text, version_no)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, category_version_id) → expense_category_versions(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_category_alias_versions_author_idx: (org_id, created_by)
- 索引 expense_category_alias_versions_category_version_id_idx: (org_id, category_version_id)
- トリガー expense_category_alias_versions_no_delete: 削除の前
- トリガー expense_category_alias_versions_no_update: 更新の前
- トリガー expense_category_alias_versions_sequence: 追加の前

## expense_category_versions

**費用区分の版** — 費用区分ごとの名前・費用の科目・費用にする時期の版。管理者が経費の会計設定や費目の初期採用で積み、書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | この版を登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | category_id | INTEGER | 費用区分（expense_categories） | 不可 | - | FK（複合）→ expense_categories |
| 7 | version_no | INTEGER | 費用区分ごとの版の連番 | 不可 | - | CHECK: version_no>0 |
| 8 | active | INTEGER（真偽 0/1） | 1＝有効、0＝使うのをやめた版 | 不可 | - | - |
| 9 | name | TEXT | 費用区分の名前 | 不可 | - | CHECK: name IS NULL OR length(trim(name)) BETWEEN 1 AND 100 |
| 10 | account_class_version_id | INTEGER | 費用の科目の分類版（gl_account_class_versions） | 不可 | - | FK（複合）→ gl_account_class_versions |
| 11 | recognition_timing | TEXT（列挙） | 費用にする時期（incurred_month＝発生月、release_month_once＝作品の劇場公開月に一括） | 不可 | - | 値: incurred_month / release_month_once |

表の制約:

- 複合の一意: (org_id, category_id, version_no)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, account_class_version_id) → gl_account_class_versions(org_id, id)
- 複合の参照: (org_id, category_id) → expense_categories(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_category_versions_account_class_version_id_idx: (org_id, account_class_version_id)
- 索引 expense_category_versions_author_idx: (org_id, created_by)
- 索引 expense_category_versions_category_id_idx: (org_id, category_id)
- トリガー expense_category_account_scope: 追加の前
- トリガー expense_category_versions_no_delete: 削除の前
- トリガー expense_category_versions_no_update: 更新の前
- トリガー expense_category_versions_sequence: 追加の前

## expense_credit_links

**減額と元の明細** — 減額（負の額）の経費明細と、元の経費明細・元の請求書の対応。減額の証憑で経費を登録するときに作り、書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合）、FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | expense_id | INTEGER | 減額の経費明細（expenses。負の額） | 不可 | - | PK（複合）、FK（複合）→ expenses |
| 6 | original_expense_id | INTEGER | 減額のもとになった経費明細（expenses） | 不可 | - | FK（複合）→ expenses |
| 7 | original_invoice_id | INTEGER | 元の明細が載る請求書（expense_invoices） | 不可 | - | FK（複合）→ expense_invoices |

表の制約:

- 複合の主キー: (org_id, expense_id)
- 複合の参照: (org_id, original_invoice_id) → expense_invoices(org_id, id)
- 複合の参照: (org_id, original_expense_id) → expenses(org_id, id)
- 複合の参照: (org_id, expense_id) → expenses(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- CHECK: expense_id<>original_expense_id
- 索引 expense_credit_links_created_by_idx: (org_id, created_by)
- 索引 expense_credit_links_expense_id_idx: (org_id, expense_id)
- 索引 expense_credit_links_original_expense_id_idx: (org_id, original_expense_id)
- 索引 expense_credit_links_original_invoice_id_idx: (org_id, original_invoice_id)
- トリガー expense_credit_links_no_delete: 削除の前
- トリガー expense_credit_links_no_update: 更新の前
- トリガー expense_credit_scope: 追加の前

## expense_details

**経費明細の補足** — 経費（expenses）1件に1行の補足。どの請求書に載るか・計上日・旧22列の品番や仕様・数量などを、経費の登録や取込のときに書き、書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合）、FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | expense_id | INTEGER | 経費明細（expenses）。1明細に1行 | 不可 | - | PK（複合）、FK（複合）→ expenses |
| 6 | invoice_id | INTEGER | 明細が載る請求書（expense_invoices） | 不可 | - | FK（複合）→ expense_invoices |
| 7 | recorded_on | TEXT | 計上日 | 可 | - | CHECK: recorded_on IS NULL OR (recorded_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(recorded_on,'+0 days') IS NOT NULL AND date(recorded_on,'+0 days')=recorded_on) |
| 8 | distribution_type_code | TEXT | 流通区分（distribution_types） | 可 | - | FK → distribution_types.code |
| 9 | product_id | INTEGER | 商品（products） | 可 | - | FK（複合）→ products |
| 10 | source_product_number | TEXT | 受け取った表記のままの品番 | 可 | - | CHECK: source_product_number IS NULL OR length(trim(source_product_number)) BETWEEN 1 AND 240 |
| 11 | source_product_name | TEXT | 受け取った表記のままの商品名 | 可 | - | CHECK: source_product_name IS NULL OR length(trim(source_product_name)) BETWEEN 1 AND 240 |
| 12 | source_client_name | TEXT | 受け取った表記のままの取引先名 | 可 | - | CHECK: source_client_name IS NULL OR length(trim(source_client_name)) BETWEEN 1 AND 240 |
| 13 | supplier_text | TEXT | 受け取った表記のままの発注先 | 可 | - | CHECK: supplier_text IS NULL OR length(trim(supplier_text)) BETWEEN 1 AND 240 |
| 14 | specification | TEXT | 仕様 | 可 | - | CHECK: specification IS NULL OR length(trim(specification)) BETWEEN 1 AND 1000 |
| 15 | memo | TEXT | メモ | 可 | - | CHECK: memo IS NULL OR length(trim(memo)) BETWEEN 1 AND 1000 |
| 16 | quantity_x10000 | INTEGER | 数量（1万倍した整数） | 可 | - | CHECK: quantity_x10000 IS NULL OR (typeof(quantity_x10000)='integer' AND quantity_x10000 BETWEEN 0 AND 9007199254740991) |
| 17 | unit_price_x10000 | INTEGER | 単価（円を1万倍した整数。税抜か税込かは未確認） | 可 | - | CHECK: unit_price_x10000 IS NULL OR (typeof(unit_price_x10000)='integer' AND unit_price_x10000 BETWEEN 0 AND 9007199254740991) |

表の制約:

- 複合の主キー: (org_id, expense_id)
- 複合の参照: (org_id, product_id) → products(org_id, id)
- 複合の参照: (org_id, invoice_id) → expense_invoices(org_id, id)
- 複合の参照: (org_id, expense_id) → expenses(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_details_author_idx: (org_id, created_by)
- 索引 expense_details_distribution_idx: (distribution_type_code)
- 索引 expense_details_invoice_id_idx: (org_id, invoice_id)
- 索引 expense_details_product_id_idx: (org_id, product_id)
- トリガー expense_detail_product_scope: 追加の前
- トリガー expense_detail_scope: 追加の前
- トリガー expense_details_no_delete: 削除の前
- トリガー expense_details_no_update: 更新の前

## expense_file_placement_voids

**経費の原本を外した記録** — 経費の原本ではない、または別の月へ置き直したので、置き場所を外した記録1件。原本は消さない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | placement_id | INTEGER | 外した置き場所（expense_file_placements） | 不可 | - | PK（複合）、FK（複合）→ expense_file_placements |
| 3 | reason | TEXT | 外した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 4 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 5 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, placement_id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, placement_id) → expense_file_placements(org_id, id)
- 索引 expense_file_placement_voids_author_idx: (org_id, created_by)
- トリガー expense_file_placement_voids_no_delete: 削除の前
- トリガー expense_file_placement_voids_no_update: 更新の前

## expense_file_placements

**経費の原本を置いた月** — 経費管理のフォルダで、受け取った原本をどの月に置いたかの記録1件。1つの原本に有効な置き場所は1つで、置き直すときは外した記録を足してから新しい行を足す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | file_id | INTEGER | 置いた原本（expense_source_files） | 不可 | - | FK（複合）→ expense_source_files |
| 4 | placed_month | TEXT | 置いた月（YYYY-MM。計上月のフォルダ） | 不可 | - | CHECK: length(placed_month)=7 AND substr(placed_month,5,1)='-' AND ltrim(substr(placed_month,1,4)\|\|substr(placed_month,6,2),'0123456789')='' AND substr(placed_month,6,2) BETWEEN '01' AND '12' |
| 5 | reason | TEXT | 置いた理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 6 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 7 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, file_id) → expense_source_files(org_id, id)
- 索引 expense_file_placements_author_idx: (org_id, created_by)
- 索引 expense_file_placements_file_idx: (org_id, file_id)
- 索引 expense_file_placements_month_idx: (org_id, placed_month)
- トリガー expense_file_placements_no_delete: 削除の前
- トリガー expense_file_placements_no_update: 更新の前
- トリガー expense_file_placements_one_active: 追加の前

## expense_import_batches

**経費取込の束** — 経費の Excel・CSV を1ファイル取り込んだ単位。最初の下見のときに作り、同じ中身のファイルは同じ束になる。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 取り込んだ理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | file_id | INTEGER | 取り込んだ原本（expense_source_files） | 不可 | - | FK（複合）→ expense_source_files |
| 7 | layout | TEXT（列挙） | 雛形の形（legacy22＝旧22列、standard25＝旧22列に締め日・出金予定日・出金日を足した25列） | 不可 | - | 値: legacy22 / standard25 |
| 8 | raw_sha256 | TEXT | 原本の照合値（同じファイルは同じ束になる） | 不可 | - | - |

表の制約:

- 複合の一意: (org_id, raw_sha256)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, file_id) → expense_source_files(org_id, id)
- トリガー expense_import_batches_no_delete: 削除の前
- トリガー expense_import_batches_no_update: 更新の前

## expense_import_events

**経費取込の登録と取消** — 取込の束を登録した記録と、登録を取り消した記録。束ごとに登録と取消が1回ずつまでで、書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 登録・取消の理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | batch_id | INTEGER | 取込の束（expense_import_batches） | 不可 | - | FK（複合）→ expense_import_batches |
| 7 | kind | TEXT（列挙） | committed＝登録、cancelled＝取消 | 不可 | - | 値: committed / cancelled |
| 8 | version_id | INTEGER | 使った下見の版（expense_import_versions） | 不可 | - | FK（複合）→ expense_import_versions |
| 9 | occurred_on | TEXT | 登録した日、または取消日 | 不可 | - | - |

表の制約:

- 複合の一意: (org_id, batch_id, kind)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, version_id) → expense_import_versions(org_id, id)
- 複合の参照: (org_id, batch_id) → expense_import_batches(org_id, id)
- トリガー expense_import_event_same_batch: 追加の前
- トリガー expense_import_events_no_delete: 削除の前
- トリガー expense_import_events_no_update: 更新の前

## expense_import_row_commits

**取込行と経費の対応** — 取込の原行1行と、そこから作った経費明細の対応。登録のときと、保留を解消して後から登録したときに作り、書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | row_id | INTEGER | 取込の原行（expense_import_rows） | 不可 | - | FK（複合）→ expense_import_rows |
| 7 | version_id | INTEGER | 登録に使った下見の版（expense_import_versions） | 不可 | - | FK（複合）→ expense_import_versions |
| 8 | expense_id | INTEGER | 作った経費明細（expenses） | 不可 | - | FK（複合）→ expenses |

表の制約:

- 複合の一意: (org_id, row_id)
- 複合の一意: (org_id, expense_id)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, expense_id) → expenses(org_id, id)
- 複合の参照: (org_id, version_id) → expense_import_versions(org_id, id)
- 複合の参照: (org_id, row_id) → expense_import_rows(org_id, id)
- トリガー expense_import_no_resolve_cancelled: 追加の前
- トリガー expense_import_row_commits_no_delete: 削除の前
- トリガー expense_import_row_commits_no_update: 更新の前
- トリガー expense_import_row_same_batch: 追加の前

## expense_import_rows

**経費取込の原行** — 取り込んだファイルの1行を、受け取った値のまま保存したもの。最初の下見のときに作り、書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 取り込んだ理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | batch_id | INTEGER | 取込の束（expense_import_batches） | 不可 | - | FK（複合）→ expense_import_batches |
| 7 | row_no | INTEGER | 原本での行番号 | 不可 | - | - |
| 8 | raw_json | TEXT | 原行の値（JSON。受け取ったまま） | 不可 | - | - |

表の制約:

- 複合の一意: (org_id, batch_id, row_no)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, batch_id) → expense_import_batches(org_id, id)
- トリガー expense_import_rows_no_delete: 削除の前
- トリガー expense_import_rows_no_update: 更新の前

## expense_import_versions

**経費取込の下見（版）** — 取込の下見（登録できる行と保留の行の判定）を保存した版。補足を直して下見し直すたびに積み、登録は最新の版で行う。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 下見した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | batch_id | INTEGER | 取込の束（expense_import_batches） | 不可 | - | FK（複合）→ expense_import_batches |
| 7 | version_no | INTEGER | 束ごとの下見の版の連番 | 不可 | - | CHECK: version_no>0 |
| 8 | hash | TEXT | 下見の中身の照合値（登録時に一致を確かめる） | 不可 | - | - |
| 9 | expires_at | TEXT | 下見の有効期限（下見から30分） | 不可 | - | - |
| 10 | payload_json | TEXT | 行ごとの判定・登録する値・補足入力（JSON） | 不可 | - | - |

表の制約:

- 複合の一意: (org_id, batch_id, version_no)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, batch_id) → expense_import_batches(org_id, id)
- トリガー expense_import_versions_no_delete: 削除の前
- トリガー expense_import_versions_no_update: 更新の前
- トリガー expense_import_versions_order: 追加の前

## expense_invoice_file_links

**請求書と原本の紐づけ** — 請求書と原本ファイルを用途つきで結んだ記録。画面で結ぶほか、取込の登録のときに原本を補足資料として自動で結ぶ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 紐づけた理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | invoice_id | INTEGER | 請求書（expense_invoices） | 不可 | - | FK（複合）→ expense_invoices |
| 7 | file_id | INTEGER | 原本（expense_source_files） | 不可 | - | FK（複合）→ expense_source_files |
| 8 | purpose | TEXT（列挙） | 用途（請求書・領収書・補足資料） | 不可 | - | 値: invoice / receipt / supporting |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, file_id) → expense_source_files(org_id, id)
- 複合の参照: (org_id, invoice_id) → expense_invoices(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_invoice_file_links_author_idx: (org_id, created_by)
- 索引 expense_invoice_file_links_file_id_idx: (org_id, file_id)
- 索引 expense_invoice_file_links_invoice_id_idx: (org_id, invoice_id)
- トリガー expense_file_link_unique: 追加の前
- トリガー expense_invoice_file_links_no_delete: 削除の前
- トリガー expense_invoice_file_links_no_update: 更新の前

## expense_invoice_file_unlinks

**原本の紐づけの取消** — 誤った紐づけを取り消した記録。原本も元の紐づけの行も消さず、書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合）、FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 紐づけを取り消した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | link_id | INTEGER | 取り消す紐づけ（expense_invoice_file_links） | 不可 | - | PK（複合）、FK（複合）→ expense_invoice_file_links |

表の制約:

- 複合の主キー: (org_id, link_id)
- 複合の参照: (org_id, link_id) → expense_invoice_file_links(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_invoice_file_unlinks_author_idx: (org_id, created_by)
- トリガー expense_invoice_file_unlinks_no_delete: 削除の前
- トリガー expense_invoice_file_unlinks_no_update: 更新の前

## expense_invoice_versions

**請求書の日付・番号（版）** — 請求書ごとの請求日・締め日・出金予定日・番号・種類・支払方法の版。訂正や取消のたびに積み、支払条件を後で変えても過去の版の日付は変わらない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | この版を登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | invoice_id | INTEGER | 請求書（expense_invoices） | 不可 | - | FK（複合）→ expense_invoices |
| 7 | version_no | INTEGER | 請求書ごとの版の連番 | 不可 | - | CHECK: version_no>0 |
| 8 | active | INTEGER（真偽 0/1） | 1＝有効、0＝請求書を取り消した版 | 不可 | - | - |
| 9 | invoice_number | TEXT | 先方の請求書番号 | 可 | - | CHECK: invoice_number IS NULL OR length(trim(invoice_number)) BETWEEN 1 AND 120 |
| 10 | document_kind | TEXT（列挙） | 証憑の種類（請求書・領収書・減額の証憑・その他） | 不可 | - | 値: invoice / receipt / credit_note / other |
| 11 | invoice_on | TEXT | 請求日 | 不可 | - | CHECK: invoice_on IS NULL OR (invoice_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(invoice_on,'+0 days') IS NOT NULL AND date(invoice_on,'+0 days')=invoice_on) |
| 12 | closing_on | TEXT | 締め日 | 不可 | - | CHECK: closing_on IS NULL OR (closing_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(closing_on,'+0 days') IS NOT NULL AND date(closing_on,'+0 days')=closing_on) |
| 13 | due_on | TEXT | 出金予定日 | 不可 | - | CHECK: due_on IS NULL OR (due_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(due_on,'+0 days') IS NOT NULL AND date(due_on,'+0 days')=due_on) |
| 14 | payment_term_version_id | INTEGER | 使った支払条件の版（partner_payment_term_versions） | 可 | - | FK（複合）→ partner_payment_term_versions |
| 15 | closing_origin | TEXT（列挙） | 締め日の出どころ（支払条件・手入力・上書き） | 不可 | - | 値: term / manual / override |
| 16 | due_origin | TEXT（列挙） | 出金予定日の出どころ（支払条件・手入力・上書き） | 不可 | - | 値: term / manual / override |
| 17 | override_note | TEXT | 条件の日付を上書きした根拠 | 可 | - | CHECK: override_note IS NULL OR length(trim(override_note)) BETWEEN 1 AND 1000 |
| 18 | payment_method | TEXT（列挙） | 支払方法（振込・現金・カード・相殺・その他） | 不可 | - | 値: transfer / cash / card / offset / other |

表の制約:

- 複合の一意: (org_id, invoice_id, version_no)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, payment_term_version_id) → partner_payment_term_versions(org_id, id)
- 複合の参照: (org_id, invoice_id) → expense_invoices(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- CHECK: invoice_on<=closing_on AND closing_on<=due_on
- CHECK: (closing_origin='manual' AND due_origin='manual') OR payment_term_version_id IS NOT NULL
- CHECK: (closing_origin<>'override' AND due_origin<>'override') OR override_note IS NOT NULL
- 索引 expense_invoice_versions_author_idx: (org_id, created_by)
- 索引 expense_invoice_versions_dates_idx: (org_id, closing_on, due_on)
- 索引 expense_invoice_versions_invoice_id_idx: (org_id, invoice_id)
- 索引 expense_invoice_versions_payment_term_version_id_idx: (org_id, payment_term_version_id)
- トリガー expense_invoice_cancel_live: 追加の前
- トリガー expense_invoice_term_scope: 追加の前
- トリガー expense_invoice_versions_no_delete: 削除の前
- トリガー expense_invoice_versions_no_update: 更新の前
- トリガー expense_invoice_versions_sequence: 追加の前

## expense_invoices

**経費の請求書** — 支払先から受け取った請求書・領収書など1通。経費の登録や取込で作り、支払先は書き換えない（日付や番号は expense_invoice_versions に版で持つ）。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | code | TEXT | 請求書の組織内コード（取込では IMP-束-まとまり） | 不可 | - | CHECK: code IS NULL OR length(trim(code)) BETWEEN 1 AND 60 |
| 7 | partner_id | INTEGER | 請求書を出した支払先（partners） | 不可 | - | FK（複合）→ partners |

表の制約:

- 複合の一意: (org_id, code)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, partner_id) → partners(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_invoices_author_idx: (org_id, created_by)
- 索引 expense_invoices_partner_id_idx: (org_id, partner_id)
- トリガー expense_invoices_no_delete: 削除の前
- トリガー expense_invoices_no_update: 更新の前

## expense_line_voids

**経費明細の取消** — 経費明細1件を消さずに無効にした記録。支払済みや精算に使った明細は取り消せず、訂正後の明細があればそれを指す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合）、FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 取り消した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | expense_id | INTEGER | 取り消す経費明細（expenses） | 不可 | - | PK（複合）、FK（複合）→ expenses |
| 6 | voided_on | TEXT | 取消日 | 不可 | - | CHECK: voided_on IS NULL OR (voided_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(voided_on,'+0 days') IS NOT NULL AND date(voided_on,'+0 days')=voided_on) |
| 7 | replacement_expense_id | INTEGER | 訂正後の経費明細（expenses。無いときは空） | 可 | - | FK（複合）→ expenses |

表の制約:

- 複合の主キー: (org_id, expense_id)
- 複合の一意: (org_id, replacement_expense_id)
- 複合の参照: (org_id, replacement_expense_id) → expenses(org_id, id)
- 複合の参照: (org_id, expense_id) → expenses(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- CHECK: replacement_expense_id IS NULL OR replacement_expense_id<>expense_id
- 索引 expense_line_voids_author_idx: (org_id, created_by)
- 索引 expense_line_voids_date_idx: (org_id, voided_on)
- 索引 expense_line_voids_replacement_expense_id_idx: (org_id, replacement_expense_id)
- トリガー expense_line_voids_no_delete: 削除の前
- トリガー expense_line_voids_no_update: 更新の前
- トリガー expense_void_paid: 追加の前
- トリガー expense_void_replacement_scope: 追加の前

## expense_month_closures

**経費の月の締め** — その月の経費の受領が揃ったという締め、または開け直しの記録1件。最新の行が今の状態。会計の締めではない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | month | TEXT | 締めた月（YYYY-MM） | 不可 | - | CHECK: length(month)=7 AND substr(month,5,1)='-' AND ltrim(substr(month,1,4)\|\|substr(month,6,2),'0123456789')='' AND substr(month,6,2) BETWEEN '01' AND '12' |
| 4 | kind | TEXT（列挙） | 締め（close）か開け直し（reopen） | 不可 | - | 値: close / reopen |
| 5 | file_count | INTEGER | 締めた時点の原本と登録済みの明細の数（確かめ用） | 不可 | - | CHECK: typeof(file_count)='integer' AND file_count>=0 |
| 6 | reason | TEXT | 締めた理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 7 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 8 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_month_closures_author_idx: (org_id, created_by)
- 索引 expense_month_closures_month_idx: (org_id, month)
- トリガー expense_month_closures_no_delete: 削除の前
- トリガー expense_month_closures_no_update: 更新の前

## expense_payment_accounting

**出金の源泉と現預金科目** — 出金（expense_payments）1件ごとの、控除した源泉額と出金元の現預金の科目。出金を記録するときに作る（記録済みの出金に後から付ける口もある）。書き換えず、取消のときは符号を反転した行を足す。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合）、FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 記録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | payment_id | INTEGER | 出金（expense_payments）。1出金に1行 | 不可 | - | PK（複合）、FK（複合）→ expense_payments |
| 6 | accounting_version_id | INTEGER | 出金時の明細の会計版（expense_accounting_versions） | 不可 | - | FK（複合）→ expense_accounting_versions |
| 7 | withheld_yen | INTEGER | この出金で控除した源泉額（円。取消の行は符号を反転） | 不可 | - | CHECK: typeof(withheld_yen)='integer' AND withheld_yen BETWEEN -9007199254740991 AND 9007199254740991 |
| 8 | cash_account_class_version_id | INTEGER | 出金元の現預金科目の分類版（gl_account_class_versions。カード・相殺では空のことがある） | 可 | - | FK（複合）→ gl_account_class_versions |

表の制約:

- 複合の主キー: (org_id, payment_id)
- 複合の参照: (org_id, cash_account_class_version_id) → gl_account_class_versions(org_id, id)
- 複合の参照: (org_id, accounting_version_id) → expense_accounting_versions(org_id, id)
- 複合の参照: (org_id, payment_id) → expense_payments(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_payment_accounting_accounting_version_id_idx: (org_id, accounting_version_id)
- 索引 expense_payment_accounting_author_idx: (org_id, created_by)
- 索引 expense_payment_accounting_cash_account_class_version_id_idx: (org_id, cash_account_class_version_id)
- トリガー expense_payment_accounting_no_delete: 削除の前
- トリガー expense_payment_accounting_no_update: 更新の前
- トリガー expense_payment_balance: 追加の前
- トリガー expense_payment_scope: 追加の前

## expense_payment_settlements

**カード・相殺の支払補足** — カード払いか相殺で出金したときの補足（カードの条件版、または相殺の相手の科目・摘要・売上請求書への入金）。出金を記録するときに作り、書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合）、FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 記録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | payment_id | INTEGER | 出金（expense_payments）。1出金に1行 | 不可 | - | PK（複合）、FK（複合）→ expense_payments |
| 6 | card_version_id | INTEGER | カード払いのときのカードの条件版（expense_card_versions） | 可 | - | FK（複合）→ expense_card_versions |
| 7 | counter_account_class_version_id | INTEGER | 相殺した相手の科目の分類版（gl_account_class_versions） | 可 | - | FK（複合）→ gl_account_class_versions |
| 8 | billing_invoice_id | INTEGER | 相殺した売上の請求書（billing_invoices） | 可 | - | FK（複合）→ billing_invoices |
| 9 | billing_receipt_id | INTEGER | 相殺で作った売上の入金（billing_receipts） | 可 | - | FK（複合）→ billing_receipts |
| 10 | counter_description | TEXT | 相殺した相手の債権の摘要 | 可 | - | CHECK: counter_description IS NULL OR length(trim(counter_description)) BETWEEN 1 AND 1000 |

表の制約:

- 複合の主キー: (org_id, payment_id)
- 複合の一意: (org_id, billing_receipt_id)
- 複合の参照: (org_id, billing_receipt_id) → billing_receipts(org_id, id)
- 複合の参照: (org_id, billing_invoice_id) → billing_invoices(org_id, id)
- 複合の参照: (org_id, counter_account_class_version_id) → gl_account_class_versions(org_id, id)
- 複合の参照: (org_id, card_version_id) → expense_card_versions(org_id, id)
- 複合の参照: (org_id, payment_id) → expense_payments(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- CHECK: (card_version_id IS NOT NULL AND counter_account_class_version_id IS NULL AND billing_invoice_id IS NULL AND billing_receipt_id IS NULL) OR (card_version_id IS NULL AND counter_account_class_version_id IS NOT NULL AND counter_description IS NOT NULL AND ((billing_invoice_id IS NULL AND billing_receipt_id IS NULL) OR (billing_invoice_id IS NOT NULL AND billing_receipt_id IS NOT NULL)))
- 索引 expense_payment_settlements_billing_invoice_id_idx: (org_id, billing_invoice_id)
- 索引 expense_payment_settlements_billing_receipt_id_idx: (org_id, billing_receipt_id)
- 索引 expense_payment_settlements_card_version_id_idx: (org_id, card_version_id)
- 索引 expense_payment_settlements_counter_account_class_version_id_idx: (org_id, counter_account_class_version_id)
- 索引 expense_payment_settlements_created_by_idx: (org_id, created_by)
- 索引 expense_payment_settlements_payment_id_idx: (org_id, payment_id)
- トリガー expense_offset_receipt_scope: 追加の前
- トリガー expense_payment_settlements_no_delete: 削除の前
- トリガー expense_payment_settlements_no_update: 更新の前
- トリガー expense_settlement_method: 追加の前

## expense_payments

**経費の出金** — 1行は、経費1件の出金1回（出金日・金額・方法）。出金の合計は経費の税込額まで。取消は負の額の行を取消日に足す。変更・削除はできない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 3 | expense_id | INTEGER | 経費（expenses） | 不可 | - | FK（複合）→ expenses |
| 4 | paid_on | TEXT | 出金日。取消の行は取消日 | 不可 | - | CHECK: paid_on GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' |
| 5 | amount_yen | INTEGER | 出金額（円・税込）。取消の行は負 | 不可 | - | - |
| 6 | method | TEXT（列挙） | 方法（振込・現金・カード・相殺・その他） | 不可 | - | 値: transfer / cash / card / offset / other |
| 7 | note | TEXT | 備考。取消の行は理由 | 可 | - | CHECK: note IS NULL OR length(note)<=500 |
| 8 | reverses_id | INTEGER | 取り消す出金（expense_payments） | 可 | - | FK（複合）→ expense_payments |
| 9 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 10 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, reverses_id) → expense_payments(org_id, id)
- 複合の参照: (org_id, expense_id) → expenses(org_id, id)
- CHECK: (reverses_id IS NULL AND amount_yen>0) OR (reverses_id IS NOT NULL AND reverses_id<>id AND amount_yen<0 AND note IS NOT NULL AND length(trim(note))>0)
- 索引 expense_payments_by_expense: (org_id, expense_id)
- 索引 expense_payments_reversal: (org_id, reverses_id) 一意 WHERE reverses_id IS NOT NULL
- トリガー expense_payments_no_delete: 削除の前
- トリガー expense_payments_no_update: 更新の前
- トリガー expense_payments_reversal_scope: 追加の前

## expense_pending_resolutions

**保留の解消** — 保留1件を経費明細として登録して解消した記録。保留1件につき1回までで、書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | id | INTEGER | 行のID | 不可 | - | PK |
| 3 | pending_id | INTEGER | 解消した保留（expense_pending_rows） | 不可 | - | FK（複合）→ expense_pending_rows |
| 4 | expense_id | INTEGER | 登録した経費明細（expenses） | 不可 | - | FK（複合）→ expenses |
| 5 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 6 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 7 | reason | TEXT | 解消した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, pending_id)
- 複合の一意: (org_id, expense_id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, expense_id) → expenses(org_id, id)
- 複合の参照: (org_id, pending_id) → expense_pending_rows(org_id, id)
- トリガー expense_pending_resolutions_no_delete: 削除の前
- トリガー expense_pending_resolutions_no_update: 更新の前

## expense_pending_rows

**経費の保留** — 金額が未確認などで、まだ経費に登録できない入力を、そのまま保留した1件。空の金額を0円として登録しないために、財務の権限がある利用者が書く。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 保留した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | project_id | INTEGER | 案件（projects） | 不可 | - | FK（複合）→ projects |
| 7 | code | TEXT | 保留の組織内コード | 不可 | - | CHECK: code IS NULL OR length(trim(code)) BETWEEN 1 AND 60 |
| 8 | raw_payload_json | TEXT | 入力したままの値（JSON） | 不可 | - | CHECK: json_valid(raw_payload_json) AND json_type(raw_payload_json)='object' AND length(CAST(raw_payload_json AS BLOB))<=65536 |

表の制約:

- 複合の一意: (org_id, code)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, project_id) → projects(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_pending_rows_author_idx: (org_id, created_by)
- 索引 expense_pending_rows_project_id_idx: (org_id, project_id)
- トリガー expense_pending_rows_no_delete: 削除の前
- トリガー expense_pending_rows_no_update: 更新の前

## expense_refund_receipts

**返金の入金** — 減額の明細について、支払先から返金を受けた1回の記録。全案件の財務の権限がある利用者が書き、取消は expense_refund_receipts_voids に追記する。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 記録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | code | TEXT | 返金の組織内コード | 不可 | - | - |
| 7 | credit_expense_id | INTEGER | 返金のもとの減額明細（expense_credit_links） | 不可 | - | FK（複合）→ expense_credit_links |
| 8 | partner_id | INTEGER | 返金した支払先（partners） | 不可 | - | FK（複合）→ partners |
| 9 | occurred_on | TEXT | 返金を受けた日 | 不可 | - | CHECK: length(occurred_on)=10 AND date(occurred_on,'+0 days') IS NOT NULL AND date(occurred_on,'+0 days')=occurred_on |
| 10 | amount_yen | INTEGER | 返金を受けた額（円） | 不可 | - | CHECK: typeof(amount_yen)='integer' AND amount_yen BETWEEN 1 AND 9007199254740991 |
| 11 | cash_account_class_version_id | INTEGER | 入金先の現預金科目の分類版（gl_account_class_versions） | 不可 | - | FK（複合）→ gl_account_class_versions |

表の制約:

- 複合の一意: (org_id, code)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, cash_account_class_version_id) → gl_account_class_versions(org_id, id)
- 複合の参照: (org_id, partner_id) → partners(org_id, id)
- 複合の参照: (org_id, credit_expense_id) → expense_credit_links(org_id, expense_id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_refund_receipts_cash_account_class_version_id_idx: (org_id, cash_account_class_version_id)
- 索引 expense_refund_receipts_created_by_idx: (org_id, created_by)
- 索引 expense_refund_receipts_credit_expense_id_idx: (org_id, credit_expense_id)
- 索引 expense_refund_receipts_partner_id_idx: (org_id, partner_id)
- トリガー expense_refund_partner: 追加の前
- トリガー expense_refund_receipts_cash: 追加の前
- トリガー expense_refund_receipts_no_delete: 削除の前
- トリガー expense_refund_receipts_no_update: 更新の前

## expense_refund_receipts_voids

**返金入金の取消** — 返金の入金1件を取り消した記録。取消日から効き、元の行は消さず書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合）、FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 取り消した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | record_id | INTEGER | 取り消す返金（expense_refund_receipts） | 不可 | - | PK（複合）、FK（複合）→ expense_refund_receipts |
| 6 | voided_on | TEXT | 取消日（この日から効く。返金日より前は不可） | 不可 | - | CHECK: length(voided_on)=10 AND date(voided_on,'+0 days') IS NOT NULL AND date(voided_on,'+0 days')=voided_on |

表の制約:

- 複合の主キー: (org_id, record_id)
- 複合の参照: (org_id, record_id) → expense_refund_receipts(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_refund_receipts_voids_created_by_idx: (org_id, created_by)
- 索引 expense_refund_receipts_voids_record_id_idx: (org_id, record_id)
- トリガー expense_refund_receipts_voids_date: 追加の前
- トリガー expense_refund_receipts_voids_no_delete: 削除の前
- トリガー expense_refund_receipts_voids_no_update: 更新の前

## expense_source_files

**経費証憑の原本** — 受け取った請求書・領収書や取込ファイルの原本1件。アップロードや取込のときに書き、同じ中身のファイルは二重に登録しない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | file_name | TEXT | 原本のファイル名 | 不可 | - | CHECK: file_name IS NULL OR length(trim(file_name)) BETWEEN 1 AND 240 |
| 7 | media_type | TEXT | ファイルの種類（text/csv など） | 不可 | - | CHECK: media_type IS NULL OR length(trim(media_type)) BETWEEN 1 AND 100 |
| 8 | byte_length | INTEGER | 原本の大きさ（バイト） | 不可 | - | CHECK: byte_length>0 |
| 9 | raw_sha256 | TEXT | 原本の照合値（SHA-256。同じ原本の二重登録を防ぐ） | 不可 | - | CHECK: length(raw_sha256)=64 AND raw_sha256 NOT GLOB '*[^a-f0-9]*' |
| 10 | original_base64 | TEXT | 原本の中身（base64 の文字） | 不可 | - | - |

表の制約:

- 複合の一意: (org_id, raw_sha256)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_source_files_author_idx: (org_id, created_by)
- 索引 expense_source_files_created_idx: (org_id, created_at)
- トリガー expense_source_files_no_delete: 削除の前
- トリガー expense_source_files_no_update: 更新の前

## expense_tax_categories

**経費の税区分** — 経費の税区分を見分ける組織内のコード1件。管理者が会計設定で初めて作るときに書き、書き換えない（中身は expense_tax_category_versions）。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | code | TEXT | 税区分の組織内コード | 不可 | - | CHECK: code IS NULL OR length(trim(code)) BETWEEN 1 AND 60 |

表の制約:

- 複合の一意: (org_id, code)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_tax_categories_author_idx: (org_id, created_by)
- トリガー expense_tax_categories_no_delete: 削除の前
- トリガー expense_tax_categories_no_update: 更新の前

## expense_tax_category_versions

**経費の税区分（版）** — 税区分ごとの課税の種類・税率・端数処理の版。管理者が経費の会計設定で積み、書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | この版を登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | tax_category_id | INTEGER | 税区分（expense_tax_categories） | 不可 | - | FK（複合）→ expense_tax_categories |
| 7 | version_no | INTEGER | 税区分ごとの版の連番 | 不可 | - | CHECK: version_no>0 |
| 8 | active | INTEGER（真偽 0/1） | 1＝有効、0＝使うのをやめた版 | 不可 | - | - |
| 9 | name | TEXT | 税区分の名前 | 不可 | - | CHECK: name IS NULL OR length(trim(name)) BETWEEN 1 AND 100 |
| 10 | tax_kind | TEXT（列挙） | 課税の種類（課税・非課税・不課税・対象外） | 不可 | - | 値: taxable / exempt / non_taxable / out_of_scope |
| 11 | rate_bps | INTEGER | 税率（1万分率の整数。1000＝10%、800＝8%。課税のときだけ） | 可 | - | - |
| 12 | rounding | TEXT（列挙） | 税額の端数処理（切り捨て・四捨五入・切り上げ） | 不可 | - | 値: floor / nearest / ceil |

表の制約:

- 複合の一意: (org_id, tax_category_id, version_no)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, tax_category_id) → expense_tax_categories(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- CHECK: (tax_kind='taxable' AND rate_bps IS NOT NULL AND rate_bps IN (800,1000)) OR (tax_kind<>'taxable' AND rate_bps IS NULL)
- 索引 expense_tax_category_versions_author_idx: (org_id, created_by)
- 索引 expense_tax_category_versions_tax_category_id_idx: (org_id, tax_category_id)
- トリガー expense_tax_category_versions_no_delete: 削除の前
- トリガー expense_tax_category_versions_no_update: 更新の前
- トリガー expense_tax_category_versions_sequence: 追加の前

## expense_withholding_allocations

**源泉納付の対象月の内訳** — 源泉の納付1回を、対象の支払月ごとに割り当てた内訳。納付を記録するときに未納付の月へ自動で作り、書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 納付を記録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | remittance_id | INTEGER | 源泉の納付（expense_withholding_remittances） | 不可 | - | FK（複合）→ expense_withholding_remittances |
| 7 | payment_month | TEXT | 充てた支払月（YYYY-MM） | 不可 | - | - |
| 8 | amount_yen | INTEGER | その月に充てた納付額（円） | 不可 | - | CHECK: typeof(amount_yen)='integer' AND amount_yen BETWEEN 1 AND 9007199254740991 |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, remittance_id, payment_month)
- 複合の参照: (org_id, remittance_id) → expense_withholding_remittances(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_withholding_allocations_created_by_idx: (org_id, created_by)
- 索引 expense_withholding_allocations_remittance_id_idx: (org_id, remittance_id)
- トリガー expense_remittance_month_scope: 追加の前
- トリガー expense_withholding_allocations_no_delete: 削除の前
- トリガー expense_withholding_allocations_no_update: 更新の前

## expense_withholding_categories

**源泉区分** — 源泉区分を見分ける組織内のコード1件。管理者が会計設定で初めて作るときに書き、書き換えない（中身は expense_withholding_category_versions）。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | code | TEXT | 源泉区分の組織内コード | 不可 | - | CHECK: code IS NULL OR length(trim(code)) BETWEEN 1 AND 60 |

表の制約:

- 複合の一意: (org_id, code)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_withholding_categories_author_idx: (org_id, created_by)
- トリガー expense_withholding_categories_no_delete: 削除の前
- トリガー expense_withholding_categories_no_update: 更新の前

## expense_withholding_category_versions

**源泉区分（版）** — 源泉区分ごとに、源泉の対象外か、根拠を確かめた手入力の控除かを決めた版。管理者が経費の会計設定で積み、税法による自動の判定はしない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | この版を登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | withholding_category_id | INTEGER | 源泉区分（expense_withholding_categories） | 不可 | - | FK（複合）→ expense_withholding_categories |
| 7 | version_no | INTEGER | 源泉区分ごとの版の連番 | 不可 | - | CHECK: version_no>0 |
| 8 | active | INTEGER（真偽 0/1） | 1＝有効、0＝使うのをやめた版 | 不可 | - | - |
| 9 | name | TEXT | 源泉区分の名前 | 不可 | - | CHECK: name IS NULL OR length(trim(name)) BETWEEN 1 AND 100 |
| 10 | treatment | TEXT（列挙） | 源泉の扱い（対象外か、根拠を確かめた手入力の控除か） | 不可 | - | 値: not_applicable / manual_confirmed |
| 11 | basis | TEXT | 扱いを決めた根拠 | 不可 | - | CHECK: basis IS NULL OR length(trim(basis)) BETWEEN 1 AND 1000 |

表の制約:

- 複合の一意: (org_id, withholding_category_id, version_no)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, withholding_category_id) → expense_withholding_categories(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_withholding_category_versions_author_idx: (org_id, created_by)
- 索引 expense_withholding_category_versions_withholding_category_id_idx: (org_id, withholding_category_id)
- トリガー expense_withholding_category_versions_no_delete: 削除の前
- トリガー expense_withholding_category_versions_no_update: 更新の前
- トリガー expense_withholding_category_versions_sequence: 追加の前

## expense_withholding_remittances

**源泉の納付** — 預かった源泉を納めた1回の記録（納付日・額・対象の支払月・口座の科目）。全案件の財務の権限がある利用者が書き、取消は expense_withholding_remittances_voids に追記する。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 記録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | code | TEXT | 納付の組織内コード | 不可 | - | - |
| 7 | occurred_on | TEXT | 納付した日 | 不可 | - | CHECK: length(occurred_on)=10 AND date(occurred_on,'+0 days') IS NOT NULL AND date(occurred_on,'+0 days')=occurred_on |
| 8 | amount_yen | INTEGER | 納付した額（円） | 不可 | - | CHECK: typeof(amount_yen)='integer' AND amount_yen BETWEEN 1 AND 9007199254740991 |
| 9 | month_from | TEXT | 対象の支払月の始め（YYYY-MM） | 不可 | - | - |
| 10 | month_to | TEXT | 対象の支払月の終わり（YYYY-MM） | 不可 | - | - |
| 11 | cash_account_class_version_id | INTEGER | 納付元の現預金科目の分類版（gl_account_class_versions） | 不可 | - | FK（複合）→ gl_account_class_versions |

表の制約:

- 複合の一意: (org_id, code)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, cash_account_class_version_id) → gl_account_class_versions(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- CHECK: month_from<=month_to AND length(month_from)=7 AND length(month_to)=7
- 索引 expense_withholding_remittances_cash_account_class_version_id_idx: (org_id, cash_account_class_version_id)
- 索引 expense_withholding_remittances_created_by_idx: (org_id, created_by)
- トリガー expense_withholding_remittances_cash: 追加の前
- トリガー expense_withholding_remittances_no_delete: 削除の前
- トリガー expense_withholding_remittances_no_update: 更新の前

## expense_withholding_remittances_voids

**源泉納付の取消** — 源泉の納付1件を取り消した記録。取消日から効き、元の行は消さず書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合）、FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | 取り消した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | record_id | INTEGER | 取り消す納付（expense_withholding_remittances） | 不可 | - | PK（複合）、FK（複合）→ expense_withholding_remittances |
| 6 | voided_on | TEXT | 取消日（この日から効く。納付日より前は不可） | 不可 | - | CHECK: length(voided_on)=10 AND date(voided_on,'+0 days') IS NOT NULL AND date(voided_on,'+0 days')=voided_on |

表の制約:

- 複合の主キー: (org_id, record_id)
- 複合の参照: (org_id, record_id) → expense_withholding_remittances(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 expense_withholding_remittances_voids_created_by_idx: (org_id, created_by)
- 索引 expense_withholding_remittances_voids_record_id_idx: (org_id, record_id)
- トリガー expense_withholding_remittances_voids_date: 追加の前
- トリガー expense_withholding_remittances_voids_no_delete: 削除の前
- トリガー expense_withholding_remittances_voids_no_update: 更新の前

## expenses

**経費** — 案件や作品にかかった経費1件（予算と実績）。経費の入力（請求書つき）や経費集計シートの取込で作る。請求書につながった行（expense_details がある行）は書き換えも削除もできず、取消と新しい経費で直す。請求書につながっていない整備前の行だけ、版を確かめて書き換える

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | project_id | INTEGER | 案件（projects） | 不可 | - | FK（複合）→ works、FK（複合）→ projects |
| 4 | work_id | INTEGER | 作品（works）。空なら案件共通の経費 | 可 | - | FK（複合）→ works |
| 5 | partner_id | INTEGER | 取引先（partners） | 可 | - | FK（複合）→ partners |
| 6 | incurred_on | TEXT | 発生日 | 不可 | - | - |
| 7 | accounting_month | TEXT（年月 YYYY-MM） | 計上月（YYYY-MM） | 不可 | - | - |
| 8 | category | TEXT | 費目（自由記述。例: 制作費・宣伝費） | 不可 | - | - |
| 9 | description | TEXT | 経費の内容 | 不可 | - | - |
| 10 | budget_yen | INTEGER | 予算（円・税抜）。税抜の実績と比べる | 可 | - | CHECK: budget_yen IS NULL OR budget_yen>=0 |
| 11 | actual_ex_tax | INTEGER | 実績の税抜額（円）。マイナスも入る | 不可 | - | - |
| 12 | tax_amount | INTEGER | 税額（円） | 不可 | - | - |
| 13 | actual_inc_tax | INTEGER | 実績の税込額（円）。税抜額＋税額 | 不可 | - | - |
| 14 | version | INTEGER | 行の版。更新のたびに1つ進み、同時の更新を見つける | 不可 | 1 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (org_id, partner_id) → partners(org_id, id)
- 複合の参照: (org_id, project_id, work_id) → works(org_id, project_id, id)
- 複合の参照: (org_id, project_id) → projects(org_id, id)
- CHECK: actual_inc_tax=actual_ex_tax+tax_amount
- トリガー expenses_req6_no_delete: 削除の前
- トリガー expenses_req6_no_update: 更新の前

## gl_account_class_versions

**勘定科目の分類（版）** — 勘定科目（gl_accounts）ごとの、残高の借貸・流動か固定か・支払や消込での役割の版。管理者が経費の会計設定（初期の採用を含む）で積み、書き換えない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | この版を登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | account_id | INTEGER | 分類する勘定科目（gl_accounts） | 不可 | - | FK（複合）→ gl_accounts |
| 7 | version_no | INTEGER | 科目ごとの版の連番（1から順に積む） | 不可 | - | CHECK: version_no>0 |
| 8 | active | INTEGER（真偽 0/1） | 1＝有効、0＝使うのをやめた版 | 不可 | - | - |
| 9 | normal_side | TEXT（列挙） | 残高が通常立つ側（debit＝借方、credit＝貸方） | 不可 | - | 値: debit / credit |
| 10 | balance_class | TEXT（列挙） | none＝損益の科目、current＝流動、noncurrent＝固定 | 不可 | - | 値: none / current / noncurrent |
| 11 | settlement_role | TEXT（列挙） | 支払・消込での役割（cash＝現預金、payable＝未払金など） | 可 | - | 値: cash / payable / card_payable / receivable / refund_receivable / prepaid / input_tax / output_tax / withholding / wip |

表の制約:

- 複合の一意: (org_id, account_id, version_no)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, account_id) → gl_accounts(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 索引 gl_account_class_versions_account_id_idx: (org_id, account_id)
- 索引 gl_account_class_versions_author_idx: (org_id, created_by)
- トリガー expense_class_scope: 追加の前
- トリガー gl_account_class_versions_no_delete: 削除の前
- トリガー gl_account_class_versions_no_update: 更新の前
- トリガー gl_account_class_versions_sequence: 追加の前

## line_ledger_versions

**現場制作費台帳の保存版** — 案件ごとに、承認予算と発注・請求・実出金の入力明細を保存する。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織 | 不可 | - | PK（複合）、FK → organizations.id |
| 2 | project_id | INTEGER | 案件 | 不可 | - | PK（複合）、FK（複合）→ projects、FK → projects.id |
| 3 | version_no | INTEGER | 保存版の番号 | 不可 | - | PK（複合）、CHECK: version_no > 0 |
| 4 | ledger_json | TEXT | 制作費条件と管理Noで結ぶ明細 | 不可 | - | - |
| 5 | created_by | INTEGER | 登録した利用者 | 不可 | - | FK（複合）→ memberships |

表の制約:

- 複合の主キー: (org_id, project_id, version_no)
- 複合の参照: (org_id, project_id) → projects(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- トリガー line_ledger_versions_no_delete: 削除の前
- トリガー line_ledger_versions_no_update: 更新の前
- トリガー line_ledger_versions_sequence: 追加の前

## partner_payment_term_versions

**取引先の支払条件（版）** — 支払先ごとの締め・支払日・支払方法の版。管理者が経費の会計設定で積み、請求書の日付を計算するときに適用開始日で選ぶ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 2 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 3 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 4 | reason | TEXT | この版を登録した理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | id | INTEGER | 行のID | 不可 | - | PK |
| 6 | partner_id | INTEGER | 支払先の取引先（partners） | 不可 | - | FK（複合）→ partners |
| 7 | version_no | INTEGER | 取引先ごとの版の連番 | 不可 | - | CHECK: version_no>0 |
| 8 | active | INTEGER（真偽 0/1） | 1＝有効、0＝使うのをやめた版 | 不可 | - | - |
| 9 | effective_from | TEXT | この条件を使い始める日 | 不可 | - | CHECK: effective_from IS NULL OR (effective_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(effective_from,'+0 days') IS NOT NULL AND date(effective_from,'+0 days')=effective_from) |
| 10 | closing_rule | TEXT（列挙） | 締めの決め方（day＝指定日、month_end＝月末） | 不可 | - | 値: day / month_end |
| 11 | closing_day | INTEGER | 締めの日（1〜31。月末のときは空） | 可 | - | CHECK: closing_day IS NULL OR typeof(closing_day)='integer' |
| 12 | payment_month_offset | INTEGER | 締めから支払までの月数（0〜24） | 不可 | - | CHECK: typeof(payment_month_offset)='integer' AND payment_month_offset BETWEEN 0 AND 24 |
| 13 | payment_rule | TEXT（列挙） | 支払日の決め方（day＝指定日、month_end＝月末） | 不可 | - | 値: day / month_end |
| 14 | payment_day | INTEGER | 支払の日（1〜31。月末のときは空） | 可 | - | CHECK: payment_day IS NULL OR typeof(payment_day)='integer' |
| 15 | payment_method | TEXT（列挙） | 支払方法（振込・現金・カード・相殺・その他） | 不可 | - | 値: transfer / cash / card / offset / other |

表の制約:

- 複合の一意: (org_id, partner_id, version_no)
- 複合の一意: (org_id, id)
- 複合の参照: (org_id, partner_id) → partners(org_id, id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- CHECK: (closing_rule='day' AND closing_day IS NOT NULL AND closing_day BETWEEN 1 AND 31) OR (closing_rule='month_end' AND closing_day IS NULL)
- CHECK: (payment_rule='day' AND payment_day IS NOT NULL AND payment_day BETWEEN 1 AND 31) OR (payment_rule='month_end' AND payment_day IS NULL)
- 索引 partner_payment_term_versions_author_idx: (org_id, created_by)
- 索引 partner_payment_term_versions_effective_idx: (org_id, partner_id, effective_from, version_no)
- 索引 partner_payment_term_versions_partner_id_idx: (org_id, partner_id)
- トリガー partner_payment_term_versions_no_delete: 削除の前
- トリガー partner_payment_term_versions_no_update: 更新の前
- トリガー partner_payment_term_versions_sequence: 追加の前

## production_actual_line_checks

**制作の実費の行の確認** — 実費の行を人が確かめた記録（追記だけ。1行に1回まで。取消した行は確かめない）。この行の無い実費の行が「未確認」

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（行と同じ） | 不可 | - | FK（複合）→ production_actual_lines |
| 3 | line_id | INTEGER | 確かめた行（production_actual_lines） | 不可 | - | PK（複合）、FK（複合）→ production_actual_lines |
| 4 | checked_by | INTEGER | 確かめた人（users） | 不可 | - | FK（複合）→ memberships |
| 5 | checked_at | TEXT | 確かめた日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, line_id)
- 複合の参照: (org_id, checked_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, line_id) → production_actual_lines(org_id, work_id, id)
- 索引 production_actual_line_checks_author_idx: (org_id, checked_by)
- 索引 production_actual_line_checks_work_idx: (org_id, work_id, line_id)
- トリガー production_actual_line_checks_close_mark: 追加の後
- トリガー production_actual_line_checks_live: 追加の前
- トリガー production_actual_line_checks_no_delete: 削除の前
- トリガー production_actual_line_checks_no_update: 更新の前

## production_actual_line_voids

**制作の実費の行の取消** — 実費の行の取消（追記だけ。1行に1回まで。理由が必須）。置き換えの行（同じ作品の行）を指せる。取消した行は合計から外れ、置き換えの行が入る

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（行と同じ） | 不可 | - | FK（複合）→ production_actual_lines、FK（複合）→ production_actual_lines |
| 3 | line_id | INTEGER | 取り消した行（production_actual_lines） | 不可 | - | PK（複合）、FK（複合）→ production_actual_lines |
| 4 | reason | TEXT | 取消の理由 | 不可 | - | CHECK: length(trim(reason)) BETWEEN 1 AND 1000 |
| 5 | replacement_line_id | INTEGER | 置き換えの行（production_actual_lines。同じ作品の行。取消した行は指せない） | 可 | - | FK（複合）→ production_actual_lines |
| 6 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 7 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, line_id)
- 複合の一意: (org_id, replacement_line_id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, replacement_line_id) → production_actual_lines(org_id, work_id, id)
- 複合の参照: (org_id, work_id, line_id) → production_actual_lines(org_id, work_id, id)
- CHECK: replacement_line_id IS NULL OR replacement_line_id<>line_id
- 索引 production_actual_line_voids_author_idx: (org_id, created_by)
- 索引 production_actual_line_voids_replacement_idx: (org_id, work_id, replacement_line_id)
- 索引 production_actual_line_voids_work_idx: (org_id, work_id, line_id)
- トリガー production_actual_line_voids_close_mark: 追加の後
- トリガー production_actual_line_voids_live_replacement: 追加の前
- トリガー production_actual_line_voids_no_delete: 削除の前
- トリガー production_actual_line_voids_no_update: 更新の前

## production_actual_lines

**制作の実費の行** — 制作チームが記録する、作品で実際にかかった費用の1行1件（追記だけ。変更・削除は DB が断る。直すときは取消の行と置き換えの行）。費目は予算書の大分類 A〜K。税込は必須で、税抜と税額は分かるときだけ2つそろえて持ち、税込＝税抜＋税額（分からなければ2つとも空で「不明」）。未確認の印は持たず、確認の行が無いことから導く。AI が入れた行は読みの記録を持つ

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | project_id | INTEGER | 案件（作品の案件） | 不可 | - | FK（複合）→ works |
| 4 | work_id | INTEGER | 作品（works） | 不可 | - | FK（複合）→ shooting_days、FK（複合）→ works |
| 5 | entry_key | TEXT | 取り込みの鍵（組織で一意。同じ取り込みを2回入れない。送られなければ受け口が作る） | 不可 | - | CHECK: length(entry_key) BETWEEN 1 AND 100 AND ltrim(entry_key,'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.:')='' |
| 6 | spent_on | TEXT | 支払った日（YYYY-MM-DD） | 不可 | - | CHECK: length(spent_on)=10 AND substr(spent_on,5,1)='-' AND substr(spent_on,8,1)='-' AND ltrim(substr(spent_on,1,4)\|\|substr(spent_on,6,2)\|\|substr(spent_on,9,2),'0123456789')='' AND substr(spent_on,6,2) BETWEEN '01' AND '12' AND substr(spent_on,9,2) BETWEEN '01' AND '31' |
| 7 | category_code | TEXT（列挙） | 費目（予算書の大分類 A〜K のコード） | 不可 | - | 値: A / B / C / D / E / F / G / H / I / J / K |
| 8 | payee_partner_id | INTEGER | 支払先の取引先（partners。任意） | 可 | - | FK（複合）→ partners |
| 9 | payee_name | TEXT | 領収書に書いてあった支払先の名前 | 不可 | - | CHECK: length(trim(payee_name)) BETWEEN 1 AND 200 |
| 10 | description | TEXT | 内容（任意） | 可 | - | CHECK: description IS NULL OR length(trim(description)) BETWEEN 1 AND 500 |
| 11 | inc_tax_yen | INTEGER | 税込（整数円。必須。0円の行は持たない） | 不可 | - | CHECK: typeof(inc_tax_yen)='integer' AND inc_tax_yen BETWEEN -1000000000000 AND 1000000000000 AND inc_tax_yen<>0 |
| 12 | ex_tax_yen | INTEGER | 税抜（整数円。分かるときだけ。空は不明） | 可 | - | CHECK: ex_tax_yen IS NULL OR (typeof(ex_tax_yen)='integer' AND ex_tax_yen BETWEEN -1000000000000 AND 1000000000000) |
| 13 | tax_yen | INTEGER | 税額（整数円。税抜と2つそろえて持つ） | 可 | - | CHECK: tax_yen IS NULL OR (typeof(tax_yen)='integer' AND tax_yen BETWEEN -1000000000000 AND 1000000000000) |
| 14 | source_document_id | INTEGER | 証憑の原本（source_documents。任意） | 可 | - | FK（複合）→ source_documents |
| 15 | shooting_day_id | INTEGER | 撮影日（shooting_days。同じ作品の撮影日だけ。任意） | 可 | - | FK（複合）→ shooting_days |
| 16 | entry_method | TEXT（列挙） | 入れ方（human 人・ai AI） | 不可 | - | 値: human / ai |
| 17 | ai_read_json | TEXT | AI の読みの記録（JSON。model 読んだモデルの名前・readFields 読んだ欄・unreadFields 読めなかった欄。原本の中身や本文は持たない。AI の行だけ） | 可 | - | CHECK: ai_read_json IS NULL OR (length(ai_read_json) BETWEEN 2 AND 2000 AND json_valid(ai_read_json) AND json_type(ai_read_json)='object' AND json_extract(ai_read_json,'$.model') IS NOT NULL) |
| 18 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 19 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, work_id, id)
- 複合の一意: (org_id, entry_key)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, work_id, shooting_day_id) → shooting_days(org_id, work_id, id)
- 複合の参照: (org_id, source_document_id) → source_documents(org_id, id)
- 複合の参照: (org_id, payee_partner_id) → partners(org_id, id)
- 複合の参照: (org_id, project_id, work_id) → works(org_id, project_id, id)
- CHECK: (ex_tax_yen IS NULL AND tax_yen IS NULL) OR (ex_tax_yen IS NOT NULL AND tax_yen IS NOT NULL AND ex_tax_yen+tax_yen=inc_tax_yen AND ((inc_tax_yen>0 AND ex_tax_yen>0 AND tax_yen>=0) OR (inc_tax_yen<0 AND ex_tax_yen<0 AND tax_yen<=0)))
- CHECK: (entry_method='ai' AND ai_read_json IS NOT NULL) OR (entry_method='human' AND ai_read_json IS NULL)
- 索引 production_actual_lines_author_idx: (org_id, created_by)
- 索引 production_actual_lines_day_idx: (org_id, work_id, shooting_day_id)
- 索引 production_actual_lines_document_idx: (org_id, source_document_id)
- 索引 production_actual_lines_partner_idx: (org_id, payee_partner_id)
- 索引 production_actual_lines_work_idx: (org_id, work_id, spent_on)
- トリガー production_actual_lines_close_mark: 追加の後
- トリガー production_actual_lines_no_delete: 削除の前
- トリガー production_actual_lines_no_update: 更新の前

## production_cost_versions

**制作費の版** — 成功報酬の線（閾値）にする制作費の版（追記だけ。変更・削除・同じ番号の入れ直しは DB が断る）。作品ごとの連番で、最新の version_no の版がその時点の制作費。額は税抜の整数円で、版の無い作品は「制作費の版なし」（0円で埋めない）。根拠は3種類: 出資額から作る最初の版（作品の費用の最新の版の確定した自社の出資額か、委員会の契約の最新の条件版の出資額の合計をトリガーが照らす。委員会は税の区分が不明）、出資の記録が無い作品の最初の版を契約書から手で入れる版（契約書の参照・締結日・相手・額が必須。税込の契約は税抜に戻した額と戻し方）、追加の契約で委員会・自社の払う額が増えたときの追加の版（前の版の額＋追加額。負担の種別は出資者の追加出資か借入）。内訳（制作費・P&A）は2つの和が版の額

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | work_id | INTEGER | 作品（works） | 不可 | - | PK（複合）、FK（複合）→ work_finance_versions、FK（複合）→ works |
| 3 | version_no | INTEGER | 作品ごとの版の連番（1から） | 不可 | - | PK（複合）、CHECK: typeof(version_no)='integer' AND version_no>0 |
| 4 | source_kind | TEXT（列挙） | 根拠の種類（investment 出資額から・contract 契約書から手入力・additional_contract 追加の契約） | 不可 | - | 値: investment / contract / additional_contract |
| 5 | amount_yen | INTEGER | 制作費（税抜の整数円。1円〜1兆円。成功報酬の線の元の額） | 不可 | - | CHECK: typeof(amount_yen)='integer' AND amount_yen BETWEEN 1 AND 1000000000000 |
| 6 | tax_basis | TEXT（列挙） | 版の額の税の区分（ex_tax 税抜・unknown 不明。不明は委員会の条件版から作った版で、成功報酬の判定は保留） | 不可 | - | 値: ex_tax / unknown |
| 7 | production_part_yen | INTEGER | 内訳の制作費（出資が P&A を含む作品だけ。P&A と2つで和が版の額） | 可 | - | CHECK: production_part_yen IS NULL OR (typeof(production_part_yen)='integer' AND production_part_yen BETWEEN 0 AND 1000000000000) |
| 8 | pa_part_yen | INTEGER | 内訳の P&A（出資が P&A を含む作品だけ） | 可 | - | CHECK: pa_part_yen IS NULL OR (typeof(pa_part_yen)='integer' AND pa_part_yen BETWEEN 0 AND 1000000000000) |
| 9 | work_finance_revision | INTEGER | 参照した作品の費用の版（work_finance_versions。自社の出資額から作った版だけ） | 可 | - | FK（複合）→ work_finance_versions |
| 10 | committee_term_version_id | INTEGER | 参照した委員会の条件版（committee_term_versions。委員会の出資額から作った版だけ） | 可 | - | FK（複合）→ committee_term_versions |
| 11 | contract_reference | TEXT | 契約書の参照（契約書から手入力した版と追加の版） | 可 | - | CHECK: contract_reference IS NULL OR length(trim(contract_reference)) BETWEEN 1 AND 500 |
| 12 | contract_signed_on | TEXT | 契約の締結日（YYYY-MM-DD） | 可 | - | CHECK: contract_signed_on IS NULL OR (length(contract_signed_on)=10 AND substr(contract_signed_on,5,1)='-' AND substr(contract_signed_on,8,1)='-' AND ltrim(substr(contract_signed_on,1,4)\|\|substr(contract_signed_on,6,2)\|\|substr(contract_signed_on,9,2),'0123456789')='' AND substr(contract_signed_on,6,2) BETWEEN '01' AND '12' AND substr(contract_signed_on,9,2) BETWEEN '01' AND '31') |
| 13 | counterparty_partner_id | INTEGER | 契約の相手（partners） | 可 | - | FK（複合）→ partners |
| 14 | contract_amount_yen | INTEGER | 契約書に書かれた額（税込のこともある。追加の版は追加の契約の額） | 可 | - | CHECK: contract_amount_yen IS NULL OR (typeof(contract_amount_yen)='integer' AND contract_amount_yen BETWEEN 1 AND 1000000000000) |
| 15 | contract_tax_basis | TEXT（列挙） | 契約書の額の税の区分（ex_tax 税抜・inc_tax 税込） | 可 | - | 値: ex_tax / inc_tax |
| 16 | tax_conversion | TEXT | 税込の契約を税抜に戻した戻し方 | 可 | - | CHECK: tax_conversion IS NULL OR length(trim(tax_conversion)) BETWEEN 1 AND 500 |
| 17 | added_yen | INTEGER | 追加の版で足した額（税抜。前の版の額＋この額が版の額） | 可 | - | CHECK: added_yen IS NULL OR (typeof(added_yen)='integer' AND added_yen BETWEEN 1 AND 1000000000000) |
| 18 | burden_type | TEXT（列挙） | 追加の契約の負担の種別（investor_additional 出資者の追加出資・borrowing 借入。制作会社の負担では版を足さない） | 可 | - | 値: investor_additional / borrowing |
| 19 | note | TEXT | メモ（出資額から作った版は会計の専門家の確認の前の仮置きを残す） | 可 | - | CHECK: note IS NULL OR length(trim(note)) BETWEEN 1 AND 1000 |
| 20 | created_by | INTEGER | 記録した利用者（memberships） | 不可 | - | FK（複合）→ memberships |
| 21 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, work_id, version_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, counterparty_partner_id) → partners(org_id, id)
- 複合の参照: (org_id, committee_term_version_id) → committee_term_versions(org_id, id)
- 複合の参照: (org_id, work_id, work_finance_revision) → work_finance_versions(org_id, work_id, revision)
- 複合の参照: (org_id, work_id) → works(org_id, id)
- CHECK: (production_part_yen IS NULL AND pa_part_yen IS NULL) OR (production_part_yen IS NOT NULL AND pa_part_yen IS NOT NULL AND production_part_yen+pa_part_yen=amount_yen)
- CHECK: (contract_tax_basis IS NULL AND tax_conversion IS NULL) OR (contract_tax_basis='ex_tax' AND tax_conversion IS NULL) OR (contract_tax_basis='inc_tax' AND tax_conversion IS NOT NULL)
- CHECK: (source_kind='investment' AND version_no=1 AND ((work_finance_revision IS NOT NULL AND committee_term_version_id IS NULL) OR (work_finance_revision IS NULL AND committee_term_version_id IS NOT NULL)) AND contract_reference IS NULL AND contract_signed_on IS NULL AND counterparty_partner_id IS NULL AND contract_amount_yen IS NULL AND contract_tax_basis IS NULL AND added_yen IS NULL AND burden_type IS NULL) OR (source_kind='contract' AND version_no=1 AND tax_basis='ex_tax' AND work_finance_revision IS NULL AND committee_term_version_id IS NULL AND contract_reference IS NOT NULL AND contract_signed_on IS NOT NULL AND counterparty_partner_id IS NOT NULL AND contract_amount_yen IS NOT NULL AND contract_tax_basis IS NOT NULL AND added_yen IS NULL AND burden_type IS NULL AND ((contract_tax_basis='ex_tax' AND amount_yen=contract_amount_yen) OR (contract_tax_basis='inc_tax' AND amount_yen<=contract_amount_yen))) OR (source_kind='additional_contract' AND version_no>1 AND work_finance_revision IS NULL AND committee_term_version_id IS NULL AND contract_reference IS NOT NULL AND contract_signed_on IS NOT NULL AND counterparty_partner_id IS NOT NULL AND contract_amount_yen IS NOT NULL AND contract_tax_basis IS NOT NULL AND added_yen IS NOT NULL AND burden_type IS NOT NULL AND ((contract_tax_basis='ex_tax' AND added_yen=contract_amount_yen) OR (contract_tax_basis='inc_tax' AND added_yen<=contract_amount_yen)))
- トリガー production_cost_versions_additional_amount: 追加の前
- トリガー production_cost_versions_committee_investment: 追加の前
- トリガー production_cost_versions_no_delete: 削除の前
- トリガー production_cost_versions_no_update: 更新の前
- トリガー production_cost_versions_own_investment: 追加の前
- トリガー production_cost_versions_sequence: 追加の前

## remainder_close_marks

**締めの止め（案件ごと）** — 締めの材料（実費の行・取消・確認、条件の版、受託制作の契約の版、予算書の確定、締め）が書かれるたびに1つ進む、案件ごとの止めの行。締めの受け口は読む前にこの値を読み、締めの batch の最初で進めてから読んだ値の次かを確かめる（PostgreSQL では行のロックで材料の書き込みと締めを直列にする）。業務の値は持たない。進める以外の変更と削除は断る

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | project_id | INTEGER | 案件（projects） | 不可 | - | PK（複合）、FK（複合）→ projects |
| 3 | change_count | INTEGER | 締めの材料が書かれた回数（0から。1ずつ進む） | 不可 | - | CHECK: typeof(change_count)='integer' AND change_count>=0 |

表の制約:

- 複合の主キー: (org_id, project_id)
- 複合の参照: (org_id, project_id) → projects(org_id, id)
- トリガー remainder_close_marks_no_delete: 削除の前
- トリガー remainder_close_marks_step: 更新の前

## remainder_closing_lines

**締めの記録の行** — 締めの記録の行（追記だけ）。残金のときは行き先（company 会社・person 個人・pool プール）、超過のときは負担（company 会社・person 個人・client 発注元）の行ごとの額。最後の行で、行の和が残金（超過は超過の額）と、会社の行の和が会社の分と一致しなければ断る

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | project_id | INTEGER | 案件 | 不可 | - | PK（複合）、FK（複合）→ remainder_closings |
| 3 | closing_no | INTEGER | 締めの番号 | 不可 | - | PK（複合）、FK（複合）→ remainder_closings |
| 4 | seq | INTEGER | 行の連番（1から） | 不可 | - | PK（複合）、CHECK: typeof(seq)='integer' AND seq>0 |
| 5 | kind | TEXT（列挙） | company・person・pool・client | 不可 | - | 値: company / person / pool / client |
| 6 | destination_seq | INTEGER | 条件の版の行き先の行の連番（行き先の行と、残金と同じ割合の負担） | 可 | - | CHECK: destination_seq IS NULL OR (typeof(destination_seq)='integer' AND destination_seq>0) |
| 7 | party_seq | INTEGER | 条件の版の受け取り手の行の連番（個人の行と、受け取り手ごとの負担） | 可 | - | CHECK: party_seq IS NULL OR (typeof(party_seq)='integer' AND party_seq>0) |
| 8 | partner_id | INTEGER | 受け取り手の取引先（partners。個人の行だけ） | 可 | - | FK（複合）→ partners |
| 9 | role | TEXT（列挙） | 受け取り手の役（条件の版の時点） | 可 | - | 値: production_company / production_producer / line_producer / producer |
| 10 | legal_form | TEXT（列挙） | 受け取り手の法人か個人か（条件の版の時点） | 可 | - | 値: corporation / individual / unverified |
| 11 | share_bps | INTEGER | 割合（bp）。額の行は NULL | 可 | - | CHECK: share_bps IS NULL OR (typeof(share_bps)='integer' AND share_bps BETWEEN 0 AND 10000) |
| 12 | amount_yen | INTEGER | 額で入れた行の額。割合の行は NULL | 可 | - | CHECK: amount_yen IS NULL OR (typeof(amount_yen)='integer' AND amount_yen BETWEEN 1 AND 1000000000000) |
| 13 | pool_holding | TEXT（列挙） | プールの持ち方（プールの行だけ。必ず入る） | 可 | - | 値: keep_in_company / carry_over |
| 14 | pool_target | TEXT（列挙） | プールの送り先（work・undecided。プールの行だけ。必ず入る） | 可 | - | 値: work / undecided |
| 15 | pool_work_id | INTEGER | 送り先の作品（works。送り先が work のとき） | 可 | - | FK（複合）→ works |
| 16 | yen | INTEGER | 締めた時点の額（整数の円。0以上） | 不可 | - | CHECK: typeof(yen)='integer' AND yen BETWEEN 0 AND 9007199254740991 |

表の制約:

- 複合の主キー: (org_id, project_id, closing_no, seq)
- 複合の参照: (org_id, pool_work_id) → works(org_id, id)
- 複合の参照: (org_id, partner_id) → partners(org_id, id)
- 複合の参照: (org_id, project_id, closing_no) → remainder_closings(org_id, project_id, closing_no)
- CHECK: (kind='person' AND partner_id IS NOT NULL) OR (kind<>'person' AND partner_id IS NULL)
- CHECK: share_bps IS NULL OR amount_yen IS NULL
- CHECK: (kind='pool' AND pool_holding IS NOT NULL AND pool_target IS NOT NULL) OR (kind<>'pool' AND pool_holding IS NULL AND pool_target IS NULL AND pool_work_id IS NULL)
- CHECK: pool_target IS NULL OR (pool_target='undecided' AND pool_work_id IS NULL) OR (pool_target='work' AND pool_work_id IS NOT NULL)
- トリガー remainder_closing_lines_count: 追加の前
- トリガー remainder_closing_lines_kind: 追加の前
- トリガー remainder_closing_lines_no_delete: 削除の前
- トリガー remainder_closing_lines_no_update: 更新の前
- トリガー remainder_closing_lines_order: 追加の前
- トリガー remainder_closing_lines_total: 追加の前

## remainder_closings

**締めの記録** — 制作を受託した案件の締め（実費の確定の記録。案件ごとの連番の追記だけ。最新の番号がいまの締め）。締めた人・日時、予算書の確定版・条件の版・契約の版の番号と、その時点の予算・制作委託費・自社のフィー・予算の内にある自社の取り分・実費の合計・残金（負は超過）・会社の分・会社に残る額を固定する。額は取り分の額の純関数が出した値を写すだけ。DB は式の恒等と、締める時点の最新の版を指すことを守る。型「受託制作」の案件だけ

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | project_id | INTEGER | 案件（projects。型は受託制作だけ） | 不可 | - | PK（複合）、FK（複合）→ remainder_terms_versions、FK（複合）→ budget_versions、FK（複合）→ projects |
| 3 | closing_no | INTEGER | 案件ごとの締めの連番（1から） | 不可 | - | PK（複合）、CHECK: typeof(closing_no)='integer' AND closing_no>0 |
| 4 | budget_version_no | INTEGER | 予算書の確定版の番号（締める時点の確定版） | 不可 | - | FK（複合）→ budget_versions、CHECK: typeof(budget_version_no)='integer' AND budget_version_no>0 |
| 5 | terms_version_no | INTEGER | 取り分の条件の版の番号（締める時点の最新） | 不可 | - | FK（複合）→ remainder_terms_versions、CHECK: typeof(terms_version_no)='integer' AND terms_version_no>0 |
| 6 | contract_version_no | INTEGER | 受託制作の契約の版の番号（締める時点の最新） | 不可 | - | CHECK: typeof(contract_version_no)='integer' AND contract_version_no>0 |
| 7 | fee_placement | TEXT（列挙） | 制作委託費が予算書の内（inside）か外（outside）か | 不可 | - | 値: inside / outside |
| 8 | budget_ex_tax_yen | INTEGER | 予算（予算書の確定版の総合計。税抜の整数の円） | 不可 | - | CHECK: typeof(budget_ex_tax_yen)='integer' AND budget_ex_tax_yen BETWEEN 0 AND 9007199254740991 |
| 9 | commission_yen | INTEGER | 制作委託費（契約の版の受託費） | 不可 | - | CHECK: typeof(commission_yen)='integer' AND commission_yen BETWEEN 0 AND 9007199254740991 |
| 10 | self_fee_yen | INTEGER | 自社が受け取るプロデューサーフィーの計 | 不可 | - | CHECK: typeof(self_fee_yen)='integer' AND self_fee_yen BETWEEN 0 AND 9007199254740991 |
| 11 | own_share_yen | INTEGER | 予算の内にある自社の取り分（自社のフィー＋内のときの制作委託費） | 不可 | - | CHECK: typeof(own_share_yen)='integer' AND own_share_yen BETWEEN 0 AND 9007199254740991 |
| 12 | actual_ex_tax_yen | INTEGER | 実費の合計（取消を除く。税抜） | 不可 | - | CHECK: typeof(actual_ex_tax_yen)='integer' AND actual_ex_tax_yen BETWEEN -9007199254740991 AND 9007199254740991 |
| 13 | actual_line_count | INTEGER | 実費の行の数（取消を除く） | 不可 | - | CHECK: typeof(actual_line_count)='integer' AND actual_line_count>=0 |
| 14 | remainder_yen | INTEGER | 残金（予算−自社の取り分−実費。負は超過） | 不可 | - | CHECK: typeof(remainder_yen)='integer' AND remainder_yen BETWEEN -9007199254740991 AND 9007199254740991 |
| 15 | company_part_yen | INTEGER | 会社の分（残金の会社の行の和。超過のときは会社の負担を負で） | 不可 | - | CHECK: typeof(company_part_yen)='integer' AND company_part_yen BETWEEN -9007199254740991 AND 9007199254740991 |
| 16 | company_keep_yen | INTEGER | 会社に残る額（制作委託費＋自社のフィー＋会社の分） | 不可 | - | CHECK: typeof(company_keep_yen)='integer' AND company_keep_yen BETWEEN -9007199254740991 AND 9007199254740991 |
| 17 | line_count | INTEGER | 行の数（0〜30） | 不可 | - | CHECK: typeof(line_count)='integer' AND line_count BETWEEN 0 AND 30 |
| 18 | closed_by | INTEGER | 締めた人（memberships） | 不可 | - | FK（複合）→ memberships |
| 19 | closed_at | TEXT | 締めた日時（UTC） | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, project_id, closing_no)
- 複合の参照: (org_id, closed_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, project_id, terms_version_no) → remainder_terms_versions(org_id, project_id, version_no)
- 複合の参照: (org_id, project_id, budget_version_no) → budget_versions(org_id, project_id, version_no)
- 複合の参照: (org_id, project_id) → projects(org_id, id)
- CHECK: remainder_yen=budget_ex_tax_yen-own_share_yen-actual_ex_tax_yen
- CHECK: (fee_placement='inside' AND own_share_yen=self_fee_yen+commission_yen) OR (fee_placement='outside' AND own_share_yen=self_fee_yen)
- CHECK: company_keep_yen=commission_yen+self_fee_yen+company_part_yen
- CHECK: (remainder_yen>=0 AND company_part_yen BETWEEN 0 AND remainder_yen) OR (remainder_yen<0 AND company_part_yen BETWEEN remainder_yen AND 0)
- CHECK: line_count>0 OR (remainder_yen=0 AND company_part_yen=0)
- トリガー remainder_closings_current: 追加の前
- トリガー remainder_closings_no_delete: 削除の前
- トリガー remainder_closings_no_update: 更新の前
- トリガー remainder_closings_project_type: 追加の前
- トリガー remainder_closings_terms_checked: 追加の前

## remainder_payouts

**渡すの結び** — 締めの記録の個人の行と、その取り分を払う経費の行を1対1で結ぶ（追記だけ）。行ごとの連番で、前の結びの経費が取消（置き換えなし）になったときだけ同じ行に次の結びを足せる（同じ締めの行を2回渡せない）。結べるのは最新の締めの、額が1円以上の個人の行だけ。経費は同じ案件・支払先が受け取り手・税抜が行の額。渡したかは結んだ経費の出金から読む

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | project_id | INTEGER | 案件 | 不可 | - | PK（複合）、FK（複合）→ remainder_closing_lines |
| 3 | closing_no | INTEGER | 締めの番号 | 不可 | - | PK（複合）、FK（複合）→ remainder_closing_lines |
| 4 | line_seq | INTEGER | 締めの記録の行の連番（個人の行） | 不可 | - | PK（複合）、FK（複合）→ remainder_closing_lines |
| 5 | payout_no | INTEGER | 同じ行の結びの連番（1から。前の結びの経費を取り消したときだけ次を足せる） | 不可 | - | PK（複合）、CHECK: typeof(payout_no)='integer' AND payout_no>0 |
| 6 | expense_id | INTEGER | 取り分を払う経費の行（expenses。1つの結びにだけ使う） | 不可 | - | FK（複合）→ expenses |
| 7 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 8 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の主キー: (org_id, project_id, closing_no, line_seq, payout_no)
- 複合の一意: (org_id, expense_id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, expense_id) → expenses(org_id, id)
- 複合の参照: (org_id, project_id, closing_no, line_seq) → remainder_closing_lines(org_id, project_id, closing_no, seq)
- トリガー remainder_payouts_expense: 追加の前
- トリガー remainder_payouts_latest: 追加の前
- トリガー remainder_payouts_line: 追加の前
- トリガー remainder_payouts_live: 追加の前
- トリガー remainder_payouts_no_delete: 削除の前
- トリガー remainder_payouts_no_update: 更新の前
- トリガー remainder_payouts_order: 追加の前

## remainder_terms_destinations

**取り分の条件の残金の行き先** — 条件の版の残金の行き先の行（追記だけ）。種類は company（会社に入れる）・person（取引先の受け取り手へ払う）・pool（次の作品へ回す）。行ごとに割合か額のどちらか一方。割合の和は 10000 を超えず、行がすべて割合の版は和がちょうど 10000

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | project_id | INTEGER | 案件 | 不可 | - | PK（複合）、FK（複合）→ remainder_terms_parties、FK（複合）→ remainder_terms_versions |
| 3 | version_no | INTEGER | 版の番号 | 不可 | - | PK（複合）、FK（複合）→ remainder_terms_parties、FK（複合）→ remainder_terms_versions |
| 4 | seq | INTEGER | 行き先の行の連番（1から） | 不可 | - | PK（複合）、CHECK: typeof(seq)='integer' AND seq>0 |
| 5 | kind | TEXT（列挙） | company・person・pool | 不可 | - | 値: company / person / pool |
| 6 | party_seq | INTEGER | 受け取り手の行の連番（person だけ。取引先の行） | 可 | - | FK（複合）→ remainder_terms_parties |
| 7 | share_bps | INTEGER | 割合（bp。1〜10000） | 可 | - | CHECK: share_bps IS NULL OR (typeof(share_bps)='integer' AND share_bps BETWEEN 1 AND 10000) |
| 8 | amount_yen | INTEGER | 額（整数の円。1円以上） | 可 | - | CHECK: amount_yen IS NULL OR (typeof(amount_yen)='integer' AND amount_yen BETWEEN 1 AND 1000000000000) |
| 9 | pool_holding | TEXT（列挙） | プールの持ち方（keep_in_company 会社の中に残す・carry_over 案件をまたいで繰り越す）。未入力は NULL | 可 | - | 値: keep_in_company / carry_over |
| 10 | pool_target | TEXT（列挙） | プールの送り先（work 作品・undecided 未定）。未入力は NULL | 可 | - | 値: work / undecided |
| 11 | pool_work_id | INTEGER | 送り先の作品（works。送り先が work のとき） | 可 | - | FK（複合）→ works |

表の制約:

- 複合の主キー: (org_id, project_id, version_no, seq)
- 複合の参照: (org_id, pool_work_id) → works(org_id, id)
- 複合の参照: (org_id, project_id, version_no, party_seq) → remainder_terms_parties(org_id, project_id, version_no, seq)
- 複合の参照: (org_id, project_id, version_no) → remainder_terms_versions(org_id, project_id, version_no)
- CHECK: (share_bps IS NULL AND amount_yen IS NOT NULL) OR (share_bps IS NOT NULL AND amount_yen IS NULL)
- CHECK: (kind='person' AND party_seq IS NOT NULL) OR (kind<>'person' AND party_seq IS NULL)
- CHECK: kind='pool' OR (pool_holding IS NULL AND pool_target IS NULL AND pool_work_id IS NULL)
- CHECK: (pool_target IS NULL AND pool_work_id IS NULL) OR (pool_target IS NOT NULL AND pool_target='undecided' AND pool_work_id IS NULL) OR (pool_target IS NOT NULL AND pool_target='work' AND pool_work_id IS NOT NULL)
- トリガー remainder_terms_destinations_count: 追加の前
- トリガー remainder_terms_destinations_no_delete: 削除の前
- トリガー remainder_terms_destinations_no_update: 更新の前
- トリガー remainder_terms_destinations_order: 追加の前
- トリガー remainder_terms_destinations_person_party: 追加の前
- トリガー remainder_terms_destinations_share_total: 追加の前

## remainder_terms_fees

**取り分の条件のプロデューサーフィー** — 条件の版のプロデューサーフィーの行（定額。追記だけ）。受け取り手の行を連番で指す（自社でも取引先でもよい）。1つの受け取り手に付けられるフィーの行は1つ

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | project_id | INTEGER | 案件 | 不可 | - | PK（複合）、FK（複合）→ remainder_terms_parties、FK（複合）→ remainder_terms_versions |
| 3 | version_no | INTEGER | 版の番号 | 不可 | - | PK（複合）、FK（複合）→ remainder_terms_parties、FK（複合）→ remainder_terms_versions |
| 4 | seq | INTEGER | フィーの行の連番（1から） | 不可 | - | PK（複合）、CHECK: typeof(seq)='integer' AND seq>0 |
| 5 | party_seq | INTEGER | 受け取り手の行の連番（remainder_terms_parties） | 不可 | - | FK（複合）→ remainder_terms_parties |
| 6 | fee_yen | INTEGER | 定額（税抜の整数の円。1円以上）。未入力は NULL | 可 | - | CHECK: fee_yen IS NULL OR (typeof(fee_yen)='integer' AND fee_yen BETWEEN 1 AND 1000000000000) |

表の制約:

- 複合の主キー: (org_id, project_id, version_no, seq)
- 複合の一意: (org_id, project_id, version_no, party_seq)
- 複合の参照: (org_id, project_id, version_no, party_seq) → remainder_terms_parties(org_id, project_id, version_no, seq)
- 複合の参照: (org_id, project_id, version_no) → remainder_terms_versions(org_id, project_id, version_no)
- トリガー remainder_terms_fees_count: 追加の前
- トリガー remainder_terms_fees_no_delete: 削除の前
- トリガー remainder_terms_fees_no_update: 更新の前
- トリガー remainder_terms_fees_order: 追加の前

## remainder_terms_parties

**取り分の条件の受け取り手** — 条件の版の受け取り手（追記だけ）。自社（self。取引先を指さない）か取引先（external。取引先を1つ指す）で、役（制作会社・制作プロデューサー・ラインプロデューサー・プロデューサー）を持つ。取引先の行は、その版を足した時点の法人か個人か（partner_legal_forms の最新の連番）を持ち、過去の版はその時点の型で読む。赤字の負担が「受け取り手ごとの割合」の版だけ負担の割合を持てる（和は 10000 を超えず、全員分が入った版はちょうど 10000）

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | project_id | INTEGER | 案件 | 不可 | - | PK（複合）、FK（複合）→ remainder_terms_versions |
| 3 | version_no | INTEGER | 版の番号 | 不可 | - | PK（複合）、FK（複合）→ remainder_terms_versions |
| 4 | seq | INTEGER | 受け取り手の連番（1から） | 不可 | - | PK（複合）、CHECK: typeof(seq)='integer' AND seq>0 |
| 5 | side | TEXT（列挙） | self（自社）か external（取引先） | 不可 | - | 値: self / external |
| 6 | partner_id | INTEGER | 取引先（partners。external だけ） | 可 | - | FK（複合）→ partner_legal_forms、FK（複合）→ partners |
| 7 | legal_form_seq | INTEGER | その版を足した時点の法人か個人かの連番（partner_legal_forms の seq。external だけ。型の行が無い取引先は NULL＝unverified） | 可 | - | FK（複合）→ partner_legal_forms、CHECK: legal_form_seq IS NULL OR (typeof(legal_form_seq)='integer' AND legal_form_seq>0) |
| 8 | role | TEXT（列挙） | 役（production_company・production_producer・line_producer・producer）。未入力は NULL | 可 | - | 値: production_company / production_producer / line_producer / producer |
| 9 | deficit_share_bps | INTEGER | 赤字の負担の割合（bp。0〜10000）。未入力は NULL | 可 | - | CHECK: deficit_share_bps IS NULL OR (typeof(deficit_share_bps)='integer' AND deficit_share_bps BETWEEN 0 AND 10000) |

表の制約:

- 複合の主キー: (org_id, project_id, version_no, seq)
- 複合の参照: (org_id, partner_id, legal_form_seq) → partner_legal_forms(org_id, partner_id, seq)
- 複合の参照: (org_id, partner_id) → partners(org_id, id)
- 複合の参照: (org_id, project_id, version_no) → remainder_terms_versions(org_id, project_id, version_no)
- CHECK: (side='self' AND partner_id IS NULL AND legal_form_seq IS NULL) OR (side='external' AND partner_id IS NOT NULL)
- トリガー remainder_terms_parties_count: 追加の前
- トリガー remainder_terms_parties_deficit_share: 追加の前
- トリガー remainder_terms_parties_deficit_total: 追加の前
- トリガー remainder_terms_parties_legal_form: 追加の前
- トリガー remainder_terms_parties_no_delete: 削除の前
- トリガー remainder_terms_parties_no_update: 更新の前
- トリガー remainder_terms_parties_order: 追加の前

## remainder_terms_versions

**取り分の条件（版）** — 制作を受託した案件の取り分の条件の版（案件ごとの連番の追記だけ。最新の版がいまの条件。型「受託制作」の案件だけ）。どの欄にも既定の値を持たず、未入力は NULL。制作委託費の率と額は持たない（受託制作の契約の版が持つ）。子の行の数を持ち、最後の行で割合の和を確かめる。「契約書で確かめた」（contract_check='checked'）の版は契約書の原本を指す

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | project_id | INTEGER | 案件（projects。型は受託制作だけ） | 不可 | - | PK（複合）、FK（複合）→ projects |
| 3 | version_no | INTEGER | 案件ごとの版の連番（1から） | 不可 | - | PK（複合）、CHECK: typeof(version_no)='integer' AND version_no>0 |
| 4 | fee_placement | TEXT（列挙） | 制作委託費が予算書の合計の inside（内）か outside（外）か。未入力は NULL | 可 | - | 値: inside / outside |
| 5 | receiving_account | TEXT（列挙） | 制作費を受け取る口座（project_account 案件の口座・company_account 会社の口座）。未入力は NULL | 可 | - | 値: project_account / company_account |
| 6 | deficit_bearing | TEXT（列挙） | 赤字の負担（company_all 制作会社が全部負う・same_ratio 残金と同じ割合・client_contract 発注元へ追加の契約・per_recipient 受け取り手ごとの割合）。未入力は NULL | 可 | - | 値: company_all / same_ratio / client_contract / per_recipient |
| 7 | source_document_id | INTEGER | 契約書の原本（source_documents。任意） | 可 | - | FK（複合）→ source_documents |
| 8 | contract_check | TEXT（列挙） | 契約書で確かめたか（checked・unchecked。版に1つ） | 不可 | - | 値: checked / unchecked |
| 9 | party_count | INTEGER | 受け取り手の行の数（0〜30） | 不可 | - | CHECK: typeof(party_count)='integer' AND party_count BETWEEN 0 AND 30 |
| 10 | fee_count | INTEGER | プロデューサーフィーの行の数（0〜30） | 不可 | - | CHECK: typeof(fee_count)='integer' AND fee_count BETWEEN 0 AND 30 |
| 11 | destination_count | INTEGER | 残金の行き先の行の数（0〜30） | 不可 | - | CHECK: typeof(destination_count)='integer' AND destination_count BETWEEN 0 AND 30 |
| 12 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 13 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |
| 14 | contract_version_no | INTEGER | その版を足した時点の受託制作の契約の最新の版の番号（契約の版が無ければ NULL。移行 20261130T2211 より前の版も NULL）。「契約書で確かめた」はこの版までと読み、最新の契約の版の番号がこれより大きければ制作委託費から出した額を未確認にする | 可 | - | CHECK: contract_version_no IS NULL OR (typeof(contract_version_no)='integer' AND contract_version_no>0) |

表の制約:

- 複合の主キー: (org_id, project_id, version_no)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, source_document_id) → source_documents(org_id, id)
- 複合の参照: (org_id, project_id) → projects(org_id, id)
- CHECK: contract_check='unchecked' OR source_document_id IS NOT NULL
- トリガー remainder_terms_versions_close_mark: 追加の後
- トリガー remainder_terms_versions_contract_version: 追加の前
- トリガー remainder_terms_versions_no_delete: 削除の前
- トリガー remainder_terms_versions_no_update: 更新の前
- トリガー remainder_terms_versions_project_type: 追加の前
- トリガー remainder_terms_versions_sequence: 追加の前
