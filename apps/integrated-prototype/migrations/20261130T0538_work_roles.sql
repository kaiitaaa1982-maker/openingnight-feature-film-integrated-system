-- 作品ごとの役目（会社ルートの plans/2026-11-11-cast-list.md の PR-A。要件 docs/requirements/production/schedule-commit.md の FR-PROD-SCHED-062・063）。
-- 作品×人×役目を追記だけの表で持つ。役目を外すときは書き換えず、元の付与の行を指す終了の行を足す。いまの役目は終了の無い付与の行から導く。
-- キャストの連絡先・NG 日・健康の情報を見られる人（FR-PROD-CAST-028〜030）、台本の合意・香盤の確定・経費の制作費と実費が、この表を読む。
-- 足すだけの移行: 1表と、その表だけのトリガーを作る。既存の表の列・制約・トリガーは変えない。
-- main の最後（20261129T0803_remainder_terms）のあとに置く。0062〜0065 は欠番のまま（連番は使わない。docs/rules/database.md）。
--
-- role_code の語彙（FR-PROD-SCHED-063）: director 監督・assistant_director 助監督・writer 脚本家・producer プロデューサー・
--   line_producer 制作プロデューサー・production_dept 制作部・art 美術・costume 衣装・script_supervisor スクリプター・
--   catering 食事の担当・health_viewer 健康情報の閲覧。助監督の席次は役目を分けず seat（chief・second・third）で持つ。
-- 付ける相手がその作品の案件に所属するか（FR-PROD-SCHED-063）は、期限つきの所属を読む受け口が確かめる（DB は組織の所属まで）。
--
-- トリガーの本体に CASE を書かない。決まりごとに WHEN 句のトリガーを1本ずつ作る。形の CHECK は GLOB を使わない。

CREATE TABLE IF NOT EXISTS work_role_grants (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 user_id INTEGER NOT NULL,
 role_code TEXT NOT NULL CHECK(role_code IN ('director','assistant_director','writer','producer','line_producer','production_dept','art','costume','script_supervisor','catering','health_viewer')),
 seat TEXT CHECK(seat IS NULL OR seat IN ('chief','second','third')),
 kind TEXT NOT NULL CHECK(kind IN ('grant','end')),
 ends_grant_id INTEGER,
 reason TEXT CHECK(reason IS NULL OR length(reason) BETWEEN 1 AND 500),
 granted_by INTEGER NOT NULL,
 granted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id),
 UNIQUE(org_id,ends_grant_id),
 CHECK((kind='grant' AND ends_grant_id IS NULL) OR (kind='end' AND ends_grant_id IS NOT NULL)),
 CHECK(seat IS NULL OR role_code='assistant_director'),
 FOREIGN KEY(org_id,work_id) REFERENCES works(org_id,id),
 FOREIGN KEY(org_id,user_id) REFERENCES memberships(org_id,user_id),
 FOREIGN KEY(org_id,granted_by) REFERENCES memberships(org_id,user_id),
 FOREIGN KEY(org_id,ends_grant_id) REFERENCES work_role_grants(org_id,id)
);
CREATE TRIGGER IF NOT EXISTS work_role_grants_no_update BEFORE UPDATE ON work_role_grants BEGIN SELECT RAISE(ABORT,'work role record immutable'); END;
CREATE TRIGGER IF NOT EXISTS work_role_grants_no_delete BEFORE DELETE ON work_role_grants BEGIN SELECT RAISE(ABORT,'work role record immutable'); END;
-- 終了の行は、同じ作品・同じ人・同じ役目の付与の行だけを指す
CREATE TRIGGER IF NOT EXISTS work_role_grants_end_target BEFORE INSERT ON work_role_grants
 WHEN NEW.kind='end' AND NOT EXISTS(SELECT 1 FROM work_role_grants g WHERE g.org_id=NEW.org_id AND g.id=NEW.ends_grant_id AND g.kind='grant' AND g.work_id=NEW.work_id AND g.user_id=NEW.user_id AND g.role_code=NEW.role_code)
 BEGIN SELECT RAISE(ABORT,'work role end must point to its grant'); END;
-- 同じ作品・同じ人・同じ役目の付与は、いま有効なものを1つまでにする（外してから付け直す）
CREATE TRIGGER IF NOT EXISTS work_role_grants_one_active BEFORE INSERT ON work_role_grants
 WHEN NEW.kind='grant' AND EXISTS(SELECT 1 FROM work_role_grants g WHERE g.org_id=NEW.org_id AND g.work_id=NEW.work_id AND g.user_id=NEW.user_id AND g.role_code=NEW.role_code AND g.kind='grant'
   AND NOT EXISTS(SELECT 1 FROM work_role_grants e WHERE e.org_id=g.org_id AND e.ends_grant_id=g.id))
 BEGIN SELECT RAISE(ABORT,'work role already granted'); END;
CREATE INDEX IF NOT EXISTS work_role_grants_work_idx ON work_role_grants(org_id,work_id);
CREATE INDEX IF NOT EXISTS work_role_grants_user_idx ON work_role_grants(org_id,user_id);
