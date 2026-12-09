-- "Continue with Google" (ADR 0025): a second way into the same accounts.
--
-- * google_subject is Google's own id for the person (the ID token's `sub`). Not the email: an
--   address can change hands at Google, the subject never does. UNIQUE, so one Google account
--   reaches at most one DrugWatch account.
-- * password_hash becomes optional: someone who only ever used Google has no password here, and
--   storing a made-up one would just be a credential nobody can use and nobody can see.
-- * The CHECK keeps every account reachable: it has a password, a Google link, or both.

ALTER TABLE app.users ADD COLUMN google_subject text UNIQUE;

ALTER TABLE app.users ALTER COLUMN password_hash DROP NOT NULL;

ALTER TABLE app.users
    ADD CONSTRAINT users_have_a_way_in CHECK (password_hash IS NOT NULL OR google_subject IS NOT NULL);
