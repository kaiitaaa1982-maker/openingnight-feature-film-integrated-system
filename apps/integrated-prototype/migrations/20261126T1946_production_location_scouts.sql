-- ロケハン香盤（地点を見て回る順番と時刻の表。会社ルートの plans/2026-11-23-location-scout.md の手順4・判断4）。
-- 足すだけの移行: 2表を作る。既存の表（production_location_points ほか）の列・制約は変えない。
--
-- production_location_scouts: 作品ごとのロケハン1回。日付・出発の時刻（HH:MM）・出発の場所・出発から1か所目までの移動の分・同行・メモ。
--   保存はロケハンごとの版（version）で止める（楽観ロック。受け口は If-Match の版と違えば 409）。わからない値は NULL（推し量って埋めない）。
-- production_location_scout_stops: 見て回る地点の順（stop_no。1から）。地点は制作のロケ地マップの地点（production_location_points）を指す。
--   滞在の分・次の地点までの移動の分（NULL は未定）と、その出所（map＝地図の API・manual＝人が入れた）。到着と出発の時刻は持たず、画面と印刷が毎回導く。
--   ロケハンを消すと一緒に消える。地点への参照は ON DELETE を書かない（NO ACTION）: ロケハンが使っている地点は消せない（黙って順から抜けない）。
--   制作の保存（PUT /api/production/:workId）は地点を消して入れ直すので、同じ batch でこの表の行を先に消し、地点のあとに同じ行を入れ直す。
--   使っている地点を消す保存は、受け口が 422 で断る（すり抜けても、この参照が batch ごと止める）。
--
-- トリガーは持たない（直してよい行）。分の上限（720）と地点の数の上限（30）はアプリが守り、DB は範囲と形を守る。形の CHECK は GLOB を使わない。

CREATE TABLE IF NOT EXISTS production_location_scouts (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 scout_key TEXT NOT NULL CHECK(length(scout_key) BETWEEN 1 AND 64),
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
 scout_date TEXT NOT NULL CHECK(length(scout_date)=10 AND substr(scout_date,5,1)='-' AND substr(scout_date,8,1)='-'
  AND ltrim(substr(scout_date,1,4)||substr(scout_date,6,2)||substr(scout_date,9,2),'0123456789')=''
  AND substr(scout_date,6,2) BETWEEN '01' AND '12' AND substr(scout_date,9,2) BETWEEN '01' AND '31'),
 depart_time TEXT CHECK(depart_time IS NULL OR (length(depart_time)=5 AND substr(depart_time,3,1)=':'
  AND ltrim(substr(depart_time,1,2)||substr(depart_time,4,2),'0123456789')=''
  AND substr(depart_time,1,2) BETWEEN '00' AND '23' AND substr(depart_time,4,2) BETWEEN '00' AND '59')),
 depart_place TEXT CHECK(depart_place IS NULL OR length(depart_place) BETWEEN 1 AND 160),
 first_travel_minutes INTEGER CHECK(first_travel_minutes IS NULL OR (typeof(first_travel_minutes)='integer' AND first_travel_minutes BETWEEN 0 AND 720)),
 members TEXT CHECK(members IS NULL OR length(members) BETWEEN 1 AND 500),
 note TEXT CHECK(note IS NULL OR length(note) BETWEEN 1 AND 1000),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_by INTEGER NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(org_id,work_id,scout_key),
 FOREIGN KEY(org_id,work_id) REFERENCES works(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id),
 FOREIGN KEY(org_id,updated_by) REFERENCES memberships(org_id,user_id)
);

CREATE TABLE IF NOT EXISTS production_location_scout_stops (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 scout_key TEXT NOT NULL,
 stop_no INTEGER NOT NULL CHECK(typeof(stop_no)='integer' AND stop_no>0),
 location_key TEXT NOT NULL,
 point_key TEXT NOT NULL,
 stay_minutes INTEGER CHECK(stay_minutes IS NULL OR (typeof(stay_minutes)='integer' AND stay_minutes BETWEEN 0 AND 720)),
 travel_minutes INTEGER CHECK(travel_minutes IS NULL OR (typeof(travel_minutes)='integer' AND travel_minutes BETWEEN 0 AND 720)),
 travel_source TEXT CHECK(travel_source IS NULL OR travel_source IN ('map','manual')),
 note TEXT CHECK(note IS NULL OR length(note) BETWEEN 1 AND 500),
 CHECK((travel_minutes IS NULL AND travel_source IS NULL) OR (travel_minutes IS NOT NULL AND travel_source IS NOT NULL)),
 PRIMARY KEY(org_id,work_id,scout_key,stop_no),
 FOREIGN KEY(org_id,work_id,scout_key) REFERENCES production_location_scouts(org_id,work_id,scout_key) ON DELETE CASCADE,
 FOREIGN KEY(org_id,work_id,location_key,point_key) REFERENCES production_location_points(org_id,work_id,location_key,point_key)
);
