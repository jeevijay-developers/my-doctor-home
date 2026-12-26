import { describe, expect, it } from "vitest";
import { PERMISSION_MODULES, PERMISSION_PRESETS, ROUTE_PERMISSIONS, permissionForPath, type PermissionKey } from "./staffPermissions";

const ALL_KEYS = PERMISSION_MODULES.flatMap((m) => m.permissions.map((p) => p.key));

describe("PERMISSION_MODULES", () => {
  it("has unique keys, each prefixed by its module key", () => {
    expect(new Set(ALL_KEYS).size).toBe(ALL_KEYS.length);
    for (const m of PERMISSION_MODULES) {
      for (const p of m.permissions) {
        expect(p.key.startsWith(`${m.key}.`)).toBe(true);
        expect(p.label.trim()).not.toBe("");
      }
    }
  });
  it("module keys are unique", () => {
    const keys = PERMISSION_MODULES.map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("ROUTE_PERMISSIONS", () => {
  it("only references real permission keys", () => {
    for (const r of ROUTE_PERMISSIONS) expect(ALL_KEYS).toContain(r.permission);
  });
  it("prefixes are unique, under /admin and have no trailing slash", () => {
    const prefixes = ROUTE_PERMISSIONS.map((r) => r.prefix);
    expect(new Set(prefixes).size).toBe(prefixes.length);
    for (const p of prefixes) {
      expect(p.startsWith("/admin/")).toBe(true);
      expect(p.endsWith("/")).toBe(false);
    }
  });
  it("every route is gated on a .view permission (entering a page needs only view), except the named exceptions", () => {
    // prescriptions.insights is a read-only report with its own key, narrower than prescriptions.view.
    const EXCEPTIONS: PermissionKey[] = ["prescriptions.insights" as PermissionKey];
    for (const r of ROUTE_PERMISSIONS) {
      expect(r.permission.endsWith(".view") || EXCEPTIONS.includes(r.permission)).toBe(true);
    }
  });
});

describe("permissionForPath", () => {
  it.each(ROUTE_PERMISSIONS.map((r) => [r.prefix, r.permission] as [string, PermissionKey]))("%s -> %s", (prefix, perm) => {
    expect(permissionForPath(prefix)).toBe(perm);
    expect(permissionForPath(`${prefix}/`)).toBe(perm);
    expect(permissionForPath(`${prefix}/some-id`)).toBe(perm);
    expect(permissionForPath(`${prefix}/a/b/c`)).toBe(perm);
  });

  it("does not match sibling paths that merely share a prefix string", () => {
    expect(permissionForPath("/admin/patientsX")).toBeNull();
    expect(permissionForPath("/admin/patients-archive")).toBeNull();
    expect(permissionForPath("/admin/billingx/1")).toBeNull();
    expect(permissionForPath("/admin/staffing")).toBeNull();
  });

  it("returns null for ungated routes", () => {
    expect(permissionForPath("/admin/support")).toBeNull();
    expect(permissionForPath("/admin/profile")).toBeNull();
    expect(permissionForPath("/admin")).toBeNull();
    expect(permissionForPath("/admin/")).toBeNull();
    expect(permissionForPath("/")).toBeNull();
    expect(permissionForPath("")).toBeNull();
  });

  it("resolves nested ids", () => {
    expect(permissionForPath("/admin/patients/6f1c2b7e-0000-0000-0000-000000000000")).toBe("patients.view");
  });

  it("is case-sensitive and anchored at the start", () => {
    expect(permissionForPath("/Admin/patients")).toBeNull();
    expect(permissionForPath("/x/admin/patients")).toBeNull();
    expect(permissionForPath("admin/patients")).toBeNull();
  });

  it("settings is gated on profile.view", () => {
    expect(permissionForPath("/admin/settings")).toBe("profile.view");
  });
});

describe("PERMISSION_PRESETS", () => {
  it("only uses real permission keys, without duplicates", () => {
    for (const keys of Object.values(PERMISSION_PRESETS)) {
      for (const k of keys) expect(ALL_KEYS).toContain(k);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
  it("reception gets no clinical access (no prescriptions.*, no patients.medical_records)", () => {
    const reception = PERMISSION_PRESETS.reception;
    expect(reception.some((k) => k.startsWith("prescriptions."))).toBe(false);
    expect(reception).not.toContain("patients.medical_records");
  });
  it("doctor logins cannot create bookings (reception books for them)", () => {
    expect(PERMISSION_PRESETS.doctor).not.toContain("appointments.create");
    expect(PERMISSION_PRESETS.doctor).toContain("appointments.edit");
  });
  it("/admin/doctors is gated on practitioners.view", () => {
    expect(permissionForPath("/admin/doctors")).toBe("practitioners.view");
  });
});

describe("pharmacy module", () => {
  it("adds a pharmacy module with the four expected keys", () => {
    const pharmacy = PERMISSION_MODULES.find((m) => m.key === "pharmacy");
    expect(pharmacy).toBeDefined();
    expect(pharmacy!.permissions.map((p) => p.key).sort()).toEqual(
      ["pharmacy.dispense", "pharmacy.manage", "pharmacy.purchase", "pharmacy.view"].sort()
    );
  });
  it("pharmacist preset bundles all four pharmacy keys", () => {
    expect([...PERMISSION_PRESETS.pharmacist].sort()).toEqual(
      ["pharmacy.view", "pharmacy.manage", "pharmacy.purchase", "pharmacy.dispense"].sort()
    );
  });
  it("reception gains pharmacy.view and pharmacy.dispense only", () => {
    expect(PERMISSION_PRESETS.reception).toContain("pharmacy.view");
    expect(PERMISSION_PRESETS.reception).toContain("pharmacy.dispense");
    expect(PERMISSION_PRESETS.reception).not.toContain("pharmacy.manage");
    expect(PERMISSION_PRESETS.reception).not.toContain("pharmacy.purchase");
  });
  it("doctor preset gains no pharmacy access", () => {
    expect(PERMISSION_PRESETS.doctor.some((k) => k.startsWith("pharmacy."))).toBe(false);
  });
  it.each([
    "/admin/pharmacy", "/admin/pharmacy/catalog", "/admin/pharmacy/suppliers", "/admin/pharmacy/purchase-orders",
    "/admin/pharmacy/inventory", "/admin/pharmacy/sales", "/admin/pharmacy/compliance", "/admin/pharmacy/reports",
  ])("%s resolves to pharmacy.view", (path) => {
    expect(permissionForPath(path)).toBe("pharmacy.view");
  });
});

// The key arrives through the merge-time hot patch of staffPermissions.ts; these checks bite as soon as it is there.
describe.runIf(ALL_KEYS.includes("prescriptions.insights" as PermissionKey))("prescribing insights permission", () => {
  it("only the doctor preset has it", () => {
    for (const [name, keys] of Object.entries(PERMISSION_PRESETS)) {
      expect(keys.includes("prescriptions.insights" as PermissionKey), name).toBe(name === "doctor");
    }
  });
  it("the insights route resolves to it, ahead of the bare prescriptions prefix", () => {
    expect(permissionForPath("/admin/prescriptions/insights")).toBe("prescriptions.insights");
    expect(permissionForPath("/admin/prescriptions/insights/")).toBe("prescriptions.insights");
    expect(permissionForPath("/admin/prescriptions")).toBe("prescriptions.view");
  });
});
