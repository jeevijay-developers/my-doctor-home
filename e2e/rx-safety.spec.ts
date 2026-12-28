// Smart e-prescribing (erx): patient safety. Clinical flags, drug allergies, the allergy/flags strip, the safety panel
// in the prescription form (allergy block, food allergy, duplicate therapy, look-alike names, network failure, footer)
// and the safety re-check in the dispense dialog. Runs as the test clinic owner against the development database.
import { test, expect, type Page, type Locator } from "@playwright/test";
import { ownerApi, createPatient, addAllergy, uniq, watchErrors, CLINIC_ID } from "./helpers";

test.setTimeout(150_000);

const LONG = { timeout: 45_000 };

/** Opens the New prescription page with the patient already chosen (returns the page body to search in). */
async function openRx(page: Page, patientId: string): Promise<Locator> {
  await page.goto(`/admin/prescriptions/new?patient=${patientId}`);
  const dlg = page.getByRole("main");
  await expect(dlg).toBeVisible(LONG);
  await expect(dlg.getByRole("combobox", { name: /^Patient: / })).toBeVisible(LONG);
  return dlg;
}

/** Adds a medicine line typed as free text and saves the line. */
async function addMedicine(dlg: Locator, name: string, strength: string) {
  // The form opens with one empty line; use it, else add a line.
  const boxes = dlg.getByPlaceholder("e.g. Paracetamol");
  if ((await boxes.count()) === 0 || (await boxes.last().inputValue()) !== "") {
    await dlg.getByRole("button", { name: "Add Medicine" }).click();
  }
  const nameBox = dlg.getByPlaceholder("e.g. Paracetamol").last();
  await nameBox.fill(name);
  const strengthBox = dlg.getByPlaceholder("e.g. 500 mg").last();
  await strengthBox.click(); // blur closes any suggestion list
  await strengthBox.fill(strength);
  await dlg.getByRole("button", { name: "Dose BD" }).last().click();
  await dlg.getByRole("button", { name: "5 days" }).last().click();
  await dlg.getByRole("button", { name: "After Food" }).last().click();
  await dlg.getByRole("button", { name: "Save Medicine" }).last().click();
}

const panelOf = (dlg: Locator) => dlg.getByRole("region", { name: "Safety checks" });

/** Waits until the server check has answered (the footer stops saying "Checking…"). */
async function waitChecked(dlg: Locator) {
  const panel = panelOf(dlg);
  await expect(panel).toBeVisible(LONG);
  await expect(panel).not.toContainText("Checking allergies and clinical rules", LONG);
  return panel;
}

const pageErrors = (list: string[]) => list.filter((e) => e.startsWith("pageerror"));

test("1. Clinical flags on the Overview save and persist after reload", async ({ page }) => {
  const errs = watchErrors(page);
  const p = await createPatient({ gender: "female", name: `E2E Flags ${uniq()}` });
  await page.goto(`/admin/patients/${p.id}`);
  const preg = page.getByLabel("Pregnancy");
  await expect(preg).toBeEnabled(LONG);
  await preg.selectOption("yes");
  await page.getByRole("switch", { name: "Breastfeeding" }).click();
  await page.getByLabel("Kidney function").selectOption("moderate");
  await page.getByRole("button", { name: "Save flags" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible(LONG);

  await page.reload();
  await expect(page.getByLabel("Pregnancy")).toBeEnabled(LONG);
  await expect(page.getByLabel("Pregnancy")).toHaveValue("yes");
  await expect(page.getByRole("switch", { name: "Breastfeeding" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByLabel("Kidney function")).toHaveValue("moderate");

  const api = await ownerApi();
  const { data } = await api.from("patient_clinical_flags").select("pregnancy, lactating, kidney").eq("patient_id", p.id).maybeSingle();
  expect(data).toEqual({ pregnancy: "yes", lactating: true, kidney: "moderate" });
  expect(pageErrors(errs.list())).toEqual([]);
});

test("2. Allergies tab: add a drug allergy, link it to the drug list, clear the link", async ({ page }) => {
  const errs = watchErrors(page);
  const p = await createPatient({ name: `E2E Allergy ${uniq()}` });
  await page.goto(`/admin/patients/${p.id}`);
  await page.getByRole("button", { name: /Allergies/ }).first().click();
  await page.getByRole("button", { name: "Add Allergy" }).click();
  const dlg = page.getByRole("dialog", { name: "Add Allergy" });
  await dlg.getByPlaceholder("e.g. Penicillin").fill("Amoxicillin");
  await dlg.getByRole("button", { name: "Add Record" }).click();
  await expect(dlg).toBeHidden(LONG);

  await page.getByRole("button", { name: "Link Amoxicillin to drug master" }).click(LONG);
  await page.getByRole("textbox", { name: "Search drug master" }).fill("amoxicillin 500");
  // The drug list is large: narrow it to the 500 mg rows, then pick one that really is "Amoxicillin 500 mg ...".
  const options = page.getByRole("button", { name: /^Amoxicillin 500 mg/ });
  await expect(options.first()).toBeVisible(LONG);
  const option = options.first();
  await option.click();
  await expect(page.getByText(/^Linked: Amoxicillin/)).toBeVisible(LONG);

  const api = await ownerApi();
  const read = async () => (await api.from("patient_allergies").select("drug_id, allergy_type").eq("patient_id", p.id).single()).data;
  const linked = await read();
  expect(linked?.allergy_type).toBe("drug");
  expect(linked?.drug_id).toBeTruthy();

  await page.getByRole("button", { name: "Clear drug link for Amoxicillin" }).click();
  await expect(page.getByRole("button", { name: "Link Amoxicillin to drug master" })).toBeVisible(LONG);
  expect((await read())?.drug_id).toBeNull();
  expect(pageErrors(errs.list())).toEqual([]);
});

test("3. Allergy/flags strip in the prescription form", async ({ page }) => {
  const errs = watchErrors(page);
  const clean = await createPatient({ name: `E2E NoAllergy ${uniq()}` });
  let dlg = await openRx(page, clean.id);
  const strip = () => dlg.getByLabel("Patient allergies and flags");
  await expect(strip()).toContainText("No allergies recorded", LONG);

  const p = await createPatient({ gender: "female", name: `E2E Strip ${uniq()}` });
  await addAllergy(p.id, { name: "Amoxicillin", severity: "severe" });
  const api = await ownerApi();
  const { error } = await api.rpc("set_patient_clinical_flags", { _patient_id: p.id, _pregnancy: "yes", _lactating: true, _kidney: "severe" });
  expect(error).toBeNull();
  dlg = await openRx(page, p.id);
  await expect(strip()).toContainText("Allergy: Amoxicillin (severe)", LONG);
  await expect(strip()).toContainText("Pregnant");
  await expect(strip()).toContainText("Lactating");
  await expect(strip()).toContainText("Kidney: severe");
  await expect(strip()).not.toContainText("No allergies recorded");
  expect(pageErrors(errs.list())).toEqual([]);
});

test("4. Allergy block needs a reason; the reason is stored on the prescription", async ({ page }) => {
  const errs = watchErrors(page);
  const p = await createPatient({ name: `E2E Block ${uniq()}` });
  await addAllergy(p.id, { name: "Amoxicillin", severity: "severe" });
  const dlg = await openRx(page, p.id);
  await addMedicine(dlg, "Amoxicillin", "500 mg");
  const panel = await waitChecked(dlg);
  const serious = panel.getByRole("list", { name: "Serious" });
  await expect(serious).toContainText(/amoxicillin/i, LONG);
  const save = dlg.getByRole("button", { name: "Save Prescription" });
  await expect(save).toBeDisabled();
  await expect(dlg.getByText("Write a reason for each serious safety alert to save.")).toBeVisible();

  const reason = `Tolerated before ${uniq()}`;
  await panel.getByRole("textbox", { name: /Reason to continue/ }).fill(reason);
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText("Prescription added")).toBeVisible(LONG);

  const api = await ownerApi();
  await expect.poll(async () => (await api.from("prescriptions").select("id").eq("patient_id", p.id)).data?.length ?? 0, LONG).toBe(1);
  const { data } = await api.from("prescriptions").select("safety").eq("patient_id", p.id).single();
  const safety = (data as { safety: { alerts: { code: string; tier: string }[]; overrides: { code: string; reason: string }[] } }).safety;
  expect(safety.alerts.some((a) => a.code === "ALLERGY_DIRECT" && a.tier === "block")).toBe(true);
  expect(safety.overrides).toEqual([expect.objectContaining({ code: "ALLERGY_DIRECT", reason })]);
  expect(pageErrors(errs.list())).toEqual([]);
});

test("5. A food allergy never triggers on medicines", async ({ page }) => {
  const errs = watchErrors(page);
  const p = await createPatient({ name: `E2E Food ${uniq()}` });
  await addAllergy(p.id, { name: "Paracetamol", type: "food", severity: "severe" });
  const dlg = await openRx(page, p.id);
  await expect(dlg.getByLabel("Patient allergies and flags")).toContainText("Allergy (food): Paracetamol", LONG);
  await addMedicine(dlg, "Paracetamol", "500 mg");
  const panel = await waitChecked(dlg);
  await expect(panel.getByRole("list", { name: "Serious" })).toHaveCount(0);
  await expect(dlg.getByRole("button", { name: "Save Prescription" })).toBeEnabled();
  expect(pageErrors(errs.list())).toEqual([]);
});

test("6. Same active ingredient twice gives a duplicate-therapy alert", async ({ page }) => {
  const errs = watchErrors(page);
  const p = await createPatient({ name: `E2E Dup ${uniq()}` });
  const dlg = await openRx(page, p.id);
  await addMedicine(dlg, "Paracetamol", "500 mg");
  await addMedicine(dlg, "Paracetamol", "650 mg");
  const panel = await waitChecked(dlg);
  await expect(panel.getByRole("list", { name: "Warning" })).toContainText(/same medicine|more than once/i, LONG);
  expect(pageErrors(errs.list())).toEqual([]);
});

test("7. Look-alike names on one slip give an info alert", async ({ page }) => {
  const errs = watchErrors(page);
  const p = await createPatient({ name: `E2E LASA ${uniq()}` });
  const dlg = await openRx(page, p.id);
  await addMedicine(dlg, "Hydroxyzine", "25 mg");
  await addMedicine(dlg, "Hydralazine", "25 mg");
  const panel = await waitChecked(dlg);
  await expect(panel.getByRole("list", { name: "Note" })).toContainText("Look-alike names", LONG);
  await expect(panel.getByRole("list", { name: "Note" })).toContainText(/hydrOXYzine|hydrALAzine/);
  expect(pageErrors(errs.list())).toEqual([]);
});

test("8. Safety check network failure keeps the serious alert and its reason", async ({ page }) => {
  const errs = watchErrors(page);
  const p = await createPatient({ name: `E2E Offline ${uniq()}` });
  await addAllergy(p.id, { name: "Amoxicillin", severity: "severe" });
  const dlg = await openRx(page, p.id);
  await addMedicine(dlg, "Amoxicillin", "500 mg");
  const panel = await waitChecked(dlg);
  await expect(panel.getByRole("list", { name: "Serious" })).toContainText(/amoxicillin/i, LONG);
  const reasonBox = panel.getByRole("textbox", { name: /Reason to continue/ });
  await reasonBox.fill("Tested, tolerated");

  await page.route("**/rpc/check_prescription_safety", (r) => r.abort("failed"));
  // Edit the line: open it, change the strength, save the line.
  await dlg.getByRole("button", { name: "Edit medicine 1" }).click();
  await dlg.getByPlaceholder("e.g. 500 mg").last().fill("250 mg");
  await dlg.getByRole("button", { name: "Save Medicine" }).last().click();

  await expect(panel.getByText("Safety check unavailable.")).toBeVisible(LONG);
  await expect(panel.getByRole("button", { name: "Check again" })).toBeVisible();
  await expect(panel.getByRole("list", { name: "Serious" })).toContainText(/amoxicillin/i);
  // The panel ties a typed reason to its exact line (name + strength): the strength changed, so the serious alert is
  // kept but its reason is empty and Save stays blocked until a reason is typed again.
  const reasonAgain = panel.getByRole("textbox", { name: /Reason to continue/ });
  const save = dlg.getByRole("button", { name: "Save Prescription" });
  await expect(reasonAgain).toHaveValue("");
  await expect(save).toBeDisabled();
  await expect(panel).not.toContainText("You can still save");
  await page.screenshot({ path: "test-results/rx-safety-offline-note.png", fullPage: true });
  await reasonAgain.fill("Tested, tolerated");
  await expect(save).toBeEnabled();

  // Back online: Check again answers and the alert is still there.
  await page.unroute("**/rpc/check_prescription_safety");
  await panel.getByRole("button", { name: "Check again" }).click();
  await expect(panel.getByText("Safety check unavailable.")).toBeHidden(LONG);
  await expect(panel.getByRole("list", { name: "Serious" })).toContainText(/amoxicillin/i);
  expect(pageErrors(errs.list())).toEqual([]);
});

test("9. Panel footer lists the checks that ran and missing patient details", async ({ page }) => {
  const errs = watchErrors(page);
  const p = await createPatient({ name: `E2E Footer ${uniq()}` });
  const dlg = await openRx(page, p.id);
  await addMedicine(dlg, "Paracetamol", "500 mg");
  const panel = await waitChecked(dlg);
  const footer = panel.locator("p.text-muted-foreground").last();
  await expect(footer).toContainText(/duplicate therapy/i, LONG);
  const text = (await footer.textContent()) ?? "";
  test.info().annotations.push({ type: "footer", description: text });
  // It always names the built-in checks. Patient details (age, kidney, pregnancy) are named only when an enabled rule
  // kind needs them (pregnancy / kidney / elderly / dose limits); which kinds are enabled depends on the rules table.
  if (/No clinical rules are active yet/.test(text)) {
    expect(text).toMatch(/only duplicate therapy, allergy and schedule checks ran/);
  } else {
    expect(text).toMatch(/^Checked: duplicate therapy/);
    expect(text).toMatch(/clinical rules? active \(version \d+\)/);
  }
  // A medicine without a drug-list link is named as not checked for schedule limits.
  expect(text).toContain("Schedule not known, so limits by schedule were not checked: Paracetamol 500 mg");
  expect(pageErrors(errs.list())).toEqual([]);
});

test("10. Dispense dialog re-checks safety and warns about look-alikes", async ({ page }) => {
  const errs = watchErrors(page);
  const api = await ownerApi();
  // A catalog item so the dispense dialog has something to match (needs the pharmacy feature on this clinic).
  const tag = uniq();
  const { error: itemErr } = await api.rpc("upsert_pharmacy_item", {
    _id: null, _name: `Amoxicillin E2E ${tag}`, _generic_name: "Amoxicillin", _brand_name: null, _strength: "500 mg",
    _form: "capsule", _hsn_code: null, _manufacturer: null, _schedule_class: "h", _unit_of_measure: "tablet",
    _pack_size: 10, _reorder_level: 0, _reorder_qty: 0, _shelf_location: null, _barcode: "", _max_stock_level: 0,
  });
  test.skip(!!itemErr, `Could not create a pharmacy item: ${itemErr?.message}`);

  const p = await createPatient({ name: `E2E Dispense ${tag}` });
  await addAllergy(p.id, { name: "Amoxicillin", severity: "severe" });
  const line = (name: string, strength: string) => ({ name, strength, morning: 1, afternoon: 0, evening: 1, durationDays: 5, food: "after" });
  const { data: rx, error: rxErr } = await api.from("prescriptions").insert({
    doctor_id: CLINIC_ID, patient_id: p.id, patient_name: p.name, date: new Date().toISOString().slice(0, 10),
    medicines: [line("Amoxicillin", "500 mg"), line("Hydroxyzine", "25 mg"), line("Hydralazine", "25 mg")],
  }).select("id").single();
  expect(rxErr).toBeNull();

  await page.goto("/admin/prescriptions");
  const row = page.getByText(p.name).first();
  await expect(row).toBeVisible(LONG);
  await row.click();
  const dispense = page.getByRole("button", { name: "Dispense", exact: true });
  await expect(dispense, "Dispense button (pharmacy feature + pharmacy.dispense)").toBeVisible(LONG);
  await dispense.click();
  const dd = page.getByRole("dialog", { name: "Dispense from prescription" });
  await expect(dd).toBeVisible(LONG);
  const safety = dd.getByRole("region", { name: "Safety checks" });
  await expect(safety).toBeVisible(LONG);
  await expect(safety).not.toContainText("Checking allergies and clinical rules", LONG);
  await expect(safety.getByRole("list", { name: "Serious" })).toContainText(/amoxicillin/i);
  await expect(safety.getByRole("list", { name: "Note" })).toContainText("Look-alike names");
  // The serious alert on a line matched to a catalog item asks the pharmacist to tick it.
  const tick = safety.getByRole("checkbox", { name: /I have checked this alert/ });
  await expect(tick).toBeVisible();
  await tick.click();
  await expect(tick).toBeChecked();
  test.info().annotations.push({ type: "rx", description: rx?.id ?? "" });
  expect(pageErrors(errs.list())).toEqual([]);
});
