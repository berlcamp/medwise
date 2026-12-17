"use client";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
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

/**
 * One-click period selection for reports: preset chips for the common
 * periods, plus a Custom chip that opens a calendar. Replaces the old
 * "Date Range" dropdown, which hid the options behind an extra click.
 */
export function ReportPeriodPicker({
  preset,
  range,
  onChange,
}: {
  preset: PeriodPreset;
  range: DateRange;
  onChange: (preset: PeriodPreset, range: DateRange) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(range);

  const chip = (active: boolean) =>
    cn(
      "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors",
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2",
      active
        ? "border-blue-600 bg-blue-600 text-white shadow-sm"
        : "border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50"
    );

  return (
    <div
      role="radiogroup"
      aria-label="Report period"
      className="flex flex-wrap items-center gap-2"
    >
      {PERIOD_PRESETS.filter((p) => p.value !== "custom").map((p) => (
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
