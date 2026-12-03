-- Pro plan: raise the standard monthly appointment limit from 100 to 300.
-- platform_settings.basic_appointment_cap is the single source read by
-- doctor_monthly_appointment_limit() (booking trigger), get_appointment_cap_usage()
-- (usage meter) and the plan cards. Custom plans with their own explicit limit
-- (doctor_custom_plans.monthly_appointments_limit) are not touched.
INSERT INTO public.platform_settings (key, value)
VALUES ('basic_appointment_cap', '300'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
