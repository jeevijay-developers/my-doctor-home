-- The attribution WHO asks for on https://list.essentialmeds.org/licencing, with the disclaimer it requires for an
-- adaptation (the list is reformatted and filtered here).
UPDATE public.kb_sources
   SET attribution = 'WHO electronic Essential Medicines List (eEML), World Health Organization, 2020. https://list.essentialmeds.org/ (beta version 1.0). Licence: CC BY 3.0 IGO. This is an adaptation of an original work by World Health Organization (WHO). Views and opinions expressed in the adaptation are the sole responsibility of Doctylia and are not endorsed by WHO.'
 WHERE code = 'who_eeml';
