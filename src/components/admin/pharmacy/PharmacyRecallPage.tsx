import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { PharmacyRecallDialog } from "./PharmacyRecallDialog";

type BatchRow = {
  id: string; batch_number: string; expiry_date: string; stock_qty: number;
  pharmacy_items: { name: string } | null;
};

type BatchQuery = {
  select: (cols: string) => { order: (c: string, o: { ascending: boolean }) => { limit: (n: number) => PromiseLike<{ data: BatchRow[] | null }> } };
};
// pharmacy_batches is not in the generated Supabase types yet.
const batchTable = () => (supabase.from as unknown as (t: string) => BatchQuery)("pharmacy_batches");

const PharmacyRecallPage = () => {
  const { can } = useProfile();
  const { visible, loading } = usePharmacyAccess();
  const allowed = visible && can("pharmacy.manage");
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [search, setSearch] = useState("");
  const [recall, setRecall] = useState<BatchRow | null>(null);

  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    // RLS scopes this to the caller's clinic.
    void batchTable()
      .select("id, batch_number, expiry_date, stock_qty, pharmacy_items(name)")
      .order("created_at", { ascending: false })
      .limit(500)
      .then(({ data }) => { if (!cancelled) setBatches(data ?? []); });
    return () => { cancelled = true; };
  }, [allowed]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return batches.slice(0, 50);
    return batches.filter((b) =>
      b.batch_number.toLowerCase().includes(q) || (b.pharmacy_items?.name ?? "").toLowerCase().includes(q)).slice(0, 50);
  }, [batches, search]);

  if (loading) return null;
  if (!allowed) {
    return (
      <div className="p-6">
        <h1 className="font-heading font-bold text-xl text-primary">Drug recall</h1>
        <p className="text-sm text-muted-foreground mt-1">You do not have access to recalls.</p>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-4">
      <div>
        <h1 className="font-heading font-bold text-xl text-primary">Drug recall</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Pick a bad batch to see every sale it went into, set its stock to zero and notify the patients.
        </p>
      </div>
      <Input placeholder="Search by medicine or batch number" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="space-y-2">
        {shown.length === 0 && <p className="text-sm text-muted-foreground">No batches found.</p>}
        {shown.map((b) => (
          <div key={b.id} className="flex items-center justify-between rounded-md border p-3 text-sm">
            <div>
              <div className="font-medium">{b.pharmacy_items?.name ?? "Medicine"}</div>
              <div className="text-muted-foreground">Batch {b.batch_number} / expires {b.expiry_date} / {Number(b.stock_qty)} in stock</div>
            </div>
            <Button variant="outline" size="sm" onClick={() => setRecall(b)}>Recall</Button>
          </div>
        ))}
      </div>
      {recall && (
        <PharmacyRecallDialog
          batchId={recall.id}
          batchNumber={recall.batch_number}
          itemName={recall.pharmacy_items?.name ?? "Medicine"}
          onClose={() => setRecall(null)}
        />
      )}
    </div>
  );
};

export default PharmacyRecallPage;
