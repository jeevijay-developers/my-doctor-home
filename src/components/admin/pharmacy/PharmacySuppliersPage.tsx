import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import {
  procurementErrorMessage,
  saveSupplier,
  type PharmacySupplier,
  type SupplierInput,
} from "@/lib/pharmacySuppliers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

const EMPTY: SupplierInput = { name: "", contact_person: "", phone: "", email: "", gstin: "", address: "" };

const FIELDS: { key: keyof SupplierInput; label: string; placeholder?: string }[] = [
  { key: "name", label: "Name *" },
  { key: "contact_person", label: "Contact person" },
  { key: "phone", label: "Phone" },
  { key: "email", label: "Email" },
  { key: "gstin", label: "GSTIN", placeholder: "15 characters" },
  { key: "address", label: "Address" },
];

const PharmacySuppliersPage = () => {
  const { visible, loading: accessLoading } = usePharmacyAccess();
  const { isStaff, can } = useProfile();
  const { toast } = useToast();
  const canWrite = !isStaff || can("pharmacy.purchase");

  const [suppliers, setSuppliers] = useState<PharmacySupplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<SupplierInput>(EMPTY);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await db
      .from("pharmacy_suppliers")
      .select("id, name, contact_person, phone, email, gstin, address, is_active")
      .order("name");
    if (error) toast({ title: "Could not load suppliers", variant: "destructive" });
    else setSuppliers((data ?? []) as PharmacySupplier[]);
    setLoading(false);
  }, [toast]);

  useEffect(() => {
    if (visible) void load();
  }, [visible, load]);

  if (accessLoading) return null;
  if (!visible) {
    return (
      <div className="p-6">
        <p className="text-sm text-muted-foreground">The pharmacy module is not available for your account.</p>
      </div>
    );
  }

  const openNew = () => {
    setEditingId(null);
    setForm(EMPTY);
    setDialogOpen(true);
  };

  const openEdit = (s: PharmacySupplier) => {
    setEditingId(s.id);
    setForm({
      name: s.name,
      contact_person: s.contact_person ?? "",
      phone: s.phone ?? "",
      email: s.email ?? "",
      gstin: s.gstin ?? "",
      address: s.address ?? "",
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast({ title: "Enter a supplier name", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      await saveSupplier(editingId, form);
      setDialogOpen(false);
      toast({ title: editingId ? "Supplier updated" : "Supplier added" });
      await load();
    } catch (e) {
      toast({ title: procurementErrorMessage(e as { message?: string }), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (s: PharmacySupplier) => {
    try {
      await saveSupplier(
        s.id,
        {
          name: s.name,
          contact_person: s.contact_person ?? "",
          phone: s.phone ?? "",
          email: s.email ?? "",
          gstin: s.gstin ?? "",
          address: s.address ?? "",
        },
        !s.is_active,
      );
      await load();
    } catch (e) {
      toast({ title: procurementErrorMessage(e as { message?: string }), variant: "destructive" });
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-heading font-bold text-xl text-primary">Suppliers</h1>
        {canWrite && <Button onClick={openNew}>Add supplier</Button>}
      </div>

      <Card className="hidden md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th className="p-3">Name</th>
              <th className="p-3">Contact</th>
              <th className="p-3">Phone</th>
              <th className="p-3">GSTIN</th>
              <th className="p-3">Status</th>
              <th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {suppliers.map((s) => (
              <tr key={s.id} className="border-b last:border-0">
                <td className="p-3 font-medium">{s.name}</td>
                <td className="p-3">{s.contact_person ?? "—"}</td>
                <td className="p-3">{s.phone ?? "—"}</td>
                <td className="p-3">{s.gstin ?? "—"}</td>
                <td className="p-3">
                  <Badge variant={s.is_active ? "default" : "secondary"}>{s.is_active ? "Active" : "Inactive"}</Badge>
                </td>
                <td className="p-3 text-right space-x-2">
                  {canWrite && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => openEdit(s)}>Edit</Button>
                      <Button size="sm" variant="ghost" onClick={() => toggleActive(s)}>
                        {s.is_active ? "Deactivate" : "Activate"}
                      </Button>
                    </>
                  )}
                </td>
              </tr>
            ))}
            {!loading && suppliers.length === 0 && (
              <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">No suppliers yet.</td></tr>
            )}
          </tbody>
        </table>
      </Card>

      <div className="md:hidden space-y-2">
        {suppliers.map((s) => (
          <Card key={s.id} className="p-3 space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-medium">{s.name}</span>
              <Badge variant={s.is_active ? "default" : "secondary"}>{s.is_active ? "Active" : "Inactive"}</Badge>
            </div>
            <div className="text-sm text-muted-foreground">{s.contact_person ?? "—"} · {s.phone ?? "—"}</div>
            {canWrite && (
              <div className="flex gap-2 pt-1">
                <Button size="sm" variant="outline" onClick={() => openEdit(s)}>Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => toggleActive(s)}>
                  {s.is_active ? "Deactivate" : "Activate"}
                </Button>
              </div>
            )}
          </Card>
        ))}
        {!loading && suppliers.length === 0 && (
          <p className="text-center text-sm text-muted-foreground p-6">No suppliers yet.</p>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit supplier" : "Add supplier"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            {FIELDS.map((f) => (
              <div key={f.key} className="space-y-1">
                <Label htmlFor={`sup-${f.key}`}>{f.label}</Label>
                <Input
                  id={`sup-${f.key}`}
                  placeholder={f.placeholder}
                  value={form[f.key]}
                  onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                />
              </div>
            ))}
            <Button onClick={handleSave} disabled={saving} className="w-full">
              {saving ? "Saving..." : "Save"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default PharmacySuppliersPage;
