-- 報酬の行を AI に入れさせる委任（会社ルートの plans/2026-11-28-ai-compensation-entry.md。要件 docs/requirements/accounting/compensation.md の FR-ACCT-COMP-012〜015）。
-- 足すだけの移行: 1表と、その表だけの索引・トリガーを作る。既存の表の列・制約・トリガーは変えない。名前は時刻つき（docs/rules/database.md）。
--
-- compensation_delegations: 本人（owner_user_id）が、AI（組織のサービストークンのメンバー）に自分の報酬の行を入れさせ・読ませるかの記録。
--   allowed=1 が委任、allowed=0 が取り下げ。いまの状態は本人の最新の行（id の大きい行）で決まり、行が無ければ委任していない。
--   足せるのは本人だけ（created_by=owner_user_id。受け口は人のログインだけに許す）。変更・削除はできない（取り下げは行を足す）。
--   額は持たない。
--
-- トリガーの本体に CASE を書かない。手元の SQLite（src/db.mjs）は作るだけの文なので毎回当てる。

CREATE TABLE IF NOT EXISTS compensation_delegations (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 owner_user_id INTEGER NOT NULL,
 allowed INTEGER NOT NULL CHECK(allowed IN (0,1)),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(created_by=owner_user_id),
 FOREIGN KEY(org_id,owner_user_id) REFERENCES memberships(org_id,user_id)
);
CREATE INDEX IF NOT EXISTS compensation_delegations_owner ON compensation_delegations(org_id,owner_user_id,id);
CREATE TRIGGER IF NOT EXISTS compensation_delegations_no_update BEFORE UPDATE ON compensation_delegations BEGIN SELECT RAISE(ABORT,'委任の記録は変更できません。取り下げの行を足してください'); END;
CREATE TRIGGER IF NOT EXISTS compensation_delegations_no_delete BEFORE DELETE ON compensation_delegations BEGIN SELECT RAISE(ABORT,'委任の記録は削除できません。取り下げの行を足してください'); END;
