"use client";

import Notfoundpage from "@/components/Notfoundpage";
import { Button } from "@/components/ui/button";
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
  loadProfitDashboard,
  marginOf,
  type ProfitDashboardData,
} from "@/lib/utils/channelProfit";
import {
  PROFIT_SERIES,
  expenseLabel,
  expenseShare,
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
  Banknote,
  Boxes,
  FileSpreadsheet,
  FileText,
  Loader2,
  type LucideIcon,
  PackageMinus,
  Receipt,
  RefreshCw,
  ShoppingCart,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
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
import { CardInfo } from "./CardInfo";
import { ReportPeriodPicker } from "./ReportPeriodPicker";

const CHANNEL_TITLE: Record<string, string> = {
  bulk: "Bulk",
  consignment: "Consignment",
  agent: "Agent",
};

const peso = (n: number) =>
  `₱${Number(n || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const compactPeso = (n: number) => {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `₱${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `₱${(n / 1_000).toFixed(0)}K`;
  return `₱${n.toFixed(0)}`;
};

const pct = (n: number) => `${n.toFixed(2)}%`;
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
  const [data, setData] = useState<ProfitDashboardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [hidden, setHidden] = useState<Set<ProfitSeriesKey>>(new Set());
  const [showAllLines, setShowAllLines] = useState(false);
  const [showAllCollections, setShowAllCollections] = useState(false);

  const load = useCallback(async () => {
    if (!isAdmin || !selectedBranchId) return;
    setLoading(true);
    try {
      const result = await loadProfitDashboard({
        branchId: selectedBranchId,
        txTypes,
        range,
      });
      setData(result);
      setShowAllLines(false);
      setShowAllCollections(false);
    } catch (err) {
      console.error(err);
      toast.error("Failed to load report");
    } finally {
      setLoading(false);
    }
  }, [isAdmin, selectedBranchId, txTypes, range]);

  useEffect(() => {
    load();
  }, [load]);

  if (!isAdmin) return <Notfoundpage />;

  const t = data?.totals;
  const hasSales = !!data && (data.lines.length > 0 || data.collections.length > 0 || data.totals.expenses > 0);

  const doExport = (kind: "pdf" | "excel") => {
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

  const kpis: {
    label: string;
    value: string;
    sub?: string;
    help: string;
    icon: LucideIcon;
    tone: string;
    negative?: boolean;
  }[] = t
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
      <Card className="border py-0 shadow-sm">
        <CardContent className="space-y-4 p-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">
                {reportName} performance
              </h2>
              <p className="text-sm text-gray-500">
                {formatPeriod(range)}
                {data && ` · ${data.months.length} month${data.months.length === 1 ? "" : "s"}`}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={load}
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
                onClick={() => doExport("pdf")}
                disabled={loading || !hasSales}
              >
                <FileText className="h-4 w-4" />
                Download PDF
              </Button>
              <Button
                variant="green"
                size="sm"
                onClick={() => doExport("excel")}
                disabled={loading || !hasSales}
              >
                <FileSpreadsheet className="h-4 w-4" />
                Download Excel
              </Button>
            </div>
          </div>
          <ReportPeriodPicker
            preset={preset}
            range={range}
            onChange={(p, r) => {
              setPreset(p);
              setRange(r);
            }}
          />
        </CardContent>
      </Card>

      {/* KPI TILES */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-busy={loading}>
        {loading || !data
          ? Array.from({ length: 8 }).map((_, i) => (
              <Card key={i} className="py-0">
                <CardContent className="space-y-3 p-5">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-7 w-36" />
                  <Skeleton className="h-3 w-28" />
                </CardContent>
              </Card>
            ))
          : kpis.map((k) => {
              const Icon = k.icon;
              return (
                <Card key={k.label} className="py-0 transition-shadow hover:shadow-md">
                  <CardContent className="p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1">
                          <p className="text-sm font-medium text-gray-500">{k.label}</p>
                          <CardInfo label={k.label} text={k.help} />
                        </div>
                        <p
                          className={cn(
                            "mt-1 truncate text-2xl font-bold tabular-nums text-gray-900",
                            k.negative && "text-red-600"
                          )}
                        >
                          {k.value}
                        </p>
                        {k.sub && (
                          <p className="mt-0.5 text-xs text-gray-500">
                            {k.negative && <span className="font-semibold text-red-600">Loss · </span>}
                            {k.sub}
                          </p>
                        )}
                      </div>
                      <div className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-lg", k.tone)}>
                        <Icon className="h-5 w-5" aria-hidden />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
      </div>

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
            <EmptyState />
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
    </div>
  );
};

const Th = ({ children, right }: { children: React.ReactNode; right?: boolean }) => (
  <th className={cn("whitespace-nowrap p-3 font-semibold", right ? "text-right" : "text-left")}>
    {children}
  </th>
);

const EmptyState = ({ text = "No sales, collections or expenses in this period." }: { text?: string }) => (
  <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
    <ShoppingCart className="h-8 w-8 text-gray-300" aria-hidden />
    <p className="text-sm text-gray-500">{text}</p>
    <p className="text-xs text-gray-400">Try a longer period above.</p>
  </div>
);

const ShowMore = ({ shown, total, onClick }: { shown: number; total: number; onClick: () => void }) =>
  shown < total ? (
    <div className="mt-3 flex items-center justify-between text-sm text-gray-500">
      <span>
        Showing {shown.toLocaleString()} of {total.toLocaleString()}. Downloads always include every row.
      </span>
      <Button variant="outline" size="sm" onClick={onClick}>
        Show all
      </Button>
    </div>
  ) : null;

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
