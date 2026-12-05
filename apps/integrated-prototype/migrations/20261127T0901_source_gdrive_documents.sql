-- Google の文書の目印（FR-CORE-DATA-076。会社ルートの plans/2026-11-22-source-viewer.md の手順8、手順書17 の手順12e）。
-- 足すだけの移行: 1表と、その表だけのトリガーを作る。既存の表の列・制約・トリガーは変えない。
--
-- source_gdrive_documents: ドライブの Google のドキュメント・スプレッドシート・スライドの目印（○○.gdoc など）の場所と、
--   ドライブのファイル ID・最終更新の時刻・写しの種類。代表の PC の同期の道具（core scripts/ops/business-data-gdrive.mjs）が手元に書く
--   gdrive-index-*.tsv を、管理者が取り込んだ行。追加だけ（上書き・削除しない）。
--   写しのキー（derived/v1/gdrive/<ファイル ID>/<最終更新>/view.docx など）は持たない。受け口がこの行から作る（derived-copy-model.mjs の gdriveKey）。
--   revision は同じ文書（org_id・file_id）の中の取り込みの連番（1から。飛び・重なりはトリガーと UNIQUE が断る）。場所を A→B→A と戻しても行が足せる。
--   いまの行は、最終更新がいちばん新しい行のうち revision の大きい行（同じ最終更新で場所が違えば、後から取り込んだ場所が勝つ）。古い版の写しを引く経路は作らない。
--   modified_time は UTC・ミリ秒までの ISO 8601（2026-11-27T01:02:03.456Z。24字）に揃えて持ち、文字の並びで新しさを比べる。
--   組織は取り込みを流した管理者の組織（サーバーが決める）。組織をまたいで結ばない（外部キーを (org_id,user_id) で張る）。
--
-- トリガーの本体に CASE を書かない。形の CHECK は GLOB と typeof を使わない。

CREATE TABLE IF NOT EXISTS source_gdrive_documents (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 file_id TEXT NOT NULL CHECK(length(file_id) BETWEEN 10 AND 128),
 revision INTEGER NOT NULL CHECK(revision>0),
 location TEXT NOT NULL CHECK(substr(location,1,8)='current/' AND length(location) BETWEEN 9 AND 1024),
 kind TEXT NOT NULL CHECK(kind IN ('docx','xlsx','pptx')),
 modified_time TEXT NOT NULL CHECK(length(modified_time)=24 AND substr(modified_time,11,1)='T' AND substr(modified_time,24,1)='Z'),
 imported_by INTEGER NOT NULL,
 imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,file_id,revision),
 FOREIGN KEY(org_id,imported_by) REFERENCES memberships(org_id,user_id)
);

CREATE INDEX IF NOT EXISTS source_gdrive_documents_author ON source_gdrive_documents(org_id,imported_by);

CREATE TRIGGER IF NOT EXISTS source_gdrive_documents_sequence BEFORE INSERT ON source_gdrive_documents
 WHEN NEW.revision<>(SELECT COALESCE(MAX(g.revision),0)+1 FROM source_gdrive_documents g WHERE g.org_id=NEW.org_id AND g.file_id=NEW.file_id)
BEGIN SELECT RAISE(ABORT,'Google の文書の目印の連番が飛んでいます'); END;
CREATE TRIGGER IF NOT EXISTS source_gdrive_documents_no_update BEFORE UPDATE ON source_gdrive_documents
BEGIN SELECT RAISE(ABORT,'Google の文書の目印は変更できません'); END;
CREATE TRIGGER IF NOT EXISTS source_gdrive_documents_no_delete BEFORE DELETE ON source_gdrive_documents
BEGIN SELECT RAISE(ABORT,'Google の文書の目印は削除できません'); END;
