// Watches platform_settings.maintenance_mode for MaintenanceGate. It lives in its own module so the
// database client is only downloaded AFTER the page has painted, instead of blocking every route's first
// load (the gate used to import the client statically through usePlatformSettings).
import { supabase } from "@/integrations/supabase/client";

type SettingRow = { key: string; value: unknown };

const isOn = (rows: SettingRow[] | null | undefined) => (rows ?? []).some((r) => r.key === "maintenance_mode" && r.value === true);

/**
 * Reports whether maintenance mode is on now and on every later change. Any failure reports nothing, so
 * the site keeps working (fail open). Returns an unsubscribe function.
 */
export function watchMaintenance(onChange: (maintenance: boolean) => void): () => void {
  let active = true;
  const read = () => {
    try {
      const query = supabase?.from?.("platform_settings")?.select?.("*");
      if (query && typeof query.then === "function") {
        Promise.resolve(query)
          .then(({ data }) => {
            if (active) onChange(isOn(data as SettingRow[] | null));
          })
          .catch(() => undefined);
      }
    } catch {
      // Client unavailable: leave the site open.
    }
  };
  read();

  try {
    const channel = supabase?.channel?.(`maintenance_${Math.random().toString(36).slice(2)}`);
    if (channel && typeof channel.on === "function") {
      channel.on("postgres_changes", { event: "*", schema: "public", table: "platform_settings" }, read).subscribe?.();
      return () => {
        active = false;
        try {
          supabase?.removeChannel?.(channel);
        } catch {
          // Channel already torn down.
        }
      };
    }
  } catch {
    // Realtime unavailable; the initial read is enough.
  }
  return () => {
    active = false;
  };
}
