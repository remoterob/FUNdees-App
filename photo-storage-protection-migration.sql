-- photo-storage-protection-migration.sql
-- The Fundees bucket let anyone, signed in or not, upload, replace or delete
-- any file. This replaces that with one rule per real use in the app.
-- Needs members-protection-migration.sql first, because it trusts is_admin().
--
--   * Viewing is unchanged: the bucket is public, so photo links keep working.
--   * Admins: everything (home photos, articles, thumbnails, sign-up docs,
--     and team photos set from the Admin panel).
--   * Spear & Cook: people registered in the running comp can add photos.
--   * Snappa Slayer: active members can add photos while the comp is running.
--   * Nobody but an admin can replace or delete a file.
--
-- Safe to re-run. To undo, run photo-storage-protection-undo.sql.
BEGIN;

CREATE OR REPLACE FUNCTION can_add_comp_photo(object_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN object_name ~ '^Media/spear-cook/[0-9a-f-]{36}/[^/]+\.jpg$' THEN EXISTS (
      SELECT 1 FROM sc_competitors c
      JOIN sc_competitions comp ON comp.id = c.competition_id
      JOIN members m ON m.id = c.member_id
      WHERE m.auth_user_id = auth.uid()
        AND comp.status = 'active'
        AND comp.id::text = split_part(object_name, '/', 3))
    WHEN object_name ~ '^Media/snapper-slayer/[0-9a-f-]{36}/[^/]+\.jpg$' THEN EXISTS (
      SELECT 1 FROM ss_competitions comp, members m
      WHERE m.auth_user_id = auth.uid()
        AND m.status = 'active'
        AND comp.status = 'active'
        AND comp.id::text = split_part(object_name, '/', 3))
    ELSE false
  END;
$$;
REVOKE ALL ON FUNCTION can_add_comp_photo(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION can_add_comp_photo(text) TO authenticated;

DROP POLICY IF EXISTS "Fundees all access" ON storage.objects;
DROP POLICY IF EXISTS "Give anon users access to JPG images in folder j3o7gu_0" ON storage.objects;
DROP POLICY IF EXISTS "Give anon users access to JPG images in folder j3o7gu_1" ON storage.objects;
DROP POLICY IF EXISTS "Give anon users access to JPG images in folder j3o7gu_2" ON storage.objects;

DROP POLICY IF EXISTS fundees_admin_all ON storage.objects;
CREATE POLICY fundees_admin_all ON storage.objects FOR ALL TO authenticated
  USING (bucket_id = 'Fundees' AND public.is_admin())
  WITH CHECK (bucket_id = 'Fundees' AND public.is_admin());

DROP POLICY IF EXISTS fundees_add_comp_photo ON storage.objects;
CREATE POLICY fundees_add_comp_photo ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'Fundees' AND public.can_add_comp_photo(name));

-- The home page lists the photos directly inside Media/, signed in or not.
DROP POLICY IF EXISTS fundees_list_home_photos ON storage.objects;
CREATE POLICY fundees_list_home_photos ON storage.objects FOR SELECT
  USING (bucket_id = 'Fundees' AND name ~ '^Media/[^/]+$');

-- Lets an uploader see the record of their own file.
DROP POLICY IF EXISTS fundees_see_own ON storage.objects;
CREATE POLICY fundees_see_own ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'Fundees' AND owner_id = auth.uid()::text);

-- Two empty, unused tables that had no access rules at all.
ALTER TABLE notifications       ENABLE ROW LEVEL SECURITY;
ALTER TABLE session_lead_roster ENABLE ROW LEVEL SECURITY;

-- Records a paid booking. Only the server calls it, but anyone could.
REVOKE ALL ON FUNCTION confirm_session_booking(uuid, uuid, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION confirm_session_booking(uuid, uuid, numeric, text) TO service_role;

COMMIT;
