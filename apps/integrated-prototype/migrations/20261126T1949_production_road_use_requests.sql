-- 道路使用の依頼（地点の上に引いた線と、そこから Claude Code が作る道路使用許可の申請の下書きへの結び付き。会社ルートの plans/2026-11-23-location-scout.md の手順6・判断2・3・裁定 S1）。
-- 足すだけの移行: 1表を作る。既存の表（production_location_points・permit_applications ほか）の列・制約は変えない。
--
-- production_road_use_requests: 制作部（プロデューサー）が「この道の、この範囲を使いたい」と申請する人へ出す依頼の1件。
--   地点（production_location_points）の識別子（location_key・point_key）を持つが、外部キーは張らない: 制作の保存は地点を消して入れ直すので、
--   張ると依頼が毎回消えるか（CASCADE）、保存が毎回止まる（NO ACTION）。代わりに、制作の保存は依頼中・下書き済みの依頼がある地点を外す保存を 422 で断り、
--   受け口は読むたびに地点があるかを確かめる（無ければ「地点が無い」と出し、下書きを入れさせない）。
--   線は画面の地図で引いた座標の並び（[[[緯度×100万,経度×100万],…],…] の JSON。小数を持たない）。地図が読めないときのために、
--   スクショ（共通の原本の表 source_documents の写真）の上に手で引いた線（見取り図と同じ形の JSON）でもよい。どちらか一方は要る。
--   寸法（歩道の幅・使う幅・長さ）は現地で人が測った値だけを cm の整数で持つ。測る前は NULL（推し量って埋めない。線から出す長さは画面が「地図から（目安）」として別に出し、ここへは入れない）。
--   状態は 依頼中（requested）→ 下書き済み（drafted）→ 取り下げ（withdrawn）。下書き済みは、Claude Code が作った申請（permit_applications の draft の版）を指す。
--   下書きのあとに線・日付を直すと依頼中へ戻り、申請との結び付きは残す（次の下書きは同じ申請の新しい版になる）。
--   保存は依頼ごとの版（version）で止める（楽観ロック。受け口は If-Match の版と違えば 409）。
--
-- トリガーは持たない（直してよい行）。線の数・点の数の上限はアプリが守り、DB は範囲と形を守る。形の CHECK は GLOB を使わない。

CREATE TABLE IF NOT EXISTS production_road_use_requests (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 request_key TEXT NOT NULL CHECK(length(request_key) BETWEEN 1 AND 64),
 location_key TEXT NOT NULL CHECK(length(location_key) BETWEEN 1 AND 320),
 point_key TEXT NOT NULL CHECK(length(point_key) BETWEEN 1 AND 80),
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
 state TEXT NOT NULL DEFAULT 'requested' CHECK(state IN ('requested','drafted','withdrawn')),
 lines_json TEXT CHECK(lines_json IS NULL OR length(lines_json) BETWEEN 2 AND 60000),
 sketch_document_id INTEGER,
 sketch_strokes_json TEXT CHECK(sketch_strokes_json IS NULL OR length(sketch_strokes_json) BETWEEN 2 AND 120000),
 starts_on TEXT NOT NULL CHECK(length(starts_on)=10 AND substr(starts_on,5,1)='-' AND substr(starts_on,8,1)='-'
  AND ltrim(substr(starts_on,1,4)||substr(starts_on,6,2)||substr(starts_on,9,2),'0123456789')=''
  AND substr(starts_on,6,2) BETWEEN '01' AND '12' AND substr(starts_on,9,2) BETWEEN '01' AND '31'),
 ends_on TEXT NOT NULL CHECK(length(ends_on)=10 AND substr(ends_on,5,1)='-' AND substr(ends_on,8,1)='-'
  AND ltrim(substr(ends_on,1,4)||substr(ends_on,6,2)||substr(ends_on,9,2),'0123456789')=''
  AND substr(ends_on,6,2) BETWEEN '01' AND '12' AND substr(ends_on,9,2) BETWEEN '01' AND '31'),
 start_time TEXT CHECK(start_time IS NULL OR (length(start_time)=5 AND substr(start_time,3,1)=':'
  AND ltrim(substr(start_time,1,2)||substr(start_time,4,2),'0123456789')=''
  AND substr(start_time,1,2) BETWEEN '00' AND '23' AND substr(start_time,4,2) BETWEEN '00' AND '59')),
 end_time TEXT CHECK(end_time IS NULL OR (length(end_time)=5 AND substr(end_time,3,1)=':'
  AND ltrim(substr(end_time,1,2)||substr(end_time,4,2),'0123456789')=''
  AND substr(end_time,1,2) BETWEEN '00' AND '23' AND substr(end_time,4,2) BETWEEN '00' AND '59')),
 sidewalk_width_cm INTEGER CHECK(sidewalk_width_cm IS NULL OR (typeof(sidewalk_width_cm)='integer' AND sidewalk_width_cm BETWEEN 1 AND 10000)),
 use_width_cm INTEGER CHECK(use_width_cm IS NULL OR (typeof(use_width_cm)='integer' AND use_width_cm BETWEEN 1 AND 10000)),
 length_cm INTEGER CHECK(length_cm IS NULL OR (typeof(length_cm)='integer' AND length_cm BETWEEN 1 AND 500000)),
 note TEXT CHECK(note IS NULL OR length(note) BETWEEN 1 AND 1000),
 application_id INTEGER,
 requested_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_by INTEGER NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(ends_on>=starts_on),
 CHECK(lines_json IS NOT NULL OR sketch_strokes_json IS NOT NULL),
 CHECK(sketch_strokes_json IS NULL OR sketch_document_id IS NOT NULL),
 CHECK(state<>'drafted' OR application_id IS NOT NULL),
 PRIMARY KEY(org_id,work_id,request_key),
 FOREIGN KEY(org_id,work_id) REFERENCES works(org_id,id),
 FOREIGN KEY(org_id,sketch_document_id) REFERENCES source_documents(org_id,id),
 FOREIGN KEY(org_id,application_id) REFERENCES permit_applications(org_id,id),
 FOREIGN KEY(org_id,requested_by) REFERENCES memberships(org_id,user_id),
 FOREIGN KEY(org_id,updated_by) REFERENCES memberships(org_id,user_id)
);
