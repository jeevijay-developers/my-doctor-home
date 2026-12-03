import { beforeEach, describe, expect, it, vi } from "vitest";
import { agingLabel, collectBills, fetchOutstanding, outstandingErrorMessage, parseOutstanding, reminderHref, reminderText } from "./outstanding";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

beforeEach(() => rpc.mockReset());

describe("parseOutstanding", () => {
  it("tolerates null and missing fields", () => {
    const o = parseOutstanding(null);
    expect(o.total_amount).toBe(0);
    expect(o.customers).toEqual([]);
    expect(o.aging.d31_plus).toEqual({ count: 0, amount: 0 });
    expect(o.truncated).toBe(false);
  });
  it("coerces numbers, drops bills without id, defaults the name", () => {
    const o = parseOutstanding({
      total_amount: "300.5", bill_count: 2, customer_count: 1, oldest_days: 12, truncated: true,
      aging: { d0_7: { count: 1, amount: "100" } },
      customers: [{ key: "k", name: "", phone: "9876543210", total: "300.5", bills: [{ id: "b1", amount: "100", days: 3 }, { amount: 5 }] }],
    });
    expect(o.total_amount).toBe(300.5);
    expect(o.aging.d0_7.amount).toBe(100);
    expect(o.customers[0].name).toBe("Walk-in");
    expect(o.customers[0].bills).toHaveLength(1);
    expect(o.customers[0].bill_count).toBe(1);
    expect(o.truncated).toBe(true);
  });
});

describe("rpc wrappers", () => {
  it("fetchOutstanding passes the doctor id", async () => {
    rpc.mockResolvedValue({ data: { total_amount: 5 }, error: null });
    expect((await fetchOutstanding("d1")).total_amount).toBe(5);
    expect(rpc).toHaveBeenCalledWith("get_pharmacy_outstanding", { _doctor_id: "d1" });
  });
  it("collectBills returns the count and throws on error", async () => {
    rpc.mockResolvedValueOnce({ data: 3, error: null });
    expect(await collectBills(["a", "b", "c"], "cash")).toBe(3);
    expect(rpc).toHaveBeenCalledWith("mark_pharmacy_sales_paid", { _sale_ids: ["a", "b", "c"], _method: "cash" });
    rpc.mockResolvedValueOnce({ data: null, error: { message: "ALREADY_PAID" } });
    await expect(collectBills(["a"], "upi")).rejects.toThrow("ALREADY_PAID");
  });
});

describe("messages and helpers", () => {
  it("maps error codes to sentences", () => {
    expect(outstandingErrorMessage(new Error("ALREADY_PAID"))).toMatch(/already paid/);
    expect(outstandingErrorMessage(new Error("TOO_MANY"))).toMatch(/100/);
    expect(outstandingErrorMessage(new Error("weird"))).toBe("weird");
    expect(outstandingErrorMessage("x")).toMatch(/Something went wrong/);
  });
  it("builds the reminder text and link", () => {
    const t = reminderText("Care", { name: "Asha", total: 1250, bill_count: 2 });
    expect(t).toBe("Hello Asha, you have a pending balance of Rs. 1,250 (2 bills) at Care. Please pay at your convenience. Thank you.");
    expect(reminderHref("98765 43210", t)).toBe(`https://wa.me/919876543210?text=${encodeURIComponent(t)}`);
    expect(reminderHref("12345", t)).toBeNull();
    expect(reminderHref(null, t)).toBeNull();
  });
  it("labels ageing", () => {
    expect(agingLabel(0)).toBe("Today");
    expect(agingLabel(1)).toBe("1 day");
    expect(agingLabel(12)).toBe("12 days");
  });
});
