-- 道路使用の申請書の定型文（会社ルートの plans/2026-12-02-road-use-flow-and-package.md の手順2・問い1。代表 2026-12-02「三脚使用しての撮影という定型文を選べるような箇所」「定型文が増やせるといいね」）。
-- 組織ごとに、目的（表紙の撮影の概要）・方法・略図の注意事項の文を足す・止める。選んだ文はそのまま書類に入る。
-- 行は足すだけ（書き換えない・消さない）。番号ごとに版を重ね、最新の版の active が 0 なら止めた文。
-- 番号の 1〜100 は最初から入っている文（アプリの road-use-phrases-model.mjs の BUILTIN_PHRASES）にとっておき、止めたときだけ行が入る。足した文は 101 から。
-- 足すだけの移行: 1表を作る。既存の表の列・制約・トリガーは変えない。main の最後と #480 の移行（20261202T0300_road_use_marks）のあとに置く。

CREATE TABLE IF NOT EXISTS production_road_use_phrases (
 org_id INTEGER NOT NULL,
 phrase_no INTEGER NOT NULL CHECK(phrase_no BETWEEN 1 AND 100000),
 version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 1000),
 kind TEXT NOT NULL CHECK(kind IN ('purpose','method','note')),
 text TEXT NOT NULL CHECK(length(text) BETWEEN 1 AND 100),
 active INTEGER NOT NULL CHECK(active IN (0,1)),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(org_id,phrase_no,version),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS production_road_use_phrases_no_update BEFORE UPDATE ON production_road_use_phrases BEGIN SELECT RAISE(ABORT,'road use phrase immutable'); END;
CREATE TRIGGER IF NOT EXISTS production_road_use_phrases_no_delete BEFORE DELETE ON production_road_use_phrases BEGIN SELECT RAISE(ABORT,'road use phrase immutable'); END;
