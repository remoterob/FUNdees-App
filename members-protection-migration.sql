-- members-protection-migration.sql
-- Turns on the members table's access rules, which were written in
-- supabase-schema.sql but not enforced on the live database, and adds what the
-- app needs to keep working once they are.
--
--   * Signed-out visitors: no member rows.
--   * Members: read their own row; change only their own contact details and
--     qualifications (never is_admin, status, email and so on).
--   * Admins: read and update every member (Admin page buttons).
--   * Netlify functions use the service role and are not affected.
--
-- Safe to re-run. To undo, run members-protection-undo.sql.
-- Apply this just before deploying the pages that read member_names.
BEGIN;

-- ── Names other members are meant to see ──────────────────────────────────
-- Session leads, and people on depth rigs, without any contact details.
CREATE OR REPLACE VIEW member_names
  WITH (security_invoker = false, security_barrier = true) AS
SELECT m.id, m.full_name, (m.is_qualified_lead OR m.is_admin) AS is_lead
FROM members m
WHERE auth.uid() IS NOT NULL
  AND (
    m.is_qualified_lead OR m.is_admin
    OR EXISTS (SELECT 1 FROM rigs r           WHERE r.lead_member_id = m.id)
    OR EXISTS (SELECT 1 FROM rig_members rm   WHERE rm.member_id = m.id)
    OR EXISTS (SELECT 1 FROM session_plans sp WHERE sp.lead_member_id = m.id)
  );
REVOKE ALL ON member_names FROM PUBLIC, anon, authenticated;
GRANT SELECT ON member_names TO authenticated;

-- ── Members can't promote or activate themselves ──────────────────────────
CREATE OR REPLACE FUNCTION members_guard_update()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  own_fields CONSTANT text[] := ARRAY['full_name','phone','date_of_birth',
    'emergency_contact','qualifications','updated_at'];
BEGIN
  IF current_user IN ('anon','authenticated') AND NOT is_admin()
     AND (to_jsonb(NEW) - own_fields) IS DISTINCT FROM (to_jsonb(OLD) - own_fields) THEN
    RAISE EXCEPTION 'Only an admin can change that member field'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS members_guard_update ON members;
CREATE TRIGGER members_guard_update BEFORE UPDATE ON members
  FOR EACH ROW EXECUTE FUNCTION members_guard_update();

-- ── Admin page: activate, reactivate, deactivate, make lead ───────────────
DROP POLICY IF EXISTS members_update_admin ON members;
CREATE POLICY members_update_admin ON members FOR UPDATE TO authenticated
  USING (is_admin()) WITH CHECK (is_admin());

-- Rows are only ever created or removed by the Netlify functions.
REVOKE INSERT, DELETE, TRUNCATE ON members FROM anon, authenticated;
REVOKE UPDATE ON members FROM anon;

-- ── Views that would otherwise go around the rules ────────────────────────
-- Neither is used by any page. Both ran with full access for anyone.
REVOKE ALL ON member_dashboard, sc_roster FROM PUBLIC, anon, authenticated;

ALTER TABLE members ENABLE ROW LEVEL SECURITY;

COMMIT;
NOTIFY pgrst, 'reload schema';
