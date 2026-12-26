-- Who made each Proposal, and what agents hand in (REP-0004, D-465).
-- Append-only from here, as 0001 and 0002: a later story adds a migration,
-- never an edit to this one (a test pins this file's hash).

-- Which Tool made a Proposal: the Owner's repertoire.import, or an agent's
-- repertoire.propose. Every row from before is an import. Older code never
-- names the column, and it only imports. `grant_id` is the calling Grant's;
-- rows from before have none. The two keys are the core's compare_key of the
-- title and the What we learned: an import with an agent's is refused. An
-- empty key matches nothing, and rows from before need none, since only an
-- agent's row is compared with.
ALTER TABLE proposals ADD COLUMN made_by TEXT NOT NULL DEFAULT 'import' CHECK (made_by IN ('import', 'propose'));
ALTER TABLE proposals ADD COLUMN grant_id TEXT;
ALTER TABLE proposals ADD COLUMN title_key TEXT NOT NULL DEFAULT '';
ALTER TABLE proposals ADD COLUMN learned_key TEXT NOT NULL DEFAULT '';

-- The agents' Proposals alone, so an import is compared with them without
-- reading every row's text.
CREATE INDEX proposals_from_agents ON proposals (day, title_key, learned_key) WHERE made_by <> 'import';

-- A Proposal turned down as not_shareable keeps no text from now on, so one
-- turned down before loses its own here, for good: what is left is what the
-- core's decline leaves (its EmptiedProposal, in the same bytes), and no
-- Approval request that names it stays, since those rows hold the text too.
DELETE FROM approval_requests WHERE EXISTS (
  SELECT 1 FROM proposals WHERE decline_reason = 'not_shareable' AND instr(approval_requests.refs, proposals.reference) > 0
);
UPDATE proposals SET stored = json_object('reference', reference, 'proposed', day), duplicates = '[]' WHERE decline_reason = 'not_shareable';

-- The table itself refuses to approve what an agent handed in, whatever the
-- code: a rollback of the Worker leaves this in place. The story that shows
-- the Owner all of an agent's text on a page drops this trigger (D-465).
CREATE TRIGGER proposals_agents_not_approved
BEFORE UPDATE ON proposals
WHEN NEW.state = 'approved' AND OLD.made_by <> 'import'
BEGIN
  SELECT RAISE(ABORT, 'an agent handed in this Proposal: it is not approved here');
END;

-- Who made a Proposal never changes.
CREATE TRIGGER proposals_made_by_fixed
BEFORE UPDATE ON proposals
WHEN NEW.made_by <> OLD.made_by
BEGIN
  SELECT RAISE(ABORT, 'who made a Proposal never changes');
END;

-- What the agents did in one UTC day, over all the Owner's Grants (D-420):
-- tries, places taken among the day's Proposals, and refusals for a private
-- term. Numbers alone. The caps are config, never here. repertoire.propose
-- writes it (REP-0004 PR 3) and deletes older days as it does.
CREATE TABLE propose_days (
  day TEXT PRIMARY KEY,
  tries INTEGER NOT NULL DEFAULT 0 CHECK (tries >= 0),
  places INTEGER NOT NULL DEFAULT 0 CHECK (places >= 0),
  private_refusals INTEGER NOT NULL DEFAULT 0 CHECK (private_refusals >= 0)
) STRICT;
