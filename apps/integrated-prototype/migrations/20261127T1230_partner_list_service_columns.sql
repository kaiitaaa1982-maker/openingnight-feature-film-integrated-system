-- 取引先別の配信・販売リスト（partner_lists）に、サービスの流通ID と並び順の列を足す。
-- 2026-11-27 代表の判断: 流通ID をリストの名前の頭（「流通ID｜サービス名」）に書く形をやめ、列で持つ。
-- 足すだけ。既にある行は変えない（リストは更新をトリガーで断る表なので、既にある行の2列は空のまま）。
-- 読む側は列を先に使い、列が空の行は名前の頭の「流通ID｜」を読む（src/sales-ops/partner-service-model.mjs の listServiceOf）。
-- 並び順は 1 以上の整数で、空はサービスの並び順なし。
ALTER TABLE partner_lists ADD COLUMN distribution_code TEXT;
ALTER TABLE partner_lists ADD COLUMN sort_order INTEGER CHECK(sort_order IS NULL OR sort_order BETWEEN 1 AND 100000);
-- 流通ID は流通マスタのコードだけを受ける。列の外部キーにしないのは、SQLite は ADD COLUMN の外部キーを表の制約より前に、
-- PostgreSQL の DDL（scripts/pg-ddl.mjs）は最後に並べ、2つの DB で外部キーの並びが分かれるため（test/admin-er-model.test.mjs）。
-- リストは更新できず、流通マスタは削除できないので、入れるときの確かめで参照が保たれる
CREATE TRIGGER IF NOT EXISTS partner_lists_distribution_code_known BEFORE INSERT ON partner_lists
WHEN NEW.distribution_code IS NOT NULL AND NOT EXISTS(SELECT 1 FROM distribution_master m WHERE m.code=NEW.distribution_code)
BEGIN SELECT RAISE(ABORT,'partner list distribution code unknown'); END;
