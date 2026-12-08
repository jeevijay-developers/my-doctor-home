-- Contact Support for MRs, on top of the existing support ticket system (support_tickets, Super Admin Tickets screen).
--
--   * A ticket is now owned by EITHER a doctor clinic (doctor_id, as before) OR an MR (mr_id): exactly one.
--     doctor_id becomes nullable for that reason. Every existing ticket keeps its doctor_id and has mr_id NULL.
--   * An MR can only READ their own tickets. They cannot insert, update or delete directly: new tickets go
--     through submit_mr_ticket(), which validates the input and enforces 5 per hour / 20 per day.
--   * Doctors never see MR tickets: the doctor and staff policies compare doctor_id / submitted_by_user_id,
--     which never match an MR ticket (doctor_id is NULL; submitted_by_user_id is the MR's id).
--     Super Admin and team policies are unchanged, so they already see and reply to MR tickets.
--   * One reply per ticket (support_tickets.reply), exactly as for doctors. No notifications row is written for
--     an MR (notifications.doctor_id is NOT NULL and points at profiles); the MR sees a "Replied" badge.
--
-- Deploy order: this migration first, then the frontend (the Super Admin list asks for the mr_id relation and
-- falls back to the old query if it does not exist yet).

-- 1. Ownership ----------------------------------------------------------------
ALTER TABLE public.support_tickets
  ADD COLUMN IF NOT EXISTS mr_id uuid REFERENCES public.mr_profiles(id) ON DELETE CASCADE;

ALTER TABLE public.support_tickets ALTER COLUMN doctor_id DROP NOT NULL;

ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS support_tickets_owner_check;
ALTER TABLE public.support_tickets
  ADD CONSTRAINT support_tickets_owner_check CHECK (num_nonnulls(doctor_id, mr_id) = 1);

CREATE INDEX IF NOT EXISTS idx_support_tickets_mr ON public.support_tickets (mr_id) WHERE mr_id IS NOT NULL;

-- 2. MR categories -----------------------------------------------------------
ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS support_tickets_category_check;
ALTER TABLE public.support_tickets
  ADD CONSTRAINT support_tickets_category_check CHECK (
    category IS NULL OR category = ANY (ARRAY[
      'dashboard', 'my-website', 'appointments', 'patients', 'prescriptions', 'reviews', 'blog',
      'billing', 'staff', 'settings', 'account', 'other',
      'mr-referral', 'mr-missing-doctor', 'mr-commission', 'mr-account'
    ]::text[])
  );

-- 3. RLS: an MR reads only their own tickets ---------------------------------
DROP POLICY IF EXISTS "MR can view own tickets" ON public.support_tickets;
CREATE POLICY "MR can view own tickets" ON public.support_tickets
  FOR SELECT
  USING (mr_id IS NOT NULL AND mr_id = (SELECT auth.uid()));

-- 4. The only way an MR creates a ticket -------------------------------------
CREATE OR REPLACE FUNCTION public.submit_mr_ticket(
  _category text,
  _subject  text,
  _message  text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_name    text;
  v_status  text;
  v_subject text := btrim(COALESCE(_subject, ''));
  v_message text := btrim(COALESCE(_message, ''));
  v_id      uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '28000';
  END IF;

  -- Serialise one MR's submissions so two parallel calls cannot both slip under the limit.
  PERFORM pg_advisory_xact_lock(hashtext('mr_ticket:' || v_uid::text));

  SELECT full_name, status INTO v_name, v_status FROM public.mr_profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_AN_MR' USING ERRCODE = '42501';
  END IF;
  IF v_status NOT IN ('pending', 'approved') THEN
    RAISE EXCEPTION 'ACCOUNT_NOT_ACTIVE' USING ERRCODE = '42501';
  END IF;

  IF _category IS NULL OR _category NOT IN ('mr-referral', 'mr-missing-doctor', 'mr-commission', 'mr-account', 'other') THEN
    RAISE EXCEPTION 'INVALID_CATEGORY' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_subject) < 3 OR char_length(v_subject) > 120 THEN
    RAISE EXCEPTION 'INVALID_SUBJECT' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_message) < 5 OR char_length(v_message) > 2000 THEN
    RAISE EXCEPTION 'INVALID_MESSAGE' USING ERRCODE = '22023';
  END IF;

  IF (SELECT count(*) FROM public.support_tickets
       WHERE mr_id = v_uid AND created_at > now() - interval '1 hour') >= 5 THEN
    RAISE EXCEPTION 'RATE_LIMIT_HOUR' USING ERRCODE = '54000';
  END IF;
  IF (SELECT count(*) FROM public.support_tickets
       WHERE mr_id = v_uid AND created_at > now() - interval '1 day') >= 20 THEN
    RAISE EXCEPTION 'RATE_LIMIT_DAY' USING ERRCODE = '54000';
  END IF;

  INSERT INTO public.support_tickets
    (mr_id, doctor_id, submitted_by_user_id, submitted_by_name, subject, description, status, priority, category)
  VALUES
    (v_uid, NULL, v_uid, COALESCE(NULLIF(btrim(v_name), ''), 'MR'), v_subject, v_message, 'open', 'normal', _category)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_mr_ticket(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_mr_ticket(text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
