CREATE TABLE IF NOT EXISTS post_schedule_versions (
 id INTEGER PRIMARY KEY,
 org_id INTEGER NOT NULL,
 project_id INTEGER NOT NULL,
 work_id INTEGER NOT NULL,
 event_key TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version > 0),
 title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 160),
 start_on TEXT NOT NULL,
 end_on TEXT NOT NULL CHECK(end_on >= start_on),
 day_details TEXT NOT NULL,
 created_by INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(org_id,work_id,event_key,version),
 FOREIGN KEY(org_id,project_id,work_id) REFERENCES works(org_id,project_id,id),
 FOREIGN KEY(org_id,created_by) REFERENCES memberships(org_id,user_id)
);
CREATE TRIGGER IF NOT EXISTS post_schedule_no_update BEFORE UPDATE ON post_schedule_versions BEGIN SELECT RAISE(ABORT,'schedule version immutable'); END;
CREATE TRIGGER IF NOT EXISTS post_schedule_no_delete BEFORE DELETE ON post_schedule_versions BEGIN SELECT RAISE(ABORT,'schedule version immutable'); END;
