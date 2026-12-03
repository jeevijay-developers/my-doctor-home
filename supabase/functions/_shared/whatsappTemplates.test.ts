import { describe, it, expect } from "vitest";
import {
  WHATSAPP_TEMPLATES, amountParam, buildCheckupReminder, buildPharmacyBatchRecall, buildPrescriptionReady, buildTemplate, doctorParam,
  formatDateLabel, formatTimeLabel, manageSuffix, safeParam, templateNeedsAppointment, whatsappRecipient,
} from "./whatsappTemplates";

describe("whatsappTemplates", () => {
  it("defines all 14 approved templates plus the pharmacy recall", () => {
    expect(Object.keys(WHATSAPP_TEMPLATES)).toHaveLength(15);
  });

  it("formats dates and the mixed time_slot formats found in the data", () => {
    expect(formatDateLabel("2026-11-28")).toBe("28 Nov 2026");
    expect(formatDateLabel("2026-11-27T20:00:00Z")).toBe("28 Nov 2026"); // 01:30 IST next day
    expect(formatDateLabel("nope")).toBeNull();
    expect(formatTimeLabel("09:00")).toBe("9:00 AM");
    expect(formatTimeLabel("13:35:00")).toBe("1:35 PM");
    expect(formatTimeLabel("00:15")).toBe("12:15 AM");
    expect(formatTimeLabel("10:00 AM")).toBe("10:00 AM");
    expect(formatTimeLabel("10:00 pm")).toBe("10:00 PM");
    expect(formatTimeLabel("25:00")).toBeNull();
  });

  it("never returns an empty or multi-line parameter", () => {
    expect(safeParam("", "Patient")).toBe("Patient");
    expect(safeParam("  ", "")).toBe("-");
    expect(safeParam("A\nB\t C     D", "x")).toBe("A B C D");
  });

  it("drops a typed Dr. prefix from the doctor name", () => {
    expect(doctorParam("Dr. Anil Sharma")).toBe("Anil Sharma");
    expect(doctorParam("dr Anil")).toBe("Anil");
    expect(doctorParam("Drake Ram")).toBe("Drake Ram");
    expect(doctorParam(null)).toBe("your doctor");
  });

  it("normalizes phone numbers like whatsappNumber() in the web app", () => {
    expect(whatsappRecipient("98765 43210")).toBe("919876543210");
    expect(whatsappRecipient("+91 98765-43210")).toBe("919876543210");
    expect(whatsappRecipient("09876543210")).toBe("919876543210");
    expect(whatsappRecipient("+44 7700 900123")).toBe("447700900123");
    expect(whatsappRecipient("12345")).toBeNull();
    expect(whatsappRecipient(null)).toBeNull();
  });

  it("formats amounts without the rupee sign", () => {
    expect(amountParam(500)).toBe("500");
    expect(amountParam(1500)).toBe("1,500");
    expect(amountParam(499.5)).toBe("499.50");
    expect(amountParam(null)).toBe("0");
  });

  it("builds the manage-booking button suffix with the token only (never the phone)", () => {
    expect(manageSuffix("sharma-clinic", "AB12CD3")).toBe("sharma-clinic/manage?token=AB12CD3");
    expect(manageSuffix("sharma-clinic", null)).toBe("sharma-clinic/manage");
  });

  it("checks the parameter count and the button", () => {
    expect(() => buildTemplate("review_request", ["Ravi"], "slug")).toThrow(/2 body parameters/);
    expect(() => buildTemplate("review_request", ["Ravi", "Rao"], "")).toThrow(/button/);
    const t = buildTemplate("online_consultation_reminder", ["Ravi", "Rao", "28 Nov 2026", "9:00 AM", "https://zoom.us/j/1"], "ignored");
    expect(t.buttonUrlParam).toBeNull();
    expect(t.preview).toContain("Join link: https://zoom.us/j/1");
  });

  it("sends the names approved in WhatsApp Manager", () => {
    const confirmed = buildTemplate("appointment_confirmed", ["a", "b", "c", "d", "e", "f", "g"], "s/manage?token=X");
    expect(confirmed.templateName).toBe("appointment_confirmed");
    expect(confirmed.metaTemplateName).toBe("doctylia_appointment_confirmed");
    expect(buildTemplate("appointment_booking_received", ["a", "b", "c", "d", "e", "f"], "s").metaTemplateName)
      .toBe("doctylia_appointment_request");
    expect(buildTemplate("review_request", ["a", "b"], "s").metaTemplateName).toBe("review_request");
  });

  it("sends no button for appointment_rescheduled (approved without one)", () => {
    expect(buildTemplate("appointment_rescheduled", ["a", "b", "c", "d", "e"], "s/manage").buttonUrlParam).toBeNull();
  });

  it("keeps the prescription token out of the stored preview", () => {
    const token = "a".repeat(64);
    const t = buildPrescriptionReady("Asha", "Dr. Rao", "2026-11-28", token);
    expect(t.templateName).toBe("prescription_ready");
    expect(t.bodyParams).toEqual(["Asha", "Rao", "28 Nov 2026"]);
    expect(t.buttonUrlParam).toBe(token);
    expect(t.preview).not.toContain(token);
  });

  it("builds the checkup reminder in the approved order", () => {
    const t = buildCheckupReminder("Asha", "Rao", "2026-12-05", "rao-clinic");
    expect(t.bodyParams).toEqual(["Asha", "Rao", "5 Dec 2026"]);
    expect(t.buttonUrlParam).toBe("rao-clinic");
    expect(t.languageCode).toBe("en");
  });
});

describe("pharmacy_batch_recall template", () => {
  it("has exactly 2 body params and no button", () => {
    expect(WHATSAPP_TEMPLATES.pharmacy_batch_recall.params).toBe(2);
    expect(WHATSAPP_TEMPLATES.pharmacy_batch_recall.hasButton).toBe(false);
  });

  it("never includes a medicine or batch detail in the rendered preview", () => {
    const built = buildPharmacyBatchRecall("Asha Patel", "Sunrise Clinic");
    expect(built.preview).toContain("Asha Patel");
    expect(built.preview).toContain("Sunrise Clinic");
    expect(built.buttonUrlParam).toBeNull();
    expect(built.preview.toLowerCase()).not.toMatch(/batch|tablet|\bmg\b|capsule|syrup/);
  });

  it("falls back to safe defaults for missing names", () => {
    const built = buildPharmacyBatchRecall(null, null);
    expect(built.preview).toContain("Patient");
    expect(built.preview).toContain("the clinic");
  });

  it("templateNeedsAppointment is false only for the pharmacy recall", () => {
    expect(templateNeedsAppointment("pharmacy_batch_recall")).toBe(false);
    expect(templateNeedsAppointment("appointment_confirmed")).toBe(true);
    expect(templateNeedsAppointment("prescription_ready")).toBe(true);
  });
});
