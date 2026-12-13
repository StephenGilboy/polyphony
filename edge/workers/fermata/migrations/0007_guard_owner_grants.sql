-- FER-0007 PR 4b (D-34; PR 2 review note 4): the Owner's used TOTP step
-- can't be reset. owner_totp_state_forward stops an UPDATE that moves it
-- back; these stop the two other ways: deleting the row, and INSERT OR
-- REPLACE over it at or below the used step (REPLACE removes the old row
-- without firing a DELETE trigger unless recursive_triggers is on, so the
-- INSERT is guarded too). An upsert that moves the step forward still
-- passes, as release does.
CREATE TRIGGER IF NOT EXISTS owner_totp_state_no_delete
BEFORE DELETE ON owner_totp_state
BEGIN
  SELECT RAISE(ABORT, 'a used step is never removed');
END;

CREATE TRIGGER IF NOT EXISTS owner_totp_state_no_reset
BEFORE INSERT ON owner_totp_state
WHEN EXISTS (SELECT 1 FROM owner_totp_state WHERE owner_subject = NEW.owner_subject AND last_used_step >= NEW.last_used_step)
BEGIN
  SELECT RAISE(ABORT, 'a used step only moves forward');
END;
