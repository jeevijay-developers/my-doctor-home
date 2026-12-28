// Dispense a prescription: match each medicine to a catalog item, see what is already given, see the price the
// database will charge, choose how the customer pays, then record it (dispense_prescription). The database is the
// guard for repeats, stock and price; this screen only shows the same numbers first.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { useErxAccess } from "@/hooks/useErxAccess";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatIstDate } from "@/lib/istDate";
import { issueIfErxOn } from "@/lib/rx/issue";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { findLookAlikes } from "@/lib/rx/lookAlike";
import { findDuplicateTherapy } from "@/lib/rx/safety";
import { alertKeys, checkSafety, CHECK_TIMEOUT_MS, mergeAlerts, type SafetyAlert } from "@/lib/rx/safetyApi";
import { getPharmacySubstitutes, searchPharmacyForPrescribing, type RxItem } from "@/lib/pharmacy/rxStock";
import { SEARCH_CONFIRM_TEXT, SubstitutesPopover } from "./RxStock";
import { dispensePrescription, dispensingErrorMessage, type PharmacySaleLineInput } from "@/lib/pharmacy/dispensing";
import { fetchSalePreview, saleIssueText, type SalePreview } from "@/lib/pharmacy/sales";
import {
  loadRememberedMatches, normalizeMedicineName, rememberMatches, suggestCatalogMatch,
} from "@/lib/pharmacy/dispenseMatch";
import {
  fetchRxStatus, medicineKey, OLD_RX_DAYS, prescribedLabel, progressFor, rxAgeDays, suggestedQty, type RxStatus,
} from "@/lib/pharmacy/rxDispense";
import PaymentPicker, { paymentArgs, type PayChoice } from "@/components/admin/pharmacy/PaymentPicker";
import { fmtRupees } from "@/components/admin/pharmacy/reports/reportFormat";
import ItemPicker, { itemLabel, type CatalogItem } from "./dispense/ItemPicker";
import DispenseDone from "./dispense/DispenseDone";
import { SafetyAlertList } from "./erx/SafetyPanel";

interface RowState {
  itemId: string | null;
  qty: string;
  skip: boolean;
}

interface DispenseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  prescriptionId: string;
  medicines: MedicineItem[];
  onDispensed: (saleId: string) => void;
}

const PREVIEW_DEBOUNCE_MS = 300;
const SCHEDULE_BADGE = /^(h1?|x|ndps)\b/i;

type Recheck = { alerts: SafetyAlert[]; hasPatient: boolean };

/** The server's safety check for a saved prescription. Null when it could not be done. Never throws, and always ends. */
async function recheckPrescription(clinicId: string, prescriptionId: string, medicines: MedicineItem[]): Promise<Recheck | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ask = async (): Promise<Recheck | null> => {
    const { data, error } = await supabase.from("prescriptions").select("patient_id, consult_mode").eq("id", prescriptionId).maybeSingle();
    if (error || !data) return null;
    const rx = data as unknown as { patient_id: string | null; consult_mode: string | null }; // types.ts lags consult_mode
    const r = await checkSafety({ clinicId, patientId: rx.patient_id ?? "", medicines, consultMode: rx.consult_mode ?? "" });
    return r.ok === true ? { alerts: r.alerts, hasPatient: !!rx.patient_id } : null;
  };
  try {
    return await Promise.race([ask(), new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), CHECK_TIMEOUT_MS); })]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Asks when the dialog opens, when the prescription changes and when this window is back (the record may have changed). */
function useSafetyRecheck(on: boolean, clinicId: string, prescriptionId: string, medicines: MedicineItem[]) {
  const medicinesKey = JSON.stringify(medicines);
  const key = on ? JSON.stringify([clinicId, prescriptionId, medicinesKey]) : "";
  const [answer, setAnswer] = useState<{ key: string; last: Recheck | null; failed: boolean } | null>(null);
  const [asking, setAsking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  useEffect(() => { setTicked({}); setAnswer(null); }, [key]);
  useEffect(() => {
    if (!key) return;
    let live = true;
    setAsking(true);
    void recheckPrescription(clinicId, prescriptionId, JSON.parse(medicinesKey) as MedicineItem[]).then((r) => {
      if (!live) return;
      // An alert that was already shown does not go away because a later check failed.
      setAnswer((prev) => ({ key, last: r ?? (prev?.key === key ? prev.last : null), failed: !r }));
      setAsking(false);
    });
    return () => { live = false; };
  }, [key, clinicId, prescriptionId, medicinesKey, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    if (!key) return;
    window.addEventListener("focus", retry);
    return () => window.removeEventListener("focus", retry);
  }, [key, retry]);

  const current = key && answer?.key === key ? answer : null;
  const serverAlerts = current?.last?.alerts;
  const alerts = useMemo(() => {
    if (!key) return [];
    const lines = JSON.parse(medicinesKey) as MedicineItem[];
    // Not compared with the patient's medicine list: this prescription itself may already be on it.
    return mergeAlerts(serverAlerts ?? [], findDuplicateTherapy(lines, [], ""), findLookAlikes(lines));
  }, [key, medicinesKey, serverAlerts]);
  const keys = useMemo(() => alertKeys(alerts, JSON.parse(medicinesKey) as MedicineItem[]), [alerts, medicinesKey]);
  return {
    alerts, keys, ticked, retry,
    tick: (k: string, v: boolean) => setTicked((prev) => ({ ...prev, [k]: v })),
    checking: !!key && (asking || !current),
    failed: !!current?.failed,
    noPatient: current?.last?.hasPatient === false,
  };
}

export function DispenseDialog({ open, onOpenChange, prescriptionId, medicines, onDispensed }: DispenseDialogProps) {
  const { profile } = useProfile();
  const clinicId = profile?.id ?? "";
  const erx = useErxAccess();
  const erxOn = erx.enabled;
  const erxLoading = erx.loading;
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [stock, setStock] = useState<Record<string, number>>({});
  const [status, setStatus] = useState<RxStatus | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rows, setRows] = useState<RowState[]>([]);
  const [confirmAgain, setConfirmAgain] = useState(false);
  const [forceConfirm, setForceConfirm] = useState(false);
  const [method, setMethod] = useState<PayChoice>("cash");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneSaleId, setDoneSaleId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ key: string; data: SalePreview } | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const medicinesRef = useRef(medicines);
  medicinesRef.current = medicines;
  const medicinesKey = JSON.stringify(medicines);

  useEffect(() => {
    if (!open || erxLoading) return;
    let cancelled = false;
    setLoaded(false);
    setLoadError(null);
    setConfirmAgain(false);
    setForceConfirm(false);
    setError(null);
    setDoneSaleId(null);
    setPreview(null);
    (async () => {
      const [itemsRes, stockRes, st] = await Promise.all([
        supabase.from("pharmacy_items")
          .select(erxOn
            ? "id, name, brand_name, generic_name, strength, unit_of_measure, master_drug_id"
            : "id, name, brand_name, generic_name, strength, unit_of_measure")
          .eq("is_active", true).order("name").limit(3000),
        supabase.from("pharmacy_sellable_batches").select("item_id, stock_qty").limit(20000),
        fetchRxStatus(prescriptionId),
      ]);
      if (cancelled) return;
      if (itemsRes.error || stockRes.error) {
        setLoadError("Could not load your pharmacy catalog. Please try again.");
        return;
      }
      const catalog = (itemsRes.data ?? []) as unknown as CatalogItem[];
      const totals: Record<string, number> = {};
      for (const b of stockRes.data ?? []) {
        if (b.item_id) totals[b.item_id] = (totals[b.item_id] ?? 0) + Number(b.stock_qty ?? 0);
      }
      const remembered = clinicId ? loadRememberedMatches(clinicId) : {};
      setItems(catalog);
      setStock(totals);
      setStatus(st);
      setRows(medicinesRef.current.map((m) => {
        const rememberedId = remembered[normalizeMedicineName(m.name)];
        const remItem = rememberedId ? catalog.find((c) => c.id === rememberedId) : undefined;
        // The remembered key drops strengths, so an item linked to a different drug than this line's must not win.
        const remDrug = (remItem as { master_drug_id?: string | null } | undefined)?.master_drug_id;
        // An unlinked remembered item also loses when the catalog has an item linked to this line's drug.
        const hasLinked = !!(erxOn && m.drug_id && catalog.some((c) => (c as { master_drug_id?: string | null }).master_drug_id === m.drug_id));
        const rememberedFits = remItem && !(erxOn && m.drug_id && (remDrug ? remDrug !== m.drug_id : hasLinked));
        const match = (rememberedFits ? remItem : null)
          || suggestCatalogMatch(m.name, catalog, erxOn && m.drug_id ? { drugId: m.drug_id } : undefined);
        const progress = progressFor(m, st.medicines);
        // A medicine whose whole course was already given starts skipped; the pharmacist can still tick it back in.
        return { itemId: match?.id ?? null, qty: String(suggestedQty(m, progress)), skip: progress?.done === true };
      }));
      setLoaded(true);
    })().catch(() => { if (!cancelled) setLoadError("Could not load this prescription. Please try again."); });
    return () => { cancelled = true; };
  }, [open, prescriptionId, medicinesKey, clinicId, erxOn, erxLoading]);

  const safetyOn = open && erxOn && !doneSaleId;
  const safety = useSafetyRecheck(safetyOn, clinicId, prescriptionId, medicines);
  const safetyId = useId();
  // A serious alert on a medicine that is not being given now needs no tick.
  const needsTick = (a: SafetyAlert) =>
    a.tier === "block" && (a.line === undefined || !rows[a.line] || (!rows[a.line].skip && !!rows[a.line].itemId));
  const tickMissing = safety.alerts.some((a, i) => needsTick(a) && !safety.ticked[safety.keys[i]]);
  const safetyHolds = safety.checking || tickMissing;

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const wanted = useMemo(() => {
    const t: Record<string, number> = {};
    rows.forEach((r) => { if (!r.skip && r.itemId) t[r.itemId] = (t[r.itemId] ?? 0) + (Number(r.qty) || 0); });
    return t;
  }, [rows]);

  // The lines that will be sent, remembering which prescription medicine each one came from.
  const active = useMemo(() => rows.flatMap((r, i) => {
    const qty = Number(r.qty);
    if (r.skip || !r.itemId || !(Number.isFinite(qty) && qty > 0) || !medicines[i]) return [];
    return [{ index: i, line: { itemId: r.itemId, qty, prescribedName: prescribedLabel(medicines[i]) } as PharmacySaleLineInput }];
  }), [rows, medicines]);
  const lines = active.map((a) => a.line);
  const linesKey = JSON.stringify(lines.map((l) => [l.itemId, l.qty]));

  // Live price from the same rules the database uses to charge.
  useEffect(() => {
    if (!open || !loaded || doneSaleId || !clinicId || lines.length === 0) { setPreview(null); setPreviewFailed(false); return; }
    let cancelled = false;
    const t = setTimeout(() => {
      fetchSalePreview(clinicId, lines.map((l) => ({ itemId: l.itemId, qty: l.qty })))
        .then((data) => { if (!cancelled) { setPreview({ key: linesKey, data }); setPreviewFailed(false); } })
        .catch(() => { if (!cancelled) { setPreview(null); setPreviewFailed(true); } });
    }, PREVIEW_DEBOUNCE_MS);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, loaded, doneSaleId, clinicId, linesKey]);

  const previewCurrent = preview !== null && preview.key === linesKey;
  const previewBlocked = previewCurrent && !preview.data.all_ok;
  const total = previewCurrent ? preview.data.total : null;

  const rowProblem = (r: RowState): string | null => {
    if (r.skip || !r.itemId) return null;
    const qty = Number(r.qty);
    if (!(qty > 0)) return "Enter a quantity above zero.";
    const avail = stock[r.itemId] ?? 0;
    if (avail <= 0) return "Out of stock";
    if ((wanted[r.itemId] ?? 0) > avail) return `Only ${avail} available`;
    return null;
  };
  const hasProblem = rows.some((r) => rowProblem(r) !== null);

  // A repeat needs the box ticked: a medicine whose course is complete, or an older sale that cannot be compared.
  const repeatsDone = active.some((a) => progressFor(medicines[a.index], status?.medicines ?? [])?.done === true);
  const legacyRepeat = !!status && status.legacy && status.state !== "none";
  const needsConfirm = repeatsDone || legacyRepeat || forceConfirm;
  const age = rxAgeDays(status?.issued_on ?? null, status?.today ?? null);
  const isOld = age !== null && age > OLD_RX_DAYS;
  const canSubmit = loaded && !busy && lines.length > 0 && !hasProblem && !previewBlocked && !safetyHolds && (!needsConfirm || confirmAgain);

  const update = (i: number, patch: Partial<RowState>) =>
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  const swapItem = (i: number, sub: RxItem) => {
    setItems((list) => (list.some((c) => c.id === sub.itemId) ? list : [...list, {
      id: sub.itemId, name: sub.name, brand_name: null, generic_name: sub.genericName, strength: sub.strength, unit_of_measure: "unit",
    }]));
    setStock((st) => (sub.itemId in st ? st : { ...st, [sub.itemId]: sub.sellableQty }));
    update(i, { itemId: sub.itemId });
  };

  async function handleDispense() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const p = paymentArgs(method, reference);
      const saleId = await dispensePrescription(prescriptionId, lines, {
        paymentMethod: p.method ?? undefined, paymentReference: p.reference ?? undefined, confirmRepeat: needsConfirm && confirmAgain,
      });
      void issueIfErxOn(clinicId, prescriptionId); // it left the clinic; never holds up the sale
      if (clinicId) {
        rememberMatches(clinicId, rows.flatMap((r, i) => (!r.skip && r.itemId ? [{ medicineName: medicines[i].name, itemId: r.itemId }] : [])));
      }
      toast.success(`Dispensed. Sale ref ${saleId.slice(0, 8).toUpperCase()}`);
      setDoneSaleId(saleId);
      onDispensed(saleId);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (msg.includes("ALREADY_DISPENSED")) setForceConfirm(true); // someone else dispensed it meanwhile: ask again
      setError(dispensingErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const buttonText = busy ? "Dispensing…"
    : method === "later" ? "Dispense, pay later"
    : total !== null ? `Dispense and collect ${fmtRupees(total)}` : "Dispense and collect";

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) onOpenChange(o); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{doneSaleId ? "Dispensed" : "Dispense from prescription"}</DialogTitle>
          <DialogDescription>
            {doneSaleId ? "The bill is recorded in Sales." : "Match each medicine to an item in your catalog, check the price, then collect payment."}
          </DialogDescription>
        </DialogHeader>

        {doneSaleId ? (
          <DispenseDone saleId={doneSaleId} onClose={() => onOpenChange(false)} />
        ) : (
          <>
            {loadError && <p className="text-sm text-destructive" role="alert">{loadError}</p>}
            {!loaded && !loadError && <p className="text-sm text-muted-foreground">Loading…</p>}

            {loaded && safetyOn && (
              <section aria-label="Safety checks" aria-live="polite" className="space-y-2 text-xs">
                <SafetyAlertList
                  alerts={safety.alerts} keys={safety.keys} lines={medicines} id={safetyId}
                  serious={(key, i, medicine) => needsTick(safety.alerts[i]) && (
                    <div className="mt-1 flex items-center gap-2">
                      <Checkbox
                        id={`${safetyId}-tick-${i}`} aria-describedby={`${safetyId}-alert-${i}`}
                        checked={safety.ticked[key] === true} onCheckedChange={(v) => safety.tick(key, v === true)}
                      />
                      <Label htmlFor={`${safetyId}-tick-${i}`} className="text-xs">
                        I have checked this alert{medicine && <span className="sr-only"> for {medicine}</span>}
                      </Label>
                    </div>
                  )}
                />
                {safety.checking ? (
                  <p className="text-muted-foreground">Checking allergies and clinical rules…</p>
                ) : safety.failed ? (
                  <p className="flex flex-wrap items-center gap-1 rounded-md border border-warning/40 bg-warning/10 p-2 text-foreground">
                    <AlertTriangle className="h-3.5 w-3.5 text-warning" aria-hidden />
                    <span>
                      <strong>Safety check unavailable.</strong>{" "}
                      {tickMissing
                        ? "The latest check failed. Earlier alerts are kept; tick each serious one to dispense."
                        : "Allergies and clinical rules were not checked just now. You can still dispense."}
                    </span>
                    <button type="button" className="font-medium underline" onClick={safety.retry}>Check again</button>
                  </p>
                ) : (
                  <p className="text-muted-foreground">
                    Safety alerts are for the medicines as prescribed, not for a substitute.
                    {safety.noPatient && " No patient record: allergies and other patient details were not checked."}
                  </p>
                )}
              </section>
            )}

            {loaded && isOld && (
              <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm" data-testid="old-rx">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                This prescription is {age} days old. Check with the patient or doctor before dispensing.
              </p>
            )}

            {loaded && status && (status.sales.length > 0 || needsConfirm) && (
              <div className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm space-y-2">
                {status.sales.length > 0 ? (
                  <p className="font-medium">
                    {status.state === "full" ? "Already dispensed" : "Partly dispensed"} on {status.sales.map((s) => formatIstDate(s.created_at)).join(", ")}
                  </p>
                ) : (
                  <p className="font-medium">This prescription was dispensed by someone else a moment ago.</p>
                )}
                {needsConfirm && (
                  <div className="flex items-center gap-2">
                    <Checkbox id="dispense-again" checked={confirmAgain} onCheckedChange={(v) => setConfirmAgain(v === true)} />
                    <Label htmlFor="dispense-again">Dispense this prescription again</Label>
                  </div>
                )}
              </div>
            )}

            {loaded && (
              <div className="space-y-3">
                {medicines.map((m, i) => {
                  const row = rows[i];
                  if (!row) return null;
                  const item = row.itemId ? byId.get(row.itemId) : undefined;
                  const problem = rowProblem(row);
                  const progress = status ? progressFor(m, status.medicines) : undefined;
                  const pl = preview && previewCurrent ? preview.data.lines[active.findIndex((a) => a.index === i)] : undefined;
                  const done = progress?.done === true;
                  return (
                    <div key={`${medicineKey(m)}-${i}`} className={cn("rounded-md border p-3 space-y-2", row.skip && "opacity-60")}>
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-medium">{m.name}{m.strength ? ` ${m.strength}` : ""}</p>
                          {progress && progress.dispensed_qty > 0 && (
                            <p className="text-xs text-muted-foreground" data-testid={`dispensed-${i}`}>
                              {progress.prescribed_qty !== null
                                ? `${progress.dispensed_qty} of ${progress.prescribed_qty} given${done ? ", course complete" : `, ${progress.remaining_qty ?? 0} left`}`
                                : `${progress.dispensed_qty} given before`}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <Checkbox id={`skip-${i}`} checked={row.skip} onCheckedChange={(v) => update(i, { skip: v === true })} />
                          <Label htmlFor={`skip-${i}`} className="text-xs">Skip this medicine</Label>
                        </div>
                      </div>
                      {!row.skip && (
                        <div className="grid grid-cols-[1fr_7rem] gap-2 items-start">
                          <ItemPicker items={items} value={row.itemId} onChange={(id) => update(i, { itemId: id })} />
                          <div>
                            <Input
                              type="number" min={0} step="any" inputMode="decimal" aria-label={`Quantity for ${m.name}`}
                              value={row.qty} onChange={(e) => update(i, { qty: e.target.value })}
                            />
                            {item && <p className="mt-0.5 text-xs text-muted-foreground">{item.unit_of_measure}</p>}
                          </div>
                        </div>
                      )}
                      {!row.skip && !row.itemId && <p className="text-xs text-muted-foreground">Not matched yet: this medicine will not be dispensed.</p>}
                      {!row.skip && item && (
                        <p className={cn("text-xs", problem ? "text-destructive" : "text-muted-foreground")}>
                          {problem ?? `${stock[item.id] ?? 0} available`}
                        </p>
                      )}
                      {!row.skip && pl && (
                        <p className={cn("text-xs", pl.ok ? "text-muted-foreground" : "text-destructive")} data-testid={`preview-${i}`}>
                          {pl.ok
                            ? `${fmtRupees(pl.amount)}${pl.nearest_expiry ? ` · expires ${pl.nearest_expiry.slice(0, 7)}` : ""}`
                            : saleIssueText(pl.error)}
                          {pl.schedule_class && SCHEDULE_BADGE.test(pl.schedule_class) && (
                            <span className="ml-2 rounded bg-warning/20 px-1.5 py-0.5 text-[10px] font-medium uppercase">Schedule {pl.schedule_class}</span>
                          )}
                        </p>
                      )}
                      {!row.skip && item && normalizeMedicineName(item.name) !== normalizeMedicineName(m.name) && (
                        <p className="text-xs" data-testid={`dispense-record-${i}`}>
                          Prescribed: {m.name}{m.strength ? ` ${m.strength}` : ""}, dispensing: {itemLabel(item)}
                        </p>
                      )}
                      {!row.skip && clinicId && item && problem && (
                        <SubstitutesPopover
                          load={() => getPharmacySubstitutes(clinicId, item.id)}
                          onPick={(sub) => swapItem(i, sub)}
                          triggerLabel="Substitutes"
                          ariaLabel={`Substitutes for ${m.name}`}
                        />
                      )}
                      {!row.skip && clinicId && !row.itemId && (
                        <SubstitutesPopover
                          load={() => searchPharmacyForPrescribing(clinicId, m.name.trim())}
                          onPick={(sub) => swapItem(i, sub)}
                          triggerLabel="Find in stock"
                          ariaLabel={`Find in-stock items for ${m.name}`}
                          title="In-stock items matching the prescribed name"
                          confirmText={SEARCH_CONFIRM_TEXT}
                          emptyText="No in-stock item found for this name."
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {loaded && (
              <PaymentPicker
                method={method} reference={reference} idPrefix="dispense-pay" disabled={busy}
                onChange={(m, r) => { setMethod(m); setReference(r); }}
                laterHint="Recorded as unpaid. Collect it later from Sales, Pay later."
              />
            )}

            {previewFailed && <p className="text-xs text-muted-foreground">The price could not be previewed. It is calculated when you dispense.</p>}
            {error && <p className="text-sm text-destructive" role="alert">{error}</p>}

            <DialogFooter className="items-center gap-2 sm:justify-between">
              <p className="text-xs text-muted-foreground">Stock is taken from the batch that expires first.</p>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
                <Button onClick={handleDispense} disabled={!canSubmit}>{buttonText}</Button>
              </div>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default DispenseDialog;
