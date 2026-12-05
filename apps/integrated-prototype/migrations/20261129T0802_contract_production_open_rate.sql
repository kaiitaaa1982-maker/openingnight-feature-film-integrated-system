-- 受託制作の契約の版の受託費率（＝制作委託費率）を、既定なし・未入力あり・0〜10000 bps にする（会社ルートの plans/2026-11-28-production-money-line.md の手順7。
-- 代表の裁定 2026-11-28〈brain の D-064 決定2〉と答え 2026-11-29〈幅は 0〜100%。0% は制作委託費なしで、未入力とは別〉。要件 docs/requirements/revenue/contract-work.md の
-- FR-REV-CWORK-035、project-cashflow-forecast-actual.md の FR-REV-YOJITSU-044、expenses/remainder-share.md の FR-EXP-REMAIN-006）。
-- 足すだけの移行: 3表と、その表だけのトリガーを作り、移行 0013 の版の表に入れ方のトリガーを2本足す。既存の表の列・制約・行は変えない。名前は時刻つき（docs/rules/database.md）。
--
-- なぜ別の表か: 移行 0013 の contract_production_versions.markup_bps は NOT NULL・DEFAULT 1000・CHECK 1000〜1500 で、SQLite（D1）は列の CHECK・既定・NOT NULL を
--   ALTER で変えられない。表の作り直し（新しい表へ行を写して名前を替える）は既存の行を書き直し、PostgreSQL の定義の変換（scripts/pg-ddl.mjs）も ADD COLUMN しか受けない。
--   0013 の表に列を足す形は、新しい版にも markup_bps へ 1000〜1500 のどれかを入れさせる（未入力・0%・20% の版に、決まった率を入れることになる）。
--   そこで、これから足す版は同じ形の新しい表（_v2）に入れ、0013 の表は 2026-11-29 より前の版を読むためだけに残す。
-- contract_production_versions_v2: 版（案件ごとの連番。番号は 0013 の表と通して数え、両方の表の最新の番号が有効）。markup_bps は NULL（未入力）か 0〜10000 の整数の bp で、
--   既定の値を持たない。fee_yen（受託費＝制作委託費）は markup_bps が NULL なら NULL、あれば総製作費×率の truncate（0013 と同じ式。どちらも 0 以上の整数なので
--   整数の割り算の切り捨てが truncate と同じ）。0% は受託費 0円で、未入力（NULL）と別に持つ。ほかの列は 0013 と同じ。
-- contract_production_milestones_v2: その版の支払いの節目（0013 の contract_production_milestones と同じ決まり。和が 10000）。
-- 0013 の表への入れ方: 同じ案件の版がこの表にあるときは、0013 の表に版を足せない（古い Worker からの書き込みが番号を取り違えないように。文は 0013 の番号の取り合いと同じ）。
-- 読む側（src/planning/planning-store.mjs）は2つの表をつないで1つの版の並びにする。同じ版の番号が2つの表に並んだら、その版は揃っていない扱いにする。
-- contract_production_version_numbers: 2026-11-29 からあとに足した版の番号の控え（技術の表。業務の値は持たない）。どちらの表に版を足しても、行を入れた直後のトリガー
--   （AFTER INSERT）が案件と版の番号をこの表へ入れる。主キーが同じ番号を1つしか受けないので、PostgreSQL（READ COMMITTED）で 0013 の表と _v2 の表へ同時に足した
--   2つの版が互いを見ずに同じ番号を取ると、あとの方は先の方の終わりを待ってから一意の違反で落ちる（受け口は 409 に読む）。D1（SQLite）は書き込みが直列なので、
--   版の番号の決まり（_sequence）が先に断り、この表は同じ番号を受けない控えになるだけ。それより前の版の番号は入れない（新しい番号は必ず最新より大きい）。
--   案件の行から選んで入れる（PostgreSQL の定義の変換が FROM のある INSERT だけを受けるため。版の行は外部キーで案件があるので、いつも1行入る）。
-- 配備の順: この移行を当ててから新しい Worker（新しい Worker は _v2 と番号の控えを読む。要件 contract-work.md の「前提とやらないこと」）。
--
-- 0013 と同じく、トリガーの本体に CASE を書かず、決まりごとに WHEN 句のトリガーを1本ずつ作る。文は 0013 と同じ（受け口の 409 の見分けを変えない）。
-- 手元の SQLite（src/db.mjs）は作るだけの文なので毎回当てる。

CREATE TABLE IF NOT EXISTS contract_production_version_numbers (
 org_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 version_no INTEGER NOT NULL CHECK(typeof(version_no)='integer' AND version_no>0),
 PRIMARY KEY(org_id,project_id,version_no),
 FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id)
);
CREATE TRIGGER IF NOT EXISTS contract_production_version_numbers_no_update BEFORE UPDATE ON contract_production_version_numbers BEGIN SELECT RAISE(ABORT,'contract production version is append-only'); END;
CREATE TRIGGER IF NOT EXISTS contract_production_version_numbers_no_delete BEFORE DELETE ON contract_production_version_numbers BEGIN SELECT RAISE(ABORT,'contract production version is append-only'); END;

CREATE TABLE IF NOT EXISTS contract_production_versions_v2 (
 org_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 version_no INTEGER NOT NULL CHECK(typeof(version_no)='integer' AND version_no>0),
 budget_yen INTEGER NOT NULL CHECK(typeof(budget_yen)='integer' AND budget_yen BETWEEN 1 AND 1000000000000),
 markup_bps INTEGER CHECK(markup_bps IS NULL OR (typeof(markup_bps)='integer' AND markup_bps BETWEEN 0 AND 10000)),
 fee_yen INTEGER CHECK((markup_bps IS NULL AND fee_yen IS NULL)
  OR (markup_bps IS NOT NULL AND fee_yen IS NOT NULL AND typeof(fee_yen)='integer' AND fee_yen=budget_yen*markup_bps/10000)),
 milestone_count INTEGER NOT NULL CHECK(typeof(milestone_count)='integer' AND milestone_count BETWEEN 1 AND 60),
 contract_reference TEXT CHECK(contract_reference IS NULL OR length(trim(contract_reference)) BETWEEN 1 AND 500),
 note TEXT CHECK(note IS NULL OR length(note) BETWEEN 1 AND 2000),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(org_id,project_id,version_no),
 FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
-- 決まりの順: 版の番号（0013 の表と通して数える）→ 案件の型 → 入れたあとに番号の控え。案件が無い（別の組織の案件を含む）ときは型の決まりに当てず、外部キーで断る
CREATE TRIGGER IF NOT EXISTS contract_production_versions_v2_sequence BEFORE INSERT ON contract_production_versions_v2
 WHEN NEW.version_no<>(SELECT COALESCE(MAX(x.version_no),0)+1 FROM (
   SELECT a.version_no FROM contract_production_versions a WHERE a.org_id=NEW.org_id AND a.project_id=NEW.project_id
   UNION ALL SELECT b.version_no FROM contract_production_versions_v2 b WHERE b.org_id=NEW.org_id AND b.project_id=NEW.project_id) x)
 BEGIN SELECT RAISE(ABORT,'stale contract production version'); END;
CREATE TRIGGER IF NOT EXISTS contract_production_versions_v2_project_type BEFORE INSERT ON contract_production_versions_v2
 WHEN NEW.version_no=(SELECT COALESCE(MAX(x.version_no),0)+1 FROM (
   SELECT a.version_no FROM contract_production_versions a WHERE a.org_id=NEW.org_id AND a.project_id=NEW.project_id
   UNION ALL SELECT b.version_no FROM contract_production_versions_v2 b WHERE b.org_id=NEW.org_id AND b.project_id=NEW.project_id) x)
  AND EXISTS(SELECT 1 FROM projects p WHERE p.org_id=NEW.org_id AND p.id=NEW.project_id AND p.project_type IS NOT 'contract_production')
 BEGIN SELECT RAISE(ABORT,'contract production version needs a contract production project'); END;
CREATE TRIGGER IF NOT EXISTS contract_production_versions_v2_number AFTER INSERT ON contract_production_versions_v2
 BEGIN INSERT INTO contract_production_version_numbers(org_id,project_id,version_no)
  SELECT NEW.org_id,NEW.project_id,NEW.version_no FROM projects p WHERE p.org_id=NEW.org_id AND p.id=NEW.project_id; END;
CREATE TRIGGER IF NOT EXISTS contract_production_versions_v2_no_update BEFORE UPDATE ON contract_production_versions_v2 BEGIN SELECT RAISE(ABORT,'contract production version is append-only'); END;
CREATE TRIGGER IF NOT EXISTS contract_production_versions_v2_no_delete BEFORE DELETE ON contract_production_versions_v2 BEGIN SELECT RAISE(ABORT,'contract production version is append-only'); END;
-- 0013 の表: 同じ案件の版が _v2 にあるときは足せない（番号は _v2 の表が先へ進めている）。足した版の番号は控えへ入れる（_v2 と同時に同じ番号を取らせない）
CREATE TRIGGER IF NOT EXISTS contract_production_versions_after_v2 BEFORE INSERT ON contract_production_versions
 WHEN EXISTS(SELECT 1 FROM contract_production_versions_v2 b WHERE b.org_id=NEW.org_id AND b.project_id=NEW.project_id)
 BEGIN SELECT RAISE(ABORT,'stale contract production version'); END;
CREATE TRIGGER IF NOT EXISTS contract_production_versions_number AFTER INSERT ON contract_production_versions
 BEGIN INSERT INTO contract_production_version_numbers(org_id,project_id,version_no)
  SELECT NEW.org_id,NEW.project_id,NEW.version_no FROM projects p WHERE p.org_id=NEW.org_id AND p.id=NEW.project_id; END;

-- 支払いの節目（0013 の contract_production_milestones と同じ決まり。決まりの順: 連番 → 行の数 → 月の順 → 割合の和）
CREATE TABLE IF NOT EXISTS contract_production_milestones_v2 (
 org_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 version_no INTEGER NOT NULL,
 seq INTEGER NOT NULL CHECK(typeof(seq)='integer' AND seq>0),
 due_on TEXT NOT NULL CHECK(length(due_on)=10 AND substr(due_on,5,1)='-' AND substr(due_on,8,1)='-'
  AND ltrim(substr(due_on,1,4)||substr(due_on,6,2),'0123456789')=''
  AND substr(due_on,6,2) BETWEEN '01' AND '12' AND substr(due_on,9,2)='01'),
 share_bps INTEGER NOT NULL CHECK(typeof(share_bps)='integer' AND share_bps BETWEEN 1 AND 10000),
 PRIMARY KEY(org_id,project_id,version_no,seq),
 FOREIGN KEY(org_id,project_id,version_no) REFERENCES contract_production_versions_v2(org_id,project_id,version_no)
);
CREATE TRIGGER IF NOT EXISTS contract_production_milestones_v2_order BEFORE INSERT ON contract_production_milestones_v2
 WHEN NEW.seq<>(SELECT COALESCE(MAX(m.seq),0)+1 FROM contract_production_milestones_v2 m WHERE m.org_id=NEW.org_id AND m.project_id=NEW.project_id AND m.version_no=NEW.version_no)
 BEGIN SELECT RAISE(ABORT,'contract milestone out of order'); END;
CREATE TRIGGER IF NOT EXISTS contract_production_milestones_v2_count BEFORE INSERT ON contract_production_milestones_v2
 WHEN NEW.seq=(SELECT COALESCE(MAX(m.seq),0)+1 FROM contract_production_milestones_v2 m WHERE m.org_id=NEW.org_id AND m.project_id=NEW.project_id AND m.version_no=NEW.version_no)
  AND NEW.seq>(SELECT v.milestone_count FROM contract_production_versions_v2 v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.version_no=NEW.version_no)
 BEGIN SELECT RAISE(ABORT,'contract milestone beyond the count'); END;
CREATE TRIGGER IF NOT EXISTS contract_production_milestones_v2_month_order BEFORE INSERT ON contract_production_milestones_v2
 WHEN NEW.seq=(SELECT COALESCE(MAX(m.seq),0)+1 FROM contract_production_milestones_v2 m WHERE m.org_id=NEW.org_id AND m.project_id=NEW.project_id AND m.version_no=NEW.version_no)
  AND NEW.seq<=(SELECT v.milestone_count FROM contract_production_versions_v2 v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.version_no=NEW.version_no)
  AND EXISTS(SELECT 1 FROM contract_production_milestones_v2 m WHERE m.org_id=NEW.org_id AND m.project_id=NEW.project_id AND m.version_no=NEW.version_no AND m.seq=NEW.seq-1 AND m.due_on>=NEW.due_on)
 BEGIN SELECT RAISE(ABORT,'contract milestone month goes back'); END;
CREATE TRIGGER IF NOT EXISTS contract_production_milestones_v2_share_total BEFORE INSERT ON contract_production_milestones_v2
 WHEN NEW.seq=(SELECT COALESCE(MAX(m.seq),0)+1 FROM contract_production_milestones_v2 m WHERE m.org_id=NEW.org_id AND m.project_id=NEW.project_id AND m.version_no=NEW.version_no)
  AND NEW.seq<=(SELECT v.milestone_count FROM contract_production_versions_v2 v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.version_no=NEW.version_no)
  AND NOT EXISTS(SELECT 1 FROM contract_production_milestones_v2 m WHERE m.org_id=NEW.org_id AND m.project_id=NEW.project_id AND m.version_no=NEW.version_no AND m.seq=NEW.seq-1 AND m.due_on>=NEW.due_on)
  AND ((SELECT COALESCE(SUM(m.share_bps),0) FROM contract_production_milestones_v2 m WHERE m.org_id=NEW.org_id AND m.project_id=NEW.project_id AND m.version_no=NEW.version_no)+NEW.share_bps>10000
   OR (NEW.seq=(SELECT v.milestone_count FROM contract_production_versions_v2 v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.version_no=NEW.version_no)
    AND (SELECT COALESCE(SUM(m.share_bps),0) FROM contract_production_milestones_v2 m WHERE m.org_id=NEW.org_id AND m.project_id=NEW.project_id AND m.version_no=NEW.version_no)+NEW.share_bps<>10000))
 BEGIN SELECT RAISE(ABORT,'contract milestone shares must total 10000'); END;
CREATE TRIGGER IF NOT EXISTS contract_production_milestones_v2_no_update BEFORE UPDATE ON contract_production_milestones_v2 BEGIN SELECT RAISE(ABORT,'contract production version is append-only'); END;
CREATE TRIGGER IF NOT EXISTS contract_production_milestones_v2_no_delete BEFORE DELETE ON contract_production_milestones_v2 BEGIN SELECT RAISE(ABORT,'contract production version is append-only'); END;
