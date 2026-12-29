import { memo, type Dispatch, type SetStateAction } from "react";
import { format } from "date-fns";
import { CreditCard, Download, Loader2, ChevronLeft, ChevronRight, X } from "lucide-react";
import StatusBadge from "@/components/admin/StatusBadge";
import TestModeBadge from "@/components/shared/TestModeBadge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import DateFilter from "@/components/shared/DateFilter";
import PaginationBar from "@/components/shared/PaginationBar";
import { paymentMethodLabel } from "@/lib/paymentDetails";
import { PAYMENT_MODES, type TxRow } from "@/lib/billing/types";

const paymentColors: Record<string, { bg: string; text: string; label: string }> = {
  paid: { bg: "bg-success/10", text: "text-success", label: "Paid" },
  pending: { bg: "bg-warning/10", text: "text-warning", label: "Pending" },
  refunded: { bg: "bg-destructive/10", text: "text-destructive", label: "Refunded" },
  pay_at_clinic: { bg: "bg-royal/10", text: "text-royal", label: "Pay at Clinic" },
};

interface Props {
  filter: string;
  onFilterChange: (v: string) => void;
  modeFilter: string;
  onModeFilterChange: (v: string) => void;
  exporting: boolean;
  onExport: () => void;
  periodMode: "month" | "date";
  setPeriodMode: Dispatch<SetStateAction<"month" | "date">>;
  periodActive: boolean;
  selectedMonth: Date;
  selectedDate: Date;
  calendarOpen: boolean;
  setCalendarOpen: (open: boolean) => void;
  monthYearOptions: number[];
  canGoPrevMonth: boolean;
  canGoNextMonth: boolean;
  onJumpToYear: (year: number) => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onClearPeriod: () => void;
  onThisMonth: () => void;
  onDateChange: (date: Date) => void;
  totalCount: number;
  allTxCount: number;
  doctorScoped: boolean; // activeDoctor !== ALL_DOCTORS
  rows: TxRow[];
  page: number;
  onPageChange: (page: number) => void;
  isMulti: boolean;
  doctorName: (pid: string | null | undefined) => string | null;
}

const BillingTransactions = ({
  filter, onFilterChange, modeFilter, onModeFilterChange, exporting, onExport,
  periodMode, setPeriodMode, periodActive, selectedMonth, selectedDate, calendarOpen, setCalendarOpen,
  monthYearOptions, canGoPrevMonth, canGoNextMonth, onJumpToYear, onPrevMonth, onNextMonth,
  onClearPeriod, onThisMonth, onDateChange, totalCount, allTxCount, doctorScoped, rows, page, onPageChange,
  isMulti, doctorName,
}: Props) => (
  <div className="lg:col-span-2 min-w-0 space-y-4">
    <div className="flex items-center justify-between gap-2 flex-wrap">
      <h2 className="font-heading font-semibold text-lg text-foreground">Transactions</h2>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={filter} onValueChange={onFilterChange}>
          <SelectTrigger className="w-44 h-9"><SelectValue placeholder="Payment Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Payments</SelectItem>
            <SelectItem value="paid">Paid</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="refunded">Refunded</SelectItem>
            <SelectItem value="pay_at_clinic">Pay at Clinic</SelectItem>
          </SelectContent>
        </Select>
        <Select value={modeFilter} onValueChange={onModeFilterChange}>
          <SelectTrigger className="w-36 h-9" aria-label="Payment mode"><SelectValue placeholder="Payment Mode" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Modes</SelectItem>
            {PAYMENT_MODES.map((m) => <SelectItem key={m} value={m}>{paymentMethodLabel(m)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button size="sm" variant="outline" onClick={onExport} disabled={exporting} className="h-9">
          {exporting ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Download className="h-3.5 w-3.5 mr-1" />}
          {exporting ? "Exporting…" : "Export CSV"}
        </Button>
      </div>
    </div>

    <div className="flex flex-wrap items-center gap-2">
      <Card className="border-border/60 shadow-none">
        <CardContent className="p-2 flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-border p-0.5 bg-muted/40 shrink-0">
            <Button
              type="button" size="sm" variant={periodMode === "month" ? "default" : "ghost"}
              className="h-8 px-3 text-xs"
              onClick={() => setPeriodMode("month")}
            >
              Month
            </Button>
            <Button
              type="button" size="sm" variant={periodMode === "date" ? "default" : "ghost"}
              className="h-8 px-3 text-xs"
              onClick={() => setPeriodMode("date")}
            >
              Date
            </Button>
          </div>

          {periodMode === "month" && periodActive && (
            <Select value={String(selectedMonth.getFullYear())} onValueChange={(y) => onJumpToYear(Number(y))}>
              <SelectTrigger className="h-8 w-[80px] text-xs font-medium"><SelectValue /></SelectTrigger>
              <SelectContent>
                {monthYearOptions.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </CardContent>
      </Card>

      {periodMode === "month" ? (
        <Card className="border-border/60 shadow-none">
          <CardContent className="p-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {periodActive ? (
                <>
                  <Button
                    variant="outline" size="icon" className="h-9 w-9 shrink-0" aria-label="Previous month"
                    disabled={!canGoPrevMonth}
                    onClick={() => canGoPrevMonth && onPrevMonth()}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="text-sm font-semibold text-foreground whitespace-nowrap px-1 min-w-[6.5rem] text-center">
                    {format(selectedMonth, "MMMM yyyy")}
                  </span>
                  <Button
                    variant="outline" size="icon" className="h-9 w-9 shrink-0" aria-label="Next month"
                    disabled={!canGoNextMonth}
                    onClick={() => canGoNextMonth && onNextMonth()}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs text-royal" onClick={onClearPeriod}>
                    <X className="h-3 w-3" /> Clear
                  </Button>
                </>
              ) : (
                <>
                  <span className="text-xs text-muted-foreground px-1">Showing all transactions</span>
                  <Button variant="outline" size="sm" className="h-8 text-xs" onClick={onThisMonth}>
                    This Month
                  </Button>
                </>
              )}
            </div>
          </CardContent>
        </Card>
      ) : (
        <DateFilter
          selectedDate={selectedDate}
          dateFilterActive={periodActive}
          calendarOpen={calendarOpen}
          onCalendarOpenChange={setCalendarOpen}
          onDateChange={onDateChange}
          onClear={onClearPeriod}
          activeLabel="Showing"
          inactiveLabel="Showing all transactions"
        />
      )}
    </div>

    {totalCount === 0 ? (
      <Card className="border-border/60 shadow-none">
        <CardContent className="py-16 text-center">
          <CreditCard className="h-12 w-12 text-success/20 mx-auto mb-3" />
          <p className="text-muted-foreground font-medium">
            {allTxCount === 0
              ? (doctorScoped ? "No transactions for this doctor yet" : "No transactions yet")
              : "No transactions in this period"}
          </p>
        </CardContent>
      </Card>
    ) : (
      <>
        <div className="space-y-2">
          {rows.map((a) => {
            const pc = paymentColors[a.payment_status] || paymentColors.pending;
            const showCommissionBreakdown = a.payment_status === "paid" || a.payment_status === "refunded";
            const settlementBadgeClass =
              a.settlement_status === "settled"
                ? "bg-success/10 text-success border-success/20"
                : a.settlement_status === "pending_settlement"
                ? "bg-warning/10 text-warning border-warning/20"
                : a.settlement_status === "failed" || a.settlement_status === "refunded"
                ? "bg-destructive/10 text-destructive border-destructive/20"
                : "bg-royal/10 text-royal border-royal/20";
            return (
              <Card key={a.key} className="border-border/60 shadow-none hover:shadow-sm transition-shadow">
                <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-full bg-success/10 flex items-center justify-center text-sm font-bold text-success flex-shrink-0">
                      {a.patient_name?.charAt(0)?.toUpperCase() || "P"}
                    </div>
                    <div className="space-y-1">
                      <div className="font-medium text-foreground text-sm">{a.patient_name}</div>
                      <div className="text-xs text-muted-foreground">{a.service_name} · {a.date}{isMulti && doctorName(a.practitioner_id) ? ` · ${doctorName(a.practitioner_id)}` : ""}</div>
                      {showCommissionBreakdown ? (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground pt-0.5">
                          <span>Gross ₹{a.amount.toLocaleString("en-IN")}</span>
                          <span>·</span>
                          <span className={a.payment_status === "refunded" ? "text-destructive line-through" : "text-success font-semibold"}>
                            Net Credited ₹{a.net_amount.toLocaleString("en-IN")}
                            {a.payment_status === "refunded" && <span className="sr-only"> (Refunded)</span>}
                          </span>
                        </div>
                      ) : a.payment_status === "pay_at_clinic" ? (
                        <div className="text-[11px] text-muted-foreground pt-0.5">
                          Pay at Clinic · Net Credited ₹{a.net_amount.toLocaleString("en-IN")}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 sm:gap-3 flex-wrap flex-shrink-0">
                    <Badge variant="outline" className={`text-[10px] ${pc.bg} ${pc.text}`}>{pc.label}</Badge>
                    {a.payment_status === "paid" && (
                      <Badge variant="outline" className="text-[10px]" title={a.payment_reference ? `Ref: ${a.payment_reference}` : undefined}>
                        {paymentMethodLabel(a.payment_mode)}{a.payment_reference ? ` · ${a.payment_reference}` : ""}
                      </Badge>
                    )}
                    {/* Bank settlement only applies to online payments; counter payments are never settled online. */}
                    {a.payment_status === "paid" && a.payment_mode === "online" && (
                      <Badge variant="outline" className={`text-[10px] ${settlementBadgeClass}`}>
                        {a.settlement_label}
                      </Badge>
                    )}
                    <StatusBadge status={a.status} />
                    {a.is_mock && <TestModeBadge />}
                    <div className="text-right">
                      <span className="font-heading font-bold text-foreground">
                        ₹{(a.payment_status === "paid" ? a.net_amount : a.amount).toLocaleString("en-IN")}
                      </span>
                      {a.payment_status === "paid" && a.commission_amount > 0 && (
                        <div className="text-[10px] text-muted-foreground">
                          of ₹{a.amount.toLocaleString("en-IN")}
                        </div>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
        <PaginationBar page={page} totalCount={totalCount} onPageChange={onPageChange} />
      </>
    )}
  </div>
);

export default memo(BillingTransactions);
