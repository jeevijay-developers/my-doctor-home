// Super Admin-only: permanently delete one MR (medical representative) account.
//
// Needs the `mr.manage` platform permission. Two actions:
//   { action: "preview", mr_id }                         -> the numbers for the confirm dialog
//   { action: "delete",  mr_id, mr_code, reason }        -> delete
//
// What the delete does (the data part is ONE SQL transaction, admin_delete_mr_data):
//   * refuses while any commission is scheduled / pending / approved (UNPAID_COMMISSION)
//   * keeps paid + reversed commission rows (mr_id set NULL, name + code snapshot stay on the row)
//   * unlinks the MR's doctors (profiles.referred_by_mr_id -> NULL); a doctor or profiles row is NEVER deleted
//   * removes mr_invites, mr_commission_overrides, support_tickets and the mr_profiles row
//   * writes an admin_audit_log row (who, why, snapshot)
// Then the auth user is deleted (admin.auth.admin.deleteUser, falling back to the admin_delete_auth_user SQL
// function like admin-delete-doctors) so the phone number can sign up again.
//
// The auth user goes last, after the data transaction has committed: if that step fails the MR data is already
// gone and the response says `auth_delete_failed` so the caller can retry from the Auth dashboard.
import { createClient } from "npm:@supabase/supabase-js@2";
import { bindCorsRequest, corsHeaders, handleCors, type CorsOptions } from "../_shared/cors.ts";
import { hasSuperadminPermission } from "../_shared/superadminPermissions.ts";

const CORS: CorsOptions = {
  allowHeaders: "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  bindCorsRequest(req, CORS);
  const preflight = handleCors(req, CORS);
  if (preflight) return preflight;
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json(401, { error: "Missing authorization" });
  const scoped = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: claims } = await scoped.auth.getClaims(authHeader.slice(7));
  const callerId = claims?.claims?.sub as string | undefined;
  if (!callerId) return json(401, { error: "Invalid token" });
  const allowed = await hasSuperadminPermission(admin, callerId, "mr.manage");
  if (!allowed) return json(403, { error: "Admin only" });

  let body: { action?: unknown; mr_id?: unknown; mr_code?: unknown; reason?: unknown };
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Bad request" });
  }
  const action = body.action;
  const mrId = body.mr_id;
  if ((action !== "preview" && action !== "delete") || typeof mrId !== "string" || !UUID_RE.test(mrId)) {
    return json(400, { error: "Bad request" });
  }

  // Never through this endpoint: the caller, an owner (admin role), a superadmin-team member, or a login that
  // is also a doctor/clinic (deleting its auth user would cascade the clinic).
  if (mrId === callerId) return json(400, { error: "You cannot delete your own account" });
  const { data: targetIsAdmin, error: roleErr } = await admin.rpc("has_role", { _user_id: mrId, _role: "admin" });
  if (roleErr || (targetIsAdmin !== false && targetIsAdmin != null)) {
    return json(400, { error: "Owner/admin accounts cannot be deleted here" });
  }
  const { data: teamRow, error: teamErr } = await admin.from("superadmin_team_members").select("id").eq("id", mrId).maybeSingle();
  if (teamErr || teamRow) return json(400, { error: "Superadmin team accounts cannot be deleted here" });
  const { data: clinicRow, error: clinicErr } = await admin.from("profiles").select("id").eq("id", mrId).maybeSingle();
  if (clinicErr || clinicRow) return json(400, { error: "This login also owns a doctor account, so it cannot be deleted as an MR" });

  const { data: info, error: infoErr } = await admin.rpc("admin_prepare_mr_delete", { _mr_id: mrId });
  if (infoErr) {
    console.error("admin-delete-mr: prepare failed", { mrId, message: infoErr.message });
    return json(500, { error: "Could not read the MR" });
  }
  if (!info) return json(404, { error: "MR not found" });

  if (action === "preview") return json(200, { ok: true, mr: info });

  // ---- delete ----
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 5 || reason.length > 500) {
    return json(400, { error: "REASON_REQUIRED", message: "Give a reason (5 to 500 characters)" });
  }
  const typedCode = typeof body.mr_code === "string" ? body.mr_code.trim().toUpperCase() : "";
  const realCode = typeof info.mr_code === "string" ? info.mr_code.trim().toUpperCase() : "";
  if (!realCode || typedCode !== realCode) {
    return json(400, { error: "CODE_MISMATCH", message: "The MR code you typed does not match" });
  }
  if (Number(info.unpaid_count) > 0) {
    return json(409, { error: "UNPAID_COMMISSION", unpaid_amount: Number(info.unpaid_total), unpaid_count: Number(info.unpaid_count) });
  }

  const { data: result, error: dataErr } = await admin.rpc("admin_delete_mr_data", {
    _mr_id: mrId,
    _caller: callerId,
    _reason: reason,
  });
  if (dataErr) {
    if (dataErr.message?.includes("UNPAID_COMMISSION")) {
      // Lost a race with an approval or a new payment between the preview and the delete.
      let amount = 0;
      let count = 0;
      try {
        const d = JSON.parse(dataErr.details ?? "{}");
        amount = Number(d.amount ?? 0);
        count = Number(d.count ?? 0);
      } catch { /* keep zeros */ }
      return json(409, { error: "UNPAID_COMMISSION", unpaid_amount: amount, unpaid_count: count });
    }
    if (dataErr.message?.includes("MR_NOT_FOUND")) return json(404, { error: "MR not found" });
    console.error("admin-delete-mr: data delete failed", { mrId, message: dataErr.message });
    return json(500, { error: "Could not delete the MR. Nothing was changed." });
  }

  const { error: deleteUserError } = await admin.auth.admin.deleteUser(mrId);
  if (deleteUserError) {
    console.error("admin-delete-mr: auth.deleteUser failed, trying SQL fallback", { mrId, message: deleteUserError.message });
    const { error: fallbackError } = await admin.rpc("admin_delete_auth_user", { _user_id: mrId });
    if (fallbackError) {
      console.error("admin-delete-mr: SQL fallback also failed", { mrId, message: fallbackError.message });
      return json(200, { ok: true, deleted: true, auth_delete_failed: true, result });
    }
  }

  return json(200, { ok: true, deleted: true, auth_delete_failed: false, result });
});
