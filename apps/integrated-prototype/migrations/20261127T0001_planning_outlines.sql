-- 企画の骨子（会社ルートの plans/2026-11-23-kikaku-outline.md の決定ログ 2026-11-26。要件 docs/requirements/planning/kikaku-outline.md）。
-- 足すだけの移行: 2表と、その表だけのトリガーを作る。既存の表の列・制約・トリガーは変えない。
--
-- planning_outline_versions: 骨子の節（ひとこと logline・座組とお金 deal・体制 team・方向 direction・回収 recoup・次 next）ごとの版。
--   案件×節ごとの連番で追加だけ（上書きしない）。版の番号の取り合いはトリガーが断る（受け口が 409 にする）。
--   kind は版を足した操作（edit＝行を足す・直す・消す、done＝「次」の行の済みの付け外し）。
-- planning_outline_lines: 版ごとの箇条書きの行。行ごとに AI の下書き（ai_draft）／人が確かめた（human_confirmed）の印と、
--   済み（done。「次」の節だけ）を持つ。節は版から写して持ち、版との外部キーで節が食い違わないことを DB が守る。
--   金額は行の文字として持つだけ（数字の正本は試算の版。骨子に数字の列を作らない）。
--
-- トリガーの本体に CASE を書かない。形の CHECK は GLOB を使わない。手元の SQLite（src/db.mjs）は作るだけの文なので毎回当てる。

CREATE TABLE IF NOT EXISTS planning_outline_versions (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 section TEXT NOT NULL CHECK(section IN ('logline','deal','team','direction','recoup','next')),
 revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision>0),
 kind TEXT NOT NULL CHECK(kind IN ('edit','done')),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id), UNIQUE(org_id,id,section), UNIQUE(org_id,project_id,section,revision),
 CHECK(kind='edit' OR section='next'),
 FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS planning_outline_versions_sequence BEFORE INSERT ON planning_outline_versions
 WHEN NEW.revision<>(SELECT COALESCE(MAX(v.revision),0)+1 FROM planning_outline_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.section=NEW.section)
 BEGIN SELECT RAISE(ABORT,'stale planning outline'); END;
CREATE TRIGGER IF NOT EXISTS planning_outline_versions_no_update BEFORE UPDATE ON planning_outline_versions BEGIN SELECT RAISE(ABORT,'planning record immutable'); END;
CREATE TRIGGER IF NOT EXISTS planning_outline_versions_no_delete BEFORE DELETE ON planning_outline_versions BEGIN SELECT RAISE(ABORT,'planning record immutable'); END;
CREATE INDEX IF NOT EXISTS planning_outline_versions_author_idx ON planning_outline_versions(org_id,created_by);

CREATE TABLE IF NOT EXISTS planning_outline_lines (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 version_id INTEGER NOT NULL,
 section TEXT NOT NULL CHECK(section IN ('logline','deal','team','direction','recoup','next')),
 position INTEGER NOT NULL CHECK(typeof(position)='integer' AND position BETWEEN 1 AND 30),
 body TEXT NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 500),
 state TEXT NOT NULL CHECK(state IN ('ai_draft','human_confirmed')),
 done INTEGER NOT NULL DEFAULT 0 CHECK(done IN (0,1)),
 UNIQUE(org_id,version_id,position),
 CHECK(done=0 OR section='next'),
 FOREIGN KEY(org_id,version_id,section) REFERENCES planning_outline_versions(org_id,id,section)
);
CREATE TRIGGER IF NOT EXISTS planning_outline_lines_no_update BEFORE UPDATE ON planning_outline_lines BEGIN SELECT RAISE(ABORT,'planning record immutable'); END;
CREATE TRIGGER IF NOT EXISTS planning_outline_lines_no_delete BEFORE DELETE ON planning_outline_lines BEGIN SELECT RAISE(ABORT,'planning record immutable'); END;
