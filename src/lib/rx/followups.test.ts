import { describe, it, expect, vi, beforeEach } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

import {
  fetchFollowupsDue, followupMessage, followupWhatsAppUrl, followupWindow, formatDdMmYyyy, parseFollowupRow,
} from "./followups";

const ROW = {
  prescription_id: "rx1", patient_id: "p1", patient_name: "Asha", phone: "9876543210",
  follow_up_date: "2026-12-30", follow_up_instructions: "Review BP", practitioner_id: "pr1",
  rx_date: "2026-12-20", already_booked: false,
};

beforeEach(() => rpc.mockReset());

describe("followupMessage", () => {
  const text = followupMessage({ patientName: "Asha", doctorName: "Dr. Rao", clinicName: "City Clinic", date: "2026-12-30" });
  it("names the patient, clinic, doctor and the DD/MM/YYYY date", () => {
    expect(text).toBe(
      "Hello Asha, this is a reminder from City Clinic: your follow-up visit with Dr. Rao is due on 30/12/2026. Please book a slot or reply to this message.",
    );
  });
  it("carries no clinical words", () => {
    expect(text).not.toMatch(/diagnos|medicine|tablet|mg\b|instruction|prescri|BP/i);
  });
  it("falls back when the clinic or doctor is blank", () => {
    const t = followupMessage({ patientName: "Asha", doctorName: " ", clinicName: "", date: "2026-12-30" });
    expect(t).toContain("from our clinic");
    expect(t).toContain("with the doctor");
  });
});

describe("formatDdMmYyyy", () => {
  it("reformats ISO dates and leaves others alone", () => {
    expect(formatDdMmYyyy("2026-01-05")).toBe("05/01/2026");
    expect(formatDdMmYyyy("nope")).toBe("nope");
  });
});

describe("followupWhatsAppUrl", () => {
  it("builds a wa.me link with the encoded text and a 91 prefix", () => {
    const url = followupWhatsAppUrl("98765 43210", "Hello & bye");
    expect(url).toBe("https://wa.me/919876543210?text=Hello%20%26%20bye");
  });
  it("is null without a usable phone", () => {
    expect(followupWhatsAppUrl(null, "x")).toBeNull();
    expect(followupWhatsAppUrl("123", "x")).toBeNull();
  });
});

describe("followupWindow", () => {
  it("is 14 days back and 7 or 30 days ahead", () => {
    expect(followupWindow("2026-12-25", 7)).toEqual({ from: "2026-12-11", to: "2027-01-01" });
    expect(followupWindow("2026-12-25", 30)).toEqual({ from: "2026-12-11", to: "2027-01-24" });
  });
});

describe("parseFollowupRow", () => {
  it("parses a row and rejects one without ids or date", () => {
    expect(parseFollowupRow(ROW)?.patient_name).toBe("Asha");
    expect(parseFollowupRow({ ...ROW, follow_up_date: null })).toBeNull();
    expect(parseFollowupRow({ ...ROW, patient_id: undefined })).toBeNull();
  });
});

describe("fetchFollowupsDue", () => {
  const args = { from: "2026-12-11", to: "2027-01-01", today: "2026-12-25", practitionerId: null };
  const byRange = (over: unknown[], up: unknown[]) => async (_fn: string, a?: { _to: string }) =>
    ({ data: a?._to === "2026-12-24" ? over : up, error: null });
  it("reads overdue and upcoming separately with an explicit limit, a missing doctor as explicit null", async () => {
    rpc.mockImplementation(byRange(
      [{ ...ROW, prescription_id: "a", patient_id: "pa", follow_up_date: "2026-12-20" }],
      [{ ...ROW, prescription_id: "b", patient_id: "pb" }],
    ));
    const out = await fetchFollowupsDue(args);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenCalledWith("get_followups_due", { _from: "2026-12-11", _to: "2026-12-24", _practitioner_id: null, _limit: 500 });
    expect(rpc).toHaveBeenCalledWith("get_followups_due", { _from: "2026-12-25", _to: "2027-01-01", _practitioner_id: null, _limit: 500 });
    expect(out.rows.map((r) => r.prescription_id)).toEqual(["a", "b"]);
    expect(out.truncated).toBe(false);
  });
  it("keeps only the newest prescription of a patient seen in both reads", async () => {
    rpc.mockImplementation(byRange(
      [{ ...ROW, prescription_id: "old", rx_date: "2026-12-10", follow_up_date: "2026-12-20" }],
      [{ ...ROW, prescription_id: "new", rx_date: "2026-12-20", follow_up_date: "2026-12-30" }],
    ));
    const out = await fetchFollowupsDue(args);
    expect(out.rows.map((r) => r.prescription_id)).toEqual(["new"]);
  });
  it("prefers the upcoming row when both have the same rx_date", async () => {
    rpc.mockImplementation(byRange(
      [{ ...ROW, prescription_id: "old", rx_date: "2026-12-20", follow_up_date: "2026-12-20" }],
      [{ ...ROW, prescription_id: "new", rx_date: "2026-12-20", follow_up_date: "2026-12-30" }],
    ));
    expect((await fetchFollowupsDue(args)).rows.map((r) => r.prescription_id)).toEqual(["new"]);
  });
  it("reports a full page from the raw reads, and still returns the due-today part when overdue is full", async () => {
    const full = Array.from({ length: 500 }, (_, i) => ({ ...ROW, prescription_id: `o${i}`, patient_id: `po${i}` }));
    rpc.mockImplementation(byRange(full, [{ ...ROW, prescription_id: "today", patient_id: "pt", follow_up_date: "2026-12-25" }]));
    const out = await fetchFollowupsDue(args);
    expect(out.truncated).toBe(true);
    expect(out.rows).toHaveLength(501);
    expect(out.rows.some((r) => r.prescription_id === "today")).toBe(true);
  });
  it("throws on an error so the panel can say the read failed", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    await expect(fetchFollowupsDue({ ...args, practitionerId: "x" })).rejects.toThrow();
  });
  it("throws on a malformed answer", async () => {
    rpc.mockResolvedValue({ data: { not: "a list" }, error: null });
    await expect(fetchFollowupsDue(args)).rejects.toThrow();
  });
});
