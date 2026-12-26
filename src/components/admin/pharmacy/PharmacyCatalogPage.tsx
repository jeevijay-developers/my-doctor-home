import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileUp, Link2, Plus, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useProfile } from "@/hooks/useProfile";
import { useErxAccess } from "@/hooks/useErxAccess";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import {
  BULK_LIMIT, CATALOG_PAGE_SIZE, catalogErrorMessage, DEFAULT_FILTERS, fetchCatalogIds, fetchCatalogPage,
  fetchCatalogSummary, FORM_LABELS, PHARMACY_FORMS, SCHEDULE_CLASSES, SCHEDULE_LABELS, setItemsActive,
  type CatalogFilters, type CatalogRow, type CatalogSummary, type SaveResult,
} from "@/lib/pharmacy/catalogList";
import PharmacyCatalogImportDialog, { MIGRATION_MODE_BANNER } from "./PharmacyCatalogImportDialog";
import BulkGstDialog from "./catalog/BulkGstDialog";
import { GstBadge, ScheduleBadge, StockCell } from "./catalog/CatalogBadges";
import CatalogItemDialog from "./catalog/CatalogItemDialog";
import MigrationTools from "./migration/MigrationTools";

interface MasterLinkCounts { matched: number; ambiguous: number; unmatched: number }
const MASTER_LINK_ERRORS: Record<string, string> = {
  FORBIDDEN: "You do not have permission to change the catalog.",
  FEATURE_OFF: "Smart prescribing is not enabled for this clinic.",
};
function masterLinkError(e: unknown): string {
  const raw = e instanceof Error ? e.message : "";
  const code = Object.keys(MASTER_LINK_ERRORS).find((c) => raw.includes(c));
  return code ? MASTER_LINK_ERRORS[code] : catalogErrorMessage(e);
}
type UntypedRpc = { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }> };

// types.ts lags new RPCs, so the call is cast. Anything odd in the answer is treated as an error.
async function linkToMaster(dryRun: boolean): Promise<MasterLinkCounts & { linked: number }> {
  const { data, error } = await (supabase as unknown as UntypedRpc).rpc("link_pharmacy_items_to_master", { _dry_run: dryRun });
  const d = data as Record<string, unknown> | null;
  if (error || !d || typeof d.matched !== "number" || typeof d.ambiguous !== "number" || typeof d.unmatched !== "number") {
    throw new Error(error?.message ?? "BAD_ANSWER");
  }
  return { matched: d.matched, ambiguous: d.ambiguous, unmatched: d.unmatched, linked: typeof d.linked === "number" ? d.linked : 0 };
}

const PharmacyCatalogPage = () => {
  const { visible, loading: accessLoading } = usePharmacyAccess();
  const { profile, isStaff, can } = useProfile();
  const { toast } = useToast();
  const canManage = !isStaff || can("pharmacy.manage");
  const { enabled: erxEnabled } = useErxAccess();

  // ---- filters, paging, selection (paging and selection belong to the filters that produced them) ----
  const [filters, setFilters] = useState<CatalogFilters>(DEFAULT_FILTERS);
  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput, 300);
  const effective = useMemo<CatalogFilters>(() => ({ ...filters, search }), [filters, search]);
  const filterKey = JSON.stringify(effective);

  const [pageState, setPageState] = useState({ key: filterKey, page: 0 });
  const page = pageState.key === filterKey ? pageState.page : 0;
  const [selState, setSelState] = useState<{ key: string; ids: string[] }>({ key: filterKey, ids: [] });
  const selectedIds = useMemo(() => new Set(selState.key === filterKey ? selState.ids : []), [selState, filterKey]);
  const setSelected = (ids: string[]) => setSelState({ key: filterKey, ids });

  // ---- data ----
  const [rows, setRows] = useState<CatalogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<CatalogSummary | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    if (!visible || !profile) return;
    const id = ++latest.current;
    setLoading(true);
    fetchCatalogPage(effective, page)
      .then((r) => {
        if (id !== latest.current) return; // a newer request superseded this one
        setRows(r.rows); setTotal(r.total); setError(null);
      })
      .catch((e: Error) => { if (id === latest.current) setError(e.message); })
      .finally(() => { if (id === latest.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- effective is captured through filterKey
  }, [visible, profile, filterKey, page, refreshKey]);

  useEffect(() => {
    if (!visible || !profile) return;
    fetchCatalogSummary().then(setSummary).catch(() => setSummary(null));
  }, [visible, profile, refreshKey]);

  // ---- migration-mode banner (set from the import dialog) ----
  const [migrationMode, setMigrationMode] = useState(false);
  useEffect(() => {
    if (!visible || !profile) return;
    supabase.from("pharmacy_settings").select("migration_mode").maybeSingle()
      .then(({ data }) => setMigrationMode(data?.migration_mode === true));
  }, [visible, profile]);

  // ---- dialogs ----
  const [importOpen, setImportOpen] = useState(false);
  const [itemDialog, setItemDialog] = useState<{ open: boolean; item: CatalogRow | null }>({ open: false, item: null });
  const [bulkGstOpen, setBulkGstOpen] = useState(false);
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [masterPreview, setMasterPreview] = useState<MasterLinkCounts | null>(null);

  const previewMasterMatch = async () => {
    setBusy(true);
    try {
      const { matched, ambiguous, unmatched } = await linkToMaster(true);
      setMasterPreview({ matched, ambiguous, unmatched });
    } catch (e) {
      toast({ title: "Could not check the drug master", description: masterLinkError(e), variant: "destructive" });
    } finally { setBusy(false); }
  };
  const runMasterMatch = async () => {
    setBusy(true);
    try {
      const { linked } = await linkToMaster(false);
      toast({ title: `${linked} medicine${linked === 1 ? "" : "s"} linked to the drug master` });
      setMasterPreview(null);
      refresh();
    } catch (e) {
      toast({ title: "Could not link to the drug master", description: masterLinkError(e), variant: "destructive" });
    } finally { setBusy(false); }
  };

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
  const patchFilters = (patch: Partial<CatalogFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const isDefault = JSON.stringify(effective) === JSON.stringify(DEFAULT_FILTERS);
  const resetFilters = () => { setFilters(DEFAULT_FILTERS); setSearchInput(""); };

  const pageCount = Math.max(1, Math.ceil(total / CATALOG_PAGE_SIZE));
  const firstShown = total === 0 ? 0 : page * CATALOG_PAGE_SIZE + 1;
  const lastShown = page * CATALOG_PAGE_SIZE + rows.length;
  const allOnPageSelected = rows.length > 0 && rows.every((r) => selectedIds.has(r.id));
  const canSelectAllMatching = allOnPageSelected && total > rows.length && selectedIds.size < Math.min(total, BULK_LIMIT);

  const toggleRow = (id: string, on: boolean) => {
    const next = new Set(selectedIds);
    if (on) next.add(id); else next.delete(id);
    setSelected([...next]);
  };
  const togglePage = (on: boolean) => {
    const next = new Set(selectedIds);
    for (const r of rows) { if (on) next.add(r.id); else next.delete(r.id); }
    setSelected([...next]);
  };
  const selectAllMatching = async () => {
    setBusy(true);
    try {
      const { ids, total: all } = await fetchCatalogIds(effective);
      setSelected(ids);
      if (all > ids.length) toast({ title: `Selected the first ${ids.length} of ${all}`, description: "Apply your change, then repeat for the rest." });
    } catch (e) {
      toast({ title: "Could not select all", description: catalogErrorMessage(e), variant: "destructive" });
    } finally { setBusy(false); }
  };

  const setActive = async (ids: string[], active: boolean) => {
    setBusy(true);
    try {
      await setItemsActive(ids, active);
      toast({ title: `${ids.length} medicine${ids.length === 1 ? "" : "s"} ${active ? "activated" : "deactivated"}` });
      setSelected([]);
      refresh();
    } catch (e) {
      toast({ title: "Could not update", description: catalogErrorMessage(e), variant: "destructive" });
    } finally { setBusy(false); setConfirmDeactivate(false); }
  };

  const onSaved = (r: SaveResult) => {
    if (r.gstError) toast({ title: "Medicine saved, GST rate not set", description: r.gstError, variant: "destructive" });
    else toast({ title: "Medicine saved" });
    refresh();
  };

  if (accessLoading) return null;
  if (!visible) {
    return (
      <div className="p-6">
        <h1 className="font-heading font-bold text-xl text-primary">Catalog</h1>
        <p className="text-sm text-muted-foreground mt-1">The Pharmacy module is not available on your plan or account.</p>
      </div>
    );
  }

  const catalogEmpty = !loading && !error && isDefault && total === 0 && (summary?.activeItems ?? 0) === 0;

  const rowActions = (r: CatalogRow) =>
    canManage && (
      <div className="flex justify-end gap-1">
        <Button size="sm" variant="ghost" onClick={() => setItemDialog({ open: true, item: r })} aria-label={`Edit ${r.name}`}>Edit</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setActive([r.id], !r.is_active)} aria-label={`${r.is_active ? "Deactivate" : "Activate"} ${r.name}`}>
          {r.is_active ? "Deactivate" : "Activate"}
        </Button>
      </div>
    );

  const subtitle = (r: CatalogRow) =>
    [r.strength, r.generic_name && r.generic_name !== r.name ? r.generic_name : null, r.brand_name].filter(Boolean).join(" · ");

  return (
    <div className="p-4 md:p-6 space-y-4">
      {migrationMode && (
        <div role="status" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground">
          {MIGRATION_MODE_BANNER}
        </div>
      )}
      {canManage && migrationMode && <MigrationTools onSwitchedOver={() => setMigrationMode(false)} />}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-heading font-bold text-xl text-primary">Catalog</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {summary ? `${summary.activeItems.toLocaleString("en-IN")} active medicine${summary.activeItems === 1 ? "" : "s"}` : "Your medicines, prices and stock levels."}
          </p>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            {erxEnabled && (
              <Button variant="outline" size="sm" disabled={busy} onClick={previewMasterMatch}>
                <Link2 className="h-4 w-4 mr-1.5" /> Match to drug master
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}>
              <FileUp className="h-4 w-4 mr-1.5" /> Import from CSV
            </Button>
            <Button size="sm" onClick={() => setItemDialog({ open: true, item: null })}>
              <Plus className="h-4 w-4 mr-1.5" /> Add medicine
            </Button>
          </div>
        )}
      </div>

      {summary && summary.gstMissing > 0 && (
        <Alert className="border-warning/50">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>{summary.gstMissing.toLocaleString("en-IN")}</strong> active medicine{summary.gstMissing === 1 ? " has" : "s have"} no
              GST rate and cannot be sold or dispensed until one is set.
            </span>
            {filters.gst !== "missing" && (
              <Button size="sm" variant="outline" onClick={() => patchFilters({ gst: "missing", status: "active" })}>Show them</Button>
            )}
          </AlertDescription>
        </Alert>
      )}

      {/* filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
          <Input
            aria-label="Search medicines"
            className="pl-8"
            placeholder="Search name, generic, brand, HSN, barcode..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
        <Select value={filters.form} onValueChange={(v) => patchFilters({ form: v as CatalogFilters["form"] })}>
          <SelectTrigger className="w-[130px]" aria-label="Filter by form"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All forms</SelectItem>
            {PHARMACY_FORMS.map((f) => <SelectItem key={f} value={f}>{FORM_LABELS[f]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={filters.schedule} onValueChange={(v) => patchFilters({ schedule: v as CatalogFilters["schedule"] })}>
          <SelectTrigger className="w-[150px]" aria-label="Filter by schedule"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All schedules</SelectItem>
            {SCHEDULE_CLASSES.map((s) => <SelectItem key={s} value={s}>{SCHEDULE_LABELS[s]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={filters.status} onValueChange={(v) => patchFilters({ status: v as CatalogFilters["status"] })}>
          <SelectTrigger className="w-[120px]" aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="inactive">Inactive</SelectItem>
            <SelectItem value="all">All</SelectItem>
          </SelectContent>
        </Select>
        <Select value={filters.sort} onValueChange={(v) => patchFilters({ sort: v as CatalogFilters["sort"] })}>
          <SelectTrigger className="w-[140px]" aria-label="Sort"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="name">Name A-Z</SelectItem>
            <SelectItem value="newest">Newest first</SelectItem>
          </SelectContent>
        </Select>
        <Button size="sm" variant={filters.gst === "missing" ? "default" : "outline"} onClick={() => patchFilters({ gst: filters.gst === "missing" ? "all" : "missing" })}>
          No GST rate
        </Button>
        <Button size="sm" variant={filters.lowStockOnly ? "default" : "outline"} onClick={() => patchFilters({ lowStockOnly: !filters.lowStockOnly })}>
          Low stock
        </Button>
        <Button size="sm" variant={filters.missingBarcode ? "default" : "outline"} onClick={() => patchFilters({ missingBarcode: !filters.missingBarcode })}>
          Missing barcode
        </Button>
        {!isDefault && <Button size="sm" variant="ghost" onClick={resetFilters}>Clear filters</Button>}
      </div>

      {/* selection bar */}
      {canManage && selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm" role="status">
          <span><strong>{selectedIds.size}</strong> selected</span>
          {canSelectAllMatching && (
            <Button size="sm" variant="link" className="h-auto p-0" disabled={busy} onClick={selectAllMatching}>
              Select all {Math.min(total, BULK_LIMIT).toLocaleString("en-IN")} matching{total > BULK_LIMIT ? ` (first ${BULK_LIMIT})` : ""}
            </Button>
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setBulkGstOpen(true)} disabled={busy}>Set GST rate</Button>
            <Button size="sm" variant="outline" onClick={() => setActive([...selectedIds], true)} disabled={busy}>Activate</Button>
            <Button size="sm" variant="outline" onClick={() => setConfirmDeactivate(true)} disabled={busy}>Deactivate</Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected([])}>Clear</Button>
          </div>
        </div>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between gap-2">
            <span>Could not load the catalog: {error}</span>
            <Button size="sm" variant="outline" onClick={refresh}>Try again</Button>
          </AlertDescription>
        </Alert>
      )}

      {catalogEmpty ? (
        <Card className="p-8 text-center space-y-3">
          <p className="font-medium">Your catalog is empty</p>
          <p className="text-sm text-muted-foreground">Add your first medicine, or bring your whole list over from Marg, Busy, Tally or a spreadsheet.</p>
          {canManage && (
            <div className="flex justify-center gap-2">
              <Button variant="outline" onClick={() => setImportOpen(true)}><FileUp className="h-4 w-4 mr-1.5" /> Import from CSV</Button>
              <Button onClick={() => setItemDialog({ open: true, item: null })}><Plus className="h-4 w-4 mr-1.5" /> Add medicine</Button>
            </div>
          )}
        </Card>
      ) : (
        <>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {loading && rows.length === 0 ? "Loading medicines" : total === 0 ? "No medicines match." : `Showing ${firstShown}-${lastShown} of ${total.toLocaleString("en-IN")}`}
          </p>

          {loading && rows.length === 0 && (
            <div className="space-y-2" role="status" aria-busy="true" aria-label="Loading medicines">
              {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-12 w-full" />)}
            </div>
          )}

          {!loading && !error && rows.length === 0 && !isDefault && (
            <Card className="p-6 text-center space-y-2">
              <p className="text-sm text-muted-foreground">No medicines match these filters.</p>
              <Button size="sm" variant="outline" onClick={resetFilters}>Clear filters</Button>
            </Card>
          )}

          {rows.length > 0 && (
            <div className={loading ? "opacity-60 transition-opacity" : "transition-opacity"}>
              {/* desktop table */}
              <Card className="hidden md:block overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {canManage && (
                        <TableHead className="w-10">
                          <Checkbox aria-label="Select all on this page" checked={allOnPageSelected} onCheckedChange={(v) => togglePage(v === true)} />
                        </TableHead>
                      )}
                      <TableHead>Medicine</TableHead>
                      <TableHead>Form</TableHead>
                      <TableHead className="text-right">Pack</TableHead>
                      <TableHead>Schedule</TableHead>
                      <TableHead>GST</TableHead>
                      <TableHead>Stock</TableHead>
                      <TableHead>Manufacturer</TableHead>
                      {canManage && <TableHead className="text-right">Actions</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.id} data-state={selectedIds.has(r.id) ? "selected" : undefined} className={r.is_active ? undefined : "opacity-60"}>
                        {canManage && (
                          <TableCell>
                            <Checkbox aria-label={`Select ${r.name}`} checked={selectedIds.has(r.id)} onCheckedChange={(v) => toggleRow(r.id, v === true)} />
                          </TableCell>
                        )}
                        <TableCell>
                          <div className="font-medium">{r.name} {!r.is_active && <Badge variant="secondary">Inactive</Badge>}</div>
                          {subtitle(r) && <div className="text-xs text-muted-foreground">{subtitle(r)}</div>}
                          {r.barcode && <div className="text-xs text-muted-foreground font-mono">Barcode {r.barcode}</div>}
                        </TableCell>
                        <TableCell>{FORM_LABELS[r.form]}</TableCell>
                        <TableCell className="text-right">{Number(r.pack_size)}</TableCell>
                        <TableCell><ScheduleBadge value={r.schedule_class} /></TableCell>
                        <TableCell><GstBadge rate={r.gst_rate} since={r.gst_effective_from} /></TableCell>
                        <TableCell><StockCell row={r} /></TableCell>
                        <TableCell className="text-muted-foreground">{r.manufacturer ?? "-"}</TableCell>
                        {canManage && <TableCell>{rowActions(r)}</TableCell>}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>

              {/* mobile cards */}
              <div className="md:hidden space-y-2">
                {rows.map((r) => (
                  <Card key={r.id} className={`p-3 space-y-2 ${r.is_active ? "" : "opacity-60"}`}>
                    <div className="flex items-start gap-2">
                      {canManage && <Checkbox className="mt-1" aria-label={`Select ${r.name}`} checked={selectedIds.has(r.id)} onCheckedChange={(v) => toggleRow(r.id, v === true)} />}
                      <div className="min-w-0 flex-1">
                        <div className="font-medium break-words">{r.name} {!r.is_active && <Badge variant="secondary">Inactive</Badge>}</div>
                        {subtitle(r) && <div className="text-xs text-muted-foreground">{subtitle(r)}</div>}
                        {r.barcode && <div className="text-xs text-muted-foreground font-mono">Barcode {r.barcode}</div>}
                      </div>
                      <ScheduleBadge value={r.schedule_class} />
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div><div className="text-muted-foreground">Form</div>{FORM_LABELS[r.form]} · {Number(r.pack_size)}</div>
                      <div><div className="text-muted-foreground">GST</div><GstBadge rate={r.gst_rate} since={r.gst_effective_from} /></div>
                      <div><div className="text-muted-foreground">Stock</div><StockCell row={r} /></div>
                    </div>
                    {rowActions(r)}
                  </Card>
                ))}
              </div>

              <div className="flex items-center justify-between pt-3">
                <Button size="sm" variant="outline" disabled={page === 0 || loading} onClick={() => setPageState({ key: filterKey, page: page - 1 })}>Previous</Button>
                <span className="text-xs text-muted-foreground">Page {page + 1} of {pageCount}</span>
                <Button size="sm" variant="outline" disabled={page + 1 >= pageCount || loading} onClick={() => setPageState({ key: filterKey, page: page + 1 })}>Next</Button>
              </div>
            </div>
          )}
        </>
      )}

      {canManage && (
        <>
          <PharmacyCatalogImportDialog
            open={importOpen}
            onOpenChange={setImportOpen}
            onImported={refresh}
            migrationMode={migrationMode}
            onMigrationModeChange={setMigrationMode}
          />
          <CatalogItemDialog
            open={itemDialog.open}
            onOpenChange={(open) => setItemDialog((s) => ({ ...s, open }))}
            item={itemDialog.item}
            onSaved={onSaved}
          />
          <BulkGstDialog
            open={bulkGstOpen}
            onOpenChange={setBulkGstOpen}
            itemIds={[...selectedIds]}
            onDone={(changed, all) => {
              toast({ title: `GST rate set for ${changed} medicine${changed === 1 ? "" : "s"}`, description: changed < all ? `${all - changed} already had this rate.` : undefined });
              setSelected([]);
              refresh();
            }}
          />
          <AlertDialog open={masterPreview !== null} onOpenChange={(o) => { if (!o && !busy) setMasterPreview(null); }}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Match your catalog to the drug master</AlertDialogTitle>
                <AlertDialogDescription asChild>
                  <div className="space-y-2" aria-live="polite">
                    <p>Nothing has changed yet. This is what would happen to medicines not linked so far:</p>
                    <ul className="list-disc pl-5">
                      <li><strong>{masterPreview?.matched ?? 0}</strong> matched and will be linked</li>
                      <li><strong>{masterPreview?.ambiguous ?? 0}</strong> ambiguous (more than one drug fits) and left alone</li>
                      <li><strong>{masterPreview?.unmatched ?? 0}</strong> unmatched and left alone</li>
                    </ul>
                  </div>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
                {(masterPreview?.matched ?? 0) > 0 && (
                  <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); void runMasterMatch(); }}>
                    Link {masterPreview?.matched} medicine{masterPreview?.matched === 1 ? "" : "s"}
                  </AlertDialogAction>
                )}
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <AlertDialog open={confirmDeactivate} onOpenChange={setConfirmDeactivate}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Deactivate {selectedIds.size} medicine{selectedIds.size === 1 ? "" : "s"}?</AlertDialogTitle>
                <AlertDialogDescription>They stop appearing for new sales and orders. Their history and stock stay, and you can activate them again any time.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={() => setActive([...selectedIds], false)}>Deactivate</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </div>
  );
};

export default PharmacyCatalogPage;
