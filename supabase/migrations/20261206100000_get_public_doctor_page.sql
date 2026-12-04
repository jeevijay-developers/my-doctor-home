-- One round trip for the public doctor page (/dr/:slug).
-- Replaces the profile -> eight parallel reads -> feature flags waves with a single call.
-- Read-only; returns exactly what the page could already read as anon (profile columns are a whitelist).

CREATE OR REPLACE FUNCTION public.get_public_doctor_page(_slug text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _p public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO _p
  FROM public.profiles
  WHERE slug = _slug AND onboarding_completed = true
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'profile', jsonb_build_object(
      'id', _p.id, 'slug', _p.slug, 'full_name', _p.full_name, 'specialization', _p.specialization,
      'qualifications', _p.qualifications, 'experience_years', _p.experience_years,
      'profile_photo_url', _p.profile_photo_url, 'clinic_name', _p.clinic_name,
      'clinic_email', _p.clinic_email, 'phone', _p.phone, 'address', _p.address, 'city', _p.city,
      'state', _p.state, 'locality', _p.locality, 'pincode', _p.pincode,
      'google_maps_url', _p.google_maps_url, 'consultation_fee', _p.consultation_fee,
      'registration_number', _p.registration_number, 'onboarding_completed', _p.onboarding_completed,
      'bio', _p.bio, 'plan_status', _p.plan_status
    ),
    'services', COALESCE((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.sort_order, s.id)
                          FROM public.services s WHERE s.doctor_id = _p.id AND s.active = true), '[]'::jsonb),
    'packages', COALESCE((SELECT jsonb_agg(to_jsonb(k) ORDER BY k.sort_order, k.id)
                          FROM public.packages k WHERE k.doctor_id = _p.id AND k.active = true), '[]'::jsonb),
    'reviews', COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.is_pinned DESC, r.created_at DESC, r.id)
                         FROM public.reviews r WHERE r.doctor_id = _p.id AND r.is_visible = true), '[]'::jsonb),
    'gallery', COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.sort_order, g.id)
                         FROM public.gallery_photos g WHERE g.doctor_id = _p.id), '[]'::jsonb),
    'settings', (SELECT to_jsonb(w) FROM public.website_settings w WHERE w.doctor_id = _p.id LIMIT 1),
    'working_hours', COALESCE((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.day_of_week, h.id)
                               FROM public.working_hours h WHERE h.doctor_id = _p.id), '[]'::jsonb),
    'premium', COALESCE(public.doctor_has_premium_access(_p.id), false),
    'practitioners', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM public.get_public_practitioners(_p.id) x), '[]'::jsonb),
    'flags', COALESCE((SELECT jsonb_agg(jsonb_build_object('feature_key', f.feature_key, 'effective_enabled', f.effective_enabled))
                       FROM public.get_public_feature_flags(_p.id) f), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_doctor_page(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_doctor_page(text) TO anon, authenticated, service_role;
