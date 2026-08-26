/**
 * A short, curated list of country calling codes — not exhaustive, but enough
 * to cover the audience this product actually has (a college's students and
 * their parents/guardians) without turning a single field into a 200-option
 * dropdown nobody can scan.
 */
export const COUNTRY_CODES: { code: string; label: string }[] = [
  { code: '+91', label: 'India (+91)' },
  { code: '+1', label: 'US/Canada (+1)' },
  { code: '+44', label: 'UK (+44)' },
  { code: '+61', label: 'Australia (+61)' },
  { code: '+971', label: 'UAE (+971)' },
  { code: '+65', label: 'Singapore (+65)' },
  { code: '+974', label: 'Qatar (+974)' },
  { code: '+966', label: 'Saudi Arabia (+966)' },
];

export const DEFAULT_COUNTRY_CODE = '+91';

/** Splits a stored `+<code><number>` string into its parts for two form fields. */
export function splitPhone(value: string | null): { countryCode: string; localNumber: string } {
  const trimmed = (value ?? '').trim();
  const match = COUNTRY_CODES
    .filter((c) => trimmed.startsWith(c.code))
    // Longest code first, so +1 does not shadow a real +91 number.
    .sort((a, b) => b.code.length - a.code.length)[0];
  if (match) {
    return { countryCode: match.code, localNumber: trimmed.slice(match.code.length).trim() };
  }
  return { countryCode: DEFAULT_COUNTRY_CODE, localNumber: trimmed };
}

/** Joins a country code and a local number back into the stored form. */
export function joinPhone(countryCode: string, localNumber: string): string {
  const digits = localNumber.trim();
  return digits ? `${countryCode}${digits}` : '';
}
