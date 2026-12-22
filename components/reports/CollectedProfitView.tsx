"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { marginOf, type CollectedProfitData } from "@/lib/utils/channelProfit";
import { formatDbTime, monthLabel } from "@/lib/utils/reportDates";
import { AlertTriangle, Banknote, PackageMinus, Percent, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { EmptyState, KpiGrid, ShowMore, Th, pct, peso, type Kpi } from "./ReportKit";

const PREVIEW = 200;

const profitClass = (n: number) => (n < 0 ? "text-red-600" : "text-green-700");

/**
 * Overview & Profit on the "Payments received" basis: cash received in the
 * period with the estimated cost and profit of the sales it pays for.
 */
export function CollectedProfitView({
  data,
  loading,
}: {
  data: CollectedProfitData | null;
  loading: boolean;
}) {
  // The result whose rows were expanded; a newly loaded report starts short.
  const [expanded, setExpanded] = useState<CollectedProfitData | null>(null);

  const missing = useMemo(() => {
    const rows = (data?.rows ?? []).filter((r) => r.missingCost);
    return { count: rows.length, amount: rows.reduce((s, r) => s + r.amount, 0) };
  }, [data]);

  if (loading || !data) return <KpiGrid items={[]} loading placeholders={4} />;

  const t = data.totals;
  const rows = expanded === data ? data.rows : data.rows.slice(0, PREVIEW);

  const kpis: Kpi[] = [
    {
      label: "Collected",
      value: peso(t.collected),
      sub: `${t.payments.toLocaleString()} payment${t.payments === 1 ? "" : "s"} received`,
      help: "Cash received in the period by payment date, including payments on sales from earlier periods. This is not the sales total for these dates.",
      icon: Wallet,
      tone: "bg-indigo-50 text-indigo-600",
    },
    {
      label: "Est. cost",
      value: peso(t.cost),
      sub: "Cost of the goods paid for",
      help: "Purchase cost of the goods these payments are for. Each payment takes a share of its sale's cost, so a half payment carries half the cost.",
      icon: PackageMinus,
      tone: "bg-orange-50 text-orange-600",
    },
    {
      label: "Est. profit",
      value: peso(t.profit),
      sub: "Before expenses",
      help: "Collected minus estimated cost. Branch expenses are not deducted.",
      icon: Banknote,
      tone: "bg-emerald-50 text-emerald-600",
      negative: t.profit < 0,
    },
    {
      label: "Margin",
      value: pct(marginOf(t.profit, t.collected)),
      sub: "Est. profit ÷ collected",
      help: "Estimated profit as a percentage of the cash collected.",
      icon: Percent,
      tone: "bg-sky-50 text-sky-600",
      negative: t.profit < 0,
    },
  ];

  return (
    <>
      {missing.count > 0 && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden />
          <p>
            {missing.count.toLocaleString()} payment{missing.count === 1 ? "" : "s"} (
            <span className="font-semibold">{peso(missing.amount)}</span>) include goods with no
            purchase cost, so the profit shown here is higher than actual — see the{" "}
            <span className="font-semibold">Cost Check</span> report.
          </p>
        </div>
      )}

      <KpiGrid items={kpis} loading={false} />

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Monthly summary</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-gray-50 text-gray-600">
                <Th>Month</Th>
                <Th right>Payments</Th>
                <Th right>Collected</Th>
                <Th right>Est. cost</Th>
                <Th right>Est. profit</Th>
                <Th right>Margin</Th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {data.months.map((m) => (
                <tr key={m.month} className="border-b hover:bg-gray-50">
                  <td className="p-3 font-medium">{monthLabel(m.month)}</td>
                  <td className="p-3 text-right">{m.payments.toLocaleString()}</td>
                  <td className="p-3 text-right">{peso(m.collected)}</td>
                  <td className="p-3 text-right">{peso(m.cost)}</td>
                  <td className={cn("p-3 text-right font-medium", profitClass(m.profit))}>{peso(m.profit)}</td>
                  <td className="p-3 text-right">{pct(marginOf(m.profit, m.collected))}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="tabular-nums">
              <tr className="bg-gray-100 font-semibold">
                <td className="p-3">Total</td>
                <td className="p-3 text-right">{t.payments.toLocaleString()}</td>
                <td className="p-3 text-right">{peso(t.collected)}</td>
                <td className="p-3 text-right">{peso(t.cost)}</td>
                <td className={cn("p-3 text-right", profitClass(t.profit))}>{peso(t.profit)}</td>
                <td className="p-3 text-right">{pct(marginOf(t.profit, t.collected))}</td>
              </tr>
            </tfoot>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Payments received</CardTitle>
        </CardHeader>
        <CardContent>
          {data.rows.length === 0 ? (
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
                      <Th>Sale date</Th>
                      <Th>Customer</Th>
                      <Th>Method</Th>
                      <Th right>Collected</Th>
                      <Th right>Est. cost</Th>
                      <Th right>Est. profit</Th>
                      <Th right>Margin</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id} className="border-b hover:bg-gray-50">
                        <td className="whitespace-nowrap p-3">{formatDbTime(r.date, "MMM dd, yyyy HH:mm")}</td>
                        <td className="p-3">{r.source}</td>
                        <td className="p-3 font-medium">{r.reference}</td>
                        <td className="whitespace-nowrap p-3">{formatDbTime(r.saleDate, "MMM dd, yyyy")}</td>
                        <td className="p-3">{r.customer}</td>
                        <td className="p-3">{r.method}</td>
                        <td className="p-3 text-right font-medium tabular-nums">{peso(r.amount)}</td>
                        <td className="p-3 text-right tabular-nums">{peso(r.cost)}</td>
                        <td className={cn("p-3 text-right font-medium tabular-nums", profitClass(r.profit))}>{peso(r.profit)}</td>
                        <td className="p-3 text-right tabular-nums">{pct(marginOf(r.profit, r.amount))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ShowMore shown={rows.length} total={data.rows.length} onClick={() => setExpanded(data)} />
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
}
