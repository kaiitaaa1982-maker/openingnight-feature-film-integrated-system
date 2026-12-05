-- 業務データの置き場（R2）の同期の記録（会社ルートの plans/2026-11-30-business-data-versions.md の手順4。要件 docs/requirements/core/data-platform.md の FR-CORE-DATA-082〜086）。
-- 足すだけの移行: 1表と、その表だけの索引・トリガーを作る。既存の表の列・制約・トリガーは変えない。名前は時刻つき（docs/rules/database.md）。
--
-- business_data_sync_runs: 代表の PC の同期（ドライブ → R2 → システム。1時間ごと）が終わるたびに1行。「置き場」の画面が最後の同期と止まりを出す。
--   ran_at は同期を始めた日時（ISO 8601・時差つき。PC の時計）。件数だけを持ち、ファイル名・キー・中身は持たない。
--   status は ok（済んだ）か failed（止まった）。failed のときは止まった段（stage）を持つ。追記だけ（変更・削除はできない）。
--
-- トリガーの本体に CASE を書かない。形の CHECK は GLOB と typeof を使わない。

CREATE TABLE IF NOT EXISTS business_data_sync_runs (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 ran_at TEXT NOT NULL CHECK(length(ran_at) BETWEEN 20 AND 40 AND substr(ran_at,5,1)='-' AND substr(ran_at,8,1)='-' AND substr(ran_at,11,1)='T'),
 status TEXT NOT NULL CHECK(status IN ('ok','failed')),
 stage TEXT CHECK(stage IS NULL OR stage IN ('upload','versions','import')),
 uploaded_new INTEGER NOT NULL DEFAULT 0 CHECK(uploaded_new>=0),
 replaced INTEGER NOT NULL DEFAULT 0 CHECK(replaced>=0),
 unchanged INTEGER NOT NULL DEFAULT 0 CHECK(unchanged>=0),
 imported_new INTEGER NOT NULL DEFAULT 0 CHECK(imported_new>=0),
 versions_new INTEGER NOT NULL DEFAULT 0 CHECK(versions_new>=0),
 rejected INTEGER NOT NULL DEFAULT 0 CHECK(rejected>=0),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK((status='ok' AND stage IS NULL) OR (status='failed' AND stage IS NOT NULL)),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
CREATE INDEX IF NOT EXISTS business_data_sync_runs_org ON business_data_sync_runs(org_id,id);
CREATE TRIGGER IF NOT EXISTS business_data_sync_runs_no_update BEFORE UPDATE ON business_data_sync_runs BEGIN SELECT RAISE(ABORT,'同期の記録は変更できません'); END;
CREATE TRIGGER IF NOT EXISTS business_data_sync_runs_no_delete BEFORE DELETE ON business_data_sync_runs BEGIN SELECT RAISE(ABORT,'同期の記録は削除できません'); END;
