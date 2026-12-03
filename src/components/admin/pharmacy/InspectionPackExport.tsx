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
