import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Search, Stethoscope } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatInr } from "@/hooks/useMrEarnings";
import { formatDoctorPhone, useMrDoctors } from "@/hooks/useMrDoctors";
import { formatIstDate } from "@/lib/istDate";
import { resolveStatus, STATUS_FILTERS, type MrStatusFilter } from "@/lib/mrDoctorStatus";
import DoctorStatusBadge from "./DoctorStatusBadge";

const dash = (v: string | null | undefined) => (v && v.trim() ? v : "—");

// Doctors who signed up with this MR's referral code. Read-only: name, specialty, city, clinic, phone, signup date,
// and one status (Onboarding / Unpaid / Paid / Expired). Nothing about their patients, appointments or money.
const MyDoctorsTab = () => {
  const { doctors, loading, error, refetch } = useMrDoctors();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<MrStatusFilter>("all");

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return doctors.filter((d) => {
      if (filter !== "all" && resolveStatus(d) !== filter) return false;
      if (!q) return true;
      return [d.full_name, d.specialization ?? "", d.city ?? "", d.clinic_name ?? ""].some((x) => x.toLowerCase().includes(q));
    });
  }, [doctors, search, filter]);

  return (
    <div className="space-y-4">
      <h1 className="font-heading text-xl font-bold text-navy dark:text-foreground">My Doctors</h1>
      <p className="text-sm text-muted-foreground">Doctors who signed up with your referral code or link.</p>

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, specialty, city or clinic"
            aria-label="Search doctors" className="h-10 bg-white dark:bg-card pl-9" />
        </div>
        <Select value={filter} onValueChange={(v) => setFilter(v as MrStatusFilter)}>
          <SelectTrigger className="h-10 bg-white dark:bg-card sm:w-44" aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            {STATUS_FILTERS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {error ? (
        <div className="rounded-xl border border-border bg-white dark:bg-card p-8 text-center shadow-sm">
          <p className="text-sm text-destructive">Couldn't load your doctors.</p>
          <Button type="button" variant="outline" className="mt-3" onClick={() => refetch()}>Retry</Button>
        </div>
      ) : loading ? (
        <div className="rounded-xl border border-border bg-white dark:bg-card p-8 text-center text-sm text-muted-foreground shadow-sm">Loading…</div>
      ) : doctors.length === 0 ? (
        <div className="rounded-xl border border-border bg-white dark:bg-card p-8 text-center shadow-sm">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[#F0F7FF] dark:bg-muted">
            <Stethoscope className="h-5 w-5 text-royal" aria-hidden="true" />
          </div>
          <p className="text-sm text-muted-foreground">No doctors have signed up with your code yet.</p>
          <Button asChild className="mt-3 bg-royal dark:bg-primary text-white hover:bg-royal/90 dark:hover:bg-primary/90">
            <Link to="/mr">Get my referral link</Link>
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-border bg-white dark:bg-card p-8 text-center text-sm text-muted-foreground shadow-sm">No doctors match your search.</div>
      ) : (
        <>
          <Card className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Doctor</TableHead><TableHead>City</TableHead><TableHead>Clinic</TableHead>
                  <TableHead>Phone</TableHead><TableHead>Signed up</TableHead>
                  <TableHead>Status</TableHead><TableHead className="text-right">Earned</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((d, i) => (
                  <TableRow key={`${d.signed_up_at}-${i}`}>
                    <TableCell>
                      {d.doctor_id ? (
                        <Link to={`/mr/doctors/${d.doctor_id}`} className="font-medium text-royal hover:underline">{dash(d.full_name)}</Link>
                      ) : (
                        <div className="font-medium text-navy dark:text-foreground">{dash(d.full_name)}</div>
                      )}
                      <div className="text-xs text-muted-foreground">{dash(d.specialization)}</div>
                    </TableCell>
                    <TableCell>{dash(d.city)}</TableCell>
                    <TableCell>{dash(d.clinic_name)}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatDoctorPhone(d.phone)}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatIstDate(d.signed_up_at)}</TableCell>
                    <TableCell><DoctorStatusBadge doctor={d} /></TableCell>
                    <TableCell className="whitespace-nowrap text-right">{d.earned !== undefined ? formatInr(d.earned) : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          <div className="space-y-2 md:hidden">
            {rows.map((d, i) => (
              <Card key={`${d.signed_up_at}-${i}`} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    {d.doctor_id ? (
                      <Link to={`/mr/doctors/${d.doctor_id}`} className="font-heading font-bold text-royal hover:underline">{dash(d.full_name)}</Link>
                    ) : (
                      <div className="font-heading font-bold text-navy dark:text-foreground">{dash(d.full_name)}</div>
                    )}
                    <div className="text-xs text-muted-foreground">{dash(d.specialization)} · {dash(d.city)}</div>
                    {d.clinic_name && <div className="text-xs text-muted-foreground">{d.clinic_name}</div>}
                  </div>
                  <DoctorStatusBadge doctor={d} />
                </div>
                <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{formatDoctorPhone(d.phone)}</span>
                  <span>Signed up {formatIstDate(d.signed_up_at)}{d.earned !== undefined ? ` · Earned ${formatInr(d.earned)}` : ""}</span>
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

export default MyDoctorsTab;
