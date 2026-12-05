-- 道路使用の依頼の「撮影で車両を使うか」と「使うシーン」（会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順3・問い2・3）。
-- 車両は 使わない（none）・使う（use。台数と一言）・未確認（unverified）。分からなければ未確認のまま残し、略図と出す前に確かめる所に出す（推し量って埋めない）。
-- 使うシーンは、その作品の香盤のシーン番号（scenes.scene_no）の並びを JSON の文字の配列で持つ。台本の抜粋（一式の4）に使う。シーンが消えても依頼は残す（外部キーを張らない。画面と書類で「香盤に無い」と出す）。
-- 依頼の行（production_road_use_requests）と同じ作業中のデータで、依頼を直すたびに入れ直す（依頼の版で止める。監査は依頼の行の audit_log に前後の値を残す）。行が無い依頼は未確認・シーンなしと読む。
-- 足すだけの移行: 1表を作る。既存の表の列・制約・トリガーは変えない。#486 の移行（20261202T0400_road_use_phrases）のあとに置く。

CREATE TABLE IF NOT EXISTS production_road_use_details (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 request_key TEXT NOT NULL CHECK(length(request_key) BETWEEN 1 AND 64),
 vehicle_use TEXT NOT NULL CHECK(vehicle_use IN ('unverified','none','use')),
 vehicle_count INTEGER CHECK(vehicle_count IS NULL OR vehicle_count BETWEEN 1 AND 50),
 vehicle_note TEXT CHECK(vehicle_note IS NULL OR length(vehicle_note) BETWEEN 1 AND 40),
 scenes_json TEXT NOT NULL CHECK(length(scenes_json) BETWEEN 2 AND 2000),
 PRIMARY KEY(org_id,work_id,request_key),
 CHECK(vehicle_use='use' OR (vehicle_count IS NULL AND vehicle_note IS NULL)),
 FOREIGN KEY(org_id,work_id,request_key) REFERENCES production_road_use_requests(org_id,work_id,request_key)
);
