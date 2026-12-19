-- A sender's own Responses, newest first (FUG-0005 PR 4): fugue.my_responses
-- selects by sender key from the listing window's start, and
-- fugue.withdraw deletes by reference and sender key. Append-only.
CREATE INDEX responses_sender ON responses (sender_key, arrived);
