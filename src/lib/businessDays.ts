/**
 * Korean business-day math: weekends, public holidays (including substitute and
 * temporary holidays) and month/range helpers.
 */

import { HOLIDAY_BY_DATE, SUPPORTED_YEARS, DATASET_VERSION, type Holiday } from "../data/holidays.js";
import { daysBetween, iso, shift, todayKST, weekday, WEEKDAY_EN, type YMD } from "./dates.js";

export type CalendarMode = "kr" | "kr_sat_half" | "none";

export interface BusinessDayOptions {
  /** kr: Saturday and Sunday off. kr_sat_half: Sunday off only. none: no weekends off. */
  calendar?: CalendarMode;
  /** Extra non-working days (YYYY-MM-DD), e.g. a company shutdown. */
  extraClosedDates?: string[];
}

const MAX_SPAN_DAYS = 3660;

function weekendOff(mode: CalendarMode): number[] {
  if (mode === "none") return [];
  if (mode === "kr_sat_half") return [0];
  return [0, 6];
}

function extraSet(options?: BusinessDayOptions): Set<string> {
  const set = new Set<string>();
  for (const d of options?.extraClosedDates ?? []) set.add(d);
  return set;
}

export function holidaysOn(ymd: YMD): Holiday[] {
  return HOLIDAY_BY_DATE[iso(ymd)] ?? [];
}

export function isHoliday(ymd: YMD): boolean {
  return holidaysOn(ymd).length > 0;
}

export function isBusinessDay(ymd: YMD, options?: BusinessDayOptions): boolean {
  const mode = options?.calendar ?? "kr";
  if (weekendOff(mode).includes(weekday(ymd))) return false;
  if (extraSet(options).has(iso(ymd))) return false;
  if (mode === "none") return true;
  return !isHoliday(ymd);
}

export function describeDay(ymd: YMD, options?: BusinessDayOptions) {
  const holidays = holidaysOn(ymd);
  return {
    date: iso(ymd),
    weekday: WEEKDAY_EN[weekday(ymd)],
    is_weekend: [0, 6].includes(weekday(ymd)),
    holidays: holidays.map((h) => ({ name: h.name, name_en: h.name_en, type: h.type })),
    is_business_day: isBusinessDay(ymd, options),
  };
}

export interface AddBusinessDaysResult {
  start: string;
  business_days: number;
  result: string;
  result_weekday: string;
  skipped: { date: string; reason: string }[];
  calendar: CalendarMode;
  dataset_version: string;
}

export function addBusinessDays(start: YMD, count: number, options?: BusinessDayOptions): AddBusinessDaysResult {
  const mode = options?.calendar ?? "kr";
  if (!Number.isInteger(count)) throw new Error('"businessDays" must be an integer');
  if (Math.abs(count) > MAX_SPAN_DAYS) throw new Error(`"businessDays" is out of range (max ${MAX_SPAN_DAYS})`);

  const step = count === 0 ? 0 : count > 0 ? 1 : -1;
  const skipped: { date: string; reason: string }[] = [];
  let remaining = Math.abs(count);
  let cursor = start;

  if (count === 0) {
    return {
      start: iso(start),
      business_days: 0,
      result: iso(start),
      result_weekday: WEEKDAY_EN[weekday(start)],
      skipped,
      calendar: mode,
      dataset_version: DATASET_VERSION,
    };
  }

  let guard = 0;
  while (remaining > 0) {
    cursor = shift(cursor, step);
    guard += 1;
    if (guard > MAX_SPAN_DAYS * 3) throw new Error("Business day calculation exceeded the guard limit");
    if (isBusinessDay(cursor, options)) {
      remaining -= 1;
    } else if (skipped.length < 400) {
      const holidays = holidaysOn(cursor);
      const reason = holidays.length
        ? `holiday: ${holidays.map((h) => h.name).join(" / ")}`
        : extraSet(options).has(iso(cursor))
          ? "extra closed date"
          : "weekend";
      skipped.push({ date: iso(cursor), reason });
    }
  }

  return {
    start: iso(start),
    business_days: count,
    result: iso(cursor),
    result_weekday: WEEKDAY_EN[weekday(cursor)],
    skipped,
    calendar: mode,
    dataset_version: DATASET_VERSION,
  };
}

export interface CountBusinessDaysResult {
  from: string;
  to: string;
  business_days: number;
  total_days: number;
  non_business_days: number;
  counted: "inclusive" | "exclusive";
  calendar: CalendarMode;
  dataset_version: string;
}

export function countBusinessDays(
  from: YMD,
  to: YMD,
  options?: BusinessDayOptions & { inclusive?: boolean },
): CountBusinessDaysResult {
  const mode = options?.calendar ?? "kr";
  const inclusive = options?.inclusive ?? true;
  let start = from;
  let end = to;
  if (daysBetween(from, to) < 0) {
    start = to;
    end = from;
  }
  const span = daysBetween(start, end);
  if (span > MAX_SPAN_DAYS) throw new Error(`Range is too long (max ${MAX_SPAN_DAYS} days)`);

  let businessDays = 0;
  const last = inclusive ? span : span - 1;
  for (let i = 0; i <= last; i += 1) {
    if (isBusinessDay(shift(start, i), options)) businessDays += 1;
  }
  const totalDays = inclusive ? span + 1 : span;
  return {
    from: iso(start),
    to: iso(end),
    business_days: businessDays,
    total_days: totalDays,
    non_business_days: totalDays - businessDays,
    counted: inclusive ? "inclusive" : "exclusive",
    calendar: mode,
    dataset_version: DATASET_VERSION,
  };
}

export function nextBusinessDay(from: YMD, options?: BusinessDayOptions & { includeToday?: boolean }) {
  const includeToday = options?.includeToday ?? false;
  if (includeToday && isBusinessDay(from, options)) return describeDay(from, options);
  let cursor = from;
  for (let i = 0; i < MAX_SPAN_DAYS; i += 1) {
    cursor = shift(cursor, 1);
    if (isBusinessDay(cursor, options)) return describeDay(cursor, options);
  }
  throw new Error("No business day found within the guard limit");
}

export function ymdTodayKST(): YMD {
  return todayKST();
}

export function supportedYears(): number[] {
  return SUPPORTED_YEARS;
}

export function holidaysInYear(year: number): Holiday[] {
  if (!SUPPORTED_YEARS.includes(year)) {
    throw new Error(`Holiday dataset covers ${SUPPORTED_YEARS[0]}-${SUPPORTED_YEARS[SUPPORTED_YEARS.length - 1]}`);
  }
  return Object.entries(HOLIDAY_BY_DATE)
    .filter(([date]) => date.startsWith(`${year}-`))
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([, list]) => list);
}
