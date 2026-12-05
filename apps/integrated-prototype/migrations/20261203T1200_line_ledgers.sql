CREATE TABLE IF NOT EXISTS line_ledger_versions (
  org_id INTEGER NOT NULL REFERENCES organizations(id),
  project_id INTEGER NOT NULL REFERENCES projects(id),
  version_no INTEGER NOT NULL CHECK(version_no > 0),
  ledger_json TEXT NOT NULL,
  created_by INTEGER NOT NULL,
  FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id),
  FOREIGN KEY(org_id,project_id) REFERENCES projects(org_id,id),
  PRIMARY KEY(org_id,project_id,version_no)
);
-- 保存した版は追記だけ。書き換え・削除・番号の飛びを DB で断る（版の番号の再利用で、監査の記録が別の中身を指さないように）
CREATE TRIGGER IF NOT EXISTS line_ledger_versions_sequence BEFORE INSERT ON line_ledger_versions
 WHEN NEW.version_no<>(SELECT COALESCE(MAX(v.version_no),0)+1 FROM line_ledger_versions v WHERE v.org_id=NEW.org_id AND v.project_id=NEW.project_id)
 BEGIN SELECT RAISE(ABORT,'stale line ledger'); END;
CREATE TRIGGER IF NOT EXISTS line_ledger_versions_no_update BEFORE UPDATE ON line_ledger_versions BEGIN SELECT RAISE(ABORT,'line ledger version immutable'); END;
CREATE TRIGGER IF NOT EXISTS line_ledger_versions_no_delete BEFORE DELETE ON line_ledger_versions BEGIN SELECT RAISE(ABORT,'line ledger version immutable'); END;
