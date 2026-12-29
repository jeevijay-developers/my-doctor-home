// Smart e-prescribing (erx): WRITING a prescription as the clinic owner.
// Run: npx playwright test e2e/rx-writing.spec.ts --project=desktop --workers=1
import { test, expect, type Page, type Locator } from "@playwright/test";
import { CLINIC_ID, createPatient, ownerApi, uniq, watchErrors, testPhone } from "./helpers";

const todayIST = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

type Line = {
  name: string; strength: string; morning?: number; afternoon?: number; evening?: number;
  durationDays?: number; food?: "before" | "after"; [k: string]: unknown;
};
const line = (l: Line) => ({ morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after", ...l });

/** An earlier prescription written straight through the API (fixture data for the history-based helpers). */
async function apiRx(opts: { patientId?: string | null; patientName: string; diagnosis?: string; medicines: Line[]; date?: string }) {
  const api = await ownerApi();
  const { data, error } = await api.from("prescriptions").insert({
    doctor_id: CLINIC_ID,
    patient_id: opts.patientId ?? null,
    patient_name: opts.patientName,
    diagnosis: opts.diagnosis ?? null,
    medicines: opts.medicines.map(line),
    date: opts.date ?? todayIST(),
  }).select("id").single();
  if (error) throw new Error(`apiRx: ${error.message}`);
  return data as { id: string };
}

/** Fails the test on uncaught page errors; console errors are attached for the report. */
function errorGuard(page: Page) {
  const w = watchErrors(page);
  return async () => {
    const list = w.list();
    if (list.length) test.info().annotations.push({ type: "console-errors", description: list.join("\n").slice(0, 2000) });
    expect(list.filter((e) => e.startsWith("pageerror")), "uncaught page errors").toEqual([]);
  };
}

async function openRxPage(page: Page) {
  await page.goto("/admin/prescriptions");
  await expect(page.getByRole("link", { name: "New Prescription" })).toBeEnabled({ timeout: 45_000 });
  // Smart prescribing must be on (Insights link only shows then).
  await expect(page.getByRole("link", { name: /Insights/ })).toBeVisible({ timeout: 30_000 });
}

/** From the Prescriptions list: opens the New prescription page (its own page now, not a dialog). Returns the page body to search in. */
async function openNewRx(page: Page): Promise<Locator> {
  await page.getByRole("link", { name: "New Prescription" }).click();
  await expect(page).toHaveURL(/\/admin\/prescriptions\/new/);
  await expect(page.getByRole("heading", { name: "New prescription", level: 1 })).toBeVisible();
  return page.getByRole("main");
}

/** Leaves the New prescription page for the list without saving (confirming "Leave" when it asks). */
async function leaveNewRx(page: Page) {
  await page.getByRole("link", { name: "Back to prescriptions" }).click();
  const ask = page.getByRole("alertdialog");
  await ask.waitFor({ state: "visible", timeout: 2000 }).then(() => ask.getByRole("button", { name: "Leave" }).click()).catch(() => {});
  await expect(page).toHaveURL(/\/admin\/prescriptions$/);
}

async function pickPatient(dlg: Locator, p: { name: string; phone: string }) {
  const page = dlg.page();
  await dlg.getByRole("combobox", { name: /^Patient(: |$)/ }).click();
  await page.getByRole("combobox", { name: "Search patients" }).or(page.getByLabel("Search patients")).first().fill(p.name);
  await page.getByRole("option", { name: `${p.name} (${p.phone})` }).click({ timeout: 30_000 });
  await expect(dlg.getByRole("combobox", { name: `Patient: ${p.name} (${p.phone})` })).toBeVisible();
}

const nameInputs = (dlg: Locator) => dlg.getByPlaceholder("e.g. Paracetamol");
const strengthInputs = (dlg: Locator) => dlg.getByPlaceholder("e.g. 500 mg");

/** Fills the open (last) medicine card: name, strength, BD, days, food; then Save Medicine. */
async function fillMedicine(dlg: Locator, m: { name: string; strength: string; dose?: "OD" | "BD" | "TDS" | "HS"; days?: string; food?: "Before Food" | "After Food"; save?: boolean }) {
  await nameInputs(dlg).last().fill(m.name);
  await strengthInputs(dlg).last().fill(m.strength);
  await dlg.getByRole("button", { name: `Dose ${m.dose ?? "BD"}` }).last().click();
  await dlg.getByRole("button", { name: `${m.days ?? "5"} days`, exact: true }).last().click();
  await dlg.getByRole("button", { name: m.food ?? "After Food" }).last().click();
  if (m.save !== false) await dlg.getByRole("button", { name: "Save Medicine", exact: true }).last().click();
}

/** Save Prescription, wait for the toast, close the slip preview that opens afterwards (that returns to the list). */
async function saveRx(page: Page, dlg: Locator) {
  await dlg.getByRole("button", { name: "Save Prescription" }).click();
  await expect(page.getByText("Prescription added")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(800);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/admin\/prescriptions$/);
  await page.waitForTimeout(400);
}


/** Names of the medicines on the slip: open cards (name input) and saved summary lines ("1. Name — 5 mg"). */
async function slipNames(dlg: Locator): Promise<string[]> {
  return dlg.evaluate((root) => {
    const inputs = Array.from(root.querySelectorAll<HTMLInputElement>('input[placeholder="e.g. Paracetamol"]')).map((i) => i.value.trim());
    const saved = Array.from(root.querySelectorAll<HTMLElement>("button div.font-medium"))
      .map((d) => d.textContent ?? "").filter((t) => /^\d+\. /.test(t)).map((t) => t.replace(/^\d+\. /, "").split(" — ")[0].trim());
    return [...inputs, ...saved].filter(Boolean);
  });
}

/** A clinic appointment today at a random free time (fixed times fill up: SLOT_FULL). */
async function todayAppointment(name: string, age: number, gender: string) {
  const api = await ownerApi();
  let last = "";
  for (let i = 0; i < 25; i++) {
    const [h, mi] = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date()).split(":").map(Number);
    const from = Math.min(h * 60 + mi + 15, 23 * 60 + 50);
    const mins = from + Math.floor(Math.random() * Math.max(1, 23 * 60 + 55 - from));
    const slot = `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
    const { data, error } = await api.from("appointments").insert({
      doctor_id: CLINIC_ID, patient_name: name, patient_phone: testPhone(), patient_age: age, patient_gender: gender,
      date: todayIST(), time_slot: slot, status: "confirmed", appointment_type: "clinic", amount: 0,
      payment_status: "pending", service_name: "Consultation",
    }).select("id").single();
    if (!error) return data as { id: string };
    last = error.message;
    if (!/SLOT_FULL/.test(last)) break;
  }
  throw new Error(`todayAppointment: ${last}`);
}

async function latestRxFor(patientName: string) {
  const api = await ownerApi();
  const { data, error } = await api.from("prescriptions").select("id, medicines, consult_mode, diagnosis, appointment_id, patient_id")
    .eq("doctor_id", CLINIC_ID).eq("patient_name", patientName).order("created_at", { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  return (data ?? [])[0] as { id: string; medicines: Record<string, unknown>[]; consult_mode: string | null; diagnosis: string | null; appointment_id: string | null; patient_id: string | null } | undefined;
}

test.describe("erx: writing a prescription", () => {
  test.setTimeout(180_000);

  test("1. New Prescription: patient, consultation type, save, appears in list", async ({ page }) => {
    const check = errorGuard(page);
    const p = await createPatient({ name: `Wr One ${uniq()}` });
    await openRxPage(page);
    const dlg = await openNewRx(page);
    await pickPatient(dlg, p);
    const consult = dlg.getByRole("combobox", { name: "Consultation type" });
    await expect(consult).toBeVisible();
    await consult.click();
    await page.getByRole("option", { name: "Video" }).click();
    await expect(consult).toContainText("Video");
    await fillMedicine(dlg, { name: `Freetext ${uniq()}`, strength: "10 mg" });
    await saveRx(page, dlg);
    await expect(page.getByRole("button", { name: `View prescription for ${p.name}` }).first()).toBeVisible({ timeout: 30_000 });
    const rx = await latestRxFor(p.name);
    expect(rx?.consult_mode).toBe("video");
    expect(rx?.patient_id).toBe(p.id);
    await check();
  });

  test("2. Drug picker: drug-list search shows generic, pick fills name; free text also saves", async ({ page }) => {
    const check = errorGuard(page);
    const p = await createPatient({ name: `Wr Two ${uniq()}` });
    await openRxPage(page);
    const dlg = await openNewRx(page);
    await pickPatient(dlg, p);
    const input = nameInputs(dlg).last();
    await input.pressSequentially("para", { delay: 60 });
    const list = page.getByRole("listbox", { name: "Medicine suggestions" });
    await expect(list).toBeVisible({ timeout: 20_000 });
    await expect(list.getByText("Drug master")).toBeVisible();
    const opt = list.getByRole("option").first();
    const optText = (await opt.textContent()) ?? "";
    expect(optText.toLowerCase()).toContain("paracetamol");
    await opt.click();
    await expect(list).toBeHidden();
    const picked = await input.inputValue();
    expect(picked.length).toBeGreaterThan(2);
    expect(optText).toContain(picked);
    // strength comes with the drug; finish the dose
    if (!(await strengthInputs(dlg).last().inputValue())) await strengthInputs(dlg).last().fill("500 mg");
    await dlg.getByRole("button", { name: "Dose BD" }).click();
    await dlg.getByRole("button", { name: "5 days", exact: true }).click();
    await dlg.getByRole("button", { name: "Save Medicine", exact: true }).click();
    // A second, free-text medicine
    await dlg.getByRole("button", { name: "Add Medicine" }).click();
    const free = `Zyfree ${uniq()}`;
    await fillMedicine(dlg, { name: free, strength: "1 sachet" });
    await saveRx(page, dlg);
    const rx = await latestRxFor(p.name);
    expect(rx?.medicines.length).toBe(2);
    expect(rx?.medicines[0].name).toBe(picked);
    expect(typeof rx?.medicines[0].drug_id).toBe("string");
    expect(String(rx?.medicines[0].generic ?? "").toLowerCase()).toContain("paracetamol");
    expect(rx?.medicines[1].name).toBe(free);
    await check();
  });

  test("3. Dose editor: every kind reads sensibly with a dispense quantity, and is saved", async ({ page }) => {
    const check = errorGuard(page);
    const p = await createPatient({ name: `Wr Three ${uniq()}` });
    await openRxPage(page);
    const dlg = await openNewRx(page);
    await pickPatient(dlg, p);

    const reads = () => dlg.getByText(/^Reads as:/).last();
    const dispense = () => dlg.getByText(/^Dispense:/).last();
    const openAdvanced = async () => dlg.getByRole("button", { name: "Advanced dose" }).last().click();
    const kind = (k: string) => dlg.getByRole("group", { name: "Dose kind" }).last().getByRole("button", { name: k });
    const amount = () => dlg.getByLabel("Amount per dose").last();
    const unit = () => dlg.getByLabel("Unit", { exact: true }).last();

    // 1) regular: 1 tablet BD x 5 days = 10
    await fillMedicine(dlg, { name: `Doseone ${uniq()}`, strength: "500 mg", save: false });
    await openAdvanced();
    await amount().fill("1");
    await unit().selectOption("tablet");
    await expect(reads()).toContainText("1 tablet");
    await expect(reads()).toContainText("Morning, Evening/Night");
    await expect(reads()).toContainText("5 days");
    await expect(dispense()).toContainText("10 in total");
    await dlg.getByRole("button", { name: "Save Medicine", exact: true }).last().click();

    // 2) every 8 hours for 3 days = 9
    await dlg.getByRole("button", { name: "Add Medicine" }).click();
    await nameInputs(dlg).last().fill(`Dosetwo ${uniq()}`);
    await strengthInputs(dlg).last().fill("250 mg");
    await dlg.getByRole("button", { name: "3 days", exact: true }).last().click();
    await openAdvanced();
    await kind("Every N hours").click();
    await dlg.getByLabel("Every how many hours").last().fill("8");
    await amount().fill("1");
    await unit().selectOption("capsule");
    await expect(reads()).toContainText("Every 8 hours");
    await expect(dispense()).toContainText("9 in total");
    await dlg.getByRole("button", { name: "Save Medicine", exact: true }).last().click();

    // 3) SOS max 3 a day for 2 days = 6
    await dlg.getByRole("button", { name: "Add Medicine" }).click();
    await nameInputs(dlg).last().fill(`Dosethree ${uniq()}`);
    await strengthInputs(dlg).last().fill("400 mg");
    await dlg.getByLabel("Duration (days) *").last().fill("2").catch(async () => {
      await dlg.getByPlaceholder("e.g. 5").last().fill("2");
    });
    await openAdvanced();
    await kind("When needed (SOS)").click();
    await dlg.getByLabel("Maximum doses a day").last().fill("3");
    await amount().fill("1");
    await unit().selectOption("tablet");
    await expect(reads()).toContainText("When needed (SOS), max 3 doses a day");
    await expect(dispense()).toContainText("6 in total");
    await dlg.getByRole("button", { name: "Save Medicine", exact: true }).last().click();

    // 4) stat: 2 tablets once = 2
    await dlg.getByRole("button", { name: "Add Medicine" }).click();
    await nameInputs(dlg).last().fill(`Dosefour ${uniq()}`);
    await strengthInputs(dlg).last().fill("1 g");
    await openAdvanced();
    await kind("One time (stat)").click();
    await amount().fill("2");
    await unit().selectOption("tablet");
    await expect(reads()).toContainText("One time, now (stat)");
    await expect(dispense()).toContainText("2 in total");
    await dlg.getByRole("button", { name: "Save Medicine", exact: true }).last().click();

    // 5) taper: 2 tabs BD x 3 days, then 1 tab OD x 2 days = 12 + 2 = 14
    await dlg.getByRole("button", { name: "Add Medicine" }).click();
    await nameInputs(dlg).last().fill(`Dosefive ${uniq()}`);
    await strengthInputs(dlg).last().fill("5 mg");
    await dlg.getByRole("button", { name: "5 days", exact: true }).last().click();
    await openAdvanced();
    await amount().fill("1");
    await unit().selectOption("tablet");
    await dlg.getByRole("button", { name: "Add step" }).last().click();
    await dlg.getByLabel("Step 1 days").fill("3");
    await dlg.getByRole("button", { name: "Step 1 morning" }).click();
    await dlg.getByRole("button", { name: "Step 1 evening" }).click();
    await dlg.getByRole("button", { name: "Add step" }).last().click();
    await dlg.getByLabel("Step 2 days").fill("2");
    await dlg.getByRole("button", { name: "Step 2 morning" }).click();
    await expect(reads()).toContainText("then");
    await expect(reads()).toContainText("for 3 days");
    await expect(reads()).toContainText("for 2 days");
    await expect(dispense()).toContainText("8 in total");
    await dlg.getByRole("button", { name: "Save Medicine", exact: true }).last().click();

    await saveRx(page, dlg);
    const rx = await latestRxFor(p.name);
    const meds = rx!.medicines;
    expect(meds.length).toBe(5);
    expect(meds[0]).toMatchObject({ dose_amount: 1, unit: "tablet", morning: 1, evening: 1, durationDays: 5 });
    expect(meds[1]).toMatchObject({ every_hours: 8, unit: "capsule", durationDays: 3 });
    expect(meds[2]).toMatchObject({ sos: true, max_per_day: 3, durationDays: 2 });
    expect(meds[3]).toMatchObject({ stat: true, dose_amount: 2 });
    expect(Array.isArray(meds[4].taper) && (meds[4].taper as unknown[]).length).toBe(2);
    await check();
  });

  test("4. Quick add: favourite, save set, apply set, delete asks first", async ({ page }) => {
    const check = errorGuard(page);
    const p = await createPatient({ name: `Wr Four ${uniq()}` });
    const favName = `Favmed ${uniq()}`;
    const setName = `Set ${uniq()}`;
    await openRxPage(page);
    let dlg = await openNewRx(page);
    await pickPatient(dlg, p);
    await expect(dlg.getByRole("region", { name: "Quick add" })).toBeVisible();
    await fillMedicine(dlg, { name: favName, strength: "20 mg" });
    await dlg.getByRole("button", { name: "Save medicine 1 as favourite" }).click();
    await expect(page.getByText(/Saved as favourite/)).toBeVisible();
    const quick = dlg.getByRole("region", { name: "Quick add" });
    await expect(quick.getByText("Favourites")).toBeVisible();
    await expect(quick.getByRole("button", { name: `Add ${favName} 20 mg` })).toBeVisible();

    await quick.getByRole("button", { name: "Save current slip as set" }).click();
    const setDlg = page.getByRole("dialog", { name: "Save current slip as set" });
    await setDlg.getByLabel("Set name").fill(setName);
    await setDlg.getByLabel("Diagnosis tags").fill("zz tag one, zz tag two");
    await setDlg.getByRole("button", { name: "Save set" }).click();
    await expect(page.getByText("Set saved")).toBeVisible();
    await expect(setDlg).toBeHidden();
    await expect(quick.getByText(setName)).toBeVisible();
    await expect(quick.getByText("zz tag one, zz tag two")).toBeVisible();
    // close without saving, open a new form
    await leaveNewRx(page);
    dlg = await openNewRx(page);
    await pickPatient(dlg, p);
    const quick2 = dlg.getByRole("region", { name: "Quick add" });
    await quick2.getByRole("button", { name: `Apply set ${setName}` }).click();
    await expect(page.getByText(`${setName} applied`)).toBeVisible();
    await expect.poll(() => slipNames(dlg)).toEqual([favName]);
    // delete set: confirmation first
    await quick2.getByRole("button", { name: `Delete set ${setName}` }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText(`Delete set ${setName}?`);
    await confirm.getByRole("button", { name: "Keep it" }).click();
    await expect(quick2.getByText(setName)).toBeVisible();
    await quick2.getByRole("button", { name: `Delete set ${setName}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
    await expect(quick2.getByText(setName)).toBeHidden({ timeout: 20_000 });
    await check();
  });

  test("5. Usual dose chip and recent-medicine chip from earlier prescriptions", async ({ page }) => {
    const check = errorGuard(page);
    const p = await createPatient({ name: `Wr Five ${uniq()}` });
    const med = `Usualmed${uniq()}`;
    for (let i = 0; i < 3; i++) {
      await apiRx({ patientId: p.id, patientName: p.name, medicines: [{ name: med, strength: "250 mg", morning: 1, afternoon: 1, evening: 1, durationDays: 7, food: "before" }] });
    }
    await openRxPage(page);
    const dlg = await openNewRx(page);
    await pickPatient(dlg, p);
    // Recent strip offered while the slip is empty
    const recent = dlg.getByRole("toolbar", { name: "Recent medicines" });
    await expect(recent).toBeVisible({ timeout: 30_000 });
    await expect(recent.getByRole("button", { name: `Add ${med} 250 mg` })).toBeVisible();
    await recent.getByRole("button", { name: `Add ${med} 250 mg` }).click();
    await expect(nameInputs(dlg).first()).toHaveValue(med);
    await expect(dlg.getByText("Morning-Afternoon-Night:").first()).toContainText("1-1-1");
    await expect(dlg.getByRole("button", { name: "7 days", exact: true }).first()).toHaveAttribute("aria-pressed", "true");
    await expect(dlg.getByRole("button", { name: "Before Food" }).first()).toHaveAttribute("aria-pressed", "true");
    // Usual chip on a typed row
    await dlg.getByRole("button", { name: "Add Medicine" }).click();
    await nameInputs(dlg).last().fill(med);
    await strengthInputs(dlg).last().fill("250 mg");
    const chip = dlg.getByRole("button", { name: /^Usual:/ });
    await expect(chip).toBeVisible({ timeout: 20_000 });
    await expect(chip).toContainText("7 days");
    await chip.click();
    await expect(dlg.getByText("Morning-Afternoon-Night:").last()).toContainText("1-1-1");
    await expect(dlg.getByRole("button", { name: "7 days", exact: true }).last()).toHaveAttribute("aria-pressed", "true");
    await check();
  });

  test("6. Diagnosis suggestions: chips, accept adds, dismiss hides", async ({ page }) => {
    const check = errorGuard(page);
    const p = await createPatient({ name: `Wr Six ${uniq()}` });
    const u = uniq();
    const diag = `zdiag${u} fever`;
    const medA = `Sugga${u}`;
    const medB = `Suggb${u}`;
    for (let i = 0; i < 2; i++) {
      await apiRx({ patientName: `Other ${u}`, diagnosis: diag, medicines: [{ name: medA, strength: "10 mg" }, { name: medB, strength: "5 ml" }] });
    }
    await openRxPage(page);
    const dlg = await openNewRx(page);
    await pickPatient(dlg, p);
    await dlg.locator("#new-rx-diagnosis").fill(diag);
    const strip = dlg.getByRole("toolbar", { name: new RegExp(`^Often prescribed for zdiag${u}`) });
    await expect(strip).toBeVisible({ timeout: 30_000 });
    await expect(strip.getByRole("button", { name: `Add ${medA} 10 mg` })).toBeVisible();
    await expect(strip.getByRole("button", { name: `Add ${medB} 5 ml` })).toBeVisible();
    await strip.getByRole("button", { name: `Add ${medA} 10 mg` }).click();
    // the line goes onto the slip and the chip leaves
    await expect.poll(() => slipNames(dlg)).toEqual([medA]);
    await expect(strip.getByRole("button", { name: `Add ${medA} 10 mg` })).toBeHidden();
    // dismiss (keyboard: Delete on the chip)
    const b = strip.getByRole("button", { name: `Add ${medB} 5 ml` });
    await b.focus();
    await page.keyboard.press("Delete");
    await expect(b).toBeHidden();
    await expect(dlg.getByRole("button", { name: `Undo dismissal of ${medB} 5 ml` })).toBeVisible();
    await check();
  });

  test("7. Repeat previous prescription: fill, ask before replacing, dropped on patient change", async ({ page }) => {
    const check = errorGuard(page);
    const p = await createPatient({ name: `Wr Seven ${uniq()}` });
    const p2 = await createPatient({ name: `Wr SevenB ${uniq()}` });
    const prev = `Prevmed${uniq()}`;
    await apiRx({ patientId: p.id, patientName: p.name, diagnosis: "earlier cough", medicines: [{ name: prev, strength: "100 mg" }] });
    await openRxPage(page);
    let dlg = await openNewRx(page);
    await pickPatient(dlg, p);
    const panel = dlg.getByRole("region", { name: "Previous prescriptions" });
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await panel.getByRole("button", { name: /Previous prescriptions \(1\)/ }).click();
    await expect(panel.getByText("earlier cough")).toBeVisible();
    // empty form: repeats straight away
    await panel.getByRole("button", { name: /^Repeat this prescription from/ }).click();
    await expect(page.getByText("Previous prescription copied")).toBeVisible();
    await expect.poll(() => slipNames(dlg)).toEqual([prev]);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await leaveNewRx(page);

    // form with a typed medicine: asks
    dlg = await openNewRx(page);
    await pickPatient(dlg, p);
    const mine = `Minemed${uniq()}`;
    await fillMedicine(dlg, { name: mine, strength: "1 mg" });
    const panel2 = dlg.getByRole("region", { name: "Previous prescriptions" });
    await panel2.getByRole("button", { name: /Previous prescriptions \(1\)/ }).click();
    await panel2.getByRole("button", { name: /^Repeat this prescription from/ }).click();
    const ask = page.getByRole("alertdialog");
    await expect(ask).toContainText("Replace the medicines on this prescription?");
    await ask.getByRole("button", { name: "Keep mine" }).click();
    await expect.poll(() => slipNames(dlg)).toEqual([mine]);
    await panel2.getByRole("button", { name: /^Repeat this prescription from/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Replace" }).click();
    await expect.poll(() => slipNames(dlg)).toEqual([prev]);
    await expect(dlg.locator("#new-rx-diagnosis")).toHaveValue("earlier cough");
    // change patient: copied medicines (and copied diagnosis) go
    await dlg.getByRole("button", { name: "Clear patient" }).click();
    await pickPatient(dlg, p2);
    await expect.poll(() => slipNames(dlg)).not.toContain(prev);
    await expect(dlg.locator("#new-rx-diagnosis")).toHaveValue("");
    await check();
  });

  test("8. Write prescription from Appointments opens the form prefilled", async ({ page }) => {
    const check = errorGuard(page);
    const name = `Wr Appt ${uniq()}`;
    const appt = await todayAppointment(name, 41, "male");
    await page.goto("/admin/appointments");
    const row = page.getByRole("button", { name: `View appointment for ${name}` }).first();
    await expect(row).toBeVisible({ timeout: 45_000 });
    await row.click();
    const link = page.getByRole("link", { name: "Write prescription" });
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(/\/admin\/prescriptions\/new/);
    const dlg = page.getByRole("main");
    await expect(dlg).toBeVisible({ timeout: 45_000 });
    await expect(dlg.getByRole("combobox", { name: new RegExp(`^Patient: ${name}`) })).toBeVisible();
    await expect(dlg.locator("#new-rx-age")).toHaveValue("41");
    await expect(dlg.getByRole("combobox", { name: "Consultation type" })).toContainText("In person");
    await fillMedicine(dlg, { name: `Apptmed ${uniq()}`, strength: "2 mg" });
    await saveRx(page, dlg);
    const rx = await latestRxFor(name);
    expect(rx?.appointment_id).toBe(appt!.id);
    expect(rx?.consult_mode).toBe("in_person");
    await check();
  });

  test("8b. Write prescription from the Live queue (patient in the room) opens the form prefilled", async ({ page }) => {
    const check = errorGuard(page);
    const api = await ownerApi();
    const name = `Wr Queue ${uniq()}`;
    const appt = await todayAppointment(name, 52, "female");
    // Put the patient in the room (whoever was there is expected by id, otherwise the call is refused as STALE).
    const call = (expectId: string) => api.rpc("queue_action", { _action: "call", _appointment_id: appt!.id, _reason: null, _payment_method: null, _expect: expectId });
    let r = await call("none");
    if (!(r.data as { ok?: boolean } | null)?.ok) {
      const { data: inRoom } = await api.from("appointments").select("id").eq("doctor_id", CLINIC_ID).eq("date", todayIST())
        .not("serving_started_at", "is", null).not("status", "in", "(completed,no_show,cancelled)").order("serving_started_at", { ascending: false }).limit(1);
      r = await call(inRoom?.[0]?.id ?? "none");
    }
    expect((r.data as { ok?: boolean } | null)?.ok, `queue call: ${JSON.stringify(r.data)} ${r.error?.message ?? ""}`).toBe(true);
    await page.goto("/admin/appointments");
    await page.getByRole("button", { name: "Live queue" }).click({ timeout: 45_000 });
    await expect(page.getByText(name).first()).toBeVisible({ timeout: 45_000 });
    await page.getByRole("link", { name: "Write prescription" }).first().click();
    const dlg = page.getByRole("main");
    await expect(dlg).toBeVisible({ timeout: 45_000 });
    await expect(dlg.getByRole("combobox", { name: new RegExp(`^Patient: ${name}`) })).toBeVisible();
    await expect(dlg.locator("#new-rx-age")).toHaveValue("52");
    await expect(dlg.getByRole("combobox", { name: "Consultation type" })).toContainText("In person");
    await check();
  });
});
