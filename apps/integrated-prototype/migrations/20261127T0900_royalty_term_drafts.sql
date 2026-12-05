-- ロイヤリティの条件の版の下書き（2回の読みの突き合わせ）と、人の判定（承認・差し戻し）。会社ルートの plans/2026-11-23-deal-terms-language.md の段 B1。
-- 要件 docs/requirements/settlement/royalty-deal.md の FR-SETL-DEAL-017〜。足すだけの移行: 2表と、その表だけのトリガーを作る。既存の表の列・制約・トリガーは変えない。
--
-- royalty_term_drafts: 条件書（言語 royalty-deal/1）の独立した2回の読みと、突き合わせの結果（追記だけ）。
--   2つの読みの原文（first_deal_json・second_deal_json）とモデルの名前、一致した欄の値（agreed_json）、割れた欄（split_json）、
--   人が見るもの（needs_person_json。2回の読みの unread と unsupported の和）を持つ。値はどれも条件版を足す受け口の入力の形（率は bp、額は整数の円）で、
--   JSON の文字（TEXT）に入れる。金額・率の列は持たない（版にするときは royalty_term_versions の列へ入る）。
--   JSON の列は D1 の1つの値の上限（128KB）に余裕を見た大きさまで。受け口が先に 96KB（バイト）で断る（royalty-term-draft-model.mjs の DRAFT_JSON_MAX_BYTES）。
--   2回の読みのモデルの名前が同じ（前後の空白と大文字・小文字の違いを除いて）行は、トリガーが断る（独立した読みでない）。
--   足した人（created_by）と経路（created_via。人のログイン・サービストークン・印の無い要求）を残す。
-- royalty_term_draft_decisions: 下書き1つへの人の判定（追記だけ。1つの下書きに判定は1つ）。承認なら足した条件の版、差し戻しなら理由を必ず持つ。
--   承認で足した版は、下書きと同じ契約の版でなければトリガーが断る。状態（判定待ち・承認・差し戻し）は列に持たず、判定の行の有無で導く。
--
-- トリガーの本体に CASE を書かない。形の CHECK は GLOB を使わない。手元の SQLite（src/db.mjs）は作るだけの文なので毎回当てる。

CREATE TABLE IF NOT EXISTS royalty_term_drafts (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL REFERENCES organizations(id),
 agreement_id INTEGER NOT NULL,
 format TEXT NOT NULL CHECK(format = 'royalty-deal/1'),
 first_model TEXT NOT NULL CHECK(length(trim(first_model)) BETWEEN 1 AND 100),
 second_model TEXT NOT NULL CHECK(length(trim(second_model)) BETWEEN 1 AND 100),
 first_deal_json TEXT NOT NULL CHECK(length(first_deal_json) BETWEEN 2 AND 65536),
 second_deal_json TEXT NOT NULL CHECK(length(second_deal_json) BETWEEN 2 AND 65536),
 agreed_json TEXT NOT NULL CHECK(length(agreed_json) BETWEEN 2 AND 98304),
 split_json TEXT NOT NULL CHECK(length(split_json) BETWEEN 2 AND 98304),
 needs_person_json TEXT NOT NULL CHECK(length(needs_person_json) BETWEEN 2 AND 98304),
 source_document_id INTEGER,
 created_by INTEGER NOT NULL,
 created_via TEXT NOT NULL CHECK(created_via IN ('person','service_token','unmarked')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id, id),
 FOREIGN KEY(org_id, agreement_id) REFERENCES royalty_agreements(org_id, id),
 FOREIGN KEY(org_id, source_document_id) REFERENCES source_documents(org_id, id),
 FOREIGN KEY(org_id, created_by) REFERENCES memberships(org_id, user_id)
);
-- 2回の読みは別のモデル（独立した読み）だけ
CREATE TRIGGER IF NOT EXISTS royalty_term_drafts_independent BEFORE INSERT ON royalty_term_drafts
 WHEN lower(trim(NEW.first_model)) = lower(trim(NEW.second_model))
 BEGIN SELECT RAISE(ABORT,'royalty term draft reads not independent'); END;
CREATE TRIGGER IF NOT EXISTS royalty_term_drafts_no_update BEFORE UPDATE ON royalty_term_drafts BEGIN SELECT RAISE(ABORT,'royalty term draft immutable'); END;
CREATE TRIGGER IF NOT EXISTS royalty_term_drafts_no_delete BEFORE DELETE ON royalty_term_drafts BEGIN SELECT RAISE(ABORT,'royalty term draft immutable'); END;
CREATE INDEX IF NOT EXISTS royalty_term_drafts_agreement_idx ON royalty_term_drafts(org_id, agreement_id);
CREATE INDEX IF NOT EXISTS royalty_term_drafts_document_idx ON royalty_term_drafts(org_id, source_document_id);
CREATE INDEX IF NOT EXISTS royalty_term_drafts_author_idx ON royalty_term_drafts(org_id, created_by);

CREATE TABLE IF NOT EXISTS royalty_term_draft_decisions (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL REFERENCES organizations(id),
 draft_id INTEGER NOT NULL,
 decision TEXT NOT NULL CHECK(decision IN ('approved','returned')),
 reason TEXT CHECK(reason IS NULL OR length(trim(reason)) BETWEEN 1 AND 1000),
 filled_json TEXT CHECK(filled_json IS NULL OR length(filled_json) BETWEEN 2 AND 65536),
 unsupported_handled INTEGER NOT NULL DEFAULT 0 CHECK(unsupported_handled IN (0,1)),
 term_version_id INTEGER,
 decided_by INTEGER NOT NULL,
 decided_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id, id), UNIQUE(org_id, draft_id), UNIQUE(org_id, term_version_id),
 CHECK((decision = 'approved' AND term_version_id IS NOT NULL AND filled_json IS NOT NULL)
  OR (decision = 'returned' AND term_version_id IS NULL AND filled_json IS NULL AND reason IS NOT NULL AND unsupported_handled = 0)),
 FOREIGN KEY(org_id, draft_id) REFERENCES royalty_term_drafts(org_id, id),
 FOREIGN KEY(org_id, term_version_id) REFERENCES royalty_term_versions(org_id, id),
 FOREIGN KEY(org_id, decided_by) REFERENCES memberships(org_id, user_id)
);
-- 承認で足した版は、下書きと同じ契約の版だけ
CREATE TRIGGER IF NOT EXISTS royalty_term_draft_decisions_same_agreement BEFORE INSERT ON royalty_term_draft_decisions
 WHEN NEW.term_version_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM royalty_term_versions v
  JOIN royalty_term_drafts d ON d.org_id = v.org_id AND d.agreement_id = v.agreement_id
  WHERE v.org_id = NEW.org_id AND v.id = NEW.term_version_id AND d.id = NEW.draft_id)
 BEGIN SELECT RAISE(ABORT,'royalty term draft decision agreement mismatch'); END;
CREATE TRIGGER IF NOT EXISTS royalty_term_draft_decisions_no_update BEFORE UPDATE ON royalty_term_draft_decisions BEGIN SELECT RAISE(ABORT,'royalty term draft decision immutable'); END;
CREATE TRIGGER IF NOT EXISTS royalty_term_draft_decisions_no_delete BEFORE DELETE ON royalty_term_draft_decisions BEGIN SELECT RAISE(ABORT,'royalty term draft decision immutable'); END;
CREATE INDEX IF NOT EXISTS royalty_term_draft_decisions_version_idx ON royalty_term_draft_decisions(org_id, term_version_id);
CREATE INDEX IF NOT EXISTS royalty_term_draft_decisions_author_idx ON royalty_term_draft_decisions(org_id, decided_by);
