-- 撮影の切り替えの所要時間の決まりと、役ごとの準備の分（会社ルートの plans/2026-11-24-shooting-transitions.md の手順3b）。
-- 決まりの中身と当て方の正本は brain の wiki/10_manual/shooting-transition-times.md。計算は src/production/transition-model.mjs（FR-PROD-SCHED-111〜120）。
-- 足すだけの移行: 2表と、その表だけのトリガーを作る。既存の表の列・制約・トリガーは変えない。
--
-- shooting_transition_rule_versions: 組織ごとの切り替えの分（追記だけ）。切り替えの種類ごとに 1 から続く版を持ち、いまの値は種類ごとに最新の版。
--   種類が1行も無い組織は、計算の既定値（brain の手引きの値）で見る。max_minutes が NULL は上限が決まっていない（ロケ地の移動の距離で延びる分）。
-- production_character_prep_versions: 作品の役ごとの準備の分（追記だけ）。役ごとに 1 から続く版を持ち、いまの値は役ごとに最新の版。
--   prep_min_minutes と prep_max_minutes が両方 NULL は未確定（決まりの幅で見積もる）、両方 0 は準備の時間を取らない人。
--   役の表（production_characters）は制作の保存で消して入れ直すので、外部キーで結ばず、作品と役のキーで持つ。
-- production_transition_marks: 撮影日×シーンの切り替えの印（連続した流れ・準備が要る役）。日々スケの JSON の取り込みと制作の画面が書く。
--   香盤のほかの表と同じく制作の保存（PUT /api/production/:workId）で作品の分を入れ直す（版は持たない）。印の無いシーンは行を持たない。
--   準備が要る役は役のキーの JSON の配列（役の表は入れ直すので外部キーで結ばない。受け口が役と出演を確かめる）。
-- 分は 0〜1440 の整数。値を変えるときは版を足す（前の値と、誰がいつ変えたかが残る）。
--
-- 形の CHECK は GLOB を使わない。手元の SQLite（src/db.mjs）は作るだけの文なので毎回当てる。

CREATE TABLE IF NOT EXISTS shooting_transition_rule_versions (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('continuous','scene_change','look_change','day_to_night','cast_prep','location_move')),
 version_no INTEGER NOT NULL CHECK(typeof(version_no)='integer' AND version_no>0),
 min_minutes INTEGER NOT NULL CHECK(typeof(min_minutes)='integer' AND min_minutes BETWEEN 0 AND 1440),
 max_minutes INTEGER CHECK(max_minutes IS NULL OR (typeof(max_minutes)='integer' AND max_minutes BETWEEN 0 AND 1440 AND max_minutes>=min_minutes)),
 note TEXT CHECK(note IS NULL OR length(note) BETWEEN 1 AND 500),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id), UNIQUE(org_id,kind,version_no),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS shooting_transition_rule_versions_sequence BEFORE INSERT ON shooting_transition_rule_versions
 WHEN NEW.version_no<>(SELECT COALESCE(MAX(v.version_no),0)+1 FROM shooting_transition_rule_versions v WHERE v.org_id=NEW.org_id AND v.kind=NEW.kind)
 BEGIN SELECT RAISE(ABORT,'transition rule version out of sequence'); END;
CREATE TRIGGER IF NOT EXISTS shooting_transition_rule_versions_no_update BEFORE UPDATE ON shooting_transition_rule_versions BEGIN SELECT RAISE(ABORT,'transition rule record immutable'); END;
CREATE TRIGGER IF NOT EXISTS shooting_transition_rule_versions_no_delete BEFORE DELETE ON shooting_transition_rule_versions BEGIN SELECT RAISE(ABORT,'transition rule record immutable'); END;
CREATE INDEX IF NOT EXISTS shooting_transition_rule_versions_author_idx ON shooting_transition_rule_versions(org_id,created_by);

CREATE TABLE IF NOT EXISTS production_character_prep_versions (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 character_key TEXT NOT NULL CHECK(length(trim(character_key)) BETWEEN 1 AND 100),
 version_no INTEGER NOT NULL CHECK(typeof(version_no)='integer' AND version_no>0),
 prep_min_minutes INTEGER CHECK(prep_min_minutes IS NULL OR (typeof(prep_min_minutes)='integer' AND prep_min_minutes BETWEEN 0 AND 1440)),
 prep_max_minutes INTEGER CHECK(prep_max_minutes IS NULL OR (typeof(prep_max_minutes)='integer' AND prep_max_minutes BETWEEN 0 AND 1440)),
 note TEXT CHECK(note IS NULL OR length(note) BETWEEN 1 AND 500),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK((prep_min_minutes IS NULL AND prep_max_minutes IS NULL) OR (prep_min_minutes IS NOT NULL AND prep_max_minutes IS NOT NULL AND prep_max_minutes>=prep_min_minutes)),
 UNIQUE(org_id,id), UNIQUE(org_id,work_id,character_key,version_no),
 FOREIGN KEY(org_id,work_id) REFERENCES works(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS production_character_prep_versions_sequence BEFORE INSERT ON production_character_prep_versions
 WHEN NEW.version_no<>(SELECT COALESCE(MAX(v.version_no),0)+1 FROM production_character_prep_versions v WHERE v.org_id=NEW.org_id AND v.work_id=NEW.work_id AND v.character_key=NEW.character_key)
 BEGIN SELECT RAISE(ABORT,'character prep version out of sequence'); END;
CREATE TRIGGER IF NOT EXISTS production_character_prep_versions_no_update BEFORE UPDATE ON production_character_prep_versions BEGIN SELECT RAISE(ABORT,'character prep record immutable'); END;
CREATE TRIGGER IF NOT EXISTS production_character_prep_versions_no_delete BEFORE DELETE ON production_character_prep_versions BEGIN SELECT RAISE(ABORT,'character prep record immutable'); END;
CREATE INDEX IF NOT EXISTS production_character_prep_versions_author_idx ON production_character_prep_versions(org_id,created_by);

CREATE TABLE IF NOT EXISTS production_transition_marks (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 day_id INTEGER NOT NULL,
 scene_id INTEGER NOT NULL,
 continuous INTEGER NOT NULL DEFAULT 0 CHECK(typeof(continuous)='integer' AND continuous IN (0,1)),
 prep_keys_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(prep_keys_json) AND json_type(prep_keys_json)='array' AND length(prep_keys_json)<=4000),
 PRIMARY KEY(org_id,work_id,day_id,scene_id),
 FOREIGN KEY(org_id,work_id,day_id) REFERENCES shooting_days(org_id,work_id,id) ON DELETE CASCADE,
 FOREIGN KEY(org_id,work_id,scene_id) REFERENCES scenes(org_id,work_id,id) ON DELETE CASCADE
);
