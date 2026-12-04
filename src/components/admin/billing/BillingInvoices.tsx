import { memo } from "react";
import { format } from "date-fns";
import { FileText, Eye, Download } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import PaginationBar from "@/components/shared/PaginationBar";
import { paymentMethodLabel } from "@/lib/paymentDetails";
import type { Invoice } from "@/lib/billing/types";

interface Props {
  invoiceTotal: number;
  invoicePageRows: Invoice[];
  doctorScoped: boolean; // a single doctor (or "unattributed") is selected
  invoicePage: number;
  onPageChange: (page: number) => void;
  doctorName: (pid: string | null | undefined) => string | null;
  onView: (inv: Invoice) => void;
  onDownload: (inv: Invoice) => void;
}

const BillingInvoices = ({
  invoiceTotal, invoicePageRows, doctorScoped, invoicePage, onPageChange, doctorName, onView, onDownload,
}: Props) => {
  if (invoiceTotal === 0) {
    return (
      <Card className="border-border/60 shadow-none">
        <CardContent className="py-16 text-center">
          <FileText className="h-12 w-12 text-royal/20 mx-auto mb-3" />
          <p className="text-muted-foreground font-medium">{doctorScoped ? "No invoices for this doctor yet" : "No invoices yet"}</p>
          <p className="text-xs text-muted-foreground/60 mt-1">
            Invoices auto-generate when an appointment's payment is marked as Paid.
          </p>
        </CardContent>
      </Card>
    );
  }
  return (
    <div className="space-y-2">
      {invoicePageRows.map((inv) => (
        <Card key={inv.id} className="border-border/60 shadow-none hover:shadow-sm transition-shadow">
          <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-lg bg-royal/10 flex items-center justify-center text-royal flex-shrink-0">
                <FileText className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="font-medium text-foreground text-sm truncate">{inv.invoice_number}</div>
                <div className="text-xs text-muted-foreground truncate">
                  {inv.patient_name} · {inv.service_name} · {format(new Date(inv.created_at), "d MMM yyyy")}
                  {doctorName(inv.practitioner_id) ? ` · ${doctorName(inv.practitioner_id)}` : ""}
                  {inv.payment_method ? ` · ${paymentMethodLabel(inv.payment_method)}${inv.payment_reference ? ` ${inv.payment_reference}` : ""}` : ""}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <Badge
                variant="outline"
                className={`text-[10px] capitalize ${
                  inv.status === "refunded" ? "bg-destructive/10 text-destructive" : "bg-success/10 text-success"
                }`}
              >
                {inv.status}
              </Badge>
              <span className="font-heading font-bold text-foreground">₹{Number(inv.total_amount).toLocaleString("en-IN")}</span>
              <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => onView(inv)}>
                <Eye className="h-3.5 w-3.5 mr-1" /> View
              </Button>
              <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => onDownload(inv)}>
                <Download className="h-3.5 w-3.5 mr-1" /> PDF
              </Button>
            </div>
          </CardContent>
        </Card>
      ))}
      <PaginationBar page={invoicePage} totalCount={invoiceTotal} onPageChange={onPageChange} />
    </div>
  );
};

export default memo(BillingInvoices);
