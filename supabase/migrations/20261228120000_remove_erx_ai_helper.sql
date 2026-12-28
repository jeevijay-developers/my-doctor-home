-- Removes the retired AI instruction helper (edge function erx-ai-assist). Apply only AFTER the front end
-- without the clinic switch is live; the old switch calls set_erx_ai_clinic / reads erx_ai_clinic_settings.
DROP TRIGGER IF EXISTS trg_audit_erx_ai_setting ON public.platform_settings;
DROP FUNCTION IF EXISTS public.audit_erx_ai_setting();
DROP FUNCTION IF EXISTS public.set_erx_ai_platform(boolean);
DROP FUNCTION IF EXISTS public.set_erx_ai_clinic(boolean);
DROP FUNCTION IF EXISTS public.clinic_erx_ai_enabled(uuid);
DROP TABLE IF EXISTS public.erx_ai_clinic_settings;
DELETE FROM public.platform_settings WHERE key = 'erx_ai_enabled';
