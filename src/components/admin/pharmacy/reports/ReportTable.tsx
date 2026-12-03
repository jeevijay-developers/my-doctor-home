import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export interface Col<T> {
  header: string;
  cell: (row: T) => ReactNode;
  /** Right-align numbers. */
  num?: boolean;
  /** Content of the totals row for this column. */
  total?: ReactNode;
}

/** A real <table> on md+ and a stack of cards below, like the other pharmacy pages. The first column is the card title. */
function ReportTable<T>({ cols, rows, rowKey, caption }: { cols: Col<T>[]; rows: T[]; rowKey: (r: T, i: number) => string; caption: string }) {
  const hasTotals = cols.some((c) => c.total !== undefined);
  return (
    <>
      <Card className="hidden md:block">
        <Table>
          <caption className="sr-only">{caption}</caption>
          <TableHeader>
            <TableRow>{cols.map((c) => <TableHead key={c.header} className={c.num ? "text-right" : undefined}>{c.header}</TableHead>)}</TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={rowKey(r, i)}>
                {cols.map((c) => <TableCell key={c.header} className={c.num ? "text-right tabular-nums" : undefined}>{c.cell(r)}</TableCell>)}
              </TableRow>
            ))}
          </TableBody>
          {hasTotals && (
            <TableFooter>
              <TableRow>{cols.map((c, i) => <TableCell key={c.header} className={`font-semibold ${c.num ? "text-right tabular-nums" : ""}`}>{c.total ?? (i === 0 ? "Total" : "")}</TableCell>)}</TableRow>
            </TableFooter>
          )}
        </Table>
      </Card>
      <div className="md:hidden space-y-2">
        {rows.map((r, i) => (
          <Card key={rowKey(r, i)}>
            <CardContent className="p-3 space-y-1">
              <div className="font-medium">{cols[0].cell(r)}</div>
              {cols.slice(1).map((c) => (
                <div key={c.header} className="flex justify-between gap-3 text-sm">
                  <span className="text-muted-foreground">{c.header}</span>
                  <span className="tabular-nums text-right">{c.cell(r)}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        ))}
        {hasTotals && (
          <Card className="bg-muted/40">
            <CardContent className="p-3 space-y-1">
              <div className="font-semibold">Total</div>
              {cols.slice(1).filter((c) => c.total !== undefined).map((c) => (
                <div key={c.header} className="flex justify-between gap-3 text-sm font-semibold">
                  <span>{c.header}</span><span className="tabular-nums">{c.total}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}

export default ReportTable;
