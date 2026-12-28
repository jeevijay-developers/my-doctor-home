// Regression around smart e-prescribing (erx): feature gating on a FREE clinic, old-shape prescriptions,
// prescription templates, other admin pages and dark mode on the erx clinic.
// Run: npx playwright test e2e/regression.spec.ts --project=desktop --workers=2
// The free clinic session lives in e2e/.auth/free-session.json (account +919990002002, created once with mock-otp-login).
import fs from "node:fs";
import { test, expect, type Page, type Locator } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { CLINIC_ID, addAllergy, createPatient, ownerApi, testPhone, uniq, watchErrors } from "./helpers";

test.setTimeout(180_000);
const LONG = { timeout: 45_000 };
const EVIDENCE = "test-results/regression-evidence";
fs.mkdirSync(EVIDENCE, { recursive: true });

const todayIST = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** Fails on uncaught page errors; console errors (minus the known DialogTitle warning) go into annotations. */
function errorGuard(page: Page) {
  const w = watchErrors(page);
  return async () => {
    const list = w.list().filter((e) => !/DialogContent.*requires a .?DialogTitle/i.test(e));
    if (list.length) test.info().annotations.push({ type: "console-errors", description: list.join("\n").slice(0, 2000) });
    expect(list.filter((e) => e.startsWith("pageerror")), "uncaught page errors").toEqual([]);
  };
}

function freeUserId(): string {
  return JSON.parse(fs.readFileSync("e2e/.auth/free-session.json", "utf8")).user.id;
}

function freeApi(): SupabaseClient {
  const env: Record<string, string> = {};
  for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/);
    if (m) env[m[1]] = m[2];
  }
  const s = JSON.parse(fs.readFileSync("e2e/.auth/free-session.json", "utf8"));
  return createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${s.access_token}` } },
  });
}

async function addMedicine(dlg: Locator, name: string, strength: string) {
  const boxes = dlg.getByPlaceholder("e.g. Paracetamol");
  if ((await boxes.count()) === 0 || (await boxes.last().inputValue()) !== "") {
    await dlg.getByRole("button", { name: "Add Medicine" }).click();
  }
  await dlg.getByPlaceholder("e.g. Paracetamol").last().fill(name);
  const strengthBox = dlg.getByPlaceholder("e.g. 500 mg").last();
  await strengthBox.click();
  await strengthBox.fill(strength);
  await dlg.getByRole("button", { name: "Dose BD" }).last().click();
  await dlg.getByRole("button", { name: "5 days", exact: true }).last().click();
  await dlg.getByRole("button", { name: "After Food" }).last().click();
  await dlg.getByRole("button", { name: "Save Medicine", exact: true }).last().click();
}

async function openRx(page: Page, patientId: string): Promise<Locator> {
  await page.goto(`/admin/prescriptions/new?patient=${patientId}`);
  const dlg = page.getByRole("main");
  await expect(dlg).toBeVisible(LONG);
  await expect(dlg.getByRole("combobox", { name: /^Patient: / })).toBeVisible(LONG);
  return dlg;
}

/** A fresh patient; when the clinic hit its hourly add limit (shared by every spec), reuse an existing one. */
async function patientFor(name: string, withAmoxAllergy = false): Promise<{ id: string; name: string; phone: string }> {
  try {
    const p = await createPatient({ name });
    if (withAmoxAllergy) await addAllergy(p.id, { name: "Amoxicillin", severity: "severe" });
    return p;
  } catch (e) {
    if (!/PATIENT_RATE_LIMIT|PATIENT_TOTAL_LIMIT/.test(String(e))) throw e;
    const api = await ownerApi();
    test.info().annotations.push({ type: "reused-patient", description: "patient add limit reached; reusing an existing patient" });
    if (withAmoxAllergy) {
      const { data } = await api.from("patient_allergies").select("patient_id, patients!inner(id, name, phone)")
        .eq("doctor_id", CLINIC_ID).eq("is_active", true).eq("allergy_type", "drug").eq("severity", "severe")
        .ilike("allergy_name", "amoxicillin").limit(1);
      const row = (data ?? [])[0] as unknown as { patients: { id: string; name: string; phone: string } } | undefined;
      if (!row) throw e;
      return row.patients;
    }
    const { data } = await api.from("patients").select("id, name, phone").eq("doctor_id", CLINIC_ID)
      .order("created_at", { ascending: false }).limit(1);
    if (!data?.[0]) throw e;
    return data[0] as { id: string; name: string; phone: string };
  }
}

/** Opens the detail sheet of `patientName`'s prescription from the list. */
async function openSheet(page: Page, patientName: string) {
  await page.goto("/admin/prescriptions");
  await page.getByPlaceholder("Search by patient or diagnosis...").first().fill(patientName);
  await page.getByLabel(`View prescription for ${patientName}`).filter({ visible: true }).first().click(LONG);
  const sheet = page.getByRole("dialog").filter({ hasText: patientName }).first();
  await expect(sheet).toBeVisible();
  return sheet;
}

// ---------------------------------------------------------------------------------------------------------------
test.describe("1. gating: FREE clinic sees the old prescription form", () => {
  test.use({ storageState: "e2e/.auth/free.json" });

  test("1a. a FREE-tier clinic is not entitled to smart prescribing (clinic_erx_enabled)", async () => {
    const api = freeApi();
    const { data: prof } = await api.from("profiles").select("plan_tier, plan_status, plan_end").eq("id", freeUserId()).single();
    test.info().annotations.push({ type: "free-profile", description: JSON.stringify(prof) });
    expect(prof?.plan_tier).toBe("free");
    const { data: on } = await api.rpc("clinic_erx_enabled", { _doctor_id: freeUserId() });
    expect(on, `clinic_erx_enabled for a free-tier clinic (${JSON.stringify(prof)})`).toBe(false);
  });

  test("1b. erx off (forced in the browser): old form, save works, no Insights / AI switch", async ({ page }) => {
    const check = errorGuard(page);
    // The free test account is entitled by the server (see 1a), so the switch is forced off for the browser only.
    await page.route("**/rest/v1/rpc/clinic_erx_enabled", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "false" }));
    const api = freeApi();
    const { data: prof } = await api.from("profiles").select("id, plan_tier").eq("id", freeUserId()).single();
    const { data: pat, error } = await api.from("patients").insert({
      doctor_id: prof!.id, name: `Free Pat ${uniq()}`, age: 40, gender: "male", phone: testPhone(),
    }).select("id, name").single();
    expect(error).toBeNull();

    await page.goto("/admin/prescriptions");
    await expect(page.getByRole("link", { name: "New Prescription" })).toBeEnabled(LONG);
    await expect(page.getByRole("button", { name: "Templates" })).toBeVisible();
    await page.waitForTimeout(2500); // let the erx access check settle
    await expect(page.getByRole("link", { name: /Insights/ })).toHaveCount(0);
    await expect(page.getByText("AI helper for patient instructions")).toHaveCount(0);
    await page.screenshot({ path: `${EVIDENCE}/free-rx-page.png`, fullPage: true });

    await page.getByRole("link", { name: "New Prescription" }).click();
    const dlg = page.getByRole("main");
    await expect(dlg).toBeVisible();
    await dlg.getByRole("combobox", { name: /^Patient/ }).click();
    await page.getByRole("combobox", { name: "Search patients" }).or(page.getByLabel("Search patients")).first().fill(pat!.name);
    await page.getByRole("option", { name: new RegExp(`^${pat!.name}`) }).first().click(LONG);
    await page.waitForTimeout(1500);
    await expect(dlg.getByRole("combobox", { name: "Consultation type" })).toHaveCount(0);
    await expect(dlg.getByRole("button", { name: "Advanced dose" })).toHaveCount(0);
    await expect(dlg.getByRole("region", { name: "Quick add" })).toHaveCount(0);
    await expect(dlg.getByText("Favourites")).toHaveCount(0);
    await addMedicine(dlg, "Amoxicillin", "500 mg");
    await page.waitForTimeout(1500);
    await expect(dlg.getByRole("region", { name: "Safety checks" })).toHaveCount(0);
    await expect(dlg.getByRole("button", { name: "Advanced dose" })).toHaveCount(0);
    await page.screenshot({ path: `${EVIDENCE}/free-rx-form.png`, fullPage: true });

    await dlg.getByRole("button", { name: "Save Prescription" }).click();
    await expect(page.getByText("Prescription added")).toBeVisible(LONG);
    await expect(page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Download PDF" }) })).toBeVisible(LONG);
    const { data: rows } = await api.from("prescriptions").select("medicines, issued_at").eq("patient_id", pat!.id);
    expect(rows?.length).toBe(1);
    const m = (rows![0].medicines as Record<string, unknown>[])[0];
    expect(m.name).toBe("Amoxicillin");
    expect(m.drug_id ?? null).toBeNull();
    await check();
  });
});

// ---------------------------------------------------------------------------------------------------------------
test.describe("2. regression on the erx clinic", () => {
  test("2a. old-shape prescription opens, previews and downloads as PDF", async ({ page }) => {
    const check = errorGuard(page);
    const p = { name: `Reg Old ${uniq()}` };
    const api = await ownerApi();
    const { error } = await api.from("prescriptions").insert({
      doctor_id: CLINIC_ID, patient_id: null, patient_name: p.name, patient_age: 50, date: todayIST(), diagnosis: "Old shape check",
      medicines: [{ name: "Old Med", strength: "500 mg", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after" }],
    });
    expect(error).toBeNull();
    const sheet = await openSheet(page, p.name);
    await expect(sheet).toContainText("Old Med");
    await sheet.getByRole("button", { name: "View", exact: true }).click();
    const slip = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Download PDF" }) });
    await expect(slip).toBeVisible();
    await expect(slip).toContainText("Old Med");
    await expect(slip).toContainText("500 mg");
    await expect(slip).toContainText("1. Old Med — 500 mg");
    await expect(slip).toContainText(/Morning, Evening\/Night\s*·\s*5 days\s*·\s*After Food/);
    await slip.screenshot({ path: `${EVIDENCE}/old-shape-slip.png` });
    const dl = page.waitForEvent("download", { timeout: 45_000 });
    await slip.getByRole("button", { name: "Download PDF" }).click();
    const file = await dl;
    expect(file.suggestedFilename()).toMatch(/\.pdf$/i);
    await check();
  });

  test("2b. templates: create one with a custom text field, use it, slip shows the field", async ({ page }) => {
    const check = errorGuard(page);
    const api = await ownerApi();
    const tplName = `Reg Tpl ${uniq()}`;
    const fieldName = `OPD No ${uniq()}`;
    const answer = `OPD-${uniq()}`;
    const p = await patientFor(`Reg Tpl Pat ${uniq()}`);
    try {
      await page.goto("/admin/prescriptions");
      await page.getByRole("button", { name: "Templates" }).click(LONG);
      const tdlg = page.getByRole("dialog", { name: "Prescription templates" });
      await expect(tdlg).toBeVisible();
      await tdlg.getByRole("button", { name: /^General/ }).click();
      const edlg = page.getByRole("dialog", { name: "New template" });
      await expect(edlg).toBeVisible();
      await edlg.getByLabel("Template name").fill(tplName);
      // Not the default: other specs share this clinic.
      const def = edlg.getByRole("checkbox", { name: "Use as the default for new prescriptions" });
      if ((await def.getAttribute("aria-checked")) === "true" || (await def.getAttribute("data-state")) === "checked") await def.click();
      await edlg.getByRole("button", { name: "Add field", exact: true }).click();
      await edlg.getByLabel("Field name").last().fill(fieldName);
      await edlg.getByRole("button", { name: "Save template" }).click();
      await expect(page.getByText(/Template saved/)).toBeVisible(LONG);
      await expect(page.getByRole("dialog", { name: "Prescription templates" })).toContainText(tplName);
      await page.keyboard.press("Escape");

      const dlg = await openRx(page, p.id);
      await dlg.getByRole("combobox", { name: "Template" }).click();
      await page.getByRole("option", { name: tplName }).click();
      await expect(dlg.getByText(`Using "${tplName}"`)).toBeVisible();
      await dlg.getByLabel(fieldName).fill(answer);
      await addMedicine(dlg, `Tplmed ${uniq()}`, "10 mg");
      await dlg.getByRole("button", { name: "Save Prescription" }).click();
      await expect(page.getByText("Prescription added")).toBeVisible(LONG);
      await expect(dlg).toBeHidden();
      const slip = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Download PDF" }) });
      await expect(slip).toBeVisible(LONG);
      await expect(slip).toContainText(fieldName);
      await expect(slip).toContainText(answer);
      await slip.screenshot({ path: `${EVIDENCE}/template-slip.png` });
      const { data } = await api.from("prescriptions").select("extra, template_id").eq("patient_id", p.id)
        .order("created_at", { ascending: false }).limit(1).single();
      expect(data?.template_id).toBeTruthy();
      expect(Object.values((data?.extra ?? {}) as Record<string, unknown>)).toContain(answer);
    } finally {
      await api.from("prescription_templates").delete().eq("doctor_id", CLINIC_ID).eq("name", tplName);
    }
    await check();
  });

  test("2c. live queue, appointments and pharmacy pages load", async ({ page }) => {
    const check = errorGuard(page);
    await page.goto("/admin/appointments");
    await expect(page.getByRole("heading", { name: "Appointments", level: 1 })).toBeVisible(LONG);
    await page.getByRole("button", { name: "Live queue" }).click();
    await expect(page.getByRole("heading", { name: /^Waiting \(/ })).toBeVisible(LONG);
    await page.screenshot({ path: `${EVIDENCE}/live-queue.png` });
    await page.getByRole("button", { name: "All appointments" }).click();
    await page.waitForTimeout(1500);
    await page.goto("/admin/pharmacy");
    await expect(page.getByRole("navigation", { name: "Pharmacy sections" })).toBeVisible(LONG);
    await page.waitForTimeout(2500);
    await expect(page.getByText(/Something went wrong/i)).toHaveCount(0);
    await page.screenshot({ path: `${EVIDENCE}/pharmacy.png` });
    await check();
  });

  test("2d. dark mode: New Prescription with a safety alert stays readable", async ({ page }) => {
    const check = errorGuard(page);
    const p = await patientFor(`Reg Dark ${uniq()}`, true);
    await page.goto("/admin/prescriptions");
    const toggle = page.getByRole("button", { name: /^Switch to (dark|light) mode$/ }).first();
    await expect(toggle).toBeVisible(LONG);
    if ((await toggle.getAttribute("aria-label")) === "Switch to dark mode") await toggle.click();
    await expect(page.getByRole("button", { name: "Switch to light mode" }).first()).toBeVisible();
    await expect(page.locator("html.dark, .dark").first()).toBeAttached();
    await expect(page.getByRole("link", { name: "New Prescription" })).toBeEnabled(LONG);
    await page.waitForTimeout(1000);
    await page.screenshot({ path: `${EVIDENCE}/dark-rx-page.png` });
    const dlg = await openRx(page, p.id);
    await expect(page.locator(".dark").first()).toBeAttached();
    await addMedicine(dlg, "Amoxicillin", "500 mg");
    const panel = dlg.getByRole("region", { name: "Safety checks" });
    await expect(panel).toBeVisible(LONG);
    await expect(panel).not.toContainText("Checking allergies and clinical rules", LONG);
    const serious = panel.getByRole("list", { name: "Serious" });
    await expect(serious).toContainText(/amoxicillin/i, LONG);
    await expect(dlg.getByLabel("Patient allergies and flags")).toContainText("Allergy: Amoxicillin (severe)");
    await expect(dlg.getByText("Write a reason for each serious safety alert to save.")).toBeVisible();
    await dlg.getByRole("button", { name: /Edit medicine 1|Amoxicillin/ }).first().click().catch(() => {});
    const adv = dlg.getByRole("button", { name: "Advanced dose" }).last();
    if (await adv.isVisible().catch(() => false)) await adv.click();
    await dlg.screenshot({ path: `${EVIDENCE}/dark-rx-form.png` });
    await panel.screenshot({ path: `${EVIDENCE}/dark-safety-panel.png` });
    // contrast smoke check: the serious alert text colour must differ clearly from its background
    const contrast = await serious.evaluate((el) => {
      const parse = (c: string) => { const n = (c.match(/[\d.]+/g) ?? []).map(Number); return [n[0], n[1], n[2], n[3] ?? 1]; };
      const lum = ([r, g, b]: number[]) => {
        const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const item = (el.querySelector("li") ?? el) as HTMLElement;
      // Composite the (possibly translucent) backgrounds from the first opaque ancestor down to the item.
      const layers: number[][] = [];
      let node: HTMLElement | null = item;
      while (node) { const c = parse(getComputedStyle(node).backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] >= 1) break; node = node.parentElement; }
      let base = [255, 255, 255];
      for (const c of layers.reverse()) base = base.map((v, i) => c[i] * c[3] + v * (1 - c[3]));
      const bg = `rgb(${base.map(Math.round).join(", ")})`;
      const fgc = getComputedStyle(item).color;
      const fg = fgc;
      const [l1, l2] = [lum(parse(fgc)), lum(base)].sort((x, y) => y - x);
      return { fg, bg, ratio: (l1 + 0.05) / (l2 + 0.05) };
    });
    test.info().annotations.push({ type: "dark-contrast", description: JSON.stringify(contrast) });
    expect(contrast.ratio, `serious alert contrast ${JSON.stringify(contrast)}`).toBeGreaterThanOrEqual(4.5);
    await check();
  });
});
