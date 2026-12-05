-- 原本の版の結び（FR-CORE-DATA-071。会社ルートの plans/2026-11-22-source-viewer.md の手順4b・Q7）。
-- 足すだけの移行: 1表と、その表だけのトリガーを作る。既存の表の列・制約・トリガーは変えない。
--
-- source_document_revisions: 「直した版を置く」で足した新しい版（document_id）と、それが置き換えた前の版（previous_id）の結び。追加だけ。
--   原本は両方とも source_documents（0025）の行で、中身・名前・場所はそちらが持つ。前の版の行は消さず、変えない。
--   1通の原本から新しい版は1つだけ（UNIQUE(org_id,previous_id)。同じ原本に2人が同時に置いても片方は断られ、鎖が分かれない）。
--   新しい版は1通の前の版しか持たない（UNIQUE(org_id,document_id)）。新しい版は前の版より後に受け取った行（document_id>previous_id。輪を作らない）。
--   組織をまたいで結ばない（外部キーを (org_id,id) で張る）。外の置き場（external）の原本どうしだけを結ぶ（inline は画面から版を置けない）。
--   業務の結び付き（許可申請・撮影の記録・企画など）は付け替えない。古い版を指したまま、画面で「新しい版があります」と出す（Q8）。
--
-- トリガーの本体に CASE を書かない。形の CHECK は GLOB と typeof を使わない。

CREATE TABLE IF NOT EXISTS source_document_revisions (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 previous_id INTEGER NOT NULL,
 document_id INTEGER NOT NULL,
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,previous_id),
 UNIQUE(org_id,document_id),
 CHECK(document_id>previous_id),
 FOREIGN KEY(org_id,previous_id) REFERENCES source_documents(org_id,id),
 FOREIGN KEY(org_id,document_id) REFERENCES source_documents(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);

CREATE INDEX IF NOT EXISTS source_document_revisions_author ON source_document_revisions(org_id,created_by);

CREATE TRIGGER IF NOT EXISTS source_document_revisions_no_update BEFORE UPDATE ON source_document_revisions
BEGIN SELECT RAISE(ABORT,'原本の版の結びは変更できません'); END;
CREATE TRIGGER IF NOT EXISTS source_document_revisions_no_delete BEFORE DELETE ON source_document_revisions
BEGIN SELECT RAISE(ABORT,'原本の版の結びは削除できません'); END;
CREATE TRIGGER IF NOT EXISTS source_document_revisions_external_only BEFORE INSERT ON source_document_revisions
WHEN EXISTS(SELECT 1 FROM source_documents WHERE org_id=NEW.org_id AND id IN (NEW.previous_id,NEW.document_id) AND storage<>'external')
BEGIN SELECT RAISE(ABORT,'外の置き場の原本だけ版を重ねられます'); END;
