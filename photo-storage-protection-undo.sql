-- photo-storage-protection-undo.sql
-- EMERGENCY ONLY. Goes back to letting anyone upload, replace or delete any
-- photo. Use it only if uploads are broken, and re-apply the fix quickly.
BEGIN;
DROP POLICY IF EXISTS fundees_admin_all        ON storage.objects;
DROP POLICY IF EXISTS fundees_add_comp_photo   ON storage.objects;
DROP POLICY IF EXISTS fundees_list_home_photos ON storage.objects;
DROP POLICY IF EXISTS fundees_see_own          ON storage.objects;
DROP POLICY IF EXISTS "Fundees all access"     ON storage.objects;
CREATE POLICY "Fundees all access" ON storage.objects FOR ALL
  USING (bucket_id = 'Fundees') WITH CHECK (bucket_id = 'Fundees');
COMMIT;
