<!-- 生成物。直さない。正本は DB の定義（src/**/*.sql）と docs/database/dictionary.json。作り直しは node scripts/build-db-docs.mjs -->
# 共通基盤（core）の表

[目次へ戻る](README.md)

## ER 図

```mermaid
erDiagram
  audit_log {
    INTEGER id PK "行のID"
  }
  business_data_sync_runs {
    INTEGER id PK "行のID"
  }
  cloud_analytics_jobs {
    TEXT id PK "分析実行のID（ハイフンを除いたUUID）"
  }
  cloud_analytics_state {
    INTEGER org_id PK "組織（organizations）。データの持ち主"
  }
  invitations {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER project_id FK "参加させる案件（projects）"
  }
  memberships {
    INTEGER org_id PK "所属する組織（organizations）"
    INTEGER user_id PK, FK "利用者（users）"
  }
  org_switch_events {
    INTEGER id PK "行のID"
  }
  organizations {
    INTEGER id PK "行のID"
  }
  project_memberships {
    INTEGER org_id PK, FK "組織（organizations）。データの持ち主"
    INTEGER project_id PK, FK "案件（projects）"
    INTEGER user_id PK "利用者（users）"
  }
  sessions {
    TEXT id_hash PK "セッションの鍵（ブラウザに渡す値）の SHA-256"
    INTEGER user_id FK "ログインした利用者（users）"
  }
  source_document_moves {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER document_id FK "場所が動いた原本（同じ組織の source_documents）"
  }
  source_document_revisions {
    INTEGER id PK "行のID"
    INTEGER org_id FK "組織（organizations）。データの持ち主"
    INTEGER previous_id FK "置き換えられた前の版の原本（同じ組織の source_documents。1通に1つだけ）"
    INTEGER document_id FK "新しい版の原本（同じ組織の source_documents。前の版より後の行）"
  }
  source_documents {
    INTEGER id PK "行のID"
  }
  source_gdrive_documents {
    INTEGER id PK "行のID"
  }
  transaction_guards {
  }
  users {
    INTEGER id PK "行のID"
  }
  invitations }o--|| projects : "project_id"
  memberships }o--|| users : "user_id"
  project_memberships }o--|| projects : "project_id"
  sessions }o--|| users : "user_id"
  source_document_moves }o--|| source_documents : "document_id"
  source_document_revisions }o--|| source_documents : "document_id"
  source_document_revisions }o--|| source_documents : "previous_id"
```

主キーと参照の列だけを載せる。組織（organizations・memberships）への参照は省く。

## 表の一覧

| 表 | 論理名 | 説明 |
|---|---|---|
| [audit_log](#audit_log) | 操作の記録 | 利用者が行った書き込みの操作1回を表す。各業務の手順が書き込みのたびに足し、多くは書き込みと同じまとまりで入れる。トリガーでは止めていないが、コードに変更・削除する処理は無い。 |
| [business_data_sync_runs](#business_data_sync_runs) | 置き場の同期の記録 | 代表の PC の同期（ドライブ → R2 → システム。1時間ごと）が終わるたびに足す1行。始めた日時・済んだか止まったか・止まった段と件数だけを持ち、ファイル名・キー・中身は持たない。「置き場」の画面が最後の同期と止まりを出す。変更・削除はできない。 |
| [cloud_analytics_jobs](#cloud_analytics_jobs) | 分析の写しの更新ジョブ | 分析更新ごとの状態・基準日・定義版・監査記録の上限と、R2の成果物の検証結果を持つ。検証を終えた実行だけを有効な写しとして選ぶ。 |
| [cloud_analytics_state](#cloud_analytics_state) | 分析の写しの現在状態 | 組織ごとの分析更新の世代・実行中のロック・検証済みの有効な写しを持つ。成果物はR2に保存し、この表で有効な実行を選ぶ。 |
| [invitations](#invitations) | チームへの招待 | 管理者が準備したチームへの招待1件（案件と役割つき）。参加の確定や取消で状態を変える。メールは送らない。 |
| [memberships](#memberships) | 組織の所属 | 利用者がどの組織に、どの役割で所属するか。初期データや招待の参加の確定で作る。すでに所属している人の参加を確定すると、有効に戻して期限を上書きする。役割は変えない（役割が違うと確定を止める） |
| [org_switch_events](#org_switch_events) | 組織の切替の記録 | 利用者が操作する組織を切り替えた記録1件。切り替えるたびに足し、変更も削除もできない。業務データの変更ではないので監査ログには入れない。 |
| [organizations](#organizations) | 組織 | システムを使う組織（データの持ち主）1つ。初期データや投入の手順で作り、画面からは作らない。 |
| [project_memberships](#project_memberships) | 案件ごとの権限 | 管理者以外の利用者が、どの案件にどの権限で入れるか。管理者以外が案件を作ったときや、招待の参加を確定したときに作り、参加済みの招待を取り消すと消す |
| [sessions](#sessions) | ログインのセッション | 手元の試作でログインしたときのセッション1件。ログインで作り、退出で消す。本番は Cloudflare Access で入るので使わない。 |
| [source_document_moves](#source_document_moves) | 原本の場所の移動 | external 原本の場所の移動を追記する履歴。原本の行は変えない。最大のIDの移動先を現在地として読み、原本の最初の場所も残す。変更・削除・inline 原本の移動はDBが断る |
| [source_document_revisions](#source_document_revisions) | 原本の版の結び | 「直した版を置く」で足した新しい版の原本と、それが置き換えた前の版の原本の結び（追加のみ）。1通の原本から新しい版は1つだけで、新しい版の前の版も1つだけ（鎖が分かれない）。新しい版は前の版より後の行。external の原本どうしだけを結び、変更・削除はDBが断る。業務の結び付きは付け替えず古い版を指したまま |
| [source_documents](#source_documents) | 共通の原本 | 業務を問わず受け取った原本を1通1行で持つ（追加のみ。変更・削除は DB が断る）。同じ組織で同じ中身（SHA-256）は1行だけ。中身は元の大きさ 12MB まで inline（base64）で持ち、それより大きい映像などは external で名前・大きさ・ハッシュ・外の置き場の名前だけを持つ。業務の表は原本を持たず、この表の ID を指す結び付きの表を業務ごとに持つ |
| [source_gdrive_documents](#source_gdrive_documents) | Google の文書の目印 | ドライブの Google のドキュメント・スプレッドシート・スライドの目印（○○.gdoc など）の場所・ドライブのファイル ID・最終更新・写しの種類。管理者が同期の道具の手元の一覧（gdrive-index-*.tsv）を取り込んだ行（追加のみ）。同じ文書は最終更新のいちばん新しい行（同じなら連番の大きい、後から取り込んだ行）だけを使い、受け口がその行から写しのキーを作る。変更・削除はDBが断る |
| [transaction_guards](#transaction_guards) | 書き込みの条件確認 | まとめて行う書き込みの途中で条件を確かめるための表。条件に合わないときに値0を入れて失敗させ、同じまとまりの書き込みをすべて取り消す。行は残らない。 |
| [users](#users) | 利用者 | ログインする利用者1人。メールで本人を見分ける。招待の参加を確定したときや初期データで作る。 |

## audit_log

**操作の記録** — 利用者が行った書き込みの操作1回を表す。各業務の手順が書き込みのたびに足し、多くは書き込みと同じまとまりで入れる。トリガーでは止めていないが、コードに変更・削除する処理は無い。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | user_id | INTEGER | 操作した利用者（memberships） | 不可 | - | FK（複合）→ memberships |
| 4 | action | TEXT | 操作の種類（create・update・void・link など） | 不可 | - | - |
| 5 | entity_type | TEXT | 操作した対象の種類（shooting_day など） | 不可 | - | - |
| 6 | entity_id | TEXT | 対象のID（文字列。「作品:報告」の形もある） | 不可 | - | - |
| 7 | version_hash | TEXT | 対象の版の照合値（ある操作だけ） | 可 | - | - |
| 8 | detail_json | TEXT | 詳細（変更前後の値や理由など） | 不可 | - | - |
| 9 | at | TEXT | 操作日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の参照: (org_id, user_id) → memberships(org_id, user_id)

## business_data_sync_runs

**置き場の同期の記録** — 代表の PC の同期（ドライブ → R2 → システム。1時間ごと）が終わるたびに足す1行。始めた日時・済んだか止まったか・止まった段と件数だけを持ち、ファイル名・キー・中身は持たない。「置き場」の画面が最後の同期と止まりを出す。変更・削除はできない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | ran_at | TEXT | 同期を始めた日時（ISO 8601・時差つき。PC の時計） | 不可 | - | CHECK: length(ran_at) BETWEEN 20 AND 40 AND substr(ran_at,5,1)='-' AND substr(ran_at,8,1)='-' AND substr(ran_at,11,1)='T' |
| 4 | status | TEXT（列挙） | ok 済んだ／failed 止まった | 不可 | - | 値: ok / failed |
| 5 | stage | TEXT（列挙） | 止まった段（upload ドライブ → R2／versions 前の版の取り込み／import システムへの取り込み）。済んだときは空 | 可 | - | 値: upload / versions / import |
| 6 | uploaded_new | INTEGER | R2 へ新しく上げた件数 | 不可 | 0 | CHECK: uploaded_new>=0 |
| 7 | replaced | INTEGER | R2 で置き換えた件数（前の版は versions/ へ） | 不可 | 0 | CHECK: replaced>=0 |
| 8 | unchanged | INTEGER | 変わらなかった件数 | 不可 | 0 | CHECK: unchanged>=0 |
| 9 | imported_new | INTEGER | システムへ新しく取り込んだ原本の件数 | 不可 | 0 | CHECK: imported_new>=0 |
| 10 | versions_new | INTEGER | システムへ取り込んだ前の版の件数 | 不可 | 0 | CHECK: versions_new>=0 |
| 11 | rejected | INTEGER | 取り込みで断られた行の件数 | 不可 | 0 | CHECK: rejected>=0 |
| 12 | created_by | INTEGER | 記録を足した利用者 | 不可 | - | FK（複合）→ memberships |
| 13 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- CHECK: (status='ok' AND stage IS NULL) OR (status='failed' AND stage IS NOT NULL)
- 索引 business_data_sync_runs_org: (org_id, id)
- トリガー business_data_sync_runs_no_delete: 削除の前
- トリガー business_data_sync_runs_no_update: 更新の前

## cloud_analytics_jobs

**分析の写しの更新ジョブ** — 分析更新ごとの状態・基準日・定義版・監査記録の上限と、R2の成果物の検証結果を持つ。検証を終えた実行だけを有効な写しとして選ぶ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | TEXT | 分析実行のID（ハイフンを除いたUUID） | 可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | generation | INTEGER | 開始時に割り当てた組織内の分析更新の世代 | 不可 | - | - |
| 4 | status | TEXT | 実行状態（running・verified・failed・expired）。状態の更新はアプリが行う | 不可 | - | - |
| 5 | as_of | TEXT | 分析の確認日（YYYY-MM-DD） | 不可 | - | - |
| 6 | definition_version | TEXT | 分析に使った定義の版 | 不可 | - | - |
| 7 | audit_through | INTEGER | 写しに含めた組織内の監査記録のIDの上限 | 可 | - | - |
| 8 | manifest_hash | TEXT | 検証したverification.jsonのSHA-256 | 可 | - | - |
| 9 | error | TEXT | 失敗または期限切れの理由 | 可 | - | - |
| 10 | created_at | TEXT | 作成日時 | 不可 | - | - |
| 11 | finished_at | TEXT | 終了日時（UTCのISO日時） | 可 | - | - |

表の制約:

- 索引 cloud_analytics_jobs_org: (org_id, created_at)

## cloud_analytics_state

**分析の写しの現在状態** — 組織ごとの分析更新の世代・実行中のロック・検証済みの有効な写しを持つ。成果物はR2に保存し、この表で有効な実行を選ぶ。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK |
| 2 | generation | INTEGER | 分析更新を開始するたびに増える世代。古いジョブの反映を防ぐ | 不可 | 0 | - |
| 3 | lock_job | TEXT | 実行中の分析ジョブのID。ロックが無いときはNULL | 可 | - | - |
| 4 | lock_until | TEXT | 実行中のロックの有効期限（UTCのISO日時） | 可 | - | - |
| 5 | active_run | TEXT | 現在有効な検証済み分析ジョブのID | 可 | - | - |
| 6 | active_hash | TEXT | 現在有効な分析のverification.jsonのSHA-256 | 可 | - | - |

## invitations

**チームへの招待** — 管理者が準備したチームへの招待1件（案件と役割つき）。参加の確定や取消で状態を変える。メールは送らない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | FK → organizations.id |
| 3 | email | TEXT | 招待するメール（小文字）。試作では .invalid だけ | 不可 | - | CHECK: email=lower(email) |
| 4 | project_id | INTEGER | 参加させる案件（projects） | 不可 | - | FK（複合）→ projects |
| 5 | role | TEXT（列挙） | 付ける役割。editor＝編集担当、production＝制作担当 | 不可 | - | 値: editor / production |
| 6 | expires_at | TEXT | 招待の期限。参加後の所属と権限もこの日時で切れる | 不可 | - | - |
| 7 | status | TEXT（列挙） | 招待の状態。pending＝招待中、accepted＝参加済み、revoked＝取消済み。expired＝期限切れはコードから入れる所が無く、期限を過ぎた招待中を画面で期限切れと出す | 不可 | pending | 値: pending / accepted / revoked / expired |
| 8 | created_by | INTEGER | 作成した利用者（users） | 不可 | - | FK（複合）→ memberships |
| 9 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, email, project_id, status)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, project_id) → projects(org_id, id)

## memberships

**組織の所属** — 利用者がどの組織に、どの役割で所属するか。初期データや招待の参加の確定で作る。すでに所属している人の参加を確定すると、有効に戻して期限を上書きする。役割は変えない（役割が違うと確定を止める）

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 所属する組織（organizations） | 不可 | - | PK（複合）、FK → organizations.id |
| 2 | user_id | INTEGER | 利用者（users） | 不可 | - | PK（複合）、FK → users.id |
| 3 | role | TEXT（列挙） | 役割。admin＝管理者、editor＝編集担当、production＝制作担当 | 不可 | - | 値: admin / editor / production |
| 4 | active | INTEGER（真偽 0/1） | 所属が有効か。1＝有効、0＝停止 | 不可 | 1 | - |
| 5 | expires_at | TEXT | 所属の期限。空なら無期限 | 可 | - | - |

表の制約:

- 複合の主キー: (org_id, user_id)

## org_switch_events

**組織の切替の記録** — 利用者が操作する組織を切り替えた記録1件。切り替えるたびに足し、変更も削除もできない。業務データの変更ではないので監査ログには入れない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 切り替えた先の組織（organizations） | 不可 | - | - |
| 3 | user_id | INTEGER | 切り替えた利用者（users） | 不可 | - | FK（複合）→ memberships、FK（複合）→ memberships |
| 4 | from_org_id | INTEGER | 切り替える前の組織（organizations） | 不可 | - | FK（複合）→ memberships |
| 5 | at | TEXT | 切り替えた日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の参照: (from_org_id, user_id) → memberships(org_id, user_id)
- 複合の参照: (org_id, user_id) → memberships(org_id, user_id)
- CHECK: org_id<>from_org_id
- トリガー org_switch_events_no_delete: 削除の前
- トリガー org_switch_events_no_update: 更新の前

## organizations

**組織** — システムを使う組織（データの持ち主）1つ。初期データや投入の手順で作り、画面からは作らない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | code | TEXT | 組織コード（一意） | 不可 | - | Unique |
| 3 | name | TEXT | 組織の名前 | 不可 | - | - |
| 4 | kind | TEXT（列挙） | 本番（real）かデモ（demo）か。既定は demo で、本番の組織は1つずつ明示して real にする。デモの組織だけを丸ごと消せる | 不可 | demo | 値: real / demo |

## project_memberships

**案件ごとの権限** — 管理者以外の利用者が、どの案件にどの権限で入れるか。管理者以外が案件を作ったときや、招待の参加を確定したときに作り、参加済みの招待を取り消すと消す

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | PK（複合） |
| 2 | project_id | INTEGER | 案件（projects） | 不可 | - | PK（複合）、FK（複合）→ projects |
| 3 | user_id | INTEGER | 利用者（users） | 不可 | - | PK（複合）、FK（複合）→ memberships |
| 4 | permission | TEXT（列挙） | edit＝編集（財務も扱える）、production＝制作だけ | 不可 | - | 値: edit / production |
| 5 | expires_at | TEXT | 権限の期限。空なら無期限 | 可 | - | - |

表の制約:

- 複合の主キー: (org_id, project_id, user_id)
- 複合の参照: (org_id, user_id) → memberships(org_id, user_id)
- 複合の参照: (org_id, project_id) → projects(org_id, id)

## sessions

**ログインのセッション** — 手元の試作でログインしたときのセッション1件。ログインで作り、退出で消す。本番は Cloudflare Access で入るので使わない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id_hash | TEXT | セッションの鍵（ブラウザに渡す値）の SHA-256 | 可 | - | PK |
| 2 | user_id | INTEGER | ログインした利用者（users） | 不可 | - | FK（複合）→ memberships、FK → users.id |
| 3 | org_id | INTEGER | ログイン時の既定の組織（organizations） | 不可 | - | - |
| 4 | expires_at | TEXT | セッションの期限（ログインから8時間） | 不可 | - | - |
| 5 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の参照: (org_id, user_id) → memberships(org_id, user_id)

## source_document_moves

**原本の場所の移動** — external 原本の場所の移動を追記する履歴。原本の行は変えない。最大のIDの移動先を現在地として読み、原本の最初の場所も残す。変更・削除・inline 原本の移動はDBが断る

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | document_id | INTEGER | 場所が動いた原本（同じ組織の source_documents） | 不可 | - | FK（複合）→ source_documents |
| 4 | from_location | TEXT | 移動前の現在の場所（1〜500字） | 不可 | - | CHECK: length(from_location) BETWEEN 1 AND 500 |
| 5 | to_location | TEXT | 移動先の場所（1〜500字。移動前と異なる） | 不可 | - | CHECK: length(to_location) BETWEEN 1 AND 500 |
| 6 | moved_at | TEXT | 移動を記録した日時（UTC） | 不可 | 現在時刻 | - |
| 7 | moved_by | INTEGER | 移動を記録した利用者（同じ組織の所属者） | 不可 | - | FK（複合）→ memberships |
| 8 | reason | TEXT | 移動の理由（任意・500字まで） | 可 | - | CHECK: reason IS NULL OR length(reason)<=500 |

表の制約:

- 複合の参照: (org_id, moved_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, document_id) → source_documents(org_id, id)
- CHECK: from_location<>to_location
- 索引 source_document_moves_document: (org_id, document_id, id)
- トリガー source_document_moves_external_only: 追加の前
- トリガー source_document_moves_no_delete: 削除の前
- トリガー source_document_moves_no_update: 更新の前

## source_document_revisions

**原本の版の結び** — 「直した版を置く」で足した新しい版の原本と、それが置き換えた前の版の原本の結び（追加のみ）。1通の原本から新しい版は1つだけで、新しい版の前の版も1つだけ（鎖が分かれない）。新しい版は前の版より後の行。external の原本どうしだけを結び、変更・削除はDBが断る。業務の結び付きは付け替えず古い版を指したまま

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | previous_id | INTEGER | 置き換えられた前の版の原本（同じ組織の source_documents。1通に1つだけ） | 不可 | - | FK（複合）→ source_documents |
| 4 | document_id | INTEGER | 新しい版の原本（同じ組織の source_documents。前の版より後の行） | 不可 | - | FK（複合）→ source_documents |
| 5 | created_by | INTEGER | 版を置いた利用者（同じ組織の所属者） | 不可 | - | FK（複合）→ memberships |
| 6 | created_at | TEXT | 版を置いた日時（UTC） | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, previous_id)
- 複合の一意: (org_id, document_id)
- 複合の参照: (org_id, created_by) → memberships(org_id, user_id)
- 複合の参照: (org_id, document_id) → source_documents(org_id, id)
- 複合の参照: (org_id, previous_id) → source_documents(org_id, id)
- CHECK: document_id>previous_id
- 索引 source_document_revisions_author: (org_id, created_by)
- トリガー source_document_revisions_external_only: 追加の前
- トリガー source_document_revisions_no_delete: 削除の前
- トリガー source_document_revisions_no_update: 更新の前

## source_documents

**共通の原本** — 業務を問わず受け取った原本を1通1行で持つ（追加のみ。変更・削除は DB が断る）。同じ組織で同じ中身（SHA-256）は1行だけ。中身は元の大きさ 12MB まで inline（base64）で持ち、それより大きい映像などは external で名前・大きさ・ハッシュ・外の置き場の名前だけを持つ。業務の表は原本を持たず、この表の ID を指す結び付きの表を業務ごとに持つ

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | kind | TEXT（列挙） | 原本の種類（売上報告書・契約書・見積・請求書・領収書・口座の明細・香盤・台本・予算書・企画書・納品ガイド・映像・画像・音声・その他） | 不可 | - | 値: sales_report / contract / estimate / invoice / receipt / bank_statement / schedule / script / budget / planning_deck / delivery_guide / media / image / audio / other |
| 4 | file_name | TEXT | 受け取ったときのファイル名（1〜240字） | 不可 | - | CHECK: length(trim(file_name)) BETWEEN 1 AND 240 |
| 5 | media_type | TEXT | 中身の形式（MIME。無ければ空） | 可 | - | CHECK: media_type IS NULL OR length(media_type) BETWEEN 1 AND 160 |
| 6 | byte_length | INTEGER | 元の中身の大きさ（バイト） | 不可 | - | CHECK: typeof(byte_length)='integer' AND byte_length>0 |
| 7 | sha256 | TEXT | 元の中身の SHA-256（16進64字・小文字。組織の中で一意） | 不可 | - | CHECK: length(sha256)=64 AND lower(sha256)=sha256 AND length(trim(sha256,'0123456789abcdef'))=0 |
| 8 | storage | TEXT（列挙） | 中身の置き方（inline は表に base64 で持つ、external は外の置き場の名前だけ） | 不可 | - | 値: inline / external |
| 9 | content_base64 | TEXT | inline のときの中身（base64。Worker では大きな値を R2 の層が R2 へ逃がす） | 可 | - | - |
| 10 | external_location | TEXT | external のときの外の置き場の名前 | 可 | - | CHECK: external_location IS NULL OR length(trim(external_location)) BETWEEN 1 AND 500 |
| 11 | received_on | TEXT | 受けた日（業務の基準日に使う YYYY-MM-DD。登録した時刻とは別） | 不可 | - | CHECK: length(received_on)=10 AND substr(received_on,5,1)='-' AND substr(received_on,8,1)='-' |
| 12 | received_by | INTEGER | 受け取った利用者（memberships） | 不可 | - | FK（複合）→ memberships |
| 13 | legacy_table | TEXT（列挙） | 指している既存の原本の表（sales_source_files・expense_source_files・workflow_raw_artifacts。無ければ空） | 可 | - | 値: sales_source_files / expense_source_files / workflow_raw_artifacts |
| 14 | legacy_id | INTEGER | 指している既存の原本の表の行の ID（legacy_table と組で持つ） | 可 | - | CHECK: legacy_id IS NULL OR (typeof(legacy_id)='integer' AND legacy_id>0) |
| 15 | created_at | TEXT | 作成日時 | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, id)
- 複合の一意: (org_id, sha256)
- 複合の一意: (org_id, legacy_table, legacy_id)
- 複合の参照: (org_id, received_by) → memberships(org_id, user_id)
- CHECK: (storage='inline' AND content_base64 IS NOT NULL AND external_location IS NULL AND byte_length<=12582912) OR (storage='external' AND content_base64 IS NULL AND external_location IS NOT NULL)
- CHECK: (legacy_table IS NULL AND legacy_id IS NULL) OR (legacy_table IS NOT NULL AND legacy_id IS NOT NULL)
- 索引 source_documents_kind_received: (org_id, kind, received_on)
- トリガー source_documents_no_delete: 削除の前
- トリガー source_documents_no_update: 更新の前

## source_gdrive_documents

**Google の文書の目印** — ドライブの Google のドキュメント・スプレッドシート・スライドの目印（○○.gdoc など）の場所・ドライブのファイル ID・最終更新・写しの種類。管理者が同期の道具の手元の一覧（gdrive-index-*.tsv）を取り込んだ行（追加のみ）。同じ文書は最終更新のいちばん新しい行（同じなら連番の大きい、後から取り込んだ行）だけを使い、受け口がその行から写しのキーを作る。変更・削除はDBが断る

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | org_id | INTEGER | 組織（organizations）。データの持ち主 | 不可 | - | - |
| 3 | file_id | TEXT | ドライブのファイル ID（英数字と - _） | 不可 | - | CHECK: length(file_id) BETWEEN 10 AND 128 |
| 4 | revision | INTEGER | 同じ文書の中の取り込みの連番（1から。飛び・重なりはDBが断る）。同じ最終更新で場所が違えば大きい方を使う | 不可 | - | CHECK: revision>0 |
| 5 | location | TEXT | 目印の場所（current/ で始まる置き場のキーの形。名前は ○○.gdoc・.gsheet・.gslides） | 不可 | - | CHECK: substr(location,1,8)='current/' AND length(location) BETWEEN 9 AND 1024 |
| 6 | kind | TEXT（列挙） | 写しの種類（docx・xlsx・pptx） | 不可 | - | 値: docx / xlsx / pptx |
| 7 | modified_time | TEXT | ドライブの最終更新（UTC・ミリ秒までの ISO 8601。24字） | 不可 | - | CHECK: length(modified_time)=24 AND substr(modified_time,11,1)='T' AND substr(modified_time,24,1)='Z' |
| 8 | imported_by | INTEGER | 一覧を取り込んだ管理者（同じ組織の所属者） | 不可 | - | FK（複合）→ memberships |
| 9 | imported_at | TEXT | 取り込んだ日時（UTC） | 不可 | 現在時刻 | - |

表の制約:

- 複合の一意: (org_id, file_id, revision)
- 複合の参照: (org_id, imported_by) → memberships(org_id, user_id)
- 索引 source_gdrive_documents_author: (org_id, imported_by)
- トリガー source_gdrive_documents_no_delete: 削除の前
- トリガー source_gdrive_documents_no_update: 更新の前
- トリガー source_gdrive_documents_sequence: 追加の前

## transaction_guards

**書き込みの条件確認** — まとめて行う書き込みの途中で条件を確かめるための表。条件に合わないときに値0を入れて失敗させ、同じまとまりの書き込みをすべて取り消す。行は残らない。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | value | INTEGER | 1だけ入れられる。0を入れると失敗し、書き込みを止める | 不可 | - | CHECK: value=1 |

## users

**利用者** — ログインする利用者1人。メールで本人を見分ける。招待の参加を確定したときや初期データで作る。

| No | カラム名 | データ型 | 説明 | NULL | デフォルト値 | 制約 |
|---|---|---|---|---|---|---|
| 1 | id | INTEGER | 行のID | 不可 | - | PK |
| 2 | email | TEXT | メールアドレス（小文字・一意）。ログインで本人を見分ける | 不可 | - | Unique、CHECK: email=lower(email) |
| 3 | display_name | TEXT | 画面に出す名前 | 不可 | - | - |
