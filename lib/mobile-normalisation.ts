// Mobile-number normalisation for Direct Customer Ordering.
//
// Nigerian numbers are normalised to the 13-digit '234XXXXXXXXXX' form used as
// the deduplication key (direct_customers.mobile_normalized). The originally
// entered value is preserved separately (mobile_raw).
//
// Rules (Phase 1):
//   • Strip spaces, brackets, hyphens, dots, and a leading '+'.
//   • '08012345678'      → '2348012345678'   (local 0-prefixed → 234)
//   • '+234 801 234 5678'→ '2348012345678'
//   • '2348012345678'    → unchanged
//   • '8012345678'       → '2348012345678'   (bare 10-digit NG mobile)
//   • Reject invalid values (too short/long, non-digits, bad NG prefix).
//   • Do NOT coerce an explicitly-international non-Nigerian number (leading '+'
//     with a country code other than 234) into a Nigerian number — it is flagged
//     international and kept as digits, ready for fuller international support.
//
// Pure module — no database import — so it is unit tested directly.

export type MobileNormalisationResult =
  | {
      ok: true;
      /** Digits-only normalised value stored in mobile_normalized. */
      normalized: string;
      /** The caller should persist the original input in mobile_raw. */
      raw: string;
      /** True for Nigerian (234…) numbers; false for preserved international. */
      isNigerian: boolean;
    }
  | {
      ok: false;
      raw: string;
      reason: string;
    };

/** Nigerian mobile subscriber numbers begin with 7, 8, or 9 (after the 234/0). */
const NG_MOBILE_LEADING = /^[789]/;

/**
 * Normalise a mobile number for storage and deduplication.
 * @param raw the value exactly as entered by the customer/staff.
 */
export function normaliseMobile(raw: string): MobileNormalisationResult {
  const original = (raw ?? "").trim();
  if (original.length === 0) {
    return { ok: false, raw, reason: "empty" };
  }

  const hadPlus = original.startsWith("+");
  // Strip spaces, brackets, hyphens, dots, and any '+' signs.
  const stripped = original.replace(/[\s()\[\].\-]/g, "").replace(/\+/g, "");

  if (!/^\d+$/.test(stripped)) {
    return { ok: false, raw, reason: "contains_non_digits" };
  }

  // Explicitly international (leading '+' and NOT a Nigerian country code):
  // preserve as digits, do not coerce to a Nigerian number.
  if (hadPlus && !stripped.startsWith("234")) {
    if (stripped.length < 8 || stripped.length > 15) {
      return { ok: false, raw, reason: "invalid_international_length" };
    }
    return { ok: true, normalized: stripped, raw: original, isNigerian: false };
  }

  let digits = stripped;

  if (digits.startsWith("234")) {
    // Already country-coded (with or without the original '+').
    digits = digits.slice(3);
  } else if (digits.startsWith("0")) {
    // Local 0-prefixed form.
    digits = digits.slice(1);
  }
  // else: assume a bare 10-digit national number (validated below).

  if (digits.length !== 10) {
    return { ok: false, raw, reason: "invalid_nigerian_length" };
  }
  if (!NG_MOBILE_LEADING.test(digits)) {
    return { ok: false, raw, reason: "invalid_nigerian_prefix" };
  }

  return { ok: true, normalized: `234${digits}`, raw: original, isNigerian: true };
}

/** Normalise an email for the dedup index (lowercased, trimmed). Null-safe. */
export function normaliseEmail(email: string | null | undefined): string | null {
  const trimmed = (email ?? "").trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}
