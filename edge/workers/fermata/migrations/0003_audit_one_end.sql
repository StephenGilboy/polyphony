-- One end entry per Grant (FER-0004, D-255). Append-only from here: a later
-- story adds a new migration, never an edit to this one (a test pins this
-- file's hash). A Grant's `revoked` or `expired` entry is written only when
-- the request in hand proves it, and racing requests can't log a Grant's
-- end twice: storage refuses a second one. The TokenAuthority's one read per
-- call ("has this Grant ended?") uses this index. No rows, no transaction.
CREATE UNIQUE INDEX IF NOT EXISTS audit_log_one_end ON audit_log (grant_id) WHERE event IN ('revoked', 'expired');
