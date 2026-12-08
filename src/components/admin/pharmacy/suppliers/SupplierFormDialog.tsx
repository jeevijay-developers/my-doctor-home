import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { saveSupplier, validateSupplierForm, type SupplierFormErrors, type SupplierFormValues } from "@/lib/pharmacySuppliers";
import { procurementIssue, setSupplierTerms, type SupplierRow } from "@/lib/pharmacy/procurement";
import { asError } from "./format";

const EMPTY: SupplierFormValues = {
  name: "", contact_person: "", phone: "", email: "", gstin: "", address: "", drug_licence_no: "", credit_days: "", notes: "",
};

type Editable = Pick<SupplierRow, "id" | "name" | "contact_person" | "phone" | "email" | "gstin" | "address" | "drug_licence_no" | "credit_days" | "notes" | "is_active">;

const toValues = (s: Editable | null): SupplierFormValues =>
  s ? {
    name: s.name, contact_person: s.contact_person ?? "", phone: s.phone ?? "", email: s.email ?? "",
    gstin: s.gstin ?? "", address: s.address ?? "", drug_licence_no: s.drug_licence_no ?? "",
    credit_days: s.credit_days === null || s.credit_days === undefined ? "" : String(s.credit_days), notes: s.notes ?? "",
  } : EMPTY;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  supplier: Editable | null;
  onSaved: (id: string) => void;
}

const SupplierFormDialog = ({ open, onOpenChange, supplier, onSaved }: Props) => {
  const [v, setV] = useState<SupplierFormValues>(EMPTY);
  const [errors, setErrors] = useState<SupplierFormErrors>({});
  const [serverError, setServerError] = useState("");
  const [saving, setSaving] = useState(false);
  // A new supplier that was saved before the terms failed: a retry must update it, not create a second one.
  const createdId = useRef<string | null>(null);

  useEffect(() => {
    if (open) {
      createdId.current = null;
      setV(toValues(supplier));
      setErrors({});
      setServerError("");
    }
  }, [open, supplier]);

  const set = (k: keyof SupplierFormValues, value: string) => {
    setV((p) => ({ ...p, [k]: k === "gstin" ? value.toUpperCase() : value }));
    if (errors[k]) setErrors((p) => ({ ...p, [k]: undefined }));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs = validateSupplierForm(v);
    setErrors(errs);
    setServerError("");
    if (Object.keys(errs).length > 0) return;
    setSaving(true);
    let id: string | null = supplier?.id ?? createdId.current;
    try {
      id = await saveSupplier(id, {
        name: v.name.trim(), contact_person: v.contact_person.trim(), phone: v.phone.trim(),
        email: v.email.trim(), gstin: v.gstin.trim().toUpperCase(), address: v.address.trim(),
      });
      createdId.current = id;
      await setSupplierTerms(id, v.drug_licence_no.trim(), v.credit_days.trim() === "" ? null : Number(v.credit_days), v.notes.trim());
      onSaved(id);
      onOpenChange(false);
    } catch (err) {
      setServerError(procurementIssue(asError(err)));
      // The supplier itself may have been saved before the terms failed: let the list refresh.
      if (id && id !== supplier?.id) onSaved(id);
    } finally {
      setSaving(false);
    }
  };

  const field = (
    k: keyof SupplierFormValues, label: string,
    opts: { placeholder?: string; type?: string; inputMode?: "tel" | "email" | "numeric"; required?: boolean; maxLength?: number } = {},
  ) => (
    <div className="space-y-1">
      <Label htmlFor={`sup-${k}`}>{label}{opts.required && <span aria-hidden> *</span>}</Label>
      <Input
        id={`sup-${k}`}
        type={opts.type ?? "text"}
        inputMode={opts.inputMode}
        placeholder={opts.placeholder}
        maxLength={opts.maxLength}
        value={v[k]}
        aria-required={opts.required || undefined}
        aria-invalid={errors[k] ? true : undefined}
        aria-describedby={errors[k] ? `sup-${k}-err` : undefined}
        onChange={(e) => set(k, e.target.value)}
      />
      {errors[k] && <p id={`sup-${k}-err`} role="alert" className="text-xs text-destructive">{errors[k]}</p>}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{supplier ? "Edit supplier" : "Add supplier"}</DialogTitle>
          <DialogDescription>Details and payment terms for purchase orders and receipts.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-3">
          {serverError && (
            <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm text-destructive">{serverError}</p>
          )}
          {field("name", "Name", { required: true, maxLength: 200 })}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {field("contact_person", "Contact person")}
            {field("phone", "Phone", { type: "tel", inputMode: "tel", placeholder: "98765 43210" })}
            {field("email", "Email", { type: "email", inputMode: "email" })}
            {field("gstin", "GSTIN", { placeholder: "15 characters", maxLength: 15 })}
          </div>
          <div className="space-y-1">
            <Label htmlFor="sup-address">Address</Label>
            <Textarea id="sup-address" rows={2} value={v.address} onChange={(e) => set("address", e.target.value)} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {field("drug_licence_no", "Drug licence number")}
            {field("credit_days", "Credit days (0-365)", { inputMode: "numeric", placeholder: "e.g. 30" })}
          </div>
          <div className="space-y-1">
            <Label htmlFor="sup-notes">Notes</Label>
            <Textarea id="sup-notes" rows={2} value={v.notes} onChange={(e) => set("notes", e.target.value)} />
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              {saving ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default SupplierFormDialog;
