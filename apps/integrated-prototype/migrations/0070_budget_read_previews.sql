-- 予算書の読み取りの定義の版の予行（会社ルートの plans/2026-11-12-ingest-definitions.md の手順5。要件 docs/requirements/planning/budget-book.md の FR-PLAN-BUDGET-046）。
-- 足すだけの移行: 1表と、その表だけのトリガーを作る。既存の表の列・制約・トリガーは変えない。番号 0070 は仮（調整役が決める。0062〜0065 は別の枝の予約、0068・0069 は現場の記録 #318）。
--
-- budget_read_previews: 定義の版で見本の原本（予算書 xlsx）を読んだ予行の記録。版ごとの連番で追記だけ。
--   見本の原本は共通の原本の表（source_documents。移行 0025）に置き、ここはその ID を指す（原本を持たない）。
--   result_hash は読んだ結果（明細・原本の合計・検査）の SHA-256。baseline_read_version_id は比べた使用中の版（同じ定義の使用中の版が無ければ NULL）。
--   summary_json は件数と判定だけ（明細の数・読めない件数・区分が変わる件数・総合計の照合の合否など）。金額と行の文字は持たない（変わる行は見本から読み直して出す）。
--   承認の受け口は、最後の予行を見た人だけが承認できるように、この表の最後の回を確かめる（アプリが守る）。
--
-- トリガーの本体に CASE を書かない。決まりごとに WHEN 句のトリガーを1本ずつ作る。形の CHECK は GLOB を使わない。手元の SQLite（src/db.mjs）は作るだけの文なので毎回当てる。

CREATE TABLE IF NOT EXISTS budget_read_previews (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 read_version_id INTEGER NOT NULL,
 run_no INTEGER NOT NULL CHECK(typeof(run_no)='integer' AND run_no>0),
 source_document_id INTEGER NOT NULL,
 baseline_read_version_id INTEGER,
 result_hash TEXT NOT NULL CHECK(length(result_hash)=64 AND ltrim(result_hash,'0123456789abcdef')=''),
 summary_json TEXT NOT NULL CHECK(length(summary_json) BETWEEN 2 AND 4096 AND json_valid(summary_json) AND json_type(summary_json)='object'),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id), UNIQUE(org_id,read_version_id,run_no),
 FOREIGN KEY(org_id,read_version_id) REFERENCES budget_read_versions(org_id,id),
 FOREIGN KEY(org_id,baseline_read_version_id) REFERENCES budget_read_versions(org_id,id),
 FOREIGN KEY(org_id,source_document_id) REFERENCES source_documents(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS budget_read_previews_sequence BEFORE INSERT ON budget_read_previews
 WHEN NEW.run_no<>(SELECT COALESCE(MAX(p.run_no),0)+1 FROM budget_read_previews p WHERE p.org_id=NEW.org_id AND p.read_version_id=NEW.read_version_id)
 BEGIN SELECT RAISE(ABORT,'stale budget read preview'); END;
CREATE TRIGGER IF NOT EXISTS budget_read_previews_no_update BEFORE UPDATE ON budget_read_previews BEGIN SELECT RAISE(ABORT,'budget read record immutable'); END;
CREATE TRIGGER IF NOT EXISTS budget_read_previews_no_delete BEFORE DELETE ON budget_read_previews BEGIN SELECT RAISE(ABORT,'budget read record immutable'); END;
CREATE INDEX IF NOT EXISTS budget_read_previews_document_idx ON budget_read_previews(org_id,source_document_id);
CREATE INDEX IF NOT EXISTS budget_read_previews_baseline_idx ON budget_read_previews(org_id,baseline_read_version_id);
CREATE INDEX IF NOT EXISTS budget_read_previews_author_idx ON budget_read_previews(org_id,created_by);
