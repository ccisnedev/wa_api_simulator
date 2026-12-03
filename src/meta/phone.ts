/**
 * Normalizes a recipient phone number the way Cloud API accepts it:
 * `+`, `-`, `(`, `)` and spaces are allowed and stripped, leaving only digits (the `wa_id`).
 *
 * Returns undefined when, after stripping, the value is not a plausible E.164 number
 * (Meta accepts it and fails asynchronously; wa_api rejects it upfront with 131009 — see docs).
 *
 * Note: Meta prepends the business number's country code when `+` is omitted and the number
 * looks national. wa_api does not guess: callers should always send the full international number.
 */
export function normalizePhoneNumber(input: unknown): string | undefined {
  if (typeof input !== 'string' && typeof input !== 'number') return undefined;
  const raw = String(input).trim();
  if (!/^[+\d\s()\-.]+$/.test(raw)) return undefined;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return undefined;
  return digits;
}
