-- Share links that can be reset: the share/attendee keys are signed with this number, so bumping it
-- stops every link handed out so far (people from the night still get in through the party link).
ALTER TABLE posts ADD COLUMN share_epoch INTEGER NOT NULL DEFAULT 0;
-- A takedown can point at a photo that's only in the night's album (not in the post).
ALTER TABLE takedown_requests ADD COLUMN upload_key TEXT;
-- Failed reminder emails get retried a couple of times instead of being dropped on the first error.
ALTER TABLE night_emails ADD COLUMN fail_count INTEGER NOT NULL DEFAULT 0;
