import { supabase } from "@/integrations/supabase/client";
import type { ReorderAlertRow } from "./inventoryTypes";

// Mirrors supabase/migrations/20261203110000_pharmacy_03_inventory.sql.

export type ExpiryStatus = "expired" | "critical" | "warning" | "ok";

export interface InventoryItem {
  id: string;
  name: string;
  reorder_level: number;
  strength?: string | null;
  form?: string | null;
}

export interface InventoryBatch {
  id: string;
  item_id: string;
  batch_number: string;
  expiry_date: string;
  mrp: number;
  stock_qty: number;
  shelf_location: string | null;
}

export interface StockMovement {
  id: string;
  movement_type: string;
  qty_delta: number;
  reason: string | null;
  created_at: string;
}

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 330 * 60_000;

/** Calendar day (YYYY-MM-DD) in IST for an instant. */
export function istDateString(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

const dayNumber = (iso: string) => Math.floor(Date.parse(iso.slice(0, 10) + "T00:00:00Z") / DAY_MS);

export function daysUntil(expiryDate: string, today: string): number {
  return dayNumber(expiryDate) - dayNumber(today);
}

export function expiryStatus(expiryDate: string, today: string = istDateString()): ExpiryStatus {
  const d = daysUntil(expiryDate, today);
  if (d < 0) return "expired";
  if (d <= 30) return "critical";
  if (d <= 90) return "warning";
  return "ok";
}

export interface StockSummary {
  item: InventoryItem;
  sellableQty: number;
  expiredQty: number;
  batchCount: number;
  nearestExpiry: string | null;
  lowStock: boolean;
}

export function summarizeStock(
  items: InventoryItem[],
  batches: InventoryBatch[],
  today: string = istDateString(),
): StockSummary[] {
  const byItem = new Map<string, InventoryBatch[]>();
  for (const b of batches) {
    const list = byItem.get(b.item_id);
    if (list) list.push(b);
    else byItem.set(b.item_id, [b]);
  }
  return items.map((item) => {
    const list = byItem.get(item.id) ?? [];
    let sellableQty = 0;
    let expiredQty = 0;
    let nearestExpiry: string | null = null;
    for (const b of list) {
      const qty = Number(b.stock_qty);
      if (expiryStatus(b.expiry_date, today) === "expired") {
        expiredQty += qty;
        continue;
      }
      sellableQty += qty;
      if (qty > 0 && (nearestExpiry === null || b.expiry_date < nearestExpiry)) nearestExpiry = b.expiry_date;
    }
    return {
      item,
      sellableQty,
      expiredQty,
      batchCount: list.length,
      nearestExpiry,
      lowStock: sellableQty < Number(item.reorder_level),
    };
  });
}

export interface AdjustmentCheck {
  ok: boolean;
  error?: string;
}

export function validateAdjustment(input: { delta: number; reason: string; currentStock?: number }): AdjustmentCheck {
  const { delta, currentStock } = input;
  if (!Number.isFinite(delta) || delta === 0) return { ok: false, error: "Enter a non-zero quantity (use a minus sign to remove stock)." };
  const reason = input.reason.trim();
  if (reason.length < 3) return { ok: false, error: "A reason of at least 3 characters is required." };
  if (reason.length > 200) return { ok: false, error: "The reason must be 200 characters or fewer." };
  if (currentStock !== undefined && currentStock + delta < 0) {
    return { ok: false, error: `Stock cannot go below zero (current stock is ${currentStock}).` };
  }
  return { ok: true };
}

const ERROR_TEXT: Record<string, string> = {
  INSUFFICIENT_STOCK: "That would take stock below zero.",
  FORBIDDEN: "You do not have permission to adjust stock.",
  REASON_REQUIRED: "A reason is required for every adjustment.",
  BATCH_NOT_FOUND: "Batch not found. It may have been removed; refresh and try again.",
  INVALID_QTY: "Enter a valid, non-zero quantity.",
  STOCK_QTY_LOCKED: "Stock can only be changed through an adjustment.",
};

export function inventoryErrorMessage(err: unknown): string {
  const msg = typeof err === "string" ? err : ((err as { message?: string } | null)?.message ?? "");
  for (const code of Object.keys(ERROR_TEXT)) if (msg.includes(code)) return ERROR_TEXT[code];
  return "Something went wrong. Please try again.";
}

// ---- API wrappers -------------------------------------------------------

export async function fetchInventoryItems(doctorId: string): Promise<InventoryItem[]> {
  const { data, error } = await supabase
    .from("pharmacy_items")
    .select("id, name, reorder_level, strength, form")
    .eq("doctor_id", doctorId)
    .eq("is_active", true)
    .order("name");
  if (error) throw error;
  return (data ?? []) as InventoryItem[];
}

export async function fetchBatches(doctorId: string): Promise<InventoryBatch[]> {
  const { data, error } = await supabase
    .from("pharmacy_batches")
    .select("id, item_id, batch_number, expiry_date, mrp, stock_qty, shelf_location")
    .eq("doctor_id", doctorId)
    .order("expiry_date");
  if (error) throw error;
  return (data ?? []) as InventoryBatch[];
}

export async function fetchMovements(batchId: string): Promise<StockMovement[]> {
  const { data, error } = await supabase
    .from("pharmacy_stock_movements")
    .select("id, movement_type, qty_delta, reason, created_at")
    .eq("batch_id", batchId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as StockMovement[];
}

export async function fetchReorderAlerts(doctorId: string): Promise<ReorderAlertRow[]> {
  const { data, error } = await supabase.rpc("get_reorder_alerts", { _doctor_id: doctorId });
  if (error) throw error;
  return (data ?? []).map((r) => ({
    itemId: r.item_id,
    itemName: r.item_name,
    currentStock: Number(r.current_stock),
    reorderLevel: Number(r.reorder_level),
    reorderQty: Number(r.reorder_qty),
  }));
}

export async function adjustStock(batchId: string, delta: number, reason: string): Promise<void> {
  const { error } = await supabase.rpc("adjust_stock", {
    _batch_id: batchId,
    _qty_delta: delta,
    _reason: reason.trim(),
  });
  if (error) throw error;
}
