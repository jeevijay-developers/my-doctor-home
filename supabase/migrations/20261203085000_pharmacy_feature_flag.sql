-- Pharmacy module (Modules 1-7 of the pharmacy plan) as a Pro+ feature flag.
-- Open question from the design spec (Pro-and-Premium vs Premium-only) is
-- resolved here as Pro+: the cheaper default to loosen or tighten later via
-- doctor_feature_overrides.
INSERT INTO public.features (key, label, description, default_min_tier, sort_order) VALUES
  ('pharmacy', 'Pharmacy Management', 'Drug catalog, batch/expiry inventory, purchase orders, and dispensing tied to prescriptions.', 'pro', 6)
ON CONFLICT (key) DO NOTHING;
