import { describe, expect, it } from "vitest";
import { isOnlineConsultationOffered, servicesWithoutOnlineWhenOff } from "./onlineConsultation";

describe("isOnlineConsultationOffered", () => {
  it("needs the doctor's switch on", () => {
    expect(isOnlineConsultationOffered({ showOnlineConsultation: true, featureEnabled: true })).toBe(true);
    expect(isOnlineConsultationOffered({ showOnlineConsultation: false, featureEnabled: true })).toBe(false);
    expect(isOnlineConsultationOffered({ showOnlineConsultation: null, featureEnabled: true })).toBe(false);
    expect(isOnlineConsultationOffered({ showOnlineConsultation: undefined })).toBe(false);
  });
  it("needs the plan feature when it is known", () => {
    expect(isOnlineConsultationOffered({ showOnlineConsultation: true, featureEnabled: false })).toBe(false);
    expect(isOnlineConsultationOffered({ showOnlineConsultation: true })).toBe(true);
  });
  it("is off for a doctor who takes no online bookings", () => {
    expect(isOnlineConsultationOffered({ showOnlineConsultation: true, featureEnabled: true, doctorOnlineBooking: false })).toBe(false);
    expect(isOnlineConsultationOffered({ showOnlineConsultation: true, featureEnabled: true, doctorOnlineBooking: true })).toBe(true);
  });
});

describe("servicesWithoutOnlineWhenOff", () => {
  const list = [{ type: "clinic" }, { type: "online" }, { type: "both" }, { type: null }];
  it("drops only online-only services when off", () => {
    expect(servicesWithoutOnlineWhenOff(list, false)).toEqual([{ type: "clinic" }, { type: "both" }, { type: null }]);
  });
  it("keeps everything when on, and tolerates null", () => {
    expect(servicesWithoutOnlineWhenOff(list, true)).toHaveLength(4);
    expect(servicesWithoutOnlineWhenOff(null, true)).toEqual([]);
  });
});
