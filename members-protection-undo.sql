-- members-protection-undo.sql
-- EMERGENCY ONLY. Puts the members table back to how it was before
-- members-protection-migration.sql, which means member records are open to
-- anyone again. Use it only if the app is broken, and turn it back on quickly.
BEGIN;
ALTER TABLE members DISABLE ROW LEVEL SECURITY;
DROP TRIGGER IF EXISTS members_guard_update ON members;
DROP POLICY IF EXISTS members_update_admin ON members;
GRANT INSERT, UPDATE, DELETE, TRUNCATE ON members TO anon, authenticated;
COMMIT;
-- member_names stays (pages use it); the two unused views stay closed.
NOTIFY pgrst, 'reload schema';
