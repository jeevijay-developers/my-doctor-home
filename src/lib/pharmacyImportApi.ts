// Shapes and wording for the pharmacy catalog import (see get_pharmacy_import_access and
// import_pharmacy_catalog). Pure, so the dialog and its tests share one set of messages.

export type ImportReason = "ok" | "plan" | "no_permission";

export type ImportAccess = {
  eligible: boolean;
  reason: ImportReason;
  imports_today?: number;
  rows_today?: number;
  max_rows?: number;
  max_per_day?: number;
  max_rows_per_day?: number;
};

// The server may send numbers as strings or leave them out; anything unreadable counts as 0.
const num = (v: unknown): number => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};
const n = (v: unknown) => num(v).toLocaleString("en-IN");

/** The server refuses a JSON payload above this many bytes (octet_length(_rows::text)). */
export const MAX_PAYLOAD_BYTES = 2097152;
export const TOO_LARGE_MESSAGE = "This file is too large to import in one go. Split it into smaller files.";

export function importErrorMessage(code: string, details: Record<string, unknown> = {}): string {
  switch (code) {
    case "NOT_ELIGIBLE":
      return "Importing a drug catalog is available on the Pro and Premium plans with the Pharmacy module enabled.";
    case "DAILY_LIMIT": {
      const hasCounts = ["imports_today", "max_per_day", "rows_today", "max_rows_per_day"].every(
        (k) => details[k] !== undefined && details[k] !== null && Number.isFinite(Number(details[k])),
      );
      if (hasCounts) {
        if (num(details.imports_today) >= num(details.max_per_day)) {
          return `You have reached today's limit of ${n(details.max_per_day)} imports. Please try again tomorrow.`;
        }
        const left = Math.max(0, num(details.max_rows_per_day) - num(details.rows_today));
        return `You can import ${n(left)} more ${left === 1 ? "item" : "items"} in the next 24 hours.`;
      }
      return "You have reached today's import limit. Please try again tomorrow.";
    }
    case "PAYLOAD_INVALID": {
      const max = num(details.max_rows ?? 1000);
      if (details.sent_rows !== undefined && num(details.sent_rows) <= max) return TOO_LARGE_MESSAGE;
      return `A single import can have at most ${n(max)} items.`;
    }
    case "NOT_ALLOWED":
      return "You do not have permission to import the pharmacy catalog.";
    default:
      return "Could not import. Please try again.";
  }
}

const ROW_MESSAGES: Record<string, string> = {
  ROW_INVALID: "This row could not be read.",
  NAME: "The item name must be 2 to 120 characters.",
  FIELD_LENGTH: "A text column is longer than 200 characters.",
  FORM: "The form is not one of the allowed values.",
  SCHEDULE_CLASS: "Schedule Class must be blank, None, H, H1, X, or NDPS.",
  UNIT_OF_MEASURE: "Unit of Measure must be blank, Tablet, ml, Strip, or Unit.",
  PACK_SIZE: "Pack Size must be a positive number.",
  OPENING_STOCK_QTY: "Opening Stock Qty must be a non-negative number.",
  BATCH_NUMBER: "Batch Number is required when there is opening stock.",
  EXPIRY_DATE: "Expiry Date must be a real date when there is opening stock.",
  MRP: "MRP must be a positive number when there is opening stock.",
  COST_PRICE: "Cost Price must be a non-negative number.",
};

export const rowErrorMessage = (code: string): string => ROW_MESSAGES[code] ?? "Could not be saved.";
