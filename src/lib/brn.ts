/**
 * Korean business registration number (사업자등록번호) — format and checksum.
 *
 * This is an OFFLINE check: it validates the 10-digit format and the official checksum.
 * It is not a National Tax Service (국세청) business status lookup (휴폐업 조회) and it does
 * not prove that a business is registered, active or in good standing.
 */

const WEIGHTS = [1, 3, 7, 1, 3, 7, 1, 3, 5];

export interface BusinessNumberResult {
  input: string;
  normalized: string;
  formatted: string | null;
  valid: boolean;
  reason: string;
  checksum_expected: number | null;
  checksum_actual: number | null;
  lookup_scope: string;
}

export function digitsOnly(input: unknown): string {
  return String(input ?? "").replace(/[^0-9]/g, "");
}

export function formatBusinessNumber(digits: string): string {
  return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
}

export function expectedCheckDigit(firstNine: number[]): number {
  let sum = 0;
  for (let i = 0; i < 9; i += 1) sum += firstNine[i] * WEIGHTS[i];
  sum += Math.floor((firstNine[8] * 5) / 10);
  return (10 - (sum % 10)) % 10;
}

export function validateBusinessNumber(input: unknown): BusinessNumberResult {
  const raw = String(input ?? "");
  const digits = digitsOnly(raw);
  const base = {
    input: raw,
    normalized: digits,
    formatted: null as string | null,
    checksum_expected: null as number | null,
    checksum_actual: null as number | null,
    lookup_scope: "Offline format + checksum check only. Not an NTS business status lookup (휴폐업 조회).",
  };

  if (digits.length !== 10) {
    return {
      ...base,
      valid: false,
      reason: `Expected 10 digits, got ${digits.length}. A Korean business registration number is 3-2-5 digits (XXX-XX-XXXXX).`,
    };
  }

  const nums = digits.split("").map(Number);
  const expected = expectedCheckDigit(nums.slice(0, 9));
  const actual = nums[9];
  const formatted = formatBusinessNumber(digits);

  if (expected !== actual) {
    return {
      ...base,
      formatted,
      valid: false,
      reason: `Checksum mismatch: the last digit should be ${expected} for ${formatted}. The number is mistyped or fabricated.`,
      checksum_expected: expected,
      checksum_actual: actual,
    };
  }

  return {
    ...base,
    formatted,
    valid: true,
    reason: "Format and checksum are valid. Business status is not verified.",
    checksum_expected: expected,
    checksum_actual: actual,
  };
}
