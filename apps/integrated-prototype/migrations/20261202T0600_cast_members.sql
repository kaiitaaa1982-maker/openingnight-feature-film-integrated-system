-- キャスト一覧（会社ルートの plans/2026-11-11-cast-list.md の PR-B。要件 docs/requirements/production/cast-list.md の
-- FR-PROD-CAST-001〜009・029・039〜043。健康に関わる項目と NG 日はこの移行に入れない）。
-- キャストを組織の中で1人1件の記録として持ち、マネージャー（複数・連絡先つき）と CM の競合案件（複数）を子の表に持つ。
-- 役との結び付きは役の行（production_characters）とは別の表に追記だけで持ち、制作画面の保存（役を消して入れ直す）で切れない（FR-PROD-CAST-008）。
-- 足すだけの移行: 4表と、その表だけのトリガーを作る。既存の表の列・制約・トリガーは変えない。
-- ファイル名は 20261202T0600（main の最後の移行 20261202T0500 の次。#297 は 0064、その後 20261130T1125 だったが、どちらも main の並びに割り込む）。
--
-- キャストの記録は版の番号つきで上書きし、何を直したかは監査の記録に項目名だけで残す（値は残さない。FR-PROD-CAST-024）。
-- 金額は持たない。トリガーの本体に CASE を書かない。形の CHECK は GLOB を使わない。

CREATE TABLE IF NOT EXISTS cast_members (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
 name_kana TEXT CHECK(name_kana IS NULL OR length(name_kana) BETWEEN 1 AND 120),
 phone TEXT CHECK(phone IS NULL OR length(phone) BETWEEN 1 AND 40),
 email TEXT CHECK(email IS NULL OR length(email) BETWEEN 3 AND 254),
 agency_partner_id INTEGER,
 favorite_food TEXT CHECK(favorite_food IS NULL OR length(favorite_food) BETWEEN 1 AND 500),
 smokes INTEGER CHECK(smokes IS NULL OR smokes IN (0,1)),
 can_smoke_on_screen INTEGER CHECK(can_smoke_on_screen IS NULL OR can_smoke_on_screen IN (0,1)),
 notes TEXT CHECK(notes IS NULL OR length(notes) BETWEEN 1 AND 2000),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_by INTEGER NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id),
 FOREIGN KEY(org_id,agency_partner_id) REFERENCES partners(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id),
 FOREIGN KEY(org_id,updated_by) REFERENCES memberships(org_id,user_id)
);
CREATE INDEX IF NOT EXISTS cast_members_org_idx ON cast_members(org_id,name);

-- マネージャー（1人のキャストに何人でも。FR-PROD-CAST-003・043）。キャストの保存のたびに入れ直す
CREATE TABLE IF NOT EXISTS cast_managers (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 cast_id INTEGER NOT NULL,
 sort_no INTEGER NOT NULL CHECK(sort_no BETWEEN 1 AND 20),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
 phone TEXT CHECK(phone IS NULL OR length(phone) BETWEEN 1 AND 40),
 email TEXT CHECK(email IS NULL OR length(email) BETWEEN 3 AND 254),
 UNIQUE(org_id,cast_id,sort_no),
 FOREIGN KEY(org_id,cast_id) REFERENCES cast_members(org_id,id)
);

-- CM の競合案件（業種・社名・期間は必須、商品名は備考。FR-PROD-CAST-004・039）。キャストの保存のたびに入れ直す
CREATE TABLE IF NOT EXISTS cast_cm_conflicts (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 cast_id INTEGER NOT NULL,
 sort_no INTEGER NOT NULL CHECK(sort_no BETWEEN 1 AND 50),
 industry TEXT NOT NULL CHECK(length(trim(industry)) BETWEEN 1 AND 60),
 company TEXT NOT NULL CHECK(length(trim(company)) BETWEEN 1 AND 120),
 starts_on TEXT NOT NULL CHECK(length(starts_on)=10 AND substr(starts_on,5,1)='-' AND substr(starts_on,8,1)='-'
   AND ltrim(substr(starts_on,1,4)||substr(starts_on,6,2)||substr(starts_on,9,2),'0123456789')=''
   AND substr(starts_on,6,2) BETWEEN '01' AND '12' AND substr(starts_on,9,2) BETWEEN '01' AND '31'),
 ends_on TEXT NOT NULL CHECK(length(ends_on)=10 AND substr(ends_on,5,1)='-' AND substr(ends_on,8,1)='-'
   AND ltrim(substr(ends_on,1,4)||substr(ends_on,6,2)||substr(ends_on,9,2),'0123456789')=''
   AND substr(ends_on,6,2) BETWEEN '01' AND '12' AND substr(ends_on,9,2) BETWEEN '01' AND '31'),
 note TEXT CHECK(note IS NULL OR length(note) BETWEEN 1 AND 500),
 CHECK(starts_on<=ends_on),
 UNIQUE(org_id,cast_id,sort_no),
 FOREIGN KEY(org_id,cast_id) REFERENCES cast_members(org_id,id)
);

-- 役とキャストの結び付き（役の ID＝production_characters.key で結ぶ。FR-PROD-CAST-006〜008・042）。
-- 追記だけ。外すときは元の結び付きの行を指す外しの行を足す。いまの結び付きは外しの無い結び付きの行から導く。
-- 役の行への外部キーは持たない（制作画面の保存が役の行を消して入れ直すため。FR-PROD-CAST-008）
CREATE TABLE IF NOT EXISTS cast_role_links (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 character_key TEXT NOT NULL CHECK(length(character_key) BETWEEN 1 AND 320),
 cast_id INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('link','unlink')),
 ends_link_id INTEGER,
 linked_by INTEGER NOT NULL,
 linked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id),
 UNIQUE(org_id,ends_link_id),
 CHECK((kind='link' AND ends_link_id IS NULL) OR (kind='unlink' AND ends_link_id IS NOT NULL)),
 FOREIGN KEY(org_id,work_id) REFERENCES works(org_id,id),
 FOREIGN KEY(org_id,cast_id) REFERENCES cast_members(org_id,id),
 FOREIGN KEY(org_id,linked_by) REFERENCES memberships(org_id,user_id),
 FOREIGN KEY(org_id,ends_link_id) REFERENCES cast_role_links(org_id,id)
);
CREATE TRIGGER IF NOT EXISTS cast_role_links_no_update BEFORE UPDATE ON cast_role_links BEGIN SELECT RAISE(ABORT,'cast role link immutable'); END;
CREATE TRIGGER IF NOT EXISTS cast_role_links_no_delete BEFORE DELETE ON cast_role_links BEGIN SELECT RAISE(ABORT,'cast role link immutable'); END;
-- 外しの行は、同じ作品・同じ役・同じキャストの結び付きの行だけを指す
CREATE TRIGGER IF NOT EXISTS cast_role_links_unlink_target BEFORE INSERT ON cast_role_links
 WHEN NEW.kind='unlink' AND NOT EXISTS(SELECT 1 FROM cast_role_links l WHERE l.org_id=NEW.org_id AND l.id=NEW.ends_link_id AND l.kind='link' AND l.work_id=NEW.work_id AND l.character_key=NEW.character_key AND l.cast_id=NEW.cast_id)
 BEGIN SELECT RAISE(ABORT,'cast role unlink must point to its link'); END;
-- 1つの役に結ぶキャストは、いま1人まで（FR-PROD-CAST-042。外してから結び直す）
CREATE TRIGGER IF NOT EXISTS cast_role_links_one_cast BEFORE INSERT ON cast_role_links
 WHEN NEW.kind='link' AND EXISTS(SELECT 1 FROM cast_role_links l WHERE l.org_id=NEW.org_id AND l.work_id=NEW.work_id AND l.character_key=NEW.character_key AND l.kind='link'
   AND NOT EXISTS(SELECT 1 FROM cast_role_links u WHERE u.org_id=l.org_id AND u.ends_link_id=l.id))
 BEGIN SELECT RAISE(ABORT,'cast role already linked'); END;
CREATE INDEX IF NOT EXISTS cast_role_links_work_idx ON cast_role_links(org_id,work_id);
CREATE INDEX IF NOT EXISTS cast_role_links_cast_idx ON cast_role_links(org_id,cast_id);
