import { paymentMethodLabel } from "@/lib/paymentDetails";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

export type Appointment = {
  id: string; patient_name: string; patient_phone: string; patient_age: number | null;
  patient_gender: string | null; patient_email: string | null; service_name: string; appointment_type: string;
  date: string; time_slot: string | null; status: string; payment_status: string;
  amount: number; token_number: string | null; chief_complaint: string | null; notes: string | null;
  reschedule_count?: number | null;
  queue_number?: number | null;
  payment_method?: string | null;
  payment_gateway?: string | null;
  payment_reference?: string | null;
  patient_weight?: number | null;
  zoom_meeting_id?: string | null;
  zoom_join_url?: string | null;
  practitioner_id?: string | null;
};

export const paymentLabel = (a: { payment_status: string; payment_method?: string | null; payment_gateway?: string | null }) => {
  switch (a.payment_status) {
    case "paid": return a.payment_method || a.payment_gateway ? `Paid · ${paymentMethodLabel(a.payment_method, a.payment_gateway)}` : "Paid";
    case "pay_at_clinic": return "Due at clinic";
    case "refunded": return "Refunded";
    default: return "Unpaid";
  }
};

export const statusConfig: Record<string, { bg: string; dot: string; label: string }> = {
  pending: { bg: "bg-warning/10 text-warning border-l-warning", dot: "bg-warning", label: "Pending" },
  completed: { bg: "bg-royal/10 text-royal border-l-royal", dot: "bg-royal", label: "Completed" },
  cancelled: { bg: "bg-destructive/10 text-destructive border-l-destructive", dot: "bg-destructive", label: "Cancelled" },
  no_show: { bg: "bg-muted text-muted-foreground border-l-muted-foreground", dot: "bg-muted-foreground", label: "No Show" },
};

// Every status can be corrected to any other status (no permanent lock) — a
// doctor can fix a mis-click (e.g. Completed when it should've been No Show)
// at any time. Statuses below are "final" only in the sense that leaving one
// asks for confirmation first, since Completed already has an invoice/revenue
// entry generated for it (see ensureInvoiceForAppointment). Decision: status
// correction only ever updates the appointment row itself — an invoice already
// generated at completion time is intentionally left untouched (historical
// fact), matching how invoices already survive appointment deletion.
export const FINAL_STATUSES = new Set(["completed", "no_show", "cancelled"]);
export const STATUS_ACTIONS: Record<string, { label: string; tone: string; requiresCancelPermission?: boolean }> = {
  pending: { label: "Reopen as Pending", tone: "bg-warning text-warning-foreground hover:bg-warning/90" },
  completed: { label: "Complete", tone: "bg-royal text-white hover:bg-royal/90" },
  no_show: { label: "No Show", tone: "bg-muted-foreground text-white hover:bg-muted-foreground/90" },
  cancelled: { label: "Cancel", tone: "bg-destructive text-white hover:bg-destructive/90", requiresCancelPermission: true },
};

// Shared by the row/card kebab menus and the detail panel so the entry points never
// diverge: every other valid status, filtered to what this user is allowed to do.
export const statusOptionsFor = (currentStatus: string, canEdit: boolean, canCancel: boolean) =>
  Object.keys(STATUS_ACTIONS)
    .filter((s) => s !== currentStatus)
    .filter((s) => (STATUS_ACTIONS[s].requiresCancelPermission ? (canEdit || canCancel) : canEdit))
    .map((s) => ({ next: s, ...STATUS_ACTIONS[s] }));

// Same rule the detail panel used to gate its own Reschedule button.
export const canRescheduleAppointment = (status: string, canEdit: boolean) =>
  status !== "completed" && status !== "cancelled" && canEdit;

export const syncZoom = async (appointmentId: string, action: "update" | "delete") => {
  try {
    const { error } = await supabase.functions.invoke("create-zoom-meeting", {
      body: { appointment_id: appointmentId, action },
    });
    if (error) toast.warning("The Zoom meeting could not be updated. Please check it in Zoom.");
  } catch (e) {
    console.warn(`Zoom ${action} sync failed`, e);
  }
};
