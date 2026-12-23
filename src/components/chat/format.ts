import type { ContactSummary } from "@/lib/chat/contracts";

/** "+919800000001" -> "+91 98000 00001"; other numbers are shown as stored. */
export function formatPhone(phone: string): string {
  const indian = /^\+91(\d{5})(\d{5})$/.exec(phone);
  return indian ? `+91 ${indian[1]} ${indian[2]}` : phone;
}

/** Name if the bot has learned it, otherwise the phone number. */
export function contactTitle(contact: ContactSummary): string {
  return contact.fullName ?? formatPhone(contact.phone);
}

/** "Aarav Sharma" -> "AS"; no name yet -> "#". */
export function contactInitials(contact: ContactSummary): string {
  if (!contact.fullName) return "#";
  const parts = contact.fullName.trim().split(/\s+/);
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

/** Time for today's messages ("14:05"), short date for older ones ("21 Dec"). */
export function formatTimestamp(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay
    ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString([], { day: "numeric", month: "short" });
}
