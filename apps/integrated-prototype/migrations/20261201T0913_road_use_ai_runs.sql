-- 道路使用の申請書の文章を AI（Claude API）に書かせた記録（brain の D-070 の6・「守らせ方」。会社ルートの plans/2026-12-01-road-use-ai-in-system.md の手順3）。
-- 画面の「申請書を作る」で AI を呼ぶ前に「呼ぶ」の行（road_use_ai_calls）を足し、呼んだあとに結果の行（road_use_ai_results）を足す。
-- 組織ごとの1日（日本時間）の回数の上限は、呼ぶの行の番号（seq）で守る: 番号は 1 から数え、(組織・日・番号) は一意。
-- 同時に押されて同じ番号を取ろうとしたら、あとの方を DB が断る（上限を超えて呼ばない）。上限より大きい番号は受け口が入れない。
-- 残すのは、入力の要約（場所・期間・区間の数・測った寸法の有無・メモの字数。メモの本文は残さない）・出力の文・モデル名・使ったトークンの数。金額は持たない。
-- 2表とも追記だけ: 書き換えと削除はトリガーが断る。
-- 足すだけの移行: 2表と、その表だけのトリガーと索引を作る。既存の表の列・制約・トリガーは変えない。
-- main の最後（20261130T2211_remainder_closings）のあとに置く。

CREATE TABLE IF NOT EXISTS road_use_ai_calls (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 day TEXT NOT NULL CHECK(length(day) = 10 AND substr(day,5,1) = '-' AND substr(day,8,1) = '-'
   AND ltrim(substr(day,1,4) || substr(day,6,2) || substr(day,9,2), '0123456789') = ''),
 seq INTEGER NOT NULL CHECK(seq BETWEEN 1 AND 1000),
 work_id INTEGER NOT NULL,
 request_key TEXT NOT NULL CHECK(length(request_key) BETWEEN 1 AND 64),
 request_version INTEGER NOT NULL CHECK(request_version > 0),
 input_json TEXT NOT NULL CHECK(length(input_json) BETWEEN 2 AND 4000),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id),
 UNIQUE(org_id,day,seq),
 FOREIGN KEY(org_id,work_id) REFERENCES works(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS road_use_ai_calls_no_update BEFORE UPDATE ON road_use_ai_calls BEGIN SELECT RAISE(ABORT,'road use ai call immutable'); END;
CREATE TRIGGER IF NOT EXISTS road_use_ai_calls_no_delete BEFORE DELETE ON road_use_ai_calls BEGIN SELECT RAISE(ABORT,'road use ai call immutable'); END;

CREATE TABLE IF NOT EXISTS road_use_ai_results (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 call_id INTEGER NOT NULL,
 model TEXT NOT NULL CHECK(length(model) BETWEEN 1 AND 80),
 status TEXT NOT NULL CHECK(status IN ('ok','rejected','failed')),
 reason TEXT CHECK(reason IS NULL OR length(reason) BETWEEN 1 AND 200),
 output_json TEXT CHECK(output_json IS NULL OR length(output_json) BETWEEN 2 AND 8000),
 input_tokens INTEGER CHECK(input_tokens IS NULL OR input_tokens >= 0),
 output_tokens INTEGER CHECK(output_tokens IS NULL OR output_tokens >= 0),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,call_id),
 CHECK((status='ok' AND output_json IS NOT NULL AND reason IS NULL) OR (status<>'ok' AND reason IS NOT NULL AND output_json IS NULL)),
 FOREIGN KEY(org_id,call_id) REFERENCES road_use_ai_calls(org_id,id)
);
CREATE TRIGGER IF NOT EXISTS road_use_ai_results_no_update BEFORE UPDATE ON road_use_ai_results BEGIN SELECT RAISE(ABORT,'road use ai result immutable'); END;
CREATE TRIGGER IF NOT EXISTS road_use_ai_results_no_delete BEFORE DELETE ON road_use_ai_results BEGIN SELECT RAISE(ABORT,'road use ai result immutable'); END;
