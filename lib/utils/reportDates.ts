/* eslint-disable @typescript-eslint/no-explicit-any */
import { parseDbTime } from "@/lib/utils/dbTime";
import {
  addDays,
  eachMonthOfInterval,
  endOfMonth,
  format,
  parseISO,
  startOfMonth,
  startOfQuarter,
  startOfWeek,
  startOfYear,
  subDays,
  subMonths,
} from "date-fns";

/**
 * Shared date handling for the sales / profit reports.
 *
 * Every report filters by calendar day as the user sees it (the same local
 * date that `format(parseISO(value))` prints in the tables). Sending
 * `${day} 00:00:00` straight to the database is not enough for that: the
 * database compares in its own timezone, so sales made just after midnight
 * locally slip into the previous day. Instead the query window is padded by a
 * day on each side and rows are then kept by their *local* date — the same
 * date the table shows and the monthly chart buckets by — so totals, rows and
 * months always agree, and two reports over the same period give the same
 * figures.
 */

export type PeriodPreset =
  | "today"
  | "this_week"
  | "last_30"
  | "this_month"
  | "last_month"
  | "this_quarter"
  | "ytd"
  | "last_12"
  | "custom";

export interface DateRange {
  startDate: Date;
  endDate: Date;
}

export const PERIOD_PRESETS: { value: PeriodPreset; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "this_week", label: "This week" },
  { value: "last_30", label: "Last 30 days" },
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "this_quarter", label: "This quarter" },
  { value: "ytd", label: "Year to date" },
  { value: "last_12", label: "Last 12 months" },
  { value: "custom", label: "Custom" },
];

export function presetRange(preset: PeriodPreset, today = new Date()): DateRange {
  switch (preset) {
    case "today":
      return { startDate: today, endDate: today };
    case "this_week":
      return { startDate: startOfWeek(today, { weekStartsOn: 1 }), endDate: today };
    case "last_30":
      return { startDate: subDays(today, 29), endDate: today };
    case "this_month":
      return { startDate: startOfMonth(today), endDate: today };
    case "last_month": {
      const prev = subMonths(today, 1);
      return { startDate: startOfMonth(prev), endDate: endOfMonth(prev) };
    }
    case "this_quarter":
      return { startDate: startOfQuarter(today), endDate: today };
    case "ytd":
      return { startDate: startOfYear(today), endDate: today };
    case "last_12":
      return { startDate: startOfMonth(subMonths(today, 11)), endDate: today };
    default:
      return { startDate: startOfMonth(today), endDate: today };
  }
}

/** yyyy-MM-dd of a Date in the user's local calendar. */
export const dayKey = (date: Date) => format(date, "yyyy-MM-dd");

// Database timestamps are UTC without an offset — see lib/utils/dbTime.ts.
export { parseDbTime, formatDbTime, dayKeyBoundsUtc, dayBoundsUtc } from "@/lib/utils/dbTime";

/** yyyy-MM-dd of a stored date/timestamp, as the tables display it. */
export const localDayKey = (value: string | null | undefined) =>
  value ? format(parseDbTime(value), "yyyy-MM-dd") : "";

/** yyyy-MM of a stored date/timestamp, as the monthly chart buckets it. */
export const localMonthKey = (value: string | null | undefined) =>
  value ? format(parseDbTime(value), "yyyy-MM") : "";

/**
 * Bounds for a timestamp column query: one day of padding each side so no
 * timezone interpretation by the database can drop rows. Always pair with
 * `inLocalRange` on the results.
 */
export function paddedBounds(range: DateRange) {
  return {
    from: `${dayKey(subDays(range.startDate, 1))} 00:00:00`,
    to: `${dayKey(addDays(range.endDate, 1))} 23:59:59`,
  };
}

/** Is the stored timestamp on a local day inside the range (inclusive)? */
export function inLocalRange(value: string | null | undefined, range: DateRange) {
  const key = localDayKey(value);
  return !!key && key >= dayKey(range.startDate) && key <= dayKey(range.endDate);
}

/** Every month the range touches, oldest first, as yyyy-MM. */
export function monthsInRange(range: DateRange): string[] {
  return eachMonthOfInterval({
    start: range.startDate,
    end: range.endDate,
  }).map((d) => format(d, "yyyy-MM"));
}

export const monthLabel = (key: string, pattern = "MMM yyyy") =>
  format(parseISO(`${key}-01`), pattern);

export const formatPeriod = (range: DateRange) =>
  `${format(range.startDate, "MMM d, yyyy")} – ${format(range.endDate, "MMM d, yyyy")}`;

/**
 * Reads every row of a query. The API caps each response (1000 rows by
 * default), which silently truncated long report periods; this keeps asking
 * until a page comes back empty. `build` must return a fresh, ordered query.
 */
export async function fetchAllRows<T = any>(build: () => any): Promise<T[]> {
  const PAGE = 1000;
  const PARALLEL = 4;
  const page = async (from: number): Promise<T[]> => {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw error;
    return (data || []) as T[];
  };

  const rows = await page(0);

  // A full first page means the server hands out PAGE rows per request, so
  // the following pages can be requested side by side.
  if (rows.length === PAGE) {
    for (let next = PAGE; ; next += PAGE * PARALLEL) {
      const batch = await Promise.all(
        Array.from({ length: PARALLEL }, (_, i) => page(next + i * PAGE))
      );
      let done = false;
      for (const p of batch) {
        rows.push(...p);
        if (p.length < PAGE) {
          done = true;
          break;
        }
      }
      if (done) return rows;
    }
  }

  // A short first page is either the end of the data or a server that caps
  // responses below PAGE; keep reading where it stopped until a page is empty.
  if (rows.length === 0) return rows;
  for (let from = rows.length; ; ) {
    const p = await page(from);
    if (p.length === 0) break;
    rows.push(...p);
    from += p.length;
  }
  return rows;
}

/** Splits ids for `.in()` filters so the request URL stays short. */
export function chunk<T>(items: T[], size = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * `fetchAllRows` with the usual `{ data, error }` result, for call sites
 * written against a single Supabase request.
 */
export async function fetchAllResult<T = any>(
  build: () => any
): Promise<{ data: T[] | null; error: any }> {
  try {
    return { data: await fetchAllRows<T>(build), error: null };
  } catch (error) {
    return { data: null, error };
  }
}
