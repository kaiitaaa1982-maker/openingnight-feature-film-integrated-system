-- 道路使用許可申請書の表紙に入れる申請者と現場責任者（会社ルートの plans/2026-12-03-road-use-ux-and-sketch.md の手順6・問い1。代表 2026-12-03「申請書の1枚目に会社名と代表者名が入ってなかった」）。
-- permit_applicant_versions: 組織ごとの申請者（住所・会社名・代表者の肩書と名前・電話）の版。字数は表紙の枠（幅200pt・高さ16pt）に収まる長さ（住所60・会社名40・代表者40・電話20）。追記だけ（書き換えない・消さない）。いちばん新しい版を表紙に入れる。
--   本番の組織の値（実在の会社名・代表者）は代表が画面から入れ、リポジトリ・試験・デモのデータには書かない。
-- production_road_use_leads: 道路使用の依頼ごとの現場責任者（住所・名前・電話）。依頼の行と同じ作業中のデータで、依頼を直すたびに入れ直す（依頼の版で止める）。
--   行が無い依頼は未確認と読み、出す前に確かめる所に出す。監査には字数だけを残す（電話・名前を audit_log に書かない）。
-- 足すだけの移行: 2表を作る。既存の表の列・制約・トリガーは変えない。main の最後（20261203T1200_line_ledgers）のあとに置く。

CREATE TABLE IF NOT EXISTS permit_applicant_versions (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 version_no INTEGER NOT NULL CHECK(typeof(version_no)='integer' AND version_no>0),
 address TEXT CHECK(address IS NULL OR length(address) BETWEEN 1 AND 60),
 company TEXT CHECK(company IS NULL OR length(company) BETWEEN 1 AND 40),
 representative TEXT CHECK(representative IS NULL OR length(representative) BETWEEN 1 AND 40),
 tel TEXT CHECK(tel IS NULL OR length(tel) BETWEEN 1 AND 20),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id), UNIQUE(org_id,version_no),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS permit_applicant_versions_no_update BEFORE UPDATE ON permit_applicant_versions BEGIN SELECT RAISE(ABORT,'permit record immutable'); END;
CREATE TRIGGER IF NOT EXISTS permit_applicant_versions_no_delete BEFORE DELETE ON permit_applicant_versions BEGIN SELECT RAISE(ABORT,'permit record immutable'); END;
CREATE INDEX IF NOT EXISTS permit_applicant_versions_author_idx ON permit_applicant_versions(org_id,created_by);

CREATE TABLE IF NOT EXISTS production_road_use_leads (
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 request_key TEXT NOT NULL CHECK(length(request_key) BETWEEN 1 AND 64),
 lead_name TEXT CHECK(lead_name IS NULL OR length(lead_name) BETWEEN 1 AND 40),
 lead_address TEXT CHECK(lead_address IS NULL OR length(lead_address) BETWEEN 1 AND 200),
 lead_tel TEXT CHECK(lead_tel IS NULL OR length(lead_tel) BETWEEN 1 AND 30),
 PRIMARY KEY(org_id,work_id,request_key),
 FOREIGN KEY(org_id,work_id,request_key) REFERENCES production_road_use_requests(org_id,work_id,request_key)
);
