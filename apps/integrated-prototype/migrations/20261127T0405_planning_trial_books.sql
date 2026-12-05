-- 企画の売上試算の写し（xlsx から読んだ値。作品ごとのシナリオの比較の元。要件 docs/requirements/planning/trial-compare.md、会社ルートの plans/2026-11-27-work-scenario-compare.md）。
-- 足すだけの移行: 4表を作る。既存の表の列・制約は変えない。
-- 企画の画面で入れる3段の型の試算（移行 0050 の planning_trial_versions。入力を持ち、計算は毎回）とは別に持つ。
-- 4シートの型の試算は3段の型の入力（販売の型ごとの率・窓口の行）に写せないので、読んだ値（シナリオごとの結果）を持つ。
--
-- planning_trial_books: 案件ごとの試算の写しの版。連番で追記だけ（直すときは新しい版）。元の xlsx は共通の原本の表（source_documents）の行を指す。
--   同じ案件で同じ原本から2つの版を作らない（UNIQUE）
--   form は読んだ試算の形（4シートの型 four_sheet・3段の型 three_stage）。horizon は回収スケジュールの月の範囲
-- planning_trial_book_scenarios: 版の中のシナリオ（試算の列）。名前は試算に書いてあるまま（even・good・MAX へ読み替えない）。
--   権利元収入と総事業費は試算の要約のシートの値（セルごとに円へ丸めた値）
-- planning_trial_book_channels: シナリオごとの流通の内訳（要約のシートの行。和は権利元収入とセルごとの丸めの差まで。アプリが確かめる）
-- planning_trial_book_months: シナリオごとの月の入金と出資（回収スケジュールの行。0 の月は持たない）
-- 比較（損益・回収率・粗利率・回収できる月）は持たない。読むたびに試算の版と予算書の版から計算する
-- 4表とも追記だけ（UPDATE・DELETE をトリガーで断る）

CREATE TABLE IF NOT EXISTS planning_trial_books (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 version_no INTEGER NOT NULL CHECK(typeof(version_no)='integer' AND version_no>0),
 form TEXT NOT NULL CHECK(form IN ('four_sheet','three_stage')),
 document_id INTEGER NOT NULL,
 horizon_from TEXT NOT NULL CHECK(length(horizon_from)=7 AND substr(horizon_from,5,1)='-'
  AND ltrim(substr(horizon_from,1,4)||substr(horizon_from,6,2),'0123456789')='' AND substr(horizon_from,6,2) BETWEEN '01' AND '12'),
 horizon_to TEXT NOT NULL CHECK(length(horizon_to)=7 AND substr(horizon_to,5,1)='-'
  AND ltrim(substr(horizon_to,1,4)||substr(horizon_to,6,2),'0123456789')='' AND substr(horizon_to,6,2) BETWEEN '01' AND '12'),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(horizon_to>=horizon_from),
 UNIQUE(org_id,id), UNIQUE(org_id,project_id,version_no), UNIQUE(org_id,project_id,id), UNIQUE(org_id,project_id,document_id),
 FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
 FOREIGN KEY(org_id,document_id) REFERENCES source_documents(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS planning_trial_books_sequence BEFORE INSERT ON planning_trial_books
 WHEN NEW.version_no<>(SELECT COALESCE(MAX(v.version_no),0)+1 FROM planning_trial_books v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id)
 BEGIN SELECT RAISE(ABORT,'stale trial book'); END;
CREATE TRIGGER IF NOT EXISTS planning_trial_books_no_update BEFORE UPDATE ON planning_trial_books BEGIN SELECT RAISE(ABORT,'trial book immutable'); END;
CREATE TRIGGER IF NOT EXISTS planning_trial_books_no_delete BEFORE DELETE ON planning_trial_books BEGIN SELECT RAISE(ABORT,'trial book immutable'); END;
CREATE INDEX IF NOT EXISTS planning_trial_books_author_idx ON planning_trial_books(org_id,created_by);
CREATE INDEX IF NOT EXISTS planning_trial_books_document_idx ON planning_trial_books(org_id,document_id);

CREATE TABLE IF NOT EXISTS planning_trial_book_scenarios (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 version_id INTEGER NOT NULL,
 scenario_no INTEGER NOT NULL CHECK(typeof(scenario_no)='integer' AND scenario_no BETWEEN 1 AND 12),
 label TEXT NOT NULL CHECK(length(trim(label)) BETWEEN 1 AND 200),
 schedule_label TEXT NOT NULL CHECK(length(trim(schedule_label)) BETWEEN 1 AND 200),
 revenue_yen INTEGER NOT NULL CHECK(typeof(revenue_yen)='integer' AND revenue_yen BETWEEN -9007199254740991 AND 9007199254740991),
 total_cost_yen INTEGER NOT NULL CHECK(typeof(total_cost_yen)='integer' AND total_cost_yen BETWEEN 1 AND 9007199254740991),
 UNIQUE(org_id,version_id,scenario_no),
 FOREIGN KEY(org_id,project_id,version_id) REFERENCES planning_trial_books(org_id,project_id,id)
);
CREATE TRIGGER IF NOT EXISTS planning_trial_book_scenarios_no_update BEFORE UPDATE ON planning_trial_book_scenarios BEGIN SELECT RAISE(ABORT,'trial book immutable'); END;
CREATE TRIGGER IF NOT EXISTS planning_trial_book_scenarios_no_delete BEFORE DELETE ON planning_trial_book_scenarios BEGIN SELECT RAISE(ABORT,'trial book immutable'); END;
CREATE INDEX IF NOT EXISTS planning_trial_book_scenarios_version_idx ON planning_trial_book_scenarios(org_id,project_id,version_id);

CREATE TABLE IF NOT EXISTS planning_trial_book_channels (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 version_id INTEGER NOT NULL,
 scenario_no INTEGER NOT NULL,
 line_no INTEGER NOT NULL CHECK(typeof(line_no)='integer' AND line_no BETWEEN 1 AND 40),
 label TEXT NOT NULL CHECK(length(trim(label)) BETWEEN 1 AND 200),
 amount_yen INTEGER NOT NULL CHECK(typeof(amount_yen)='integer' AND amount_yen BETWEEN -9007199254740991 AND 9007199254740991),
 UNIQUE(org_id,version_id,scenario_no,line_no),
 FOREIGN KEY(org_id,version_id,scenario_no) REFERENCES planning_trial_book_scenarios(org_id,version_id,scenario_no)
);
CREATE TRIGGER IF NOT EXISTS planning_trial_book_channels_no_update BEFORE UPDATE ON planning_trial_book_channels BEGIN SELECT RAISE(ABORT,'trial book immutable'); END;
CREATE TRIGGER IF NOT EXISTS planning_trial_book_channels_no_delete BEFORE DELETE ON planning_trial_book_channels BEGIN SELECT RAISE(ABORT,'trial book immutable'); END;

CREATE TABLE IF NOT EXISTS planning_trial_book_months (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 version_id INTEGER NOT NULL,
 scenario_no INTEGER NOT NULL,
 month TEXT NOT NULL CHECK(length(month)=7 AND substr(month,5,1)='-'
  AND ltrim(substr(month,1,4)||substr(month,6,2),'0123456789')='' AND substr(month,6,2) BETWEEN '01' AND '12'),
 paid_in_yen INTEGER NOT NULL CHECK(typeof(paid_in_yen)='integer' AND paid_in_yen BETWEEN 0 AND 9007199254740991),
 investment_yen INTEGER NOT NULL CHECK(typeof(investment_yen)='integer' AND investment_yen BETWEEN 0 AND 9007199254740991),
 CHECK(paid_in_yen>0 OR investment_yen>0),
 UNIQUE(org_id,version_id,scenario_no,month),
 FOREIGN KEY(org_id,version_id,scenario_no) REFERENCES planning_trial_book_scenarios(org_id,version_id,scenario_no)
);
CREATE TRIGGER IF NOT EXISTS planning_trial_book_months_no_update BEFORE UPDATE ON planning_trial_book_months BEGIN SELECT RAISE(ABORT,'trial book immutable'); END;
CREATE TRIGGER IF NOT EXISTS planning_trial_book_months_no_delete BEFORE DELETE ON planning_trial_book_months BEGIN SELECT RAISE(ABORT,'trial book immutable'); END;
