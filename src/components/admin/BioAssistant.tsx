import { useId, useMemo, useState, type ReactNode } from "react";
import { Check, Loader2, Sparkles, Undo2, Wand2, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  BIO_MAX, analyzeBio, buildBioFromDetails, sanitizeBio, topicsFor,
} from "@/lib/doctorBio";

export interface BioAssistantContext {
  name?: string | null;
  specialization?: string | null;
  qualifications?: string | null;
  experience?: number | string | null;
  clinicName?: string | null;
  locality?: string | null;
  city?: string | null;
  services?: Array<string | null | undefined> | null;
}

interface Props {
  value: string;
  onChange: (next: string) => void;
  context: BioAssistantContext;
  disabled?: boolean;
  /** Prefix for element ids, so the block can appear twice on a page. */
  idPrefix: string;
  /** Optional extra line after the "where it appears" help (for example a minimum-length nudge). */
  helpText?: ReactNode;
  rows?: number;
  /** One line saying where this text is shown. Defaults to the clinic website About section. */
  appearsOn?: ReactNode;
}

type Pending = "fill" | null;
type Panel = "fill" | "ai" | null;
type Tone = "professional" | "warm";

export const BIO_APPEARS_ON = "Shown in the About section of your clinic website. Plain text only.";

const ADVICE = "Mention your specialty, city and qualifications so patients searching on Google find you.";
const AI_TIMEOUT_MS = 35_000;

const aiErrorMessage = (status: number, serverMessage?: string): string => {
  if (status === 429) return "You have used all your AI bios for this hour. Try again later, or use Fill from my details.";
  if (status === 403) return "AI writing is not available for your account. You can still use Fill from my details.";
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status === 400) return serverMessage ? `Please check your details: ${serverMessage}.` : "Please check your details and try again.";
  if (status === 504) return "The AI took too long. Please try again.";
  return "The AI could not write your bio right now. Please try again in a moment, or use Fill from my details.";
};

/**
 * One bio editor for the owner's Profile, the Doctors form and a doctor login's own card: a plain-text
 * box with a live counter, two named helpers ("Fill from my details" and "Write with AI") that open a
 * small panel, Undo, and a collapsed "Search visibility tips" list. AI drafts are previewed with Use /
 * Discard and only ever land in the box when chosen; saving stays with the caller.
 */
const BioAssistant = ({ value, onChange, context, disabled = false, idPrefix, helpText, rows = 5, appearsOn = BIO_APPEARS_ON }: Props) => {
  const uid = useId();
  const id = `${idPrefix}-bio`;
  const [previous, setPrevious] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [tone, setTone] = useState<Tone>("professional");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  const topics = useMemo(() => topicsFor(context.specialization), [context.specialization]);
  const services = useMemo(() => (context.services ?? []).filter((s): s is string => !!s && !!s.trim()).slice(0, 6), [context.services]);
  const analysis = useMemo(
    () => analyzeBio(value, {
      specialization: context.specialization, qualifications: context.qualifications,
      experienceYears: context.experience, city: context.city, locality: context.locality,
    }),
    [value, context.specialization, context.qualifications, context.experience, context.city, context.locality],
  );

  const apply = (next: string) => {
    setPrevious(value);
    onChange(next);
  };

  const doFill = () => {
    const built = buildBioFromDetails({
      name: context.name, specialization: context.specialization, qualifications: context.qualifications,
      experienceYears: context.experience, clinicName: context.clinicName, locality: context.locality,
      city: context.city, services, conditions: picked,
    });
    if (!built) {
      setError("Add your name or specialization first, then try again.");
      return;
    }
    setError(null);
    apply(sanitizeBio(built));
    setPanel(null);
    setStatus("Your bio was filled from your details. Review it, then press Save. Nothing is published until you save.");
  };

  const doAi = async () => {
    setError(null);
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setError("You appear to be offline. Check your connection and try again.");
      return;
    }
    if (!context.name?.trim() && !context.specialization?.trim()) {
      setError("Add your name or specialization first, then try again.");
      return;
    }
    setBusy(true);
    setStatus("Writing your bio...");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) {
        setError(aiErrorMessage(401));
        return;
      }
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-bio-writer`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          name: context.name ?? "",
          specialization: context.specialization ?? "",
          qualifications: context.qualifications ?? "",
          experienceYears: context.experience === "" ? null : context.experience ?? null,
          clinicName: context.clinicName ?? "",
          locality: context.locality ?? "",
          city: context.city ?? "",
          services,
          conditions: picked,
          tone,
          optionalNotes: notes.trim(),
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(aiErrorMessage(res.status, typeof body?.error === "string" ? body.error : undefined));
        return;
      }
      const body = await res.json().catch(() => ({}));
      const bio = typeof body?.bio === "string" ? sanitizeBio(body.bio) : "";
      if (!bio) {
        setError("The AI did not return a bio. Please try again.");
        return;
      }
      setDraft(bio);
      setStatus("The AI wrote a draft. Read it below, then choose Use this draft or Discard.");
    } catch (err) {
      const timedOut = err instanceof DOMException && err.name === "AbortError";
      setError(timedOut ? "The AI took too long. Please try again." : "Could not reach the AI. Check your connection and try again.");
    } finally {
      clearTimeout(timer);
      setBusy(false);
      setStatus((s) => (s === "Writing your bio..." ? "" : s));
    }
  };

  const requestFill = () => {
    if (value.trim()) setPending("fill");
    else doFill();
  };

  const confirmFill = () => {
    setPending(null);
    doFill();
  };

  const useDraft = () => {
    if (draft === null) return;
    apply(draft);
    setDraft(null);
    setPanel(null);
    setStatus("The AI draft is now in your bio. Correct anything that is not true, then press Save. Nothing is published until you save.");
  };

  const discardDraft = () => {
    setDraft(null);
    setStatus("The AI draft was discarded. Your bio was not changed.");
  };

  const togglePanel = (kind: Exclude<Panel, null>) => {
    setPending(null);
    setError(null);
    setPanel((p) => (p === kind ? null : kind));
  };

  const undo = () => {
    if (previous === null) return;
    onChange(previous);
    setPrevious(null);
    setStatus("Your previous bio was restored.");
  };

  const toggleTopic = (t: string) =>
    setPicked((p) => (p.includes(t) ? p.filter((x) => x !== t) : p.length >= 8 ? p : [...p, t]));

  const locked = disabled || busy;
  const metCount = analysis.checks.filter((c) => c.ok).length;

  const conditionBoxes = (prefix: string, legend: string, note?: string) => topics.length > 0 && (
    <fieldset className="space-y-1.5">
      <legend className="text-xs font-medium text-foreground">{legend}</legend>
      {note && <p className="text-[11px] text-muted-foreground">{note}</p>}
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {topics.map((t, i) => (
          <label key={t} htmlFor={`${uid}-${prefix}${i}`} className="inline-flex items-center gap-1.5 text-sm">
            <input id={`${uid}-${prefix}${i}`} type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]"
              checked={picked.includes(t)} disabled={locked} onChange={() => toggleTopic(t)} />
            {t}
          </label>
        ))}
      </div>
    </fieldset>
  );

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={id}>Bio</Label>
        <Textarea id={id} rows={rows} value={value} maxLength={BIO_MAX} disabled={disabled || busy}
          aria-describedby={`${id}-help`} onChange={(e) => onChange(e.target.value)} />
        <div id={`${id}-help`} className="flex flex-wrap items-start justify-between gap-x-3 text-[11px] text-muted-foreground">
          <span>
            {appearsOn}
            {helpText && <> {helpText}</>}
          </span>
          <span className="tabular-nums"><span data-testid="bio-counter">{value.length}/{BIO_MAX}</span> characters</span>
        </div>
      </div>

      {!disabled && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={locked} aria-expanded={panel === "fill"}
              onClick={() => togglePanel("fill")}>
              <Wand2 className="mr-1.5 h-4 w-4" aria-hidden="true" /> Fill from my details
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={locked} aria-expanded={panel === "ai"}
              onClick={() => togglePanel("ai")}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="mr-1.5 h-4 w-4" aria-hidden="true" />}
              Write with AI
            </Button>
            {previous !== null && (
              <Button type="button" variant="ghost" size="sm" disabled={locked} onClick={undo}>
                <Undo2 className="mr-1.5 h-4 w-4" aria-hidden="true" /> Undo
              </Button>
            )}
          </div>

          {panel === "fill" && (
            <div className="space-y-3 rounded-lg border border-dashed p-3">
              <p className="text-xs text-muted-foreground">
                Builds a short bio from your name, specialty, qualifications, experience and clinic details. No AI is used.
              </p>
              {conditionBoxes("t", "Add conditions you treat (optional)", "Tick only what you actually treat. You are responsible for what your bio says.")}
              <Button type="button" size="sm" disabled={locked} onClick={requestFill}>Insert into my bio</Button>
            </div>
          )}

          {panel === "ai" && (
            <div className="space-y-3 rounded-lg border border-dashed p-3">
              <p className="text-xs text-muted-foreground">
                The AI writes a draft from your details. You read it first; your bio only changes if you choose Use this draft.
              </p>
              {conditionBoxes("a", "Conditions you treat (optional)")}
              <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                <div className="space-y-1">
                  <Label htmlFor={`${id}-notes`} className="text-xs">Anything else that is true about you (optional, for the AI)</Label>
                  <input id={`${id}-notes`} value={notes} maxLength={300} disabled={locked} onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. Fellowship in dermatosurgery, speaks Hindi and English"
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`${id}-tone`} className="text-xs">Tone</Label>
                  <select id={`${id}-tone`} value={tone} disabled={locked} onChange={(e) => setTone(e.target.value as Tone)}
                    className="flex h-9 rounded-md border border-input bg-background px-2 text-sm">
                    <option value="professional">Professional</option>
                    <option value="warm">Warm</option>
                  </select>
                </div>
              </div>
              <Button type="button" size="sm" disabled={locked} onClick={() => void doAi()}>
                {draft === null ? "Write draft" : "Write another draft"}
              </Button>
              {draft !== null && (
                <div className="space-y-2 rounded-md border bg-secondary/50 p-3" data-testid="ai-draft">
                  <p className="text-xs font-medium text-foreground">AI draft (not saved)</p>
                  <p className="whitespace-pre-line break-words text-sm">{draft}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" disabled={locked} onClick={useDraft}>Use this draft</Button>
                    <Button type="button" size="sm" variant="outline" disabled={locked} onClick={discardDraft}>Discard</Button>
                  </div>
                  {value.trim() && <p className="text-[11px] text-muted-foreground">Using it replaces your current bio. You can press Undo afterwards.</p>}
                </div>
              )}
            </div>
          )}

          {pending && (
            <div role="alertdialog" aria-label="Replace your bio?" className="rounded-md bg-secondary p-3 text-sm">
              <p>This replaces the bio you have written. You can press Undo afterwards.</p>
              <div className="mt-2 flex gap-2">
                <Button type="button" size="sm" onClick={confirmFill}>Replace my bio</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setPending(null)}>Keep my bio</Button>
              </div>
            </div>
          )}

          <p role="status" aria-live="polite" className="min-h-[1rem] text-xs text-muted-foreground">{status}</p>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
      )}

      <section aria-label="Search visibility tips">
        <details className="rounded-md border px-3 py-2">
          <summary className="cursor-pointer text-xs font-semibold text-foreground">
            Search visibility tips <span className="font-normal text-muted-foreground">({metCount} of {analysis.checks.length} done)</span>
          </summary>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {analysis.checks.map((c) => (
              <li key={c.key} className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs ${c.ok ? "border-success/30 bg-success/15 text-success" : "border-border bg-muted/40 text-muted-foreground"}`}>
                {c.ok ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <X className="h-3.5 w-3.5" aria-hidden="true" />}
                <span className="sr-only">{c.ok ? "Done: " : "Missing: "}</span>
                {c.label}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-muted-foreground">{ADVICE} {analysis.lengthHint}</p>
        </details>
      </section>
    </div>
  );
};

export default BioAssistant;
