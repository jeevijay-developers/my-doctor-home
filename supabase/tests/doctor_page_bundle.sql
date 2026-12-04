-- Read-only check: get_public_doctor_page matches what anon reads directly. Prints one row.
-- Run: npx supabase db query --linked -f supabase/tests/doctor_page_bundle.sql
BEGIN;
SET LOCAL ROLE anon;
WITH docs AS (
  SELECT id, slug FROM public.profiles WHERE slug IS NOT NULL AND onboarding_completed = true
), cmp AS (
  SELECT d.slug,
    public.get_public_doctor_page(d.slug) AS j,
    (SELECT count(*) FROM public.services s WHERE s.doctor_id = d.id AND s.active) AS n_serv,
    (SELECT count(*) FROM public.reviews r WHERE r.doctor_id = d.id AND r.is_visible) AS n_rev,
    (SELECT count(*) FROM public.working_hours h WHERE h.doctor_id = d.id) AS n_wh,
    (SELECT count(*) FROM public.gallery_photos g WHERE g.doctor_id = d.id) AS n_gal,
    (SELECT count(*) FROM public.packages k WHERE k.doctor_id = d.id AND k.active) AS n_pkg,
    (SELECT count(*) FROM public.website_settings w WHERE w.doctor_id = d.id) AS n_set,
    public.doctor_has_premium_access(d.id) AS prem
  FROM docs d
)
SELECT
  CASE WHEN
    count(*) > 0
    AND bool_and(jsonb_array_length(j->'services') = n_serv)
    AND bool_and(jsonb_array_length(j->'reviews') = n_rev)
    AND bool_and(jsonb_array_length(j->'working_hours') = n_wh)
    AND bool_and(jsonb_array_length(j->'gallery') = n_gal)
    AND bool_and(jsonb_array_length(j->'packages') = n_pkg)
    AND bool_and((j->'settings' IS NOT NULL AND j->'settings' <> 'null'::jsonb) = (n_set > 0))
    AND bool_and((j->>'premium')::boolean = COALESCE(prem, false))
    AND bool_and((SELECT count(*) FROM jsonb_object_keys(j->'profile')) = 21)
    AND public.get_public_doctor_page('no-such-slug-xyz') IS NULL
  THEN 'pass' ELSE 'FAIL' END AS result,
  count(*) AS doctors
FROM cmp;
ROLLBACK;
