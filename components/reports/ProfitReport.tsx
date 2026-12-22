"use client";

import Notfoundpage from "@/components/Notfoundpage";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  CHANNEL_TX_TYPE,
  REPORTABLE_SALE_TYPES,
  type ReportChannel,
} from "@/lib/constants";
import { useAppSelector } from "@/lib/redux/hook";
import { cn } from "@/lib/utils";
import {
  loadCollectedProfit,
  loadProfitDashboard,
  marginOf,
  type CollectedProfitData,
  type ProfitDashboardData,
} from "@/lib/utils/channelProfit";
import {
  PROFIT_SERIES,
  expenseLabel,
  expenseShare,
  exportCollectedExcel,
  exportCollectedPdf,
  exportProfitExcel,
  exportProfitPdf,
  type ProfitSeriesKey,
} from "@/lib/utils/profitReportExport";
import {
  formatDbTime,
  formatPeriod,
  monthLabel,
  presetRange,
  type DateRange,
  type PeriodPreset,
} from "@/lib/utils/reportDates";
import {
  AlertTriangle,
  Banknote,
  Boxes,
  PackageMinus,
  Receipt,
  ShoppingCart,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { CollectedProfitView } from "./CollectedProfitView";
import { ReportPeriodPicker } from "./ReportPeriodPicker";
import {
  ChipGroup,
  EmptyState,
  FilterLabel,
  KpiGrid,
  ReportHeader,
  ShowMore,
  Th,
  pct,
  peso,
  type Kpi,
} from "./ReportKit";

/** What the figures are based on: sales made, or payments received. */
type Basis = "sales" | "collected";
const BASIS_OPTIONS: { value: Basis; label: string }[] = [
  { value: "sales", label: "Sales" },
  { value: "collected", label: "Payments received" },
];

const CHANNEL_TITLE: Record<string, string> = {
  bulk: "Bulk",
  consignment: "Consignment",
  agent: "Agent",
};

const compactPeso = (n: number) => {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `₱${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `₱${(n / 1_000).toFixed(0)}K`;
  return `₱${n.toFixed(0)}`;
};

const fmtDateTime = (v: string) => formatDbTime(v, "MMM dd, yyyy HH:mm");

// Large tables render a first slice; "Show all" reveals the rest.
const DETAIL_PREVIEW = 200;

export const ProfitReport = ({
  channel,
  channels,
}: {
  channel?: ReportChannel;
  // Combine several channels into one report (e.g. bulk + consignment).
  channels?: ReportChannel[];
} = {}) => {
  // Consignment hand-offs are never included: they are goods on loan, not
  // sales, and would double-count once the goods sell as `consignment_sale`.
  const txTypes = useMemo(
    () =>
      channels?.length
        ? channels.map((c) => CHANNEL_TX_TYPE[c])
        : channel
          ? [CHANNEL_TX_TYPE[channel]]
          : REPORTABLE_SALE_TYPES,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [channel, channels?.join(",")]
  );
  const isCombined = (channels?.length ?? 0) > 1;
  const reportName = isCombined
    ? channels!.map((c) => CHANNEL_TITLE[c]).join(" + ")
    : channel
      ? CHANNEL_TITLE[channel]
      : "All channels";
  const title = `Profit Report - ${reportName}`;
  const fileName = `Profit_Report_${reportName.replace(/[^A-Za-z]+/g, "_")}`;

  const user = useAppSelector((state) => state.user.user);
  const selectedBranchId = useAppSelector((state) => state.branch.selectedBranchId);
  const isAdmin = user?.type === "admin" || user?.type === "super admin";

  const [preset, setPreset] = useState<PeriodPreset>("ytd");
  const [range, setRange] = useState<DateRange>(() => presetRange("ytd"));
  const [basis, setBasis] = useState<Basis>("sales");
  const [data, setData] = useState<ProfitDashboardData | null>(null);
  const [collected, setCollected] = useState<CollectedProfitData | null>(null);
  // Only the latest request may update the page, so switching basis or period
  // while a report is loading never leaves an older result on screen.
  const requestId = useRef(0);
  const [loading, setLoading] = useState(false);
  const [hidden, setHidden] = useState<Set<ProfitSeriesKey>>(new Set());
  const [showAllLines, setShowAllLines] = useState(false);
  const [showAllCollections, setShowAllCollections] = useState(false);

  const load = useCallback(async () => {
    if (!isAdmin || !selectedBranchId) return;
    const id = ++requestId.current;
    setLoading(true);
    try {
      const params = { branchId: selectedBranchId, txTypes, range };
      if (basis === "collected") {
        const result = await loadCollectedProfit(params);
        if (id === requestId.current) setCollected(result);
        return;
      }
      const result = await loadProfitDashboard(params);
      if (id !== requestId.current) return;
      setData(result);
      setShowAllLines(false);
      setShowAllCollections(false);
    } catch (err) {
      if (id !== requestId.current) return;
      console.error(err);
      toast.error("Failed to load report");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [isAdmin, selectedBranchId, txTypes, range, basis]);

  useEffect(() => {
    load();
  }, [load]);

  // Lines whose batch has no purchase cost count as 100% profit.
  const noCost = useMemo(() => {
    const lines = (data?.lines ?? []).filter((l) => l.costPrice <= 0 && l.lineTotal > 0);
    return { count: lines.length, sales: lines.reduce((s, l) => s + l.lineTotal, 0) };
  }, [data]);

  if (!isAdmin) return <Notfoundpage />;

  const t = data?.totals;
  const hasSales = !!data && (data.lines.length > 0 || data.collections.length > 0 || data.totals.expenses > 0);

  const isCollected = basis === "collected";

  const doExport = (kind: "pdf" | "excel") => {
    if (isCollected) {
      if (!collected) return;
      const args = { title, fileName, range, data: collected };
      if (kind === "pdf") exportCollectedPdf(args);
      else exportCollectedExcel(args);
      return;
    }
    if (!data) return;
    const args = { title, fileName, range, data, showChannels: isCombined };
    try {
      if (kind === "pdf") exportProfitPdf(args);
      else exportProfitExcel(args);
    } catch (err) {
      console.error(err);
      toast.error("Export failed");
    }
  };

  const kpis: Kpi[] = t
    ? [
        {
          label: "Total sales",
          value: peso(t.sales),
          sub: `${t.transactions.toLocaleString()} transactions`,
          help: "Invoiced total of every sale dated in the period — the same figure the Sales and Daily tabs add up.",
          icon: ShoppingCart,
          tone: "bg-blue-50 text-blue-600",
        },
        {
          label: "Collections",
          value: peso(t.collections),
          sub: "Cash received in period",
          help: isCombined || channel === "consignment"
            ? "Cash received in the period: bulk invoice payments and consignment settlements, by payment date. Includes payments on sales from earlier periods."
            : "Cash received in the period by payment date. Includes payments on sales from earlier periods.",
          icon: Wallet,
          tone: "bg-indigo-50 text-indigo-600",
        },
        {
          label: "Cost of goods",
          value: peso(t.cost),
          sub: "FIFO purchase cost",
          help: "Purchase (FIFO) cost of the items sold: cost price × quantity for each line item.",
          icon: PackageMinus,
          tone: "bg-orange-50 text-orange-600",
        },
        {
          label: "Gross profit",
          value: peso(t.grossProfit),
          sub: `${pct(marginOf(t.grossProfit, t.sales))} gross margin`,
          help: "Total sales minus cost of goods. Margin = gross profit ÷ sales.",
          icon: t.grossProfit >= 0 ? TrendingUp : TrendingDown,
          tone: "bg-emerald-50 text-emerald-600",
          negative: t.grossProfit < 0,
        },
        {
          label: expenseLabel(data!),
          value: peso(t.expenses),
          sub: data!.coversAllChannels
            ? "Branch operating expenses"
            : `${pct(expenseShare(data!))} of ${peso(t.branchExpenses)} branch expenses`,
          help: data!.coversAllChannels
            ? "Operating expenses recorded for this branch in the period (by expense date)."
            : "Expenses are recorded per branch, not per channel. Each month's branch expenses are shared out by this report's share of that month's branch sales, so the channels add up to the branch total instead of each carrying every expense.",
          icon: Receipt,
          tone: "bg-amber-50 text-amber-600",
        },
        {
          label: "Net profit",
          value: peso(t.netProfit),
          sub: `${pct(marginOf(t.netProfit, t.sales))} net margin`,
          help: data!.coversAllChannels
            ? "Gross profit minus branch expenses."
            : "Gross profit minus this report's allocated share of branch expenses.",
          icon: Banknote,
          tone: t.netProfit >= 0 ? "bg-green-50 text-green-700" : "bg-red-50 text-red-600",
          negative: t.netProfit < 0,
        },
        {
          label: "Average sale",
          value: peso(t.transactions > 0 ? t.sales / t.transactions : 0),
          sub: "Per transaction",
          help: "Total sales ÷ number of transactions.",
          icon: TrendingUp,
          tone: "bg-sky-50 text-sky-600",
        },
        {
          label: "Units sold",
          value: data!.lines.reduce((s, l) => s + l.quantity, 0).toLocaleString(),
          sub: `${data!.lines.length.toLocaleString()} line items`,
          help: "Total quantity of all items sold in the period.",
          icon: Boxes,
          tone: "bg-violet-50 text-violet-600",
        },
      ]
    : [];

  const toggleSeries = (key: ProfitSeriesKey) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const chartData = (data?.months ?? []).map((m) => ({
    ...m,
    label: monthLabel(m.month, "MMM yy"),
  }));

  const lines = data?.lines ?? [];
  const collections = data?.collections ?? [];
  const visibleLines = showAllLines ? lines : lines.slice(0, DETAIL_PREVIEW);
  const visibleCollections = showAllCollections
    ? collections
    : collections.slice(0, DETAIL_PREVIEW);

  return (
    <div className="space-y-6">
      {/* HEADER + PERIOD */}
      <ReportHeader
        title={`${reportName} performance`}
        subtitle={
          <>
            {formatPeriod(range)}
            {!isCollected && data && ` · ${data.months.length} month${data.months.length === 1 ? "" : "s"}`}
          </>
        }
        loading={loading}
        canExport={isCollected ? !!collected?.rows.length : hasSales}
        onRefresh={load}
        onPdf={() => doExport("pdf")}
        onExcel={() => doExport("excel")}
      >
        <ReportPeriodPicker
          preset={preset}
          range={range}
          onChange={(p, r) => {
            setPreset(p);
            setRange(r);
          }}
        />
        <div>
          <FilterLabel>Based on</FilterLabel>
          <ChipGroup<Basis>
            label="Report basis"
            value={basis}
            onChange={setBasis}
            options={BASIS_OPTIONS}
          />
        </div>
      </ReportHeader>

      {isCollected ? (
        <CollectedProfitView data={collected} loading={loading} />
      ) : (
      <>

      {!loading && noCost.count > 0 && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
          <p>
            <span className="font-semibold">{peso(noCost.sales)}</span> of sales in this period (
            {noCost.count.toLocaleString()} line{noCost.count === 1 ? "" : "s"}) came from batches with
            no purchase cost, so the whole amount is counted as profit. Profit shown here is higher
            than actual until those costs are entered — see the <span className="font-semibold">Cost Check</span> report.
          </p>
        </div>
      )}

      {/* KPI TILES */}
      <KpiGrid items={kpis} loading={loading || !data} placeholders={8} />

      {/* MONTHLY CHART */}
      <Card>
        <CardHeader className="flex flex-col gap-3 pb-2 md:flex-row md:items-center md:justify-between">
          <CardTitle className="text-base">Monthly performance</CardTitle>
          <div className="flex flex-wrap gap-2" aria-label="Chart series">
            {PROFIT_SERIES.map((s) => {
              const on = !hidden.has(s.key);
              return (
                <button
                  key={s.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleSeries(s.key)}
                  className={cn(
                    "inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border px-3 text-xs font-medium transition-colors",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                    on ? "border-gray-200 bg-white text-gray-700" : "border-dashed border-gray-300 bg-gray-50 text-gray-400 line-through"
                  )}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-sm"
                    style={{ background: on ? s.light : "transparent", border: `1.5px solid ${s.light}` }}
                    aria-hidden
                  />
                  {s.label}
                </button>
              );
            })}
          </div>
        </CardHeader>
        <CardContent>
          {loading || !data ? (
            <Skeleton className="h-80 w-full" />
          ) : !hasSales ? (
            <EmptyState text="No sales, collections or expenses in this period." />
          ) : (
            <div className="h-80 w-full" role="img" aria-label="Bar chart of sales, cost of goods, gross profit and expenses by month. The monthly summary table below lists the same figures.">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} barGap={2} barCategoryGap="18%" margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="currentColor" className="text-gray-200" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: "#6b7280" }} />
                  <YAxis
                    tickFormatter={compactPeso}
                    tickLine={false}
                    axisLine={false}
                    width={64}
                    tick={{ fontSize: 12, fill: "#6b7280" }}
                  />
                  <Tooltip
                    cursor={{ fill: "rgba(148,163,184,0.12)" }}
                    content={<ChartTooltip />}
                  />
                  {PROFIT_SERIES.filter((s) => !hidden.has(s.key)).map((s) => (
                    <Bar
                      key={s.key}
                      dataKey={s.key}
                      name={s.label}
                      fill={s.light}
                      radius={[4, 4, 0, 0]}
                      maxBarSize={36}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      {/* CHANNEL MIX (combined report) */}
      {isCombined && data && hasSales && !loading && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">By channel</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            {data.channels.map((c) => {
              const share = data.totals.sales > 0 ? (c.sales / data.totals.sales) * 100 : 0;
              return (
                <div key={c.type} className="rounded-lg border p-4">
                  <div className="flex items-baseline justify-between">
                    <p className="font-semibold text-gray-900">{c.label}</p>
                    <p className="text-sm text-gray-500">{pct(share)} of sales</p>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-gray-100">
                    <div className="h-full rounded-full bg-blue-600" style={{ width: `${share}%` }} />
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                    <dt className="text-gray-500">Sales</dt>
                    <dd className="text-right font-medium tabular-nums">{peso(c.sales)}</dd>
                    <dt className="text-gray-500">Cost of goods</dt>
                    <dd className="text-right tabular-nums">{peso(c.cost)}</dd>
                    <dt className="text-gray-500">Gross profit</dt>
                    <dd className={cn("text-right font-medium tabular-nums", c.grossProfit < 0 && "text-red-600")}>
                      {peso(c.grossProfit)} <span className="text-xs text-gray-500">({pct(marginOf(c.grossProfit, c.sales))})</span>
                    </dd>
                    <dt className="text-gray-500">Transactions</dt>
                    <dd className="text-right tabular-nums">{c.transactions.toLocaleString()}</dd>
                  </dl>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* TABLES */}
      {data && hasSales && !loading && (
        <Card>
          <CardContent className="p-5">
            <Tabs defaultValue="monthly">
              <TabsList className="h-auto flex-wrap bg-gray-100 p-1">
                <TabsTrigger value="monthly" className="px-4 py-2">Monthly summary</TabsTrigger>
                <TabsTrigger value="lines" className="px-4 py-2">
                  Sales detail <span className="ml-1.5 text-xs text-gray-500">{lines.length.toLocaleString()}</span>
                </TabsTrigger>
                <TabsTrigger value="collections" className="px-4 py-2">
                  Collections <span className="ml-1.5 text-xs text-gray-500">{collections.length.toLocaleString()}</span>
                </TabsTrigger>
              </TabsList>

              <TabsContent value="monthly" className="mt-4">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-gray-50 text-gray-600">
                        <Th>Month</Th>
                        <Th right>Txns</Th>
                        <Th right>Sales</Th>
                        <Th right>Cost of goods</Th>
                        <Th right>Gross profit</Th>
                        <Th right>Margin</Th>
                        <Th right>Collections</Th>
                        <Th right>{expenseLabel(data)}</Th>
                        <Th right>Net profit</Th>
                      </tr>
                    </thead>
                    <tbody className="tabular-nums">
                      {data.months.map((m) => (
                        <tr key={m.month} className="border-b hover:bg-gray-50">
                          <td className="p-3 font-medium">{monthLabel(m.month)}</td>
                          <td className="p-3 text-right">{m.transactions}</td>
                          <td className="p-3 text-right">{peso(m.sales)}</td>
                          <td className="p-3 text-right">{peso(m.cost)}</td>
                          <td className={cn("p-3 text-right font-medium", m.grossProfit < 0 && "text-red-600")}>{peso(m.grossProfit)}</td>
                          <td className="p-3 text-right">{pct(marginOf(m.grossProfit, m.sales))}</td>
                          <td className="p-3 text-right">{peso(m.collections)}</td>
                          <td className="p-3 text-right">{peso(m.expenses)}</td>
                          <td className={cn("p-3 text-right font-semibold", m.netProfit < 0 ? "text-red-600" : "text-green-700")}>{peso(m.netProfit)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="tabular-nums">
                      <tr className="bg-gray-100 font-semibold">
                        <td className="p-3">Total</td>
                        <td className="p-3 text-right">{t!.transactions}</td>
                        <td className="p-3 text-right">{peso(t!.sales)}</td>
                        <td className="p-3 text-right">{peso(t!.cost)}</td>
                        <td className="p-3 text-right">{peso(t!.grossProfit)}</td>
                        <td className="p-3 text-right">{pct(marginOf(t!.grossProfit, t!.sales))}</td>
                        <td className="p-3 text-right">{peso(t!.collections)}</td>
                        <td className="p-3 text-right">{peso(t!.expenses)}</td>
                        <td className={cn("p-3 text-right", t!.netProfit < 0 ? "text-red-600" : "text-green-700")}>{peso(t!.netProfit)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </TabsContent>

              <TabsContent value="lines" className="mt-4">
                {lines.length === 0 ? (
                  <EmptyState text="No sales in this period." />
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b bg-gray-50 text-gray-600">
                            <Th>Date</Th>
                            <Th>Transaction #</Th>
                            {isCombined && <Th>Type</Th>}
                            <Th>Customer</Th>
                            <Th>Product</Th>
                            <Th right>Qty</Th>
                            <Th right>Price</Th>
                            <Th right>Unit cost</Th>
                            <Th right>Line total</Th>
                            <Th right>Profit</Th>
                            <Th right>Margin</Th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleLines.map((l, i) => (
                            <tr key={`${l.txId}-${i}`} className="border-b hover:bg-gray-50">
                              <td className="whitespace-nowrap p-3">{fmtDateTime(l.date)}</td>
                              <td className="p-3 font-medium">{l.transactionNumber}</td>
                              {isCombined && <td className="p-3">{l.type}</td>}
                              <td className="p-3">{l.customer}</td>
                              <td className="p-3">{l.product}</td>
                              <td className="p-3 text-right tabular-nums">{l.quantity}</td>
                              <td className="p-3 text-right tabular-nums">{peso(l.price)}</td>
                              <td className="p-3 text-right tabular-nums">{peso(l.costPrice)}</td>
                              <td className="p-3 text-right font-medium tabular-nums">{peso(l.lineTotal)}</td>
                              <td className={cn("p-3 text-right font-medium tabular-nums", l.profit < 0 ? "text-red-600" : "text-green-700")}>{peso(l.profit)}</td>
                              <td className="p-3 text-right tabular-nums">{pct(marginOf(l.profit, l.lineTotal))}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <ShowMore
                      shown={visibleLines.length}
                      total={lines.length}
                      onClick={() => setShowAllLines(true)}
                    />
                  </>
                )}
              </TabsContent>

              <TabsContent value="collections" className="mt-4">
                {collections.length === 0 ? (
                  <EmptyState text="No payments received in this period." />
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b bg-gray-50 text-gray-600">
                            <Th>Payment date</Th>
                            <Th>Source</Th>
                            <Th>Reference</Th>
                            <Th>Customer</Th>
                            <Th>Method</Th>
                            <Th right>Amount</Th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleCollections.map((c) => (
                            <tr key={c.id} className="border-b hover:bg-gray-50">
                              <td className="whitespace-nowrap p-3">{fmtDateTime(c.date)}</td>
                              <td className="p-3">{c.source}</td>
                              <td className="p-3 font-medium">{c.reference}</td>
                              <td className="p-3">{c.customer}</td>
                              <td className="p-3">{c.method}</td>
                              <td className="p-3 text-right font-medium tabular-nums">{peso(c.amount)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <ShowMore
                      shown={visibleCollections.length}
                      total={collections.length}
                      onClick={() => setShowAllCollections(true)}
                    />
                  </>
                )}
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      )}
      </>
      )}
    </div>
  );
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ChartTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="min-w-48 rounded-lg border bg-white p-3 text-xs shadow-lg">
      <p className="mb-2 font-semibold text-gray-900">{label}</p>
      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
      {payload.map((p: any) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-4 py-0.5">
          <span className="flex items-center gap-2 text-gray-600">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: p.fill }} aria-hidden />
            {p.name}
          </span>
          <span className="font-medium tabular-nums text-gray-900">{peso(p.value)}</span>
        </div>
      ))}
      <div className="mt-2 flex justify-between gap-4 border-t pt-2">
        <span className="text-gray-600">Net profit</span>
        <span className={cn("font-semibold tabular-nums", row.netProfit < 0 ? "text-red-600" : "text-green-700")}>
          {peso(row.netProfit)}
        </span>
      </div>
    </div>
  );
};
