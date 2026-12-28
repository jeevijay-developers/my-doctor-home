// The server's prescribing safety check (check_prescription_safety), and the pure helpers that keep its alerts and
// the doctor's reasons attached to the right medicine while the prescription is being written.
import { supabase } from "@/integrations/supabase/client";
import { normalizeMedicineName } from "@/lib/pharmacy/dispenseMatch";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { fetchClinicalFlags } from "./patientFlags";
import { doseKind } from "./medicineLine";
import type { Alert, AlertTier } from "./safety";

export type SafetyAlert = Alert & { rule_id?: string };
/** What the server looked at: the number of enabled rules, the kinds of check, and a number that changes with the rules. */
export type SafetyChecked = { rules: number; kinds: string[]; version: number };
/** `scheduleUnknownLines` (indexes of lines whose schedule the server could not know) is absent in older answers. */
export type SafetyResult = { ok: true; checked: SafetyChecked; alerts: SafetyAlert[]; scheduleUnknownLines?: number[] } | { ok: false; error: string };

type CheckInput = { clinicId: string; patientId: string; medicines: MedicineItem[]; consultMode: string };
type Answer = { data: unknown; error: { message: string } | null };
// types.ts lags new RPCs, so the call is cast.
type UntypedRpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<Answer> };

/** Saving waits for the check, so a stalled connection has to end. */
export const CHECK_TIMEOUT_MS = 5000;
const TIERS: AlertTier[] = ["block", "warn", "info"];

const failed = (error: string): SafetyResult => ({ ok: false, error });

const isAlert = (v: unknown): v is SafetyAlert => {
  const a = v as Partial<SafetyAlert> | null;
  return !!a && TIERS.includes(a.tier as AlertTier) && typeof a.code === "string" && typeof a.message === "string";
};

// An answer that cannot be read in full is no answer: a dropped alert would look like a clean check.
const parse = (data: unknown): SafetyResult => {
  const d = data as {
    ok?: unknown; error?: unknown; checked?: Partial<SafetyChecked> & { schedule_unknown_lines?: unknown }; alerts?: unknown; schedule_unknown_lines?: unknown;
  } | null;
  if (d?.ok === false && typeof d.error === "string") return failed(d.error);
  const c = d?.checked;
  if (d?.ok !== true || typeof c?.rules !== "number" || !Array.isArray(c.kinds) || !Array.isArray(d.alerts) || !d.alerts.every(isAlert)) {
    return failed("BAD_ANSWER");
  }
  const out: SafetyResult = { ok: true, checked: { rules: c.rules, kinds: c.kinds.map(String), version: Number(c.version) || 0 }, alerts: d.alerts };
  // The server puts the list next to `checked`; the inside is read too. Absent (older answer) stays absent.
  const raw = Array.isArray(d.schedule_unknown_lines) ? d.schedule_unknown_lines : c.schedule_unknown_lines;
  if (Array.isArray(raw)) out.scheduleUnknownLines = raw.filter((n): n is number => Number.isInteger(n) && n >= 0);
  return out;
};

/** Never throws, and always answers within CHECK_TIMEOUT_MS. */
export async function checkSafety({ clinicId, patientId, medicines, consultMode }: CheckInput): Promise<SafetyResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("TIMEOUT")), CHECK_TIMEOUT_MS); });
    const { data, error } = await Promise.race([
      (supabase as unknown as UntypedRpc).rpc("check_prescription_safety", {
        _doctor_id: clinicId, _patient_id: patientId || null, _medicines: medicines, _consult_mode: consultMode || null,
      }),
      timeout,
    ]);
    return error ? failed(error.message) : parse(data);
  } catch (e) {
    return failed((e as { message?: string } | null)?.message ?? "UNKNOWN");
  } finally {
    clearTimeout(timer);
  }
}

/** Whether something is on the patient's record. "unreadable": this login cannot tell. "not_applicable": no point in saying so. */
export type Recorded = "yes" | "no" | "unreadable" | "not_applicable";
export type PatientDetails = { age: Recorded; kidney: Recorded; pregnancy: Recorded; breastfeeding: Recorded };

/** Kinds of rule that are skipped, without a word from the server, when a detail of the patient was never recorded. */
export const DETAIL_KINDS = ["pregnancy", "kidney", "elderly", "dose_limit"];

/**
 * Which of those details are recorded. The server reads them past the clinic's visibility settings, this login may not:
 * a missing row then proves nothing. Never throws.
 */
export async function fetchPatientDetails(
  { clinicId, patientId, canReadRecord, isDoctorLogin }: { clinicId: string; patientId: string; canReadRecord: boolean; isDoctorLogin: boolean },
): Promise<PatientDetails> {
  const person = async () => {
    try {
      const { data, error } = await supabase.from("patients").select("age, gender").eq("id", patientId).maybeSingle();
      return error ? null : data;
    } catch { return null; }
  };
  const clinical = async () => {
    if (!canReadRecord) return null;
    try {
      const { flags, found } = await fetchClinicalFlags(patientId);
      if (!found && isDoctorLogin) {
        const { data } = await (supabase as unknown as UntypedRpc).rpc("clinical_row_visible", {
          _doctor_id: clinicId, _patient_id: patientId, _practitioner_id: null,
        });
        if (data !== true) return null;
      }
      return flags;
    } catch { return null; }
  };
  const [who, flags] = await Promise.all([person(), clinical()]);
  const recorded = (yes: boolean): Recorded => (yes ? "yes" : "no");
  // Pregnancy and breastfeeding are filled in together: with the first one known, "not breastfeeding" is an answer too.
  const female = (yes: boolean): Recorded => (yes ? "yes" : who?.gender?.toLowerCase() === "male" ? "not_applicable" : "no");
  return {
    age: who ? recorded(who.age !== null && who.age !== undefined) : "unreadable",
    kidney: flags ? recorded(flags.kidney !== "unknown") : "unreadable",
    pregnancy: flags ? female(flags.pregnancy !== "unknown") : "unreadable",
    breastfeeding: flags ? female(flags.lactating || flags.pregnancy !== "unknown") : "unreadable",
  };
}

const PLAIN_STRENGTH = /^\d{1,6}(\.\d+)? *(mg|gm?|mcg|[\u00b5\u03bcu]g)$/;

/**
 * Whether the server can work out the milligrams a day of a line. Where it cannot, it skips the dose limits without a
 * word. Mirrors erx_line_daily_mg() (20261226052700_erx_rules_clinical.sql): keep the two the same.
 */
export function dailyDoseKnown(m: MedicineItem): boolean {
  if (!PLAIN_STRENGTH.test(m.strength.trim().toLowerCase())) return false;
  // An amount in something the strength does not count. Without an amount, one dose is one strength.
  const countable = !["ml", "drops", "units", "g"].includes(m.unit ?? "");
  const doseKnown = m.dose_amount === undefined || countable;
  const anyTime = (t: Pick<MedicineItem, "morning" | "afternoon" | "evening">) => t.morning + t.afternoon + t.evening > 0;
  switch (doseKind(m)) {
    case "taper": return m.taper.every((s) => (s.dose_amount === undefined ? doseKnown : countable)) && m.taper.some(anyTime);
    case "stat": return doseKnown;
    case "sos": return doseKnown && !!m.max_per_day;
    case "every_hours": return doseKnown && !!m.every_hours;
    default: return doseKnown && anyTime(m);
  }
}

/** One alert per (code, line, message); the first one wins. */
export function mergeAlerts(...lists: SafetyAlert[][]): SafetyAlert[] {
  const seen = new Set<string>();
  return lists.flat().filter((a) => {
    const key = JSON.stringify([a.code, a.line ?? null, a.message]);
    return !seen.has(key) && !!seen.add(key);
  });
}

/** The last answer of the server, with what it was asked. */
export type KnownAlerts = { patientId: string; consultMode: string; lines: MedicineItem[]; alerts: SafetyAlert[] };

// These depend only on which drug it is, whatever its strength or dose.
const DRUG_ONLY = ["ALLERGY_DIRECT", "ALLERGY_CLASS", "PREGNANCY", "KIDNEY", "ELDERLY"];
// These too, but on several drugs together: the server puts one alert on every line the rule matched.
const DRUGS_TOGETHER = ["INTERACTION", "BANNED_COMBO"];
const medicineId = (l: MedicineItem) => JSON.stringify([l.name.toLowerCase(), l.strength.toLowerCase(), l.generic ?? "", l.drug_id ?? ""]);

/** Where each of `from` is in `to` (-1: gone). Every place is used once, so repeated medicines stay apart. */
const placesIn = (from: MedicineItem[], to: MedicineItem[], id: (l: MedicineItem) => string): number[] => {
  const free: (string | null)[] = to.map(id);
  return from.map((l) => {
    const at = free.indexOf(id(l));
    if (at >= 0) free[at] = null;
    return at;
  });
};

const plain = (s: string | undefined) => normalizeMedicineName(s ?? "") || (s ?? "").trim().toLowerCase();
const sameName = (a: MedicineItem, b: MedicineItem) => plain(a.name) !== "" && plain(a.name) === plain(b.name);
const sameDrug = (a: MedicineItem, b: MedicineItem) =>
  (!!a.drug_id && a.drug_id === b.drug_id) || (plain(a.generic) !== "" && plain(a.generic) === plain(b.generic));

/** As placesIn, by drug: lines left over by the strict match are matched by name, then by drug link or generic.
 *  Editing the strength of a linked medicine clears both links, so the name has to be enough. */
const drugPlaces = (from: MedicineItem[], to: MedicineItem[]): number[] => {
  const places = placesIn(from, to, medicineId);
  for (const same of [sameName, sameDrug]) {
    from.forEach((l, i) => {
      if (places[i] < 0) places[i] = to.findIndex((t, at) => !places.includes(at) && same(l, t));
    });
  }
  return places;
};

/**
 * The known alerts that still hold for the lines as they are now, until the server has answered for these lines (or
 * when it cannot): a recorded allergy does not go away because a row moved, the strength was edited or the connection
 * dropped. An interaction or a banned combination stays for as long as all the medicines it was raised on do.
 */
export function carryAlerts(known: KnownAlerts | null, patientId: string, consultMode: string, lines: MedicineItem[]): SafetyAlert[] {
  if (!known || known.patientId !== patientId) return [];
  const same = placesIn(known.lines, lines, medicineId);
  const drug = drugPlaces(known.lines, lines);
  const exact = placesIn(known.lines, lines, (l) => JSON.stringify(l));
  const allThere = exact.every((at) => at >= 0);
  return known.alerts.flatMap((a) => {
    if (a.code === "SCHEDULE_POLICY" && known.consultMode !== consultMode) return [];
    // A daily dose is added up over the lines, so any edit can change it.
    const whole = a.line === undefined || a.code === "DOSE_LIMIT";
    if (whole && !allThere) return [];
    if (a.line === undefined) return [a];
    const together = DRUGS_TOGETHER.includes(a.code);
    if (together && known.alerts.some((b) => b.code === a.code && b.rule_id === a.rule_id && b.line !== undefined && !(drug[b.line] >= 0))) return [];
    const at = (whole ? exact : together || DRUG_ONLY.includes(a.code) ? drug : same)[a.line] ?? -1;
    return at < 0 ? [] : [{ ...a, line: at }];
  });
}

/**
 * What a reason is kept under: the alert and its medicine (name and strength), not the row's position, which moves when
 * a row is removed. Rows that read the same cannot be told apart, so their number is part of the key: removing or adding
 * one asks for the reason again instead of handing it to another row.
 */
export function alertKeys(alerts: SafetyAlert[], lines: MedicineItem[]): string[] {
  const medicines = lines.map((l) => JSON.stringify([l.name.toLowerCase(), l.strength.trim().toLowerCase()]));
  return alerts.map((a) => {
    const medicine = a.line === undefined ? undefined : medicines[a.line];
    const same = (list: string[]) => (medicine === undefined ? 0 : list.filter((m) => m === medicine).length);
    return JSON.stringify([a.code, medicine ?? null, same(medicines.slice(0, a.line)), same(medicines), a.message]);
  });
}

export type SafetyOverride = { code: string; line: number | null; reason: string; at: string };
/** prescriptions.safety. `checked` is null when the server check was unavailable; `omitted`: alerts left out for size. */
export type SafetyRecord = { checked: SafetyChecked | null; alerts: SafetyAlert[]; overrides: SafetyOverride[]; omitted?: number };

// The column refuses 16384 bytes or more, and a refused insert would stop the save.
const MAX_BYTES = 15000;
const fits = (r: SafetyRecord) => new TextEncoder().encode(JSON.stringify(r, null, 1)).length <= MAX_BYTES;

/** The record to store. Too large, it loses the least serious alerts first, then long texts, then the last alerts. */
export function buildSafetyRecord(checked: SafetyChecked | null, alerts: SafetyAlert[], overrides: SafetyOverride[]): SafetyRecord {
  const ranked = [...alerts].sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier));
  const blocks = ranked.filter((a) => a.tier === "block").length;
  const take = (n: number, max: number): SafetyRecord => {
    const kept = ranked.slice(0, n);
    return {
      checked,
      alerts: max === Infinity ? kept : kept.map((a) => ({ ...a, message: a.message.slice(0, max), source: a.source?.slice(0, max) })),
      // A reason goes only together with the alert it answers.
      overrides: overrides
        .filter((o) => kept.some((a) => a.code === o.code && (a.line ?? null) === o.line))
        .map((o) => (max === Infinity ? o : { ...o, reason: o.reason.slice(0, max) })),
      ...(n < ranked.length ? { omitted: ranked.length - n } : {}),
    };
  };
  for (let n = ranked.length; n >= blocks; n--) {
    const r = take(n, Infinity);
    if (fits(r)) return r;
  }
  for (let n = blocks; n > 0; n--) {
    const r = take(n, 100);
    if (fits(r)) return r;
  }
  return take(0, 100);
}
