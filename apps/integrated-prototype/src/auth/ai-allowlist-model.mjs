// AI（サービストークン）の経路で通す書き込みの受け口の許可の一覧と、その判定（FR-CORE-DATA-067）。
// 代表の裁定 2026-11-23（会社ルート plans/2026-11-23-singsoc-material-review.md の決定ログ「AI に本番で任せる範囲（H1・P3）」）:
// 「AI 専用の役割を作り、通す受け口を許可の一覧で決める。読むことと下書きの登録だけを許し、お金・確定は人の操作にする」。
// - 読み取り（GET・HEAD）は通す（原本の中身を返す受け口だけは下の AI_ORIGINAL_CONTENT_DENYLIST で断る。FR-CORE-DATA-079）。書き込み（それ以外の方法）は、この一覧に載った方法とパスの型だけを通す
// - 載せるのは、AI が手順で実際に使う「下書き・未確認の登録」だけ。お金の確定・支払・入金・精算・会計の設定・権限・チーム・招待・
//   確定の操作・取消と削除は載せない。新しい受け口は、ここに足すまで AI から書けない（拒否の一覧にしない）
// - route は受け口を登録したパスの型そのまま（app.routes の path）。/api/:resource の型は resource で資源を1つに絞る
// - 実在しない型・一覧の外の受け口を通す型は test/ai-allowlist.test.mjs が落とす。受け口ごとの人だけの判定（予算書の読み取りの定義の承認・
//   制作の実費の確認・撮影の結果の撮れた／一部）は各受け口に残す（二重でよい）
// AI の経路かどうかは identity の印で見る（src/cloud-security.mjs の accessVia・accessAuthKind。FR-CORE-DATA-066）。
// 印は本番の Worker・準備用の Worker・手元の試作の3つの入口が必ず付ける。印の無い identity は、手元の試作（mode が local）では人、
// それ以外の mode（Worker・専用環境・写しの道具）では AI として扱う（印を付け忘れた入口から人だけの書き込みが漏れないように）。
// 本文を見る決まり（body）は、受け口の手前で JSON の本文を読んで判定する。DB を読む決まり（香盤の行を減らさない・目録の場所の移動）は、
// 中間処理が c.set('aiCaller', true) を置き、受け口が読む（src/production.mjs・src/source-documents/r2-manifest-routes.mjs）

export const AI_WRITE_ALLOWLIST = Object.freeze([
  // 日々スケの取込でシーンを draft で足す（call-sheet-json・scripts/import-call-sheets.mjs --staging）。状態は draft か省く（撮れたは人。FR-PROD-SCHED-106）
  {method: 'POST', route: '/api/:resource', resource: 'scenes', body: (input) => sceneCreateRefusal(input)},
  // 日々スケの取込で既にあるシーンの柱・場所を直す（同上）。状態・案件・作品は直さない
  {method: 'PATCH', route: '/api/:resource/:id', resource: 'scenes', body: (input) => sceneUpdateRefusal(input)},
  // 日々スケの取込で撮影日を足す（同上）
  {method: 'POST', route: '/api/field/days'},
  // 日々スケの取込で撮影日の名前・並びを直す（同上。brain log 2026-11-22 の撮休の書き換え）
  {method: 'PATCH', route: '/api/field/days/:id'},
  // 日々スケの取込で香盤の役・ロケ地・出演を書く（同上。版の一致〈If-Match〉で古い版からの上書きは断られる）。
  // いまある行を本文から減らす保存は受け口が 403 にする（src/production.mjs と src/production/production-removal-model.mjs）
  {method: 'PUT', route: '/api/production/:workId'},
  // 日々スケの PDF を作品の保管庫へ置く（同上。同じ中身は原本を増やさない）
  {method: 'POST', route: '/api/preprod/works/:workId/documents'},
  // 小道具の品目の取り込み（scripts/import-props.mjs --staging。brain log 2026-11-20・22）
  {method: 'POST', route: '/api/props/import'},
  // 小道具の品目に版を足す（brain log 2026-11-22 の品目 177 の版2）
  {method: 'POST', route: '/api/props/items/:id/versions'},
  // 企画の登録（段階は企画メモ。brain log 2026-11-20 の企画E・K1〜K5）
  {method: 'POST', route: '/api/planning/kikaku/projects'},
  // 企画の項目に版を足す（brain log 2026-11-20 の企画 id 45 の版2）
  {method: 'POST', route: '/api/planning/kikaku/:projectId/profile'},
  // 企画の骨子の節に版を足す（会社ルートの plans/2026-11-23-kikaku-outline.md の手順11。Claude Docs の下書きの骨子を写す）。
  // 行は AI の下書き（state を省くか ai_draft）だけで、済みは付けない。人が確かめた印と済みの付け外し（…/outline/next/done）は人
  {method: 'POST', route: '/api/planning/kikaku/:projectId/outline/:section', body: (input) => outlineDraftRefusal(input)},
  // 許可申請の記録を足す（brain log 2026-11-20 の日の出町観光協会の借用。road-use-permit の手順）
  {method: 'POST', route: '/api/permits'},
  // 許可申請の提出先を足す（同上。代表 2026-11-24「AI にも許す」で、受け口の AI だけの 403 を外した。提出先の設定を直す版〈…/:id/versions〉は載せない）
  {method: 'POST', route: '/api/permit-offices'},
  // 許可申請に版を足す（道路使用許可申請の手順。受け口が、最新の版が準備〈draft〉の申請にだけ、準備の版で通す。代表 2026-11-24「足してよい」）。
  // 使う日が過ぎた申請の実績（提出・許可・受け取った日）は、根拠のメモがあれば状態つきで通す（FR-CORE-DATA-088。代表 2026-12-05「Bで進めて」）
  {method: 'POST', route: '/api/permits/:id/versions'},
  // 許可申請に原本を結ぶ（同上。最新の版が準備の申請か、使う日が過ぎた申請だけ）
  {method: 'POST', route: '/api/permits/:id/documents'},
  // 道路使用の依頼から許可申請の下書き（準備の版1か次の版）と書類と依頼の結び付きを1回で入れる（道路使用許可申請の「地点の依頼から作る」・
  // scripts/road-use-staging.mjs draft。提出先は入れてある id で選ぶ。依頼を出す・直す・取り下げるは受け口が AI から断る。代表 2026-11-24「足してよい」）
  {method: 'POST', route: '/api/production/:workId/road-use-requests/:key/draft'},
  // 手書きの香盤の2回の読みの束（genba-inbox の手順8。一致した行だけ結果になる）
  {method: 'POST', route: '/api/production/shoot-records/days/:dayId/ai-results'},
  // 代表が会話で指示した順延・欠番（genba-inbox の手順8。撮れた・一部は受け口が AI から断る。FR-PROD-SCHED-106）
  {method: 'POST', route: '/api/production/shoot-records/days/:dayId/results'},
  // 現場の領収書を制作の実費の行として未確認の印で足す（genba-inbox の手順8。確認は人。FR-EXP-PCOST-047）
  {method: 'POST', route: '/api/expenses/works/:workId/actual-lines'},
  // 予算書の xlsx を下書きの版にする（budget-ai-review・core の scripts/ops/budget-register.mjs）
  {method: 'POST', route: '/api/planning/projects/:projectId/budget/import'},
  // 企画に原本（企画書の下書き・試算・素材）を置く・置いてある原本を結ぶ（代表 2026-11-28「こういった入力は極力AIにデータをわたして、
  // 入力をしてもらう設計も実装してほしい」・「全ておすすめでいいです」。会社ルートの plans/2026-11-28-ai-input-first.md の Q1〜Q3）。
  // 試算を置けば受け口がその場で写しの版を足す（FR-PLAN-TRIAL-013）。企画書の提出版（role が submitted）は出した事実の記録なので人に残す。
  // staging だけ（stagingOnly）。本番は staging で1件通してから代表が決める（Q3）。FR-PLAN-TRIAL-019
  {method: 'POST', route: '/api/planning/kikaku/:projectId/documents', stagingOnly: true, body: (input) => kikakuDocumentRefusal(input)},
  {method: 'POST', route: '/api/planning/kikaku/:projectId/documents/link', stagingOnly: true, body: (input) => kikakuDocumentRefusal(input)},
  // 入力は AI に渡して AI が入れる、の2回目の10本（代表 2026-11-30「10本ともお願い」。会社ルートの plans/2026-11-28-ai-input-first-inventory.md の
  // 「最初に足すとよい10本」。FR-CORE-DATA-081）。どれも staging だけ（本番は staging で通してから代表が決める）。確定・判定・差し替えは人に残す
  // 1 手書きの香盤・現場の写真を撮影日の記録として置く。「不要」の判定（notNeeded）は人
  {method: 'POST', route: '/api/production/shoot-records/days/:dayId/records', stagingOnly: true, body: (input) => shootRecordRefusal(input)},
  // 2 領収書・請求書を経費の原本として置く（置くだけ。請求書への結び付け・取込の確定は載せない）
  {method: 'POST', route: '/api/expense-source-files', stagingOnly: true},
  // 3 区分の分からない経費を保留の行で入れる（確定〈…/resolve〉は人）
  {method: 'POST', route: '/api/expense-pending', stagingOnly: true},
  // 4 契約書などを原本の置き場に新しく置く。直した版（?replaces=）は前の版を置き換えるので人
  {method: 'POST', route: '/api/source-documents/upload', stagingOnly: true, query: (query) => sourceUploadQueryRefusal(query)},
  // 5 台本・売上報告の PDF を取り込んで読み取る（読み取りの結果は下書き。確定〈…/commit〉と登録は人のログインだけ）
  {method: 'POST', route: '/api/workflow/artifacts/extract', stagingOnly: true},
  // 6 企画の取材の資料・写真・メモを置く
  {method: 'POST', route: '/api/planning/kikaku/:projectId/materials', stagingOnly: true},
  // 7 取材メモから企画の事実を起こす。人が確かめた印（confirmed: true）は人
  {method: 'POST', route: '/api/planning/kikaku/:projectId/facts', stagingOnly: true, body: (input) => kikakuFactRefusal(input)},
  // 8 打ち合わせなど営業の記録を足す
  {method: 'POST', route: '/api/sales-activities', stagingOnly: true},
  // 9 車両・宿・機材の手配を入れる。状態は仮押さえ（hold か省く）だけ。確定・取消は人
  {method: 'POST', route: '/api/preprod/works/:workId/arrangements', stagingOnly: true, body: (input) => arrangementRefusal(input)},
  // 10 小道具の打ち合わせ（美打ち）の記録を足す
  {method: 'POST', route: '/api/props/meetings', stagingOnly: true},
  // 置いてある企画の試算の原本を読み直し、試算の写しの版を足す（作品ごとのシナリオの比較。FR-PLAN-TRIAL-015。
  // 原本を置く・確定するは含まない。版は追記だけ。代表 2026-11-27「3つともそれでいい」）
  {method: 'POST', route: '/api/planning/projects/:projectId/trial-books'},
  // 予算書の読み取りの定義の案を足す（代表 2026-11-13「足すのは AI も含めて全員、使うのは人が承認した版だけ」。FR-PLAN-BUDGET-048）
  {method: 'POST', route: '/api/planning/budget-read-definitions'},
  // 読み取りの定義の案の版を足す（同上）
  {method: 'POST', route: '/api/planning/budget-read-definitions/:profileId/versions'},
  // 定義の案の版を見本で予行する（同上。承認は人）
  {method: 'POST', route: '/api/planning/budget-read-definitions/:profileId/versions/:versionNo/previews'},
  // 定義を保存せずに見本で試し読みする（同上）
  {method: 'POST', route: '/api/planning/budget-read-definitions/trial'},
  // R2 の目録から原本を external で登録する（core の runbooks/18、scripts/ops/business-data-sync-now.ps1）。
  // 既にある原本の場所を動かす行を含む本取り込みは、受け口が全体を 403 にする（src/source-documents/r2-manifest-routes.mjs。予行は通す）
  {method: 'POST', route: '/api/source-documents/import-r2-manifest'},
  // 前の版の目録（代表の PC の1時間ごとの同期）。移すのは元のキーにある同じ中身の原本を、そのキーから決まる前の版の場所へだけ（src/source-documents/r2-versions-routes.mjs。FR-CORE-DATA-084）
  {method: 'POST', route: '/api/source-documents/import-r2-versions'},
  // 同期の記録（件数だけ。FR-CORE-DATA-085）
  {method: 'POST', route: '/api/source-documents/sync-runs'},
  // Google の文書の目印の一覧（代表の PC の gdrive-index-*.tsv）を取り込む（代表 2026-11-27 の決定 A。会社ルートの plans/2026-11-22-source-viewer.md
  // の決定ログ。core の runbooks/17 の 12e・12f）。決定 A は代表の PC の道具（AI 用のサービストークン）で流すので、予行だけでなく本取り込み（dryRun: false）も通す。
  // 通してよい理由: 書くのは目印の表 source_gdrive_documents への追加だけ（変更・削除は DB が断る）で、原本の行・お金・置き場（R2）に届かない。
  // 組織はサーバーが決めた管理者の組織の中だけ。道具（staging-api.ps1・production-api.ps1 の -GdriveIndexFile）は staging では予行が既定、
  // 本番では -Apply が無ければ送らない。管理者だけ・デモの組織は 403 は受け口が決める（FR-CORE-DATA-076）
  {method: 'POST', route: '/api/source-documents/import-gdrive-index'},
  // AI が書いた形を、入れる前に台帳の言語で確かめるだけ（call-sheet-json の手順4。FR-CORE-LANG-007）。DB・原本の置き場・ログに何も書かず、
  // 組織の行も読まない（src/languages/languages-routes.mjs）。方法は POST だが、中身は読むことと同じ
  {method: 'POST', route: '/api/languages/:name/:version/check'},
  // ロイヤリティの条件書（royalty-deal/1）の予行。版を足さずに、いまの計算で月ごとの額と前の版との差を返す（FR-SETL-DEAL-008〜011）。
  // 代表 2026-11-25「AI に許す書き込みは予行と下書きを足すことの2つだけ」のうちの予行（会社ルート plans/2026-11-23-deal-terms-language.md の Q6）。
  // DB・audit_log に何も書かない（src/royalty/royalty-deal-routes.mjs）。方法は POST だが、中身は読むことと同じ。条件の版を足す受け口（POST …/terms）は載せない（承認は人）
  {method: 'POST', route: '/api/royalty/agreements/:id/terms/preview'},
  // ロイヤリティの条件版の下書き（条件書の独立した2回の読み。一致した欄だけが下書きの値になる。FR-SETL-DEAL-017・020）。
  // 代表 2026-11-25「AI に許す書き込みは予行と下書きを足すことの2つだけ」のうちの下書き（会社ルート plans/2026-11-23-deal-terms-language.md の Q6）。
  // 版は足さない。承認（…/term-drafts/:draftId/approve）と差し戻し（…/return）は人のログインだけなので載せない（受け口も auth_kind が person でなければ 403。Q3）
  {method: 'POST', route: '/api/royalty/agreements/:id/term-drafts'},
  // 企画の試算の写しを、案件の予測の新しい版（状態は既定で監督申告）として足す（代表 2026-11-27「1はOK」。会社ルートの
  // plans/2026-11-27-saizensen-amg-proposal.md の問い6）。前の版は消さずに残り、お金の確定・入金・支払には触れない。読み戻しは GET /api/revenue/forecast-versions
  {method: 'POST', route: '/api/revenue/forecast-imports'},
  // 業務ひな型を足す（代表 2026-11-28「AI に作成を許可」。会社ルート ORG/システム開発/検討/業務ひな型/ の白紙の型を入れる）。
  // 足すのはフォルダ・ひな型の1版目・Office の原本だけ。フォルダを直す・やめる（…/revisions）、ひな型の版を足す・やめる（…/versions）、
  // 移す（…/move）、複製（…/copy）は人の操作のまま載せない。お金・確定には触れず、どれも追記だけの表に入る
  {method: 'POST', route: '/api/work-templates/folders'},
  {method: 'POST', route: '/api/work-templates/folders/:id/templates'},
  {method: 'POST', route: '/api/work-templates/templates/:id/files'},
  // 給与明細の報酬の行を、委任した本人の行として未確認で足す（代表 2026-11-28「これはAIにもいれさせたいです！」「読めるで進めて」。
  // 会社ルートの plans/2026-11-28-ai-compensation-entry.md。FR-ACCT-COMP-013）。委任の有無・二重の行は受け口が見る。
  // 取消・置き換え（…/:id/reverse）と委任の変更（…/delegation）は載せない（確認と直しは本人）
  {method: 'POST', route: '/api/accounting/compensation', body: (input) => compensationEntryRefusal(input)},
]);

// AI（サービストークン）の経路に、上げられた原本の中身を返さない読み取りの受け口（FR-CORE-DATA-079）。
// 代表 2026-11-28（会社ルート plans/2026-11-28-ai-read-originals.md の論点1「1でお願いします」）: AI に閉じるのは原本の中身を返す受け口だけで、
// 原本の一覧と名前、業務の行（金額を含む）は読めるまま。DB の行から作る書き出し（xlsx・csv）も閉じない（同じ計画の論点2）。
// - 載せるのは、人や外から上げたファイル（原本）のバイト列か、それを別の形にした写し（サムネイル・PDF・Google の文書の写し）を返す GET だけ
//   台本は原本のファイルだけを閉じ、取り出した全文とシーンの版は閉じない。日々スケの原本は専用の受け口（…/daily-content）で開く（代表 2026-11-28。FR-CORE-DATA-080）。
//   取り出した表（売上報告・経費の取込）と書き出しは閉じない（代表 2026-11-28「台本だけ閉じて、書き出しは閉じないでOK」）
// - route は受け口を登録したパスの型そのまま（app.routes の path）。HEAD も同じ型で断る。要求のパスの末尾の / は落として比べる（Hono の strict に頼らない）
// - 載せ忘れは test/ai-allowlist.test.mjs の目印の試験が拾う: 原本を置ける表に目印を入れ、AI の経路で GET の受け口を全部叩き、
//   本文に目印（そのままと base64）が出た受け口が、ここにも AI_ORIGINAL_CONTENT_EXEMPTIONS にも無ければ落とす（拒否の一覧なので、載せ忘れを試験で拾う）
export const AI_ORIGINAL_CONTENT_DENYLIST = Object.freeze([
  // 共通の原本の中身（置き場の原本・inline の原本のバイト列。予算書の xlsx・契約書・領収書を含む）
  {route: '/api/source-documents/:id/content'},
  // 共通の原本の格子のサムネイル（原本の写真・PDF の1ページ目を縮めた写し。領収書の写真が読める）
  {route: '/api/source-documents/:id/thumb'},
  // PowerPoint の原本を PDF にした写し（中身は原本と同じ。FR-CORE-DATA-078）
  {route: '/api/source-documents/:id/view-pdf'},
  // Google の文書の写し（Word・Excel・PowerPoint の形にした中身。FR-CORE-DATA-077）
  {route: '/api/source-documents/gdrive/:id/copy'},
  // 作品の保管庫に置いた原本のバイト列（日々スケの PDF・台本・契約書）
  {route: '/api/preprod/works/:workId/documents/:documentId/content'},
  // 企画の書類の原本のバイト列（企画書・試算の xlsx）
  {route: '/api/planning/kikaku/:projectId/documents/:documentId/content'},
  // 企画の書類の原本を base64 で返す（上と同じ中身を JSON で返す）
  {route: '/api/planning/kikaku/:projectId/documents/:documentId'},
  // 台本の原本（取り込んだ元のファイルの base64）
  {route: '/api/workflow/scripts/:artifactId/original'},
  // 撮影の記録の原本（手書きの香盤・現場の写真の base64）
  {route: '/api/production/shoot-records/records/:recordId/original'},
  // 業務ひな型に結んだ Office の原本のバイト列
  {route: '/api/work-templates/files/:fileId/download'},
  // 経費の元のファイル（請求書・領収書。行の original_base64 をそのまま含めて返す）
  {route: '/api/expense-source-files/:id'},
  // 案件の請求書の原本のバイト列（PDF・画像。振込先の口座や個人の氏名を含む）と、その読み取り結果（全文・項目候補）。
  // 読み取り結果を AI に開けるかは代表の判断待ち（開けるときは AI_ORIGINAL_CONTENT_EXEMPTIONS へ代表の言葉つきで移す）
  {route: '/api/expenses/projects/:projectId/invoice-documents/:hash/original'},
  {route: '/api/expenses/projects/:projectId/invoice-documents/:hash/scan'},
  // 調達の案件に結んだ原本のバイト列（見積・契約書）
  {route: '/api/chotatsu/cases/:caseId/documents/:documentId'},
  // ロケ地の地点に結んだ写真の base64
  {route: '/api/production/:workId/location-points/photos/:documentId'},
  // ロケ地の配置図に結んだ写真の base64
  {route: '/api/production/:workId/location-layouts/photos/:documentId'},
  // 道路使用の依頼に結んだスクショの base64
  {route: '/api/production/:workId/road-use-requests/sketch/:documentId'},
]);

// 原本から取り出した文字・表を返すが、AI に閉じない GET の受け口。{route, reason} で、なぜ閉じないかを書く（目印の試験が、目印の出る受け口をこことつき合わせる）
const EXTRACTED_TABLE = '取り出した表は業務の行と同じ扱い（代表 2026-11-28）';
export const AI_ORIGINAL_CONTENT_EXEMPTIONS = Object.freeze([
  // 売上報告から取り出した表（extraction）と見出しの選び
  {route: '/api/workflow/reports/:artifactId', reason: EXTRACTED_TABLE},
  // 売上の取り込みの原本の名前・ハッシュと、取り出した表・割り当ての版（原本のファイルは返さない）
  {route: '/api/sales-import/files/:id', reason: EXTRACTED_TABLE},
  // 経費の取込の束と、ファイルから読んだ行（raw_json）・予行の版
  {route: '/api/expense-imports/:id', reason: EXTRACTED_TABLE},
  // 経費の取込で保留にした行（読んだ行の値を含む）
  {route: '/api/expense-imports/holds', reason: EXTRACTED_TABLE},
  // 台本から取り出した全文（extraction）と、確認したシーンの版。原本のファイル（/original）は閉じたまま
  {route: '/api/workflow/scripts/:artifactId', reason: '台本は OCR で取り出したデータなので AI に渡してよい（代表 2026-11-28「データ化したものなので、問題ないです」。FR-CORE-DATA-080）'},
  // 日々スケの置き場にある原本のバイト列だけ（ほかの置き場の原本は受け口が 403 を返す。/content は閉じたまま）
  {route: '/api/preprod/works/:workId/documents/:documentId/daily-content', reason: '日々スケの原本は AI が読んでよい（代表 2026-11-28「日々スケは読んでも全く問題ない。AIに渡していいです」。FR-CORE-DATA-080）'},
]);

export const AI_ORIGINAL_CONTENT_REFUSAL = 'AI のトークンには、上げられた原本の中身を返しません。予算書は道具（core の scripts/ops/budget-split.mjs）が作る shape.json と analysis.csv を読んでください。原本を開くのは人が画面から行ってください';

const READ_METHODS = new Set(['GET', 'HEAD']);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export const SCENE_CREATE_REFUSAL = 'AI のトークンでは、シーンを下書き（status が draft か省いたもの）でしか足せません。状態は人が画面から変えてください';
export const SCENE_UPDATE_REFUSAL = 'AI のトークンでは、シーンの状態・案件・作品（status・project_id・work_id）を直せません。人が画面から行ってください';
// シーンを足す本文: status は省くか draft だけ
export const sceneCreateRefusal = (input) => (isObject(input) && Object.hasOwn(input, 'status') && input.status !== 'draft' ? SCENE_CREATE_REFUSAL : null);
// シーンを直す本文: status・project_id・work_id を含めない
export const sceneUpdateRefusal = (input) => (isObject(input) && ['status', 'project_id', 'work_id'].some((field) => Object.hasOwn(input, field)) ? SCENE_UPDATE_REFUSAL : null);

export const OUTLINE_DRAFT_REFUSAL = 'AI のトークンでは、骨子の行を AI の下書き（state が ai_draft か省いたもの）で、済みを付けずに足すことだけができます。確かめた印と済みは人が画面から付けてください';
// 骨子の節の本文: どの行も state は省くか ai_draft、done は省くか false
export const outlineDraftRefusal = (input) => (isObject(input) && Array.isArray(input.lines)
  && input.lines.some((line) => isObject(line) && ((Object.hasOwn(line, 'state') && line.state !== 'ai_draft') || (Object.hasOwn(line, 'done') && line.done !== false)))
  ? OUTLINE_DRAFT_REFUSAL : null);

export const KIKAKU_DOCUMENT_REFUSAL = 'AI のトークンでは、企画書を下書き（role が draft か省いたもの）でしか置けません。提出版の印（提出日・提出先）は人が画面で付けてください';
// 企画に原本を置く・結ぶ本文: role は省くか null か draft だけ（提出版を断る。受け口の読み方がゆるくなっても抜けないよう、許す値で決める）
export const kikakuDocumentRefusal = (input) => (isObject(input) && ![undefined, null, 'draft'].includes(input.role) ? KIKAKU_DOCUMENT_REFUSAL : null);

export const SHOOT_RECORD_REFUSAL = 'AI のトークンでは、撮影日の記録を置くことだけができます。「不要」の判定は人が画面で付けてください';
// 撮影日の記録の本文: notNeeded は省くか false だけ
export const shootRecordRefusal = (input) => (isObject(input) && ![undefined, null, false].includes(input.notNeeded) ? SHOOT_RECORD_REFUSAL : null);

export const SOURCE_UPLOAD_REPLACE_REFUSAL = 'AI のトークンでは、原本を新しく置くことだけができます。直した版（前の版の置き換え）は人が画面で置いてください';
// 原本を上げる問い合わせ: replaces（直した版）を付けない
export const sourceUploadQueryRefusal = (query) => (query && Object.hasOwn(query, 'replaces') ? SOURCE_UPLOAD_REPLACE_REFUSAL : null);

export const KIKAKU_FACT_REFUSAL = 'AI のトークンでは、企画の事実を AI の下書きで足すことだけができます。確かめた印（confirmed）は人が画面で付けてください';
// 企画の事実の本文: confirmed は省くか false だけ
export const kikakuFactRefusal = (input) => (isObject(input) && ![undefined, null, false].includes(input.confirmed) ? KIKAKU_FACT_REFUSAL : null);

export const ARRANGEMENT_REFUSAL = 'AI のトークンでは、手配を仮押さえ（state が hold か省いたもの）でしか入れられません。確定・取消は人が画面で行ってください';
// 手配の本文: state は省くか空か hold だけ
export const arrangementRefusal = (input) => (isObject(input) && ![undefined, null, '', 'hold'].includes(input.state) ? ARRANGEMENT_REFUSAL : null);

export const COMPENSATION_ENTRY_REFUSAL = 'AI のトークンでは、報酬の行を未確認（status が unverified か省いたもの）でしか足せません。確認済みは本人が画面で付けてください';
// 報酬の行を足す本文: 確認済み（reviewed）の行があれば断る。読めない状態の値は受け口が 400 にする（人と同じ誤り）
export const compensationEntryRefusal = (input) => (isObject(input) && Array.isArray(input.entries)
  && input.entries.some((entry) => isObject(entry) && entry.status === 'reviewed')
  ? COMPENSATION_ENTRY_REFUSAL : null);

// AI（サービストークン）の経路か。経路の印 via が service_token か、auth_kind が person 以外なら AI。
// 印の無い identity は、手元の試作（mode が local）だけ人、ほかの mode は AI（付け忘れを人として通さない）
export function isAiIdentity(identity, {mode = 'local'} = {}) {
  if (identity?.via === 'service_token') return true;
  if (identity?.auth_kind != null) return identity.auth_kind !== 'person';
  return Boolean(identity) && mode !== 'local';
}

// パスの型（:名前 は / を含まない1区切り）に、要求のパスが一致するか。resource があれば /api/:resource の区切りをその名前に限る
export function routeMatches({route, resource}, path) {
  const want = route.split('/');
  const got = String(path).split('/');
  if (want.length !== got.length) return false;
  return want.every((part, index) => {
    if (!part.startsWith(':')) return part === got[index];
    if (got[index] === '') return false;
    return part === ':resource' && resource ? got[index] === resource : true;
  });
}

// 許可の一覧で、この書き込みに当たる行（無ければ null）
// stagingOnly の行は、stage が 'staging' のとき（Worker が staging の公開の URL で動いているとき）だけ当たる。分からなければ当てない
export const allowedAiWrite = (method, path, {stage = null} = {}) =>
  AI_WRITE_ALLOWLIST.find((entry) => entry.method === method && (!entry.stagingOnly || stage === 'staging') && routeMatches(entry, path)) ?? null;

// staging の Worker の公開の URL。aiStageOf はこれとぴったり同じときだけ 'staging' を返す（本番・手元・不明は null）
export const STAGING_PUBLIC_ORIGIN = 'https://staging.example.invalid';
export const aiStageOf = (publicOrigin) => (publicOrigin === STAGING_PUBLIC_ORIGIN ? 'staging' : null);

export const aiWriteRefusalMessage = (method, path) =>
  `AI のトークンでは、この受け口（${method} ${path}）に書き込めません。AI に許すのは許可の一覧にある下書き・未確認の登録だけです。人が画面から行ってください`;

// 原本の中身を返す受け口の一覧で、この読み取りに当たる行（無ければ null）
// 末尾の / は落として比べる（/content/ を別の道として通さない。Hono の strict の設定に頼らない）
export const deniedAiRead = (method, path) => {
  if (!READ_METHODS.has(String(method).toUpperCase())) return null;
  const trimmed = String(path).replace(/\/+$/, '');
  return AI_ORIGINAL_CONTENT_DENYLIST.find((entry) => routeMatches(entry, trimmed)) ?? null;
};

// 方法とパスだけでの判定。{ai: AI の経路か, refusal: 断る文か null, body: 本文を見る決まり（無ければ null）}
export function aiWriteCheck(identity, method, path, {mode = 'local', stage = null} = {}) {
  const verb = String(method).toUpperCase();
  const ai = isAiIdentity(identity, {mode});
  if (!ai) return {ai, refusal: null, body: null};
  if (READ_METHODS.has(verb)) return {ai, refusal: deniedAiRead(verb, path) ? AI_ORIGINAL_CONTENT_REFUSAL : null, body: null};
  const entry = allowedAiWrite(verb, path, {stage});
  return entry ? {ai, refusal: null, body: entry.body ?? null, query: entry.query ?? null} : {ai, refusal: aiWriteRefusalMessage(verb, path), body: null, query: null};
}

// 断る文（通すなら null）。人の経路・原本の中身でない読み取り・一覧にある書き込みは通す（本文を見る決まりは含めない。aiWriteCheck の body）
export const aiWriteRefusal = (identity, method, path, options) => aiWriteCheck(identity, method, path, options).refusal;
