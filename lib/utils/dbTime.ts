import { endOfDay, format, parseISO, startOfDay } from "date-fns";

/**
 * Reading and querying database timestamps.
 *
 * Most medwise timestamp columns (`transactions.created_at`, both
 * `payment_date` columns, consignments, agents, quotations, expenses…) are
 * `timestamp without time zone` filled by NOW() on a UTC database, so they hold
 * UTC wall-clock times and come back from the API with no offset, e.g.
 * "2026-12-01T01:30:00". `new Date()` / `parseISO()` read that as *local* time,
 * which showed a 9:30am Philippine sale as 1:30am and put sales made between
 * midnight and 8am on the previous day. A few columns are `timestamptz` and
 * come back with an offset; both kinds parse correctly here.
 */

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const HAS_ZONE = /([zZ]|[+-]\d{2}(:?\d{2})?)$/;

/**
 * Parses a value read from the database into a real instant. Values without
 * an offset are read as UTC. Plain dates ("2026-12-01", e.g. `expense_date`)
 * are calendar dates and stay on that day locally.
 */
export function parseDbTime(value: string): Date {
  if (DATE_ONLY.test(value)) return parseISO(value);
  return parseISO(HAS_ZONE.test(value) ? value : `${value.replace(" ", "T")}Z`);
}

/** Formats a database date/timestamp in the user's local time ("-" if empty). */
export const formatDbTime = (
  value: string | null | undefined,
  pattern: string
) => (value ? format(parseDbTime(value), pattern) : "-");

/** The local calendar day (yyyy-MM-dd) a database date/timestamp falls on. */
export const dbDayKey = (value: string | null | undefined) =>
  value ? format(parseDbTime(value), "yyyy-MM-dd") : "";

/**
 * Exact query bounds for local calendar days, as UTC ISO strings. Postgres
 * drops the "Z" when comparing with a `timestamp without time zone` column,
 * which is right because those columns hold UTC; `timestamptz` columns honour
 * it. Use with `.gte(col, from).lte(col, to)`.
 */
export function dayBoundsUtc(start: Date, end: Date) {
  return {
    from: startOfDay(start).toISOString(),
    to: endOfDay(end).toISOString(),
  };
}

/** Same as `dayBoundsUtc`, from yyyy-MM-dd strings. */
export const dayKeyBoundsUtc = (start: string, end: string) =>
  dayBoundsUtc(parseISO(start), parseISO(end));

/** Today's local date as yyyy-MM-dd (not the UTC date `toISOString` gives). */
export const todayKey = () => format(new Date(), "yyyy-MM-dd");
