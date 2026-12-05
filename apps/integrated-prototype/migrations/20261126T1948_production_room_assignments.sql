-- 役の格と、撮影日×ロケ地の部屋割りを持つ（会社ルートの plans/2026-11-23-location-scout.md の手順5b・判断5・部屋割りの基準 R1〜R7）。
-- 足すだけの移行: 5表を作る。既存の表（production_characters・production_location_zones・shooting_days ほか）の列・制約は変えない。
--
-- production_character_tier_heads: 作品の役の格の版（1作品1行）。格の保存（PUT /api/production/:workId/character-tiers）を If-Match で止める。
-- production_character_tiers: 役ごとの格（主演 lead・準主演 second_lead・脇役 supporting・その他 other。R3）。行の無い役は「格が未設定」（推し量って埋めない）。
--   役（production_characters）へは外部キーを張らない: 制作の保存（PUT /api/production/:workId）は役を消して入れ直すので、張ると格が毎回消えるか保存が止まる。
--   役の識別子（key）は保存をまたいで変わらないので、残った役の格はそのまま当たり、消えた役の格は読むときに使わない。
-- production_room_assignments: 撮影日×ロケ地の部屋割りの頭。版（version）と確定（confirmed_by・confirmed_at・confirmed_inputs。3つともあるか、3つとも無いか）。
--   confirmed_inputs は確定した時点の割り振りの入力（出る人・格・入り・控室と定員）の指紋（16桁の16進）。読むときに今の入力と比べ、違えば「確定のあとに変わった」。
--   保存は部屋割りの受け口（PUT /api/production/:workId/room-assignments/:dayId/:locationKey）で、版を If-Match で止める。確定は要確認が0のときだけで、確定せずに保存すると確定は外れる。
--   配置図（production_location_layouts）へ外部キーを張り、配置図を消すと部屋割りも消える（人が「配置図を消す」で明示したときだけ）。
--   制作の保存は、部屋割りのある配置図のロケ地を外せない（422）。撮影日（shooting_days）は消す道が無いので外部キーを張る。
-- production_room_assignment_rows: 部屋割りの1人ずつの行。区画（zone_key。NULL は部屋が決まっていない）・当てた基準（'R1'・'R2・R5' の形）・
--   出どころ（auto＝保存のときにサーバーが作り直した案と同じ行・manual＝人が直した）・直した理由（1行。manual だけ）。番号は R1〜R10（計画の R8〜R10 は実装の読み替え）。
--   区画・役へは外部キーを張らない（配置図の保存は区画を消して入れ直す・制作の保存は役を消して入れ直す）。消えた区画・出なくなった役は読むときに要確認にする。
--
-- トリガーは持たない（直してよい行）。定員を超えない・区画が控室であることは保存の受け口が配置図の版で止めて確かめる。形の CHECK は GLOB を使わない。

CREATE TABLE IF NOT EXISTS production_character_tier_heads (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
 updated_by INTEGER NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(org_id,work_id),
 FOREIGN KEY(org_id,work_id) REFERENCES works(org_id,id),
 FOREIGN KEY(org_id,updated_by) REFERENCES memberships(org_id,user_id)
);

CREATE TABLE IF NOT EXISTS production_character_tiers (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 character_key TEXT NOT NULL CHECK(length(character_key) BETWEEN 1 AND 200),
 tier TEXT NOT NULL CHECK(tier IN ('lead','second_lead','supporting','other')),
 updated_by INTEGER NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(org_id,work_id,character_key),
 FOREIGN KEY(org_id,work_id) REFERENCES production_character_tier_heads(org_id,work_id) ON DELETE CASCADE,
 FOREIGN KEY(org_id,updated_by) REFERENCES memberships(org_id,user_id)
);

CREATE TABLE IF NOT EXISTS production_room_assignments (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 day_id INTEGER NOT NULL,
 location_key TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
 confirmed_by INTEGER,
 confirmed_at TEXT,
 confirmed_inputs TEXT CHECK(confirmed_inputs IS NULL OR (length(confirmed_inputs)=16 AND ltrim(confirmed_inputs,'0123456789abcdef')='')),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_by INTEGER NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK((confirmed_by IS NULL AND confirmed_at IS NULL AND confirmed_inputs IS NULL) OR (confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL AND confirmed_inputs IS NOT NULL)),
 PRIMARY KEY(org_id,work_id,day_id,location_key),
 FOREIGN KEY(org_id,work_id,day_id) REFERENCES shooting_days(org_id,work_id,id),
 FOREIGN KEY(org_id,work_id,location_key) REFERENCES production_location_layouts(org_id,work_id,location_key) ON DELETE CASCADE,
 FOREIGN KEY(org_id,confirmed_by) REFERENCES memberships(org_id,user_id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id),
 FOREIGN KEY(org_id,updated_by) REFERENCES memberships(org_id,user_id)
);

CREATE TABLE IF NOT EXISTS production_room_assignment_rows (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 day_id INTEGER NOT NULL,
 location_key TEXT NOT NULL,
 character_key TEXT NOT NULL CHECK(length(character_key) BETWEEN 1 AND 200),
 row_no INTEGER NOT NULL CHECK(typeof(row_no)='integer' AND row_no>0),
 zone_key TEXT CHECK(zone_key IS NULL OR length(zone_key) BETWEEN 1 AND 40),
 rules TEXT CHECK(rules IS NULL OR (length(rules) BETWEEN 2 AND 20 AND substr(rules,1,1)='R' AND ltrim(rules,'R0123456789・')='')),
 source TEXT NOT NULL CHECK(source IN ('auto','manual')),
 reason TEXT CHECK(reason IS NULL OR (length(trim(reason)) BETWEEN 1 AND 200 AND source='manual')),
 PRIMARY KEY(org_id,work_id,day_id,location_key,character_key),
 UNIQUE(org_id,work_id,day_id,location_key,row_no),
 FOREIGN KEY(org_id,work_id,day_id,location_key) REFERENCES production_room_assignments(org_id,work_id,day_id,location_key) ON DELETE CASCADE
);
