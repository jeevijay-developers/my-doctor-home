import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "./useProfile";

export interface GettingStartedStep {
  label: string;
  done: boolean;
  href: string;
}

export interface GettingStarted {
  checklist: GettingStartedStep[];
  completedSteps: number;
  ready: boolean;
}

export function useGettingStarted(): GettingStarted {
  const { profile } = useProfile();
  const [servicesCount, setServicesCount] = useState(0);
  const [blogCount, setBlogCount] = useState(0);
  // Stays true when the lookup fails, as the item was before it was real.
  const [hoursSet, setHoursSet] = useState(true);
  const [ready, setReady] = useState(false);
  const profileId = profile?.id;

  useEffect(() => {
    if (!profileId) return;
    const id = profileId;
    let cancelled = false;
    Promise.all([
      supabase.from("services").select("id", { count: "exact", head: true }).eq("doctor_id", id).eq("active", true),
      supabase.from("blog_posts").select("id", { count: "exact", head: true }).eq("doctor_id", id).eq("is_published", true),
      supabase.from("working_hours").select("id", { count: "exact", head: true }).eq("doctor_id", id),
    ]).then(([svcRes, blogRes, hoursRes]) => {
      if (cancelled) return;
      setServicesCount(svcRes.count || 0);
      setBlogCount(blogRes.count || 0);
      if (!hoursRes.error && hoursRes.count !== null) setHoursSet(hoursRes.count > 0);
    }).catch(() => {
      // counts stay at 0; the checklist still renders
    }).finally(() => {
      if (!cancelled) setReady(true);
    });
    return () => { cancelled = true; };
  }, [profileId]);

  const checklist: GettingStartedStep[] = [
    { label: "Complete your profile", done: !!profile?.full_name && !!profile?.specialization, href: "/admin/settings" },
    { label: "Add your services", done: servicesCount > 0, href: "/admin/my-website" },
    { label: "Set working hours", done: hoursSet, href: "/admin/my-website" },
    { label: "Publish your website", done: !!profile?.onboarding_completed, href: "/admin/my-website" },
    { label: "Write your first blog", done: blogCount > 0, href: "/admin/my-website/blog" },
  ];
  const completedSteps = checklist.filter((c) => c.done).length;

  return { checklist, completedSteps, ready };
}
