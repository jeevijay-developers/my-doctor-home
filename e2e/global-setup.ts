// Refreshes each saved test-OTP session and writes a Playwright storage state that logs the app in.
// e2e/.auth/<name>-session.json holds a Supabase session (from the mock-otp-login function, test OTP 123456);
// the refresh token rotates, so the refreshed session is written back. Nothing here is committed.
import fs from "node:fs";
import path from "node:path";

function readEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export default async function globalSetup() {
  const env = readEnv();
  const url = env.VITE_SUPABASE_URL;
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const ref = env.VITE_SUPABASE_PROJECT_ID || new URL(url).hostname.split(".")[0];
  const base = process.env.E2E_BASE_URL || "http://localhost:8080";
  const dir = path.join("e2e", ".auth");

  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith("-session.json"))) {
    const name = file.replace(/-session\.json$/, "");
    const old = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    const res = await fetch(`${url}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { apikey: key, "content-type": "application/json" },
      body: JSON.stringify({ refresh_token: old.refresh_token }),
    });
    if (!res.ok) throw new Error(`e2e: could not refresh the ${name} session (${res.status}); log in again`);
    const session = await res.json();
    fs.writeFileSync(path.join(dir, file), JSON.stringify(session));
    const state = {
      cookies: [],
      origins: [{ origin: base, localStorage: [{ name: `sb-${ref}-auth-token`, value: JSON.stringify(session) }] }],
    };
    fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(state));
  }
}
