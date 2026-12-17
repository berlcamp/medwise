/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import {
  dayKeyBoundsUtc,
  fetchAllResult,
  formatPeriod,
  presetRange,
  type DateRange,
  type PeriodPreset,
} from "@/lib/utils/reportDates";
import { parseDbTime } from "@/lib/utils/dbTime";
import { REPORTABLE_SALE_TYPES } from "@/lib/constants";
import { useAppSelector } from "@/lib/redux/hook";
import { supabase } from "@/lib/supabase/client";
import { format } from "date-fns";
import { exportReportPdf } from "@/lib/utils/reportPdf";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { ReportPeriodPicker } from "./ReportPeriodPicker";
import { FilterLabel, FilterRow, ReportHeader, SearchBox } from "./ReportKit";

export const CustomerSalesReport = () => {
  const selectedBranchId = useAppSelector(
    (state) => state.branch.selectedBranchId
  );
  const [loading, setLoading] = useState(false);
  const [preset, setPreset] = useState<PeriodPreset>("this_month");
  const [range, setRange] = useState<DateRange>(() => presetRange("this_month"));
  const { startDate, endDate } = range;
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
      <ReportHeader
        title="Customer sales"
        subtitle={formatPeriod(range)}
        loading={loading}
        canExport={filteredData.length > 0}
        onRefresh={fetchData}
        onPdf={exportPdf}
      >
        <FilterRow>
          <div>
            <FilterLabel>Period</FilterLabel>
            <ReportPeriodPicker
              preset={preset}
              range={range}
              presets={["this_month", "last_month", "this_quarter", "ytd"]}
              onChange={(p, r) => {
                setPreset(p);
                setRange(r);
              }}
            />
          </div>
          <SearchBox
            id="customer-sales-search"
            value={search}
            onChange={setSearch}
            placeholder="Search customer name"
          />
        </FilterRow>
      </ReportHeader>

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
