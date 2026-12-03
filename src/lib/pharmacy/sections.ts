// The pharmacy pages and who may open them. Mirrors the PermissionGate on each route in
// AdminDashboard.tsx (the route gate is the real check; this only decides which links to show).
export interface PharmacySection {
  key: string;
  label: string;
  path: string; // absolute
  description: string;
  permission: "pharmacy.view" | "pharmacy.manage";
}

export const PHARMACY_SECTIONS: readonly PharmacySection[] = [
  { key: "catalog", label: "Catalog", path: "/admin/pharmacy/catalog", permission: "pharmacy.view",
    description: "Medicines, GST rates and CSV import." },
  { key: "inventory", label: "Inventory", path: "/admin/pharmacy/inventory", permission: "pharmacy.view",
    description: "Stock by batch, expiry and reorder alerts." },
  { key: "sales", label: "Sales", path: "/admin/pharmacy/sales", permission: "pharmacy.view",
    description: "Counter sales, prescription dispensing and returns." },
  { key: "purchase-orders", label: "Purchase orders", path: "/admin/pharmacy/purchase-orders", permission: "pharmacy.view",
    description: "Order from suppliers and receive stock." },
  { key: "suppliers", label: "Suppliers", path: "/admin/pharmacy/suppliers", permission: "pharmacy.view",
    description: "Supplier details and licences." },
  { key: "reports", label: "Reports", path: "/admin/pharmacy/reports", permission: "pharmacy.view",
    description: "Sales, GST, margin and stock reports." },
  { key: "compliance", label: "Compliance", path: "/admin/pharmacy/compliance", permission: "pharmacy.view",
    description: "Licence expiry, Schedule H1 and NDPS registers, inspection pack." },
  { key: "recall", label: "Batch recall", path: "/admin/pharmacy/recall", permission: "pharmacy.manage",
    description: "Block a batch and notify the patients who bought it." },
];

export function visiblePharmacySections(can: (permission: string) => boolean): PharmacySection[] {
  return PHARMACY_SECTIONS.filter((s) => can(s.permission));
}
