-- 締め（実費の確定の記録）と、条件の版が確かめた時点の受託制作の契約の版の番号（会社ルートの plans/2026-11-28-production-money-line.md の手順9。
-- 代表の裁定 2026-11-28〈brain の D-064〉と 2026-11-30 の承認〈要件の要確認2・4・5〉。要件 docs/requirements/expenses/remainder-share.md の
-- FR-EXP-REMAIN-005・030〜034・045、production-cost.md の FR-EXP-PCOST-030〜032 の型）。
-- 足すだけの移行: 条件の版の表に列を1つと、その列だけのトリガーを足し、締めの2表とその表だけのトリガーを作る。案件ごとの止めの表を作って既存の案件の行を入れ、
-- 締めの材料の表（案件・実費の行・取消・確認・条件の版・受託制作の契約の版・予算書の確定）に、止めの行を進める AFTER INSERT のトリガーを足す。
-- 既存の表の行は変えない（条件の版の古い行の新しい列は NULL のまま。読む側は「確かめた契約の版の番号が無い」として未確認に倒す）。名前は時刻つき（docs/rules/database.md）。
--
-- remainder_terms_versions.contract_version_no: その版を足した時点の受託制作の契約の最新の版の番号（契約の版が無ければ NULL）。「契約書で確かめた」の印は、
--   この番号の契約の版の率と総製作費まで確かめたと読む（要確認5）。最新の契約の版の番号がこれより大きい（か、NULL で契約の版がある）ときは、
--   制作委託費から出した額を未確認にする（src/expenses/remainder-terms/remainder-terms-model.mjs の contractNewer）。入れるときは、そのときの最新の
--   契約の版の番号でなければ断る（読んだあとに契約の版が足された古い画面の版）。NULL は断らない（この移行の前の Worker が足す版。未確認に倒れる）。
-- remainder_closings: 締めの記録（案件ごとの連番。追記だけ。最新の番号がいまの締め。FR-EXP-REMAIN-030・032・033）。締めた人・日時、予算書の確定版・
--   条件の版・契約の版の番号、その時点の予算（総合計）・制作委託費・自社のフィー・予算の内にある自社の取り分・実費の合計（取消を除く）と行の数・
--   残金（負は超過）・会社の分（残金の会社の行の和。超過のときは会社の負担を負で）・会社に残る額を持つ。額は src/expenses/project-money/ の
--   取り分の額の純関数（remainderAmounts）が出した値を写すだけで、ここでは計算しない。DB は式の恒等（残金＝予算−取り分−実費、取り分＝自社のフィー
--   ＋内のときの制作委託費、会社に残る＝制作委託費＋自社のフィー＋会社の分）と、締める時点の最新の版（条件・契約・予算書の確定）を指すことを守る。
--   型「受託制作」の案件だけ（FR-EXP-REMAIN-001）。
-- remainder_closing_lines: 締めの記録の行（残金のときは行き先〈会社・個人・プール〉、超過のときは負担〈会社・個人・発注元〉の行ごとの額）。
--   最後の行で、行の額の和が残金（超過は超過の額）と、会社の行の和が会社の分と一致しなければ断る。プールの行は持ち方と送り先を必ず持つ（要件の (8)）。
-- 版と子の行は同じ batch で足し、あとから変えない（変更・削除はトリガーで断る）。読んでから書くまでに実費の行が変わったら、受け口が同じ batch に
--   入れる transaction_guards の止めが断る（FR-EXP-REMAIN-032）。
--
-- 移行 0013・20261129T0803 と同じく、トリガーの本体に CASE を書かず、決まりごとに WHEN 句のトリガーを1本ずつ作り、後ろの決まりの WHEN に
-- 「前の決まりに当たらない」を足して、D1 と PostgreSQL で同じ文で断る。手元の SQLite（src/db.mjs）は列がまだ無い DB にだけ当てる。

ALTER TABLE remainder_terms_versions ADD COLUMN contract_version_no INTEGER CHECK(contract_version_no IS NULL OR (typeof(contract_version_no)='integer' AND contract_version_no>0));
-- 決まりの順: 版の番号（_sequence）→ 案件の型（_project_type）→ 確かめた契約の版の番号（ここ）
CREATE TRIGGER IF NOT EXISTS remainder_terms_versions_contract_version BEFORE INSERT ON remainder_terms_versions
 WHEN NEW.version_no=(SELECT COALESCE(MAX(v.version_no),0)+1 FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id)
  AND NOT EXISTS(SELECT 1 FROM projects p WHERE p.org_id=NEW.org_id AND p.id=NEW.project_id AND p.project_type IS NOT 'contract_production')
  AND NEW.contract_version_no IS NOT NULL
  AND NEW.contract_version_no IS NOT (SELECT MAX(x.version_no) FROM (
   SELECT a.version_no FROM contract_production_versions a WHERE a.org_id=NEW.org_id AND a.project_id=NEW.project_id
   UNION ALL SELECT b.version_no FROM contract_production_versions_v2 b WHERE b.org_id=NEW.org_id AND b.project_id=NEW.project_id) x)
 BEGIN SELECT RAISE(ABORT,'remainder terms contract version is not the latest'); END;

CREATE TABLE IF NOT EXISTS remainder_closings (
 org_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 closing_no INTEGER NOT NULL CHECK(typeof(closing_no)='integer' AND closing_no>0),
 budget_version_no INTEGER NOT NULL CHECK(typeof(budget_version_no)='integer' AND budget_version_no>0),
 terms_version_no INTEGER NOT NULL CHECK(typeof(terms_version_no)='integer' AND terms_version_no>0),
 contract_version_no INTEGER NOT NULL CHECK(typeof(contract_version_no)='integer' AND contract_version_no>0),
 fee_placement TEXT NOT NULL CHECK(fee_placement IN ('inside','outside')),
 budget_ex_tax_yen INTEGER NOT NULL CHECK(typeof(budget_ex_tax_yen)='integer' AND budget_ex_tax_yen BETWEEN 0 AND 9007199254740991),
 commission_yen INTEGER NOT NULL CHECK(typeof(commission_yen)='integer' AND commission_yen BETWEEN 0 AND 9007199254740991),
 self_fee_yen INTEGER NOT NULL CHECK(typeof(self_fee_yen)='integer' AND self_fee_yen BETWEEN 0 AND 9007199254740991),
 own_share_yen INTEGER NOT NULL CHECK(typeof(own_share_yen)='integer' AND own_share_yen BETWEEN 0 AND 9007199254740991),
 actual_ex_tax_yen INTEGER NOT NULL CHECK(typeof(actual_ex_tax_yen)='integer' AND actual_ex_tax_yen BETWEEN -9007199254740991 AND 9007199254740991),
 actual_line_count INTEGER NOT NULL CHECK(typeof(actual_line_count)='integer' AND actual_line_count>=0),
 remainder_yen INTEGER NOT NULL CHECK(typeof(remainder_yen)='integer' AND remainder_yen BETWEEN -9007199254740991 AND 9007199254740991),
 company_part_yen INTEGER NOT NULL CHECK(typeof(company_part_yen)='integer' AND company_part_yen BETWEEN -9007199254740991 AND 9007199254740991),
 company_keep_yen INTEGER NOT NULL CHECK(typeof(company_keep_yen)='integer' AND company_keep_yen BETWEEN -9007199254740991 AND 9007199254740991),
 line_count INTEGER NOT NULL CHECK(typeof(line_count)='integer' AND line_count BETWEEN 0 AND 30),
 closed_by INTEGER NOT NULL,
 closed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(remainder_yen=budget_ex_tax_yen-own_share_yen-actual_ex_tax_yen),
 CHECK((fee_placement='inside' AND own_share_yen=self_fee_yen+commission_yen) OR (fee_placement='outside' AND own_share_yen=self_fee_yen)),
 CHECK(company_keep_yen=commission_yen+self_fee_yen+company_part_yen),
 CHECK((remainder_yen>=0 AND company_part_yen BETWEEN 0 AND remainder_yen) OR (remainder_yen<0 AND company_part_yen BETWEEN remainder_yen AND 0)),
 CHECK(line_count>0 OR (remainder_yen=0 AND company_part_yen=0)),
 PRIMARY KEY(org_id,project_id,closing_no),
 FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
 FOREIGN KEY(org_id,project_id,budget_version_no) REFERENCES budget_versions(org_id,project_id,version_no),
 FOREIGN KEY(org_id,project_id,terms_version_no) REFERENCES remainder_terms_versions(org_id,project_id,version_no),
 FOREIGN KEY(org_id,closed_by) REFERENCES memberships(org_id,user_id)
);
-- 決まりの順: 案件の型 → 締める時点の最新（締めの番号が次・条件の版が最新・契約の版が最新・予算書の確定がこの版・前の締めの記録に行が欠けていない）
-- → 確かめた条件の版。案件が無い（別の組織の案件を含む）ときは型の決まりに当てず、外部キーで断る
CREATE TRIGGER IF NOT EXISTS remainder_closings_project_type BEFORE INSERT ON remainder_closings
 WHEN EXISTS(SELECT 1 FROM projects p WHERE p.org_id=NEW.org_id AND p.id=NEW.project_id AND p.project_type IS NOT 'contract_production')
 BEGIN SELECT RAISE(ABORT,'remainder closing needs a contract production project'); END;
CREATE TRIGGER IF NOT EXISTS remainder_closings_current BEFORE INSERT ON remainder_closings
 WHEN NOT EXISTS(SELECT 1 FROM projects p WHERE p.org_id=NEW.org_id AND p.id=NEW.project_id AND p.project_type IS NOT 'contract_production')
  AND (NEW.closing_no<>(SELECT COALESCE(MAX(c.closing_no),0)+1 FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id)
   OR NEW.terms_version_no IS NOT (SELECT MAX(v.version_no) FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id)
   OR NEW.contract_version_no IS NOT (SELECT MAX(x.version_no) FROM (
    SELECT a.version_no FROM contract_production_versions a WHERE a.org_id=NEW.org_id AND a.project_id=NEW.project_id
    UNION ALL SELECT b.version_no FROM contract_production_versions_v2 b WHERE b.org_id=NEW.org_id AND b.project_id=NEW.project_id) x)
   OR NOT EXISTS(SELECT 1 FROM budget_fixes f WHERE f.org_id=NEW.org_id AND f.project_id=NEW.project_id AND f.action='fix'
    AND f.seq=(SELECT MAX(x.seq) FROM budget_fixes x WHERE x.org_id=NEW.org_id AND x.project_id=NEW.project_id)
    AND f.version_id=(SELECT bv.id FROM budget_versions bv WHERE bv.org_id=NEW.org_id AND bv.project_id=NEW.project_id AND bv.version_no=NEW.budget_version_no))
   OR EXISTS(SELECT 1 FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id
    AND c.line_count<>(SELECT COUNT(*) FROM remainder_closing_lines r WHERE r.org_id=c.org_id AND r.project_id=c.project_id AND r.closing_no=c.closing_no)))
 BEGIN SELECT RAISE(ABORT,'stale remainder closing'); END;
-- 締める条件の版は「契約書で確かめた」の版で、確かめた契約の版の番号が締めの契約の版の番号と同じ（アプリを通さない書き込みで、未確認の版や
-- 契約の版が新しくなった版を指す締めを作らない。要確認5）
CREATE TRIGGER IF NOT EXISTS remainder_closings_terms_checked BEFORE INSERT ON remainder_closings
 WHEN NOT EXISTS(SELECT 1 FROM projects p WHERE p.org_id=NEW.org_id AND p.id=NEW.project_id AND p.project_type IS NOT 'contract_production')
  AND NOT (NEW.closing_no<>(SELECT COALESCE(MAX(c.closing_no),0)+1 FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id)
   OR NEW.terms_version_no IS NOT (SELECT MAX(v.version_no) FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id)
   OR NEW.contract_version_no IS NOT (SELECT MAX(x.version_no) FROM (
    SELECT a.version_no FROM contract_production_versions a WHERE a.org_id=NEW.org_id AND a.project_id=NEW.project_id
    UNION ALL SELECT b.version_no FROM contract_production_versions_v2 b WHERE b.org_id=NEW.org_id AND b.project_id=NEW.project_id) x)
   OR NOT EXISTS(SELECT 1 FROM budget_fixes f WHERE f.org_id=NEW.org_id AND f.project_id=NEW.project_id AND f.action='fix'
    AND f.seq=(SELECT MAX(x.seq) FROM budget_fixes x WHERE x.org_id=NEW.org_id AND x.project_id=NEW.project_id)
    AND f.version_id=(SELECT bv.id FROM budget_versions bv WHERE bv.org_id=NEW.org_id AND bv.project_id=NEW.project_id AND bv.version_no=NEW.budget_version_no))
   OR EXISTS(SELECT 1 FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id
    AND c.line_count<>(SELECT COUNT(*) FROM remainder_closing_lines r WHERE r.org_id=c.org_id AND r.project_id=c.project_id AND r.closing_no=c.closing_no)))
  AND NOT EXISTS(SELECT 1 FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.version_no=NEW.terms_version_no
   AND v.contract_check='checked' AND v.contract_version_no=NEW.contract_version_no)
 BEGIN SELECT RAISE(ABORT,'remainder closing needs checked terms'); END;
CREATE TRIGGER IF NOT EXISTS remainder_closings_no_update BEFORE UPDATE ON remainder_closings BEGIN SELECT RAISE(ABORT,'remainder closing is append-only'); END;
CREATE TRIGGER IF NOT EXISTS remainder_closings_no_delete BEFORE DELETE ON remainder_closings BEGIN SELECT RAISE(ABORT,'remainder closing is append-only'); END;

CREATE TABLE IF NOT EXISTS remainder_closing_lines (
 org_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 closing_no INTEGER NOT NULL,
 seq INTEGER NOT NULL CHECK(typeof(seq)='integer' AND seq>0),
 kind TEXT NOT NULL CHECK(kind IN ('company','person','pool','client')),
 destination_seq INTEGER CHECK(destination_seq IS NULL OR (typeof(destination_seq)='integer' AND destination_seq>0)),
 party_seq INTEGER CHECK(party_seq IS NULL OR (typeof(party_seq)='integer' AND party_seq>0)),
 partner_id INTEGER,
 role TEXT CHECK(role IS NULL OR role IN ('production_company','production_producer','line_producer','producer')),
 legal_form TEXT CHECK(legal_form IS NULL OR legal_form IN ('corporation','individual','unverified')),
 share_bps INTEGER CHECK(share_bps IS NULL OR (typeof(share_bps)='integer' AND share_bps BETWEEN 0 AND 10000)),
 amount_yen INTEGER CHECK(amount_yen IS NULL OR (typeof(amount_yen)='integer' AND amount_yen BETWEEN 1 AND 1000000000000)),
 pool_holding TEXT CHECK(pool_holding IS NULL OR pool_holding IN ('keep_in_company','carry_over')),
 pool_target TEXT CHECK(pool_target IS NULL OR pool_target IN ('work','undecided')),
 pool_work_id INTEGER,
 yen INTEGER NOT NULL CHECK(typeof(yen)='integer' AND yen BETWEEN 0 AND 9007199254740991),
 CHECK((kind='person' AND partner_id IS NOT NULL) OR (kind<>'person' AND partner_id IS NULL)),
 CHECK(share_bps IS NULL OR amount_yen IS NULL),
 CHECK((kind='pool' AND pool_holding IS NOT NULL AND pool_target IS NOT NULL) OR (kind<>'pool' AND pool_holding IS NULL AND pool_target IS NULL AND pool_work_id IS NULL)),
 CHECK(pool_target IS NULL OR (pool_target='undecided' AND pool_work_id IS NULL) OR (pool_target='work' AND pool_work_id IS NOT NULL)),
 PRIMARY KEY(org_id,project_id,closing_no,seq),
 FOREIGN KEY(org_id,project_id,closing_no) REFERENCES remainder_closings(org_id,project_id,closing_no),
 FOREIGN KEY(org_id,partner_id) REFERENCES partners(org_id,id),
 FOREIGN KEY(org_id,pool_work_id) REFERENCES works(org_id,id)
);
-- 決まりの順: 連番 → 行の数 → 種類（残金に発注元の行・超過にプールの行は無い）→ 最後の行で和（全部の行＝残金か超過の額、会社の行＝会社の分）
CREATE TRIGGER IF NOT EXISTS remainder_closing_lines_order BEFORE INSERT ON remainder_closing_lines
 WHEN NEW.seq<>(SELECT COALESCE(MAX(r.seq),0)+1 FROM remainder_closing_lines r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.closing_no=NEW.closing_no)
 BEGIN SELECT RAISE(ABORT,'remainder closing row out of order'); END;
CREATE TRIGGER IF NOT EXISTS remainder_closing_lines_count BEFORE INSERT ON remainder_closing_lines
 WHEN NEW.seq=(SELECT COALESCE(MAX(r.seq),0)+1 FROM remainder_closing_lines r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.closing_no=NEW.closing_no)
  AND NEW.seq>(SELECT c.line_count FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id AND c.closing_no=NEW.closing_no)
 BEGIN SELECT RAISE(ABORT,'remainder closing row beyond the count'); END;
CREATE TRIGGER IF NOT EXISTS remainder_closing_lines_kind BEFORE INSERT ON remainder_closing_lines
 WHEN NEW.seq=(SELECT COALESCE(MAX(r.seq),0)+1 FROM remainder_closing_lines r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.closing_no=NEW.closing_no)
  AND NEW.seq<=(SELECT c.line_count FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id AND c.closing_no=NEW.closing_no)
  AND ((NEW.kind='client' AND EXISTS(SELECT 1 FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id AND c.closing_no=NEW.closing_no
    AND c.remainder_yen>=0))
   OR (NEW.kind='pool' AND EXISTS(SELECT 1 FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id AND c.closing_no=NEW.closing_no
    AND c.remainder_yen<0)))
 BEGIN SELECT RAISE(ABORT,'remainder closing row kind does not fit'); END;
CREATE TRIGGER IF NOT EXISTS remainder_closing_lines_total BEFORE INSERT ON remainder_closing_lines
 WHEN NEW.seq=(SELECT COALESCE(MAX(r.seq),0)+1 FROM remainder_closing_lines r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.closing_no=NEW.closing_no)
  AND NEW.seq=(SELECT c.line_count FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id AND c.closing_no=NEW.closing_no)
  AND NOT ((NEW.kind='client' AND EXISTS(SELECT 1 FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id AND c.closing_no=NEW.closing_no
    AND c.remainder_yen>=0))
   OR (NEW.kind='pool' AND EXISTS(SELECT 1 FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id AND c.closing_no=NEW.closing_no
    AND c.remainder_yen<0)))
  AND ((SELECT COALESCE(SUM(r.yen),0) FROM remainder_closing_lines r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.closing_no=NEW.closing_no)+NEW.yen
    <>(SELECT abs(c.remainder_yen) FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id AND c.closing_no=NEW.closing_no)
   OR (NEW.kind='company' AND (SELECT COALESCE(SUM(r.yen),0) FROM remainder_closing_lines r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id
    AND r.closing_no=NEW.closing_no AND r.kind='company')+NEW.yen
    <>(SELECT abs(c.company_part_yen) FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id AND c.closing_no=NEW.closing_no))
   OR (NEW.kind<>'company' AND (SELECT COALESCE(SUM(r.yen),0) FROM remainder_closing_lines r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id
    AND r.closing_no=NEW.closing_no AND r.kind='company')
    <>(SELECT abs(c.company_part_yen) FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id AND c.closing_no=NEW.closing_no)))
 BEGIN SELECT RAISE(ABORT,'remainder closing rows must total the remainder'); END;
CREATE TRIGGER IF NOT EXISTS remainder_closing_lines_no_update BEFORE UPDATE ON remainder_closing_lines BEGIN SELECT RAISE(ABORT,'remainder closing is append-only'); END;
CREATE TRIGGER IF NOT EXISTS remainder_closing_lines_no_delete BEFORE DELETE ON remainder_closing_lines BEGIN SELECT RAISE(ABORT,'remainder closing is append-only'); END;

-- remainder_close_marks: 案件ごとの止めの行（締めの材料の書き込みを、締めと直列にする。FR-EXP-REMAIN-032）。業務の値は持たず、change_count は
--   締めの材料（実費の行・取消・確認、条件の版、受託制作の契約の版、予算書の確定、締め）が書かれるたびに1つ進む。締めの受け口は、読む前にこの値を読み、
--   締めの batch の最初でこの行を進めてから（PostgreSQL では行のロックで、ほかの書き込みの commit を待つ）、読んだ値の次になっていることを確かめる。
--   材料の書き込みは、下のトリガーが同じ行を進めるので、締めの batch と同時に流れると、どちらかが commit を待つ（READ COMMITTED でも、読んだあとに
--   commit された材料で古い額の締めが残らない）。行は案件ごとに1つで、既存の案件にはこの移行で、新しい案件には案件のトリガーで入れる。進める以外の変更と削除は断る
CREATE TABLE IF NOT EXISTS remainder_close_marks (
 org_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 change_count INTEGER NOT NULL CHECK(typeof(change_count)='integer' AND change_count>=0),
 PRIMARY KEY(org_id,project_id),
 FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id)
);
CREATE TRIGGER IF NOT EXISTS remainder_close_marks_step BEFORE UPDATE ON remainder_close_marks
 WHEN NEW.change_count<>OLD.change_count+1 OR NEW.org_id<>OLD.org_id OR NEW.project_id<>OLD.project_id
 BEGIN SELECT RAISE(ABORT,'remainder close mark only steps forward'); END;
CREATE TRIGGER IF NOT EXISTS remainder_close_marks_no_delete BEFORE DELETE ON remainder_close_marks BEGIN SELECT RAISE(ABORT,'remainder close mark is kept'); END;
INSERT INTO remainder_close_marks(org_id,project_id,change_count) SELECT p.org_id,p.id,0 FROM projects p;
CREATE TRIGGER IF NOT EXISTS projects_remainder_close_mark AFTER INSERT ON projects
 BEGIN INSERT INTO remainder_close_marks(org_id,project_id,change_count) SELECT NEW.org_id,NEW.id,0 FROM organizations o WHERE o.id=NEW.org_id; END;
-- 材料の書き込みごとに、その案件の止めの行を1つ進める（UPDATE … FROM で案件を引く。行が無い案件は何もしない）
CREATE TRIGGER IF NOT EXISTS production_actual_lines_close_mark AFTER INSERT ON production_actual_lines
 BEGIN UPDATE remainder_close_marks SET change_count=remainder_close_marks.change_count+1 FROM projects p
  WHERE p.org_id=NEW.org_id AND p.id=NEW.project_id AND remainder_close_marks.org_id=p.org_id AND remainder_close_marks.project_id=p.id; END;
CREATE TRIGGER IF NOT EXISTS production_actual_line_voids_close_mark AFTER INSERT ON production_actual_line_voids
 BEGIN UPDATE remainder_close_marks SET change_count=remainder_close_marks.change_count+1 FROM production_actual_lines l
  WHERE l.org_id=NEW.org_id AND l.id=NEW.line_id AND remainder_close_marks.org_id=l.org_id AND remainder_close_marks.project_id=l.project_id; END;
CREATE TRIGGER IF NOT EXISTS production_actual_line_checks_close_mark AFTER INSERT ON production_actual_line_checks
 BEGIN UPDATE remainder_close_marks SET change_count=remainder_close_marks.change_count+1 FROM production_actual_lines l
  WHERE l.org_id=NEW.org_id AND l.id=NEW.line_id AND remainder_close_marks.org_id=l.org_id AND remainder_close_marks.project_id=l.project_id; END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_versions_close_mark AFTER INSERT ON remainder_terms_versions
 BEGIN UPDATE remainder_close_marks SET change_count=remainder_close_marks.change_count+1 FROM projects p
  WHERE p.org_id=NEW.org_id AND p.id=NEW.project_id AND remainder_close_marks.org_id=p.org_id AND remainder_close_marks.project_id=p.id; END;
CREATE TRIGGER IF NOT EXISTS contract_production_versions_close_mark AFTER INSERT ON contract_production_versions
 BEGIN UPDATE remainder_close_marks SET change_count=remainder_close_marks.change_count+1 FROM projects p
  WHERE p.org_id=NEW.org_id AND p.id=NEW.project_id AND remainder_close_marks.org_id=p.org_id AND remainder_close_marks.project_id=p.id; END;
CREATE TRIGGER IF NOT EXISTS contract_production_versions_v2_close_mark AFTER INSERT ON contract_production_versions_v2
 BEGIN UPDATE remainder_close_marks SET change_count=remainder_close_marks.change_count+1 FROM projects p
  WHERE p.org_id=NEW.org_id AND p.id=NEW.project_id AND remainder_close_marks.org_id=p.org_id AND remainder_close_marks.project_id=p.id; END;
CREATE TRIGGER IF NOT EXISTS budget_fixes_close_mark AFTER INSERT ON budget_fixes
 BEGIN UPDATE remainder_close_marks SET change_count=remainder_close_marks.change_count+1 FROM projects p
  WHERE p.org_id=NEW.org_id AND p.id=NEW.project_id AND remainder_close_marks.org_id=p.org_id AND remainder_close_marks.project_id=p.id; END;
