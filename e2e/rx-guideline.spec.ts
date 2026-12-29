// Guideline suggestions on the New prescription page: the test clinic is made a pilot, obviously fake approved rows
// are added for one fake diagnosis, and everything added here is removed afterwards (an existing pilot is restored). The platform switch is not touched.
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { createPatient, uniq, watchErrors, CLINIC_ID } from "./helpers";

test.setTimeout(150_000);
const LONG = { timeout: 45_000 };
const TAG = `Zzkbe2e${Date.now().toString(36)}`;
const SOURCE = "zzkb_e2e";
// Holds what the clinic had before the run, so the run puts it back instead of deleting a real pilot.
const SAVED = `public.zz_kb_e2e_saved_${TAG.toLowerCase()}`;

function sql(statements: string) {
  const file = path.join(os.tmpdir(), `kb-e2e-${uniq()}.sql`);
  fs.writeFileSync(file, statements);
  execSync(`npx supabase db query --linked -f "${file}"`, { stdio: "pipe" });
}

test.beforeAll(() => {
  sql(`
    CREATE TABLE ${SAVED} AS SELECT * FROM public.doctor_feature_overrides
      WHERE doctor_id = '${CLINIC_ID}' AND feature_key = 'erx_kb';
    ALTER TABLE ${SAVED} ENABLE ROW LEVEL SECURITY;
    INSERT INTO public.kb_sources (code, title, publisher, licence, attribution, commercial_use_ok)
    VALUES ('${SOURCE}', 'Zzkb test list', 'test', 'none', 'Zzkb test attribution.', true) ON CONFLICT (code) DO NOTHING;
    INSERT INTO public.doctor_feature_overrides (doctor_id, feature_key, enabled, granted_by)
    VALUES ('${CLINIC_ID}', 'erx_kb', true, '${CLINIC_ID}') ON CONFLICT (doctor_id, feature_key) DO UPDATE SET enabled = true, expires_at = NULL;
    DELETE FROM public.erx_clinic_prefs WHERE doctor_id = '${CLINIC_ID}';
    WITH c AS (INSERT INTO public.kb_conditions (source, source_code, label) VALUES ('${SOURCE}', '${TAG}', '${TAG}itis') RETURNING id),
    t AS (INSERT INTO public.kb_condition_terms (condition_id, term, term_key, lang, origin, enabled, reviewed_by, reviewed_on)
          SELECT id, '${TAG}itis', '', 'en', 'source', true, 'e2e', current_date FROM c)
    INSERT INTO public.kb_recommendations (source, source_ref, release, condition_id, medicine, generic_key, origin, reviewer_schedule, enabled, reviewed_by, reviewed_on)
    SELECT '${SOURCE}', '${TAG}', 'e2e', id, '${TAG}cillin', '', 'import', 'none', true, 'e2e', current_date FROM c;
  `);
});

test.afterAll(() => {
  sql(`
    DELETE FROM public.kb_recommendations WHERE source = '${SOURCE}';
    DELETE FROM public.kb_conditions WHERE source = '${SOURCE}';
    DELETE FROM public.kb_sources WHERE code = '${SOURCE}';
    DELETE FROM public.doctor_feature_overrides WHERE doctor_id = '${CLINIC_ID}' AND feature_key = 'erx_kb';
    INSERT INTO public.doctor_feature_overrides SELECT * FROM ${SAVED};
    DROP TABLE ${SAVED};
  `);
});

test("a guideline chip is labelled, credited and adds the generic name only", async ({ page }) => {
  const errs = watchErrors(page);
  const p = await createPatient({ name: `E2E Guideline ${uniq()}` });
  await page.goto(`/admin/prescriptions/new?patient=${p.id}`);
  const main = page.getByRole("main");
  await expect(main.getByRole("combobox", { name: /^Patient: / })).toBeVisible(LONG);
  await main.getByLabel(/diagnosis/i).first().fill(`${TAG}itis`);

  const row = main.getByRole("region", { name: "Guideline suggestions" });
  await expect(row).toBeVisible(LONG);
  await expect(row).toContainText("aid only");
  await expect(row).toContainText("Zzkb test attribution.");
  await expect(row).toContainText("not recorded");
  await row.getByRole("button", { name: "Hide" }).click();
  await main.getByRole("button", { name: "Show guideline suggestions" }).click();
  await row.getByRole("button", { name: `Add ${TAG}cillin from guideline` }).click();
  await expect(main.getByText(`${TAG}cillin`).first()).toBeVisible();
  const strengths = main.getByPlaceholder("e.g. 500 mg");
  if (await strengths.count()) await expect(strengths.last()).toHaveValue("");

  // Used, so it is no longer offered.
  await expect(row).toHaveCount(0, LONG);
  expect(errs.list().filter((e) => e.startsWith("pageerror"))).toEqual([]);
});
