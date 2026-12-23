/**
 * Phone numbers arrive in many shapes ("98000 00001", "+91-98000-00001",
 * "09800000001"). The database stores one shape: E.164 ("+919800000001").
 *
 * Numbers without a country code are treated as Indian mobiles, because that
 * is where the learners are. Any number with an explicit "+" or "00" country
 * code is accepted as international.
 */

const E164 = /^\+[1-9]\d{7,14}$/;
const INDIAN_MOBILE = /^[6-9]\d{9}$/; // 10 digits, starts with 6-9

/** Returns the E.164 form, or null when the input is not a usable phone number. */
export function normalizePhone(input: string): string | null {
  // Drop common separators people type: spaces, dashes, dots, brackets.
  const compact = input.trim().replace(/[\s\-.()]/g, "");
  if (!/^\+?\d+$/.test(compact)) return null;

  const candidate = toE164(compact);
  if (!candidate || !E164.test(candidate)) return null;

  // An explicit +91 number must still be a valid Indian mobile.
  if (candidate.startsWith("+91") && !INDIAN_MOBILE.test(candidate.slice(3))) return null;

  return candidate;
}

function toE164(compact: string): string | null {
  if (compact.startsWith("+")) return compact;
  if (compact.startsWith("00")) return `+${compact.slice(2)}`; // international dialing prefix
  if (INDIAN_MOBILE.test(compact)) return `+91${compact}`;
  if (compact.length === 11 && compact.startsWith("0") && INDIAN_MOBILE.test(compact.slice(1))) {
    return `+91${compact.slice(1)}`; // domestic trunk prefix "0"
  }
  if (compact.length === 12 && compact.startsWith("91") && INDIAN_MOBILE.test(compact.slice(2))) {
    return `+${compact}`; // country code typed without "+"
  }
  return null;
}
