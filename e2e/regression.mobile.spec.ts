// Mobile (Pixel 7) regression for smart e-prescribing: the prescriptions page, the New Prescription form with the
// dose editor and the safety panel open, and the public /rx-verify page. Checks no sideways page overflow and that the
// main buttons are visible and tappable. Run: npx playwright test e2e/regression.mobile.spec.ts --project=mobile
import fs from "node:fs";
import { test, expect, type Page, type Locator } from "@playwright/test";
import { CLINIC_ID, addAllergy, createPatient, ownerApi, uniq, watchErrors } from "./helpers";

test.setTimeout(180_000);
const LONG = { timeout: 45_000 };
const EVIDENCE = "test-results/regression-evidence";
fs.mkdirSync(EVIDENCE, { recursive: true });
const todayIST = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

function errorGuard(page: Page) {
  const w = watchErrors(page);
  return async () => {
    const list = w.list().filter((e) => !/DialogContent.*requires a .?DialogTitle/i.test(e));
    if (list.length) test.info().annotations.push({ type: "console-errors", description: list.join("\n").slice(0, 2000) });
    expect(list.filter((e) => e.startsWith("pageerror")), "uncaught page errors").toEqual([]);
  };
}

async function noSidewaysOverflow(page: Page, where: string) {
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  expect(m.sw, `${where}: page scrollWidth ${m.sw} > innerWidth ${m.iw}`).toBeLessThanOrEqual(m.iw + 1);
}

/** Visible, inside the viewport horizontally, at least 24px tall, and nothing else on top of its centre. */
async function tappable(loc: Locator, label: string) {
  await loc.scrollIntoViewIfNeeded();
  await expect(loc, label).toBeVisible();
  await expect(loc, label).toBeEnabled();
  const box = await loc.boundingBox();
  const vw = loc.page().viewportSize()!.width;
  expect(box, label).not.toBeNull();
  expect(box!.x, `${label} left edge`).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width, `${label} right edge`).toBeLessThanOrEqual(vw + 1);
  expect(box!.height, `${label} height`).toBeGreaterThanOrEqual(24);
  await loc.click({ trial: true });
}

async function patientWithAmoxAllergy() {
  try {
    const p = await createPatient({ name: `Mob Safety ${uniq()}` });
    await addAllergy(p.id, { name: "Amoxicillin", severity: "severe" });
    return p;
  } catch (e) {
    if (!/PATIENT_RATE_LIMIT|PATIENT_TOTAL_LIMIT/.test(String(e))) throw e;
    test.info().annotations.push({ type: "reused-patient", description: "patient add limit reached; reusing an existing patient" });
    const api = await ownerApi();
    const { data } = await api.from("patient_allergies").select("patients!inner(id, name, phone)")
      .eq("doctor_id", CLINIC_ID).eq("is_active", true).eq("allergy_type", "drug").eq("severity", "severe")
      .ilike("allergy_name", "amoxicillin").limit(1);
    const row = (data ?? [])[0] as unknown as { patients: { id: string; name: string; phone: string } } | undefined;
    if (!row) throw e;
    return row.patients;
  }
}

test("M1. prescriptions page on a phone", async ({ page }) => {
  const check = errorGuard(page);
  await page.goto("/admin/prescriptions");
  await expect(page.getByRole("heading", { name: "Prescriptions", level: 1 })).toBeVisible(LONG);
  await expect(page.getByRole("button", { name: "New Prescription" })).toBeEnabled(LONG);
  await page.waitForTimeout(2000);
  await noSidewaysOverflow(page, "prescriptions page");
  await tappable(page.getByRole("button", { name: "New Prescription" }), "New Prescription");
  await tappable(page.getByRole("link", { name: /Insights/ }), "Insights");
  await tappable(page.getByRole("button", { name: "Templates" }), "Templates");
  await page.screenshot({ path: `${EVIDENCE}/mobile-rx-page.png`, fullPage: true });
  await check();
});

test("M2. New Prescription form: dose editor and safety panel on a phone", async ({ page }) => {
  const check = errorGuard(page);
  const p = await patientWithAmoxAllergy();
  await page.goto(`/admin/prescriptions?new=1&patient=${p.id}`);
  const dlg = page.getByRole("dialog", { name: "Add Prescription" });
  await expect(dlg).toBeVisible(LONG);
  await expect(dlg.getByRole("combobox", { name: /^Patient: / })).toBeVisible(LONG);
  await noSidewaysOverflow(page, "new prescription form");

  const boxes = dlg.getByPlaceholder("e.g. Paracetamol");
  if ((await boxes.count()) === 0) await dlg.getByRole("button", { name: "Add Medicine" }).click();
  await boxes.last().fill("Amoxicillin");
  const strength = dlg.getByPlaceholder("e.g. 500 mg").last();
  await strength.click();
  await strength.fill("500 mg");
  await tappable(dlg.getByRole("button", { name: "Dose BD" }).last(), "Dose BD");
  await dlg.getByRole("button", { name: "Dose BD" }).last().click();
  await dlg.getByRole("button", { name: "5 days", exact: true }).last().click();
  await dlg.getByRole("button", { name: "After Food" }).last().click();

  // Dose editor open
  await tappable(dlg.getByRole("button", { name: "Advanced dose" }).last(), "Advanced dose");
  await dlg.getByRole("button", { name: "Advanced dose" }).last().click();
  const kinds = dlg.getByRole("group", { name: "Dose kind" }).last();
  await expect(kinds).toBeVisible();
  for (const k of ["Every N hours", "When needed (SOS)", "One time (stat)"]) {
    await tappable(kinds.getByRole("button", { name: k }), `dose kind ${k}`);
  }
  await kinds.getByRole("button", { name: "Every N hours" }).click();
  await dlg.getByLabel("Every how many hours").last().fill("8");
  await dlg.getByLabel("Amount per dose").last().fill("1");
  await expect(dlg.getByText(/^Reads as:/).last()).toContainText("Every 8 hours");
  await noSidewaysOverflow(page, "dose editor open");
  const dlgBox = await dlg.boundingBox();
  const vw = page.viewportSize()!.width;
  expect(dlgBox!.x + dlgBox!.width, "dialog fits the screen").toBeLessThanOrEqual(vw + 1);
  const inner = await dlg.evaluate((el) => {
    // any element in the dialog wider than the dialog itself (content cut off sideways)
    const r = el.getBoundingClientRect();
    const out: string[] = [];
    el.querySelectorAll<HTMLElement>("*").forEach((n) => {
      const b = n.getBoundingClientRect();
      if (b.width > 0 && b.right > r.right + 2 && getComputedStyle(n).visibility !== "hidden") out.push(`${n.tagName}.${(n.className || "").toString().slice(0, 40)} right=${Math.round(b.right)}`);
    });
    return { dialogRight: Math.round(r.right), overflowing: out.slice(0, 8), count: out.length };
  });
  test.info().annotations.push({ type: "dialog-overflow", description: JSON.stringify(inner) });
  await dlg.screenshot({ path: `${EVIDENCE}/mobile-dose-editor.png` });
  await page.screenshot({ path: `${EVIDENCE}/mobile-dose-editor-page.png` });
  expect(inner.count, `elements sticking out of the dialog: ${JSON.stringify(inner.overflowing)}`).toBe(0);

  await dlg.getByRole("button", { name: "Save Medicine", exact: true }).last().click();
  const panel = dlg.getByRole("region", { name: "Safety checks" });
  await expect(panel).toBeVisible(LONG);
  await expect(panel).not.toContainText("Checking allergies and clinical rules", LONG);
  await expect(panel.getByRole("list", { name: "Serious" })).toContainText(/amoxicillin/i, LONG);
  await panel.scrollIntoViewIfNeeded();
  const reason = panel.getByRole("textbox", { name: /Reason to continue/ });
  await tappable(reason, "Reason to continue");
  await reason.fill("Tolerated before, mobile check");
  await noSidewaysOverflow(page, "safety panel");
  await panel.screenshot({ path: `${EVIDENCE}/mobile-safety-panel.png` });
  await tappable(dlg.getByRole("button", { name: "Save Prescription" }), "Save Prescription");
  await check();
});

test("M3. public /rx-verify page on a phone", async ({ browser }) => {
  const api = await ownerApi();
  const { data: rx, error } = await api.from("prescriptions").insert({
    doctor_id: CLINIC_ID, patient_id: null, patient_name: `Mob Verify ${uniq()}`, date: todayIST(), patient_age: 30,
    diagnosis: "Mobile verify check", medicines: [{ name: "Old Med", strength: "500 mg", morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after" }],
  }).select("id").single();
  expect(error).toBeNull();
  const { error: e2 } = await api.rpc("issue_prescription", { _id: (rx as { id: string }).id });
  expect(e2).toBeNull();
  const { data: row } = await api.from("prescriptions").select("verify_code").eq("id", (rx as { id: string }).id).single();
  const code = (row as { verify_code: string | null }).verify_code;
  expect(code).toBeTruthy();

  const ctx = await browser.newContext({ ...test.info().project.use, storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  const check = errorGuard(page);
  await page.goto(`/rx-verify/${code}`);
  await expect(page.getByRole("heading", { name: "This prescription is genuine" })).toBeVisible(LONG);
  for (const label of ["Doctor", "Registration number", "Clinic", "Issued on"]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }
  await noSidewaysOverflow(page, "rx-verify");
  const links = page.getByRole("link").filter({ visible: true });
  const n = await links.count();
  for (let i = 0; i < Math.min(n, 4); i++) {
    const box = await links.nth(i).boundingBox();
    if (box) expect(box.x + box.width, "link inside screen").toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  }
  await page.screenshot({ path: `${EVIDENCE}/mobile-rx-verify.png`, fullPage: true });
  await check();
  await ctx.close();
});
