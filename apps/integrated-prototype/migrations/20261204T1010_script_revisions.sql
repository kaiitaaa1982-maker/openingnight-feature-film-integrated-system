-- 台本の稿（改稿）の版と、ロケ香盤・予算の見通し・進言の記録（要件 docs/requirements/production/line-producer-outlook.md の FR-PROD-LPO-001〜044。
-- 会社ルートの plans/2026-12-04-line-producer-outlook.md の手順2）。
-- 足すだけの移行: 8表と、その表だけのトリガーを作る。既存の表の列・制約・トリガーは変えない。
-- どの表も追記だけ（書き換え・削除はトリガーで止める）。現在の値は、最新の行から導く。見通しの数は保存しない（読むたびに計算する）。進言だけが、出した時点の結果を固定して残す。
--
-- script_revisions: 作品ごとの稿の版（連番）。登録した全シーンの数（scene_count）を頭に持ち、シーンの行がそれを超えないようにする。既存の scenes（日程の確定が作る行）には触れない。
-- script_revision_scenes: 稿の1シーン。登場順（ord）は1から飛ばずに並べる。昼夜は D・N・DN、尺と頁は正の整数か NULL（読めない値を 0 で埋めない）。
-- script_revision_scene_roles: シーンに出る役の名前（台本の cast の並び）。個人名・ギャラ・連絡先は持たない。
-- script_scene_matches: S# が動いた場面を、人が前の稿の S# に結ぶ（kind='same'）か、新しい場面と決める（kind='new'）記録。前の稿とは、1つ前の版だけ。
-- budget_driver_marks: 予算書の行が、台本から数えたどの量に比例するかの印（driver='fixed' は印を外す）。予算書の版ごと・作品ごと。
-- budget_outlook_settings: 見通しの基準稿と、1日の撮影分（分）の前提。予算書の版ごと・作品ごと。
-- outlook_advices: 進言。稿・予算書の版・基準稿・前提・見通しの結果・工夫の案・本文を、出した時点で固定する。
--
-- 予算書の版の案件と、作品の案件は同じでなければならない（トリガー）。
-- トリガーの本体に CASE を書かない。決まりごとに WHEN 句のトリガーを1本ずつ作る。形の CHECK は GLOB を使わない。

CREATE TABLE IF NOT EXISTS script_revisions (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 revision_no INTEGER NOT NULL CHECK(typeof(revision_no)='integer' AND revision_no>0),
 label TEXT NOT NULL CHECK(length(trim(label)) BETWEEN 1 AND 100),
 received_on TEXT CHECK(received_on IS NULL OR (length(received_on)=10 AND substr(received_on,5,1)='-' AND substr(received_on,8,1)='-'
   AND ltrim(substr(received_on,1,4)||substr(received_on,6,2)||substr(received_on,9,2),'0123456789')=''
   AND substr(received_on,6,2) BETWEEN '01' AND '12' AND substr(received_on,9,2) BETWEEN '01' AND '31')),
 note TEXT CHECK(note IS NULL OR length(trim(note)) BETWEEN 1 AND 1000),
 source_document_id INTEGER,
 scene_count INTEGER NOT NULL CHECK(typeof(scene_count)='integer' AND scene_count BETWEEN 1 AND 500),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id), UNIQUE(org_id,work_id,revision_no), UNIQUE(org_id,work_id,id),
 FOREIGN KEY(org_id,work_id) REFERENCES works(org_id,id),
 FOREIGN KEY(org_id,source_document_id) REFERENCES source_documents(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS script_revisions_sequence BEFORE INSERT ON script_revisions
 WHEN NEW.revision_no<>(SELECT COALESCE(MAX(r.revision_no),0)+1 FROM script_revisions r WHERE r.org_id=NEW.org_id AND r.work_id=NEW.work_id)
 BEGIN SELECT RAISE(ABORT,'stale script revision'); END;
CREATE TRIGGER IF NOT EXISTS script_revisions_no_update BEFORE UPDATE ON script_revisions BEGIN SELECT RAISE(ABORT,'script revision record immutable'); END;
CREATE TRIGGER IF NOT EXISTS script_revisions_no_delete BEFORE DELETE ON script_revisions BEGIN SELECT RAISE(ABORT,'script revision record immutable'); END;
CREATE INDEX IF NOT EXISTS script_revisions_author_idx ON script_revisions(org_id,created_by);
CREATE INDEX IF NOT EXISTS script_revisions_document_idx ON script_revisions(org_id,source_document_id);

CREATE TABLE IF NOT EXISTS script_revision_scenes (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 revision_id INTEGER NOT NULL,
 ord INTEGER NOT NULL CHECK(typeof(ord)='integer' AND ord BETWEEN 1 AND 500),
 scene_no TEXT NOT NULL CHECK(length(trim(scene_no)) BETWEEN 1 AND 80),
 day_night TEXT CHECK(day_night IS NULL OR day_night IN ('D','N','DN')),
 location TEXT CHECK(location IS NULL OR length(trim(location)) BETWEEN 1 AND 300),
 synopsis TEXT CHECK(synopsis IS NULL OR length(trim(synopsis)) BETWEEN 1 AND 1000),
 estimated_minutes INTEGER CHECK(estimated_minutes IS NULL OR (typeof(estimated_minutes)='integer' AND estimated_minutes BETWEEN 1 AND 10000)),
 page_eighths INTEGER CHECK(page_eighths IS NULL OR (typeof(page_eighths)='integer' AND page_eighths BETWEEN 1 AND 100000)),
 UNIQUE(org_id,id), UNIQUE(org_id,revision_id,id), UNIQUE(org_id,revision_id,ord), UNIQUE(org_id,revision_id,scene_no),
 FOREIGN KEY(org_id,work_id,revision_id) REFERENCES script_revisions(org_id,work_id,id)
);
-- 登場順は1から飛ばずに並べ、登録した全シーンの数を超えない
CREATE TRIGGER IF NOT EXISTS script_revision_scenes_order BEFORE INSERT ON script_revision_scenes
 WHEN NEW.ord<>(SELECT COALESCE(MAX(s.ord),0)+1 FROM script_revision_scenes s WHERE s.org_id=NEW.org_id AND s.revision_id=NEW.revision_id)
 BEGIN SELECT RAISE(ABORT,'script scene order must be consecutive'); END;
CREATE TRIGGER IF NOT EXISTS script_revision_scenes_within_count BEFORE INSERT ON script_revision_scenes
 WHEN NEW.ord>(SELECT r.scene_count FROM script_revisions r WHERE r.org_id=NEW.org_id AND r.id=NEW.revision_id)
 BEGIN SELECT RAISE(ABORT,'script scene exceeds the registered scene count'); END;
CREATE TRIGGER IF NOT EXISTS script_revision_scenes_no_update BEFORE UPDATE ON script_revision_scenes BEGIN SELECT RAISE(ABORT,'script revision record immutable'); END;
CREATE TRIGGER IF NOT EXISTS script_revision_scenes_no_delete BEFORE DELETE ON script_revision_scenes BEGIN SELECT RAISE(ABORT,'script revision record immutable'); END;

CREATE TABLE IF NOT EXISTS script_revision_scene_roles (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 revision_id INTEGER NOT NULL,
 scene_id INTEGER NOT NULL,
 ord INTEGER NOT NULL CHECK(typeof(ord)='integer' AND ord BETWEEN 1 AND 60),
 role_name TEXT NOT NULL CHECK(length(trim(role_name)) BETWEEN 1 AND 120),
 UNIQUE(org_id,id), UNIQUE(org_id,scene_id,ord), UNIQUE(org_id,scene_id,role_name),
 FOREIGN KEY(org_id,revision_id,scene_id) REFERENCES script_revision_scenes(org_id,revision_id,id)
);
CREATE TRIGGER IF NOT EXISTS script_revision_scene_roles_order BEFORE INSERT ON script_revision_scene_roles
 WHEN NEW.ord<>(SELECT COALESCE(MAX(r.ord),0)+1 FROM script_revision_scene_roles r WHERE r.org_id=NEW.org_id AND r.scene_id=NEW.scene_id)
 BEGIN SELECT RAISE(ABORT,'script scene role order must be consecutive'); END;
CREATE TRIGGER IF NOT EXISTS script_revision_scene_roles_no_update BEFORE UPDATE ON script_revision_scene_roles BEGIN SELECT RAISE(ABORT,'script revision record immutable'); END;
CREATE TRIGGER IF NOT EXISTS script_revision_scene_roles_no_delete BEFORE DELETE ON script_revision_scene_roles BEGIN SELECT RAISE(ABORT,'script revision record immutable'); END;

CREATE TABLE IF NOT EXISTS script_scene_matches (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 revision_id INTEGER NOT NULL,
 scene_no TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('same','new')),
 prev_revision_id INTEGER,
 prev_scene_no TEXT,
 matched_by INTEGER NOT NULL,
 matched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id),
 CHECK((kind='same' AND prev_revision_id IS NOT NULL AND prev_scene_no IS NOT NULL) OR (kind='new' AND prev_revision_id IS NULL AND prev_scene_no IS NULL)),
 FOREIGN KEY(org_id,work_id,revision_id) REFERENCES script_revisions(org_id,work_id,id),
 FOREIGN KEY(org_id,revision_id,scene_no) REFERENCES script_revision_scenes(org_id,revision_id,scene_no),
 FOREIGN KEY(org_id,prev_revision_id,prev_scene_no) REFERENCES script_revision_scenes(org_id,revision_id,scene_no),
 FOREIGN KEY(org_id,matched_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS script_scene_matches_no_update BEFORE UPDATE ON script_scene_matches BEGIN SELECT RAISE(ABORT,'script revision record immutable'); END;
CREATE TRIGGER IF NOT EXISTS script_scene_matches_no_delete BEFORE DELETE ON script_scene_matches BEGIN SELECT RAISE(ABORT,'script revision record immutable'); END;
-- 結ぶ先は、同じ作品の1つ前の版だけ
CREATE TRIGGER IF NOT EXISTS script_scene_matches_previous BEFORE INSERT ON script_scene_matches
 WHEN NEW.kind='same' AND NOT EXISTS(SELECT 1 FROM script_revisions a JOIN script_revisions b ON b.org_id=a.org_id AND b.work_id=a.work_id AND b.revision_no=a.revision_no-1
   WHERE a.org_id=NEW.org_id AND a.id=NEW.revision_id AND b.id=NEW.prev_revision_id)
 BEGIN SELECT RAISE(ABORT,'scene match must point to the previous revision'); END;
CREATE INDEX IF NOT EXISTS script_scene_matches_revision_idx ON script_scene_matches(org_id,revision_id,scene_no);
CREATE INDEX IF NOT EXISTS script_scene_matches_user_idx ON script_scene_matches(org_id,matched_by);
CREATE INDEX IF NOT EXISTS script_scene_matches_work_idx ON script_scene_matches(org_id,work_id);
CREATE INDEX IF NOT EXISTS script_scene_matches_prev_idx ON script_scene_matches(org_id,prev_revision_id,prev_scene_no);

CREATE TABLE IF NOT EXISTS budget_driver_marks (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 budget_version_id INTEGER NOT NULL,
 category_code TEXT NOT NULL CHECK(category_code IN ('A','B','C','D','E','F','G','H','I','J','K')),
 line_no INTEGER NOT NULL CHECK(typeof(line_no)='integer' AND line_no BETWEEN 1 AND 1000),
 driver TEXT NOT NULL CHECK(driver IN ('fixed','scene_count','total_minutes','location_count','night_scenes','cast_count','shoot_days','cast_person_days','props_count','props_vehicle')),
 basis TEXT CHECK(basis IS NULL OR basis IN ('ratio','qty')),
 marked_by INTEGER NOT NULL,
 marked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id),
 CHECK((driver='fixed' AND basis IS NULL) OR (driver<>'fixed' AND basis IS NOT NULL)),
 FOREIGN KEY(org_id,work_id) REFERENCES works(org_id,id),
 FOREIGN KEY(org_id,budget_version_id,category_code,line_no) REFERENCES budget_version_lines(org_id,version_id,category_code,line_no),
 FOREIGN KEY(org_id,marked_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS budget_driver_marks_no_update BEFORE UPDATE ON budget_driver_marks BEGIN SELECT RAISE(ABORT,'outlook record immutable'); END;
CREATE TRIGGER IF NOT EXISTS budget_driver_marks_no_delete BEFORE DELETE ON budget_driver_marks BEGIN SELECT RAISE(ABORT,'outlook record immutable'); END;
CREATE TRIGGER IF NOT EXISTS budget_driver_marks_same_project BEFORE INSERT ON budget_driver_marks
 WHEN NOT EXISTS(SELECT 1 FROM budget_versions v JOIN works w ON w.org_id=v.org_id AND w.project_id=v.project_id WHERE v.org_id=NEW.org_id AND v.id=NEW.budget_version_id AND w.id=NEW.work_id)
 BEGIN SELECT RAISE(ABORT,'budget version must belong to the work project'); END;
CREATE INDEX IF NOT EXISTS budget_driver_marks_line_idx ON budget_driver_marks(org_id,work_id,budget_version_id,category_code,line_no);
CREATE INDEX IF NOT EXISTS budget_driver_marks_version_idx ON budget_driver_marks(org_id,budget_version_id,category_code,line_no);
CREATE INDEX IF NOT EXISTS budget_driver_marks_user_idx ON budget_driver_marks(org_id,marked_by);

CREATE TABLE IF NOT EXISTS budget_outlook_settings (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 budget_version_id INTEGER NOT NULL,
 base_revision_id INTEGER,
 day_minutes INTEGER CHECK(day_minutes IS NULL OR (typeof(day_minutes)='integer' AND day_minutes BETWEEN 30 AND 1440)),
 set_by INTEGER NOT NULL,
 set_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id),
 CHECK(base_revision_id IS NOT NULL OR day_minutes IS NOT NULL),
 FOREIGN KEY(org_id,work_id) REFERENCES works(org_id,id),
 FOREIGN KEY(org_id,budget_version_id) REFERENCES budget_versions(org_id,id),
 FOREIGN KEY(org_id,work_id,base_revision_id) REFERENCES script_revisions(org_id,work_id,id),
 FOREIGN KEY(org_id,set_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS budget_outlook_settings_no_update BEFORE UPDATE ON budget_outlook_settings BEGIN SELECT RAISE(ABORT,'outlook record immutable'); END;
CREATE TRIGGER IF NOT EXISTS budget_outlook_settings_no_delete BEFORE DELETE ON budget_outlook_settings BEGIN SELECT RAISE(ABORT,'outlook record immutable'); END;
CREATE TRIGGER IF NOT EXISTS budget_outlook_settings_same_project BEFORE INSERT ON budget_outlook_settings
 WHEN NOT EXISTS(SELECT 1 FROM budget_versions v JOIN works w ON w.org_id=v.org_id AND w.project_id=v.project_id WHERE v.org_id=NEW.org_id AND v.id=NEW.budget_version_id AND w.id=NEW.work_id)
 BEGIN SELECT RAISE(ABORT,'budget version must belong to the work project'); END;
CREATE INDEX IF NOT EXISTS budget_outlook_settings_scope_idx ON budget_outlook_settings(org_id,work_id,budget_version_id);
CREATE INDEX IF NOT EXISTS budget_outlook_settings_base_idx ON budget_outlook_settings(org_id,work_id,base_revision_id);
CREATE INDEX IF NOT EXISTS budget_outlook_settings_user_idx ON budget_outlook_settings(org_id,set_by);

CREATE TABLE IF NOT EXISTS outlook_advices (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 budget_version_id INTEGER NOT NULL,
 revision_id INTEGER NOT NULL,
 base_revision_id INTEGER,
 day_minutes INTEGER CHECK(day_minutes IS NULL OR (typeof(day_minutes)='integer' AND day_minutes BETWEEN 30 AND 1440)),
 signal TEXT NOT NULL CHECK(signal IN ('ok','within_contingency','over','unknown')),
 incomplete INTEGER NOT NULL CHECK(incomplete IN (0,1)),
 delta_yen INTEGER CHECK(delta_yen IS NULL OR (typeof(delta_yen)='integer' AND delta_yen BETWEEN -1000000000000 AND 1000000000000)),
 ideas_json TEXT NOT NULL CHECK(json_valid(ideas_json) AND json_type(ideas_json)='array' AND length(ideas_json) BETWEEN 2 AND 20000),
 body TEXT CHECK(body IS NULL OR length(trim(body)) BETWEEN 1 AND 4000),
 result_json TEXT NOT NULL CHECK(json_valid(result_json) AND json_type(result_json)='object' AND length(result_json) BETWEEN 2 AND 120000),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id),
 CHECK(ideas_json<>'[]' OR body IS NOT NULL),
 FOREIGN KEY(org_id,work_id) REFERENCES works(org_id,id),
 FOREIGN KEY(org_id,budget_version_id) REFERENCES budget_versions(org_id,id),
 FOREIGN KEY(org_id,work_id,revision_id) REFERENCES script_revisions(org_id,work_id,id),
 FOREIGN KEY(org_id,work_id,base_revision_id) REFERENCES script_revisions(org_id,work_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS outlook_advices_no_update BEFORE UPDATE ON outlook_advices BEGIN SELECT RAISE(ABORT,'outlook record immutable'); END;
CREATE TRIGGER IF NOT EXISTS outlook_advices_no_delete BEFORE DELETE ON outlook_advices BEGIN SELECT RAISE(ABORT,'outlook record immutable'); END;
CREATE TRIGGER IF NOT EXISTS outlook_advices_same_project BEFORE INSERT ON outlook_advices
 WHEN NOT EXISTS(SELECT 1 FROM budget_versions v JOIN works w ON w.org_id=v.org_id AND w.project_id=v.project_id WHERE v.org_id=NEW.org_id AND v.id=NEW.budget_version_id AND w.id=NEW.work_id)
 BEGIN SELECT RAISE(ABORT,'budget version must belong to the work project'); END;
CREATE INDEX IF NOT EXISTS outlook_advices_work_idx ON outlook_advices(org_id,work_id,id);
CREATE INDEX IF NOT EXISTS outlook_advices_budget_idx ON outlook_advices(org_id,budget_version_id);
CREATE INDEX IF NOT EXISTS outlook_advices_revision_idx ON outlook_advices(org_id,work_id,revision_id);
CREATE INDEX IF NOT EXISTS outlook_advices_base_idx ON outlook_advices(org_id,work_id,base_revision_id);
CREATE INDEX IF NOT EXISTS outlook_advices_user_idx ON outlook_advices(org_id,created_by);
