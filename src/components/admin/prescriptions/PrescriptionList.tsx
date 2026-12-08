import { useState } from "react";
import { FileText, Search, Pill, Stethoscope } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import PaginationBar from "@/components/shared/PaginationBar";
import DateFilter from "@/components/shared/DateFilter";
import PractitionerSelect from "../PractitionerSelect";
import { CLICKABLE_ROW_CLASSES, clickableRowProps, stopRowClick } from "@/lib/clickableRow";
import { MedicineSummaryLine } from "./MedicinesEditor";
import { drName, type Prescription } from "./rxShared";
import type { usePractitioners } from "@/hooks/usePractitioners";
import type { RxSummary } from "@/lib/pharmacy/rxDispense";
import RxDispenseChip from "./dispense/RxDispenseChip";

type Props = {
  prescriptions: Prescription[];
  totalCount: number;
  page: number;
  onPageChange: (page: number) => void;
  isStaff: boolean;
  isMulti: boolean;
  byId: ReturnType<typeof usePractitioners>["byId"];
  selectedDate: Date;
  onSelectedDateChange: (date: Date) => void;
  dateFilterActive: boolean;
  onDateFilterActiveChange: (active: boolean) => void;
  search: string;
  onSearchChange: (value: string) => void;
  doctorFilter: string;
  onDoctorFilterChange: (value: string) => void;
  selectedIds: Set<string>;
  allOnPageSelected: boolean;
  onToggleSelected: (id: string) => void;
  onSelectAllOnPage: () => void;
  onOpen: (rx: Prescription) => void;
  dispenseSummary?: RxSummary;
};

/** Filters, the prescriptions table (desktop) / cards (mobile) and the pager. */
const PrescriptionList = ({
  prescriptions, totalCount, page, onPageChange, isStaff, isMulti, byId,
  selectedDate, onSelectedDateChange, dateFilterActive, onDateFilterActiveChange,
  search, onSearchChange, doctorFilter, onDoctorFilterChange,
  selectedIds, allOnPageSelected, onToggleSelected, onSelectAllOnPage, onOpen, dispenseSummary,
}: Props) => {
  const [calendarOpen, setCalendarOpen] = useState(false);
  const authorBadge = (rx: Prescription) => {
    const author = isMulti ? byId(rx.practitioner_id) : undefined;
    return author ? (
      <Badge variant="secondary" className="mt-1 text-[10px] font-medium">{drName(author.display_name)}</Badge>
    ) : null;
  };
  const dispenseChip = (rx: Prescription) => <RxDispenseChip entry={dispenseSummary?.[rx.id]} className="mt-1 mr-1" />;

  return (
    <>
      <DateFilter
        selectedDate={selectedDate}
        dateFilterActive={dateFilterActive}
        calendarOpen={calendarOpen}
        onCalendarOpenChange={setCalendarOpen}
        onDateChange={(date) => { onSelectedDateChange(date); onDateFilterActiveChange(true); setCalendarOpen(false); }}
        onClear={() => onDateFilterActiveChange(false)}
        activeLabel="Showing prescriptions"
        inactiveLabel="Showing all prescriptions"
      />

      {isMulti ? (
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative max-w-md flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input className="pl-9 h-10" placeholder="Search by patient or diagnosis..." value={search} onChange={(e) => onSearchChange(e.target.value)} />
          </div>
          <PractitionerSelect allowAll value={doctorFilter} onChange={onDoctorFilterChange} aria-label="Filter by doctor" className="sm:w-56" />
        </div>
      ) : (
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input className="pl-9 h-10" placeholder="Search by patient or diagnosis..." value={search} onChange={(e) => onSearchChange(e.target.value)} />
        </div>
      )}

      {prescriptions.length > 0 && (
        <div className="flex items-center justify-between gap-3">
          <div className="text-xs text-muted-foreground">
            {selectedIds.size > 0 ? (
              <span>{selectedIds.size} of {prescriptions.length} selected on this page</span>
            ) : (
              <span>{prescriptions.length} prescription{prescriptions.length === 1 ? "" : "s"} on this page</span>
            )}
          </div>
        </div>
      )}

      {prescriptions.length === 0 ? (
        <Card className="border-border/60 shadow-none">
          <CardContent className="py-16 text-center">
            <FileText className="h-12 w-12 text-ai-purple/20 mx-auto mb-3" />
            <p className="text-muted-foreground font-medium">No prescriptions yet</p>
            <p className="text-xs text-muted-foreground/60 mt-1">Add your first prescription record</p>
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
                    {!isStaff && (
                      <th className="pl-4 pr-2 py-3 w-10">
                        <Checkbox
                          checked={selectedIds.size === 0 ? false : allOnPageSelected ? true : "indeterminate"}
                          onCheckedChange={onSelectAllOnPage}
                          aria-label="Select all prescriptions on this page"
                          className="h-5 w-5 rounded"
                        />
                      </th>
                    )}
                    <th className="px-4 py-3">Patient</th>
                    <th className="px-4 py-3 hidden md:table-cell">Diagnosis</th>
                    <th className="px-4 py-3 hidden lg:table-cell">Medicines</th>
                    <th className="px-4 py-3 whitespace-nowrap">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {prescriptions.map((rx) => {
                    const isSelected = selectedIds.has(rx.id);
                    return (
                      <tr
                        key={rx.id}
                        {...clickableRowProps(() => onOpen(rx), `View prescription for ${rx.patient_name}`)}
                        className={`border-b border-border/60 last:border-0 transition-colors ${CLICKABLE_ROW_CLASSES} ${
                          isSelected ? "bg-royal/5" : ""
                        }`}
                      >
                        {!isStaff && (
                          <td className="pl-4 pr-2 py-3 w-10" onClick={stopRowClick}>
                            <Checkbox
                              checked={isSelected}
                              onCheckedChange={() => onToggleSelected(rx.id)}
                              aria-label={`Select prescription for ${rx.patient_name}`}
                              className="h-5 w-5 rounded"
                            />
                          </td>
                        )}
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-full bg-ai-purple/10 flex items-center justify-center text-sm font-bold text-ai-purple flex-shrink-0">
                              {rx.patient_name?.charAt(0)?.toUpperCase() || "P"}
                            </div>
                            <div className="min-w-0">
                              <span className="font-semibold text-foreground truncate block">
                                {rx.patient_name}
                              </span>
                              <div className="text-xs text-muted-foreground md:hidden truncate">
                                {rx.diagnosis || "—"}
                              </div>
                              {authorBadge(rx)}{dispenseChip(rx)}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground hidden md:table-cell max-w-[220px]">
                          <div className="flex items-center gap-1.5">
                            <Stethoscope className="h-3.5 w-3.5 text-royal flex-shrink-0" />
                            <span className="truncate">{rx.diagnosis || "—"}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground hidden lg:table-cell max-w-[280px]">
                          <div className="flex items-start gap-1.5">
                            <Pill className="h-3.5 w-3.5 text-teal flex-shrink-0 mt-0.5" />
                            <MedicineSummaryLine rx={rx} />
                          </div>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">{rx.date}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Cards — mobile */}
          <div className="md:hidden space-y-2">
            {prescriptions.map((rx) => {
              const isSelected = selectedIds.has(rx.id);
              return (
                <Card
                  key={rx.id}
                  {...clickableRowProps(() => onOpen(rx), `View prescription for ${rx.patient_name}`)}
                  className={`border-border/60 shadow-none transition-colors ${CLICKABLE_ROW_CLASSES} ${isSelected ? "bg-royal/5 border-royal/30" : ""}`}
                >
                  <CardContent className="p-4 flex items-start gap-3">
                    {!isStaff && (
                      <div className="pt-1" onClick={stopRowClick}>
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={() => onToggleSelected(rx.id)}
                          aria-label={`Select prescription for ${rx.patient_name}`}
                          className="h-5 w-5 rounded"
                        />
                      </div>
                    )}
                    <div className="w-9 h-9 rounded-full bg-ai-purple/10 flex items-center justify-center text-sm font-bold text-ai-purple flex-shrink-0">
                      {rx.patient_name?.charAt(0)?.toUpperCase() || "P"}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-foreground truncate block">
                          {rx.patient_name}
                        </span>
                        <span className="text-xs text-muted-foreground flex-shrink-0">{rx.date}</span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-1">
                        <Stethoscope className="h-3.5 w-3.5 text-royal flex-shrink-0" />
                        <span className="truncate">{rx.diagnosis || "—"}</span>
                      </div>
                      <div className="flex items-start gap-1.5 text-xs text-muted-foreground mt-1">
                        <Pill className="h-3.5 w-3.5 text-teal flex-shrink-0 mt-0.5" />
                        <MedicineSummaryLine rx={rx} />
                      </div>
                      {authorBadge(rx)}{dispenseChip(rx)}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
          <PaginationBar page={page} totalCount={totalCount} onPageChange={onPageChange} />
        </>
      )}
    </>
  );
};

export default PrescriptionList;

type BulkProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  count: number;
  confirmText: string;
  onConfirmTextChange: (value: string) => void;
  onConfirm: () => void;
};

/** Confirmation for deleting the selected prescriptions (typing the count is required from 10 up). */
export const BulkDeleteDialog = ({ open, onOpenChange, count, confirmText, onConfirmTextChange, onConfirm }: BulkProps) => (
      <AlertDialog
        open={open}
        onOpenChange={onOpenChange}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {count} prescription{count === 1 ? "" : "s"}?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. These prescription records will be permanently removed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {count >= 10 && (
            <div className="space-y-1.5">
              <Label className="text-xs">
                To confirm, type <span className="font-mono font-semibold">{count}</span> below:
              </Label>
              <Input
                value={confirmText}
                onChange={(e) => onConfirmTextChange(e.target.value)}
                placeholder={String(count)}
                className="h-10"
                autoFocus
              />
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={count >= 10 && confirmText.trim() !== String(count)}
              className="bg-destructive hover:bg-destructive/90 text-destructive-foreground disabled:opacity-50"
              onClick={(e) => { e.preventDefault(); onConfirm(); }}
            >
              Delete {count}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
);
