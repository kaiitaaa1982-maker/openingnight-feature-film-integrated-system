-- 取り分の条件の版と、取引先の法人か個人か（会社ルートの plans/2026-11-28-production-money-line.md の手順7。代表の裁定 2026-11-28〈brain の D-064〉と、
-- 承認されたモック 20-terms〈2026-11-29〉。要件 docs/requirements/expenses/remainder-share.md の FR-EXP-REMAIN-001・003〜016・045）。
-- 足すだけの移行: 5表と、その表だけのトリガーを作る。既存の表の列・制約・行は変えない（取引先の行は書き換えない）。名前は時刻つき（docs/rules/database.md）。
--
-- partner_legal_forms: 取引先が法人か個人か（FR-EXP-REMAIN-014）。取引先ごとの連番の追記だけで、最新の行がいまの型。行の無い取引先は unverified と読む
--   （いまある取引先を推測で法人・個人にしない）。型は corporation（法人）・individual（個人）・unverified。
-- remainder_terms_versions: 取り分の条件の版（案件ごとの連番。最新の番号がいまの条件。FR-EXP-REMAIN-003）。型「受託制作」の案件にだけ足せる（FR-EXP-REMAIN-001）。
--   どの欄にも既定の値を持たず、未入力は NULL（FR-EXP-REMAIN-004）: 制作委託費が予算書の内か外か（fee_placement。FR-EXP-REMAIN-006）・制作費を受け取る口座
--   （receiving_account。FR-EXP-REMAIN-016）・赤字の負担（deficit_bearing。4つから選ぶ。FR-EXP-REMAIN-015）・契約書の原本（source_document_id。共通の原本。
--   組織の中だけを複合の外部キーで指す。FR-EXP-REMAIN-005）。「契約書で確かめた」の印（contract_check）は版に1つで、アプリは省けば unchecked で入れる（既定値は持たない）。
--   checked の版は原本を指す（原本なしの「確かめた」を DB も断る。要件の要確認14 の仮置き）。
--   制作委託費の率と額は持たない（受託制作の契約の版が持つ。同じ値を2か所に持たない。FR-EXP-REMAIN-006）。
--   party_count・fee_count・destination_count は子の行の数で、最後の行で割合の和を確かめるのと、読む側が揃った版かを見るのに使う（移行 0013 の milestone_count と同じ）。
-- remainder_terms_parties: 受け取り手（版の子の行）。side が self（自社。取引先を指さない）か external（取引先を1つ指す。FR-EXP-REMAIN-013）。
--   役（role）は 制作会社・制作プロデューサー・ラインプロデューサー・プロデューサー の4つ（未入力は NULL）。赤字の負担が「受け取り手ごとに割合を入れる」の版だけ、
--   負担の割合（deficit_share_bps。0〜10000）を持てる。負担の割合の和は 10000 を超えず、全員分が入った版はちょうど 10000。会社の行の下に個人をぶら下げない
--   （行は受け取り手を1つ直接指す）。取引先の行は、その版を足した時点の法人か個人か（partner_legal_forms の最新の連番。行が無ければ NULL＝unverified）を
--   legal_form_seq に持ち、過去の版はその時点の型で読む（あとから取引先の型が直っても、前の版の読み方は変わらない）。
-- remainder_terms_fees: プロデューサーフィーの行（定額。税抜の整数の円。未入力は NULL。FR-EXP-REMAIN-008）。受け取り手の行を連番で指す（自社でも外でも）。
--   1つの受け取り手に付けられるフィーの行は1つ。
-- remainder_terms_destinations: 残金の行き先の行（FR-EXP-REMAIN-010〜012）。種類は company（会社に入れる）・person（外の受け取り手へ払う）・pool（次の作品へ回す）。
--   行ごとに割合（1〜10000 bp）か額（1円以上）のどちらか一方を持つ。person は外の受け取り手の行を指す（自社の行は指せない）。pool は持ち方
--   （keep_in_company・carry_over）と送り先（work＝作品を指す・undecided＝未定）を持てる（未入力は NULL。「未定」は選んだ値で、未入力とは別）。
--   割合の和は 10000 を超えられず、行き先の行がすべて割合の版は、最後の行で和がちょうど 10000 でなければ断る（FR-EXP-REMAIN-011。行き先が0行の版はこの決まりに当てない）。
-- 版と子の行は同じ batch で足し、あとから変えない（変更・削除はトリガーで断る）。
--
-- 移行 0013 と同じく、トリガーの本体に CASE を書かず、決まりごとに WHEN 句のトリガーを1本ずつ作り、後ろの決まりの WHEN に「前の決まりに当たらない」を足して、
-- D1 と PostgreSQL で同じ文で断る。手元の SQLite（src/db.mjs）は作るだけの文なので毎回当てる。

CREATE TABLE IF NOT EXISTS partner_legal_forms (
 org_id INTEGER NOT NULL,
 partner_id INTEGER NOT NULL,
 seq INTEGER NOT NULL CHECK(typeof(seq)='integer' AND seq>0),
 legal_form TEXT NOT NULL CHECK(legal_form IN ('corporation','individual','unverified')),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(org_id,partner_id,seq),
 FOREIGN KEY(org_id,partner_id) REFERENCES partners(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS partner_legal_forms_sequence BEFORE INSERT ON partner_legal_forms
 WHEN NEW.seq<>(SELECT COALESCE(MAX(f.seq),0)+1 FROM partner_legal_forms f WHERE f.org_id=NEW.org_id AND f.partner_id=NEW.partner_id)
 BEGIN SELECT RAISE(ABORT,'stale partner legal form'); END;
CREATE TRIGGER IF NOT EXISTS partner_legal_forms_no_update BEFORE UPDATE ON partner_legal_forms BEGIN SELECT RAISE(ABORT,'partner legal form is append-only'); END;
CREATE TRIGGER IF NOT EXISTS partner_legal_forms_no_delete BEFORE DELETE ON partner_legal_forms BEGIN SELECT RAISE(ABORT,'partner legal form is append-only'); END;

CREATE TABLE IF NOT EXISTS remainder_terms_versions (
 org_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 version_no INTEGER NOT NULL CHECK(typeof(version_no)='integer' AND version_no>0),
 fee_placement TEXT CHECK(fee_placement IS NULL OR fee_placement IN ('inside','outside')),
 receiving_account TEXT CHECK(receiving_account IS NULL OR receiving_account IN ('project_account','company_account')),
 deficit_bearing TEXT CHECK(deficit_bearing IS NULL OR deficit_bearing IN ('company_all','same_ratio','client_contract','per_recipient')),
 source_document_id INTEGER,
 contract_check TEXT NOT NULL CHECK(contract_check IN ('checked','unchecked')),
 party_count INTEGER NOT NULL CHECK(typeof(party_count)='integer' AND party_count BETWEEN 0 AND 30),
 fee_count INTEGER NOT NULL CHECK(typeof(fee_count)='integer' AND fee_count BETWEEN 0 AND 30),
 destination_count INTEGER NOT NULL CHECK(typeof(destination_count)='integer' AND destination_count BETWEEN 0 AND 30),
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(contract_check='unchecked' OR source_document_id IS NOT NULL),
 PRIMARY KEY(org_id,project_id,version_no),
 FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
 FOREIGN KEY(org_id,source_document_id) REFERENCES source_documents(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
-- 決まりの順: 版の番号 → 案件の型。案件が無い（別の組織の案件を含む）ときは型の決まりに当てず、外部キーで断る
CREATE TRIGGER IF NOT EXISTS remainder_terms_versions_sequence BEFORE INSERT ON remainder_terms_versions
 WHEN NEW.version_no<>(SELECT COALESCE(MAX(v.version_no),0)+1 FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id)
 BEGIN SELECT RAISE(ABORT,'stale remainder terms version'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_versions_project_type BEFORE INSERT ON remainder_terms_versions
 WHEN NEW.version_no=(SELECT COALESCE(MAX(v.version_no),0)+1 FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id)
  AND EXISTS(SELECT 1 FROM projects p WHERE p.org_id=NEW.org_id AND p.id=NEW.project_id AND p.project_type IS NOT 'contract_production')
 BEGIN SELECT RAISE(ABORT,'remainder terms need a contract production project'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_versions_no_update BEFORE UPDATE ON remainder_terms_versions BEGIN SELECT RAISE(ABORT,'remainder terms version is append-only'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_versions_no_delete BEFORE DELETE ON remainder_terms_versions BEGIN SELECT RAISE(ABORT,'remainder terms version is append-only'); END;

CREATE TABLE IF NOT EXISTS remainder_terms_parties (
 org_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 version_no INTEGER NOT NULL,
 seq INTEGER NOT NULL CHECK(typeof(seq)='integer' AND seq>0),
 side TEXT NOT NULL CHECK(side IN ('self','external')),
 partner_id INTEGER,
 legal_form_seq INTEGER CHECK(legal_form_seq IS NULL OR (typeof(legal_form_seq)='integer' AND legal_form_seq>0)),
 role TEXT CHECK(role IS NULL OR role IN ('production_company','production_producer','line_producer','producer')),
 deficit_share_bps INTEGER CHECK(deficit_share_bps IS NULL OR (typeof(deficit_share_bps)='integer' AND deficit_share_bps BETWEEN 0 AND 10000)),
 CHECK((side='self' AND partner_id IS NULL AND legal_form_seq IS NULL) OR (side='external' AND partner_id IS NOT NULL)),
 PRIMARY KEY(org_id,project_id,version_no,seq),
 FOREIGN KEY(org_id,project_id,version_no) REFERENCES remainder_terms_versions(org_id,project_id,version_no),
 FOREIGN KEY(org_id,partner_id) REFERENCES partners(org_id,id),
 FOREIGN KEY(org_id,partner_id,legal_form_seq) REFERENCES partner_legal_forms(org_id,partner_id,seq)
);
-- 決まりの順: 連番 → 行の数 → 法人か個人かの時点（取引先の行は、その時点の partner_legal_forms の最新の連番を持つ。行が無ければ NULL）
--   → 負担の割合の形（赤字の負担が「受け取り手ごとに割合を入れる」の版だけ）→ 負担の割合の和（10000 を超えず、全員分が入れば最後の行でちょうど 10000）
CREATE TRIGGER IF NOT EXISTS remainder_terms_parties_order BEFORE INSERT ON remainder_terms_parties
 WHEN NEW.seq<>(SELECT COALESCE(MAX(r.seq),0)+1 FROM remainder_terms_parties r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no)
 BEGIN SELECT RAISE(ABORT,'remainder terms row out of order'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_parties_count BEFORE INSERT ON remainder_terms_parties
 WHEN NEW.seq=(SELECT COALESCE(MAX(r.seq),0)+1 FROM remainder_terms_parties r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no)
  AND NEW.seq>(SELECT v.party_count FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.version_no=NEW.version_no)
 BEGIN SELECT RAISE(ABORT,'remainder terms row beyond the count'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_parties_legal_form BEFORE INSERT ON remainder_terms_parties
 WHEN NEW.seq=(SELECT COALESCE(MAX(r.seq),0)+1 FROM remainder_terms_parties r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no)
  AND NEW.seq<=(SELECT v.party_count FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.version_no=NEW.version_no)
  AND (NEW.side='external' AND NEW.legal_form_seq IS NOT (SELECT MAX(f.seq) FROM partner_legal_forms f WHERE f.org_id=NEW.org_id AND f.partner_id=NEW.partner_id))
 BEGIN SELECT RAISE(ABORT,'stale partner legal form'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_parties_deficit_share BEFORE INSERT ON remainder_terms_parties
 WHEN NEW.seq=(SELECT COALESCE(MAX(r.seq),0)+1 FROM remainder_terms_parties r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no)
  AND NEW.seq<=(SELECT v.party_count FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.version_no=NEW.version_no)
  AND NOT (NEW.side='external' AND NEW.legal_form_seq IS NOT (SELECT MAX(f.seq) FROM partner_legal_forms f WHERE f.org_id=NEW.org_id AND f.partner_id=NEW.partner_id))
  AND (NEW.deficit_share_bps IS NOT NULL AND EXISTS(SELECT 1 FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id
   AND v.version_no=NEW.version_no AND v.deficit_bearing IS NOT 'per_recipient'))
 BEGIN SELECT RAISE(ABORT,'deficit share needs per recipient bearing'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_parties_deficit_total BEFORE INSERT ON remainder_terms_parties
 WHEN NEW.seq=(SELECT COALESCE(MAX(r.seq),0)+1 FROM remainder_terms_parties r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no)
  AND NEW.seq<=(SELECT v.party_count FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.version_no=NEW.version_no)
  AND NOT (NEW.side='external' AND NEW.legal_form_seq IS NOT (SELECT MAX(f.seq) FROM partner_legal_forms f WHERE f.org_id=NEW.org_id AND f.partner_id=NEW.partner_id))
  AND NOT (NEW.deficit_share_bps IS NOT NULL AND EXISTS(SELECT 1 FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id
   AND v.version_no=NEW.version_no AND v.deficit_bearing IS NOT 'per_recipient'))
  AND ((SELECT COALESCE(SUM(r.deficit_share_bps),0) FROM remainder_terms_parties r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no)+COALESCE(NEW.deficit_share_bps,0)>10000
   OR (NEW.deficit_share_bps IS NOT NULL AND NEW.seq=(SELECT v.party_count FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.version_no=NEW.version_no)
    AND NOT EXISTS(SELECT 1 FROM remainder_terms_parties r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no
     AND r.deficit_share_bps IS NULL)
    AND (SELECT COALESCE(SUM(r.deficit_share_bps),0) FROM remainder_terms_parties r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no)+NEW.deficit_share_bps<>10000))
 BEGIN SELECT RAISE(ABORT,'deficit shares must total 10000'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_parties_no_update BEFORE UPDATE ON remainder_terms_parties BEGIN SELECT RAISE(ABORT,'remainder terms version is append-only'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_parties_no_delete BEFORE DELETE ON remainder_terms_parties BEGIN SELECT RAISE(ABORT,'remainder terms version is append-only'); END;

CREATE TABLE IF NOT EXISTS remainder_terms_fees (
 org_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 version_no INTEGER NOT NULL,
 seq INTEGER NOT NULL CHECK(typeof(seq)='integer' AND seq>0),
 party_seq INTEGER NOT NULL,
 fee_yen INTEGER CHECK(fee_yen IS NULL OR (typeof(fee_yen)='integer' AND fee_yen BETWEEN 1 AND 1000000000000)),
 PRIMARY KEY(org_id,project_id,version_no,seq),
 UNIQUE(org_id,project_id,version_no,party_seq),
 FOREIGN KEY(org_id,project_id,version_no) REFERENCES remainder_terms_versions(org_id,project_id,version_no),
 FOREIGN KEY(org_id,project_id,version_no,party_seq) REFERENCES remainder_terms_parties(org_id,project_id,version_no,seq)
);
CREATE TRIGGER IF NOT EXISTS remainder_terms_fees_order BEFORE INSERT ON remainder_terms_fees
 WHEN NEW.seq<>(SELECT COALESCE(MAX(r.seq),0)+1 FROM remainder_terms_fees r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no)
 BEGIN SELECT RAISE(ABORT,'remainder terms row out of order'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_fees_count BEFORE INSERT ON remainder_terms_fees
 WHEN NEW.seq=(SELECT COALESCE(MAX(r.seq),0)+1 FROM remainder_terms_fees r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no)
  AND NEW.seq>(SELECT v.fee_count FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.version_no=NEW.version_no)
 BEGIN SELECT RAISE(ABORT,'remainder terms row beyond the count'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_fees_no_update BEFORE UPDATE ON remainder_terms_fees BEGIN SELECT RAISE(ABORT,'remainder terms version is append-only'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_fees_no_delete BEFORE DELETE ON remainder_terms_fees BEGIN SELECT RAISE(ABORT,'remainder terms version is append-only'); END;

CREATE TABLE IF NOT EXISTS remainder_terms_destinations (
 org_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 version_no INTEGER NOT NULL,
 seq INTEGER NOT NULL CHECK(typeof(seq)='integer' AND seq>0),
 kind TEXT NOT NULL CHECK(kind IN ('company','person','pool')),
 party_seq INTEGER,
 share_bps INTEGER CHECK(share_bps IS NULL OR (typeof(share_bps)='integer' AND share_bps BETWEEN 1 AND 10000)),
 amount_yen INTEGER CHECK(amount_yen IS NULL OR (typeof(amount_yen)='integer' AND amount_yen BETWEEN 1 AND 1000000000000)),
 pool_holding TEXT CHECK(pool_holding IS NULL OR pool_holding IN ('keep_in_company','carry_over')),
 pool_target TEXT CHECK(pool_target IS NULL OR pool_target IN ('work','undecided')),
 pool_work_id INTEGER,
 CHECK((share_bps IS NULL AND amount_yen IS NOT NULL) OR (share_bps IS NOT NULL AND amount_yen IS NULL)),
 CHECK((kind='person' AND party_seq IS NOT NULL) OR (kind<>'person' AND party_seq IS NULL)),
 CHECK(kind='pool' OR (pool_holding IS NULL AND pool_target IS NULL AND pool_work_id IS NULL)),
 CHECK((pool_target IS NULL AND pool_work_id IS NULL) OR (pool_target IS NOT NULL AND pool_target='undecided' AND pool_work_id IS NULL)
  OR (pool_target IS NOT NULL AND pool_target='work' AND pool_work_id IS NOT NULL)),
 PRIMARY KEY(org_id,project_id,version_no,seq),
 FOREIGN KEY(org_id,project_id,version_no) REFERENCES remainder_terms_versions(org_id,project_id,version_no),
 FOREIGN KEY(org_id,project_id,version_no,party_seq) REFERENCES remainder_terms_parties(org_id,project_id,version_no,seq),
 FOREIGN KEY(org_id,pool_work_id) REFERENCES works(org_id,id)
);
-- 決まりの順: 連番 → 行の数 → 個人の行の受け取り手（自社の行を指せない）→ 割合の和
CREATE TRIGGER IF NOT EXISTS remainder_terms_destinations_order BEFORE INSERT ON remainder_terms_destinations
 WHEN NEW.seq<>(SELECT COALESCE(MAX(r.seq),0)+1 FROM remainder_terms_destinations r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no)
 BEGIN SELECT RAISE(ABORT,'remainder terms row out of order'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_destinations_count BEFORE INSERT ON remainder_terms_destinations
 WHEN NEW.seq=(SELECT COALESCE(MAX(r.seq),0)+1 FROM remainder_terms_destinations r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no)
  AND NEW.seq>(SELECT v.destination_count FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.version_no=NEW.version_no)
 BEGIN SELECT RAISE(ABORT,'remainder terms row beyond the count'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_destinations_person_party BEFORE INSERT ON remainder_terms_destinations
 WHEN NEW.seq=(SELECT COALESCE(MAX(r.seq),0)+1 FROM remainder_terms_destinations r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no)
  AND NEW.seq<=(SELECT v.destination_count FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.version_no=NEW.version_no)
  AND NEW.kind='person'
  AND EXISTS(SELECT 1 FROM remainder_terms_parties p WHERE p.org_id=NEW.org_id AND p.project_id=NEW.project_id AND p.version_no=NEW.version_no AND p.seq=NEW.party_seq AND p.side='self')
 BEGIN SELECT RAISE(ABORT,'person destination needs an external party'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_destinations_share_total BEFORE INSERT ON remainder_terms_destinations
 WHEN NEW.seq=(SELECT COALESCE(MAX(r.seq),0)+1 FROM remainder_terms_destinations r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no)
  AND NEW.seq<=(SELECT v.destination_count FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.version_no=NEW.version_no)
  AND NOT EXISTS(SELECT 1 FROM remainder_terms_parties p WHERE NEW.kind='person' AND p.org_id=NEW.org_id AND p.project_id=NEW.project_id AND p.version_no=NEW.version_no
   AND p.seq=NEW.party_seq AND p.side='self')
  AND ((SELECT COALESCE(SUM(r.share_bps),0) FROM remainder_terms_destinations r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no)
    +COALESCE(NEW.share_bps,0)>10000
   OR (NEW.share_bps IS NOT NULL
    AND NEW.seq=(SELECT v.destination_count FROM remainder_terms_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id AND v.version_no=NEW.version_no)
    AND NOT EXISTS(SELECT 1 FROM remainder_terms_destinations r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no AND r.amount_yen IS NOT NULL)
    AND (SELECT COALESCE(SUM(r.share_bps),0) FROM remainder_terms_destinations r WHERE r.org_id=NEW.org_id AND r.project_id=NEW.project_id AND r.version_no=NEW.version_no)
     +NEW.share_bps<>10000))
 BEGIN SELECT RAISE(ABORT,'remainder destination shares must total 10000'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_destinations_no_update BEFORE UPDATE ON remainder_terms_destinations BEGIN SELECT RAISE(ABORT,'remainder terms version is append-only'); END;
CREATE TRIGGER IF NOT EXISTS remainder_terms_destinations_no_delete BEFORE DELETE ON remainder_terms_destinations BEGIN SELECT RAISE(ABORT,'remainder terms version is append-only'); END;
