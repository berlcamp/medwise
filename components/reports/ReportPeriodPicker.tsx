"use client";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { chipClass } from "./ReportKit";
import {
  PERIOD_PRESETS,
  formatPeriod,
  presetRange,
  type DateRange,
  type PeriodPreset,
} from "@/lib/utils/reportDates";
import { CalendarRange } from "lucide-react";
import { useState } from "react";
import { DateRange as RangeCalendar } from "react-date-range";
import "react-date-range/dist/styles.css";
import "react-date-range/dist/theme/default.css";

/** The presets each report offers by default (period-level reports). */
export const DEFAULT_PRESETS: PeriodPreset[] = [
  "this_month",
  "last_month",
  "this_quarter",
  "ytd",
  "last_12",
];

/**
 * One-click period selection for reports: preset chips for the common
 * periods, plus a Custom chip that opens a calendar. Replaces the old
 * "Date Range" dropdown, which hid the options behind an extra click.
 */
export function ReportPeriodPicker({
  preset,
  range,
  onChange,
  presets = DEFAULT_PRESETS,
}: {
  preset: PeriodPreset;
  range: DateRange;
  onChange: (preset: PeriodPreset, range: DateRange) => void;
  /** Which preset chips to show, in order (Custom is always last). */
  presets?: PeriodPreset[];
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(range);

  const chip = chipClass;

  return (
    <div
      role="radiogroup"
      aria-label="Report period"
      className="flex flex-wrap items-center gap-2"
    >
      {presets
        .map((v) => PERIOD_PRESETS.find((p) => p.value === v)!)
        .filter(Boolean)
        .map((p) => (
          <button
            key={p.value}
            type="button"
            role="radio"
            aria-checked={preset === p.value}
            className={chip(preset === p.value)}
            onClick={() => onChange(p.value, presetRange(p.value))}
          >
            {p.label}
          </button>
        ))}

      <Popover
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (o) setDraft(range);
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            role="radio"
            aria-checked={preset === "custom"}
            className={chip(preset === "custom")}
          >
            <CalendarRange className="h-4 w-4" aria-hidden />
            {preset === "custom" ? formatPeriod(range) : "Custom range"}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-0">
          <RangeCalendar
            ranges={[{ ...draft, key: "selection" }]}
            onChange={(item) =>
              setDraft({
                startDate: item.selection.startDate ?? new Date(),
                endDate: item.selection.endDate ?? new Date(),
              })
            }
            moveRangeOnFirstSelection={false}
            maxDate={new Date()}
            months={1}
            rangeColors={["#2563eb"]}
          />
          <div className="flex items-center justify-between gap-2 border-t px-3 py-2">
            <span className="text-xs text-gray-500">{formatPeriod(draft)}</span>
            <div className="flex gap-2">
              <button
                type="button"
                className="h-8 rounded-md px-3 text-sm text-gray-600 hover:bg-gray-100"
                onClick={() => setOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="h-8 rounded-md bg-blue-600 px-3 text-sm font-medium text-white hover:bg-blue-700"
                onClick={() => {
                  onChange("custom", draft);
                  setOpen(false);
                }}
              >
                Apply
              </button>
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
