import { describe, expect, it } from "vitest";
import { consultFor, writeRxUrl } from "./writeRxLink";

const A = "11111111-1111-4111-8111-111111111111";
const P = "22222222-2222-4222-8222-222222222222";

describe("writeRxUrl", () => {
  it("links an appointment", () => {
    expect(writeRxUrl({ appointmentId: A })).toBe(`/admin/prescriptions?new=1&appointment=${A}`);
  });
  it("adds video consult mode only when asked", () => {
    expect(writeRxUrl({ appointmentId: A, consult: "video" })).toBe(`/admin/prescriptions?new=1&appointment=${A}&consult=video`);
    expect(writeRxUrl({ appointmentId: A, consult: "in_person" })).not.toContain("consult");
  });
  it("links a patient when there is no appointment", () => {
    expect(writeRxUrl({ patientId: P })).toBe(`/admin/prescriptions?new=1&patient=${P}`);
  });
  it("rejects ids that are not uuids", () => {
    expect(writeRxUrl({ appointmentId: "nope" })).toBeNull();
    expect(writeRxUrl({ appointmentId: `${A}&x=1` })).toBeNull();
    expect(writeRxUrl({ patientId: "1 OR 1=1" })).toBeNull();
    expect(writeRxUrl({})).toBeNull();
  });
  it("falls back to a valid patient when the appointment id is bad", () => {
    expect(writeRxUrl({ appointmentId: "bad", patientId: P })).toBe(`/admin/prescriptions?new=1&patient=${P}`);
  });
});

describe("consultFor", () => {
  it("maps online to video only", () => {
    expect(consultFor("online")).toBe("video");
    expect(consultFor("clinic")).toBeUndefined();
    expect(consultFor(null)).toBeUndefined();
  });
});
