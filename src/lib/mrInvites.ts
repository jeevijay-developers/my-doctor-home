// Rules and helpers for the MR "invite a doctor" flow. The database (create_mr_invite / update_mr_invite)
// validates everything again; these only put the message under the right field first.

// The repo has no client-side site-URL constant, so the public signup link lives here, once.
export const DOCTYLIA_SIGNUP_URL = "https://doctylia.com/auth?mode=signup";

export interface InviteFormValues {
  doctorName: string;
  /** 10 digits, no country code */
  phone: string;
  specialty: string;
  state: string;
  city: string;
  clinicName: string;
  notes: string;
  consent: boolean;
}

export type InviteFormErrors = Partial<Record<keyof InviteFormValues, string>>;

export const emptyInviteForm = (): InviteFormValues => ({
  doctorName: "",
  phone: "",
  specialty: "",
  state: "",
  city: "",
  clinicName: "",
  notes: "",
  consent: false,
});

/** Keeps digits only and drops a leading 91 or 0, so a pasted "+91 98765 43210" becomes "9876543210". */
export function cleanPhoneInput(raw: string): string {
  let d = raw.replace(/\D/g, "");
  if (d.length > 10 && d.startsWith("91")) d = d.slice(2);
  else if (d.length > 10 && d.startsWith("0")) d = d.slice(1);
  return d.slice(0, 10);
}

export const isIndianMobile = (digits: string): boolean => /^[6-9]\d{9}$/.test(digits);

export function validateInviteForm(v: InviteFormValues): InviteFormErrors {
  const e: InviteFormErrors = {};
  const name = v.doctorName.trim();
  if (!name) e.doctorName = "Please enter the doctor's name.";
  else if (name.length < 2) e.doctorName = "Name must be at least 2 characters.";
  else if (name.length > 80) e.doctorName = "Name must be 80 characters or fewer.";

  if (!v.phone) e.phone = "Please enter the doctor's phone number.";
  else if (!isIndianMobile(v.phone)) e.phone = "Enter a valid 10-digit mobile number.";

  if (!v.specialty) e.specialty = "Please select a specialty.";
  if (!v.state) e.state = "Please select a state.";
  if (!v.city) e.city = "Please select a city.";
  if (v.clinicName.trim().length > 120) e.clinicName = "Clinic name must be 120 characters or fewer.";
  if (v.notes.trim().length > 500) e.notes = "Notes must be 500 characters or fewer.";
  if (!v.consent) e.consent = "Please confirm the doctor agreed to be contacted.";
  return e;
}

/** "Dr. Rahul" / "dr rahul" -> "Rahul". "Drake" is untouched. */
export const stripDoctorPrefix = (name: string): string => name.trim().replace(/^dr(\.\s*|\s+)/i, "").trim();

/**
 * Signup link that opens the Doctor form with the MR code and the number filled in.
 * phone: "91" + 10 digits, or the bare 10 digits. Both extras are only conveniences: the database decides attribution
 * and the OTP still verifies the number.
 */
export function buildSignupLink(phone: string, mrCode?: string | null): string {
  const digits = cleanPhoneInput(phone);
  let url = DOCTYLIA_SIGNUP_URL;
  if (mrCode) url += `&mr=${encodeURIComponent(mrCode)}`;
  if (isIndianMobile(digits)) url += `&phone=${digits}`;
  return url;
}

export function buildInviteMessage(doctorName: string, phone: string, mrCode?: string | null): string {
  return `Dr. ${stripDoctorPrefix(doctorName)}, try Doctylia free for 7 days: ${buildSignupLink(phone, mrCode)}`;
}

/** phone is the stored form: "91" + 10 digits. */
export function buildWhatsAppUrl(phone: string, message: string): string {
  const digits = phone.replace(/\D/g, "");
  const full = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${full}?text=${encodeURIComponent(message)}`;
}

export type InviteStatusFilter = "all" | "invited" | "expired";
export const INVITE_STATUS_FILTERS: { value: InviteStatusFilter; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "invited", label: "Invited" },
  { value: "expired", label: "Expired" },
];

export const DUPLICATE_INVITE_MESSAGE = "This doctor is already registered/invited.";

// Database field codes -> which form field they belong under.
export const INVITE_FIELD_CODES: Record<string, { field: keyof InviteFormValues; message: string }> = {
  INVALID_NAME: { field: "doctorName", message: "Please enter a valid name (2 to 80 characters)." },
  INVALID_PHONE: { field: "phone", message: "Enter a valid 10-digit mobile number." },
  INVALID_SPECIALTY: { field: "specialty", message: "Please select a specialty." },
  INVALID_STATE: { field: "state", message: "Please select a state." },
  INVALID_CITY: { field: "city", message: "Please select a city." },
  INVALID_CLINIC: { field: "clinicName", message: "Clinic name must be 120 characters or fewer." },
  INVALID_NOTES: { field: "notes", message: "Notes must be 500 characters or fewer." },
  CONSENT_REQUIRED: { field: "consent", message: "Please confirm the doctor agreed to be contacted." },
  ALREADY_REGISTERED_OR_INVITED: { field: "phone", message: DUPLICATE_INVITE_MESSAGE },
};

/** Finds a known database code inside an error message (Postgres puts the code in the message text). */
export function extractInviteCode(message: string | undefined | null): string {
  const text = message ?? "";
  const known = [
    ...Object.keys(INVITE_FIELD_CODES),
    "RATE_LIMITED", "EXPIRED", "NOT_EXPIRED", "NOT_FOUND", "ACCOUNT_NOT_ACTIVE", "NOT_AN_MR", "NOT_AUTHENTICATED",
  ];
  return known.find((c) => text.includes(c)) ?? "UNKNOWN";
}

export function inviteErrorToast(code: string): string {
  switch (code) {
    case "RATE_LIMITED": return "You're adding doctors too quickly. Please try again in a while.";
    case "EXPIRED": return "This invite has expired. Use Re-invite instead.";
    case "NOT_EXPIRED": return "This invite is still active.";
    case "NOT_FOUND": return "That invite no longer exists. Please refresh.";
    case "ACCOUNT_NOT_ACTIVE": return "Your account is not active, so invites can't be changed.";
    default: return "Something went wrong. Please try again.";
  }
}
