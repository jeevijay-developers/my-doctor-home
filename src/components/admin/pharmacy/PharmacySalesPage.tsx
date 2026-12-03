import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2, Plus, ScanLine, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import { useBarcodeScanner } from "@/hooks/useBarcodeScanner";
import { BarcodeLookupError, lookupItemByBarcode } from "@/lib/pharmacy/barcodeLookup";
import { ScanButton } from "@/components/admin/pharmacy/scan/BarcodeCameraDialog";
import SalePatientPicker from "@/components/admin/pharmacy/sale/SalePatientPicker";
import { patientRequired, saleErrorMessage, useDispensingMode, type SalePatient } from "@/lib/pharmacy/salePatient";
import {
  createOtcSale,
  dispensingErrorMessage,
  returnSaleLine,
  type PaymentMethod,
  type PharmacySaleLineInput,
} from "@/lib/pharmacy/dispensing";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type ItemHit = { id: string; name: string; strength: string | null; form: string };
type CartLine = PharmacySaleLineInput & { name: string };
type SaleRow = {
  id: string;
  created_at: string;
  sale_type: "otc" | "prescription";
  total_amount: number;
  gst_amount: number;
  payment_status: "unpaid" | "paid" | "refunded";
};
type SaleLineRow = { id: string; qty: number; line_total: number; pharmacy_items: { name: string } | null };

const inr = (n: number) => `₹${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const SELECT_CLASS =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

// The pharmacy tables are not in the generated types.ts yet, hence the untyped table handle.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const table = (name: string) => (supabase as unknown as { from: (t: string) => any }).from(name);

const PharmacySalesPage = () => {
  const { visible, loading } = usePharmacyAccess();
  const { can, profile } = useProfile();
  const doctorId = profile?.id ?? null;
  const canDispense = can("pharmacy.dispense");
  const { mode, confirmed } = useDispensingMode(profile?.id);
  const needPatient = patientRequired(mode, confirmed);
  const [patient, setPatient] = useState<SalePatient | null>(null);
  const [patientError, setPatientError] = useState<string | null>(null);

  const [tab, setTab] = useState("new");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<ItemHit[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [method, setMethod] = useState<"" | PaymentMethod>("cash");
  const [reference, setReference] = useState("");
  const [saving, setSaving] = useState(false);

  const [scanText, setScanText] = useState("");
  const [scanMsg, setScanMsg] = useState<{ tone: "ok" | "warn"; text: string; catalogLink?: boolean } | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const cartRef = useRef<CartLine[]>([]);
  cartRef.current = cart;

  const [sales, setSales] = useState<SaleRow[]>([]);
  const [salesLoading, setSalesLoading] = useState(false);
  const [openSale, setOpenSale] = useState<SaleRow | null>(null);

  useEffect(() => {
    const q = query.replace(/[%_,()"'`\\*]/g, " ").trim();
    if (q.length < 2) {
      setHits([]);
      return;
    }
    const t = setTimeout(async () => {
      const { data } = await table("pharmacy_items")
        .select("id, name, strength, form")
        .eq("is_active", true)
        .ilike("name", `%${q}%`)
        .order("name")
        .limit(8);
      setHits((data as unknown as ItemHit[]) ?? []);
    }, 250);
    return () => clearTimeout(t);
  }, [query]);

  const loadSales = useCallback(async () => {
    setSalesLoading(true);
    const { data, error } = await table("pharmacy_sales")
      .select("id, created_at, sale_type, total_amount, gst_amount, payment_status")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) toast.error("Could not load sales");
    setSales((data as unknown as SaleRow[]) ?? []);
    setSalesLoading(false);
  }, []);

  useEffect(() => {
    if (visible && tab === "recent") void loadSales();
  }, [visible, tab, loadSales]);

  useEffect(() => {
    if (!flashId) return;
    const t = setTimeout(() => setFlashId(null), 1200);
    return () => clearTimeout(t);
  }, [flashId]);

  const handleScan = useCallback(
    async (raw: string) => {
      setScanText("");
      const code = raw.trim();
      if (!code || !doctorId) return;
      try {
        const found = await lookupItemByBarcode(doctorId, code);
        if (!found) {
          setScanMsg({ tone: "warn", text: "Barcode not in your catalog", catalogLink: true });
          return;
        }
        const { item } = found;
        const label = [item.name, item.strength].filter(Boolean).join(" ");
        if (!item.is_active) {
          setScanMsg({ tone: "warn", text: `${label} is inactive and cannot be sold` });
          return;
        }
        if (!(item.sellable_qty > 0)) {
          setScanMsg({ tone: "warn", text: `${label} is out of stock` });
          return;
        }
        const existing = cartRef.current.find((l) => l.itemId === item.item_id);
        if (existing && existing.qty + 1 > item.sellable_qty) {
          setScanMsg({ tone: "warn", text: `Only ${item.sellable_qty} of ${label} in stock` });
          return;
        }
        setCart((c) =>
          c.some((l) => l.itemId === item.item_id)
            ? c.map((l) => (l.itemId === item.item_id ? { ...l, qty: l.qty + 1 } : l))
            : [...c, { itemId: item.item_id, name: label, qty: 1 }],
        );
        setFlashId(item.item_id);
        setScanMsg({ tone: "ok", text: `Added ${label}` });
      } catch (e) {
        setScanMsg({ tone: "warn", text: e instanceof BarcodeLookupError ? e.message : "Could not look up the barcode" });
      }
    },
    [doctorId],
  );

  useBarcodeScanner({ enabled: visible && canDispense && tab === "new" && !openSale, onScan: handleScan });

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-7 w-7 animate-spin text-royal" />
      </div>
    );
  }
  if (!visible) {
    return (
      <div className="p-6">
        <h1 className="font-heading font-bold text-xl text-primary">Sales</h1>
        <p className="text-sm text-muted-foreground mt-1">Pharmacy is not available for your account.</p>
      </div>
    );
  }

  const addItem = (h: ItemHit) => {
    setCart((c) => (c.some((l) => l.itemId === h.id) ? c : [...c, { itemId: h.id, name: h.name, qty: 1 }]));
    setQuery("");
    setHits([]);
  };

  const submit = async () => {
    if (needPatient && !patient) {
      setPatientError("Choose the patient for this sale.");
      return;
    }
    setPatientError(null);
    setSaving(true);
    try {
      await createOtcSale(
        patient?.patientId ?? null,
        cart.map(({ itemId, qty }) => ({ itemId, qty })),
        method === "" ? null : method,
        reference.trim() === "" ? null : reference.trim(),
      );
      toast.success("Sale recorded");
      setCart([]);
      setReference("");
      setPatient(null);
      setTab("recent");
    } catch (e) {
      const pe = saleErrorMessage(e);
      if (pe) setPatientError(pe);
      toast.error(dispensingErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <div>
        <h1 className="font-heading font-bold text-xl text-primary">Sales</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Counter sales and returns. Prescriptions are dispensed from the Prescriptions page.
        </p>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="new">New sale</TabsTrigger>
          <TabsTrigger value="recent">Recent sales</TabsTrigger>
        </TabsList>

        <TabsContent value="new" className="space-y-4">
          {!canDispense ? (
            <p className="text-sm text-muted-foreground">You do not have permission to sell medicines.</p>
          ) : (
            <Card className="p-4 space-y-4">
              <div className="space-y-2">
                <label htmlFor="sale-scan" className="text-sm font-medium">
                  Scan barcode
                </label>
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleScan(scanText);
                  }}
                >
                  <div className="relative flex-1">
                    <ScanLine className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <Input
                      id="sale-scan"
                      data-scan-target
                      autoFocus
                      autoComplete="off"
                      inputMode="text"
                      className="pl-9"
                      value={scanText}
                      onChange={(e) => setScanText(e.target.value)}
                      placeholder="Scan with a USB scanner or type the code and press Enter"
                    />
                  </div>
                  <ScanButton onScan={(c) => void handleScan(c)} />
                </form>
                <div role="status" aria-live="polite" className="min-h-5 text-sm">
                  {scanMsg && (
                    <span className={scanMsg.tone === "ok" ? "text-success" : "text-warning"}>
                      {scanMsg.text}
                      {scanMsg.catalogLink && (
                        <>
                          {" "}
                          <Link to="/admin/pharmacy/catalog" className="underline">Open the Catalog</Link>
                        </>
                      )}
                    </span>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <label htmlFor="sale-item-search" className="text-sm font-medium">
                  Add medicine
                </label>
                <Input
                  id="sale-item-search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search your catalog by name"
                />
                {hits.length > 0 && (
                  <ul className="border rounded-md divide-y">
                    {hits.map((h) => (
                      <li key={h.id}>
                        <button
                          type="button"
                          className="w-full flex items-center justify-between px-3 py-2 text-left text-sm hover:bg-muted"
                          onClick={() => addItem(h)}
                        >
                          <span>
                            {h.name} {h.strength ?? ""} <span className="text-muted-foreground">({h.form})</span>
                          </span>
                          <Plus className="h-4 w-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {cart.length > 0 && (
                <ul className="space-y-2">
                  {cart.map((l) => (
                    <li
                      key={l.itemId}
                      className={`flex items-center gap-2 rounded-md px-1 transition-colors duration-500 ${flashId === l.itemId ? "bg-success/20" : ""}`}
                    >
                      <span className="flex-1 text-sm">{l.name}</span>
                      <Input
                        type="number"
                        min={1}
                        step={1}
                        aria-label={`Quantity for ${l.name}`}
                        className="w-24"
                        value={l.qty}
                        onChange={(e) =>
                          setCart((c) => c.map((x) => (x.itemId === l.itemId ? { ...x, qty: Number(e.target.value) } : x)))
                        }
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${l.name}`}
                        onClick={() => setCart((c) => c.filter((x) => x.itemId !== l.itemId))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="sale-method" className="text-sm font-medium">
                    Payment
                  </label>
                  <select
                    id="sale-method"
                    className={SELECT_CLASS}
                    value={method}
                    onChange={(e) => setMethod(e.target.value as "" | PaymentMethod)}
                  >
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                    <option value="card">Card</option>
                    <option value="">Not paid yet</option>
                  </select>
                </div>
                {(method === "upi" || method === "card") && (
                  <div className="space-y-1">
                    <label htmlFor="sale-ref" className="text-sm font-medium">
                      Reference (optional)
                    </label>
                    <Input id="sale-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
                  </div>
                )}
              </div>

              {needPatient && profile && (
                <SalePatientPicker clinicId={profile.id} value={patient} onChange={setPatient} error={patientError} />
              )}
              <p className="text-xs text-muted-foreground">
                Batches are picked earliest-expiry first and the price comes from each batch's MRP when you confirm.
              </p>
              <Button onClick={submit} disabled={saving || cart.length === 0 || cart.some((l) => !(l.qty > 0))}>
                {saving ? "Recording…" : "Record sale"}
              </Button>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="recent">
          {salesLoading ? (
            <Loader2 className="h-6 w-6 animate-spin text-royal" />
          ) : sales.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sales yet.</p>
          ) : (
            <ul className="space-y-2">
              {sales.map((s) => (
                <li key={s.id}>
                  <Card className="p-3 flex items-center justify-between gap-3">
                    <div className="text-sm">
                      <div className="font-medium">
                        {s.sale_type === "otc" ? "Counter sale" : "Prescription"} · {inr(Number(s.total_amount))}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {new Date(s.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} · {s.payment_status}
                      </div>
                    </div>
                    {canDispense && s.payment_status !== "refunded" && (
                      <Button variant="outline" size="sm" onClick={() => setOpenSale(s)}>
                        <Undo2 className="h-4 w-4 mr-1" /> Return
                      </Button>
                    )}
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>

      {openSale && (
        <ReturnDialog
          sale={openSale}
          onClose={() => setOpenSale(null)}
          onDone={() => {
            setOpenSale(null);
            void loadSales();
          }}
        />
      )}
    </div>
  );
};

const ReturnDialog = ({ sale, onClose, onDone }: { sale: SaleRow; onClose: () => void; onDone: () => void }) => {
  const [lines, setLines] = useState<SaleLineRow[]>([]);
  const [lineId, setLineId] = useState("");
  const [qty, setQty] = useState(1);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      const { data } = await table("pharmacy_sale_lines")
        .select("id, qty, line_total, pharmacy_items(name)")
        .eq("sale_id", sale.id);
      const rows = (data as unknown as SaleLineRow[]) ?? [];
      setLines(rows);
      if (rows[0]) setLineId(rows[0].id);
    })();
  }, [sale.id]);

  const submit = async () => {
    setBusy(true);
    try {
      await returnSaleLine(lineId, qty, reason);
      toast.success("Return recorded");
      onDone();
    } catch (e) {
      toast.error(dispensingErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Return medicines</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <label htmlFor="return-line" className="text-sm font-medium">
              Line
            </label>
            <select id="return-line" className={SELECT_CLASS} value={lineId} onChange={(e) => setLineId(e.target.value)}>
              {lines.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.pharmacy_items?.name ?? "Item"} — sold {l.qty}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="return-qty" className="text-sm font-medium">
              Quantity to return
            </label>
            <Input id="return-qty" type="number" min={1} value={qty} onChange={(e) => setQty(Number(e.target.value))} />
          </div>
          <div className="space-y-1">
            <label htmlFor="return-reason" className="text-sm font-medium">
              Reason
            </label>
            <Input id="return-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <p className="text-xs text-muted-foreground">Stock goes back to the batch it was sold from.</p>
          <Button onClick={submit} disabled={busy || !lineId || !(qty > 0) || reason.trim() === ""}>
            {busy ? "Returning…" : "Record return"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default PharmacySalesPage;
