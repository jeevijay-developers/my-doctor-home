// Counter sale screen: scan or search medicines, adjust quantities (in LOOSE units), see the price
// the database will charge (fetchSalePreview, nothing is written), pick payment, record the sale.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2, Minus, Plus, Search, Trash2, UserRound } from "lucide-react";
import { toast } from "sonner";
import { useProfile } from "@/hooks/useProfile";
import { useBarcodeScanner } from "@/hooks/useBarcodeScanner";
import { BarcodeLookupError, lookupItemByBarcode } from "@/lib/pharmacy/barcodeLookup";
import { ScanButton } from "@/components/admin/pharmacy/scan/BarcodeCameraDialog";
import SalePatientPicker from "./SalePatientPicker";
import { patientRequired, saleErrorMessage, useDispensingMode, type SalePatient } from "@/lib/pharmacy/salePatient";
import { createOtcSale, dispensingErrorMessage, type PaymentMethod } from "@/lib/pharmacy/dispensing";
import { fetchSalePreview, saleIssueText, type PreviewLine, type SalePreview } from "@/lib/pharmacy/sales";
import { medicineNameFor, searchPharmacyForPrescribing, stockBand, type RxItem } from "@/lib/pharmacy/rxStock";
import { daysUntil, formatExpiry, unitLabel } from "@/lib/pharmacy/saleUnits";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

interface CartLine {
  itemId: string;
  name: string;
  form: string | null;
  packSize: number | null;
  /** Sellable stock in loose units, when known from the search / scan. */
  stock: number | null;
  qty: number;
}
type PayChoice = "cash" | "upi" | "card" | "later";

const PAY_OPTIONS: { value: PayChoice; label: string }[] = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "later", label: "Pay later" },
];
const SCHEDULE_BADGE = /^(h1?|x|ndps)\b/i;
const EXPIRY_WARN_DAYS = 90;
const SEARCH_DEBOUNCE_MS = 250;
const PREVIEW_DEBOUNCE_MS = 300;

const inr = (n: number) => `₹${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const isQty = (n: number) => Number.isInteger(n) && n > 0;

const NewSaleTab = ({ active, onRecorded }: { active: boolean; onRecorded: (saleId: string) => void }) => {
  const { profile } = useProfile();
  const doctorId = profile?.id ?? null;
  const { mode, confirmed } = useDispensingMode(profile?.id);
  const needPatient = patientRequired(mode, confirmed);

  const [cart, setCart] = useState<CartLine[]>([]);
  const cartRef = useRef<CartLine[]>([]);
  cartRef.current = cart;
  const [flashId, setFlashId] = useState<string | null>(null);

  const [patient, setPatient] = useState<SalePatient | null>(null);
  const [linkPatient, setLinkPatient] = useState(false);
  const [patientError, setPatientError] = useState<string | null>(null);
  const [method, setMethod] = useState<PayChoice>("cash");
  const [reference, setReference] = useState("");
  const [saving, setSaving] = useState(false);

  // ---- scan --------------------------------------------------------------------------------
  const [scanText, setScanText] = useState("");
  const [scanMsg, setScanMsg] = useState<{ tone: "ok" | "warn"; text: string; catalogLink?: boolean } | null>(null);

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
            ? c.map((l) => (l.itemId === item.item_id ? { ...l, qty: l.qty + 1, stock: item.sellable_qty } : l))
            : [...c, { itemId: item.item_id, name: label, form: item.form, packSize: item.pack_size, stock: item.sellable_qty, qty: 1 }],
        );
        setFlashId(item.item_id);
        setScanMsg({ tone: "ok", text: `Added ${label}` });
      } catch (e) {
        setScanMsg({ tone: "warn", text: e instanceof BarcodeLookupError ? e.message : "Could not look up the barcode" });
      }
    },
    [doctorId],
  );
  useBarcodeScanner({ enabled: active && !!doctorId, onScan: handleScan });

  // ---- search combobox ---------------------------------------------------------------------
  const searchId = useId();
  const listId = `${searchId}-list`;
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<RxItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const searchSeq = useRef(0);
  const trimmed = query.trim();

  useEffect(() => {
    const mine = ++searchSeq.current;
    if (!doctorId || trimmed.length < 2) {
      setResults([]);
      setSearching(false);
      setSearchFailed(false);
      return;
    }
    setSearching(true);
    const t = setTimeout(() => {
      searchPharmacyForPrescribing(doctorId, trimmed)
        .then((r) => {
          if (mine !== searchSeq.current) return;
          setResults(r);
          setSearchFailed(false);
          setActiveIdx(r.findIndex((x) => x.sellableQty > 0));
        })
        .catch(() => {
          if (mine !== searchSeq.current) return;
          setResults([]);
          setSearchFailed(true);
        })
        .finally(() => mine === searchSeq.current && setSearching(false));
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [doctorId, trimmed]);

  const showList = open && trimmed.length >= 2;

  const addFromSearch = (it: RxItem) => {
    if (it.sellableQty <= 0) return;
    setCart((c) =>
      c.some((l) => l.itemId === it.itemId)
        ? c.map((l) => (l.itemId === it.itemId ? { ...l, qty: l.qty + 1, stock: it.sellableQty } : l))
        : [...c, { itemId: it.itemId, name: medicineNameFor(it), form: it.form, packSize: null, stock: it.sellableQty, qty: 1 }],
    );
    setFlashId(it.itemId);
    setQuery("");
    setResults([]);
    setActiveIdx(-1);
    searchRef.current?.focus();
  };

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && results.length) {
      e.preventDefault();
      setOpen(true);
      setActiveIdx((a) => (a + 1) % results.length);
    } else if (e.key === "ArrowUp" && results.length) {
      e.preventDefault();
      setOpen(true);
      setActiveIdx((a) => (a <= 0 ? results.length - 1 : a - 1));
    } else if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && showList && activeIdx >= 0 && results[activeIdx]) {
      e.preventDefault();
      addFromSearch(results[activeIdx]);
    } else if (e.key === "Escape" && showList) {
      e.preventDefault();
      setOpen(false);
    }
  };

  // ---- price preview -----------------------------------------------------------------------
  const cartKey = cart.map((l) => `${l.itemId}:${l.qty}`).join("|");
  const [preview, setPreview] = useState<{ key: string; data: SalePreview } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const previewSeq = useRef(0);

  useEffect(() => {
    const mine = ++previewSeq.current;
    const lines = cartRef.current.filter((l) => isQty(l.qty));
    if (!doctorId || cartRef.current.length === 0) {
      setPreview(null);
      setPreviewLoading(false);
      setPreviewFailed(false);
      return;
    }
    if (lines.length === 0) return;
    setPreviewLoading(true);
    const t = setTimeout(() => {
      fetchSalePreview(doctorId, lines.map((l) => ({ itemId: l.itemId, qty: l.qty })))
        .then((data) => {
          if (mine !== previewSeq.current) return;
          setPreview({ key: cartKey, data });
          setPreviewFailed(false);
        })
        .catch(() => mine === previewSeq.current && setPreviewFailed(true))
        .finally(() => mine === previewSeq.current && setPreviewLoading(false));
    }, PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [doctorId, cartKey]);

  const previewCurrent = !!preview && preview.key === cartKey && !previewFailed;
  const previewByItem = useMemo(() => {
    const m = new Map<string, PreviewLine>();
    for (const l of preview?.data.lines ?? []) if (l.item_id) m.set(l.item_id, l);
    return m;
  }, [preview]);

  // ---- cart edits --------------------------------------------------------------------------
  const setQty = (itemId: string, qty: number) =>
    setCart((c) => c.map((l) => (l.itemId === itemId ? { ...l, qty } : l)));
  const remove = (itemId: string) => setCart((c) => c.filter((l) => l.itemId !== itemId));

  const lineState = (l: CartLine) => {
    const pl = previewByItem.get(l.itemId);
    const stock = pl ? pl.sellable_qty : l.stock;
    const short = stock !== null && l.qty > stock;
    const issue = !short && previewCurrent && pl && !pl.ok ? saleIssueText(pl.error) || "This line cannot be sold" : null;
    const invalidQty = !isQty(l.qty);
    const soon = pl?.batches.find((b) => {
      const d = daysUntil(b.expiry_date);
      return d !== null && d <= EXPIRY_WARN_DAYS;
    });
    return { pl, stock, short, issue, invalidQty, soon, bad: short || !!issue || invalidQty };
  };

  const anyBad = cart.some((l) => lineState(l).bad);
  const previewBlocks = previewCurrent && !preview!.data.all_ok;
  const canRecord = cart.length > 0 && !saving && !anyBad && !previewBlocks;

  // ---- record ------------------------------------------------------------------------------
  const clearAll = () => {
    setCart([]);
    setReference("");
    setPatient(null);
    setLinkPatient(false);
    setPatientError(null);
  };

  const submit = async () => {
    if (!canRecord) return;
    if (needPatient && !patient) {
      setPatientError("Choose the patient for this sale.");
      return;
    }
    setPatientError(null);
    setSaving(true);
    try {
      const saleId = await createOtcSale(
        patient?.patientId ?? null,
        cart.map(({ itemId, qty }) => ({ itemId, qty })),
        method === "later" ? null : method,
        method === "upi" || method === "card" ? (reference.trim() || null) : null,
      );
      toast.success("Sale recorded");
      clearAll();
      document.getElementById("sale-scan")?.focus();
      onRecorded(saleId);
    } catch (e) {
      const pe = saleErrorMessage(e);
      if (pe) setPatientError(pe);
      toast.error(dispensingErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;

  const pickMethod = (m: PayChoice) => {
    setMethod(m);
    if (m === "cash" || m === "later") setReference("");
  };

  const total = preview ? preview.data.total : null;
  const gst = preview ? preview.data.gst_total : null;
  const dim = previewLoading || (!!preview && preview.key !== cartKey);

  return (
    <div
      className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          void submitRef.current();
        }
      }}
    >
      <div className="space-y-4 min-w-0">
        <Card className="p-4 space-y-4">
          <div className="space-y-2">
            <Label htmlFor="sale-scan">Scan barcode</Label>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void handleScan(scanText);
              }}
            >
              <Input
                id="sale-scan"
                data-scan-target
                autoFocus
                autoComplete="off"
                inputMode="text"
                className="h-11 flex-1"
                value={scanText}
                onChange={(e) => setScanText(e.target.value)}
                placeholder="Scan with a USB scanner or type the code and press Enter"
              />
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

          <div className="space-y-2 relative">
            <Label htmlFor={`${searchId}-input`}>Add medicine</Label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                id={`${searchId}-input`}
                ref={searchRef}
                role="combobox"
                aria-expanded={showList}
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={showList && activeIdx >= 0 ? `${searchId}-opt-${activeIdx}` : undefined}
                autoComplete="off"
                className="h-11 pl-9"
                placeholder="Search by brand, generic or name (at least 2 letters)"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setOpen(true);
                  setActiveIdx(-1);
                }}
                onFocus={() => setOpen(true)}
                onBlur={() => setOpen(false)}
                onKeyDown={onSearchKey}
              />
            </div>
            <ul
              id={listId}
              role="listbox"
              aria-label="Matching medicines"
              hidden={!showList || results.length === 0}
              className="absolute z-20 left-0 right-0 max-h-80 overflow-auto rounded-md border bg-popover text-popover-foreground shadow-md divide-y"
            >
              {results.map((it, i) => {
                const band = stockBand(it.sellableQty);
                const out = band.band === "out";
                const exp = formatExpiry(it.nearestExpiry);
                return (
                  <li
                    key={it.itemId}
                    id={`${searchId}-opt-${i}`}
                    role="option"
                    aria-selected={i === activeIdx}
                    aria-disabled={out || undefined}
                    className={cn(
                      "px-3 py-2.5 text-sm",
                      out ? "cursor-not-allowed opacity-60" : "cursor-pointer",
                      i === activeIdx && !out && "bg-accent",
                    )}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => !out && setActiveIdx(i)}
                    onClick={() => addFromSearch(it)}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-medium">{[it.name, it.strength].filter(Boolean).join(" ")}</span>
                        {it.form && <span className="text-muted-foreground"> ({it.form})</span>}
                        {it.scheduleClass && SCHEDULE_BADGE.test(it.scheduleClass) && (
                          <span className="ml-2 rounded border border-warning/50 px-1.5 py-0.5 text-[11px] font-medium text-warning">
                            Schedule {it.scheduleClass.toUpperCase()}
                          </span>
                        )}
                        {it.genericName && <div className="text-xs text-muted-foreground">{it.genericName}</div>}
                      </div>
                      <span
                        className={cn(
                          "shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium",
                          band.band === "in" && "border-success/40 text-success",
                          band.band === "low" && "border-warning/50 text-warning",
                          out && "border-destructive/40 text-destructive",
                        )}
                      >
                        {band.label}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                      {exp && !out && <span>Expires {exp}</span>}
                      {it.mrp != null && <span>MRP {inr(it.mrp)} per pack</span>}
                      {out && <span>Cannot be sold: no sellable stock</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="min-h-5 text-xs text-muted-foreground" aria-live="polite">
              {showList && searching
                ? "Searching..."
                : showList && searchFailed
                  ? "Could not search the catalog. Try again."
                  : showList && !searching && results.length === 0
                    ? "No matching medicine in your catalog."
                    : ""}
            </p>
          </div>
        </Card>

        <Card className="p-4 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-heading font-semibold">Items</h2>
            <p className="text-xs text-muted-foreground">Quantity is in single units (a tablet, a ml), not packs.</p>
          </div>
          {cart.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Nothing added yet. Scan a barcode or search for a medicine above.
            </p>
          ) : (
            <ul className="space-y-3">
              {cart.map((l) => {
                const s = lineState(l);
                const form = l.form ?? s.pl?.form ?? null;
                const unit = unitLabel(form, l.qty);
                const pack = l.packSize ?? s.pl?.pack_size ?? null;
                return (
                  <li
                    key={l.itemId}
                    className={cn(
                      "rounded-lg border p-3 transition-colors duration-500",
                      flashId === l.itemId && "bg-success/10",
                      s.bad && "border-destructive/50",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium break-words">{l.name}</div>
                        <div className={cn("text-xs text-muted-foreground", dim && "opacity-50")}>
                          {s.pl?.unit_price != null ? `${inr(s.pl.unit_price)} per ${unitLabel(form, 1)}` : " "}
                        </div>
                      </div>
                      <div className={cn("text-right font-semibold tabular-nums", dim && "opacity-50")}>
                        {s.pl && !s.invalidQty ? inr(s.pl.amount) : "-"}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-11 w-11 md:h-9 md:w-9"
                          aria-label={`Decrease quantity of ${l.name}`}
                          disabled={l.qty <= 1}
                          onClick={() => setQty(l.itemId, Math.max(1, l.qty - 1))}
                        >
                          <Minus className="h-4 w-4" />
                        </Button>
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          step={1}
                          aria-label={`Quantity for ${l.name}`}
                          className="h-11 w-20 text-center md:h-9"
                          value={Number.isFinite(l.qty) ? l.qty : ""}
                          onChange={(e) => setQty(l.itemId, e.target.value === "" ? 0 : Math.floor(Number(e.target.value)))}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-11 w-11 md:h-9 md:w-9"
                          aria-label={`Increase quantity of ${l.name}`}
                          onClick={() => setQty(l.itemId, (isQty(l.qty) ? l.qty : 0) + 1)}
                        >
                          <Plus className="h-4 w-4" />
                        </Button>
                      </div>
                      <span className="text-sm text-muted-foreground">{unit}</span>
                      {pack != null && pack > 1 && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="h-11 md:h-8"
                          onClick={() => setQty(l.itemId, (isQty(l.qty) ? l.qty : 0) + pack)}
                        >
                          + pack ({pack})
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="ml-auto h-11 w-11 md:h-9 md:w-9"
                        aria-label={`Remove ${l.name}`}
                        onClick={() => remove(l.itemId)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                    {s.invalidQty && <p className="mt-1 text-sm text-destructive">Enter a whole quantity above zero.</p>}
                    {s.short && <p className="mt-1 text-sm text-destructive">Only {s.stock} in stock</p>}
                    {s.issue && <p className="mt-1 text-sm text-destructive">{s.issue}</p>}
                    {s.soon && !s.bad && (
                      <p className="mt-1 text-xs text-warning">
                        Batch {s.soon.batch_number} expires {formatExpiry(s.soon.expiry_date)} (within 90 days).
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <Card className="p-4 space-y-4 lg:sticky lg:top-4">
        <h2 className="font-heading font-semibold">Summary</h2>
        <dl className={cn("space-y-1 text-sm", dim && "opacity-60")}>
          <div className="flex justify-between"><dt className="text-muted-foreground">Items</dt><dd>{cart.length}</dd></div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd className="tabular-nums">{total !== null && gst !== null ? inr(total - gst) : "-"}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">GST included</dt>
            <dd className="tabular-nums">{gst !== null ? inr(gst) : "-"}</dd>
          </div>
          <div className="flex justify-between border-t pt-2 text-lg font-bold">
            <dt>Total</dt>
            <dd className="tabular-nums" data-testid="sale-total">{total !== null ? inr(total) : "-"}</dd>
          </div>
        </dl>
        {previewFailed && (
          <p className="text-xs text-warning" role="alert">
            Price preview unavailable - the sale will still be priced when you record it.
          </p>
        )}

        <div className="space-y-2">
          <Label>Customer</Label>
          {needPatient || linkPatient || patient ? (
            <SalePatientPicker clinicId={profile?.id ?? ""} value={patient} onChange={setPatient} disabled={saving} error={patientError} />
          ) : (
            <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
              <span className="flex items-center gap-2"><UserRound className="h-4 w-4" aria-hidden /> Walk-in customer</span>
              <Button type="button" variant="ghost" size="sm" onClick={() => setLinkPatient(true)}>Choose patient</Button>
            </div>
          )}
          {!needPatient && !patient && linkPatient && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setLinkPatient(false)}>Use walk-in customer</Button>
          )}
          {!(needPatient || linkPatient || patient) && patientError && (
            <p className="text-sm text-destructive" role="alert">{patientError}</p>
          )}
        </div>

        <div className="space-y-2">
          <Label id="sale-pay-label">Payment</Label>
          <div role="group" aria-labelledby="sale-pay-label" className="grid grid-cols-4 gap-1 rounded-lg bg-muted p-1">
            {PAY_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                aria-pressed={method === o.value}
                onClick={() => pickMethod(o.value)}
                className={cn(
                  "h-11 rounded-md px-1 text-sm font-medium transition-colors md:h-9",
                  method === o.value ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground hover:bg-background",
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
          {(method === "upi" || method === "card") && (
            <div className="space-y-1">
              <Label htmlFor="sale-reference">Reference (optional)</Label>
              <Input
                id="sale-reference"
                maxLength={40}
                className="h-11"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder={method === "upi" ? "UPI: 12-digit UTR" : "Card: approval code or last 4 digits"}
              />
            </div>
          )}
          {method === "later" && <p className="text-xs text-muted-foreground">Recorded as unpaid. Mark it paid later from Recent sales.</p>}
        </div>

        <div className="space-y-2">
          <Button type="button" size="lg" className="w-full h-12 text-base" disabled={!canRecord} onClick={() => void submit()}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
            Record sale{total !== null && previewCurrent ? ` ${inr(total)}` : ""}
          </Button>
          <Button type="button" variant="outline" className="w-full" disabled={saving || (cart.length === 0 && !patient)} onClick={clearAll}>
            Clear
          </Button>
          <p className="text-center text-xs text-muted-foreground">Ctrl+Enter records the sale.</p>
        </div>
        <p className="text-xs text-muted-foreground">
          Stock is taken from the batch that expires first. Prices include GST (MRP per pack divided by pack size).
        </p>
      </Card>
    </div>
  );
};

export default NewSaleTab;
