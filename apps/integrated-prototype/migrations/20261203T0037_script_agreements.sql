-- 台本の確認版への合意（要件 docs/requirements/production/schedule-commit.md の FR-PROD-SCHED-065・066）。
-- 確認版（workflow_script_reviews の1行）ごとに、監督・助監督・脚本家の役目を持つ人が、役目ごとに「合意」を押した記録を追記で持つ。
-- 1人が2つの役目を持つなら、役目ごとに1行。新しい確認版には前の版の合意を引き継がない（版の ID で結ぶので自然にやり直しになる）。
-- 押せるのは、そのときその作品でその役目を持つ人だけ（作品ごとの役目の表 work_role_grants。移行 20261130T0538_work_roles を読むトリガーで止める）。
-- 足すだけの移行: 1表と、その表だけのトリガーを作る。既存の表は変えない。
-- 20261203T0036_cast_ng_days のあとに置く。同じ分が重なったので1分ずらした。#300 の 0072 は連番がもう埋まっているので、時刻つきの名前にした（docs/rules/database.md）。

CREATE TABLE IF NOT EXISTS script_review_agreements (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 review_id INTEGER NOT NULL,
 role_code TEXT NOT NULL CHECK(role_code IN ('director','assistant_director','writer')),
 user_id INTEGER NOT NULL,
 agreed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id),
 UNIQUE(org_id,review_id,role_code,user_id),
 FOREIGN KEY(org_id,work_id,review_id) REFERENCES workflow_script_reviews(org_id,work_id,id),
 FOREIGN KEY(org_id,user_id) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS script_review_agreements_no_update BEFORE UPDATE ON script_review_agreements BEGIN SELECT RAISE(ABORT,'script agreement immutable'); END;
CREATE TRIGGER IF NOT EXISTS script_review_agreements_no_delete BEFORE DELETE ON script_review_agreements BEGIN SELECT RAISE(ABORT,'script agreement immutable'); END;
-- 押す人は、その作品でその役目を、いま持っている（終了の行が無い付与の行がある）
CREATE TRIGGER IF NOT EXISTS script_review_agreements_holder BEFORE INSERT ON script_review_agreements
 WHEN NOT EXISTS(SELECT 1 FROM work_role_grants g WHERE g.org_id=NEW.org_id AND g.work_id=NEW.work_id AND g.user_id=NEW.user_id AND g.role_code=NEW.role_code AND g.kind='grant'
   AND NOT EXISTS(SELECT 1 FROM work_role_grants e WHERE e.org_id=g.org_id AND e.ends_grant_id=g.id))
 BEGIN SELECT RAISE(ABORT,'script agreement needs the role'); END;
CREATE INDEX IF NOT EXISTS script_review_agreements_work_idx ON script_review_agreements(org_id,work_id,review_id);
