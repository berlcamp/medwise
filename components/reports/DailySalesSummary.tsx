/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { Button } from "@/components/ui/button";
import { useAppSelector } from "@/lib/redux/hook";
import { supabase } from "@/lib/supabase/client";
import {
  REPORTABLE_SALE_TYPES,
  CHANNEL_TX_TYPE,
  type ReportChannel,
} from "@/lib/constants";
import {
  endOfMonth,
  endOfWeek,
  format,
  parseISO,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { exportReportPdf } from "@/lib/utils/reportPdf";
import {
  fetchAllRows,
  localDayKey,
  inLocalRange,
  paddedBounds,
} from "@/lib/utils/reportDates";
import {
  fetchConsignmentsForSales,
  saleStatusOf,
} from "@/lib/utils/consignmentPayments";
import {
  DollarSign,
  Download,
  Loader2,
  RefreshCw,
  ShoppingCart,
  TrendingUp,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { CardInfo } from "./CardInfo";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select";

export const DailySalesSummary = ({
  channel,
}: {
  channel?: ReportChannel;
} = {}) => {
  const selectedBranchId = useAppSelector(
    (state) => state.branch.selectedBranchId
  );
  const [loading, setLoading] = useState(false);
  const [dateRange, setDateRange] = useState("week"); // week, month, custom
  const [startDate, setStartDate] = useState(
    startOfWeek(new Date(), { weekStartsOn: 1 })
  );
  const [endDate, setEndDate] = useState(
    endOfWeek(new Date(), { weekStartsOn: 1 })
  );
  const [summary, setSummary] = useState<any[]>([]);
  const [totals, setTotals] = useState({
    totalSales: 0,
    totalTransactions: 0,
    totalCustomers: 0,
    averageTransaction: 0,
  });

  // Update date range based on selection
  useEffect(() => {
    const today = new Date();
    if (dateRange === "week") {
      setStartDate(startOfWeek(today, { weekStartsOn: 1 }));
      setEndDate(endOfWeek(today, { weekStartsOn: 1 }));
    } else if (dateRange === "month") {
      setStartDate(startOfMonth(today));
      setEndDate(endOfMonth(today));
    }
  }, [dateRange]);

  const fetchSummary = async () => {
    if (!selectedBranchId) {
      toast.error("Please select a branch");
      return;
    }

    setLoading(true);

    // Padded query window, then kept by the local day each row displays as —
    // see lib/utils/reportDates.ts. Every page is read, not just the first 1000.
    const period = { startDate, endDate };
    const { from, to } = paddedBounds(period);

    try {
      // Consignment sales need `consignment_id` (migration 023) to find the
      // ledger their payments live in; `*` also keeps this working on a
      // database where that migration has not been applied yet.
      const columns =
        channel === "consignment"
          ? "*"
          : `
          id,
          transaction_number,
          total_amount,
          customer_id,
          customer_name,
          created_at,
          payment_status,
          transaction_type
        `;

      const transactions = (
        await fetchAllRows(() =>
          supabase
            .from("transactions")
            .select(columns)
            .eq("branch_id", selectedBranchId)
            // Exclude consignment hand-off transactions (goods on loan, not sales)
            .in(
              "transaction_type",
              channel ? [CHANNEL_TX_TYPE[channel]] : REPORTABLE_SALE_TYPES
            )
            .gte("created_at", from)
            .lte("created_at", to)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
        )
      ).filter((t: any) => inLocalRange(t.created_at, period));

      // Consignment sales are settled against their consignment, not against
      // the sale row (whose payment_status stays 'Pending' forever), so the
      // paid / unpaid split for that channel is read off the consignment ledger.
      const consignments = await fetchConsignmentsForSales(
        (transactions as any[]) || []
      );

      // Group by date
      const dailyMap = new Map<string, any>();

      (transactions as any[])?.forEach((tx: any) => {
        const date = localDayKey(tx.created_at);
        if (!dailyMap.has(date)) {
          dailyMap.set(date, {
            date,
            sales: 0,
            transactions: 0,
            customers: new Set(),
            paid: 0,
            unpaid: 0,
            bulk: 0,
          });
        }

        const day = dailyMap.get(date)!;
        day.sales += Number(tx.total_amount) || 0;
        day.transactions += 1;
        if (tx.customer_id) day.customers.add(tx.customer_id);
        const status = saleStatusOf(tx, consignments);
        if (status === "Paid") day.paid += Number(tx.total_amount) || 0;
        if (status === "Unpaid") day.unpaid += Number(tx.total_amount) || 0;
        if (tx.transaction_type === "bulk")
          day.bulk += Number(tx.total_amount) || 0;
      });

      const summaryData = Array.from(dailyMap.values())
        .map((day) => ({
          ...day,
          customers: day.customers.size,
          averageTransaction:
            day.transactions > 0 ? day.sales / day.transactions : 0,
        }))
        .sort((a, b) => a.date.localeCompare(b.date));

      setSummary(summaryData);

      // Calculate totals
      const totalSales = summaryData.reduce((sum, d) => sum + d.sales, 0);
      const totalTransactions = summaryData.reduce(
        (sum, d) => sum + d.transactions,
        0
      );
      const totalCustomers = new Set(
        transactions?.map((t: any) => t.customer_id).filter(Boolean) || []
      ).size;
      const averageTransaction =
        totalTransactions > 0 ? totalSales / totalTransactions : 0;

      setTotals({
        totalSales,
        totalTransactions,
        totalCustomers,
        averageTransaction,
      });
    } catch (err) {
      console.error(err);
      toast.error("Failed to load summary");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedBranchId) {
      fetchSummary();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startDate, endDate, selectedBranchId, channel]);

  const exportPdf = () => {
    const money = (n: number) =>
      Number(n || 0).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

    exportReportPdf({
      title: "Daily Sales Summary",
      fileName: "daily_sales_summary",
      meta: [
        `Period: ${format(startDate, "MMM dd, yyyy")} - ${format(
          endDate,
          "MMM dd, yyyy"
        )}`,
      ],
      summary: [
        { label: "Total Sales", value: money(totals.totalSales) },
        { label: "Transactions", value: String(totals.totalTransactions) },
        { label: "Customers", value: String(totals.totalCustomers) },
        { label: "Avg. Transaction", value: money(totals.averageTransaction) },
      ],
      columns: [
        "Date",
        "Total Sales",
        "Transactions",
        "Customers",
        "Avg. Transaction",
        "Paid Amount",
        "Unpaid Amount",
        "Bulk Sales",
      ],
      numericColumns: [1, 2, 3, 4, 5, 6, 7],
      rows: summary.map((day) => [
        format(parseISO(day.date), "MMM dd, yyyy"),
        money(day.sales),
        day.transactions,
        day.customers,
        money(day.averageTransaction),
        money(day.paid),
        money(day.unpaid),
        money(day.bulk),
      ]),
    });
  };

  return (
    <div className="space-y-6">
      {/* FILTERS */}
      <Card className="border shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-lg font-semibold">
            Report Filters
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700">
                Period
              </label>
              <Select value={dateRange} onValueChange={setDateRange}>
                <SelectTrigger className="h-10 w-full">
                  <SelectValue
                    placeholder="Select period"
                    className="truncate"
                  />
                </SelectTrigger>
                <SelectContent className="max-w-[var(--radix-select-trigger-width)]">
                  <SelectItem value="week" className="truncate">
                    This Week
                  </SelectItem>
                  <SelectItem value="month" className="truncate">
                    This Month
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5 flex flex-col justify-end">
              <div className="flex gap-2">
                <Button
                  onClick={fetchSummary}
                  variant="blue"
                  size="sm"
                  disabled={loading}
                  className="flex-1 md:flex-initial"
                >
                  {loading ? (
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  ) : (
                    <RefreshCw className="h-4 w-4 mr-2" />
                  )}
                  Refresh
                </Button>
                {summary.length > 0 && (
                  <Button onClick={exportPdf} variant="green" size="sm">
                    <Download className="h-4 w-4 mr-2" />
                    Export
                  </Button>
                )}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* SUMMARY CARDS */}
      {summary.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-1">
                    <p className="text-sm text-gray-500">Total Sales</p>
                    <CardInfo
                      label="Total Sales"
                      text="Sum of the transaction totals for the selected period and channel."
                    />
                  </div>
                  <p className="text-2xl font-bold">
                    ₱
                    {totals.totalSales.toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </p>
                </div>
                <DollarSign className="h-8 w-8 text-green-500" />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-1">
                    <p className="text-sm text-gray-500">Transactions</p>
                    <CardInfo
                      label="Transactions"
                      text="The total number of transactions in the selected period."
                    />
                  </div>
                  <p className="text-2xl font-bold">
                    {totals.totalTransactions}
                  </p>
                </div>
                <ShoppingCart className="h-8 w-8 text-blue-500" />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-1">
                    <p className="text-sm text-gray-500">Customers</p>
                    <CardInfo
                      label="Customers"
                      text="The number of distinct customers with at least one transaction in the selected period."
                    />
                  </div>
                  <p className="text-2xl font-bold">{totals.totalCustomers}</p>
                </div>
                <Users className="h-8 w-8 text-purple-500" />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-1">
                    <p className="text-sm text-gray-500">Avg. Transaction</p>
                    <CardInfo
                      label="Avg. Transaction"
                      text="Total Sales divided by the number of transactions — the average value per transaction."
                    />
                  </div>
                  <p className="text-2xl font-bold">
                    ₱
                    {totals.averageTransaction.toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </p>
                </div>
                <TrendingUp className="h-8 w-8 text-orange-500" />
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* SUMMARY TABLE */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Daily Sales Summary</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center items-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
            </div>
          ) : summary.length === 0 ? (
            <div className="text-center py-12">
              <p className="text-gray-500">
                No data found for selected period.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="p-3 text-left font-semibold">Date</th>
                    <th className="p-3 text-right font-semibold">
                      Total Sales
                    </th>
                    <th className="p-3 text-right font-semibold">
                      Transactions
                    </th>
                    <th className="p-3 text-right font-semibold">Customers</th>
                    <th className="p-3 text-right font-semibold">
                      Avg. Transaction
                    </th>
                    <th className="p-3 text-right font-semibold">Paid</th>
                    <th className="p-3 text-right font-semibold">Unpaid</th>
                    <th className="p-3 text-right font-semibold">Bulk</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.map((day, idx) => (
                    <tr key={idx} className="border-b hover:bg-gray-50">
                      <td className="p-3 font-medium">
                        {format(parseISO(day.date), "MMM dd, yyyy")}
                      </td>
                      <td className="p-3 text-right font-semibold">
                        ₱
                        {day.sales.toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                      <td className="p-3 text-right">{day.transactions}</td>
                      <td className="p-3 text-right">{day.customers}</td>
                      <td className="p-3 text-right">
                        ₱
                        {day.averageTransaction.toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                      <td className="p-3 text-right text-green-600">
                        ₱
                        {day.paid.toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                      <td className="p-3 text-right text-red-600">
                        ₱
                        {day.unpaid.toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                      <td className="p-3 text-right">
                        ₱
                        {day.bulk.toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
