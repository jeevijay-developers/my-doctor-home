import { describe, expect, it } from "vitest";
import {
  isAmountMatchingServerPrice,
  resolveAuthoritativePrice,
} from "./commissionSplit";

describe("resolveAuthoritativePrice", () => {
  const clinicService = {
    id: "svc-1",
    price: 750,
    type: "clinic",
    active: true,
  };

  it("uses the service price when it is greater than 0", () => {
    const result = resolveAuthoritativePrice({
      appointmentType: "clinic",
      consultationFee: 400,
      service: clinicService,
    });
    expect(result).toEqual({ ok: true, serverPrice: 750, serverPaise: 75000 });
  });

  it("falls back to the consultation fee when the service price is missing or zero", () => {
    expect(
      resolveAuthoritativePrice({
        appointmentType: "clinic",
        consultationFee: 400,
        service: { ...clinicService, price: 0 },
      }),
    ).toEqual({ ok: true, serverPrice: 400, serverPaise: 40000 });

    expect(
      resolveAuthoritativePrice({
        appointmentType: "clinic",
        consultationFee: "650",
        service: { ...clinicService, price: null },
      }),
    ).toEqual({ ok: true, serverPrice: 650, serverPaise: 65000 });
  });

  it("uses the online fee for online bookings and falls back to the consultation fee", () => {
    expect(
      resolveAuthoritativePrice({
        appointmentType: "online",
        consultationFee: 400,
        onlineFee: 900,
      }),
    ).toEqual({ ok: true, serverPrice: 900, serverPaise: 90000 });

    expect(
      resolveAuthoritativePrice({
        appointmentType: "online",
        consultationFee: 400,
        onlineFee: 0,
      }),
    ).toEqual({ ok: true, serverPrice: 400, serverPaise: 40000 });

    expect(
      resolveAuthoritativePrice({
        appointmentType: "clinic",
        consultationFee: 400,
        onlineFee: 900,
      }),
    ).toEqual({ ok: true, serverPrice: 400, serverPaise: 40000 });
  });

  it("rejects a service whose type does not match the appointment", () => {
    const result = resolveAuthoritativePrice({
      appointmentType: "online",
      consultationFee: 400,
      service: clinicService,
    });
    expect(result).toEqual({
      ok: false,
      error: "SERVICE_TYPE_MISMATCH",
      message: "This service is not available for online consultations.",
    });
  });

  it("accepts a service typed as both and rejects an inactive service", () => {
    expect(
      resolveAuthoritativePrice({
        appointmentType: "online",
        consultationFee: 400,
        service: { ...clinicService, type: "both", price: "1250.5" },
      }),
    ).toEqual({ ok: true, serverPrice: 1250.5, serverPaise: 125050 });

    const inactive = resolveAuthoritativePrice({
      appointmentType: "clinic",
      consultationFee: 400,
      service: { ...clinicService, active: false },
    });
    expect(inactive).toEqual({
      ok: false,
      error: "INVALID_SERVICE",
      message: "The selected service is no longer active.",
    });
  });
});

describe("isAmountMatchingServerPrice", () => {
  it("compares client and server amounts in integer paise", () => {
    expect(isAmountMatchingServerPrice(500, 500)).toBe(true);
    expect(isAmountMatchingServerPrice(500.004, 500)).toBe(true);
    expect(isAmountMatchingServerPrice(499.99, 500)).toBe(false);
    expect(isAmountMatchingServerPrice(Number.NaN, 500)).toBe(false);
  });
});
