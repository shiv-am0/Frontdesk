/**
 * Admin pages render on the server, where the machine's timezone is unknown.
 * Learners are in India, so times are shown in IST, labelled as such, and the
 * same on every server and browser (no hydration mismatch).
 */
const IST = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** "24 Dec 2026, 15:30 IST" */
export function formatAdminTime(iso: string): string {
  return `${IST.format(new Date(iso))} IST`;
}

/** "0 (fresher)", "1 year", "2.5 years" */
export function formatYears(years: number): string {
  if (years === 0) return "0 (fresher)";
  return years === 1 ? "1 year" : `${years} years`;
}
