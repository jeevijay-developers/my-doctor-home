import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

type SettingRow = { key: string; value: unknown };

const toSettingsMap = (rows: SettingRow[] | null | undefined) =>
  Object.fromEntries((rows ?? []).map((r) => [r.key, r.value])) as Record<string, unknown>;

const CACHE_TTL_MS = 60_000;
let cachedSettings: { value: Record<string, unknown>; expiresAt: number } | null = null;
let inFlightSettingsPromise: Promise<Record<string, unknown> | null> | null = null;

// ONE realtime channel for every caller (AdminLayout, PlanEndedWall, usePlanPrices...). Opened by
// the first subscriber, removed with the last. Every caller reads all keys (plan prices, banner,
// flags), so the query stays select("*"); the table is tiny and the result is cached for 60 s.
const settingsListeners = new Set<(mapped: Record<string, unknown>) => void>();
let settingsChannel: ReturnType<NonNullable<typeof supabase>["channel"]> | null = null;

function subscribeToSettingsChanges(listener: (mapped: Record<string, unknown>) => void): () => void {
  settingsListeners.add(listener);
  if (!settingsChannel) {
    try {
      // `supabase` may be partially mocked in tests, so every call is guarded.
      const ch = supabase?.channel?.("platform_settings_shared");
      if (ch && typeof ch.on === "function") {
        ch.on("postgres_changes", { event: "*", schema: "public", table: "platform_settings" }, () => {
          try {
            supabase?.from?.("platform_settings")?.select?.("*")?.then?.(({ data }) => {
              const mapped = toSettingsMap(data);
              cachedSettings = { value: mapped, expiresAt: Date.now() + CACHE_TTL_MS };
              settingsListeners.forEach((l) => l(mapped));
            });
          } catch {
            // Ignore refresh failures; the next realtime event will retry.
          }
        }).subscribe?.();
        settingsChannel = ch;
      }
    } catch {
      // Realtime unavailable (e.g. mocked client); reads still work.
    }
  }
  return () => {
    settingsListeners.delete(listener);
    if (settingsListeners.size === 0 && settingsChannel) {
      const ch = settingsChannel;
      settingsChannel = null;
      try {
        supabase?.removeChannel?.(ch);
      } catch {
        // Channel already torn down.
      }
    }
  };
}

export function usePlatformSettings() {
  const [settings, setSettings] = useState<Record<string, unknown>>(() =>
    cachedSettings && cachedSettings.expiresAt > Date.now() ? cachedSettings.value : {}
  );
  const [loading, setLoading] = useState<boolean>(
    () => !(cachedSettings && cachedSettings.expiresAt > Date.now())
  );

  useEffect(() => {
    let mounted = true;

    if (cachedSettings && cachedSettings.expiresAt > Date.now()) {
      setSettings(cachedSettings.value);
      setLoading(false);
    } else {
      // `supabase` may be partially mocked in tests, so every call is guarded.
      if (!inFlightSettingsPromise) {
        try {
          const query = supabase?.from?.("platform_settings")?.select?.("*");
          if (query && typeof query.then === "function") {
            inFlightSettingsPromise = Promise.resolve(query)
              .then(({ data }) => {
                const mapped = toSettingsMap(data);
                cachedSettings = { value: mapped, expiresAt: Date.now() + CACHE_TTL_MS };
                return mapped;
              })
              .catch(() => null)
              .finally(() => {
                inFlightSettingsPromise = null;
              });
          }
        } catch {
          inFlightSettingsPromise = null;
        }
      }

      if (inFlightSettingsPromise) {
        inFlightSettingsPromise.then((mapped) => {
          if (!mounted) return;
          if (mapped) setSettings(mapped);
          setLoading(false);
        });
      } else {
        setLoading(false);
      }
    }

    const unsubscribe = subscribeToSettingsChanges((mapped) => {
      if (mounted) setSettings(mapped);
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  return { settings, loading };
}
