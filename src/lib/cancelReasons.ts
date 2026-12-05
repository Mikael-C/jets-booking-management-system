/** Reasons a client declines a quote (Curator and desk pick one; kept for the records) */
export const DECLINE_REASONS = [
  "Price too high",
  "Found another operator",
  "Dates or plans changed",
  "Trip no longer needed",
  "Aircraft not suitable",
  "No answer from the client",
  "Other"
] as const;

/** Reasons a booked trip is cancelled (same list as the backend cancellation service) */
export const CANCEL_REASONS = [
  "Client changed plans",
  "Trip no longer needed",
  "Dates changed",
  "Found another option",
  "Price",
  "Health or emergency",
  "Weather or operational",
  "Aircraft or operator issue",
  "Payment not received",
  "Other"
] as const;
