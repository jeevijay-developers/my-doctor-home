// Mirrors the schema in supabase/migrations/20261203110000_pharmacy_03_inventory.sql —
// keep these in sync by hand if that migration's shapes change.

export type StockMovementType =
  | 'grn_receipt'
  | 'sale'
  | 'return_in'
  | 'return_out'
  | 'adjustment'
  | 'expiry_writeoff';

const STOCK_MOVEMENT_TYPES: readonly StockMovementType[] = [
  'grn_receipt',
  'sale',
  'return_in',
  'return_out',
  'adjustment',
  'expiry_writeoff',
];

export function isStockMovementType(value: string): value is StockMovementType {
  return (STOCK_MOVEMENT_TYPES as readonly string[]).includes(value);
}

export interface PharmacyBatch {
  id: string;
  doctorId: string;
  itemId: string;
  batchNumber: string;
  expiryDate: string; // ISO date, e.g. "2027-06-30"
  manufacturingDate: string | null;
  mrp: number;
  costPrice: number;
  stockQty: number;
  grnLineId: string | null;
  shelfLocation: string | null;
  createdAt: string;
}

// Return shape of get_fefo_batches(_item_id, _qty_needed).
export interface FefoBatchRow {
  batchId: string;
  batchNumber: string;
  expiryDate: string;
  availableQty: number;
  mrp: number;
}

// Return shape of get_reorder_alerts(_doctor_id).
export interface ReorderAlertRow {
  itemId: string;
  itemName: string;
  currentStock: number;
  reorderLevel: number;
  reorderQty: number;
}
