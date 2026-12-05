-- キャストの NG 日の台帳（会社ルートの plans/2026-11-11-cast-list.md の PR-C。要件 docs/requirements/production/cast-list.md の
-- FR-PROD-CAST-010・011・014・030・034〜036）。事務所などから NG 日を受け取った1回を「受け取り」として持ち（受け取った期間・日・経路）、
-- その中の NG 日を1日1行で持つ。NG 日が1日も無い受け取り（期間の全部に出られる）も、期間の行として残せる。
-- 追記だけ: 取り下げは元の NG 日の行を指す取り下げの行を足す。いまの NG 日は取り下げの無い行から導く。書き換え・削除はトリガーで止める。
-- 足すだけの移行: 2表と、その表だけのトリガーを作る。既存の表は変えない。
-- ファイル名は 20261203T0036（main の最後の移行 20261202T0600_cast_members の次。#298 は 0071 だったが、main の並びに割り込む）。
-- 形の CHECK は GLOB を使わない。トリガーの本体に CASE を書かない。

CREATE TABLE IF NOT EXISTS cast_ng_receipts (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 cast_id INTEGER NOT NULL,
 period_from TEXT NOT NULL CHECK(length(period_from)=10 AND substr(period_from,5,1)='-' AND substr(period_from,8,1)='-'
   AND ltrim(substr(period_from,1,4)||substr(period_from,6,2)||substr(period_from,9,2),'0123456789')=''
   AND substr(period_from,6,2) BETWEEN '01' AND '12' AND substr(period_from,9,2) BETWEEN '01' AND '31'),
 period_to TEXT NOT NULL CHECK(length(period_to)=10 AND substr(period_to,5,1)='-' AND substr(period_to,8,1)='-'
   AND ltrim(substr(period_to,1,4)||substr(period_to,6,2)||substr(period_to,9,2),'0123456789')=''
   AND substr(period_to,6,2) BETWEEN '01' AND '12' AND substr(period_to,9,2) BETWEEN '01' AND '31'),
 received_on TEXT NOT NULL CHECK(length(received_on)=10 AND substr(received_on,5,1)='-' AND substr(received_on,8,1)='-'
   AND ltrim(substr(received_on,1,4)||substr(received_on,6,2)||substr(received_on,9,2),'0123456789')=''
   AND substr(received_on,6,2) BETWEEN '01' AND '12' AND substr(received_on,9,2) BETWEEN '01' AND '31'),
 channel TEXT NOT NULL CHECK(channel IN ('agency','self','phone','email','other')),
 note TEXT CHECK(note IS NULL OR length(note) BETWEEN 1 AND 500),
 entered_by INTEGER NOT NULL,
 entered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(period_from<=period_to),
 UNIQUE(org_id,id),
 FOREIGN KEY(org_id,cast_id) REFERENCES cast_members(org_id,id),
 FOREIGN KEY(org_id,entered_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS cast_ng_receipts_no_update BEFORE UPDATE ON cast_ng_receipts BEGIN SELECT RAISE(ABORT,'cast ng record immutable'); END;
CREATE TRIGGER IF NOT EXISTS cast_ng_receipts_no_delete BEFORE DELETE ON cast_ng_receipts BEGIN SELECT RAISE(ABORT,'cast ng record immutable'); END;
CREATE INDEX IF NOT EXISTS cast_ng_receipts_cast_idx ON cast_ng_receipts(org_id,cast_id);

CREATE TABLE IF NOT EXISTS cast_ng_days (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 cast_id INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('add','withdraw')),
 receipt_id INTEGER,
 withdraws_id INTEGER,
 ng_date TEXT NOT NULL CHECK(length(ng_date)=10 AND substr(ng_date,5,1)='-' AND substr(ng_date,8,1)='-'
   AND ltrim(substr(ng_date,1,4)||substr(ng_date,6,2)||substr(ng_date,9,2),'0123456789')=''
   AND substr(ng_date,6,2) BETWEEN '01' AND '12' AND substr(ng_date,9,2) BETWEEN '01' AND '31'),
 time_band TEXT CHECK(time_band IS NULL OR time_band IN ('all_day','morning','afternoon','evening','range')),
 time_from TEXT CHECK(time_from IS NULL OR (length(time_from)=5 AND substr(time_from,3,1)=':'
   AND ltrim(substr(time_from,1,2)||substr(time_from,4,2),'0123456789')='' AND substr(time_from,1,2) BETWEEN '00' AND '23' AND substr(time_from,4,2) BETWEEN '00' AND '59')),
 time_to TEXT CHECK(time_to IS NULL OR (length(time_to)=5 AND substr(time_to,3,1)=':'
   AND ltrim(substr(time_to,1,2)||substr(time_to,4,2),'0123456789')='' AND substr(time_to,1,2) BETWEEN '00' AND '23' AND substr(time_to,4,2) BETWEEN '00' AND '59')),
 certainty TEXT CHECK(certainty IS NULL OR certainty IN ('firm','tentative')),
 reason TEXT CHECK(reason IS NULL OR length(reason) BETWEEN 1 AND 500),
 entered_by INTEGER NOT NULL,
 entered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,id),
 UNIQUE(org_id,withdraws_id),
 -- 追加の行は受け取りと時間帯と確からしさを持ち、取り下げの行は指す先だけを持つ
 CHECK((kind='add' AND receipt_id IS NOT NULL AND withdraws_id IS NULL AND time_band IS NOT NULL AND certainty IS NOT NULL)
   OR (kind='withdraw' AND receipt_id IS NULL AND withdraws_id IS NOT NULL AND time_band IS NULL AND certainty IS NULL)),
 -- 時刻の範囲は「時刻の範囲」のときだけ持ち、始まりは終わりより前
 CHECK((time_band='range' AND time_from IS NOT NULL AND time_to IS NOT NULL AND time_from<time_to) OR ((time_band IS NULL OR time_band<>'range') AND time_from IS NULL AND time_to IS NULL)),
 FOREIGN KEY(org_id,cast_id) REFERENCES cast_members(org_id,id),
 FOREIGN KEY(org_id,receipt_id) REFERENCES cast_ng_receipts(org_id,id),
 FOREIGN KEY(org_id,withdraws_id) REFERENCES cast_ng_days(org_id,id),
 FOREIGN KEY(org_id,entered_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS cast_ng_days_no_update BEFORE UPDATE ON cast_ng_days BEGIN SELECT RAISE(ABORT,'cast ng record immutable'); END;
CREATE TRIGGER IF NOT EXISTS cast_ng_days_no_delete BEFORE DELETE ON cast_ng_days BEGIN SELECT RAISE(ABORT,'cast ng record immutable'); END;
-- 追加の NG 日は、同じキャストの受け取りの期間の中だけ
CREATE TRIGGER IF NOT EXISTS cast_ng_days_in_period BEFORE INSERT ON cast_ng_days
 WHEN NEW.kind='add' AND NOT EXISTS(SELECT 1 FROM cast_ng_receipts r WHERE r.org_id=NEW.org_id AND r.id=NEW.receipt_id AND r.cast_id=NEW.cast_id
   AND NEW.ng_date BETWEEN r.period_from AND r.period_to)
 BEGIN SELECT RAISE(ABORT,'cast ng day must be inside its receipt period'); END;
-- 取り下げは、同じキャスト・同じ日の追加の行だけを指す
CREATE TRIGGER IF NOT EXISTS cast_ng_days_withdraw_target BEFORE INSERT ON cast_ng_days
 WHEN NEW.kind='withdraw' AND NOT EXISTS(SELECT 1 FROM cast_ng_days d WHERE d.org_id=NEW.org_id AND d.id=NEW.withdraws_id AND d.kind='add'
   AND d.cast_id=NEW.cast_id AND d.ng_date=NEW.ng_date)
 BEGIN SELECT RAISE(ABORT,'cast ng withdraw must point to its day'); END;
CREATE INDEX IF NOT EXISTS cast_ng_days_cast_idx ON cast_ng_days(org_id,cast_id,ng_date);
