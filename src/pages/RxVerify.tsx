import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { BadgeCheck, Loader2, ShieldAlert } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

type Verified = {
  status: "issued" | "amended";
  issued_on: string | null;
  doctor: { name: string | null; registration_number: string | null; qualifications: string | null; clinic_name: string | null };
};
type RpcFn = (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
type Phase = { kind: "loading" } | { kind: "genuine"; data: Verified } | { kind: "failed" };

const formatDate = (iso: string | null) => {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
};

// Public check of a prescription's code (printed on the slip). It answers who issued it and when, and nothing
// about the patient. noindex + no-referrer, and one neutral failure message that never says why.
const RxVerify = () => {
  const { code = "" } = useParams<{ code: string }>();
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots"; robots.content = "noindex, nofollow";
    const referrer = document.createElement("meta");
    referrer.name = "referrer"; referrer.content = "no-referrer";
    document.head.append(robots, referrer);
    const prevTitle = document.title;
    document.title = "Verify prescription";
    return () => { robots.remove(); referrer.remove(); document.title = prevTitle; };
  }, []);

  useEffect(() => {
    let live = true;
    setPhase({ kind: "loading" });
    (async () => {
      try {
        const { data, error } = await (supabase.rpc as unknown as RpcFn)("verify_prescription", { _code: code });
        if (!live) return;
        const r = data as { ok?: boolean; status?: string; issued_on?: string | null; doctor?: Verified["doctor"] } | null;
        if (error || !r || r.ok !== true || !r.doctor) { setPhase({ kind: "failed" }); return; }
        setPhase({
          kind: "genuine",
          data: { status: r.status === "amended" ? "amended" : "issued", issued_on: r.issued_on ?? null, doctor: r.doctor },
        });
      } catch {
        if (live) setPhase({ kind: "failed" });
      }
    })();
    return () => { live = false; };
  }, [code, attempt]);

  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-8 bg-secondary/40">
      <div className="w-full max-w-sm rounded-2xl border bg-card p-6 text-center space-y-4" aria-live="polite">
        {phase.kind === "loading" && (
          <>
            <Loader2 className="h-8 w-8 mx-auto animate-spin text-muted-foreground" aria-hidden />
            <p className="text-sm text-muted-foreground">Checking the code...</p>
          </>
        )}
        {phase.kind === "failed" && (
          <>
            <ShieldAlert className="h-10 w-10 mx-auto text-warning" aria-hidden />
            <h1 className="font-heading text-xl font-semibold">We could not verify this code</h1>
            <p className="text-sm text-muted-foreground">Check the code on the prescription, or ask the clinic.</p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="inline-flex h-11 items-center rounded-lg border px-4 text-sm font-medium">Try again</button>
          </>
        )}
        {phase.kind === "genuine" && (
          <>
            <BadgeCheck className="h-10 w-10 mx-auto text-success" aria-hidden />
            <h1 className="font-heading text-xl font-semibold">This prescription is genuine</h1>
            <dl className="text-left text-sm space-y-2">
              {phase.data.doctor.name && (
                <div><dt className="text-xs text-muted-foreground">Doctor</dt><dd className="font-medium">Dr. {phase.data.doctor.name}{phase.data.doctor.qualifications ? `, ${phase.data.doctor.qualifications}` : ""}</dd></div>
              )}
              {phase.data.doctor.registration_number && (
                <div><dt className="text-xs text-muted-foreground">Registration number</dt><dd className="font-medium">{phase.data.doctor.registration_number}</dd></div>
              )}
              {phase.data.doctor.clinic_name && (
                <div><dt className="text-xs text-muted-foreground">Clinic</dt><dd className="font-medium">{phase.data.doctor.clinic_name}</dd></div>
              )}
              {formatDate(phase.data.issued_on) && (
                <div><dt className="text-xs text-muted-foreground">Issued on</dt><dd className="font-medium">{formatDate(phase.data.issued_on)}</dd></div>
              )}
            </dl>
            {phase.data.status === "amended" && (
              <p className="text-xs rounded-lg bg-secondary px-3 py-2 text-muted-foreground">This prescription was amended after it was issued.</p>
            )}
          </>
        )}
      </div>
    </main>
  );
};

export default RxVerify;
