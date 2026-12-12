import test from "node:test";
import assert from "node:assert/strict";
import { validateBusinessNumber, expectedCheckDigit } from "../src/lib/brn.js";
import { calcWithholding, reverseWithholding } from "../src/lib/withholding.js";
import {
  addBusinessDays,
  countBusinessDays,
  isBusinessDay,
  nextBusinessDay,
  holidaysInYear,
} from "../src/lib/businessDays.js";
import { parseDate } from "../src/lib/dates.js";

/* ---------------------------------------------------------------- BRN */

test("business number: valid number passes checksum", () => {
  const r = validateBusinessNumber("123-45-67891");
  assert.equal(r.valid, true);
  assert.equal(r.formatted, "123-45-67891");
  assert.equal(r.checksum_expected, 1);
});

test("business number: wrong check digit is reported", () => {
  const r = validateBusinessNumber("1234567890");
  assert.equal(r.valid, false);
  assert.match(r.reason, /Checksum mismatch/);
});

test("business number: separators and spaces are ignored", () => {
  assert.equal(validateBusinessNumber(" 123 45 67891 ").valid, true);
  assert.equal(validateBusinessNumber("123.45.67891").valid, true);
});

test("business number: wrong length is rejected with a format hint", () => {
  const r = validateBusinessNumber("123-45-6789");
  assert.equal(r.valid, false);
  assert.match(r.reason, /3-2-5/);
});

test("business number: checksum algorithm matches the NTS rule", () => {
  // Weights 1,3,7,1,3,7,1,3,5 plus floor(d9*5/10)
  assert.equal(expectedCheckDigit([1, 2, 3, 4, 5, 6, 7, 8, 9]), 1);
  assert.equal(expectedCheckDigit([2, 1, 4, 8, 1, 0, 2, 3, 4]), (10 - ((2 * 1 + 1 * 3 + 4 * 7 + 8 * 1 + 1 * 3 + 0 * 7 + 2 * 1 + 3 * 3 + 4 * 5) + Math.floor((4 * 5) / 10)) % 10) % 10);
});

/* ------------------------------------------------------- withholding */

test("withholding: business income 1,000,000 KRW = 3.3%", () => {
  const r = calcWithholding({ amount: 1_000_000, incomeType: "business" });
  assert.equal(r.income_tax, 30_000);
  assert.equal(r.local_income_tax, 3_000);
  assert.equal(r.total_withheld, 33_000);
  assert.equal(r.net_payment, 967_000);
  assert.equal(r.rates.effective_withholding_rate, 3.3);
});

test("withholding: tax is floored below 10 KRW", () => {
  const r = calcWithholding({ amount: 33_333, incomeType: "business" });
  assert.equal(r.income_tax, 990); // 999.99 → 990
  assert.equal(r.local_income_tax, 90); // 99 → 90
  assert.equal(r.net_payment, 33_333 - 1_080);
});

test("withholding: other income keeps 60% expenses → 8.8% of gross", () => {
  const r = calcWithholding({ amount: 1_000_000, incomeType: "other" });
  assert.equal(r.tax_base, 400_000);
  assert.equal(r.income_tax, 80_000);
  assert.equal(r.local_income_tax, 8_000);
  assert.equal(r.net_payment, 912_000);
  assert.equal(r.rates.effective_withholding_rate, 8.8);
});

test("withholding: adjusted expense ratio for other income", () => {
  const r = calcWithholding({ amount: 1_000_000, incomeType: "other", expenseRate: 0.8 });
  assert.equal(r.tax_base, 200_000);
  assert.equal(r.income_tax, 40_000);
});

test("withholding: interest and dividend income = 15.4%", () => {
  const r = calcWithholding({ amount: 1_000_000, incomeType: "interest_dividend" });
  assert.equal(r.income_tax, 140_000);
  assert.equal(r.local_income_tax, 14_000);
  assert.equal(r.net_payment, 846_000);
});

test("withholding: daily worker deducts 150,000 KRW and credits 55%", () => {
  const r = calcWithholding({ amount: 200_000, incomeType: "daily_worker" });
  assert.equal(r.tax_base, 50_000);
  assert.equal(r.income_tax, 1_350); // 50,000 × 2.7%
  assert.equal(r.local_income_tax, 130);
  assert.equal(r.net_payment, 200_000 - 1_480);

  const below = calcWithholding({ amount: 150_000, incomeType: "daily_worker" });
  assert.equal(below.total_withheld, 0);
});

test("withholding: VAT-inclusive amount withholds on the supply value", () => {
  const r = calcWithholding({ amount: 1_100_000, incomeType: "business", amountIncludesVat: true });
  assert.equal(r.supply_value, 1_000_000);
  assert.equal(r.vat, 100_000);
  assert.equal(r.total_withheld, 33_000);
  assert.equal(r.net_payment, 1_067_000);
});

test("withholding: rejects negative and non-numeric amounts", () => {
  assert.throws(() => calcWithholding({ amount: -1, incomeType: "business" }), /zero or positive/);
  assert.throws(() => calcWithholding({ amount: Number.NaN, incomeType: "business" }), /must be a number/);
  assert.throws(() => calcWithholding({ amount: 10, incomeType: "nope" as never }), /incomeType/);
});

/* ----------------------------------------------------- reverse calc */

test("reverse: reproduces the gross of a business payment", () => {
  const r = reverseWithholding({ netAmount: 967_000, incomeType: "business" });
  assert.equal(r.exact_match, true);
  assert.equal(r.amount_including_vat, 1_000_000);
  assert.equal(r.net_payment, 967_000);
});

test("reverse: other income round-trip", () => {
  const r = reverseWithholding({ netAmount: 912_000, incomeType: "other" });
  assert.equal(r.exact_match, true);
  assert.equal(r.amount_including_vat, 1_000_000);
});

test("reverse: VAT-inclusive round-trip", () => {
  const r = reverseWithholding({ netAmount: 1_067_000, incomeType: "business", amountIncludesVat: true });
  assert.equal(r.exact_match, true);
  assert.equal(r.amount_including_vat, 1_100_000);
});

test("reverse: daily worker round-trip", () => {
  const r = reverseWithholding({ netAmount: 198_520, incomeType: "daily_worker" });
  assert.equal(r.exact_match, true);
  assert.equal(r.amount_including_vat, 200_000);
});

/* ---------------------------------------------------- business days */

test("calendar: weekends and holidays are not business days", () => {
  assert.equal(isBusinessDay(parseDate("2026-12-13")), false); // Sunday
  assert.equal(isBusinessDay(parseDate("2026-12-14")), true); // Monday
  assert.equal(isBusinessDay(parseDate("2026-12-25")), false); // Christmas
  assert.equal(isBusinessDay(parseDate("2027-02-09")), false); // 설날 substitute holiday
});

test("add business days skips Christmas and New Year", () => {
  const r = addBusinessDays(parseDate("2026-12-24"), 5);
  assert.equal(r.result, "2027-01-04");
  assert.equal(r.result_weekday, "Monday");
  assert.ok(r.skipped.some((s) => s.date === "2026-12-25" && s.reason.includes("기독탄신일")));
  assert.ok(r.skipped.some((s) => s.date === "2027-01-01"));
});

test("add business days goes backwards for negative counts", () => {
  const r = addBusinessDays(parseDate("2027-01-04"), -5);
  assert.equal(r.result, "2026-12-24");
});

test("add zero business days returns the start date", () => {
  assert.equal(addBusinessDays(parseDate("2026-12-13"), 0).result, "2026-12-13");
});

test("count business days in December 2026", () => {
  const r = countBusinessDays(parseDate("2026-12-01"), parseDate("2026-12-31"));
  // 23 weekdays in Dec 2026 minus Christmas (Fri 12-25) = 22
  assert.equal(r.business_days, 22);
  assert.equal(r.total_days, 31);
  assert.equal(r.counted, "inclusive");
});

test("count business days exclusive of the end date", () => {
  const r = countBusinessDays(parseDate("2026-12-01"), parseDate("2026-12-31"), { inclusive: false });
  assert.equal(r.total_days, 30);
});

test("next business day from a holiday", () => {
  const r = nextBusinessDay(parseDate("2026-12-25"));
  assert.equal(r.date, "2026-12-28");
});

test("calendar=none ignores weekends and holidays", () => {
  assert.equal(isBusinessDay(parseDate("2026-12-25"), { calendar: "none" }), true);
});

test("extra closed dates are respected", () => {
  const r = addBusinessDays(parseDate("2026-12-14"), 1, { extraClosedDates: ["2026-12-15"] });
  assert.equal(r.result, "2026-12-16");
});

test("holiday dataset lists 2026 holidays", () => {
  const list = holidaysInYear(2026);
  assert.ok(list.length > 15);
  assert.ok(list.some((h) => h.date === "2026-10-09" && h.name.includes("한글날")));
});

test("date parsing accepts Korean and dotted formats", () => {
  assert.deepEqual(parseDate("2026년 12월 13일"), { y: 2026, m: 12, d: 13 });
  assert.deepEqual(parseDate("2026.12.13"), { y: 2026, m: 12, d: 13 });
  assert.deepEqual(parseDate("20261213"), { y: 2026, m: 12, d: 13 });
  assert.throws(() => parseDate("2026-02-30"), /not a valid calendar date/);
});
