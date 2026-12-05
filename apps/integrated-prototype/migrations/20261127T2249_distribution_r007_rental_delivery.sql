-- 流通マスタに流通ID R007（レンタル・納品）を足す。
-- 2026-11-27 代表の判断: 売上台帳の様式で使っていた R007（レンタルの納品）を流通マスタに持つ。並びは R003（有償）・R005（無償）・R006（返品）と同じ形
-- （流通名「レンタル」・取引方法「納品」・販売種別「レンタル_納品」）。区分（family）は隣の R00x と同じく未確認のまま持つ。
-- 元の流通マスタ（fixtures/distribution-master.csv、src/distribution-master.sql）は書き換えず、D007 と同じく足した理由と日付を notes と source_sha256 に残す。
-- source_row は元の CSV の行ではないので 0。並び順は最後の D007（139）の次。
-- 足すだけ。既にある行は変えない（流通マスタは更新・削除をトリガーで断る表）。もう R007 がある DB では何も足さず、中身が違えば止める。
INSERT INTO distribution_types(code,family,label,utilization,sort_order)
  SELECT 'R007','unverified','R007',NULL,140 WHERE NOT EXISTS(SELECT 1 FROM distribution_types WHERE code='R007');
INSERT INTO distribution_master(code,distribution_name,transaction_method,sales_type,notes,source_sha256,source_row)
  SELECT 'R007','レンタル','納品','レンタル_納品','2026-11-27 代表の判断で追加（元の流通マスタには無い）','added-2026-11-27',0
  WHERE NOT EXISTS(SELECT 1 FROM distribution_master WHERE code='R007');
INSERT INTO transaction_guards(value) SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM distribution_master WHERE code='R007' AND distribution_name='レンタル'
  AND transaction_method='納品' AND sales_type='レンタル_納品' AND source_row=0);
