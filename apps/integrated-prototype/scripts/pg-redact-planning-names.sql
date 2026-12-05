-- 企画1件の記録から、指定した語（人の名前など）を含む行を消す（staging の PostgreSQL。代表が Default ロールで流す）。
-- 手順は core の docs/platform/operations/runbooks/22-redact-planning-names.md。語は流すときに psql の変数で渡し、このファイルには書かない。
--
--   psql -X -v ON_ERROR_STOP=1 -v org=<組織 id> -v project=<企画 id> -v n1=<語1> -v n2=<語2> -v apply=false -f pg-redact-planning-names.sql
--
-- 変数: org・project（数）、n1・n2（消す語。1つだけなら n2 に n1 と同じ語）、apply（false で予行＝最後に ROLLBACK、true で COMMIT）。
-- 消し方（企画の記録は上書きしない作りなので、この取引の中だけ書き換え・削除を止めるトリガーを外し、最後に戻す）:
--   ・項目の版（planning_profile_versions）: ログライン・あらすじ・提出先は語を含む行（改行の単位）を消す。版の理由は語を含めば決まった文に置き換える
--   ・体制（planning_profile_people）: 名前に語を含む行を消す
--   ・素材（planning_materials）: 出どころに語を含めば決まった文に、題に語を含めば決まった文に置き換える（原本の文書は残す）
--   ・事実（planning_facts）: 本文に語を含む行を消す（ほかの事実から前の行として指されていれば外部キーで止まり、全部戻る）
--   ・骨子（planning_outline_lines）: 本文に語を含む行を消す（その企画の版の行だけ）
--   ・監査（audit_log）: その組織で detail_json に語を含む行は、消した印の JSON に置き換える
-- 最後に、どこにも語が残っていないことを確かめる。残っていれば誤りで止まり、何も変えずに戻る。

\if :{?apply}
\else
  \echo 'apply を渡す（false で予行、true で当てる）'
  SELECT ('apply_missing')::int;
\endif

BEGIN;
SET LOCAL search_path TO public;

CREATE TEMP TABLE redact_terms(term text NOT NULL CHECK (length(term) >= 2)) ON COMMIT DROP;
INSERT INTO redact_terms VALUES (:'n1'), (:'n2');

CREATE TEMP VIEW redact_hits AS
  SELECT 'profile_versions' AS place, count(*) AS n FROM planning_profile_versions v
   WHERE v.org_id = :org AND v.project_id = :project
     AND EXISTS (SELECT 1 FROM redact_terms t WHERE strpos(concat_ws(chr(10), v.logline, v.synopsis_short, v.synopsis_long, v.submit_to, v.reason, v.working_title, v.format), t.term) > 0)
  UNION ALL
  SELECT 'profile_people', count(*) FROM planning_profile_people p JOIN planning_profile_versions v ON v.org_id = p.org_id AND v.id = p.version_id
   WHERE v.org_id = :org AND v.project_id = :project AND EXISTS (SELECT 1 FROM redact_terms t WHERE strpos(p.name, t.term) > 0)
  UNION ALL
  SELECT 'materials', count(*) FROM planning_materials m
   WHERE m.org_id = :org AND m.project_id = :project AND EXISTS (SELECT 1 FROM redact_terms t WHERE strpos(concat_ws(chr(10), m.title, m.source, m.url), t.term) > 0)
  UNION ALL
  SELECT 'facts', count(*) FROM planning_facts f
   WHERE f.org_id = :org AND f.project_id = :project AND EXISTS (SELECT 1 FROM redact_terms t WHERE strpos(f.body, t.term) > 0)
  UNION ALL
  SELECT 'outline_lines', count(*) FROM planning_outline_lines l JOIN planning_outline_versions o ON o.org_id = l.org_id AND o.id = l.version_id
   WHERE o.org_id = :org AND o.project_id = :project AND EXISTS (SELECT 1 FROM redact_terms t WHERE strpos(l.body, t.term) > 0)
  UNION ALL
  SELECT 'audit_log', count(*) FROM audit_log a
   WHERE a.org_id = :org AND EXISTS (SELECT 1 FROM redact_terms t WHERE strpos(a.detail_json, t.term) > 0);

\echo '--- 消す前（場所|行の数）'
SELECT place || '|' || n FROM redact_hits ORDER BY place;

ALTER TABLE planning_profile_versions DISABLE TRIGGER planning_profile_versions_no_update;
ALTER TABLE planning_profile_people DISABLE TRIGGER planning_profile_people_no_delete;
ALTER TABLE planning_materials DISABLE TRIGGER planning_materials_no_update;
ALTER TABLE planning_facts DISABLE TRIGGER planning_facts_no_delete;
ALTER TABLE planning_outline_lines DISABLE TRIGGER planning_outline_lines_no_delete;

-- 語を含む行（改行の単位）を消し、空になれば NULL
CREATE FUNCTION pg_temp.redact_lines(value text) RETURNS text LANGUAGE sql AS $fn$
  SELECT NULLIF(btrim(string_agg(line, chr(10) ORDER BY no), chr(10)), '')
    FROM unnest(string_to_array(value, chr(10))) WITH ORDINALITY AS u(line, no)
   WHERE NOT EXISTS (SELECT 1 FROM redact_terms t WHERE strpos(line, t.term) > 0)
$fn$;
CREATE FUNCTION pg_temp.has_term(value text) RETURNS boolean LANGUAGE sql AS $fn$
  SELECT EXISTS (SELECT 1 FROM redact_terms t WHERE strpos(coalesce(value, ''), t.term) > 0)
$fn$;

UPDATE planning_profile_versions v SET
    logline = CASE WHEN pg_temp.has_term(logline) THEN pg_temp.redact_lines(logline) ELSE logline END,
    synopsis_short = CASE WHEN pg_temp.has_term(synopsis_short) THEN pg_temp.redact_lines(synopsis_short) ELSE synopsis_short END,
    synopsis_long = CASE WHEN pg_temp.has_term(synopsis_long) THEN pg_temp.redact_lines(synopsis_long) ELSE synopsis_long END,
    submit_to = CASE WHEN pg_temp.has_term(submit_to) THEN pg_temp.redact_lines(submit_to) ELSE submit_to END,
    reason = CASE WHEN pg_temp.has_term(reason) THEN '記録しない内容を外した' ELSE reason END
  WHERE v.org_id = :org AND v.project_id = :project
    AND (pg_temp.has_term(logline) OR pg_temp.has_term(synopsis_short) OR pg_temp.has_term(synopsis_long) OR pg_temp.has_term(submit_to) OR pg_temp.has_term(reason));

DELETE FROM planning_profile_people p USING planning_profile_versions v
  WHERE v.org_id = p.org_id AND v.id = p.version_id AND v.org_id = :org AND v.project_id = :project AND pg_temp.has_term(p.name);

UPDATE planning_materials m SET
    source = CASE WHEN pg_temp.has_term(source) THEN '記録しない内容を外した' ELSE source END,
    title = CASE WHEN pg_temp.has_term(title) THEN '記録しない内容を外した' ELSE title END
  WHERE m.org_id = :org AND m.project_id = :project AND (pg_temp.has_term(source) OR pg_temp.has_term(title));

DELETE FROM planning_facts f WHERE f.org_id = :org AND f.project_id = :project AND pg_temp.has_term(f.body);

DELETE FROM planning_outline_lines l USING planning_outline_versions o
  WHERE o.org_id = l.org_id AND o.id = l.version_id AND o.org_id = :org AND o.project_id = :project AND pg_temp.has_term(l.body);

UPDATE audit_log a SET detail_json = '{"redacted":true}' WHERE a.org_id = :org AND pg_temp.has_term(a.detail_json);

ALTER TABLE planning_profile_versions ENABLE TRIGGER planning_profile_versions_no_update;
ALTER TABLE planning_profile_people ENABLE TRIGGER planning_profile_people_no_delete;
ALTER TABLE planning_materials ENABLE TRIGGER planning_materials_no_update;
ALTER TABLE planning_facts ENABLE TRIGGER planning_facts_no_delete;
ALTER TABLE planning_outline_lines ENABLE TRIGGER planning_outline_lines_no_delete;

\echo '--- 消したあと（場所|行の数。すべて 0 のはず）'
SELECT place || '|' || n FROM redact_hits ORDER BY place;

-- 残っていれば誤りで止める（値の式に集計を入れて、計画のときに畳まれないようにする）
SELECT ('remaining_' || sum(n))::int FROM redact_hits HAVING sum(n) > 0;

\if :apply
  COMMIT;
  \echo 'COMMIT した'
\else
  ROLLBACK;
  \echo '予行なので ROLLBACK した（何も変えていない）'
\endif
