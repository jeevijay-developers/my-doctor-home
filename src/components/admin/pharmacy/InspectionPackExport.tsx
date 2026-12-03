// Pharmacy Module 7b: date-ranged inspection pack (H1 register, NDPS register, stock-movement log,
// license details) as PDF or CSV. All register data comes from Module 6's get_inspection_pack RPC;
// nothing is computed here. Every export is recorded through log_pharmacy_compliance_export.
// Pulling the pack is a deliberate click (each pull is access-logged server-side), and the PDF
// reuses the shared downloadPdfFromNode pipeline.
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import { downloadPdfFromNode } from "@/lib/downloadPdfFromNode";
import { pdfFileName } from "@/lib/pdfFileName";
import {
  buildInspectionPackCsv,
  packDate,
  validateInspectionRange,
  EMPTY_NOTICE,
  NOT_SET,
  RETENTION_LABELS,
  ndpsDailyCells,
  ndpsDailyHead,
  ndpsPatientCells,
  ndpsPatientHead,
  type InspectionPackData,
} from "@/lib/pharmacyInspectionPackCsv";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

const isoDay = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

function defaultRange() {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - 30);
  return { from: isoDay(from), to: isoDay(to) };
}

const SEL = "[data-pharmacy-pack-print-root]";

interface Props {
  /** The clinic (owner profile id; for staff, the assigned doctor's id from useProfile().profile.id). */
  doctorId: string;
}

export default function InspectionPackExport({ doctorId }: Props) {
  const { isStaff, can } = useProfile();
  const { visible, loading: accessLoading } = usePharmacyAccess();
  const { toast } = useToast();
  const [range, setRange] = useState(defaultRange);
  const [pack, setPack] = useState<InspectionPackData | null>(null);
  const [packRange, setPackRange] = useState<{ from: string; to: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "load" | "pdf" | "csv">(null);

  if (accessLoading) return null;
  if (!visible || (isStaff && !can("pharmacy.view"))) return null;

  const rangeError = validateInspectionRange(range.from, range.to);

  const changeRange = (patch: Partial<typeof range>) => {
    setRange((r) => ({ ...r, ...patch }));
    setPack(null); // a pack on screen always matches the dates shown
    setPackRange(null);
    setError(null);
  };

  const load = async () => {
    if (rangeError) return;
    setBusy("load");
    setError(null);
    // RPC not in the generated types yet (same pattern as import_patients).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error: rpcError } = await supabase.rpc("get_inspection_pack" as any, {
      _doctor_id: doctorId,
      _from: range.from,
      _to: range.to,
    });
    setBusy(null);
    if (rpcError || !data) {
      setPack(null);
      setError("Couldn't load the inspection pack. Try again.");
      return;
    }
    const d = data as Partial<InspectionPackData>;
    setPack({
      h1_register: d.h1_register ?? [],
      ndps_register: d.ndps_register ?? [],
      stock_movements: d.stock_movements ?? [],
      license_details: d.license_details ?? null,
      // New registers: kept as undefined when an older server omits them, so they are simply not shown.
      dispensing_mode: d.dispensing_mode,
      schedule_k_register: d.schedule_k_register,
      schedule_x_register: d.schedule_x_register,
      ndps_form_3d: d.ndps_form_3d,
      ndps_form_3e: d.ndps_form_3e,
      ndps_form_3h: d.ndps_form_3h,
      ndps_day_close_status: d.ndps_day_close_status,
      mode_change_log: d.mode_change_log,
      retention_notes: d.retention_notes,
    });
    setPackRange({ ...range });
  };

  const logExport = async (format: "pdf" | "csv") => {
    if (!packRange) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: logError } = await supabase.rpc("log_pharmacy_compliance_export" as any, {
      _from: packRange.from,
      _to: packRange.to,
      _format: format,
    });
    if (logError) {
      toast({
        title: "Downloaded, but the export could not be logged",
        description: "The file was saved. Try again if you need it on record.",
        variant: "destructive",
      });
    }
  };

  const downloadPdf = async () => {
    if (!pack || !packRange) return;
    setBusy("pdf");
    try {
      await downloadPdfFromNode(`${SEL} [data-pharmacy-pack-body]`, pdfFileName("InspectionPack", null, packRange.to, packRange.from), {
        multiPage: true,
        headerSelector: `${SEL} [data-pharmacy-pack-header]`,
        rowSelector: `${SEL} [data-pharmacy-pack-row]`,
      });
      await logExport("pdf");
    } catch {
      toast({ title: "Couldn't create the PDF", variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const downloadCsv = async () => {
    if (!pack || !packRange) return;
    setBusy("csv");
    try {
      const csv = "\uFEFF" + buildInspectionPackCsv(pack);
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = pdfFileName("InspectionPack", null, packRange.to, packRange.from).replace(/\.pdf$/, ".csv");
      a.click();
      URL.revokeObjectURL(url);
      await logExport("csv");
    } finally {
      setBusy(null);
    }
  };

  const lic = pack?.license_details;

  return (
    <section className="space-y-4" aria-label="Inspection pack export">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          From
          <input
            type="date"
            value={range.from}
            max={range.to || undefined}
            onChange={(e) => changeRange({ from: e.target.value })}
            className="ml-2 rounded border bg-background px-2 py-1"
          />
        </label>
        <label className="text-sm">
          To
          <input
            type="date"
            value={range.to}
            min={range.from || undefined}
            onChange={(e) => changeRange({ to: e.target.value })}
            className="ml-2 rounded border bg-background px-2 py-1"
          />
        </label>
        <Button type="button" onClick={load} disabled={!!rangeError || busy !== null}>
          {busy === "load" ? "Loading…" : "Prepare inspection pack"}
        </Button>
        {pack && (
          <>
            <Button type="button" variant="outline" onClick={downloadPdf} disabled={busy !== null}>
              Download PDF
            </Button>
            <Button type="button" variant="outline" onClick={downloadCsv} disabled={busy !== null}>
              Download CSV
            </Button>
          </>
        )}
      </div>

      {rangeError && <p className="text-sm text-destructive">{rangeError}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {pack && packRange && (
        <div data-pharmacy-pack-print-root className="space-y-4 rounded-lg border bg-white p-4 text-black">
          <div data-pharmacy-pack-header className="space-y-2 bg-white pb-2">
            <h2 className="text-base font-semibold">
              Inspection pack: {packRange.from} to {packRange.to}
            </h2>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <dt>Pharmacy License Number</dt>
              <dd>{lic?.pharmacy_license_number || NOT_SET}</dd>
              <dt>Pharmacy License Expiry</dt>
              <dd>{lic?.pharmacy_license_expiry || NOT_SET}</dd>
              <dt>Pharmacist Registration Number</dt>
              <dd>{lic?.pharmacist_registration_number || NOT_SET}</dd>
              <dt>Pharmacist Registration Expiry</dt>
              <dd>{lic?.pharmacist_registration_expiry || NOT_SET}</dd>
            </dl>
          </div>

          <div data-pharmacy-pack-body className="space-y-6 bg-white">
            <PackSection title="Schedule H1 Register" empty={pack.h1_register.length === 0}
              head={["Date", "Direction", "Prescriber", "Item", "Qty"]}>
              {pack.h1_register.map((r, i) => (
                <tr key={`${r.sale_id}-${r.direction}-${i}`} data-pharmacy-pack-row>
                  <td>{packDate(r.event_at)}</td>
                  <td>{r.direction}</td>
                  <td>{r.prescriber_name_snapshot || NOT_SET}</td>
                  <td>{r.item_name}</td>
                  <td className="text-right">{r.qty}</td>
                </tr>
              ))}
            </PackSection>

            <PackSection title="NDPS Register" empty={pack.ndps_register.length === 0}
              head={["Date", "Item", "Type", "Qty Delta", "Running Balance"]}>
              {pack.ndps_register.map((r) => (
                <tr key={r.movement_id} data-pharmacy-pack-row>
                  <td>{packDate(r.event_at)}</td>
                  <td>{r.item_name}</td>
                  <td>{r.movement_type}</td>
                  <td className="text-right">{r.qty_delta}</td>
                  <td className="text-right">{r.running_balance}</td>
                </tr>
              ))}
            </PackSection>

            <PackSection title="Stock Movement Log" empty={pack.stock_movements.length === 0}
              head={["Date", "Item", "Type", "Qty Delta", "Reason"]}>
              {pack.stock_movements.map((r) => (
                <tr key={r.id} data-pharmacy-pack-row>
                  <td>{packDate(r.created_at)}</td>
                  <td>{r.item_name || r.item_id}</td>
                  <td>{r.movement_type}</td>
                  <td className="text-right">{r.qty_delta}</td>
                  <td>{r.reason ?? ""}</td>
                </tr>
              ))}
            </PackSection>

            {pack.dispensing_mode !== undefined && (
              <p className="text-sm">Dispensing mode: {pack.dispensing_mode ?? "Not confirmed"}</p>
            )}
            {pack.schedule_k_register && (pack.dispensing_mode === "doctor_dispensary" || pack.schedule_k_register.length > 0) && (
              <PackSection title="Schedule K Register" empty={pack.schedule_k_register.length === 0}
                head={["Label No", "Date", "Patient", "Medicine", "Qty"]}>
                {pack.schedule_k_register.map((r, i) => (
                  <tr key={`k-${r.label_number}-${i}`} data-pharmacy-pack-row>
                    <td>{r.label_number}</td>
                    <td>{packDate(r.sale_date)}</td>
                    <td>{r.patient_name || NOT_SET}</td>
                    <td>{r.item_name}</td>
                    <td className="text-right">{r.qty}</td>
                  </tr>
                ))}
              </PackSection>
            )}
            {pack.ndps_form_3d && (
              <PackSection title="NDPS Form 3D (daily account)" empty={pack.ndps_form_3d.length === 0} head={ndpsDailyHead()}>
                {pack.ndps_form_3d.map((r, i) => (
                  <tr key={`3d-${i}`} data-pharmacy-pack-row>{ndpsDailyCells(r).map((c, j) => <td key={j}>{String(c)}</td>)}</tr>
                ))}
              </PackSection>
            )}
            {pack.ndps_form_3e && (
              <PackSection title="NDPS Form 3E (per patient)" empty={pack.ndps_form_3e.length === 0} head={ndpsPatientHead()}>
                {pack.ndps_form_3e.map((r, i) => (
                  <tr key={`3e-${i}`} data-pharmacy-pack-row>{ndpsPatientCells(r).map((c, j) => <td key={j}>{String(c)}</td>)}</tr>
                ))}
              </PackSection>
            )}
            {pack.ndps_form_3h && (
              <PackSection title="NDPS Form 3H (daily account, reduced)" empty={pack.ndps_form_3h.length === 0} head={ndpsDailyHead()}>
                {pack.ndps_form_3h.map((r, i) => (
                  <tr key={`3h-${i}`} data-pharmacy-pack-row>{ndpsDailyCells(r).map((c, j) => <td key={j}>{String(c)}</td>)}</tr>
                ))}
              </PackSection>
            )}
            {pack.schedule_x_register && (
              <PackSection title="Schedule X Register" empty={pack.schedule_x_register.length === 0}
                head={["Date", "Direction", "Patient", "Medicine", "Qty"]}>
                {pack.schedule_x_register.map((r, i) => (
                  <tr key={`x-${i}`} data-pharmacy-pack-row>
                    <td>{packDate(r.sale_date)}</td>
                    <td>{r.direction}</td>
                    <td>{r.patient_name || NOT_SET}</td>
                    <td>{r.item_name}</td>
                    <td className="text-right">{r.qty}</td>
                  </tr>
                ))}
              </PackSection>
            )}
            {pack.ndps_day_close_status && (
              <PackSection title="NDPS Day Close" empty={pack.ndps_day_close_status.length === 0}
                head={["Date", "Medicine", "Status", "Opening", "Closing"]}>
                {pack.ndps_day_close_status.map((r, i) => (
                  <tr key={`dc-${i}`} data-pharmacy-pack-row>
                    <td>{packDate(r.close_date)}</td>
                    <td>{r.item_name}</td>
                    <td>{r.status}</td>
                    <td className="text-right">{r.opening_stock}</td>
                    <td className="text-right">{r.closing_stock}</td>
                  </tr>
                ))}
              </PackSection>
            )}
            {pack.mode_change_log && pack.mode_change_log.length > 0 && (
              <PackSection title="Dispensing Mode Changes" empty={false} head={["Date", "From", "To"]}>
                {pack.mode_change_log.map((r, i) => (
                  <tr key={`mc-${i}`} data-pharmacy-pack-row>
                    <td>{packDate(r.changed_at)}</td>
                    <td>{r.from_mode ?? "Not confirmed"}</td>
                    <td>{r.to_mode}</td>
                  </tr>
                ))}
              </PackSection>
            )}
            {pack.retention_notes && (
              <div data-pharmacy-pack-row>
                <h3 className="mb-2 font-semibold">Record Retention</h3>
                <ul className="text-sm">
                  {Object.entries(pack.retention_notes).map(([k, v]) => (
                    <li key={k}>{RETENTION_LABELS[k] ?? k}: {v}</li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-gray-600">
                  Not recorded in the app: authorised limit, supplier invoice or consignment note number, patient
                  registration numbers (Form 3F), signatures. Complete these on the printed form.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function PackSection({ title, head, empty, children }: { title: string; head: string[]; empty: boolean; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="mb-2 font-semibold">{title}</h3>
      {empty ? (
        <p className="text-sm text-gray-600" data-pharmacy-pack-row>{EMPTY_NOTICE}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={h} className={i >= 3 ? "text-right" : "text-left"}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      )}
    </div>
  );
}
