/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { dayKeyBoundsUtc, fetchAllResult } from "@/lib/utils/reportDates";
import { Button } from "@/components/ui/button";
import { REPORTABLE_SALE_TYPES } from "@/lib/constants";
import { useAppSelector } from "@/lib/redux/hook";
import { supabase } from "@/lib/supabase/client";
import {
  endOfMonth,
  endOfWeek,
  format,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { exportReportPdf } from "@/lib/utils/reportPdf";
import {
  CreditCard,
  DollarSign,
  Download,
  Loader2,
  RefreshCw,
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

export const PaymentMethodReport = () => {
  const selectedBranchId = useAppSelector(
    (state) => state.branch.selectedBranchId
  );
  const [loading, setLoading] = useState(false);
  const [dateRange, setDateRange] = useState("month");
  const [startDate, setStartDate] = useState(startOfMonth(new Date()));
  const [endDate, setEndDate] = useState(endOfMonth(new Date()));
  const [reportData, setReportData] = useState<any[]>([]);
  const [summary, setSummary] = useState({
    totalSales: 0,
    totalTransactions: 0,
  });

  // Update date range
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

  const fetchData = async () => {
    if (!selectedBranchId) {
      toast.error("Please select a branch");
      return;
    }

    setLoading(true);

    // Format dates in local timezone to avoid UTC conversion issues
    const formatLocalDate = (date: Date) => {
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, "0");
      const day = String(date.getDate()).padStart(2, "0");
      return `${year}-${month}-${day}`;
    };

    const start = formatLocalDate(startDate);
    const end = formatLocalDate(endDate);
    // Exact UTC bounds for the local days — see lib/utils/dbTime.ts.
    const { from: utcFrom, to: utcTo } = dayKeyBoundsUtc(start, end);

    try {
      const { data: transactions, error } = await fetchAllResult(() =>
        supabase
          .from("transactions")
          .select("id, total_amount, payment_type, payment_status, created_at")
          .eq("branch_id", selectedBranchId)
          // Exclude consignment hand-off transactions (goods on loan, not sales)
          .in("transaction_type", REPORTABLE_SALE_TYPES)
          .gte("created_at", utcFrom)
          .lte("created_at", utcTo)
          .order("id", { ascending: true })
      );

      if (error) throw error;

      // Group by payment type
      const paymentMap = new Map<string, any>();

      transactions?.forEach((tx: any) => {
        const paymentType = tx.payment_type || "Unknown";
        if (!paymentMap.has(paymentType)) {
          paymentMap.set(paymentType, {
            paymentType,
            totalAmount: 0,
            transactionCount: 0,
            paid: 0,
            unpaid: 0,
            partial: 0,
          });
        }

        const item = paymentMap.get(paymentType)!;
        item.totalAmount += Number(tx.total_amount) || 0;
        item.transactionCount += 1;

        if (tx.payment_status === "Paid")
          item.paid += Number(tx.total_amount) || 0;
        if (tx.payment_status === "Unpaid")
          item.unpaid += Number(tx.total_amount) || 0;
        if (tx.payment_status === "Partial")
          item.partial += Number(tx.total_amount) || 0;
      });

      const data = Array.from(paymentMap.values()).sort(
        (a, b) => b.totalAmount - a.totalAmount
      );
      setReportData(data);

      const totalSales = data.reduce((sum, d) => sum + d.totalAmount, 0);
      const totalTransactions = data.reduce(
        (sum, d) => sum + d.transactionCount,
        0
      );

      setSummary({ totalSales, totalTransactions });
    } catch (err) {
      console.error(err);
      toast.error("Failed to load data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedBranchId) {
      fetchData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startDate, endDate, selectedBranchId]);

  const exportPdf = () => {
    const money = (n: number) =>
      Number(n || 0).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

    exportReportPdf({
      title: "Payment Method Report",
      fileName: "payment_method_report",
      meta: [
        `Period: ${format(startDate, "MMM dd, yyyy")} - ${format(
          endDate,
          "MMM dd, yyyy"
        )}`,
      ],
      columns: [
        "Payment Method",
        "Total Amount",
        "Transactions",
        "Paid",
        "Unpaid",
        "Partial",
        "Average Transaction",
      ],
      numericColumns: [1, 2, 3, 4, 5, 6],
      rows: reportData.map((item) => [
        item.paymentType,
        money(item.totalAmount),
        item.transactionCount,
        money(item.paid),
        money(item.unpaid),
        money(item.partial),
        money(
          item.transactionCount > 0
            ? item.totalAmount / item.transactionCount
            : 0
        ),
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
                  onClick={fetchData}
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
                  Generate
                </Button>
                {reportData.length > 0 && (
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

      {/* SUMMARY */}
      {reportData.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-1">
                    <p className="text-sm text-gray-500">Total Sales</p>
                    <CardInfo
                      label="Total Sales"
                      text="Sum of the transaction totals across all payment methods for the selected period."
                    />
                  </div>
                  <p className="text-2xl font-bold">
                    ₱
                    {summary.totalSales.toLocaleString("en-US", {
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
                    <p className="text-sm text-gray-500">Total Transactions</p>
                    <CardInfo
                      label="Total Transactions"
                      text="The number of transactions in the selected period, across all payment methods."
                    />
                  </div>
                  <p className="text-2xl font-bold">
                    {summary.totalTransactions}
                  </p>
                </div>
                <CreditCard className="h-8 w-8 text-blue-500" />
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* REPORT TABLE */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Payment Method Breakdown</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center items-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
            </div>
          ) : reportData.length === 0 ? (
            <div className="text-center py-12">
              <p className="text-gray-500">No data found.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="p-3 text-left font-semibold">
                      Payment Method
                    </th>
                    <th className="p-3 text-right font-semibold">
                      Total Amount
                    </th>
                    <th className="p-3 text-right font-semibold">
                      Transactions
                    </th>
                    <th className="p-3 text-right font-semibold">Paid</th>
                    <th className="p-3 text-right font-semibold">Unpaid</th>
                    <th className="p-3 text-right font-semibold">Partial</th>
                    <th className="p-3 text-right font-semibold">
                      Avg. Transaction
                    </th>
                    <th className="p-3 text-right font-semibold">% of Total</th>
                  </tr>
                </thead>
                <tbody>
                  {reportData.map((item, idx) => {
                    const percentage =
                      summary.totalSales > 0
                        ? (item.totalAmount / summary.totalSales) * 100
                        : 0;
                    const avgTransaction =
                      item.transactionCount > 0
                        ? item.totalAmount / item.transactionCount
                        : 0;

                    return (
                      <tr key={idx} className="border-b hover:bg-gray-50">
                        <td className="p-3 font-medium">{item.paymentType}</td>
                        <td className="p-3 text-right font-semibold">
                          ₱
                          {item.totalAmount.toLocaleString("en-US", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </td>
                        <td className="p-3 text-right">
                          {item.transactionCount}
                        </td>
                        <td className="p-3 text-right text-green-600">
                          ₱
                          {item.paid.toLocaleString("en-US", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </td>
                        <td className="p-3 text-right text-red-600">
                          ₱
                          {item.unpaid.toLocaleString("en-US", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </td>
                        <td className="p-3 text-right text-orange-600">
                          ₱
                          {item.partial.toLocaleString("en-US", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </td>
                        <td className="p-3 text-right">
                          ₱
                          {avgTransaction.toLocaleString("en-US", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </td>
                        <td className="p-3 text-right font-semibold">
                          {percentage.toFixed(2)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
