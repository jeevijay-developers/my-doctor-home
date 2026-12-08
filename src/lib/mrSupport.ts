// Contact Support for MRs. Rules mirror submit_mr_ticket() in the 20261209100000 migration (the database
// enforces them again): subject 3-120, message 5-2000, 5 tickets per hour and 20 per day.

export const MR_TICKET_CATEGORIES = [
  { value: "mr-referral", label: "Referral code / link" },
  { value: "mr-missing-doctor", label: "Doctor not showing in my list" },
  { value: "mr-commission", label: "Commission / payout" },
  { value: "mr-account", label: "Account / profile" },
  { value: "other", label: "Other" },
] as const;

export const MR_CATEGORY_LABEL: Record<string, string> = Object.fromEntries(
  MR_TICKET_CATEGORIES.map((c) => [c.value, c.label]),
);

export const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  in_progress: "In progress",
  resolved: "Resolved",
  closed: "Closed",
};

export interface MrTicketValues { category: string; subject: string; message: string }
export type MrTicketErrors = Partial<Record<keyof MrTicketValues, string>>;

export function validateMrTicket(v: MrTicketValues): MrTicketErrors {
  const errors: MrTicketErrors = {};
  if (!MR_TICKET_CATEGORIES.some((c) => c.value === v.category)) errors.category = "Please choose a category.";
  const subject = v.subject.trim();
  if (subject.length < 3) errors.subject = "Please enter a short subject (at least 3 characters).";
  else if (subject.length > 120) errors.subject = "Subject must be 120 characters or fewer.";
  const message = v.message.trim();
  if (message.length < 5) errors.message = "Please describe the problem (at least 5 characters).";
  else if (message.length > 2000) errors.message = "Message must be 2000 characters or fewer.";
  return errors;
}

/** Turns a database error message into something an MR can act on. */
export function mrTicketErrorMessage(message: string): string {
  if (message.includes("RATE_LIMIT_HOUR")) return "You've sent several requests in the last hour. Please try again later.";
  if (message.includes("RATE_LIMIT_DAY")) return "You've reached today's limit of 20 requests. Please try again tomorrow.";
  if (message.includes("ACCOUNT_NOT_ACTIVE")) return "Your account is not active, so a request can't be sent.";
  return "Couldn't send your request. Please try again.";
}
