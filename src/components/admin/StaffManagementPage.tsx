import { useSearchParams } from "react-router-dom";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import {
  UserCog, Plus, Pencil, Ban, CheckCircle2, Trash2, ShieldCheck, Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { FormattedPhoneInput } from "@/components/ui/formatted-phone-input";
import { normalizePhoneNumber } from "@/lib/auth/otp/productionOtpService";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PERMISSION_MODULES, PERMISSION_PRESETS, type PermissionKey, type Permissions } from "@/lib/staffPermissions";
import { edgeFunctionErrorMessage } from "@/lib/edgeFunctionError";
import { LoadErrorAlert, TableRowsSkeleton } from "./skeletons/ListSkeletons";
import { practitionerErrorMessage } from "@/lib/practitioners/errors";
import { useFeatureAccess } from "@/hooks/useFeatureAccess";
import { FEATURE_KEYS } from "@/lib/features";
import LockedFeatureCard from "./LockedFeatureCard";
import { useTrialStatus } from "@/contexts/TrialStatusContext";

type StaffRow = {
  id: string; staff_name: string; phone: string; status: string;
  permissions: Permissions; created_at: string; last_login_at: string | null;
  // 'doctor' = a login for one of the clinic's doctors (multi-doctor); managed on the Doctors page.
  role?: "staff" | "doctor" | null; practitioner_id?: string | null;
};

type PresetChoice = "custom" | "reception" | "doctor";
const isDoctorLogin = (s: StaffRow) => s.role === "doctor";
const presetPermissions = (keys: PermissionKey[]): Permissions => Object.fromEntries(keys.map((k) => [k, true]));
// Edge functions answer practitioner refusals with a bare code (e.g. PHONE_OWNS_CLINIC).
const edgeError = async (error: unknown, fallback: string) => {
  const raw = await edgeFunctionErrorMessage(error, fallback);
  return practitionerErrorMessage(raw) ?? raw;
};

const emptyPermissions: Permissions = {};
const emptyForm = { staff_name: "", phone: "", confirm_phone: "", status: "active" as "active" | "inactive" };
const PHONE_REGEX = /^\+[1-9]\d{7,14}$/;
// Shows only the last 4 digits in the roster, e.g. "+91 ••••• ••3210".
const maskPhone = (p: string) => (p ? `${p.slice(0, 3)} ••••• ••${p.slice(-4)}` : "—");

const StaffManagementPage = () => {
  const { profile, isStaff, can } = useProfile();
  const { hasFeature, loading: planLoading } = useFeatureAccess();
  const isPremium = hasFeature(FEATURE_KEYS.STAFF_MANAGEMENT);
  const { accessLevel: trialAccessLevel } = useTrialStatus();
  const writeDisabled = trialAccessLevel === "grace";
  const [staff, setStaff] = useState<StaffRow[]>([]);
  // loading is true only until the first load finishes; later reloads keep the rows on screen.
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [permissions, setPermissions] = useState<Permissions>(emptyPermissions);
  const [preset, setPreset] = useState<PresetChoice>("custom");
  const [saving, setSaving] = useState(false);

  const [deleting, setDeleting] = useState<StaffRow | null>(null);
  const [statusTarget, setStatusTarget] = useState<StaffRow | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);

  const load = async () => {
    if (!profile) return;
    const { data, error } = await supabase
      .from("staff_members")
      .select("id, staff_name, phone, status, permissions, created_at, last_login_at, role, practitioner_id")
      .eq("doctor_id", profile.id)
      .order("created_at", { ascending: false });
    if (error) {
      console.error("Staff load failed:", error.message);
      setLoadError(true);
    } else {
      setStaff((data || []) as unknown as StaffRow[]);
      setLoadError(false);
    }
    setLoading(false);
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [profile]);

  // The Doctors page links here with ?edit=<login id> to open that doctor login's permissions.
  const [searchParams, setSearchParams] = useSearchParams();
  const editParam = searchParams.get("edit");
  useEffect(() => {
    if (!editParam || loading) return;
    const row = staff.find((x) => x.id === editParam);
    if (row && !isStaff && isDoctorLogin(row)) openEdit(row);
    const next = new URLSearchParams(searchParams);
    next.delete("edit");
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editParam, loading, staff]);

  const editingRow = editingId ? staff.find((x) => x.id === editingId) : undefined;
  // A doctor login is edited here for its permissions only: its name follows the doctor and its
  // phone is changed on the Doctors page, so those fields are read-only for it.
  const editingDoctorLogin = !!editingRow && isDoctorLogin(editingRow);

  const openAdd = () => {
    setEditingId(null);
    setForm(emptyForm);
    setPermissions({});
    setPreset("custom");
    setDialogOpen(true);
  };

  const openEdit = (s: StaffRow) => {
    setEditingId(s.id);
    setForm({ staff_name: s.staff_name, phone: s.phone, confirm_phone: s.phone, status: s.status as "active" | "inactive" });
    setPermissions(s.permissions || {});
    setPreset("custom");
    setDialogOpen(true);
  };

  const togglePermission = (key: PermissionKey) => {
    setPreset("custom");
    setPermissions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const choosePreset = (value: string) => {
    const next: PresetChoice = value === "reception" ? "reception" : value === "doctor" ? "doctor" : "custom";
    setPreset(next);
    if (next === "reception") setPermissions(presetPermissions(PERMISSION_PRESETS.reception));
    if (next === "doctor") setPermissions(presetPermissions(PERMISSION_PRESETS.doctor));
  };

  const save = async () => {
    if (editingId && editingDoctorLogin) {
      setSaving(true);
      const { error } = await supabase.from("staff_members").update({ permissions }).eq("id", editingId);
      setSaving(false);
      if (error) { toast.error(practitionerErrorMessage(error.message) ?? "Could not save permissions"); return; }
      toast.success("Doctor permissions updated. They apply the next time the doctor opens or reloads the app.");
      setDialogOpen(false);
      load();
      return;
    }
    if (!form.staff_name.trim()) { toast.error("Staff name is required"); return; }
    const phone = normalizePhoneNumber(form.phone);
    if (!PHONE_REGEX.test(phone)) { toast.error("Enter a valid phone number, e.g. +919876543210"); return; }
    if (phone !== normalizePhoneNumber(form.confirm_phone)) { toast.error("Phone numbers do not match"); return; }

    const { data: { session } } = await supabase.auth.getSession();
    const authHeaders = { Authorization: `Bearer ${session?.access_token}` };

    if (editingId) {
      setSaving(true);
      const current = staff.find((s) => s.id === editingId);
      const { error } = await supabase.from("staff_members").update({
        staff_name: form.staff_name.trim(),
        permissions,
      }).eq("id", editingId);
      if (error) { setSaving(false); toast.error("Could not save changes"); return; }
      if (current && current.phone !== phone) {
        const { error: phoneError } = await supabase.functions.invoke("update-staff-phone", {
          headers: authHeaders,
          body: { staff_id: editingId, phone },
        });
        if (phoneError) {
          setSaving(false);
          toast.error(await edgeError(phoneError, "Could not change phone number"));
          load();
          return;
        }
      }
      setSaving(false);
      toast.success("Staff account updated");
      setDialogOpen(false);
      load();
      return;
    }

    setSaving(true);
    const { error } = await supabase.functions.invoke("create-staff-account", {
      headers: authHeaders,
      body: { staff_name: form.staff_name.trim(), phone, status: form.status, permissions },
    });
    setSaving(false);
    if (error) {
      console.error("create-staff-account failed:", error);
      toast.error(await edgeError(error, "Could not create staff account. Check the browser console for details."));
      return;
    }
    toast.success("Staff account created. They can now log in with their phone number.");
    setDialogOpen(false);
    load();
  };

  const toggleStatus = async (s: StaffRow) => {
    const nextStatus = s.status === "active" ? "inactive" : "active";
    setStatusBusy(true);
    const { error } = await supabase.from("staff_members").update({ status: nextStatus }).eq("id", s.id);
    setStatusBusy(false);
    if (error) { toast.error("Could not update status"); return; }
    toast.success(nextStatus === "active" ? "Staff account activated" : "Staff account deactivated");
    setStatusTarget(null);
    load();
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const { data: { session } } = await supabase.auth.getSession();
    const { error } = await supabase.functions.invoke("delete-staff-account", {
      headers: { Authorization: `Bearer ${session?.access_token}` },
      body: { staff_id: deleting.id },
    });
    if (error) { toast.error(await edgeError(error, "Could not delete staff account")); return; }
    toast.success("Staff account deleted");
    setDeleting(null);
    load();
  };

  const grantedCount = (p: Permissions) => Object.values(p || {}).filter(Boolean).length;

  if (planLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-7 w-7 animate-spin text-royal" />
      </div>
    );
  }

  if (!isPremium) {
    return (
      <div className="max-w-6xl mx-auto">
        <LockedFeatureCard
          featureName="Staff Management"
          description="Add clinic staff accounts and control exactly what each one can see and do. Available on Premium."
        />
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading font-bold text-2xl text-primary flex items-center gap-2">
            <UserCog className="h-6 w-6 text-royal" /> Staff Management
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {staff.length} staff account{staff.length === 1 ? "" : "s"} · control exactly what each staff member can access
          </p>
        </div>
        {/* Doctors always pass can(); staff need staff.create (also enforced server-side). */}
        <Button
          className="bg-royal hover:bg-royal/90 w-full sm:w-auto shrink-0"
          onClick={openAdd}
          disabled={writeDisabled || !can("staff.create")}
          title={!can("staff.create") ? "You don't have permission to add staff" : writeDisabled ? "Upgrade to continue editing" : undefined}
        >
          <Plus className="h-4 w-4 mr-1" /> Add Staff
        </Button>
      </div>

      {loadError && (
        <LoadErrorAlert message="Could not load staff accounts." onRetry={() => { void load(); }} />
      )}
      {loading ? (
        <Card className="border-border/60 shadow-none" aria-busy="true" aria-label="Loading staff">
          <CardContent className="p-4"><TableRowsSkeleton rows={4} /></CardContent>
        </Card>
      ) : staff.length === 0 && loadError ? null : staff.length === 0 ? (
        <Card className="border-border/60 shadow-none">
          <CardContent className="py-16 text-center">
            <UserCog className="h-12 w-12 text-royal/20 mx-auto mb-3" />
            <p className="text-muted-foreground font-medium">No staff accounts yet</p>
            <p className="text-xs text-muted-foreground/60 mt-1">Add a staff account and choose exactly what they can see and do</p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Table — tablet/desktop */}
          <Card className="hidden md:block border-border/60 shadow-none overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-secondary/60 border-b border-border">
                  <tr className="text-left text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    <th className="px-4 py-3">Staff Name</th>
                    <th className="px-4 py-3">Phone</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 hidden md:table-cell">Permissions</th>
                    <th className="px-4 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {staff.map((s) => (
                    <tr key={s.id} className="border-b border-border/60 last:border-0 hover:bg-secondary/40">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-royal/10 flex items-center justify-center text-sm font-bold text-royal flex-shrink-0">
                            {s.staff_name?.charAt(0)?.toUpperCase() || "S"}
                          </div>
                          <span className="font-semibold text-foreground">{s.staff_name}</span>
                          {isDoctorLogin(s) && (
                            <Badge variant="secondary" className="text-[10px] bg-royal/10 text-royal">Doctor</Badge>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-foreground">{maskPhone(s.phone)}</td>
                      <td className="px-4 py-3">
                        <Badge variant="secondary" className={`text-[10px] ${s.status === "active" ? "bg-success/10 text-success" : "bg-secondary text-muted-foreground"}`}>
                          {s.status === "active" ? "Active" : "Inactive"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 hidden md:table-cell">
                        <Badge variant="secondary" className="text-[10px] flex items-center gap-1 w-fit">
                          <ShieldCheck className="h-3 w-3" /> {grantedCount(s.permissions)} permission{grantedCount(s.permissions) === 1 ? "" : "s"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        {isDoctorLogin(s) ? (
                          !isStaff ? (
                            <Button variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => openEdit(s)} aria-label={`Edit permissions for ${s.staff_name}`}>
                              <ShieldCheck className="h-3.5 w-3.5 mr-1" /> Permissions
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">Managed by the owner</span>
                          )
                        ) : (
                        <div className="flex items-center gap-1">
                          {can("staff.edit") && (
                            <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => openEdit(s)} aria-label={`Edit ${s.staff_name}`}>
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {can("staff.disable") && (
                            <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => setStatusTarget(s)} aria-label={`${s.status === "active" ? "Deactivate" : "Activate"} ${s.staff_name}`}>
                              {s.status === "active" ? <Ban className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                            </Button>
                          )}
                          {!isStaff && (
                            <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-destructive hover:text-destructive" onClick={() => setDeleting(s)} aria-label={`Delete ${s.staff_name}`}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Cards — mobile */}
          <div className="md:hidden space-y-2">
            {staff.map((s) => (
              <Card key={s.id} className="border-border/60 shadow-none">
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-royal/10 flex items-center justify-center text-sm font-bold text-royal flex-shrink-0">
                        {s.staff_name?.charAt(0)?.toUpperCase() || "S"}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-semibold text-foreground truncate">{s.staff_name}</span>
                          {isDoctorLogin(s) && (
                            <Badge variant="secondary" className="text-[10px] flex-shrink-0 bg-royal/10 text-royal">Doctor</Badge>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground truncate">{maskPhone(s.phone)}</div>
                      </div>
                    </div>
                    <Badge variant="secondary" className={`text-[10px] flex-shrink-0 ${s.status === "active" ? "bg-success/10 text-success" : "bg-secondary text-muted-foreground"}`}>
                      {s.status === "active" ? "Active" : "Inactive"}
                    </Badge>
                  </div>
                  <Badge variant="secondary" className="text-[10px] flex items-center gap-1 w-fit">
                    <ShieldCheck className="h-3 w-3" /> {grantedCount(s.permissions)} permission{grantedCount(s.permissions) === 1 ? "" : "s"}
                  </Badge>
                  {isDoctorLogin(s) ? (
                    !isStaff ? (
                      <div className="pt-2 border-t border-border">
                        <Button variant="outline" size="sm" className="h-8 px-2 text-xs" onClick={() => openEdit(s)} aria-label={`Edit permissions for ${s.staff_name}`}>
                          <ShieldCheck className="h-3.5 w-3.5 mr-1" /> Permissions
                        </Button>
                      </div>
                    ) : (
                      <div className="pt-2 border-t border-border text-xs text-muted-foreground">Managed by the owner</div>
                    )
                  ) : (
                  <div className="flex items-center gap-1 pt-1 border-t border-border">
                    {can("staff.edit") && (
                      <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => openEdit(s)} aria-label={`Edit ${s.staff_name}`}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {can("staff.disable") && (
                      <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => setStatusTarget(s)} aria-label={`${s.status === "active" ? "Deactivate" : "Activate"} ${s.staff_name}`}>
                        {s.status === "active" ? <Ban className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                      </Button>
                    )}
                    {!isStaff && (
                      <Button variant="ghost" size="sm" className="h-8 w-8 p-0 text-destructive hover:text-destructive" onClick={() => setDeleting(s)} aria-label={`Delete ${s.staff_name}`}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}

      {/* Add / Edit Staff */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] p-0 gap-0 flex flex-col overflow-hidden">
          <DialogHeader className="px-4 sm:px-6 pt-4 sm:pt-6 pb-4 pr-12 border-b border-border">
            <DialogTitle>{editingDoctorLogin ? "Doctor permissions" : editingId ? "Edit Staff" : "Add Staff"}</DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="staff-name">{editingDoctorLogin ? "Doctor login name" : "Staff Name *"}</Label>
                <Input id="staff-name" value={form.staff_name} onChange={(e) => setForm({ ...form, staff_name: e.target.value })} className="h-10" disabled={editingDoctorLogin} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="staff-phone">Phone Number *</Label>
                <FormattedPhoneInput id="staff-phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91 98765 43210" className="h-10" disabled={editingDoctorLogin} />
              </div>
              {editingDoctorLogin && (
                <p className="sm:col-span-2 text-xs text-muted-foreground">This is a doctor's login. Only its permissions can be changed here; the name follows the doctor and the phone number is changed from the Doctors page.</p>
              )}
              <div className={`space-y-1.5 sm:col-span-2 ${editingDoctorLogin ? "hidden" : ""}`}>
                <Label htmlFor="staff-confirm-phone">Confirm Phone Number *</Label>
                <FormattedPhoneInput id="staff-confirm-phone" value={form.confirm_phone} onChange={(e) => setForm({ ...form, confirm_phone: e.target.value })} placeholder="Re-enter the number" className="h-10" />
                <p className="text-xs text-muted-foreground">Staff log in at Doctylia's login page with this number and a one-time code. Double-check it — anyone holding this number gets this staff access.</p>
              </div>
            </div>

            <div>
              <h3 className="font-heading font-semibold text-sm text-foreground mb-1">Permissions</h3>
              <p className="text-xs text-muted-foreground mb-3">Only checked items will be accessible to this staff member — everything else stays hidden and blocked.</p>
              {(!editingId || editingDoctorLogin) && (
                <div className="flex items-center gap-2 mb-3">
                  <Label htmlFor="staff-preset" className="text-xs text-muted-foreground">Start from</Label>
                  <Select value={preset} onValueChange={choosePreset}>
                    <SelectTrigger id="staff-preset" aria-label="Start from" className="h-9 w-44">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {editingDoctorLogin && <SelectItem value="doctor">Doctor (default)</SelectItem>}
                      {!editingDoctorLogin && <SelectItem value="reception">Reception</SelectItem>}
                      <SelectItem value="custom">Custom</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {PERMISSION_MODULES.map((mod) => (
                  <Card key={mod.key} className="border-border/60 shadow-none">
                    <CardContent className="p-3.5">
                      <div className="text-xs font-semibold text-foreground uppercase tracking-wide mb-2">{mod.label}</div>
                      <div className="space-y-2">
                        {mod.permissions.map((p) => (
                          <label key={p.key} className="flex items-center gap-2 text-sm cursor-pointer">
                            <Checkbox checked={!!permissions[p.key]} onCheckedChange={() => togglePermission(p.key)} />
                            <span className="text-foreground">{p.label}</span>
                          </label>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </div>

          </div>
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 px-4 sm:px-6 py-3 border-t border-border bg-background">
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving} className="h-10">
              Cancel
            </Button>
            <Button onClick={save} disabled={saving || writeDisabled} className="h-10 bg-royal hover:bg-royal/90 sm:min-w-36">
              {saving ? "Saving…" : editingId ? "Save Changes" : "Create Staff"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Activate / deactivate confirmation */}
      <AlertDialog open={!!statusTarget} onOpenChange={(o) => !o && !statusBusy && setStatusTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {statusTarget?.status === "active" ? "Deactivate staff account?" : "Activate staff account?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {statusTarget?.status === "active"
                ? <><strong>{statusTarget?.staff_name}</strong> will no longer be able to log in until you activate the account again.</>
                : <><strong>{statusTarget?.staff_name}</strong> will be able to log in again with their phone number.</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={statusBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={statusBusy}
              onClick={(e) => { e.preventDefault(); if (statusTarget) toggleStatus(statusTarget); }}
              className={statusTarget?.status === "active" ? "bg-destructive hover:bg-destructive/90 text-destructive-foreground" : undefined}
            >
              {statusBusy ? "Saving…" : statusTarget?.status === "active" ? "Deactivate" : "Activate"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete confirmation */}
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete staff account?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes <strong>{deleting?.staff_name}</strong>'s login and access. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-destructive hover:bg-destructive/90 text-destructive-foreground">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default StaffManagementPage;
