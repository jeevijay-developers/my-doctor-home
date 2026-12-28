// Shared helpers for the e2e specs: an API client signed in as the test clinic owner, and test-data makers.
// The test clinic is "Erx Test Clinic" (owner phone +919990001001, test OTP). Data is synthetic; the platform
// is in development, so specs create what they need and do not clean up.
import fs from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const CLINIC_ID = "a88456af-bcaf-41c5-9a72-5975fb21b817";

function env(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

let cached: SupabaseClient | null = null;
/** Supabase client acting as the test clinic owner (same rights the browser has). */
export async function ownerApi(): Promise<SupabaseClient> {
  if (cached) return cached;
  const e = env();
  const session = JSON.parse(fs.readFileSync("e2e/.auth/owner-session.json", "utf8"));
  const client = createClient(e.VITE_SUPABASE_URL, e.VITE_SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${session.access_token}` } },
  });
  cached = client;
  return client;
}

/** A unique suffix so parallel specs never collide (names, phones). */
export function uniq(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
}

/** A 10-digit Indian mobile number that is unique enough for tests. */
export function testPhone(): string {
  return `9${String(Date.now()).slice(-6)}${String(Math.floor(Math.random() * 1000)).padStart(3, "0")}`;
}

export async function createPatient(over: Partial<{ name: string; age: number; gender: string; phone: string; weight: number }> = {}) {
  const api = await ownerApi();
  const row = {
    doctor_id: CLINIC_ID,
    name: over.name ?? `E2E Patient ${uniq()}`,
    age: over.age ?? 35,
    gender: over.gender ?? "female",
    phone: over.phone ?? testPhone(),
    weight: over.weight ?? 60,
  };
  const { data, error } = await api.from("patients").insert(row).select("id, name, phone").single();
  if (error) throw new Error(`createPatient: ${error.message}`);
  return data as { id: string; name: string; phone: string };
}

export async function addAllergy(patientId: string, allergy: { name: string; type?: string; severity?: string; reaction?: string; drug_id?: string | null }) {
  const api = await ownerApi();
  const { data, error } = await api.from("patient_allergies").insert({
    doctor_id: CLINIC_ID, patient_id: patientId, allergy_name: allergy.name, allergy_type: allergy.type ?? "drug",
    severity: allergy.severity ?? "severe", reaction: allergy.reaction ?? "rash", drug_id: allergy.drug_id ?? null, is_active: true,
  }).select("id").single();
  if (error) throw new Error(`addAllergy: ${error.message}`);
  return data as { id: string };
}

/** Collects console errors and uncaught page errors; call .list() at the end of a test. */
export function watchErrors(page: import("@playwright/test").Page) {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  return { list: () => errors.filter((e) => !/favicon|Download the React DevTools/i.test(e)) };
}
