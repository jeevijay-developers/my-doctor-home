import { useEffect, useState } from "react";
import { CheckCircle2, Copy, Loader2, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import SpecializationSelect from "@/components/shared/SpecializationSelect";
import { useMrInvites, type MrInvite } from "@/hooks/useMrInvites";
import { INDIA_STATES, getCitiesForState } from "@/lib/indiaStatesCities";
import { TIER_LABELS } from "@/lib/planFeatures";
import {
  buildInviteMessage,
  buildWhatsAppUrl,
  cleanPhoneInput,
  emptyInviteForm,
  INVITE_FIELD_CODES,
  inviteErrorToast,
  validateInviteForm,
  type InviteFormErrors,
  type InviteFormValues,
} from "@/lib/mrInvites";
import { cn } from "@/lib/utils";

export type InviteDialogState =
  | { kind: "add" }
  | { kind: "edit"; invite: MrInvite }
  | { kind: "share"; name: string; phone: string }
  | null;

const toForm = (i: MrInvite): InviteFormValues => ({
  doctorName: i.doctor_name,
  phone: i.phone.replace(/^91/, ""),
  specialty: i.specialty,
  state: i.state,
  city: i.city,
  clinicName: i.clinic_name ?? "",
  suggestedPlan: i.suggested_plan,
  notes: i.notes ?? "",
  consent: true,
});

const Err = ({ text }: { text?: string }) => (text ? <p className="mt-1 text-xs text-destructive">{text}</p> : null);

interface Props {
  state: InviteDialogState;
  onClose: () => void;
  /** Called after a save so the parent can show the share view. */
  onSaved?: (share: { name: string; phone: string }) => void;
  onAddAnother?: () => void;
}

const InviteDoctorDialog = ({ state, onClose, onSaved, onAddAnother }: Props) => {
  const { create, update } = useMrInvites();
  const [values, setValues] = useState<InviteFormValues>(emptyInviteForm());
  const [errors, setErrors] = useState<InviteFormErrors>({});
  const [saving, setSaving] = useState(false);

  const open = state !== null;
  const kind = state?.kind;

  // Fresh form for every open (or the invite being edited).
  useEffect(() => {
    if (!state) return;
    setErrors({});
    setValues(state.kind === "edit" ? toForm(state.invite) : emptyInviteForm());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, state && state.kind === "edit" ? state.invite.id : null, open]);

  const setField = <K extends keyof InviteFormValues>(key: K, value: InviteFormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => (e[key] ? { ...e, [key]: undefined } : e)); // a field's error clears as soon as it is touched
  };

  const submit = async () => {
    if (saving || !state || state.kind === "share") return;
    const found = validateInviteForm(values);
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setSaving(true);
    const res = state.kind === "edit" ? await update(state.invite.id, values) : await create(values);
    setSaving(false);

    if (res.ok) {
      if (state.kind === "edit") {
        toast.success("Invite updated");
        onClose();
      } else {
        onSaved?.({ name: values.doctorName.trim(), phone: res.phone ?? `91${values.phone}` });
      }
      return;
    }
    const mapped = INVITE_FIELD_CODES[res.code];
    if (mapped) setErrors({ [mapped.field]: mapped.message });
    else toast.error(inviteErrorToast(res.code));
  };

  const border = (k: keyof InviteFormValues) => (errors[k] ? "border-destructive focus-visible:ring-destructive" : "");

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        {state?.kind === "share" ? (
          <ShareView name={state.name} phone={state.phone} onClose={onClose} onAddAnother={() => onAddAnother?.()} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="font-heading text-navy">{kind === "edit" ? "Edit doctor invite" : "Add a doctor"}</DialogTitle>
              <DialogDescription>
                This saves an invite only. The doctor creates their own account with their own phone OTP.
              </DialogDescription>
            </DialogHeader>

            <form noValidate onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-4">
              <div>
                <Label htmlFor="invName">Doctor name</Label>
                <Input id="invName" value={values.doctorName} onChange={(e) => setField("doctorName", e.target.value)}
                  aria-invalid={!!errors.doctorName} className={cn("h-11", border("doctorName"))} />
                <Err text={errors.doctorName} />
              </div>

              <div>
                <Label htmlFor="invPhone">Phone number</Label>
                <div className={cn("flex h-11 items-stretch overflow-hidden rounded-md border border-input focus-within:ring-1 focus-within:ring-ring", errors.phone && "border-destructive")}>
                  <span className="flex items-center border-r border-input bg-muted px-3 text-sm text-muted-foreground">+91</span>
                  <Input id="invPhone" inputMode="numeric" autoComplete="off" value={values.phone}
                    onChange={(e) => setField("phone", cleanPhoneInput(e.target.value))}
                    placeholder="98765 43210" aria-invalid={!!errors.phone}
                    className="h-full rounded-none border-0 focus-visible:ring-0" />
                </div>
                <Err text={errors.phone} />
              </div>

              <div>
                <Label>Specialty</Label>
                <SpecializationSelect value={values.specialty} onValueChange={(v) => setField("specialty", v)}
                  className={cn("h-11", errors.specialty && "border-destructive")} />
                <Err text={errors.specialty} />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="invState">State</Label>
                  <Select value={values.state} onValueChange={(v) => { setField("state", v); setField("city", ""); }}>
                    <SelectTrigger id="invState" className={cn("h-11", errors.state && "border-destructive")}>
                      <SelectValue placeholder="Select state" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {INDIA_STATES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Err text={errors.state} />
                </div>
                <div>
                  <Label htmlFor="invCity">City</Label>
                  <Select value={values.city} onValueChange={(v) => setField("city", v)} disabled={!values.state}>
                    <SelectTrigger id="invCity" className={cn("h-11", errors.city && "border-destructive")}>
                      <SelectValue placeholder={values.state ? "Select city" : "Select a state first"} />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {getCitiesForState(values.state).map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Err text={errors.city} />
                </div>
              </div>

              <div>
                <Label htmlFor="invClinic">Clinic name (optional)</Label>
                <Input id="invClinic" value={values.clinicName} onChange={(e) => setField("clinicName", e.target.value)}
                  aria-invalid={!!errors.clinicName} className={cn("h-11", border("clinicName"))} />
                <Err text={errors.clinicName} />
              </div>

              <div>
                <Label htmlFor="invPlan">Suggested plan</Label>
                <Select value={values.suggestedPlan} onValueChange={(v) => setField("suggestedPlan", v as "pro" | "premium")}>
                  <SelectTrigger id="invPlan" className={cn("h-11", errors.suggestedPlan && "border-destructive")}>
                    <SelectValue placeholder="Choose a plan" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pro">{TIER_LABELS.pro}</SelectItem>
                    <SelectItem value="premium">{TIER_LABELS.premium}</SelectItem>
                  </SelectContent>
                </Select>
                <Err text={errors.suggestedPlan} />
              </div>

              <div>
                <Label htmlFor="invNotes">Notes (optional)</Label>
                <Textarea id="invNotes" rows={3} value={values.notes} onChange={(e) => setField("notes", e.target.value)}
                  aria-invalid={!!errors.notes} className={border("notes")} />
                <Err text={errors.notes} />
              </div>

              <div>
                <div className="flex items-start gap-2.5">
                  <Checkbox id="invConsent" checked={values.consent}
                    onCheckedChange={(c) => setField("consent", c === true)}
                    className={cn("mt-0.5", errors.consent && "border-destructive")} />
                  <Label htmlFor="invConsent" className="cursor-pointer text-sm font-normal leading-relaxed">
                    Doctor agreed to be contacted
                  </Label>
                </div>
                <Err text={errors.consent} />
              </div>

              <div className="flex gap-2 pt-1">
                <Button type="submit" disabled={saving} className="bg-royal text-white hover:bg-royal/90">
                  {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {kind === "edit" ? "Save changes" : "Save invite"}
                </Button>
                <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
              </div>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

const ShareView = ({ name, phone, onClose, onAddAnother }: { name: string; phone: string; onClose: () => void; onAddAnother: () => void }) => {
  const message = buildInviteMessage(name);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      toast.success("Message copied");
    } catch {
      toast.error("Couldn't copy. Please select the message and copy it manually.");
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 font-heading text-navy">
          <CheckCircle2 className="h-5 w-5 text-success" aria-hidden="true" /> Invite saved
        </DialogTitle>
        <DialogDescription>Send this message to the doctor. They sign up with their own phone number.</DialogDescription>
      </DialogHeader>
      <p className="rounded-lg border border-border bg-[#F0F7FF] p-3 text-sm text-navy">{message}</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button asChild className="bg-[#25D366] text-white hover:bg-[#25D366]/90">
          <a href={buildWhatsAppUrl(phone, message)} target="_blank" rel="noopener noreferrer">
            <MessageCircle className="mr-2 h-4 w-4" aria-hidden="true" /> Share on WhatsApp
          </a>
        </Button>
        <Button type="button" variant="outline" onClick={copy}>
          <Copy className="mr-2 h-4 w-4" aria-hidden="true" /> Copy message
        </Button>
      </div>
      <div className="flex gap-2 pt-1">
        <Button type="button" variant="ghost" onClick={onAddAnother}>Add another</Button>
        <Button type="button" variant="outline" onClick={onClose}>Done</Button>
      </div>
    </>
  );
};

export default InviteDoctorDialog;
