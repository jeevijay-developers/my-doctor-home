import { AlertTriangle, Phone } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { recallReasonLabel, type RecallContext } from "@/lib/pharmacy/procurement";
import { fmtDate, fmtQty } from "../inventory/inventoryFormat";

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

const RecallContextCard = ({ ctx }: { ctx: RecallContext }) => (
  <div className="space-y-3">
    {ctx.previous_recalls.length > 0 && (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>This batch was recalled before</AlertTitle>
        <AlertDescription>
          {ctx.previous_recalls.map((p) => (
            <div key={p.id}>{fmtDate(p.created_at)}: {recallReasonLabel(p.reason_code)}</div>
          ))}
        </AlertDescription>
      </Alert>
    )}
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border p-3 text-sm">
      <dt className="text-muted-foreground">Medicine</dt>
      <dd className="font-medium">{ctx.item_name}{ctx.strength ? ` ${ctx.strength}` : ""}</dd>
      <dt className="text-muted-foreground">Batch</dt><dd>{ctx.batch_number}</dd>
      <dt className="text-muted-foreground">Expiry</dt><dd>{fmtDate(ctx.expiry_date)}</dd>
      <dt className="text-muted-foreground">Stock that will be set to zero</dt><dd className="font-medium">{fmtQty(ctx.stock_qty)}</dd>
      <dt className="text-muted-foreground">Quantity sold</dt><dd>{fmtQty(ctx.sold_qty)}</dd>
      <dt className="text-muted-foreground">Received from</dt>
      <dd>
        {ctx.suppliers.length === 0 ? "No supplier on record" : ctx.suppliers.map((s, i) => (
          <div key={`${s.name}-${i}`}>
            {s.name}, received {fmtDate(s.received_date)}
            {s.phone && (
              <> <a className="inline-flex items-center gap-1 text-primary underline" href={telHref(s.phone)}><Phone className="h-3 w-3" />Call supplier {s.phone}</a></>
            )}
          </div>
        ))}
      </dd>
    </dl>
  </div>
);

export default RecallContextCard;
