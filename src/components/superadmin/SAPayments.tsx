// Super Admin payments screen: Overview (collection + platform charge), All Payments,
// Doctor-wise Earnings and Payout History (read-only records). The only mutating action is the
// calculate-monthly-earnings rollup (admin-JWT checked server-side too). There is no payment
// gateway, so nothing here sends money.
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Wallet,
  IndianRupee,
  PieChart,
  History,
  Loader2,
  Info,
  RefreshCw,
  Users2,
  CreditCard,
  Percent,
} from "lucide-react";
import DoctorGroupCard from "@/components/shared/DoctorGroupCard";
import { format } from "date-fns";
import { toast } from "sonner";
import { usePaymentMode } from "@/hooks/usePaymentMode";
import TestModeBadge from "@/components/shared/TestModeBadge";
import type { Tables } from "@/integrations/supabase/types";
import { useSuperAdminAccess } from "@/contexts/SuperAdminAccessContext";

type Payment = Tables<"payments">;
type Ledger = Tables<"doctor_ledger">;
type Payout = Tables<"payouts">;
type ProfileLite = {
  id: string;
  full_name: string | null;
  clinic_name: string | null;
};
type AppointmentLite = {
  id: string;
  doctor_id: string;
  patient_name: string | null;
  patient_phone: string | null;
  created_at: string;
};

const payoutStatusStyle: Record<
  string,
  { bg: string; text: string; label: string }
> = {
  pending: { bg: "bg-warning/10", text: "text-warning", label: "Pending" },
  processing: { bg: "bg-royal/10", text: "text-royal", label: "Processing" },
  processed: { bg: "bg-success/10", text: "text-success", label: "Paid" },
  failed: {
    bg: "bg-destructive/10",
    text: "text-destructive",
    label: "Failed",
  },
  cancelled: {
    bg: "bg-muted",
    text: "text-muted-foreground",
    label: "Cancelled",
  },
};

const SAPayments = () => {
  const { can } = useSuperAdminAccess();
  const { isMock: paymentModeIsMock } = usePaymentMode();
  const [payments, setPayments] = useState<Payment[]>([]);
  const [ledger, setLedger] = useState<Ledger[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [profiles, setProfiles] = useState<Record<string, ProfileLite>>({});
  const [appointments, setAppointments] = useState<AppointmentLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [runningCalc, setRunningCalc] = useState(false);
  const [drillDoctorId, setDrillDoctorId] = useState<string | null>(null);
  const [drillPatientKey, setDrillPatientKey] = useState<string | null>(null);

  const loadData = async () => {
    const [
      paymentsRes,
      ledgerRes,
      payoutsRes,
      profilesRes,
      appointmentsRes,
    ] = await Promise.all([
      supabase
        .from("payments")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(300),
      supabase.from("doctor_ledger").select("*"),
      supabase
        .from("payouts")
        .select("*")
        .order("created_at", { ascending: false }),
      supabase
        .from("profiles")
        .select("id, full_name, clinic_name"),
      supabase
        .from("appointments")
        .select("id, doctor_id, patient_name, patient_phone, created_at"),
    ]);
    setPayments(paymentsRes.data || []);
    setLedger(ledgerRes.data || []);
    setPayouts(payoutsRes.data || []);
    const map: Record<string, ProfileLite> = {};
    (profilesRes.data || []).forEach((p) => {
      map[p.id] = p;
    });
    setProfiles(map);
    setAppointments((appointmentsRes.data || []) as AppointmentLite[]);
    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, []);

  const doctorLabel = (id: string) => profiles[id]?.full_name || id.slice(0, 8);
  const appointmentById = new Map(appointments.map((a) => [a.id, a]));
  const paymentById = new Map(payments.map((p) => [p.id, p]));

  const totalCollected = payments
    .filter((p) => p.status === "captured")
    .reduce((s, p) => s + Number(p.amount || 0), 0);

  const activeLedger = ledger.filter((l) => !l.refunded);

  const totalPlatformCommission = activeLedger.reduce(
    (s, l) => s + Number(l.commission_amount || 0),
    0,
  );

  const totalDoctorShare = activeLedger.reduce(
    (s, l) => s + Number(l.doctor_share || 0),
    0,
  );

  const pendingPayoutTotal = payouts
    .filter((p) => p.status === "pending" || p.status === "processing")
    .reduce((s, p) => s + Number(p.total_amount || 0), 0);

  // Overview metrics: Gross collected, Platform commission, doctor share and legacy payouts
  const overviewCards = [
    {
      label: "Gross Collected",
      value: totalCollected,
      icon: IndianRupee,
      gradient: "from-royal to-teal",
    },
    {
      label: "Platform Commission",
      value: totalPlatformCommission,
      icon: Percent,
      gradient: "from-indigo-600 to-royal",
    },
    {
      label: "Doctor Net Share",
      value: totalDoctorShare,
      icon: Users2,
      gradient: "from-teal to-emerald-600",
    },
    {
      label: "Awaiting Payout",
      value: pendingPayoutTotal,
      icon: Wallet,
      gradient: "from-warning to-royal",
    },
  ];

  const paymentsByDoctor = (() => {
    const map = new Map<string, { count: number; total: number }>();
    for (const p of payments) {
      const row = map.get(p.doctor_id) || { count: 0, total: 0 };
      row.count += 1;
      row.total += Number(p.amount);
      map.set(p.doctor_id, row);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].total - a[1].total);
  })();

  const patientKeyFor = (p: Payment) => {
    const appt = p.appointment_id
      ? appointmentById.get(p.appointment_id)
      : undefined;
    return appt?.patient_phone || `unknown-${p.id}`;
  };

  const doctorEarnings = (() => {
    const byDoctor = new Map<
      string,
      {
        gross: number;
        commission: number;
        doctorShare: number;
        unpaid: number;
        count: number;
      }
    >();
    activeLedger.forEach((l) => {
      const row = byDoctor.get(l.doctor_id) || {
        gross: 0,
        commission: 0,
        doctorShare: 0,
        unpaid: 0,
        count: 0,
      };
      row.gross += Number(l.gross_amount || 0);
      row.commission += Number(l.commission_amount || 0);
      row.doctorShare += Number(l.doctor_share || 0);
      if (!l.paid) row.unpaid += Number(l.doctor_share || 0);
      row.count += 1;
      byDoctor.set(l.doctor_id, row);
    });
    return Array.from(byDoctor.entries()).sort(
      (a, b) => b[1].gross - a[1].gross,
    );
  })();

  const payoutStatusCounts = (
    Object.keys(payoutStatusStyle) as Array<keyof typeof payoutStatusStyle>
  )
    .map((status) => ({
      status,
      count: payouts.filter((p) => p.status === status).length,
    }))
    .filter((s) => s.count > 0);

  const topEarners = doctorEarnings.slice(0, 5);
  const topEarnersMax = topEarners[0]?.[1].gross ?? 0;

  const patientsForDrillDoctor = (() => {
    if (!drillDoctorId) return [];
    const map = new Map<
      string,
      { patientName: string; count: number; total: number; lastDate: string }
    >();
    for (const p of payments) {
      if (p.doctor_id !== drillDoctorId) continue;
      const appt = p.appointment_id
        ? appointmentById.get(p.appointment_id)
        : undefined;
      const key = patientKeyFor(p);
      const row = map.get(key) || {
        patientName: appt?.patient_name || "Unknown patient",
        count: 0,
        total: 0,
        lastDate: p.created_at,
      };
      row.count += 1;
      row.total += Number(p.amount);
      if (p.created_at > row.lastDate) row.lastDate = p.created_at;
      map.set(key, row);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].total - a[1].total);
  })();

  const transactionsForDrillPatient = (() => {
    if (!drillDoctorId || !drillPatientKey) return [];
    return payments
      .filter(
        (p) =>
          p.doctor_id === drillDoctorId && patientKeyFor(p) === drillPatientKey,
      )
      .sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
  })();

  const drillPatientName = patientsForDrillDoctor.find(
    ([key]) => key === drillPatientKey,
  )?.[1].patientName;

  const payoutHistory = payouts;

  const runMonthlyCalculation = async () => {
    setRunningCalc(true);
    const { data, error } = await supabase.functions.invoke(
      "calculate-monthly-earnings",
      { body: {} },
    );
    setRunningCalc(false);
    if (error) {
      toast.error("Couldn't run the monthly rollup. Please try again.");
      return;
    }
    toast.success(`Rollup complete for ${data?.month}`, {
      description: `${data?.doctors ?? 0} doctor record(s) updated.`,
    });
    loadData();
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-7 w-7 animate-spin text-royal" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h1 className="font-heading font-bold text-2xl text-primary flex items-center gap-2 flex-wrap">
          <Wallet className="h-6 w-6 text-royal" /> Payments & Payouts
          {paymentModeIsMock && <TestModeBadge />}
        </h1>
        <Button
          size="sm"
          variant="outline"
          onClick={runMonthlyCalculation}
          disabled={runningCalc || !can("payments.payout")}
          className="gap-1.5"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${runningCalc ? "animate-spin" : ""}`}
          />
          {runningCalc ? "Running..." : "Run Monthly Earnings Calculation"}
        </Button>
      </div>

      <Card className="border-royal/30 bg-royal/5">
        <CardContent className="p-4 flex items-start gap-3">
          <Info className="h-5 w-5 text-royal flex-shrink-0 mt-0.5" />
          <div className="text-sm text-muted-foreground space-y-1">
            <p>
              <strong>Platform charge:</strong> each online patient payment
              records the configured Platform Charge % and the doctor's net
              share. Money is not moved from this screen.
            </p>
            <p className="text-xs text-muted-foreground/80">
              Configure the default percentage in Feature Flags or set a
              per-doctor override on any Doctor Detail page. Earlier monthly
              payout records are kept below for history.
            </p>
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="overview" className="space-y-5">
        <TabsList className="bg-card border border-border h-11 flex-wrap">
          <TabsTrigger value="overview" className="gap-1.5">
            <PieChart className="h-3.5 w-3.5" /> Overview
          </TabsTrigger>
          <TabsTrigger value="payments" className="gap-1.5">
            <CreditCard className="h-3.5 w-3.5" /> All Payments
          </TabsTrigger>
          <TabsTrigger value="doctors" className="gap-1.5">
            <Users2 className="h-3.5 w-3.5" /> Doctor-wise Earnings
          </TabsTrigger>
          <TabsTrigger value="history" className="gap-1.5">
            <History className="h-3.5 w-3.5" /> Payout History
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {overviewCards.map((c) => (
              <Card
                key={c.label}
                className="border-0 shadow-none overflow-hidden"
              >
                <CardContent
                  className={`p-5 bg-gradient-to-br ${c.gradient} text-white relative`}
                >
                  <div className="absolute top-3 right-3 opacity-20">
                    <c.icon className="h-10 w-10" />
                  </div>
                  <div className="relative z-10">
                    <div className="text-xs font-medium text-white/80">
                      {c.label}
                    </div>
                    <div className="font-heading font-extrabold text-xl mt-1">
                      ₹{c.value.toLocaleString("en-IN")}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Payout Status</CardTitle>
              </CardHeader>
              <CardContent>
                {payoutStatusCounts.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No payouts calculated yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {payoutStatusCounts.map(({ status, count }) => {
                      const style = payoutStatusStyle[status];
                      return (
                        <div
                          key={status}
                          className="flex items-center justify-between text-sm"
                        >
                          <Badge
                            variant="outline"
                            className={`text-[10px] ${style.bg} ${style.text}`}
                          >
                            {style.label}
                          </Badge>
                          <span className="font-medium text-foreground">
                            {count}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Top Earning Doctors</CardTitle>
              </CardHeader>
              <CardContent>
                {topEarners.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No earnings yet.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {topEarners.map(([doctorId, e]) => (
                      <div key={doctorId}>
                        <div className="flex items-center justify-between text-sm mb-1">
                          <span className="text-foreground font-medium truncate">
                            {doctorLabel(doctorId)}
                          </span>
                          <span className="text-muted-foreground">
                            ₹{e.gross.toLocaleString("en-IN")}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-secondary overflow-hidden">
                          <div
                            className="h-full bg-royal rounded-full"
                            style={{
                              width: `${topEarnersMax ? (e.gross / topEarnersMax) * 100 : 0}%`,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="payments" className="space-y-3">
          <div className="flex items-center gap-1.5 text-sm flex-wrap">
            <button
              className={`hover:underline ${!drillDoctorId ? "font-semibold text-foreground" : "text-royal"}`}
              onClick={() => {
                setDrillDoctorId(null);
                setDrillPatientKey(null);
              }}
            >
              All Doctors
            </button>
            {drillDoctorId && (
              <>
                <span className="text-muted-foreground">›</span>
                <button
                  className={`hover:underline ${!drillPatientKey ? "font-semibold text-foreground" : "text-royal"}`}
                  onClick={() => setDrillPatientKey(null)}
                >
                  {doctorLabel(drillDoctorId)}
                </button>
              </>
            )}
            {drillPatientKey && (
              <>
                <span className="text-muted-foreground">›</span>
                <span className="font-semibold text-foreground">
                  {drillPatientName}
                </span>
              </>
            )}
          </div>

          <div className="space-y-2">
            {!drillDoctorId ? (
              paymentsByDoctor.length === 0 ? (
                <EmptyState icon={CreditCard} text="No payments yet" />
              ) : (
                paymentsByDoctor.map(([doctorId, s]) => (
                  <Card
                    key={doctorId}
                    className="border-border/60 shadow-none hover:shadow-sm transition-shadow cursor-pointer"
                    onClick={() => setDrillDoctorId(doctorId)}
                  >
                    <CardContent className="p-4 flex items-center justify-between gap-3">
                      <span className="text-sm font-medium text-foreground">
                        {doctorLabel(doctorId)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {s.count} transaction{s.count === 1 ? "" : "s"} · ₹
                        {s.total.toLocaleString("en-IN")}
                      </span>
                    </CardContent>
                  </Card>
                ))
              )
            ) : !drillPatientKey ? (
              patientsForDrillDoctor.length === 0 ? (
                <EmptyState
                  icon={CreditCard}
                  text="No payments for this doctor"
                />
              ) : (
                patientsForDrillDoctor.map(([key, s]) => (
                  <Card
                    key={key}
                    className="border-border/60 shadow-none hover:shadow-sm transition-shadow cursor-pointer"
                    onClick={() => setDrillPatientKey(key)}
                  >
                    <CardContent className="p-4 flex items-center justify-between gap-3">
                      <span className="text-sm font-medium text-foreground">
                        {s.patientName}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {s.count} transaction{s.count === 1 ? "" : "s"} · ₹
                        {s.total.toLocaleString("en-IN")} · last{" "}
                        {format(new Date(s.lastDate), "d MMM yyyy")}
                      </span>
                    </CardContent>
                  </Card>
                ))
              )
            ) : transactionsForDrillPatient.length === 0 ? (
              <EmptyState icon={CreditCard} text="No transactions" />
            ) : (
              transactionsForDrillPatient.map((p) => {
                const orphaned =
                  p.status === "captured" &&
                  (p.needs_refund || !p.appointment_id);
                return (
                  <Card
                    key={p.id}
                    className={`border-border/60 shadow-none ${orphaned ? "border-destructive/40" : ""}`}
                  >
                    <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-foreground truncate">
                          {p.razorpay_order_id || "—"}
                        </div>
                        <div className="text-xs text-muted-foreground truncate">
                          {format(new Date(p.created_at), "d MMM yyyy, h:mm a")}
                          {p.method ? ` · ${p.method}` : ""}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 flex-shrink-0">
                        {p.is_mock && <TestModeBadge />}
                        {orphaned && (
                          <Badge
                            variant="outline"
                            className="text-[10px] bg-destructive/10 text-destructive"
                          >
                            Needs Refund Review
                          </Badge>
                        )}
                        <span className="font-heading font-bold text-foreground">
                          ₹{Number(p.amount).toLocaleString("en-IN")}
                        </span>
                      </div>
                    </CardContent>
                  </Card>
                );
              })
            )}
          </div>
        </TabsContent>

        <TabsContent value="doctors" className="space-y-2">
          {doctorEarnings.length === 0 ? (
            <EmptyState icon={Users2} text="No doctor earnings yet" />
          ) : (
            doctorEarnings.map(([doctorId, e]) => {
              const effectivePct =
                e.gross > 0
                  ? Math.round((e.commission / e.gross) * 10000) / 100
                  : 0;
              return (
                <DoctorGroupCard
                  key={doctorId}
                  doctorName={doctorLabel(doctorId)}
                  clinicName={profiles[doctorId]?.clinic_name ?? null}
                  count={e.count}
                  itemLabel="transaction"
                >
                  <div className="p-4 space-y-2 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">
                        Gross Amount
                      </span>
                      <span className="font-medium text-foreground">
                        ₹{e.gross.toLocaleString("en-IN")}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">
                        Platform Charge
                      </span>
                      <span className="font-medium text-foreground">
                        {effectivePct}% · ₹
                        {e.commission.toLocaleString("en-IN")}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">
                        Doctor Net Share
                      </span>
                      <span className="font-semibold text-success">
                        ₹{e.doctorShare.toLocaleString("en-IN")}
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-border">
                      <span className="text-muted-foreground">
                        Unpaid / Pending Settlement
                      </span>
                      <Badge
                        variant="outline"
                        className={`text-[10px] ${e.unpaid > 0 ? "bg-warning/10 text-warning" : "bg-success/10 text-success"}`}
                      >
                        {e.unpaid > 0
                          ? `₹${e.unpaid.toLocaleString("en-IN")}`
                          : "Fully paid out"}
                      </Badge>
                    </div>
                  </div>
                </DoctorGroupCard>
              );
            })
          )}
        </TabsContent>

        <TabsContent value="history" className="space-y-2">
          {payoutHistory.length === 0 ? (
            <EmptyState icon={History} text="No payout history yet" />
          ) : (
            payoutHistory.map((p) => {
              const style = payoutStatusStyle[p.status];
              return (
                <Card key={p.id} className="border-border/60 shadow-none">
                  <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-foreground">
                        {doctorLabel(p.doctor_id)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {p.month}
                        {p.failure_reason ? ` · ${p.failure_reason}` : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      {p.is_mock && <TestModeBadge />}
                      <Badge
                        variant="outline"
                        className={`text-[10px] ${style.bg} ${style.text}`}
                      >
                        {style.label}
                      </Badge>
                      <span className="font-heading font-bold text-foreground">
                        ₹{Number(p.total_amount).toLocaleString("en-IN")}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
};

const EmptyState = ({
  icon: Icon,
  text,
  sub,
}: {
  icon: typeof Wallet;
  text: string;
  sub?: string;
}) => (
  <Card className="border-border/60 shadow-none">
    <CardContent className="py-16 text-center">
      <Icon className="h-12 w-12 text-royal/20 mx-auto mb-3" />
      <p className="text-muted-foreground font-medium">{text}</p>
      {sub && <p className="text-xs text-muted-foreground/60 mt-1">{sub}</p>}
    </CardContent>
  </Card>
);

export default SAPayments;
