// Smart e-prescribing: the New prescription form starts from the appointment (complaint, vitals recorded at the
// counter, In person) and offers the patient's last diagnosis as a one-tap chip.
// Run: npx playwright test e2e/rx-appointment-autofill.spec.ts --project=desktop --workers=1
import { test, expect, type Page, type Locator } from "@playwright/test";
import { CLINIC_ID, createPatient, ownerApi, uniq, watchErrors } from "./helpers";

const todayIST = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** A clinic appointment today at a random free time (fixed times fill up: SLOT_FULL). */
async function todayAppointment(p: { id: string; name: string; phone: string }, complaint: string) {
  const api = await ownerApi();
  let last = "";
  for (let i = 0; i < 25; i++) {
    const [h, mi] = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date()).split(":").map(Number);
    const from = Math.min(h * 60 + mi + 15, 23 * 60 + 50);
    const mins = from + Math.floor(Math.random() * Math.max(1, 23 * 60 + 55 - from));
    const slot = `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
    const { data, error } = await api.from("appointments").insert({
      doctor_id: CLINIC_ID, patient_id: p.id, patient_name: p.name, patient_phone: p.phone, patient_age: 35, patient_gender: "female",
      date: todayIST(), time_slot: slot, status: "confirmed", appointment_type: "clinic", amount: 0,
      payment_status: "pending", service_name: "Consultation", chief_complaint: complaint,
    }).select("id").single();
    if (!error) return data as { id: string };
    last = error.message;
    if (!/SLOT_FULL/.test(last)) break;
  }
  throw new Error(`todayAppointment: ${last}`);
}

async function fillMedicine(dlg: Locator, name: string) {
  await dlg.getByPlaceholder("e.g. Paracetamol").last().fill(name);
  await dlg.getByPlaceholder("e.g. 500 mg").last().fill("500 mg");
  await dlg.getByRole("button", { name: "Dose BD" }).last().click();
  await dlg.getByRole("button", { name: "5 days", exact: true }).last().click();
  await dlg.getByRole("button", { name: "After Food" }).last().click();
  await dlg.getByRole("button", { name: "Save Medicine", exact: true }).last().click();
}

async function saveRx(page: Page, dlg: Locator) {
  await dlg.getByRole("button", { name: "Save Prescription" }).click();
  await expect(page.getByText("Prescription added")).toBeVisible({ timeout: 30_000 });
  // The slip preview opens after saving; closing it returns to the list.
  const slip = page.getByRole("dialog").first();
  await slip.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
  for (let i = 0; i < 5 && !/\/admin\/prescriptions$/.test(page.url()); i++) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
  }
  await expect(page).toHaveURL(/\/admin\/prescriptions$/);
}

async function openNewRxPage(page: Page, url = "/admin/prescriptions/new"): Promise<Locator> {
  await page.goto(url);
  await expect(page.getByRole("heading", { name: "New prescription", level: 1 })).toBeVisible({ timeout: 45_000 });
  return page.getByRole("main");
}

test("rx autofill from the appointment: complaint, vitals, In person, last-diagnosis chip", async ({ page }) => {
  test.setTimeout(240_000);
  const errs = watchErrors(page);
  const p = await createPatient({ name: `Af Patient ${uniq()}` });
  const complaint = `Fever for 3 days ${uniq()}`;
  const appt = await todayAppointment(p, complaint);

  // (2) Record vitals from the Appointments page.
  await page.goto("/admin/appointments");
  // Earlier runs leave appointments behind, so the new one can be on a later page.
  await page.getByPlaceholder("Search patient or service...").fill(p.name);
  await page.getByRole("button", { name: `Actions for ${p.name}` }).filter({ visible: true }).first().click({ timeout: 45_000 });
  await page.getByRole("menuitem", { name: "Record vitals" }).click();
  const dialog = page.getByRole("dialog", { name: "Record vitals" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel(/^Temperature/)).toBeEnabled();

  // A Celsius-looking temperature shows the hint and blocks saving.
  await dialog.getByLabel(/^Temperature/).fill("37");
  await expect(dialog.getByText(/looks like °C/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save vitals" })).toBeDisabled();

  await dialog.getByLabel(/^Blood pressure/).fill("120/80");
  await dialog.getByLabel(/^Pulse/).fill("72");
  await dialog.getByLabel(/^Temperature/).fill("98.6");
  await dialog.getByLabel(/^SpO2/).fill("98");
  await expect(dialog.getByText(/looks like °C/)).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Save vitals" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Save vitals" }).click();
  await expect(page.getByText("Vitals saved")).toBeVisible({ timeout: 30_000 });
  await expect(dialog).toBeHidden();

  // (3) Prescribe through the app's own link.
  await page.getByRole("button", { name: `View appointment for ${p.name}` }).first().click();
  await page.getByRole("link", { name: "Write prescription" }).click();
  await expect(page).toHaveURL(/\/admin\/prescriptions\/new/);
  const main = page.getByRole("main");
  await expect(page.getByRole("heading", { name: "New prescription", level: 1 })).toBeVisible({ timeout: 45_000 });
  await expect(main.getByRole("combobox", { name: new RegExp(`^Patient: ${p.name}`) })).toBeVisible({ timeout: 45_000 });
  await expect(main.getByRole("combobox", { name: "Consultation type" })).toContainText("In person");
  await expect(main.locator("#new-rx-complaint")).toHaveValue(complaint, { timeout: 30_000 });
  await expect(main.locator("#new-rx-vital-blood_pressure")).toHaveValue("120/80");
  await expect(main.locator("#new-rx-vital-pulse")).toHaveValue("72");
  await expect(main.locator("#new-rx-vital-temperature")).toHaveValue("98.6");
  await expect(main.locator("#new-rx-vital-spo2")).toHaveValue("98");
  await expect(main.getByText(/From the appointment/)).toBeVisible();
  // No diagnosis is ever copied in on its own.
  await expect(main.locator("#new-rx-diagnosis")).toHaveValue("");

  // Edit one vital, add a diagnosis and a medicine, save.
  await main.locator("#new-rx-vital-pulse").fill("80");
  const diagnosis = `Viral fever ${uniq()}`;
  await main.locator("#new-rx-diagnosis").fill(diagnosis);
  await fillMedicine(main, `Afmed${uniq()}`);
  await saveRx(page, main);

  const api = await ownerApi();
  const { data: rx, error } = await api.from("prescriptions").select("extra, consult_mode, appointment_id, diagnosis")
    .eq("doctor_id", CLINIC_ID).eq("patient_id", p.id).order("created_at", { ascending: false }).limit(1).single();
  expect(error).toBeNull();
  const saved = rx as { extra: Record<string, unknown> | null; consult_mode: string | null; appointment_id: string | null; diagnosis: string | null };
  expect(saved.appointment_id).toBe(appt.id);
  expect(saved.consult_mode).toBe("in_person");
  expect(saved.diagnosis).toBe(diagnosis);
  expect(String(saved.extra?.sys_vital_pulse)).toBe("80");
  expect(saved.extra?.sys_vital_blood_pressure).toBe("120/80");
  expect(saved.extra?.sys_complaint).toBe(complaint);

  // (4) New prescription for the same patient: the "Last time" chip, filled only on tap.
  const main2 = await openNewRxPage(page);
  await main2.locator("#new-rx-patient").click();
  await page.getByRole("combobox", { name: "Search patients" }).or(page.getByLabel("Search patients")).first().fill(p.name);
  await page.getByRole("option", { name: `${p.name} (${p.phone})` }).click({ timeout: 30_000 });
  const chip = main2.getByLabel("Last diagnosis");
  await expect(chip).toBeVisible({ timeout: 30_000 });
  await expect(chip).toContainText(`Last time: ${diagnosis}`);
  await expect(chip).toContainText(/\(\d{2}\/\d{2}\/\d{4}\)/);
  await expect(main2.locator("#new-rx-diagnosis")).toHaveValue("");
  await chip.getByRole("button", { name: "Use" }).click();
  await expect(main2.locator("#new-rx-diagnosis")).toHaveValue(diagnosis);
  await expect(chip).toBeHidden();

  // (5) Opened without an appointment, In person is still the default.
  const main3 = await openNewRxPage(page);
  await expect(main3.getByRole("combobox", { name: "Consultation type" })).toContainText("In person");

  expect(errs.list().filter((e) => e.startsWith("pageerror")), "uncaught page errors").toEqual([]);
});
