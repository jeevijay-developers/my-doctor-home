import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  catalogErrorMessage,
  emptyCatalogForm,
  FORM_LABELS,
  formatIsoDate,
  GST_SLABS,
  PHARMACY_FORMS,
  PHARMACY_UNITS,
  rowToForm,
  saveCatalogItem,
  SCHEDULE_LABELS,
  SCHEDULE_CLASSES,
  UNIT_LABELS,
  validateCatalogForm,
  type CatalogForm,
  type CatalogFormErrors,
  type CatalogRow,
  type SaveResult,
} from "@/lib/pharmacy/catalogList";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** null = add a new medicine. */
  item: CatalogRow | null;
  onSaved: (result: SaveResult) => void;
}

const NO_RATE = "keep";

export default function CatalogItemDialog({ open, onOpenChange, item, onSaved }: Props) {
  const [form, setForm] = useState<CatalogForm>(emptyCatalogForm());
  const [errors, setErrors] = useState<CatalogFormErrors>({});
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  // Start fresh every time the dialog opens, for the item it was opened with.
  useEffect(() => {
    if (!open) return;
    setForm(item ? rowToForm(item) : emptyCatalogForm());
    setErrors({});
    setServerError(null);
  }, [open, item]);

  const set = <K extends keyof CatalogForm>(key: K, value: CatalogForm[K]) => setForm((f) => ({ ...f, [key]: value }));

  const text = (key: keyof CatalogForm, label: string, opts?: { placeholder?: string; inputMode?: "numeric" | "decimal"; hint?: string; noEnterSubmit?: boolean }) => (
    <div className="space-y-1">
      <Label htmlFor={`cat-${key}`}>{label}</Label>
      <Input
        id={`cat-${key}`}
        value={String(form[key])}
        placeholder={opts?.placeholder}
        inputMode={opts?.inputMode}
        aria-invalid={!!errors[key]}
        onChange={(e) => set(key, e.target.value as never)}
        // A USB wedge scanner types the code and then presses Enter: that must only finish the entry.
        onKeyDown={opts?.noEnterSubmit ? (e) => { if (e.key === "Enter") e.preventDefault(); } : undefined}
      />
      {opts?.hint && !errors[key] && <p className="text-xs text-muted-foreground">{opts.hint}</p>}
      {errors[key] && <p className="text-xs text-destructive">{errors[key]}</p>}
    </div>
  );

  const submit = async () => {
    const found = validateCatalogForm(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    setServerError(null);
    try {
      const result = await saveCatalogItem(form, item ? { id: item.id, gst_rate: item.gst_rate } : null);
      onSaved(result);
      onOpenChange(false);
    } catch (e) {
      setServerError(catalogErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const isEdit = item !== null;

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit medicine" : "Add medicine"}</DialogTitle>
          <DialogDescription>
            {isEdit ? "Changes apply to future sales and orders. Past invoices keep what they were issued with." : "Add a medicine to your catalog. Stock is added later through purchase orders or the CSV import."}
          </DialogDescription>
        </DialogHeader>

        {serverError && (
          <Alert variant="destructive">
            <AlertDescription>{serverError}</AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">{text("name", "Name *", { placeholder: "e.g. Paracetamol 500" })}</div>
          {text("genericName", "Generic name", { placeholder: "e.g. Paracetamol" })}
          {text("brandName", "Brand name", { placeholder: "e.g. Crocin" })}
          {text("strength", "Strength", { placeholder: "e.g. 500mg" })}
          {text("manufacturer", "Manufacturer")}

          <div className="space-y-1">
            <Label htmlFor="cat-form">Form *</Label>
            <Select value={form.form} onValueChange={(v) => set("form", v as CatalogForm["form"])}>
              <SelectTrigger id="cat-form"><SelectValue /></SelectTrigger>
              <SelectContent>
                {PHARMACY_FORMS.map((f) => <SelectItem key={f} value={f}>{FORM_LABELS[f]}</SelectItem>)}
              </SelectContent>
            </Select>
            {errors.form && <p className="text-xs text-destructive">{errors.form}</p>}
          </div>
          <div className="space-y-1">
            <Label htmlFor="cat-schedule">Schedule class</Label>
            <Select value={form.scheduleClass} onValueChange={(v) => set("scheduleClass", v as CatalogForm["scheduleClass"])}>
              <SelectTrigger id="cat-schedule"><SelectValue /></SelectTrigger>
              <SelectContent>
                {SCHEDULE_CLASSES.map((s) => <SelectItem key={s} value={s}>{SCHEDULE_LABELS[s]}</SelectItem>)}
              </SelectContent>
            </Select>
            {errors.scheduleClass && <p className="text-xs text-destructive">{errors.scheduleClass}</p>}
          </div>

          <div className="space-y-1">
            <Label htmlFor="cat-unit">Sold by</Label>
            <Select value={form.unitOfMeasure} onValueChange={(v) => set("unitOfMeasure", v as CatalogForm["unitOfMeasure"])}>
              <SelectTrigger id="cat-unit"><SelectValue /></SelectTrigger>
              <SelectContent>
                {PHARMACY_UNITS.map((u) => <SelectItem key={u} value={u}>{UNIT_LABELS[u]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {text("packSize", "Units per pack *", { inputMode: "decimal" })}
          {text("hsnCode", "HSN code", { placeholder: "4 to 8 digits", inputMode: "numeric" })}
          {text("shelfLocation", "Shelf location", { placeholder: "e.g. A2" })}
          {text("barcode", "Barcode", { placeholder: "Scan or type the code", hint: "Scan the pack barcode into this box", noEnterSubmit: true })}
          <div className="hidden sm:block" aria-hidden />
          {text("reorderLevel", "Reorder when stock falls below", { inputMode: "decimal" })}
          {text("reorderQty", "Reorder quantity", { inputMode: "decimal" })}
          <div className="sm:col-span-2 space-y-1">
            {text("maxStockLevel", "Maximum stock (optional)", { inputMode: "decimal" })}
            <p className="text-xs text-muted-foreground">
              Suggested order quantity when stock is low: with a maximum, the maximum minus what you have; otherwise the reorder quantity, or the
              shortfall below the reorder level when no reorder quantity is set.
            </p>
          </div>

          <div className="space-y-1">
            <Label htmlFor="cat-gst">GST rate</Label>
            <Select
              value={form.gstRate === "" ? NO_RATE : form.gstRate}
              onValueChange={(v) => set("gstRate", (v === NO_RATE ? "" : v) as CatalogForm["gstRate"])}
            >
              <SelectTrigger id="cat-gst"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_RATE}>
                  {isEdit ? (item!.gst_rate === null ? "Not set" : `Keep ${item!.gst_rate}%`) : "Set later"}
                </SelectItem>
                {GST_SLABS.map((g) => <SelectItem key={g} value={String(g)}>{g}%</SelectItem>)}
              </SelectContent>
            </Select>
            {errors.gstRate && <p className="text-xs text-destructive">{errors.gstRate}</p>}
          </div>
          {form.gstRate !== "" && (
            <div className="space-y-1">
              <Label htmlFor="cat-gstFrom">Rate starts on</Label>
              <Input
                id="cat-gstFrom"
                type="date"
                value={form.gstEffectiveFrom}
                onChange={(e) => set("gstEffectiveFrom", e.target.value)}
              />
              {errors.gstEffectiveFrom && <p className="text-xs text-destructive">{errors.gstEffectiveFrom}</p>}
            </div>
          )}
        </div>
        {isEdit && item!.gst_rate !== null && item!.gst_effective_from && (
          <p className="text-xs text-muted-foreground">
            Current rate {item!.gst_rate}% has applied since {formatIsoDate(item!.gst_effective_from)}. A new rate must start after that date.
          </p>
        )}
        {!isEdit && form.gstRate === "" && (
          <p className="text-xs text-muted-foreground">A medicine cannot be sold until it has a GST rate.</p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving}>{saving ? "Saving..." : isEdit ? "Save changes" : "Add medicine"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
