import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LifeBuoy, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatIstDate } from "@/lib/istDate";
import {
  MR_CATEGORY_LABEL, MR_TICKET_CATEGORIES, STATUS_LABEL, mrTicketErrorMessage, validateMrTicket,
  type MrTicketErrors,
} from "@/lib/mrSupport";

interface MrTicket {
  id: string;
  subject: string;
  description: string | null;
  status: string;
  category: string | null;
  reply: string | null;
  replied_at: string | null;
  created_at: string;
}

const KEY = ["mr-tickets"] as const;

// The MR's own tickets. RLS lets an MR read only rows with mr_id = their own id; new tickets are created through
// submit_mr_ticket (validated, rate limited). One reply per ticket, the same as the doctor Support page.
const MrSupport = () => {
  const queryClient = useQueryClient();
  const [formOpen, setFormOpen] = useState(false);
  const [selected, setSelected] = useState<MrTicket | null>(null);
  const [category, setCategory] = useState("other");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<MrTicketErrors>({});
  const [busy, setBusy] = useState(false);

  const { data: tickets, isLoading, error, refetch } = useQuery({
    queryKey: KEY,
    queryFn: async (): Promise<MrTicket[]> => {
      const { data, error: err } = await (supabase.from("support_tickets" as any) as any)
        .select("id, subject, description, status, category, reply, replied_at, created_at")
        .not("mr_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(200);
      if (err) throw err;
      return (data ?? []) as MrTicket[];
    },
  });

  const submit = async () => {
    if (busy) return;
    const found = validateMrTicket({ category, subject, message });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    const { error: err } = await supabase.rpc("submit_mr_ticket" as any, {
      _category: category,
      _subject: subject.trim(),
      _message: message.trim(),
    });
    setBusy(false);
    if (err) {
      toast.error(mrTicketErrorMessage(err.message));
      return;
    }
    toast.success("Request sent. Our team will get back to you soon.");
    setCategory("other");
    setSubject("");
    setMessage("");
    setFormOpen(false);
    await queryClient.invalidateQueries({ queryKey: KEY });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="flex items-center gap-2 font-heading text-2xl font-bold text-[#0D1B6E] dark:text-foreground">
            <LifeBuoy className="h-6 w-6 text-[#1565C0] dark:text-royal" aria-hidden="true" /> Support
          </h1>
          <p className="mt-0.5 text-sm text-slate-600 dark:text-muted-foreground">Your support requests and Doctylia's replies.</p>
        </div>
        <Button onClick={() => setFormOpen(true)} className="gap-2 bg-[#1565C0] text-white hover:bg-[#1565C0]/90">
          <Plus className="h-4 w-4" aria-hidden="true" /> New Request
        </Button>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-royal" /></div>
      ) : error ? (
        <Card>
          <CardContent className="space-y-3 p-6 text-center">
            <p className="text-sm text-slate-600 dark:text-muted-foreground">We couldn't load your requests.</p>
            <Button variant="outline" onClick={() => refetch()}>Try again</Button>
          </CardContent>
        </Card>
      ) : !tickets || tickets.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 p-10 text-slate-600 dark:text-muted-foreground">
            <LifeBuoy className="h-8 w-8" aria-hidden="true" />
            <p className="text-sm">No requests yet.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {tickets.map((t) => (
            <Card
              key={t.id}
              role="button"
              tabIndex={0}
              onClick={() => setSelected(t)}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelected(t); } }}
              className="cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CardContent className="space-y-2 p-4">
                <div className="truncate font-medium text-foreground">{t.subject}</div>
                <div className="flex flex-wrap items-center gap-2">
                  {t.category && <Badge variant="outline" className="text-[10px]">{MR_CATEGORY_LABEL[t.category] ?? t.category}</Badge>}
                  <Badge className="text-[10px]">{STATUS_LABEL[t.status] ?? t.status}</Badge>
                  {t.reply && <span className="text-xs font-medium text-success"><span aria-hidden="true">● </span>Replied</span>}
                  <span className="text-xs text-slate-600 dark:text-muted-foreground">{formatIstDate(t.created_at)}</span>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* New request */}
      <Dialog open={formOpen} onOpenChange={(o) => { if (!busy) setFormOpen(o); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>New request</DialogTitle>
            <DialogDescription>Tell us what you need help with.</DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-4"
            onSubmit={(e) => { e.preventDefault(); void submit(); }}
          >
            <div>
              <Label htmlFor="mr-ticket-category">Category</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger id="mr-ticket-category"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MR_TICKET_CATEGORIES.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
                </SelectContent>
              </Select>
              {errors.category && <p className="mt-1 text-xs text-destructive">{errors.category}</p>}
            </div>
            <div>
              <Label htmlFor="mr-ticket-subject">Subject</Label>
              <Input
                id="mr-ticket-subject"
                value={subject}
                maxLength={120}
                onChange={(e) => setSubject(e.target.value)}
                aria-invalid={!!errors.subject}
              />
              {errors.subject && <p className="mt-1 text-xs text-destructive">{errors.subject}</p>}
            </div>
            <div>
              <Label htmlFor="mr-ticket-message">Message</Label>
              <Textarea
                id="mr-ticket-message"
                rows={5}
                value={message}
                maxLength={2000}
                onChange={(e) => setMessage(e.target.value)}
                aria-invalid={!!errors.message}
              />
              {errors.message && <p className="mt-1 text-xs text-destructive">{errors.message}</p>}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={() => setFormOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy} className="bg-[#1565C0] text-white hover:bg-[#1565C0]/90">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send request"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Ticket detail */}
      <Dialog open={!!selected} onOpenChange={(o) => { if (!o) setSelected(null); }}>
        <DialogContent className="max-w-lg">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle className="break-words pr-6">{selected.subject}</DialogTitle>
                <DialogDescription className="sr-only">Your request and the reply from Doctylia.</DialogDescription>
              </DialogHeader>
              <div className="flex flex-wrap items-center gap-2">
                {selected.category && <Badge variant="outline" className="text-xs">{MR_CATEGORY_LABEL[selected.category] ?? selected.category}</Badge>}
                <Badge className="text-xs">{STATUS_LABEL[selected.status] ?? selected.status}</Badge>
                <span className="text-xs text-slate-600 dark:text-muted-foreground">Sent {formatIstDate(selected.created_at)}</span>
              </div>
              <p className="whitespace-pre-wrap break-words text-sm text-foreground">{selected.description || "No message."}</p>
              {selected.reply ? (
                <div className="rounded-lg border border-success/30 bg-success/10 p-3">
                  <div className="mb-1 text-xs font-semibold text-success">Reply from Doctylia</div>
                  <p className="whitespace-pre-wrap break-words text-sm text-foreground">{selected.reply}</p>
                  {selected.replied_at && <p className="mt-1.5 text-[11px] text-slate-600 dark:text-muted-foreground">{formatIstDate(selected.replied_at)}</p>}
                </div>
              ) : (
                <p className="rounded-lg bg-slate-50 dark:bg-muted/40 p-3 text-sm text-slate-600 dark:text-muted-foreground">No reply yet. We'll respond here as soon as we can.</p>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default MrSupport;
