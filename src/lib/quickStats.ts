import {
  Users,
  Award,
  ThumbsUp,
  Headset,
  Heart,
  Activity,
  Star,
  ShieldCheck,
  Clock,
  Stethoscope,
  Building,
  Smile,
  Zap,
  CheckCircle,
  LucideIcon,
} from "lucide-react";
import { STARTER_STATS, PLATFORM_DEFAULT_CLAIMS } from "./doctorSite/doctorFacts";

export type QuickStatItem = {
  id: string;
  label: string;
  value: string;
  icon: string;
  active: boolean;
};

export const AVAILABLE_STAT_ICONS: { value: string; label: string; icon: LucideIcon }[] = [
  { value: "Users", label: "Users / Patients", icon: Users },
  { value: "Award", label: "Award / Experience", icon: Award },
  { value: "ThumbsUp", label: "Thumbs Up / Rating", icon: ThumbsUp },
  { value: "Headset", label: "Headset / Support", icon: Headset },
  { value: "Heart", label: "Heart / Care", icon: Heart },
  { value: "Activity", label: "Activity / Health", icon: Activity },
  { value: "Star", label: "Star / Review", icon: Star },
  { value: "ShieldCheck", label: "Shield / Guarantee", icon: ShieldCheck },
  { value: "Clock", label: "Clock / Timing", icon: Clock },
  { value: "Stethoscope", label: "Stethoscope / Doctor", icon: Stethoscope },
  { value: "Building", label: "Building / Clinic", icon: Building },
  { value: "Smile", label: "Smile / Satisfaction", icon: Smile },
  { value: "Zap", label: "Zap / Fast Care", icon: Zap },
  { value: "CheckCircle", label: "Check Circle / Verified", icon: CheckCircle },
];

export const ICON_MAP: Record<string, LucideIcon> = Object.fromEntries(
  AVAILABLE_STAT_ICONS.map((i) => [i.value, i.icon])
);

export const DEFAULT_QUICK_STATS: QuickStatItem[] = [
  { id: "patients", label: "Patients Treated", value: "5,000+", icon: "Users", active: true },
  { id: "experience", label: "Years Experience", value: "", icon: "Award", active: true },
  // Both show a starter value (see STARTER_STATS) until the doctor types their own.
  { id: "success", label: "Success Rate", value: "", icon: "ThumbsUp", active: true },
  { id: "booking", label: "Online Booking", value: "", icon: "Headset", active: true },
];

export function getStatIconComponent(iconName: string): LucideIcon {
  return ICON_MAP[iconName] || Users;
}

export function resolveStatValue(stat: QuickStatItem, profile?: any): string {
  if (stat.value && stat.value.trim() !== "") {
    return stat.value.trim();
  }
  if (stat.id === "experience") {
    const exp = profile?.experience_years ?? 0;
    return `${exp}+`;
  }
  if (stat.id && STARTER_STATS[stat.id]) return STARTER_STATS[stat.id].value;
  return "";
}

export const MAX_QUICK_STATS = 6;
export const QUICK_STAT_LABEL_MAX = 30;
export const QUICK_STAT_VALUE_MAX = 20;

/** Why a stat does or does not appear on the public site (mirrors `customClaims` and the experience fact). */
export function quickStatVisibility(
  stat: QuickStatItem,
  opts: { sectionOn: boolean; experienceYears?: number | null },
): { shown: boolean; reason: string } {
  if (!opts.sectionOn) return { shown: false, reason: "Hidden: Quick Stats is switched off" };
  if (stat.active === false) return { shown: false, reason: "Hidden: switched off" };
  if (stat.id === "experience") {
    const years = Number(opts.experienceYears);
    return years > 0
      ? { shown: true, reason: `Shown as "${years} yrs" Experience, from your Profile` }
      : { shown: false, reason: "Hidden: add your years of experience in Profile" };
  }
  const value = (stat.value ?? "").trim();
  const starter = stat.id ? STARTER_STATS[stat.id] : undefined;
  if (starter) {
    if (value) return { shown: true, reason: "Shown on your website" };
    return stat.id === "success"
      ? { shown: true, reason: `Shown as "${starter.value}" Success Rate: a starter value. Replace it with your own real figure.` }
      : { shown: true, reason: `Shown as "${starter.value}" ${starter.label}. Type to change it.` };
  }
  if (!value) return { shown: false, reason: "Hidden: add a value" };
  if (PLATFORM_DEFAULT_CLAIMS.has(value.toLowerCase())) return { shown: false, reason: "Hidden: this is placeholder text, type your own number" };
  return { shown: true, reason: "Shown on your website" };
}
