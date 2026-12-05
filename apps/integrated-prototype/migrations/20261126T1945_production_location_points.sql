-- ロケ地の下の地点（Google マップのポイント）と、ロケハンの写真の結び付きを持つ（会社ルートの plans/2026-11-23-location-scout.md の手順3）。
-- 足すだけの移行: 2表を作る。既存の表（production_locations・source_documents ほか）の列・制約は変えない。
--
-- production_location_points: ロケ地1か所の地点。識別子（point_key）は保存をまたいで変わらず、番号（point_no。1から）が並び順。
--   座標は緯度・経度を100万倍した整数（lat_e6・lng_e6。小数の列を持たない）。両方あるか両方無いかのどちらか。読めない座標は空のまま（推し量って埋めない）。
--   地図のリンクは https:// で始まるものだけ。書くのは制作の保存（PUT /api/production/:workId）だけで、作品の分を消して入れ直す（ロケ地・駐車場と同じ）。
--   ロケ地を消すと一緒に消える。1つのロケ地の件数の上限（50）はアプリが守る。
-- production_location_point_photos: 地点に結んだ写真。写真の中身は共通の原本の表（source_documents）に置き、ここはその ID と並び順（photo_no）だけを持つ。
--   地点を消すと結び付きも消える（原本は消えない。原本の表は変更と削除を断る）。制作の保存は地点を入れ直すので、残す地点の結び付きは同じ保存の中で入れ直す。
--
-- トリガーは持たない（ロケ地と同じく直してよい行）。形の CHECK は GLOB を使わない。手元の SQLite（src/db.mjs）は作るだけの文なので毎回当てる。

CREATE TABLE IF NOT EXISTS production_location_points (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 location_key TEXT NOT NULL,
 point_key TEXT NOT NULL CHECK(length(point_key) BETWEEN 1 AND 80),
 point_no INTEGER NOT NULL CHECK(typeof(point_no)='integer' AND point_no>0),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
 lat_e6 INTEGER CHECK(lat_e6 IS NULL OR (typeof(lat_e6)='integer' AND lat_e6 BETWEEN -90000000 AND 90000000)),
 lng_e6 INTEGER CHECK(lng_e6 IS NULL OR (typeof(lng_e6)='integer' AND lng_e6 BETWEEN -180000000 AND 180000000)),
 map_url TEXT CHECK(map_url IS NULL OR (length(map_url) BETWEEN 9 AND 2000 AND substr(map_url,1,8)='https://')),
 note TEXT CHECK(note IS NULL OR length(note) BETWEEN 1 AND 1000),
 CHECK((lat_e6 IS NULL AND lng_e6 IS NULL) OR (lat_e6 IS NOT NULL AND lng_e6 IS NOT NULL)),
 PRIMARY KEY(org_id,work_id,location_key,point_key),
 UNIQUE(org_id,work_id,location_key,point_no),
 FOREIGN KEY(org_id,work_id,location_key) REFERENCES production_locations(org_id,work_id,key) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS production_location_point_photos (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 location_key TEXT NOT NULL,
 point_key TEXT NOT NULL,
 photo_no INTEGER NOT NULL CHECK(typeof(photo_no)='integer' AND photo_no>0),
 document_id INTEGER NOT NULL,
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(org_id,work_id,location_key,point_key,photo_no),
 UNIQUE(org_id,work_id,location_key,point_key,document_id),
 FOREIGN KEY(org_id,work_id,location_key,point_key) REFERENCES production_location_points(org_id,work_id,location_key,point_key) ON DELETE CASCADE,
 FOREIGN KEY(org_id,document_id) REFERENCES source_documents(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
