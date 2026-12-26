// The one place the client logs smart-prescribing events (table erx_events, RPC log_erx_event).
import { supabase } from "@/integrations/supabase/client";

/** Same list as the erx_events_kind_check constraint. */
export const ERX_EVENT_KINDS = [
  "suggestion_shown", "suggestion_accepted", "suggestion_edited", "suggestion_rejected",
  "safety_alert", "safety_override",
  // Written by issue_prescription / amend_prescription only: log_erx_event refuses them from a client.
  "rx_issued", "rx_amended",
] as const;
export type ErxEventKind = (typeof ERX_EVENT_KINDS)[number];

// types.ts lags new RPCs, so the call is cast.
type UntypedRpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }> };

/** Fire and forget: never throws, never blocks the screen. A lost event is only a debug line. */
export function logErxEvent(kind: ErxEventKind, ref: Record<string, unknown> = {}): void {
  void (async () => {
    try {
      const { error } = await (supabase as unknown as UntypedRpc).rpc("log_erx_event", { _kind: kind, _ref: ref });
      if (error) console.debug("log_erx_event failed", kind, error.message);
    } catch (e) {
      console.debug("log_erx_event failed", kind, e);
    }
  })();
}
