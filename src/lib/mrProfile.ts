// Field rules for the MR profile form. The database (update_my_mr_profile) checks them again; these only
// give the user a message under the right field before anything is sent.
export const MR_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface MrProfileValues {
  fullName: string;
  email: string;
  state: string;
  city: string;
  company: string;
}

export type MrProfileErrors = Partial<Record<keyof MrProfileValues, string>>;

export function validateMrProfile(v: MrProfileValues): MrProfileErrors {
  const errors: MrProfileErrors = {};
  const name = v.fullName.trim();
  if (!name) errors.fullName = "Please enter your full name.";
  else if (name.length < 2) errors.fullName = "Name must be at least 2 characters.";
  else if (name.length > 80) errors.fullName = "Name must be 80 characters or fewer.";

  const email = v.email.trim();
  if (!email) errors.email = "Please enter your email address.";
  else if (email.length > 254 || !MR_EMAIL_RE.test(email)) errors.email = "Please enter a valid email address.";

  if (!v.state) errors.state = "Please select your state.";
  if (!v.city) errors.city = "Please select your city.";
  if (v.company.trim().length > 80) errors.company = "Company must be 80 characters or fewer.";
  return errors;
}

/** "919876543210" -> "+91 98765 43210"; anything else is shown as stored. */
export function formatMrPhone(phone: string | null | undefined): string {
  const raw = (phone ?? "").trim();
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  if (digits.length === 10) return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  return raw;
}

export type MrBadge = { label: "Active" | "Suspended"; tone: "active" | "suspended" };

/** Pending counts as Active (approval is no longer a business rule); suspended and rejected both read as Suspended. */
export function mrStatusBadge(status: string): MrBadge {
  return status === "approved" || status === "pending"
    ? { label: "Active", tone: "active" }
    : { label: "Suspended", tone: "suspended" };
}
