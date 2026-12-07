import { useState } from "react";
import { Plus } from "lucide-react";
import { formatInr, useMrEarnings } from "@/hooks/useMrEarnings";
import { useMrInvites } from "@/hooks/useMrInvites";
import { useMrProfile } from "@/hooks/useMrProfile";
import { useMrReferral } from "@/hooks/useMrReferral";
import ActionNeededCard from "./ActionNeededCard";
import CommissionRatesCard from "./CommissionRatesCard";
import InviteDoctorDialog, { type InviteDialogState } from "./InviteDoctorDialog";
import MrStatCard from "./MrStatCard";
import MrTeamCard from "./MrTeamCard";
import RecentDoctorsTable from "./RecentDoctorsTable";
import ReferralLinkCard from "./ReferralLinkCard";

const IST = "Asia/Kolkata";

const greeting = (now = new Date()) => {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: IST, hour: "2-digit", hourCycle: "h23" }).format(now));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
};

const istMonthOf = (d: Date) => {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "2-digit" }).formatToParts(d);
  return `${p.find((x) => x.type === "year")!.value}-${p.find((x) => x.type === "month")!.value}`;
};

const MrHome = () => {
  const { profile } = useMrProfile();
  const { invites, loading } = useMrInvites();
  const { monthEarned, lifetimeEarned, rates } = useMrEarnings();
  const referral = useMrReferral();
  const [dialog, setDialog] = useState<InviteDialogState>(null);

  const firstName = profile?.full_name?.trim().split(/\s+/)[0] ?? "";
  const thisMonth = istMonthOf(new Date());
  const invitedThisMonth = invites.filter((i) => istMonthOf(new Date(i.created_at)) === thisMonth).length;

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-heading text-2xl font-bold text-[#0D1B6E] md:text-3xl">
            {firstName ? `${greeting()}, ${firstName}` : greeting()}
          </h1>
          <p className="mt-1 text-sm text-slate-600">Here's how your doctor referrals are doing this month.</p>
        </div>
        <button
          type="button"
          onClick={() => setDialog({ kind: "add" })}
          className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-[#1565C0] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1257A6]"
        >
          <Plus className="h-4 w-4" aria-hidden="true" /> Add Doctor
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <MrStatCard
          label="Doctors invited"
          value={String(invites.length)}
          sub={invitedThisMonth > 0 ? `+${invitedThisMonth} this month` : undefined}
          loading={loading}
        />
        <MrStatCard
          label="Signed up"
          value={String(referral.signedUp)}
          sub={referral.signedUp > 0 ? `${referral.onTrial} on free trial` : undefined}
        />
        <MrStatCard label="Paying doctors" value={String(referral.paying)} />
        <MrStatCard
          dark
          label="Earned this month"
          value={formatInr(monthEarned)}
          sub={`${formatInr(lifetimeEarned)} lifetime`}
        />
        <MrStatCard label="My MR team" value={String(referral.team.length)} />
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2"><ActionNeededCard items={referral.trialsEnding} /></div>
        <ReferralLinkCard code={referral.code} link={referral.link} loading={referral.loading} />
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2"><RecentDoctorsTable invites={invites.slice(0, 5)} loading={loading} /></div>
        <div className="space-y-5">
          <CommissionRatesCard rates={rates} />
          <MrTeamCard team={referral.team} />
        </div>
      </div>

      <InviteDoctorDialog
        state={dialog}
        onClose={() => setDialog(null)}
        onSaved={(s) => setDialog({ kind: "share", name: s.name, phone: s.phone })}
        onAddAnother={() => setDialog({ kind: "add" })}
      />
    </div>
  );
};

export default MrHome;
