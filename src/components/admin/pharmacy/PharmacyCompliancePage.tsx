import { useCallback, useEffect, useState } from "react";
import type { AppliedRange } from "@/components/admin/pharmacy/compliance/RegisterParts";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import InspectionPackExport from "@/components/admin/pharmacy/InspectionPackExport";
import DispensingModeCard from "@/components/admin/pharmacy/compliance/DispensingModeCard";
import DayCloseTab from "@/components/admin/pharmacy/compliance/DayCloseTab";
import NdpsFormsTab from "@/components/admin/pharmacy/compliance/NdpsFormsTab";
import { ScheduleKTab, ScheduleXTab } from "@/components/admin/pharmacy/compliance/ScheduleTabs";
import { ExportCsvButton } from "@/components/admin/pharmacy/compliance/RegisterParts";
import { csvCell } from "@/lib/pharmacy/inventoryList";
import {
  complianceErrorMessage,
  countOpenPastDays,
  fetchDayCloseStatus,
  fetchDispensingMode,
  dmy,
  istStamp,
  istToday,
  fetchH1Register,
  fetchLicenseAlerts,
  fetchLicenseDetails,
  fetchNdpsRegister,
  licenseAlertLabel,
  licenseAlertSeverity,
  saveLicenseDetails,
  validateInspectionRange,
  type DayCloseRow,
  type DispensingModeState,
  type H1RegisterRow,
  type LicenseAlert,
  type NdpsRegisterRow,
} from "@/lib/pharmacyCompliance";

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const fmt = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });

// Print only the registers card: everything else (sidebar, header, other cards) is hidden.
const PRINT_CSS = `@media print {
  body * { visibility: hidden; }
  [data-register-print-root], [data-register-print-root] * { visibility: visible; }
  [data-register-print-root] { position: absolute; left: 0; top: 0; width: 100%; border: 0; box-shadow: none; }
}`;

const REGISTER_NAMES: Record<string, string> = {
  h1: "Schedule H1 register",
  k: "Schedule K register",
  ndps: "NDPS register",
  forms: "NDPS Forms 3D / 3E / 3H",
  x: "Schedule X register",
  close: "NDPS day close",
};

const line = (cells: unknown[]) => cells.map(csvCell).join(",");
const h1ToCsv = (rows: H1RegisterRow[]) =>
  [line(["Date", "Medicine", "Event", "Qty", "Prescriber"]), ...rows.map((r) => line([fmt(r.event_at), r.item_name, r.direction, r.qty, r.prescriber_name_snapshot ?? ""]))].join("\r\n");
const ndpsToCsv = (rows: NdpsRegisterRow[]) =>
  [line(["Date", "Medicine", "Event", "Change", "Running balance"]), ...rows.map((r) => line([fmt(r.event_at), r.item_name, r.movement_type, r.qty_delta, r.running_balance]))].join("\r\n");

const RANGE_ERRORS = {
  INVALID_DATE_RANGE: "The start date must be on or before the end date.",
  RANGE_TOO_WIDE: "Choose a range of at most one year.",
} as const;

const PharmacyCompliancePage = () => {
  const { visible, loading: accessLoading } = usePharmacyAccess();
  const { profile, isStaff, can } = useProfile();
  const doctorId = profile?.id as string | undefined;

  const today = new Date();
  const [from, setFrom] = useState(isoDate(new Date(today.getTime() - 30 * 86400000)));
  const [to, setTo] = useState(isoDate(today));
  const [alerts, setAlerts] = useState<LicenseAlert[]>([]);
  const [h1, setH1] = useState<H1RegisterRow[]>([]);
  const [ndps, setNdps] = useState<NdpsRegisterRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [modeState, setModeState] = useState<DispensingModeState>({ mode: null, confirmed: false });
  const [applied, setApplied] = useState<AppliedRange>({ from: "", to: "", key: 0 });
  const [dayClose, setDayClose] = useState<DayCloseRow[] | null>(null);
  const [dayError, setDayError] = useState<string | null>(null);
  const [tab, setTab] = useState("h1");

  const [licNo, setLicNo] = useState("");
  const [licExp, setLicExp] = useState("");
  const [regNo, setRegNo] = useState("");
  const [regExp, setRegExp] = useState("");
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  const loadAlerts = useCallback(async () => {
    if (!doctorId) return;
    try {
      setAlerts(await fetchLicenseAlerts(doctorId));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [doctorId]);

  useEffect(() => {
    if (!visible || !doctorId) return;
    void loadAlerts();
    fetchLicenseDetails(doctorId)
      .then((d) => {
        setLicNo(d?.pharmacy_license_number ?? "");
        setLicExp(d?.pharmacy_license_expiry ?? "");
        setRegNo(d?.pharmacist_registration_number ?? "");
        setRegExp(d?.pharmacist_registration_expiry ?? "");
      })
      .catch((e: Error) => setError(e.message));
  }, [visible, doctorId, loadAlerts]);

  const loadMode = useCallback(async () => {
    if (!doctorId) return;
    try {
      setModeState(await fetchDispensingMode(doctorId));
    } catch {
      setModeState({ mode: null, confirmed: false });
    }
  }, [doctorId]);

  useEffect(() => {
    if (visible && doctorId) void loadMode();
  }, [visible, doctorId, loadMode]);

  const showK = modeState.confirmed && modeState.mode === "doctor_dispensary";
  const activeTab = tab === "k" && !showK ? "h1" : tab;

  const range = validateInspectionRange(new Date(from), new Date(to));

  const loadRegisters = async () => {
    if (!doctorId || !range.ok) return;
    setLoading(true);
    setError(null);
    try {
      const [h, n, d] = await Promise.allSettled([
        fetchH1Register(doctorId, from, to),
        fetchNdpsRegister(doctorId, from, to),
        fetchDayCloseStatus(doctorId, from, to),
      ]);
      if (h.status === "fulfilled") setH1(h.value);
      if (n.status === "fulfilled") setNdps(n.value);
      const failed = [h, n].find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
      if (failed) setError((failed.reason as Error).message);
      if (d.status === "fulfilled") {
        setDayClose(d.value);
        setDayError(null);
      } else {
        setDayClose(null);
        setDayError(complianceErrorMessage(d.reason));
      }
      setApplied((a) => ({ from, to, key: a.key + 1 }));
    } finally {
      setLoading(false);
    }
  };

  const saveLicense = async () => {
    setSaveMsg(null);
    try {
      await saveLicenseDetails({
        licenseNumber: licNo,
        licenseExpiry: licExp || null,
        pharmacistRegNumber: regNo,
        pharmacistRegExpiry: regExp || null,
      });
      setSaveMsg("Saved.");
      await loadAlerts();
    } catch (e) {
      setSaveMsg((e as Error).message);
    }
  };

  const refreshDayClose = async () => {
    if (!doctorId || applied.key === 0) return;
    try {
      setDayClose(await fetchDayCloseStatus(doctorId, applied.from, applied.to));
      setDayError(null);
    } catch (e) {
      setDayError(complianceErrorMessage(e));
    }
  };

  const openPast = countOpenPastDays(dayClose ?? [], istToday());

  if (accessLoading) return null;
  if (!visible) {
    return (
      <div className="p-6">
        <p className="text-sm text-muted-foreground">Pharmacy is not available for this account.</p>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-heading font-bold text-xl text-primary">Compliance</h1>
        {can("pharmacy.manage") && (
          <Button asChild variant="outline" size="sm">
            <Link to="/admin/pharmacy/recall">Batch recall</Link>
          </Button>
        )}
      </div>

      {alerts.map((a) => (
        <Alert key={a.kind} variant={licenseAlertSeverity(a.daysRemaining) === "expired" ? "destructive" : "default"}>
          <AlertDescription>
            {licenseAlertLabel(a.kind)}{" "}
            {a.daysRemaining < 0
              ? `expired ${-a.daysRemaining} day(s) ago (${a.expiry}).`
              : `expires in ${a.daysRemaining} day(s) (${a.expiry}).`}
          </AlertDescription>
        </Alert>
      ))}

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <div className="print:hidden">
        {doctorId && <DispensingModeCard doctorId={doctorId} isOwner={!isStaff} onChanged={loadMode} />}
      </div>

      <Card className="print:hidden">
        <CardHeader>
          <CardTitle className="text-base">Licence and registration</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="lic-no">Pharmacy licence number</Label>
              <Input id="lic-no" value={licNo} onChange={(e) => setLicNo(e.target.value)} disabled={isStaff} />
            </div>
            <div>
              <Label htmlFor="lic-exp">Licence expiry</Label>
              <Input id="lic-exp" type="date" value={licExp} onChange={(e) => setLicExp(e.target.value)} disabled={isStaff} />
            </div>
            <div>
              <Label htmlFor="reg-no">Pharmacist registration number</Label>
              <Input id="reg-no" value={regNo} onChange={(e) => setRegNo(e.target.value)} disabled={isStaff} />
            </div>
            <div>
              <Label htmlFor="reg-exp">Registration expiry</Label>
              <Input id="reg-exp" type="date" value={regExp} onChange={(e) => setRegExp(e.target.value)} disabled={isStaff} />
            </div>
          </div>
          {isStaff ? (
            <p className="text-xs text-muted-foreground">Only the clinic owner can change these details.</p>
          ) : (
            <div className="flex items-center gap-3">
              <Button onClick={saveLicense}>Save</Button>
              {saveMsg && <span className="text-sm text-muted-foreground">{saveMsg}</span>}
            </div>
          )}
        </CardContent>
      </Card>

      <style>{PRINT_CSS}</style>
      <Card data-register-print-root>
        <CardHeader className="print:hidden">
          <CardTitle className="text-base">Statutory registers</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="hidden print:block space-y-1 border-b pb-3" data-testid="print-header">
            <p className="text-lg font-semibold">{profile?.clinic_name || "Pharmacy"}</p>
            <p className="text-sm">Pharmacy licence no.: {licNo || "Not set"}</p>
            <p className="text-sm">{REGISTER_NAMES[activeTab]}</p>
            <p className="text-sm">Period: {dmy(applied.from || from)} to {dmy(applied.to || to)}</p>
            <p className="text-xs">Generated {istStamp()} IST</p>
          </div>
          <div className="flex flex-wrap items-end gap-3 print:hidden">
            <div>
              <Label htmlFor="range-from">From</Label>
              <Input id="range-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="range-to">To</Label>
              <Input id="range-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <Button onClick={loadRegisters} disabled={!range.ok || loading}>
              {loading ? "Loading..." : "Show registers"}
            </Button>
            <Button type="button" variant="outline" onClick={() => window.print()}>Print</Button>
          </div>
          {"reason" in range && <p className="text-sm text-destructive">{RANGE_ERRORS[range.reason]}</p>}

          {doctorId && <div className="print:hidden"><InspectionPackExport doctorId={doctorId} /></div>}

          <Tabs value={activeTab} onValueChange={setTab}>
            <TabsList className="h-auto flex-wrap print:hidden">
              <TabsTrigger value="h1">Schedule H1</TabsTrigger>
              {showK && <TabsTrigger value="k">Schedule K</TabsTrigger>}
              <TabsTrigger value="ndps">NDPS</TabsTrigger>
              <TabsTrigger value="forms">NDPS forms</TabsTrigger>
              <TabsTrigger value="x">Schedule X</TabsTrigger>
              <TabsTrigger value="close">
                {openPast > 0 ? `Day close (${openPast} open)` : "Day close"}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="h1">
              <div className="mb-2 flex justify-end">
                <ExportCsvButton filename={`schedule-h1-${from}-to-${to}.csv`} build={() => h1ToCsv(h1)} disabled={h1.length === 0} />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left border-b">
                      <th className="py-2 pr-3">Date</th>
                      <th className="pr-3">Medicine</th>
                      <th className="pr-3">Event</th>
                      <th className="pr-3">Qty</th>
                      <th>Prescriber</th>
                    </tr>
                  </thead>
                  <tbody>
                    {h1.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-3 text-muted-foreground">No Schedule H1 entries in this range.</td>
                      </tr>
                    )}
                    {h1.map((r, i) => (
                      <tr key={`${r.sale_id}-${r.direction}-${i}`} className="border-b">
                        <td className="py-2 pr-3">{fmt(r.event_at)}</td>
                        <td className="pr-3">{r.item_name}</td>
                        <td className="pr-3 capitalize">{r.direction}</td>
                        <td className="pr-3">{r.qty}</td>
                        <td>{r.prescriber_name_snapshot ?? "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </TabsContent>

            <TabsContent value="ndps">
              <div className="mb-2 flex justify-end">
                <ExportCsvButton filename={`ndps-register-${from}-to-${to}.csv`} build={() => ndpsToCsv(ndps)} disabled={ndps.length === 0} />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left border-b">
                      <th className="py-2 pr-3">Date</th>
                      <th className="pr-3">Medicine</th>
                      <th className="pr-3">Event</th>
                      <th className="pr-3">Change</th>
                      <th>Running balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ndps.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-3 text-muted-foreground">No NDPS entries in this range.</td>
                      </tr>
                    )}
                    {ndps.map((r) => (
                      <tr key={r.movement_id} className="border-b">
                        <td className="py-2 pr-3">{fmt(r.event_at)}</td>
                        <td className="pr-3">{r.item_name}</td>
                        <td className="pr-3">{r.movement_type === "sale" ? "Dispensed" : "Returned"}</td>
                        <td className="pr-3">{r.qty_delta}</td>
                        <td>{r.running_balance}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </TabsContent>

            {doctorId && showK && (
              <TabsContent value="k"><ScheduleKTab doctorId={doctorId} applied={applied} /></TabsContent>
            )}
            {doctorId && (
              <TabsContent value="forms"><NdpsFormsTab doctorId={doctorId} applied={applied} /></TabsContent>
            )}
            {doctorId && (
              <TabsContent value="x"><ScheduleXTab doctorId={doctorId} applied={applied} /></TabsContent>
            )}
            {doctorId && (
              <TabsContent value="close">
                <DayCloseTab
                  doctorId={doctorId}
                  rows={dayClose}
                  from={applied.from || from}
                  to={applied.to || to}
                  canClose={can("pharmacy.manage")}
                  onClosed={refreshDayClose}
                  error={dayError}
                />
              </TabsContent>
            )}
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
};

export default PharmacyCompliancePage;
