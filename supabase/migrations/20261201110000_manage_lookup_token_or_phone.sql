-- "My appointment" lookup by token OR phone (the dialog on the doctor's site).
--
-- Before: get_appointment_by_token needed token AND phone. Now one function, find_my_appointments,
-- accepts either or both, and returns how much the caller may see:
--   * token + phone -> 'full'  (same row as get_appointment_by_token; the phone is matched on its
--                               last 10 digits, so "+91 98765 43210" finds "9876543210")
--   * token only    -> 'full'  (the token is the secret; only the modern T + 7 random characters
--                               format is accepted, the old short T123 tokens are guessable and
--                               still need the phone: 'needs_phone')
--   * phone only    -> 'list'  a SHORT summary only (masked name, doctor, service, date, time,
--                               status). No token, id, phone, complaint, amount or payment details,
--                               so knowing someone's number never opens their slips, queue place
--                               or video link. The patient adds the token for the full view.
-- Guessing is throttled with the existing token_lookup_attempts (8 misses / 15 minutes):
--   token + phone -> per clinic + phone digits, token only -> one bucket per clinic ('#token'),
--   phone only    -> one bucket per clinic ('#phone'), counting numbers with no appointment.
-- The old functions stay as they are (queue, video, cancel and reschedule still use them).
-- Check: npx supabase db query --linked -f supabase/tests/manage_lookup.sql

CREATE INDEX IF NOT EXISTS idx_appointments_doctor_phone10
  ON public.appointments (doctor_id, (right(regexp_replace(patient_phone, '\D', '', 'g'), 10)));

CREATE OR REPLACE FUNCTION public.find_my_appointments(_doctor_id uuid, _token text, _phone text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_token  text    := upper(btrim(COALESCE(_token, '')));
  v_all    text    := regexp_replace(COALESCE(_phone, ''), '\D', '', 'g');
  v_digits text    := right(v_all, 10);
  v_phone  boolean := length(v_all) >= 10;
  v_stored text;
  v_row    jsonb;
  v_today  date    := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_list   jsonb;
BEGIN
  IF _doctor_id IS NULL OR (v_token = '' AND NOT v_phone) THEN
    RETURN jsonb_build_object('mode', 'empty');
  END IF;

  -- Token given (with or without phone).
  IF v_token <> '' THEN
    IF NOT v_phone AND v_token !~ '^T[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{7}$' THEN
      RETURN jsonb_build_object('mode', 'needs_phone');
    END IF;
    IF public.token_lookup_blocked(_doctor_id, CASE WHEN v_phone THEN v_digits ELSE '#token' END) THEN
      RAISE EXCEPTION 'TOO_MANY_ATTEMPTS';
    END IF;

    SELECT a.patient_phone INTO v_stored
      FROM public.appointments a
     WHERE a.doctor_id = _doctor_id
       AND a.token_number = v_token
       AND (NOT v_phone OR right(regexp_replace(a.patient_phone, '\D', '', 'g'), 10) = v_digits)
     ORDER BY a.date DESC, a.created_at DESC
     LIMIT 1;

    IF v_stored IS NOT NULL THEN
      SELECT to_jsonb(t) INTO v_row
        FROM public.get_appointment_by_token(_doctor_id, v_token, v_stored) t LIMIT 1;
    END IF;
    IF v_row IS NULL THEN
      PERFORM public.token_lookup_failed(_doctor_id, CASE WHEN v_phone THEN v_digits ELSE '#token' END);
      RETURN jsonb_build_object('mode', 'none');
    END IF;
    RETURN jsonb_build_object('mode', 'full', 'appointment', v_row);
  END IF;

  -- Phone only: a short, masked summary.
  IF public.token_lookup_blocked(_doctor_id, '#phone') THEN
    RAISE EXCEPTION 'TOO_MANY_ATTEMPTS';
  END IF;

  SELECT COALESCE(jsonb_agg(x.j ORDER BY x.rn), '[]'::jsonb) INTO v_list
  FROM (
    SELECT row_number() OVER (
             ORDER BY (a.date >= v_today) DESC,
                      CASE WHEN a.date >= v_today THEN a.date - v_today ELSE v_today - a.date END,
                      a.created_at DESC) AS rn,
           jsonb_build_object(
             'patient_name', CASE
                WHEN btrim(a.patient_name) = '' THEN NULL
                WHEN position(' ' IN btrim(a.patient_name)) = 0 THEN btrim(a.patient_name)
                ELSE split_part(btrim(a.patient_name), ' ', 1) || ' '
                     || upper(left(regexp_replace(btrim(a.patient_name), '^.*\s', ''), 1)) || '.'
              END,
             'service_name', a.service_name,
             'appointment_type', a.appointment_type,
             'date', a.date,
             'time_slot', a.time_slot::text,
             'status', a.status::text,
             'practitioner_name', (SELECT pr.display_name FROM public.practitioners pr WHERE pr.id = a.practitioner_id)
           ) AS j
      FROM public.appointments a
     WHERE a.doctor_id = _doctor_id
       AND right(regexp_replace(a.patient_phone, '\D', '', 'g'), 10) = v_digits
     ORDER BY rn
     LIMIT 5
  ) x;

  IF jsonb_array_length(v_list) = 0 THEN
    PERFORM public.token_lookup_failed(_doctor_id, '#phone');
    RETURN jsonb_build_object('mode', 'none');
  END IF;
  RETURN jsonb_build_object('mode', 'list', 'appointments', v_list);
END;
$function$;

REVOKE ALL ON FUNCTION public.find_my_appointments(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_my_appointments(uuid, text, text) TO anon, authenticated;
