-- 渡す（個人へ払う残金の取り分を、経費の行として今の出金予定・支払に乗せる結び。会社ルートの plans/2026-11-28-production-money-line.md の手順12。
-- 代表の裁定 2026-11-28〈brain の D-064 決定1〉。要件 docs/requirements/expenses/remainder-share.md の FR-EXP-REMAIN-035・047〜052）。
-- 足すだけの移行: 結びの表を1つと、その表だけのトリガーを作る。既存の表（締めの記録・経費・取消）の行も定義も変えない。名前は時刻つき（docs/rules/database.md）。
--
-- remainder_payouts: 締めの記録の個人の行（remainder_closing_lines の kind が person）と、その取り分を払う経費の行（expenses）を1対1で結ぶ（追記だけ）。
--   行ごとの連番 payout_no を持ち、前の結びの経費（置き換えの取消はその先の経費）が取消（expense_line_voids。置き換えなし）になったときだけ、同じ行に次の結びを足せる
--   （同じ締めの行を2回渡せない。経費の行も1つの結びにしか使えない）。結べるのは最新の締めの記録の、額が1円以上の個人の行だけ（超過の負担の行は
--   払う行でないので結ばない）。経費は同じ組織・同じ案件で、支払先が行の受け取り手、税抜が行の額（取り分は税抜で決める）。源泉と所得の区分・
--   請求書の日付・費用区分は経費の側で人が入れる（推測で埋めない）。実費の行（production_actual_lines）には入れないので、実費の合計・残金・
--   締めの材料は変わらない。渡したかは結んだ経費の出金から読む（保存しない）。
--
-- 移行 0013・20261129T0803・20261130T2211 と同じく、トリガーの本体に CASE を書かず、決まりごとに WHEN 句のトリガーを1本ずつ作り、後ろの決まりの WHEN に
-- 「前の決まりに当たらない」を足して、D1 と PostgreSQL で同じ文で断る。決まりの順: 連番 → 締めの個人の行 → 最新の締め → 生きている結びが無い → 経費が行に合う

CREATE TABLE IF NOT EXISTS remainder_payouts (
 org_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 closing_no INTEGER NOT NULL,
 line_seq INTEGER NOT NULL,
 payout_no INTEGER NOT NULL CHECK(typeof(payout_no)='integer' AND payout_no>0),
 expense_id INTEGER NOT NULL,
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(org_id,project_id,closing_no,line_seq,payout_no),
 UNIQUE(org_id,expense_id),
 FOREIGN KEY(org_id,project_id,closing_no,line_seq) REFERENCES remainder_closing_lines(org_id,project_id,closing_no,seq),
 FOREIGN KEY(org_id,expense_id) REFERENCES expenses(org_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS remainder_payouts_order BEFORE INSERT ON remainder_payouts
 WHEN NEW.payout_no<>(SELECT COALESCE(MAX(p.payout_no),0)+1 FROM remainder_payouts p WHERE p.org_id=NEW.org_id AND p.project_id=NEW.project_id
  AND p.closing_no=NEW.closing_no AND p.line_seq=NEW.line_seq)
 BEGIN SELECT RAISE(ABORT,'remainder payout out of order'); END;
CREATE TRIGGER IF NOT EXISTS remainder_payouts_line BEFORE INSERT ON remainder_payouts
 WHEN NEW.payout_no=(SELECT COALESCE(MAX(p.payout_no),0)+1 FROM remainder_payouts p WHERE p.org_id=NEW.org_id AND p.project_id=NEW.project_id
  AND p.closing_no=NEW.closing_no AND p.line_seq=NEW.line_seq)
  AND NOT EXISTS(SELECT 1 FROM remainder_closing_lines l JOIN remainder_closings c ON c.org_id=l.org_id AND c.project_id=l.project_id AND c.closing_no=l.closing_no
   WHERE l.org_id=NEW.org_id AND l.project_id=NEW.project_id AND l.closing_no=NEW.closing_no AND l.seq=NEW.line_seq AND l.kind='person' AND l.yen>0 AND c.remainder_yen>=0)
 BEGIN SELECT RAISE(ABORT,'remainder payout needs a person line of the closing'); END;
CREATE TRIGGER IF NOT EXISTS remainder_payouts_latest BEFORE INSERT ON remainder_payouts
 WHEN NEW.payout_no=(SELECT COALESCE(MAX(p.payout_no),0)+1 FROM remainder_payouts p WHERE p.org_id=NEW.org_id AND p.project_id=NEW.project_id
  AND p.closing_no=NEW.closing_no AND p.line_seq=NEW.line_seq)
  AND EXISTS(SELECT 1 FROM remainder_closing_lines l JOIN remainder_closings c ON c.org_id=l.org_id AND c.project_id=l.project_id AND c.closing_no=l.closing_no
   WHERE l.org_id=NEW.org_id AND l.project_id=NEW.project_id AND l.closing_no=NEW.closing_no AND l.seq=NEW.line_seq AND l.kind='person' AND l.yen>0 AND c.remainder_yen>=0)
  AND NEW.closing_no IS NOT (SELECT MAX(c.closing_no) FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id)
 BEGIN SELECT RAISE(ABORT,'remainder payout needs the latest closing'); END;
-- 同じ締めの行に、生きている前の結びがあれば断る（2回渡せない。FR-EXP-REMAIN-047）。生きているかは、結んだ経費から置き換えの取消
-- （expense_line_voids の replacement_expense_id）をたどった経費の鎖に、置き換えなしの取消が1つも無いこと（アプリの remainder-payout-model の currentExpense と同じ読み。
-- 鎖は再帰の WITH でたどり、取消は経費ごとに1つ・置き換えの先も1つずつなので1本の列になる。UNION は同じ経費を2度たどらないので、輪になった記録でも止まる）
CREATE TRIGGER IF NOT EXISTS remainder_payouts_live BEFORE INSERT ON remainder_payouts
 WHEN NEW.payout_no=(SELECT COALESCE(MAX(p.payout_no),0)+1 FROM remainder_payouts p WHERE p.org_id=NEW.org_id AND p.project_id=NEW.project_id
  AND p.closing_no=NEW.closing_no AND p.line_seq=NEW.line_seq)
  AND EXISTS(SELECT 1 FROM remainder_closing_lines l JOIN remainder_closings c ON c.org_id=l.org_id AND c.project_id=l.project_id AND c.closing_no=l.closing_no
   WHERE l.org_id=NEW.org_id AND l.project_id=NEW.project_id AND l.closing_no=NEW.closing_no AND l.seq=NEW.line_seq AND l.kind='person' AND l.yen>0 AND c.remainder_yen>=0)
  AND NEW.closing_no IS (SELECT MAX(c.closing_no) FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id)
  AND EXISTS(WITH RECURSIVE payout_chain AS (
    SELECT p.expense_id AS root_id,p.expense_id AS expense_id FROM remainder_payouts p WHERE p.org_id=NEW.org_id AND p.project_id=NEW.project_id AND p.closing_no=NEW.closing_no
     AND p.line_seq=NEW.line_seq
    UNION SELECT c.root_id,v.replacement_expense_id FROM payout_chain c JOIN expense_line_voids v ON v.org_id=NEW.org_id AND v.expense_id=c.expense_id
     WHERE v.replacement_expense_id IS NOT NULL)
   SELECT 1 FROM payout_chain r WHERE NOT EXISTS(SELECT 1 FROM payout_chain d JOIN expense_line_voids v ON v.org_id=NEW.org_id AND v.expense_id=d.expense_id
    WHERE d.root_id=r.root_id AND v.replacement_expense_id IS NULL))
 BEGIN SELECT RAISE(ABORT,'remainder line already handed'); END;
-- 経費は同じ案件で、支払先が行の受け取り手、税抜が行の額で、取り消されていないこと
CREATE TRIGGER IF NOT EXISTS remainder_payouts_expense BEFORE INSERT ON remainder_payouts
 WHEN NEW.payout_no=(SELECT COALESCE(MAX(p.payout_no),0)+1 FROM remainder_payouts p WHERE p.org_id=NEW.org_id AND p.project_id=NEW.project_id
  AND p.closing_no=NEW.closing_no AND p.line_seq=NEW.line_seq)
  AND EXISTS(SELECT 1 FROM remainder_closing_lines l JOIN remainder_closings c ON c.org_id=l.org_id AND c.project_id=l.project_id AND c.closing_no=l.closing_no
   WHERE l.org_id=NEW.org_id AND l.project_id=NEW.project_id AND l.closing_no=NEW.closing_no AND l.seq=NEW.line_seq AND l.kind='person' AND l.yen>0 AND c.remainder_yen>=0)
  AND NEW.closing_no IS (SELECT MAX(c.closing_no) FROM remainder_closings c WHERE c.org_id=NEW.org_id AND c.project_id=NEW.project_id)
  AND NOT EXISTS(WITH RECURSIVE payout_chain AS (
    SELECT p.expense_id AS root_id,p.expense_id AS expense_id FROM remainder_payouts p WHERE p.org_id=NEW.org_id AND p.project_id=NEW.project_id AND p.closing_no=NEW.closing_no
     AND p.line_seq=NEW.line_seq
    UNION SELECT c.root_id,v.replacement_expense_id FROM payout_chain c JOIN expense_line_voids v ON v.org_id=NEW.org_id AND v.expense_id=c.expense_id
     WHERE v.replacement_expense_id IS NOT NULL)
   SELECT 1 FROM payout_chain r WHERE NOT EXISTS(SELECT 1 FROM payout_chain d JOIN expense_line_voids v ON v.org_id=NEW.org_id AND v.expense_id=d.expense_id
    WHERE d.root_id=r.root_id AND v.replacement_expense_id IS NULL))
  AND (NOT EXISTS(SELECT 1 FROM expenses e JOIN remainder_closing_lines l ON l.org_id=e.org_id AND l.project_id=e.project_id AND l.partner_id=e.partner_id AND l.yen=e.actual_ex_tax
    WHERE e.org_id=NEW.org_id AND e.id=NEW.expense_id AND l.project_id=NEW.project_id AND l.closing_no=NEW.closing_no AND l.seq=NEW.line_seq)
   OR EXISTS(SELECT 1 FROM expense_line_voids v WHERE v.org_id=NEW.org_id AND v.expense_id=NEW.expense_id))
 BEGIN SELECT RAISE(ABORT,'remainder payout expense does not match the line'); END;
CREATE TRIGGER IF NOT EXISTS remainder_payouts_no_update BEFORE UPDATE ON remainder_payouts BEGIN SELECT RAISE(ABORT,'remainder payout is append-only'); END;
CREATE TRIGGER IF NOT EXISTS remainder_payouts_no_delete BEFORE DELETE ON remainder_payouts BEGIN SELECT RAISE(ABORT,'remainder payout is append-only'); END;
