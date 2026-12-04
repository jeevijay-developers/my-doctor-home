-- Billing RPCs (20261206130000): totals, paging, doctor-login scoping, stranger refused.
-- Rolled back; prints one 'pass' row.
--   npx supabase db query --linked -f supabase/tests/admin-perf/02_billing.sql
BEGIN;
CREATE FUNCTION pg_temp.as_user(u uuid, r text DEFAULT 'authenticated') RETURNS void
LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', CASE WHEN u IS NULL THEN '' ELSE json_build_object('sub', u, 'role', r)::text END, true)
$$;
DO $$
DECLARE
  d uuid := gen_random_uuid(); s_doc uuid := gen_random_uuid(); s_rec uuid := gen_random_uuid(); stranger uuid := gen_random_uuid();
  pa uuid; pb uuid; r jsonb;
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  VALUES (d, 'authenticated', 'authenticated', d::text || '@example.test', '{"full_name":"Dr Billing"}'::jsonb);
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data)
  SELECT u, 'authenticated', 'authenticated', u::text || '@example.test', '{"account_type":"staff"}'::jsonb
    FROM unnest(ARRAY[s_doc, s_rec, stranger]) AS u;   -- stranger: no profile, no staff row
  UPDATE public.profiles SET plan_tier = 'premium', plan_status = 'active', plan_end = now() + interval '30 days' WHERE id = d;
  INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, reason, granted_by) VALUES (d, 'multi_doctor', true, 'test', d);
  INSERT INTO public.clinic_doctor_seats (doctor_id, max_doctors_override, reason) VALUES (d, 3, 'test');
  INSERT INTO public.website_settings (doctor_id) VALUES (d) ON CONFLICT DO NOTHING;
  pa := public.primary_practitioner_id(d);
  INSERT INTO public.practitioners (doctor_id, display_name, slug) VALUES (d, 'Dr Bee', 'dr-bee-billing') RETURNING id INTO pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status, role, practitioner_id)
  VALUES (s_doc, d, 'Dr Bee', 'drb-' || s_doc, '+1593' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"billing.view": true}'::jsonb, d, 'active', 'doctor', pb);
  UPDATE public.practitioners SET user_id = s_doc WHERE id = pb;
  INSERT INTO public.staff_members (id, doctor_id, staff_name, username, phone, permissions, created_by, status)
  VALUES (s_rec, d, 'Reception', 'rec-' || s_rec, '+1594' || lpad((floor(random()*1e7))::int::text, 7, '0'),
          '{"billing.view": true}'::jsonb, d, 'active');

  INSERT INTO public.invoices (doctor_id, invoice_number, patient_name, service_name, amount, total_amount, status, payment_method, practitioner_id)
  VALUES (d, 'INV-B-A', 'B Alpha', 'Visit', 100, 100, 'generated', 'cash', pa),
         (d, 'INV-B-B', 'B Bravo', 'Visit', 200, 200, 'generated', 'upi', pb),
         (d, 'INV-B-R', 'B Refund', 'Visit', 70, 70, 'refunded', 'cash', pa);
  INSERT INTO public.invoices (doctor_id, invoice_number, patient_name, service_name, amount, total_amount, status)
  VALUES (d, 'INV-B-U', 'B Unknown', 'Visit', 50, 50, 'generated');
  -- no JWT here: trusted insert (cron / migration style)
  INSERT INTO public.appointments (doctor_id, practitioner_id, patient_name, patient_phone, service_name, appointment_type, date, amount, token_number, payment_status)
  VALUES (d, pa, 'B Pending', '9000000777', 'Visit', 'clinic', today, 300, 'BQ' || substr(d::text, 1, 5), 'pending');

  SET LOCAL ROLE authenticated;

  -- owner: whole clinic
  PERFORM pg_temp.as_user(d);
  r := public.get_billing_summary(NULL, NULL);
  IF NOT (r->>'ok')::boolean THEN RAISE EXCEPTION 'owner refused: %', r; END IF;
  IF (r->>'total_gross')::numeric <> 350 THEN RAISE EXCEPTION 'total_gross %', r; END IF;
  IF (r->>'total_net')::numeric <> 350 THEN RAISE EXCEPTION 'total_net %', r; END IF;
  IF (r->'counts'->>'paid')::int <> 3 OR (r->'counts'->>'pending')::int <> 1 OR (r->'counts'->>'refunded')::int <> 1
     OR (r->'counts'->>'total')::int <> 5 THEN RAISE EXCEPTION 'counts %', r->'counts'; END IF;
  IF (r->'modes'->'cash'->>'total')::numeric <> 100 OR (r->'modes'->'upi'->>'total')::numeric <> 200
     OR (r->'modes'->'unrecorded'->>'count')::int <> 1 OR (r->>'paid_total')::numeric <> 350 THEN RAISE EXCEPTION 'modes %', r->'modes'; END IF;
  IF (r->>'day_gross')::numeric <> 350 THEN RAISE EXCEPTION 'day_gross %', r; END IF;
  IF (r->>'invoice_count')::int <> 4 THEN RAISE EXCEPTION 'invoice_count %', r; END IF;
  -- a window that excludes everything
  r := public.get_billing_summary(now() - interval '400 days', now() - interval '300 days', NULL, false, today - 400, today - 300);
  IF (r->>'period_gross')::numeric <> 0 OR (r->>'paid_total')::numeric <> 0 THEN RAISE EXCEPTION 'window not applied %', r; END IF;
  -- one doctor / unattributed
  r := public.get_billing_summary(NULL, NULL, pb);
  IF (r->>'total_gross')::numeric <> 200 THEN RAISE EXCEPTION 'doctor filter %', r; END IF;
  r := public.get_billing_summary(NULL, NULL, NULL, true);
  IF (r->>'total_gross')::numeric <> 50 THEN RAISE EXCEPTION 'unattributed filter %', r; END IF;
  -- transactions: total, paging, status, search
  r := public.get_billing_transactions(NULL, NULL);
  IF (r->>'total')::int <> 5 OR jsonb_array_length(r->'rows') <> 5 THEN RAISE EXCEPTION 'tx total %', r; END IF;
  r := public.get_billing_transactions(NULL, NULL, NULL, NULL, 'all', 2, 2);
  IF (r->>'total')::int <> 5 OR jsonb_array_length(r->'rows') <> 2 THEN RAISE EXCEPTION 'tx paging %', r; END IF;
  r := public.get_billing_transactions(NULL, NULL, NULL, NULL, 'pending');
  IF (r->>'total')::int <> 1 OR r->'rows'->0->>'settlement_label' <> 'Pending Payment' THEN RAISE EXCEPTION 'tx pending %', r; END IF;
  r := public.get_billing_transactions(NULL, NULL, NULL, 'bravo');
  IF (r->>'total')::int <> 1 THEN RAISE EXCEPTION 'tx search %', r; END IF;
  r := public.get_billing_transactions(NULL, NULL, NULL, NULL, 'refunded');
  IF (r->>'total')::int <> 1 OR r->'rows'->0->>'status' <> 'cancelled' THEN RAISE EXCEPTION 'tx refunded %', r; END IF;
  r := public.get_billing_invoices();
  IF (r->>'total')::int <> 4 OR jsonb_array_length(r->'rows') <> 4 THEN RAISE EXCEPTION 'invoices %', r; END IF;

  -- doctor login: always narrowed to its own doctor, even when asking for everything
  PERFORM pg_temp.as_user(s_doc);
  r := public.get_billing_summary(NULL, NULL);
  IF NOT (r->>'ok')::boolean OR (r->>'total_gross')::numeric <> 200 OR (r->'counts'->>'total')::int <> 1 THEN RAISE EXCEPTION 'doctor login scope %', r; END IF;
  r := public.get_billing_transactions(NULL, NULL);
  IF (r->>'total')::int <> 1 THEN RAISE EXCEPTION 'doctor login tx %', r; END IF;
  r := public.get_billing_invoices(pa);
  IF (r->>'total')::int <> 1 THEN RAISE EXCEPTION 'doctor login invoices %', r; END IF;

  -- reception with billing.view: whole clinic
  PERFORM pg_temp.as_user(s_rec);
  r := public.get_billing_summary(NULL, NULL);
  IF NOT (r->>'ok')::boolean OR (r->>'total_gross')::numeric <> 350 THEN RAISE EXCEPTION 'reception %', r; END IF;

  -- stranger: refused by all three
  PERFORM pg_temp.as_user(stranger);
  r := public.get_billing_summary(NULL, NULL);
  IF (r->>'ok')::boolean OR r->>'error' <> 'FORBIDDEN' THEN RAISE EXCEPTION 'stranger summary %', r; END IF;
  r := public.get_billing_transactions(NULL, NULL);
  IF (r->>'ok')::boolean OR r->>'error' <> 'FORBIDDEN' THEN RAISE EXCEPTION 'stranger tx %', r; END IF;
  r := public.get_billing_invoices();
  IF (r->>'ok')::boolean OR r->>'error' <> 'FORBIDDEN' THEN RAISE EXCEPTION 'stranger invoices %', r; END IF;

  -- no JWT at all
  PERFORM pg_temp.as_user(NULL);
  r := public.get_billing_summary(NULL, NULL);
  IF (r->>'ok')::boolean THEN RAISE EXCEPTION 'no-JWT summary answered %', r; END IF;

  -- anon cannot call
  RESET ROLE;
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM public.get_billing_summary(NULL, NULL);
    RAISE EXCEPTION 'anon could call get_billing_summary';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
END $$;
SELECT 'pass' AS result;
ROLLBACK;
