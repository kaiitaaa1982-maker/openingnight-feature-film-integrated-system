-- 報酬の行（会社ルートの plans/2026-10-08-phase1-five-second-yojitsu.md の香盤表 #17「報酬と利益の並び」。要件 docs/requirements/accounting/compensation.md）。
-- 足すだけの移行: 1表と、その表だけの索引・トリガーを作る。既存の表の列・制約・トリガーは変えない。名前は時刻つき（docs/rules/database.md）。
--
-- compensation_lines: 給与明細から読んだ、本人（owner_user_id）の報酬の1行。月（month）は計上月（働いた月。10月末の入社の日割りは10月）、
--   支給日（paid_on）は明細の支給日。種類（kind）は salary 月の給与（基本給・職能手当。日割りを含む）／overtime 時間外・深夜／
--   commute 通勤費／rent_allowance 家賃補助／other_allowance ほかの手当。額は会社が払う総支給の側（本人の控除〈社会保険・所得税〉は引かない）。
--   会社が負担する社会保険（法定福利費）は明細に無いので、この表に入れない（PL では手入力の 6230 法定福利費で補う）。
--   読めるのは owner 本人だけ（受け口が絞る。管理者にも行を返さない）。データ一覧・一括出力・帳票の対象外（表名で除く）。
--   会社の PL へは月×PL の科目の合計だけを渡す（src/pl-bs/pl-bs-data.mjs）。
--   変更・削除はできない。直すときは取消の行（reverses_id。同じ本人・月・種類で額の符号が逆）を足して入れ直す。
--
-- トリガーの本体に CASE を書かない。形の CHECK は GLOB を使わない。手元の SQLite（src/db.mjs）は作るだけの文なので毎回当てる。

CREATE TABLE IF NOT EXISTS compensation_lines (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 owner_user_id INTEGER NOT NULL,
 month TEXT NOT NULL CHECK(length(month)=7 AND substr(month,5,1)='-' AND ltrim(substr(month,1,4)||substr(month,6,2),'0123456789')=''
  AND substr(month,6,2) BETWEEN '01' AND '12'),
 kind TEXT NOT NULL CHECK(kind IN ('salary','overtime','commute','rent_allowance','other_allowance')),
 amount_yen INTEGER NOT NULL CHECK(typeof(amount_yen)='integer' AND amount_yen BETWEEN -1000000000 AND 1000000000 AND amount_yen<>0),
 paid_on TEXT CHECK(paid_on IS NULL OR (length(paid_on)=10 AND substr(paid_on,5,1)='-' AND substr(paid_on,8,1)='-'
  AND ltrim(substr(paid_on,1,4)||substr(paid_on,6,2)||substr(paid_on,9,2),'0123456789')='')),
 basis TEXT NOT NULL CHECK(length(trim(basis)) BETWEEN 1 AND 500),
 status TEXT NOT NULL CHECK(status IN ('unverified','reviewed')),
 reverses_id INTEGER,
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id),
 CHECK(reverses_id IS NULL OR reverses_id<>id),
 CHECK((reverses_id IS NULL AND amount_yen>0) OR (reverses_id IS NOT NULL AND amount_yen<0)),
 FOREIGN KEY(org_id,owner_user_id) REFERENCES memberships(org_id,user_id),
 FOREIGN KEY(org_id,reverses_id) REFERENCES compensation_lines(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS compensation_lines_reversal ON compensation_lines(org_id,reverses_id) WHERE reverses_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS compensation_lines_owner_month ON compensation_lines(org_id,owner_user_id,month);
CREATE INDEX IF NOT EXISTS compensation_lines_author_idx ON compensation_lines(org_id,created_by);
CREATE TRIGGER IF NOT EXISTS compensation_lines_no_update BEFORE UPDATE ON compensation_lines BEGIN SELECT RAISE(ABORT,'報酬の行は変更できません。取消の行を足して入れ直してください'); END;
CREATE TRIGGER IF NOT EXISTS compensation_lines_no_delete BEFORE DELETE ON compensation_lines BEGIN SELECT RAISE(ABORT,'報酬の行は削除できません。取消の行を足してください'); END;
-- 取消の行は、取り消す行（取消ではない行）と同じ本人・月・種類で、額の符号が逆
CREATE TRIGGER IF NOT EXISTS compensation_lines_reversal_scope BEFORE INSERT ON compensation_lines
WHEN NEW.reverses_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM compensation_lines o WHERE o.org_id=NEW.org_id AND o.id=NEW.reverses_id AND o.reverses_id IS NULL
  AND o.owner_user_id=NEW.owner_user_id AND o.month=NEW.month AND o.kind=NEW.kind AND o.amount_yen=-NEW.amount_yen) BEGIN
  SELECT RAISE(ABORT,'取消の行は、取り消す行と同じ本人・月・種類で、額の符号を逆にしてください');
END;
