-- Allergy matching fixes for check_prescription_safety(). Only the comparison helpers of
-- 20261224224300_erx_rules_allergy.sql are replaced (same signatures, IMMUTABLE, still internal); the check itself is
-- unchanged.
-- 1. '<stem>ic acid' and '<stem>ate' are one ingredient (clavulanic acid = clavulanate, valproic acid = valproate,
--    fusidic acid = fusidate; mefenamic stays mefenamic): '<stem>ate' is read as '<stem>ic' when the stem has at
--    least 5 letters ('folate' is left alone). Done in the
--    word comparison, so the keys themselves (and erx_ingredient_key's browser twin) do not change.
-- 2. A salt word is not stripped when what would be left of that ingredient is only chemical prefix words (acyl and
--    alkyl words such as benzyl, benzoyl, isopropyl, dimethyl, glyceryl, cetyl, acetyl, propylene): 'benzyl benzoate'
--    must not become 'benzyl', which sits inside 'benzyl penicillin', and 'benzoyl peroxide' must not become 'benzoyl',
--    which sits inside 'benzoyl metronidazole'. Nor when fewer than 4 letters would be left. The words are listed one
--    by one, not by an '-yl' ending, because real drugs end that way too ('fentanyl citrate' must become 'fentanyl').
-- 3. A combination written without '+' ('amoxicillin clavulanic acid') still meets a line listing both with '+':
--    each ingredient of the line is looked for as whole words inside it, now including the acid/-ate forms.
-- Check: supabase/tests/erx/18_allergy_matching.sql (and 11_allergy.sql, 12_rules_clinical.sql).
SET LOCAL lock_timeout = '5s';

-- _part is _whole, or stands in it as whole words ('amoxicillin' in 'amoxicillin trihydrate', never in 'xamoxicillin').
-- One or two letters only count when equal: an allergy typed as 'NA' must not match a name that has that word.
-- A word '<stem>ate' (stem of 5+ letters) is read as '<stem>ic', so 'clavulanic acid' holds 'clavulanate'. Only that
-- way round: 'aspartate' becomes 'aspartic', never 'aspart' (an insulin).
CREATE OR REPLACE FUNCTION public.erx_words_within(_part text, _whole text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT p = w OR (char_length(p) > 2 AND strpos(' ' || w || ' ', ' ' || p || ' ') > 0)
    FROM (SELECT regexp_replace(_part, '(?<![a-z0-9])([a-z]{5,})ate(?![a-z0-9])', '\1ic', 'g') AS p,
                 regexp_replace(_whole, '(?<![a-z0-9])([a-z]{5,})ate(?![a-z0-9])', '\1ic', 'g') AS w) AS n
$$;

-- The key without the words that do not say which drug it is, so that 'diclofenac sodium' meets 'diclofenac potassium'
-- and 'penicillin allergy' meets 'penicillin v'. Only for the allergy checks: erx_ingredient_key() and its browser twin
-- keep these words. An ingredient made only of such words stays as it is ('potassium chloride'), and so does one whose
-- salt would leave only a chemical prefix word or fewer than 4 letters ('benzyl benzoate', 'ethyl chloride').
CREATE OR REPLACE FUNCTION public.erx_allergy_key(_key text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT COALESCE(string_agg(COALESCE(salt.k, plain.k), ' + ' ORDER BY part.ord), '')
    FROM unnest(string_to_array(_key, ' + ')) WITH ORDINALITY AS part(p, ord),
         -- First how the allergy, the route or the form is described. It goes before the salts, or 'sodium chloride eye'
         -- would be left as 'eye' and match every eye drop.
         LATERAL (SELECT COALESCE(string_agg(w.word, ' ' ORDER BY w.ord), part.p) AS k
                    FROM unnest(string_to_array(part.p, ' ')) WITH ORDINALITY AS w(word, ord)
                   WHERE w.word <> ALL (ARRAY[
                     'allergy', 'allergies', 'allergic', 'reaction', 'reactions', 'hypersensitivity', 'hypersensitive',
                     'sensitivity', 'sensitive', 'intolerance', 'intolerant', 'to', 'of', 'for', 'in', 'the', 'history',
                     'known', 'suspected', 'severe', 'mild', 'moderate', 'group', 'class', 'family', 'drug', 'drugs',
                     'medicine', 'medicines', 'medication', 'medications', 'antibiotic', 'antibiotics',
                     'eye', 'ear', 'nasal', 'nose', 'oral', 'mouth', 'topical', 'ophthalmic', 'otic', 'vaginal', 'rectal',
                     'iv', 'im', 'infusion', 'vial', 'ampoule', 'liquid', 'elixir', 'granules', 'lozenge', 'lozenges',
                     'inhaler', 'respules', 'patch', 'enema', 'suppository', 'wash', 'mouthwash', 'gargle', 'paste', 'foam',
                     'sterile', 'compound', 'chewable', 'dispersible', 'effervescent', 'coated', 'film', 'enteric',
                     'extended', 'sustained', 'prolonged', 'controlled', 'modified', 'delayed', 'release',
                     'paediatric', 'pediatric', 'junior', 'kid', 'kids', 'adult', 'forte', 'ds', 'dt', 'od',
                     'sr', 'xr', 'er', 'cr', 'mr', 'xl', 'ip', 'bp', 'usp'])) AS plain,
         -- Then the salt.
         LATERAL (SELECT string_agg(w.word, ' ' ORDER BY w.ord) AS k
                    FROM unnest(string_to_array(plain.k, ' ')) WITH ORDINALITY AS w(word, ord)
                   WHERE w.word <> ALL (ARRAY[
                     'sodium', 'disodium', 'na', 'potassium', 'calcium', 'magnesium', 'zinc', 'hydrogen', 'dihydrogen',
                     'hydrochloride', 'dihydrochloride', 'hcl', 'hydrobromide', 'hbr', 'chloride', 'bromide', 'iodide',
                     'sulfate', 'sulphate', 'bisulfate', 'bisulphate', 'phosphate', 'nitrate', 'carbonate', 'bicarbonate',
                     'hydroxide', 'oxide', 'peroxide', 'acetate', 'citrate', 'lactate', 'gluconate', 'maleate', 'fumarate',
                     'succinate', 'tartrate', 'bitartrate', 'mesylate', 'mesilate', 'besylate', 'besilate', 'tosylate',
                     'benzoate', 'propionate', 'dipropionate', 'valerate', 'furoate', 'pamoate', 'embonate',
                     'axetil', 'proxetil', 'medoxomil', 'acid', 'monobasic', 'dibasic', 'tribasic',
                     'anhydrous', 'hydrate', 'hemihydrate', 'monohydrate', 'dihydrate', 'trihydrate'])) AS stripped,
         -- What is left must still name a drug, or the ingredient is kept as written.
         LATERAL (SELECT CASE
                           WHEN stripped.k IS NULL OR char_length(stripped.k) < 4
                             OR string_to_array(stripped.k, ' ') <@ ARRAY[
                                  'benzyl', 'benzoyl', 'methyl', 'dimethyl', 'trimethyl', 'ethyl', 'diethyl',
                                  'ethylhexyl', 'propyl', 'isopropyl', 'butyl', 'isobutyl', 'dibutyl', 'phenyl',
                                  'acetyl', 'glyceryl', 'cetyl', 'stearyl', 'cetostearyl', 'lauryl', 'octyl', 'allyl',
                                  'vinyl', 'ethylene', 'polyethylene', 'propylene', 'hydroxy', 'amino', 'chloro',
                                  'fluoro']::text[]
                           THEN NULL ELSE stripped.k END AS k) AS salt
$$;

-- CREATE OR REPLACE keeps the grants; stated again so the helpers stay internal whatever ran before.
REVOKE ALL ON FUNCTION public.erx_words_within(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.erx_allergy_key(text) FROM PUBLIC, anon, authenticated;
