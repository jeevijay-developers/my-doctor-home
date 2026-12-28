// Smart e-prescribing lifecycle: issue (PDF), failed download, amend + history, public verify page,
// share link (/rx/:token), follow-ups due, insights and the AI instruction helper.
// Runs against the dev server + development database as the "Erx Test Clinic" owner.
import { test, expect, type Page, type Browser } from "@playwright/test";
import { CLINIC_ID, createPatient, ownerApi, uniq, watchErrors } from "./helpers";

const BASE = "http://localhost:8080";

/** yyyy-MM-dd in IST, shifted by `days`. */
function istDay(days = 0): string {
  const now = new Date(Date.now() + 5.5 * 3600_000 + days * 86400_000);
  return now.toISOString().slice(0, 10);
}

const med = (name: string, strength = "500 mg") => ({
  name, strength, morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after",
});

type RxOpts = { diagnosis?: string; date?: string; follow_up_date?: string | null; medicines?: unknown[]; phone?: string };

async function makeRx(opts: RxOpts = {}) {
  const patient = await createPatient(opts.phone ? { phone: opts.phone } : {});
  const api = await ownerApi();
  const diagnosis = opts.diagnosis ?? `E2E diagnosis ${uniq()}`;
  const medicines = opts.medicines ?? [med(`Zetamol${uniq()}`)];
  const { data, error } = await api.from("prescriptions").insert({
    doctor_id: CLINIC_ID,
    patient_id: patient.id,
    patient_name: patient.name,
    date: opts.date ?? istDay(0),
    diagnosis,
    medicines,
    patient_age: 35,
    ...(opts.follow_up_date ? { follow_up_date: opts.follow_up_date } : {}),
  }).select("id").single();
  if (error) throw new Error(`makeRx: ${error.message}`);
  return { id: (data as { id: string }).id, patient, diagnosis, medicines: medicines as { name: string }[] };
}

async function rxRow(id: string) {
  const api = await ownerApi();
  const { data, error } = await api.from("prescriptions").select("id, issued_at, verify_code, version, diagnosis").eq("id", id).single();
  if (error) throw new Error(`rxRow: ${error.message}`);
  return data as { id: string; issued_at: string | null; verify_code: string | null; version: number | null; diagnosis: string | null };
}

async function issueViaApi(id: string) {
  const api = await ownerApi();
  const { data, error } = await api.rpc("issue_prescription", { _id: id });
  if (error) throw new Error(`issue_prescription: ${error.message}`);
  return data as { issued?: boolean; verify_code?: string };
}

/** Opens the detail sheet of the prescription of `patientName` from the list. */
async function openSheet(page: Page, patientName: string) {
  await page.goto("/admin/prescriptions");
  await expect(page.getByRole("heading", { name: "Prescriptions", exact: false }).first()).toBeVisible();
  await page.getByPlaceholder("Search by patient or diagnosis...").first().fill(patientName);
  const row = page.getByLabel(`View prescription for ${patientName}`).filter({ visible: true }).first();
  await row.click();
  const sheet = page.getByRole("dialog").filter({ hasText: patientName }).first();
  await expect(sheet).toBeVisible();
  return sheet;
}

async function publicPage(browser: Browser) {
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  return { ctx, page };
}

// ---------------------------------------------------------------------------------------------------------------



test("1. Download PDF issues the prescription and prints the verify line", async ({ page }) => {
  const errs = watchErrors(page);
  const rx = await makeRx();
  const sheet = await openSheet(page, rx.patient.name);
  await sheet.getByRole("button", { name: "View", exact: true }).click();
  const slip = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Download PDF" }) });
  await expect(slip).toBeVisible();
  const dl = page.waitForEvent("download", { timeout: 30_000 });
  await slip.getByRole("button", { name: "Download PDF" }).click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/\.pdf$/i);

  await expect.poll(async () => (await rxRow(rx.id)).issued_at, { timeout: 15_000 }).not.toBeNull();
  const row = await rxRow(rx.id);
  expect(row.verify_code).toBeTruthy();
  await expect(slip.getByText(`Verify this prescription: ${BASE}/rx-verify/${row.verify_code}`).first()).toBeVisible();
  expect(errs.list().filter((e) => e.startsWith("pageerror"))).toEqual([]);
  test.info().annotations.push({ type: "console", description: JSON.stringify(errs.list()) });
});

test("2. A failed PDF download does not issue the prescription", async ({ page }) => {
  const errs = watchErrors(page);
  const rx = await makeRx();
  // The PDF step loads html2canvas on demand: refusing that module makes the download fail.
  let aborted = 0;
  await page.route(/html2canvas/, (route) => { aborted++; return route.abort(); });
  const sheet = await openSheet(page, rx.patient.name);
  await sheet.getByRole("button", { name: "View", exact: true }).click();
  const slip = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Download PDF" }) });
  await expect(slip).toBeVisible();
  let downloaded = false;
  page.on("download", () => { downloaded = true; });
  await slip.getByRole("button", { name: "Download PDF" }).click();
  await expect.poll(() => aborted, { timeout: 15_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(5000);
  expect(downloaded).toBe(false);
  const row = await rxRow(rx.id);
  expect(row.issued_at).toBeNull();
  test.info().annotations.push({ type: "console", description: JSON.stringify(errs.list()) });
});

test("3. Issued prescription: edit becomes Amend with a reason; history shows versions", async ({ page }) => {
  const errs = watchErrors(page);
  const rx = await makeRx();
  await issueViaApi(rx.id);
  // A direct write is refused by the database.
  const api = await ownerApi();
  const { error: lockErr } = await api.from("prescriptions").update({ diagnosis: "sneaky change" }).eq("id", rx.id);
  expect(lockErr?.message ?? "").toContain("RX_ISSUED_LOCKED");

  const sheet = await openSheet(page, rx.patient.name);
  await expect(sheet.getByText("Issued", { exact: true })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Amend", exact: true }).click();
  await expect(sheet.getByText("This prescription was issued. Saving asks for a reason")).toBeVisible();
  const newDiag = `Amended diagnosis ${uniq()}`;
  await sheet.locator("#edit-rx-diagnosis").fill(newDiag);
  await sheet.getByRole("button", { name: "Save Changes" }).click();

  const dlg = page.getByRole("dialog", { name: "Amend prescription" });
  await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: "Save amendment" }).click();
  await expect(dlg.getByText("Give a reason for the change (5 to 300 characters).")).toBeVisible();
  expect((await rxRow(rx.id)).version ?? 1).toBe(1);
  const reason = `Corrected diagnosis ${uniq()}`;
  await dlg.getByLabel("Reason for the change").fill(reason);
  await dlg.getByRole("button", { name: "Save amendment" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByText("Prescription amended").first()).toBeVisible();

  const row = await rxRow(rx.id);
  expect(row.version).toBe(2);
  expect(row.diagnosis).toBe(newDiag);
  await expect(sheet.getByText("Amended v2")).toBeVisible();
  await expect(sheet.getByText("Version 1", { exact: true })).toBeVisible();
  await expect(sheet.getByText(`Reason: ${reason}`)).toBeVisible();
  expect(errs.list().filter((e) => e.startsWith("pageerror"))).toEqual([]);
  test.info().annotations.push({ type: "console", description: JSON.stringify(errs.list()) });
});

test.describe("public pages", () => {
  test("4. /rx-verify shows a genuine prescription without patient data; amended; bad code", async ({ browser }) => {
    const rx = await makeRx();
    await issueViaApi(rx.id);
    const code = (await rxRow(rx.id)).verify_code!;
    expect(code).toBeTruthy();
    const { ctx, page } = await publicPage(browser);
    const errs = watchErrors(page);
    await page.goto(`${BASE}/rx-verify/${code}`);
    await expect(page.getByRole("heading", { name: "This prescription is genuine" })).toBeVisible();
    for (const label of ["Doctor", "Registration number", "Clinic", "Issued on"]) {
      await expect(page.getByText(label, { exact: true })).toBeVisible();
    }
    const body = await page.locator("body").innerText();
    expect(body).not.toContain(rx.patient.name);
    expect(body).not.toContain(rx.diagnosis);
    expect(body).not.toContain(rx.medicines[0].name);
    expect(body).not.toContain(rx.patient.phone);
    await expect(page.getByText("This prescription was amended after it was issued.")).toHaveCount(0);

    // After an amendment.
    const api = await ownerApi();
    const { error } = await api.rpc("amend_prescription", { _id: rx.id, _patch: { diagnosis: `Changed ${uniq()}` }, _reason: "Corrected the diagnosis text" });
    expect(error).toBeNull();
    await page.reload();
    await expect(page.getByRole("heading", { name: "This prescription is genuine" })).toBeVisible();
    await expect(page.getByText("This prescription was amended after it was issued.")).toBeVisible();
    const body2 = await page.locator("body").innerText();
    expect(body2).not.toContain(rx.patient.name);

    await page.goto(`${BASE}/rx-verify/ZZZZ-NOPE-${uniq().toUpperCase()}`);
    await expect(page.getByRole("heading", { name: "We could not verify this code" })).toBeVisible();
    expect(errs.list().filter((e) => e.startsWith("pageerror"))).toEqual([]);
    test.info().annotations.push({ type: "console", description: JSON.stringify(errs.list()) });
    await ctx.close();
  });

  test("5. Share link: wrong digits refused, right digits show the slip with the verify line", async ({ page, browser }) => {
    const errs = watchErrors(page);
    const rx = await makeRx();
    const sheet = await openSheet(page, rx.patient.name);
    // The slip preview hides its share slot (hideShare); sharing lives on the side sheet's WhatsApp button.
    const shareRes = page.waitForResponse((r) => r.url().includes("/rpc/create_prescription_share"));
    await sheet.getByRole("button", { name: "WhatsApp", exact: true }).click();
    const res = await shareRes;
    expect(res.status()).toBe(200);
    const token = ((await res.json()) as { token?: string }).token!;
    expect(token).toBeTruthy();
    await expect.poll(async () => (await rxRow(rx.id)).issued_at, { timeout: 15_000 }).not.toBeNull();
    const code = (await rxRow(rx.id)).verify_code!;
    expect(code).toBeTruthy();

    const pub = await publicPage(browser);
    const perrs = watchErrors(pub.page);
    await pub.page.goto(`${BASE}/rx/${token}`);
    await expect(pub.page.getByRole("heading", { name: "Open your prescription" })).toBeVisible();
    const last4 = rx.patient.phone.slice(-4);
    const wrong = last4 === "0000" ? "1111" : "0000";
    await pub.page.getByLabel("Last 4 digits of phone").fill(wrong);
    await pub.page.getByRole("button", { name: "View prescription" }).click();
    await expect(pub.page.getByText("Those digits don't match. Please try again.")).toBeVisible();
    await pub.page.getByLabel("Last 4 digits of phone").fill(last4);
    await pub.page.getByRole("button", { name: "View prescription" }).click();
    await expect(pub.page.getByText(rx.patient.name).first()).toBeVisible();
    await expect(pub.page.getByText(rx.medicines[0].name, { exact: false }).first()).toBeVisible();
    await expect(pub.page.getByText(`Verify this prescription: ${BASE}/rx-verify/${code}`).first()).toBeVisible();
    expect([...errs.list(), ...perrs.list()].filter((e) => e.startsWith("pageerror"))).toEqual([]);
    test.info().annotations.push({ type: "console", description: JSON.stringify({ admin: errs.list(), public: perrs.list() }) });
    await pub.ctx.close();
  });
});

test("6. Follow-ups due: overdue, already booked, WhatsApp link and Open patient", async ({ page }) => {
  const errs = watchErrors(page);
  await page.addInitScript(() => {
    (window as unknown as { __opened: string[] }).__opened = [];
    window.open = ((url?: string | URL) => { (window as unknown as { __opened: string[] }).__opened.push(String(url)); return null; }) as typeof window.open;
  });
  const overdue = await makeRx({ date: istDay(-10), follow_up_date: istDay(-3) });
  const booked = await makeRx({ date: istDay(-10), follow_up_date: istDay(-2) });
  const api = await ownerApi();
  // Other runs fill slots: try a few random future days and times until one is free.
  let apptErr: string | null = "not tried";
  for (let i = 0; i < 12 && apptErr; i++) {
    const hh = String(9 + Math.floor(Math.random() * 9)).padStart(2, "0");
    const mm = ["00", "15", "30", "45"][Math.floor(Math.random() * 4)];
    const { error } = await api.from("appointments").insert({
      doctor_id: CLINIC_ID, patient_id: booked.patient.id, patient_name: booked.patient.name, patient_phone: booked.patient.phone,
      date: istDay(2 + Math.floor(Math.random() * 20)), time_slot: `${hh}:${mm}`, status: "confirmed", service_name: "Consultation",
    });
    apptErr = error ? error.message : null;
    if (apptErr && !apptErr.includes("SLOT")) break;
  }
  expect(apptErr).toBeNull();

  await page.goto("/admin/prescriptions");
  const panel = page.locator("div.rounded-lg.border").filter({ has: page.getByText(/^Follow-ups due/) }).first();
  await expect(panel.getByText(/^Follow-ups due \(\d+\+?\)/)).toBeVisible({ timeout: 30_000 });
  // The section starts closed.
  await panel.getByRole("button", { name: /^Follow-ups due/ }).click();
  const rowA = panel.locator("li").filter({ hasText: overdue.patient.name });
  const rowB = panel.locator("li").filter({ hasText: booked.patient.name });
  await expect(rowA).toBeVisible();
  await expect(rowA.getByText("Overdue", { exact: true })).toBeVisible();
  await expect(rowA.getByText("Already booked")).toHaveCount(0);
  await expect(rowB).toBeVisible();
  await expect(rowB.getByText("Already booked")).toBeVisible();

  await rowA.getByRole("button", { name: `Remind ${overdue.patient.name} on WhatsApp` }).click();
  const opened = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);
  expect(opened.length).toBe(1);
  expect(opened[0]).toMatch(/^https:\/\/wa\.me\/\d+/);
  expect(opened[0]).toContain(overdue.patient.phone.slice(-10));

  await rowA.getByRole("link", { name: `Open patient ${overdue.patient.name}` }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/patients/${overdue.patient.id}`));
  await expect(page.getByText(overdue.patient.name).first()).toBeVisible();
  expect(errs.list().filter((e) => e.startsWith("pageerror"))).toEqual([]);
  test.info().annotations.push({ type: "console", description: JSON.stringify(errs.list()) });
});

test("7. Prescribing insights page loads with numbers that match the data", async ({ page }) => {
  const errs = watchErrors(page);
  const name = `Insightol${uniq()}`;
  await makeRx({ medicines: [med(name)] });
  await page.goto("/admin/prescriptions/insights");
  await expect(page.getByRole("heading", { name: "Prescribing insights" })).toBeVisible();
  for (const h of ["Top diagnoses", "Top medicines", "By month", "Unusual this month"]) {
    await expect(page.getByRole("heading", { name: h })).toBeVisible();
  }
  const covers = await page.getByText(/^Covers \d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2}/).innerText();
  const [, from, to] = covers.match(/Covers (\S+) to (\S+?)\./)!;
  const kpi = page.locator("div").filter({ has: page.getByText("Prescriptions", { exact: true }) }).filter({ hasText: /^\s*Prescriptions\s*\d+\s*$/ }).last();
  const shown = Number((await kpi.innerText()).replace(/\D+/g, ""));
  const api = await ownerApi();
  const { count } = await api.from("prescriptions").select("id", { count: "exact", head: true })
    .eq("doctor_id", CLINIC_ID).gte("date", from).lte("date", to);
  test.info().annotations.push({ type: "insights", description: `range ${from}..${to} shown=${shown} db=${count}` });
  expect(shown).toBeGreaterThan(0);
  // Other suites may add prescriptions meanwhile: allow a small drift.
  expect(Math.abs(shown - (count ?? 0))).toBeLessThanOrEqual(5);
  const monthRow = page.getByRole("table", { name: "Prescriptions by month" }).locator("tbody tr").last();
  await expect(monthRow).toBeVisible();
  expect(errs.list().filter((e) => e.startsWith("pageerror"))).toEqual([]);
  test.info().annotations.push({ type: "console", description: JSON.stringify(errs.list()) });
});

test("8. AI helper drafts instructions (English, Hindi), refuses a phone number, draft is never written", async ({ page }) => {
  test.setTimeout(240_000);
  const errs = watchErrors(page);
  const aiResponses: string[] = [];
  page.on("response", async (r) => {
    if (r.url().includes("/functions/v1/erx-ai-assist")) {
      aiResponses.push(`${r.status()} ${(await r.text().catch(() => "")).slice(0, 300)}`);
    }
  });
  await page.goto("/admin/prescriptions");
  const sw = page.getByRole("switch", { name: "AI helper for patient instructions" });
  await expect(sw).toBeVisible();
  await expect(sw).toBeChecked();

  await page.getByRole("link", { name: "New Prescription" }).click();
  const form = page.getByRole("main");
  await expect(form).toBeVisible();
  await expect(form.getByRole("button", { name: "Draft patient instructions" })).toHaveCount(0);
  // The form may open with one empty medicine row already; add one only when there is none.
  if ((await form.getByPlaceholder("e.g. Paracetamol").count()) === 0) await form.getByRole("button", { name: "Add Medicine" }).click();
  await expect(form.getByPlaceholder("e.g. Paracetamol")).toHaveCount(1);
  await form.getByPlaceholder("e.g. Paracetamol").fill("Paracetamol");
  await form.getByPlaceholder("e.g. 500 mg").fill("500 mg");
  await form.getByRole("button", { name: "Dose BD" }).click();
  await form.getByRole("button", { name: "5 days" }).click();
  await form.getByRole("button", { name: "After Food" }).click();

  const draftBtn = form.getByRole("button", { name: "Draft patient instructions" });
  await expect(draftBtn).toBeVisible();
  const lang = form.locator("#rx-ai-language");
  await expect(lang.locator("option")).toHaveText(["English", "Hindi"]);

  const before = await form.evaluate((el) => [...el.querySelectorAll("input,textarea")].filter((i) => (i as HTMLElement).id !== "rx-ai-draft").map((i) => (i as HTMLInputElement).value));
  await draftBtn.click();
  const draftLabel = form.getByText("Suggestion from an AI helper. Read and edit it. You decide.");
  await expect(draftLabel.or(form.getByRole("alert"))).toBeVisible({ timeout: 60_000 });
  if (!(await draftLabel.isVisible())) {
    throw new Error(`AI draft failed: ${await form.getByRole("alert").innerText()} | responses: ${aiResponses.join(" || ")}`);
  }
  const draft = await form.locator("#rx-ai-draft").inputValue();
  test.info().annotations.push({ type: "ai-en", description: draft.slice(0, 400) });
  expect(draft.toLowerCase()).toContain("paracetamol");

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await form.getByRole("button", { name: "Copy text" }).click();
  await expect(form.getByText(/Copied\. Paste it where you want it\.|Could not copy/)).toBeVisible();
  const after = await form.evaluate((el) => [...el.querySelectorAll("input,textarea")].filter((i) => (i as HTMLElement).id !== "rx-ai-draft").map((i) => (i as HTMLInputElement).value));
  expect(after).toEqual(before);

  // Changing a medicine drops the draft.
  await form.getByPlaceholder("e.g. 500 mg").fill("650 mg");
  await expect(form.locator("#rx-ai-draft")).toHaveCount(0);
  await expect(draftLabel).toHaveCount(0);

  // Hindi.
  await lang.selectOption("hi");
  await draftBtn.click();
  await expect(draftLabel.or(form.getByRole("alert"))).toBeVisible({ timeout: 60_000 });
  if (!(await draftLabel.isVisible())) {
    throw new Error(`AI Hindi draft failed: ${await form.getByRole("alert").innerText()} | responses: ${aiResponses.join(" || ")}`);
  }
  const hi = await form.locator("#rx-ai-draft").inputValue();
  test.info().annotations.push({ type: "ai-hi", description: hi.slice(0, 400) });
  expect(hi).toMatch(/[\u0900-\u097F]/);

  // An instruction with a phone number is refused.
  await lang.selectOption("en");
  await form.getByRole("button", { name: "Advanced dose" }).click();
  await form.getByLabel("Instruction", { exact: true }).fill("Call 9876543210 if fever persists");
  await draftBtn.click();
  const alert = form.getByRole("alert").filter({ hasText: /./ });
  await expect(alert.or(draftLabel)).toBeVisible({ timeout: 60_000 });
  test.info().annotations.push({ type: "ai-phone", description: `${await alert.innerText().catch(() => "(no alert)")} | ${aiResponses.at(-1)}` });
  await expect(draftLabel).toHaveCount(0);
  await expect(alert).toBeVisible();
  test.info().annotations.push({ type: "ai-responses", description: aiResponses.join(" || ") });
  expect(errs.list().filter((e) => e.startsWith("pageerror"))).toEqual([]);
  test.info().annotations.push({ type: "console", description: JSON.stringify(errs.list()) });
});
