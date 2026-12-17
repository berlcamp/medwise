/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { dayKeyBoundsUtc, fetchAllResult } from "@/lib/utils/reportDates";
import { parseDbTime } from "@/lib/utils/dbTime";
import { Button } from "@/components/ui/button";
import { REPORTABLE_SALE_TYPES } from "@/lib/constants";
import { useAppSelector } from "@/lib/redux/hook";
import { supabase } from "@/lib/supabase/client";
import { endOfMonth, format, startOfMonth } from "date-fns";
import { exportReportPdf } from "@/lib/utils/reportPdf";
import { Download, Loader2, RefreshCw, Search } from "lucide-react";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { Input } from "../ui/input";

export const CustomerSalesReport = () => {
  const selectedBranchId = useAppSelector(
    (state) => state.branch.selectedBranchId
  );
  const [loading, setLoading] = useState(false);
  const [startDate, setStartDate] = useState(startOfMonth(new Date()));
  const [endDate, setEndDate] = useState(endOfMonth(new Date()));
  const [reportData, setReportData] = useState<any[]>([]);
  const [search, setSearch] = useState("");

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
          .select(
            `
            id,
            customer_id,
            customer_name,
            total_amount,
            payment_status,
            created_at,
            transaction_items(quantity, price, total)
          `
          )
          .eq("branch_id", selectedBranchId)
          // Exclude consignment hand-off transactions (goods on loan, not sales)
          .in("transaction_type", REPORTABLE_SALE_TYPES)
          .gte("created_at", utcFrom)
          .lte("created_at", utcTo)
          .not("customer_id", "is", null)
          .order("id", { ascending: true })
      );

      if (error) throw error;

      // Group by customer
      const customerMap = new Map<number, any>();

      transactions?.forEach((tx: any) => {
        const customerId = tx.customer_id;
        if (!customerId) return;

        if (!customerMap.has(customerId)) {
          customerMap.set(customerId, {
            customerId,
            customerName: tx.customer_name || "Unknown",
            totalAmount: 0,
            transactionCount: 0,
            itemCount: 0,
            paid: 0,
            unpaid: 0,
            partial: 0,
            lastTransactionDate: null,
          });
        }

        const customer = customerMap.get(customerId)!;
        customer.totalAmount += Number(tx.total_amount) || 0;
        customer.transactionCount += 1;
        customer.itemCount +=
          tx.transaction_items?.reduce(
            (sum: number, item: any) => sum + (item.quantity || 0),
            0
          ) || 0;

        if (tx.payment_status === "Paid")
          customer.paid += Number(tx.total_amount) || 0;
        if (tx.payment_status === "Unpaid")
          customer.unpaid += Number(tx.total_amount) || 0;
        if (tx.payment_status === "Partial")
          customer.partial += Number(tx.total_amount) || 0;

        const txDate = parseDbTime(tx.created_at);
        if (
          !customer.lastTransactionDate ||
          txDate > customer.lastTransactionDate
        ) {
          customer.lastTransactionDate = txDate;
        }
      });

      const data = Array.from(customerMap.values())
        .map((c) => ({
          ...c,
          averageTransaction:
            c.transactionCount > 0 ? c.totalAmount / c.transactionCount : 0,
        }))
        .sort((a, b) => b.totalAmount - a.totalAmount);

      setReportData(data);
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

  const filteredData = reportData.filter((c) =>
    c.customerName.toLowerCase().includes(search.toLowerCase())
  );

  const exportPdf = () => {
    const money = (n: number) =>
      Number(n || 0).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

    exportReportPdf({
      title: "Customer Sales Report",
      fileName: "customer_sales_report",
      meta: [
        `Period: ${format(startDate, "MMM dd, yyyy")} - ${format(
          endDate,
          "MMM dd, yyyy"
        )}`,
      ],
      columns: [
        "Customer Name",
        "Total Sales",
        "Transactions",
        "Items Purchased",
        "Paid",
        "Unpaid",
        "Partial",
        "Average Transaction",
        "Last Transaction",
      ],
      numericColumns: [1, 2, 3, 4, 5, 6, 7],
      rows: filteredData.map((item) => [
        item.customerName,
        money(item.totalAmount),
        item.transactionCount,
        item.itemCount,
        money(item.paid),
        money(item.unpaid),
        money(item.partial),
        money(item.averageTransaction),
        item.lastTransactionDate
          ? format(item.lastTransactionDate, "MMM dd, yyyy")
          : "-",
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
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700">
                Start Date
              </label>
              <Input
                type="date"
                className="h-10 w-full"
                value={format(startDate, "yyyy-MM-dd")}
                onChange={(e) => setStartDate(new Date(e.target.value))}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700">
                End Date
              </label>
              <Input
                type="date"
                className="h-10 w-full"
                value={format(endDate, "yyyy-MM-dd")}
                onChange={(e) => setEndDate(new Date(e.target.value))}
              />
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
                {filteredData.length > 0 && (
                  <Button onClick={exportPdf} variant="green" size="sm">
                    <Download className="h-4 w-4 mr-2" />
                    Export
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* Search */}
          <div className="pt-2 border-t">
            <label className="text-sm font-medium text-gray-700 mb-2 block">
              Search Customer
            </label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
              <Input
                placeholder="Search customer name..."
                className="pl-10 h-10"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* REPORT TABLE */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Customer Sales Report</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center items-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
            </div>
          ) : filteredData.length === 0 ? (
            <div className="text-center py-12">
              <p className="text-gray-500">No customer data found.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="p-3 text-left font-semibold">Customer</th>
                    <th className="p-3 text-right font-semibold">
                      Total Sales
                    </th>
                    <th className="p-3 text-right font-semibold">
                      Transactions
                    </th>
                    <th className="p-3 text-right font-semibold">Items</th>
                    <th className="p-3 text-right font-semibold">Paid</th>
                    <th className="p-3 text-right font-semibold">Unpaid</th>
                    <th className="p-3 text-right font-semibold">Partial</th>
                    <th className="p-3 text-right font-semibold">
                      Avg. Transaction
                    </th>
                    <th className="p-3 text-left font-semibold">
                      Last Transaction
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredData.map((item, idx) => (
                    <tr key={idx} className="border-b hover:bg-gray-50">
                      <td className="p-3 font-medium">{item.customerName}</td>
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
                      <td className="p-3 text-right">{item.itemCount}</td>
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
                        {item.averageTransaction.toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                      <td className="p-3">
                        {item.lastTransactionDate
                          ? format(item.lastTransactionDate, "MMM dd, yyyy")
                          : "-"}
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
