/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  CHANNEL_TX_TYPE,
  REPORTABLE_SALE_TYPES,
  type ReportChannel,
} from "@/lib/constants";
import { useAppSelector } from "@/lib/redux/hook";
import { supabase } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import {
  fetchConsignmentsForSales,
  saleStatusOf,
} from "@/lib/utils/consignmentPayments";
import {
  dayBoundsUtc,
  dayKey,
  fetchAllRows,
  formatPeriod,
  inLocalRange,
  localDayKey,
  presetRange,
  type DateRange,
  type PeriodPreset,
} from "@/lib/utils/reportDates";
import { downloadWorkbook } from "@/lib/utils/reportExcel";
import { exportReportPdf } from "@/lib/utils/reportPdf";
import { eachDayOfInterval, format, isAfter, parseISO } from "date-fns";
import { CalendarCheck, ShoppingCart, Trophy, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ReportPeriodPicker } from "./ReportPeriodPicker";
import {
  EmptyState,
  FilterLabel,
  KpiGrid,
  ReportHeader,
  Th,
  peso,
  type Kpi,
} from "./ReportKit";

const CHANNEL_TITLE: Record<string, string> = {
  bulk: "Bulk",
  consignment: "Consignment",
  agent: "Agent",
};

const PRESETS: PeriodPreset[] = ["this_week", "this_month", "last_month", "last_30"];

// Status colours (dataviz status palette); always shown with their label.
const STATUS_SERIES = [
  { key: "paid", label: "Paid", color: "#0aac23" },
  { key: "partial", label: "Partial", color: "#fbb315" },
  { key: "unpaid", label: "Unpaid", color: "#dc3c3d" },
] as const;

interface DayRow {
  date: string; // yyyy-MM-dd
  sales: number;
  transactions: number;
  customers: number;
  paid: number;
  partial: number;
  unpaid: number;
}

const compactPeso = (n: number) => {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `₱${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `₱${(n / 1_000).toFixed(0)}K`;
  return `₱${n.toFixed(0)}`;
};

/**
 * Day-by-day sales for one channel, split by payment status. Every day of the
 * period is listed (quiet days included) so gaps are visible, and the columns
 * add up: Paid + Partial + Unpaid = Sales.
 */
export const DailySalesSummary = ({ channel }: { channel?: ReportChannel } = {}) => {
  const selectedBranchId = useAppSelector((state) => state.branch.selectedBranchId);

  const [preset, setPreset] = useState<PeriodPreset>("this_month");
  const [range, setRange] = useState<DateRange>(() => presetRange("this_month"));
  const [days, setDays] = useState<DayRow[] | null>(null);
  const [customerCount, setCustomerCount] = useState(0);
  const [loading, setLoading] = useState(false);

  const title = `${channel ? CHANNEL_TITLE[channel] : "All"} daily summary`;

  const load = useCallback(async () => {
    if (!selectedBranchId) return;
    setLoading(true);
    try {
      const { from, to } = dayBoundsUtc(range.startDate, range.endDate);
      const rows = (
        await fetchAllRows(() =>
          supabase
            .from("transactions")
            .select(
              "id, total_amount, customer_id, created_at, payment_status, transaction_type, consignment_id"
            )
            .eq("branch_id", selectedBranchId)
            .in(
              "transaction_type",
              channel ? [CHANNEL_TX_TYPE[channel]] : REPORTABLE_SALE_TYPES
            )
            .gte("created_at", from)
            .lte("created_at", to)
            .order("id", { ascending: true })
        )
      ).filter((t: any) => inLocalRange(t.created_at, range));

      // Consignment sales take their status from the consignment ledger.
      const consignments = await fetchConsignmentsForSales(rows);

      // Every day of the period up to today, so quiet days show as zero.
      const today = new Date();
      const lastDay = isAfter(range.endDate, today) ? today : range.endDate;
      const dayMap = new Map<string, DayRow & { customerSet: Set<number> }>();
      if (!isAfter(range.startDate, lastDay)) {
        eachDayOfInterval({ start: range.startDate, end: lastDay }).forEach((d) => {
          const key = dayKey(d);
          dayMap.set(key, {
            date: key,
            sales: 0,
            transactions: 0,
            customers: 0,
            paid: 0,
            partial: 0,
            unpaid: 0,
            customerSet: new Set(),
          });
        });
      }

      const allCustomers = new Set<number>();
      rows.forEach((t: any) => {
        const key = localDayKey(t.created_at);
        let d = dayMap.get(key);
        if (!d) {
          d = { date: key, sales: 0, transactions: 0, customers: 0, paid: 0, partial: 0, unpaid: 0, customerSet: new Set() };
          dayMap.set(key, d);
        }
        const amount = Number(t.total_amount) || 0;
        d.sales += amount;
        d.transactions += 1;
        if (t.customer_id) {
          d.customerSet.add(t.customer_id);
          allCustomers.add(t.customer_id);
        }
        const status = saleStatusOf(t, consignments);
        if (status === "Paid") d.paid += amount;
        else if (status === "Partial") d.partial += amount;
        else d.unpaid += amount; // Unpaid, and Pending (not yet paid)
      });

      setDays(
        Array.from(dayMap.values())
          .sort((a, b) => a.date.localeCompare(b.date))
          .map(({ customerSet, ...d }) => ({ ...d, customers: customerSet.size }))
      );
      setCustomerCount(allCustomers.size);
    } catch (err) {
      console.error(err);
      toast.error("Failed to load daily summary");
    } finally {
      setLoading(false);
    }
  }, [selectedBranchId, channel, range]);

  useEffect(() => {
    load();
  }, [load]);

  const totals = useMemo(() => {
    const list = days ?? [];
    const sum = (f: (d: DayRow) => number) => list.reduce((s, d) => s + f(d), 0);
    const best = list.reduce<DayRow | null>((b, d) => (!b || d.sales > b.sales ? d : b), null);
    const activeDays = list.filter((d) => d.transactions > 0).length;
    return {
      sales: sum((d) => d.sales),
      transactions: sum((d) => d.transactions),
      paid: sum((d) => d.paid),
      partial: sum((d) => d.partial),
      unpaid: sum((d) => d.unpaid),
      best: best && best.sales > 0 ? best : null,
      activeDays,
    };
  }, [days]);

  const hasSales = totals.transactions > 0;
  const dayLabel = (key: string, pattern = "EEE, MMM dd") => format(parseISO(key), pattern);

  const kpis: Kpi[] = [
    {
      label: "Total sales",
      value: peso(totals.sales),
      sub: `${peso(totals.activeDays ? totals.sales / totals.activeDays : 0)} per selling day`,
      help: "Invoiced total of every sale in the period — the same figure as Overview & Profit and Sales invoices.",
      icon: ShoppingCart,
      tone: "bg-blue-50 text-blue-600",
    },
    {
      label: "Transactions",
      value: totals.transactions.toLocaleString(),
      sub: `avg ${peso(totals.transactions ? totals.sales / totals.transactions : 0)} each`,
      help: "Number of sales in the period, and the average value per sale.",
      icon: CalendarCheck,
      tone: "bg-indigo-50 text-indigo-600",
    },
    {
      label: "Customers",
      value: customerCount.toLocaleString(),
      sub: `${totals.activeDays} selling day${totals.activeDays === 1 ? "" : "s"}`,
      help: "Distinct customers with at least one sale in the period.",
      icon: Users,
      tone: "bg-violet-50 text-violet-600",
    },
    {
      label: "Best day",
      value: totals.best ? peso(totals.best.sales) : "—",
      sub: totals.best ? dayLabel(totals.best.date, "EEEE, MMM dd") : "No sales yet",
      help: "The day with the highest sales in the period.",
      icon: Trophy,
      tone: "bg-amber-50 text-amber-600",
    },
  ];

  // ---- Downloads ----
  const fileName = `Daily_Summary_${channel ? CHANNEL_TITLE[channel] : "All"}`;
  const money = (n: number) =>
    Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const exportPdf = () => {
    exportReportPdf({
      title,
      fileName,
      meta: [`Period: ${formatPeriod(range)}`],
      summary: [
        { label: "Total sales", value: money(totals.sales) },
        { label: "Transactions", value: String(totals.transactions) },
        { label: "Customers", value: String(customerCount) },
        { label: "Paid", value: money(totals.paid) },
        { label: "Partial", value: money(totals.partial) },
        { label: "Unpaid", value: money(totals.unpaid) },
      ],
      columns: ["Date", "Sales", "Transactions", "Customers", "Avg. sale", "Paid", "Partial", "Unpaid"],
      numericColumns: [1, 2, 3, 4, 5, 6, 7],
      rows: [
        ...(days ?? []).map((d) => [
          dayLabel(d.date, "EEE, MMM dd, yyyy"),
          money(d.sales),
          d.transactions,
          d.customers,
          money(d.transactions ? d.sales / d.transactions : 0),
          money(d.paid),
          money(d.partial),
          money(d.unpaid),
        ]),
        [
          "Total",
          money(totals.sales),
          totals.transactions,
          customerCount,
          money(totals.transactions ? totals.sales / totals.transactions : 0),
          money(totals.paid),
          money(totals.partial),
          money(totals.unpaid),
        ],
      ],
    });
  };

  const exportExcel = () => {
    downloadWorkbook(fileName, [
      {
        name: "Daily",
        rows: [
          ["Date", "Sales", "Transactions", "Customers", "Avg. sale", "Paid", "Partial", "Unpaid"],
          ...(days ?? []).map((d) => [
            dayLabel(d.date, "EEE, MMM dd, yyyy"),
            d.sales,
            d.transactions,
            d.customers,
            d.transactions ? d.sales / d.transactions : 0,
            d.paid,
            d.partial,
            d.unpaid,
          ]),
          [
            "Total",
            totals.sales,
            totals.transactions,
            customerCount,
            totals.transactions ? totals.sales / totals.transactions : 0,
            totals.paid,
            totals.partial,
            totals.unpaid,
          ],
        ],
        money: [1, 4, 5, 6, 7],
        int: [2, 3],
        widths: [20, 15, 13, 11, 13, 15, 15, 15],
      },
    ]);
  };

  const chartData = (days ?? []).map((d) => ({ ...d, label: dayLabel(d.date, "MMM d") }));

  return (
    <div className="space-y-6">
      <ReportHeader
        title={title}
        subtitle={formatPeriod(range)}
        loading={loading}
        canExport={hasSales}
        onRefresh={load}
        onPdf={exportPdf}
        onExcel={exportExcel}
      >
        <div>
          <FilterLabel>Period</FilterLabel>
          <ReportPeriodPicker
            preset={preset}
            range={range}
            presets={PRESETS}
            onChange={(p, r) => {
              setPreset(p);
              setRange(r);
            }}
          />
        </div>
      </ReportHeader>

      <KpiGrid items={kpis} loading={loading || !days} />

      <Card className="py-0">
        <CardHeader className="flex flex-col gap-3 pb-2 pt-5 md:flex-row md:items-center md:justify-between">
          <CardTitle className="text-base">Sales per day by payment status</CardTitle>
          <ul className="flex flex-wrap gap-4 text-xs text-gray-600" aria-label="Legend">
            {STATUS_SERIES.map((s) => (
              <li key={s.key} className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
                {s.label}
              </li>
            ))}
          </ul>
        </CardHeader>
        <CardContent className="pb-5">
          {loading || !days ? (
            <Skeleton className="h-72 w-full" />
          ) : !hasSales ? (
            <EmptyState text="No sales in this period." />
          ) : (
            <div
              className="h-72 w-full"
              role="img"
              aria-label="Stacked bar chart of sales per day split into paid, partial and unpaid. The table below lists the same figures."
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="#e7e7e7" />
                  <XAxis
                    dataKey="label"
                    tickLine={false}
                    axisLine={false}
                    tick={{ fontSize: 11, fill: "#6b7280" }}
                    interval="preserveStartEnd"
                    minTickGap={12}
                  />
                  <YAxis
                    tickFormatter={compactPeso}
                    tickLine={false}
                    axisLine={false}
                    width={64}
                    tick={{ fontSize: 12, fill: "#6b7280" }}
                  />
                  <Tooltip cursor={{ fill: "rgba(148,163,184,0.12)" }} content={<DayTooltip />} />
                  {STATUS_SERIES.map((s, i) => (
                    <Bar
                      key={s.key}
                      dataKey={s.key}
                      name={s.label}
                      stackId="status"
                      fill={s.color}
                      stroke="#ffffff"
                      strokeWidth={1}
                      maxBarSize={32}
                      radius={i === STATUS_SERIES.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="py-0">
        <CardContent className="p-5">
          {loading || !days ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : !hasSales ? (
            <EmptyState text="No sales in this period." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-gray-50 text-gray-600">
                    <Th>Date</Th>
                    <Th right>Sales</Th>
                    <Th right>Transactions</Th>
                    <Th right>Customers</Th>
                    <Th right>Avg. sale</Th>
                    <Th right>Paid</Th>
                    <Th right>Partial</Th>
                    <Th right>Unpaid</Th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {days.map((d) => {
                    const quiet = d.transactions === 0;
                    return (
                      <tr key={d.date} className={cn("border-b hover:bg-gray-50", quiet && "text-gray-400")}>
                        <td className="whitespace-nowrap p-3 font-medium">{dayLabel(d.date)}</td>
                        <td className={cn("p-3 text-right", !quiet && "font-semibold text-gray-900")}>
                          {quiet ? "—" : peso(d.sales)}
                        </td>
                        <td className="p-3 text-right">{quiet ? "—" : d.transactions}</td>
                        <td className="p-3 text-right">{quiet ? "—" : d.customers}</td>
                        <td className="p-3 text-right">
                          {quiet ? "—" : peso(d.sales / d.transactions)}
                        </td>
                        <td className="p-3 text-right">{d.paid ? peso(d.paid) : "—"}</td>
                        <td className="p-3 text-right">{d.partial ? peso(d.partial) : "—"}</td>
                        <td className={cn("p-3 text-right", d.unpaid > 0 && "font-medium text-red-600")}>
                          {d.unpaid ? peso(d.unpaid) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="tabular-nums">
                  <tr className="bg-gray-100 font-semibold">
                    <td className="p-3">Total</td>
                    <td className="p-3 text-right">{peso(totals.sales)}</td>
                    <td className="p-3 text-right">{totals.transactions.toLocaleString()}</td>
                    <td className="p-3 text-right">{customerCount.toLocaleString()}</td>
                    <td className="p-3 text-right">
                      {peso(totals.transactions ? totals.sales / totals.transactions : 0)}
                    </td>
                    <td className="p-3 text-right">{peso(totals.paid)}</td>
                    <td className="p-3 text-right">{peso(totals.partial)}</td>
                    <td className="p-3 text-right text-red-600">{peso(totals.unpaid)}</td>
                  </tr>
                </tfoot>
              </table>
              <p className="mt-2 text-xs text-gray-500">
                Paid, Partial and Unpaid show each day&apos;s sales by their payment status today
                and add up to Sales. The Customers total counts each customer once.
                {channel === "consignment" &&
                  " Consignment sales take the status of their consignment."}
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

const DayTooltip = ({ active, payload }: any) => {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload as DayRow;
  return (
    <div className="min-w-48 rounded-lg border bg-white p-3 text-xs shadow-lg">
      <p className="mb-2 font-semibold text-gray-900">
        {format(parseISO(row.date), "EEEE, MMM dd")}
      </p>
      {STATUS_SERIES.map((s) => (
        <div key={s.key} className="flex items-center justify-between gap-4 py-0.5">
          <span className="flex items-center gap-2 text-gray-600">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
            {s.label}
          </span>
          <span className="font-medium tabular-nums text-gray-900">{peso(row[s.key])}</span>
        </div>
      ))}
      <div className="mt-2 flex justify-between gap-4 border-t pt-2">
        <span className="text-gray-600">Sales · {row.transactions} txns</span>
        <span className="font-semibold tabular-nums text-gray-900">{peso(row.sales)}</span>
      </div>
    </div>
  );
};
