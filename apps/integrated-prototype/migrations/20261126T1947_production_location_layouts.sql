-- ロケ地の配置図（区画・配線・備品）と喫煙スペースの有無を持つ（会社ルートの plans/2026-11-23-location-scout.md の手順5a・判断6・6b・7）。
-- 足すだけの移行: 5表を作る。既存の表（production_locations・production_location_plans・source_documents ほか）の列・制約は変えない。
--
-- production_location_layouts: ロケ地1か所の配置図の頭。版（version）と喫煙スペースの有無（yes・no・unverified。既定は unverified。推し量って埋めない）。
--   保存は配置図ごとの受け口（PUT /api/production/:workId/location-layouts/:locationKey）で、版を If-Match で止める（制作の保存とは別の版）。
--   ロケ地（production_locations）へは外部キーを張らない: 制作の保存（PUT /api/production/:workId）はロケ地を消して入れ直すので、張ると配置図が毎回消える。
--   代わりに、配置図の保存は同じ batch でロケ地の行に鍵を取ってロケ地があることを確かめ、制作の保存はロケ地を外すときに配置図も消し、
--   最後に「ロケ地の無い配置図が残っていない」ことを確かめる（どちらも transaction_guards で batch ごと止める）。
-- production_location_zones: 配置図の区画。種類は決まった10個。位置と大きさは見取り図の座標（0〜10000 の整数。1万分率）。
--   定員（人）は控室とメイクルームだけ（部屋割りの手順5b が使う）。識別子（zone_key）は保存をまたいで変わらず、番号（zone_no）が並び順。
-- production_location_wires: 配線（電源・映像・音声）。線は見取り図の座標の並び（[[x,y],…] の JSON。2〜100点）。長さ・本数は持たない（判断7）。
-- production_location_equipment: 区画に結ぶ備品の行（名前・数・メモ）。小道具・美術の表（prop_items）とは別（判断6）。識別子はロケ地の中で一意。
-- production_location_layout_photos: 区画の写真と、備品の画像（備品1つに1枚）。中身は共通の原本の表（source_documents）に置き、ここは ID だけを持つ。
--   区画か備品のどちらか1つを指す。区画・備品を消すと結び付きも消える（原本は消えない）。配置図の保存は区画と備品を入れ直すので、残る結び付きは同じ batch で入れ直す。
--
-- トリガーは持たない（直してよい行）。件数の上限（区画40・配線60・備品200・写真）はアプリが守り、DB は範囲と形を守る。形の CHECK は GLOB を使わない。

CREATE TABLE IF NOT EXISTS production_location_layouts (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 location_key TEXT NOT NULL CHECK(length(location_key) BETWEEN 1 AND 320),
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
 smoking TEXT NOT NULL DEFAULT 'unverified' CHECK(smoking IN ('yes','no','unverified')),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_by INTEGER NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(org_id,work_id,location_key),
 FOREIGN KEY(org_id,work_id) REFERENCES works(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id),
 FOREIGN KEY(org_id,updated_by) REFERENCES memberships(org_id,user_id)
);

CREATE TABLE IF NOT EXISTS production_location_zones (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 location_key TEXT NOT NULL,
 zone_key TEXT NOT NULL CHECK(length(zone_key) BETWEEN 1 AND 40),
 zone_no INTEGER NOT NULL CHECK(typeof(zone_no)='integer' AND zone_no>0),
 kind TEXT NOT NULL CHECK(kind IN ('director_base','sound_base','camera_gear','lighting_gear','gear_room','production_base','green_room','makeup_room','smoking','other')),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 40),
 x_e4 INTEGER NOT NULL CHECK(typeof(x_e4)='integer' AND x_e4 BETWEEN 0 AND 9999),
 y_e4 INTEGER NOT NULL CHECK(typeof(y_e4)='integer' AND y_e4 BETWEEN 0 AND 9999),
 w_e4 INTEGER NOT NULL CHECK(typeof(w_e4)='integer' AND w_e4 BETWEEN 1 AND 10000),
 h_e4 INTEGER NOT NULL CHECK(typeof(h_e4)='integer' AND h_e4 BETWEEN 1 AND 10000),
 capacity INTEGER CHECK(capacity IS NULL OR (typeof(capacity)='integer' AND capacity BETWEEN 1 AND 20)),
 note TEXT CHECK(note IS NULL OR length(note) BETWEEN 1 AND 500),
 CHECK(x_e4+w_e4<=10000 AND y_e4+h_e4<=10000),
 CHECK(capacity IS NULL OR kind IN ('green_room','makeup_room')),
 PRIMARY KEY(org_id,work_id,location_key,zone_key),
 UNIQUE(org_id,work_id,location_key,zone_no),
 FOREIGN KEY(org_id,work_id,location_key) REFERENCES production_location_layouts(org_id,work_id,location_key) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS production_location_wires (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 location_key TEXT NOT NULL,
 wire_no INTEGER NOT NULL CHECK(typeof(wire_no)='integer' AND wire_no>0),
 kind TEXT NOT NULL CHECK(kind IN ('power','video','audio')),
 points_json TEXT NOT NULL CHECK(length(points_json) BETWEEN 13 AND 1500 AND substr(points_json,1,2)='[['),
 PRIMARY KEY(org_id,work_id,location_key,wire_no),
 FOREIGN KEY(org_id,work_id,location_key) REFERENCES production_location_layouts(org_id,work_id,location_key) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS production_location_equipment (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 location_key TEXT NOT NULL,
 zone_key TEXT NOT NULL,
 equipment_key TEXT NOT NULL CHECK(length(equipment_key) BETWEEN 1 AND 40),
 equipment_no INTEGER NOT NULL CHECK(typeof(equipment_no)='integer' AND equipment_no>0),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
 quantity INTEGER NOT NULL CHECK(typeof(quantity)='integer' AND quantity BETWEEN 1 AND 9999),
 note TEXT CHECK(note IS NULL OR length(note) BETWEEN 1 AND 200),
 PRIMARY KEY(org_id,work_id,location_key,equipment_key),
 UNIQUE(org_id,work_id,location_key,zone_key,equipment_no),
 FOREIGN KEY(org_id,work_id,location_key,zone_key) REFERENCES production_location_zones(org_id,work_id,location_key,zone_key) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS production_location_layout_photos (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 location_key TEXT NOT NULL,
 photo_no INTEGER NOT NULL CHECK(typeof(photo_no)='integer' AND photo_no>0),
 zone_key TEXT,
 equipment_key TEXT,
 document_id INTEGER NOT NULL,
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK((zone_key IS NOT NULL AND equipment_key IS NULL) OR (zone_key IS NULL AND equipment_key IS NOT NULL)),
 PRIMARY KEY(org_id,work_id,location_key,photo_no),
 UNIQUE(org_id,work_id,location_key,zone_key,document_id),
 UNIQUE(org_id,work_id,location_key,equipment_key),
 FOREIGN KEY(org_id,work_id,location_key,zone_key) REFERENCES production_location_zones(org_id,work_id,location_key,zone_key) ON DELETE CASCADE,
 FOREIGN KEY(org_id,work_id,location_key,equipment_key) REFERENCES production_location_equipment(org_id,work_id,location_key,equipment_key) ON DELETE CASCADE,
 FOREIGN KEY(org_id,document_id) REFERENCES source_documents(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
