import { useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMrProfile, type MrProfile } from "@/hooks/useMrProfile";
import { useMrReferral } from "@/hooks/useMrReferral";
import { INDIA_STATES, getCitiesForState } from "@/lib/indiaStatesCities";
import { formatIstDate } from "@/lib/istDate";
import {
  formatMrPhone,
  mrStatusBadge,
  validateMrProfile,
  type MrProfileErrors,
  type MrProfileValues,
} from "@/lib/mrProfile";
import { cn } from "@/lib/utils";

const toValues = (p: MrProfile): MrProfileValues => ({
  fullName: p.full_name,
  email: p.email,
  state: p.state,
  city: p.city ?? "",
  company: p.company ?? "",
});

// The database refuses bad input with these codes (update_my_mr_profile); show each under its own field.
const SERVER_FIELD: Record<string, keyof MrProfileValues> = {
  INVALID_NAME: "fullName",
  INVALID_EMAIL: "email",
  INVALID_STATE: "state",
  INVALID_CITY: "city",
  INVALID_COMPANY: "company",
};

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="grid grid-cols-3 gap-3 border-b border-border/60 py-3 last:border-0">
    <dt className="text-sm text-muted-foreground">{label}</dt>
    <dd className="col-span-2 break-words text-sm font-medium text-navy">{value || "—"}</dd>
  </div>
);

const ProfileTab = () => {
  const { profile, loading, error, save } = useMrProfile();
  const { code: referralCode } = useMrReferral();
  const copyCode = async () => {
    if (!referralCode) return;
    try {
      await navigator.clipboard.writeText(referralCode);
      toast.success("Code copied");
    } catch {
      toast.error("Couldn't copy. Please select the code and copy it manually.");
    }
  };
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<MrProfileValues | null>(null);
  const [errors, setErrors] = useState<MrProfileErrors>({});
  const [saving, setSaving] = useState(false);

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-royal" />
      </div>
    );
  }
  if (error || !profile) {
    return (
      <div className="rounded-xl border border-border bg-white p-6 text-sm text-muted-foreground">
        We couldn't load your profile. Please refresh the page.
      </div>
    );
  }

  const badge = mrStatusBadge(profile.status);

  const startEdit = () => {
    setValues(toValues(profile));
    setErrors({});
    setEditing(true);
  };

  const cancel = () => {
    setEditing(false);
    setErrors({});
  };

  const setField = <K extends keyof MrProfileValues>(key: K, value: MrProfileValues[K]) => {
    setValues((v) => (v ? { ...v, [key]: value } : v));
    // A field's error clears as soon as the user touches it.
    setErrors((e) => (e[key] ? { ...e, [key]: undefined } : e));
  };

  const submit = async () => {
    if (!values || saving) return;
    const found = validateMrProfile(values);
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setSaving(true);
    const res = await save(values);
    setSaving(false);

    if (res.ok) {
      toast.success("Profile updated");
      setEditing(false);
      return;
    }
    const field = Object.entries(SERVER_FIELD).find(([code]) => res.code.includes(code))?.[1];
    if (field) setErrors({ [field]: "Please check this field." });
    else if (res.code.includes("ACCOUNT_NOT_ACTIVE")) toast.error("Your account is not active, so your profile can't be changed.");
    else toast.error("Couldn't save your profile. Please try again.");
  };

  const errBorder = (key: keyof MrProfileValues) => (errors[key] ? "border-destructive focus-visible:ring-destructive" : "");

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="font-heading text-xl font-bold text-navy">Profile</h1>
        {!editing && (
          <Button onClick={startEdit} className="gap-1.5 bg-royal text-white hover:bg-royal/90">
            <Pencil className="h-4 w-4" aria-hidden="true" />
            Edit profile
          </Button>
        )}
      </div>

      <div className="rounded-xl border border-border bg-white p-5 shadow-sm">
        {!editing ? (
          <>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="truncate font-heading text-lg font-bold text-navy">{profile.full_name}</h2>
              <Badge
                className={cn(
                  "border-0 hover:bg-transparent",
                  badge.tone === "active" ? "bg-success/15 text-success" : "bg-destructive/15 text-destructive",
                )}
              >
                {badge.label}
              </Badge>
            </div>
            <dl>
              <Row label="Phone" value={formatMrPhone(profile.phone)} />
              <Row label="Email" value={profile.email} />
              <Row label="State" value={profile.state} />
              <Row label="City" value={profile.city ?? ""} />
              <Row label="Company" value={profile.company ?? ""} />
              <Row label="Member since" value={formatIstDate(profile.created_at)} />
              {referralCode && (
                <div className="grid grid-cols-3 items-center gap-3 border-b border-border/60 py-3 last:border-0">
                  <dt className="text-sm text-muted-foreground">Referral code</dt>
                  <dd className="col-span-2 flex items-center gap-2 text-sm font-medium text-navy">
                    <span className="font-heading text-base font-bold tracking-wide">{referralCode}</span>
                    <Button type="button" variant="outline" size="sm" onClick={copyCode}>Copy</Button>
                  </dd>
                </div>
              )}
            </dl>
            <p className="mt-3 text-xs text-muted-foreground">To change your phone number, contact support.</p>
          </>
        ) : (
          values && (
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
              className="space-y-4"
            >
              <div>
                <Label htmlFor="mrFullName">Full name</Label>
                <Input
                  id="mrFullName"
                  value={values.fullName}
                  onChange={(e) => setField("fullName", e.target.value)}
                  aria-invalid={!!errors.fullName}
                  className={cn("h-11", errBorder("fullName"))}
                />
                {errors.fullName && <p className="mt-1 text-xs text-destructive">{errors.fullName}</p>}
              </div>

              <div>
                <Label htmlFor="mrPhone">Phone number</Label>
                <Input id="mrPhone" value={formatMrPhone(profile.phone)} readOnly disabled className="h-11" />
                <p className="mt-1 text-xs text-muted-foreground">To change your phone number, contact support.</p>
              </div>

              <div>
                <Label htmlFor="mrEmail">Email</Label>
                <Input
                  id="mrEmail"
                  type="email"
                  value={values.email}
                  onChange={(e) => setField("email", e.target.value)}
                  aria-invalid={!!errors.email}
                  className={cn("h-11", errBorder("email"))}
                />
                {errors.email && <p className="mt-1 text-xs text-destructive">{errors.email}</p>}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="mrStateEdit">State</Label>
                  <Select
                    value={values.state}
                    onValueChange={(v) => {
                      setField("state", v);
                      setField("city", "");
                    }}
                  >
                    <SelectTrigger id="mrStateEdit" className={cn("h-11", errors.state && "border-destructive")}>
                      <SelectValue placeholder="Select state" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {INDIA_STATES.map((s) => (
                        <SelectItem key={s} value={s}>{s}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {errors.state && <p className="mt-1 text-xs text-destructive">{errors.state}</p>}
                </div>
                <div>
                  <Label htmlFor="mrCityEdit">City</Label>
                  <Select value={values.city} onValueChange={(v) => setField("city", v)} disabled={!values.state}>
                    <SelectTrigger id="mrCityEdit" className={cn("h-11", errors.city && "border-destructive")}>
                      <SelectValue placeholder={values.state ? "Select city" : "Select a state first"} />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {getCitiesForState(values.state).map((c) => (
                        <SelectItem key={c} value={c}>{c}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {errors.city && <p className="mt-1 text-xs text-destructive">{errors.city}</p>}
                </div>
              </div>

              <div>
                <Label htmlFor="mrCompanyEdit">Company (optional)</Label>
                <Input
                  id="mrCompanyEdit"
                  value={values.company}
                  onChange={(e) => setField("company", e.target.value)}
                  aria-invalid={!!errors.company}
                  className={cn("h-11", errBorder("company"))}
                />
                {errors.company && <p className="mt-1 text-xs text-destructive">{errors.company}</p>}
              </div>

              <div className="flex gap-2 pt-1">
                <Button type="submit" disabled={saving} className="bg-royal text-white hover:bg-royal/90">
                  {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Save
                </Button>
                <Button type="button" variant="outline" onClick={cancel} disabled={saving}>
                  Cancel
                </Button>
              </div>
            </form>
          )
        )}
      </div>
    </div>
  );
};

export default ProfileTab;
