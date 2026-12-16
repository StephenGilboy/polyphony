-- The indexes the retention run's deletes read by (FER-0010, D-39, D-364).
-- No table and no trigger: the run deletes by key what Counterpoint's
-- cutoffs say is due, and the triggers already in place keep holding
-- (the Audit log's year, a link's request going with its link).
-- Re-runnable.
CREATE INDEX IF NOT EXISTS sign_in_links_created ON sign_in_links (created_at);
CREATE INDEX IF NOT EXISTS grants_sessions_created ON grants_sessions (created_at);
CREATE INDEX IF NOT EXISTS retired_refresh_tokens_grant ON retired_refresh_tokens (grant_id);
CREATE INDEX IF NOT EXISTS subjects_created ON subjects (created_at);
CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log (at);
