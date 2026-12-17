"use client";

/**
 * Shared pieces for the channel report tabs (Overview & Profit, Sales
 * invoices, Daily summary) so they look and behave the same: header with
 * period + actions, KPI tiles, chip filters, tables, empty states.
 */

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  CheckCircle2,
  CircleDashed,
  CircleSlash,
  Clock,
  FileSpreadsheet,
  FileText,
  Inbox,
  Loader2,
  type LucideIcon,
  RefreshCw,
} from "lucide-react";
import type { ReactNode } from "react";
import { CardInfo } from "./CardInfo";

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export const peso = (n: number) =>
  `₱${Number(n || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export const pct = (n: number) => `${n.toFixed(2)}%`;

// ---------------------------------------------------------------------------
// Header: title, period, refresh + downloads, and the filters underneath
// ---------------------------------------------------------------------------

export function ReportHeader({
  title,
  subtitle,
  loading,
  canExport,
  onRefresh,
  onPdf,
  onExcel,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  loading: boolean;
  canExport: boolean;
  onRefresh: () => void;
  onPdf: () => void;
  onExcel: () => void;
  children?: ReactNode;
}) {
  return (
    <Card className="border py-0 shadow-sm">
      <CardContent className="space-y-4 p-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
            {subtitle && <p className="text-sm text-gray-500">{subtitle}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh report"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              Refresh
            </Button>
            <Button
              variant="blue"
              size="sm"
              onClick={onPdf}
              disabled={loading || !canExport}
            >
              <FileText className="h-4 w-4" />
              Download PDF
            </Button>
            <Button
              variant="green"
              size="sm"
              onClick={onExcel}
              disabled={loading || !canExport}
            >
              <FileSpreadsheet className="h-4 w-4" />
              Download Excel
            </Button>
          </div>
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Chip filter (single choice, one click, wraps on small screens)
// ---------------------------------------------------------------------------

export interface ChipOption<T extends string> {
  value: T;
  label: string;
  /** Small secondary text, e.g. a count. */
  hint?: string;
}

export function ChipGroup<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ChipOption<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-2">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={chipClass(active)}
          >
            {o.label}
            {o.hint && (
              <span
                className={cn(
                  "rounded-full px-1.5 text-xs tabular-nums",
                  active ? "bg-white/20 text-white" : "bg-gray-100 text-gray-600"
                )}
              >
                {o.hint}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export const chipClass = (active: boolean) =>
  cn(
    "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2",
    active
      ? "border-blue-600 bg-blue-600 text-white shadow-sm"
      : "border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50"
  );

/** Small label above a filter row. */
export const FilterLabel = ({ children }: { children: ReactNode }) => (
  <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-gray-500">
    {children}
  </p>
);

// ---------------------------------------------------------------------------
// KPI tiles
// ---------------------------------------------------------------------------

export interface Kpi {
  label: string;
  value: string;
  sub?: string;
  help: string;
  icon: LucideIcon;
  /** Tailwind classes for the icon badge, e.g. "bg-blue-50 text-blue-600". */
  tone: string;
  negative?: boolean;
}

export function KpiGrid({
  items,
  loading,
  placeholders = 4,
}: {
  items: Kpi[];
  loading: boolean;
  placeholders?: number;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-busy={loading}>
      {loading
        ? Array.from({ length: placeholders }).map((_, i) => (
            <Card key={i} className="py-0">
              <CardContent className="space-y-3 p-5">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-7 w-36" />
                <Skeleton className="h-3 w-28" />
              </CardContent>
            </Card>
          ))
        : items.map((k) => <KpiTile key={k.label} {...k} />)}
    </div>
  );
}

export function KpiTile({ label, value, sub, help, icon: Icon, tone, negative }: Kpi) {
  return (
    <Card className="py-0 transition-shadow hover:shadow-md">
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <p className="text-sm font-medium text-gray-500">{label}</p>
              <CardInfo label={label} text={help} />
            </div>
            <p
              className={cn(
                "mt-1 truncate text-2xl font-bold tabular-nums text-gray-900",
                negative && "text-red-600"
              )}
            >
              {value}
            </p>
            {sub && (
              <p className="mt-0.5 text-xs text-gray-500">
                {negative && <span className="font-semibold text-red-600">Loss · </span>}
                {sub}
              </p>
            )}
          </div>
          <div className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-lg", tone)}>
            <Icon className="h-5 w-5" aria-hidden />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Payment status
// ---------------------------------------------------------------------------

export const STATUS_ORDER = ["Unpaid", "Partial", "Paid", "Pending"] as const;

const STATUS_STYLE: Record<string, { cls: string; icon: LucideIcon }> = {
  Paid: { cls: "bg-green-50 text-green-700 ring-green-600/20", icon: CheckCircle2 },
  Partial: { cls: "bg-amber-50 text-amber-800 ring-amber-600/20", icon: CircleDashed },
  Unpaid: { cls: "bg-red-50 text-red-700 ring-red-600/20", icon: CircleSlash },
  Pending: { cls: "bg-gray-50 text-gray-700 ring-gray-500/20", icon: Clock },
};

/** Status pill: icon + label, so the state never depends on colour alone. */
export function StatusBadge({ status }: { status: string }) {
  const s = STATUS_STYLE[status] ?? STATUS_STYLE.Pending;
  const Icon = s.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
        s.cls
      )}
    >
      <Icon className="h-3 w-3" aria-hidden />
      {status}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

export const Th = ({
  children,
  right,
  className,
}: {
  children?: ReactNode;
  right?: boolean;
  className?: string;
}) => (
  <th
    className={cn(
      "whitespace-nowrap p-3 font-semibold",
      right ? "text-right" : "text-left",
      className
    )}
  >
    {children}
  </th>
);

export const EmptyState = ({
  text = "Nothing recorded in this period.",
  hint = "Try a longer period above.",
}: {
  text?: string;
  hint?: string;
}) => (
  <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
    <Inbox className="h-8 w-8 text-gray-300" aria-hidden />
    <p className="text-sm text-gray-500">{text}</p>
    {hint && <p className="text-xs text-gray-400">{hint}</p>}
  </div>
);

export const ShowMore = ({
  shown,
  total,
  onClick,
}: {
  shown: number;
  total: number;
  onClick: () => void;
}) =>
  shown < total ? (
    <div className="mt-3 flex flex-col gap-2 text-sm text-gray-500 sm:flex-row sm:items-center sm:justify-between">
      <span>
        Showing {shown.toLocaleString()} of {total.toLocaleString()}. Downloads always
        include every row.
      </span>
      <Button variant="outline" size="sm" onClick={onClick}>
        Show all
      </Button>
    </div>
  ) : null;
