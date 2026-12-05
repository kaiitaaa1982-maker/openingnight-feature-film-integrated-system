-- 道路使用の依頼に人が置くカメラと被写体の印（brain の D-070 の3。手順書 wiki/10_manual/road-use-permit.md の決まり H。会社ルートの plans/2026-12-01-road-use-ai-in-system.md の手順2）。
-- 略図に、カメラの位置・向き（アングル）・被写体の位置を描くための印。AI は推し量らず、人が依頼の地図の上に置く。置いていなければ略図に描かず「未確認」と出す。
-- 依頼の行（production_road_use_requests）と同じく作業中のデータで、依頼を直すたびに印を全部入れ直す（依頼の版で止める。監査は依頼の行の audit_log に印の数を残す）。
-- 座標は依頼の線と同じ100万倍の整数。向きは北を0とした時計回りの度（0〜359。カメラだけ。無ければ未確認）。
-- 足すだけの移行: 1表を作る。既存の表の列・制約・トリガーは変えない。
-- main の最後（20261201T1617_business_data_sync_runs）のあとに置く。

CREATE TABLE IF NOT EXISTS production_road_use_marks (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 request_key TEXT NOT NULL CHECK(length(request_key) BETWEEN 1 AND 64),
 mark_no INTEGER NOT NULL CHECK(mark_no BETWEEN 1 AND 20),
 kind TEXT NOT NULL CHECK(kind IN ('camera','subject')),
 label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 20),
 lat_e6 INTEGER NOT NULL CHECK(lat_e6 BETWEEN -90000000 AND 90000000),
 lng_e6 INTEGER NOT NULL CHECK(lng_e6 BETWEEN -180000000 AND 180000000),
 heading_deg INTEGER CHECK(heading_deg IS NULL OR heading_deg BETWEEN 0 AND 359),
 PRIMARY KEY(org_id,work_id,request_key,mark_no),
 CHECK(kind='camera' OR heading_deg IS NULL),
 FOREIGN KEY(org_id,work_id,request_key) REFERENCES production_road_use_requests(org_id,work_id,request_key)
);
