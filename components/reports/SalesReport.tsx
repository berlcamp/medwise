/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { useEffect, useState } from "react";
import { DateRangePicker } from "react-date-range";
import "react-date-range/dist/styles.css";
import "react-date-range/dist/theme/default.css";

import {
  REPORTABLE_SALE_TYPES,
  CHANNEL_TX_TYPE,
  type ReportChannel,
} from "@/lib/constants";
import { useAppSelector } from "@/lib/redux/hook";
import { supabase } from "@/lib/supabase/client";
import { Transaction } from "@/types";
import { format } from "date-fns";
import { exportReportPdf } from "@/lib/utils/reportPdf";
import {
  fetchAllRows,
  formatDbTime,
  inLocalRange,
  paddedBounds,
} from "@/lib/utils/reportDates";
import {
  ConsignmentPaymentSummary,
  fetchConsignmentsForSales,
  saleStatusOf,
} from "@/lib/utils/consignmentPayments";
import {
  DollarSign,
  Download,
  Loader2,
  Package,
  RefreshCw,
  ShoppingCart,
  TrendingUp,
} from "lucide-react";
import toast from "react-hot-toast";
import { StockBatchDetailsModal } from "@/components/StockBatchDetailsModal";
import { Button } from "../ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { CardInfo } from "./CardInfo";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select";

export default function SalesReport({
  channel,
}: {
  channel?: ReportChannel;
} = {}) {
  const selectedBranchId = useAppSelector(
    (state) => state.branch.selectedBranchId
  );

  // Batch number clicked in the table -> batch details modal.
  const [batchStockId, setBatchStockId] = useState<number | null>(null);

  const [range, setRange] = useState([
    {
      startDate: new Date(),
      endDate: new Date(),
      key: "selection",
    },
  ]);

  const [txnType, setTxnType] = useState("All"); // All, Bulk
  const [paymentStatus, setPaymentStatus] = useState("All"); // All, Paid, Unpaid, Partial

  const [mode, setMode] = useState("daily"); // daily / weekly / monthly / custom
  const [loading, setLoading] = useState(false);
  const [reportData, setReportData] = useState<Transaction[]>([]);
  // Consignment sales carry no payment status of their own — see below.
  const [consignments, setConsignments] = useState<
    Map<number, ConsignmentPaymentSummary>
  >(new Map());
  const [summary, setSummary] = useState({
    totalSales: 0,
    totalTransactions: 0,
    averageTransaction: 0,
    totalItems: 0,
  });

  // 🚀 Auto-update date range on mode change
  useEffect(() => {
    const today = new Date();
    let start: Date = new Date();
    let end: Date = new Date();

    if (mode === "daily") {
      start = today;
      end = today;
    }

    if (mode === "weekly") {
      const weekStart = new Date();
      weekStart.setDate(today.getDate() - 6);
      start = weekStart;
      end = today;
    }

    if (mode === "monthly") {
      start = new Date(today.getFullYear(), today.getMonth(), 1);
      end = today;
    }

    if (mode !== "custom")
      setRange([{ startDate: start, endDate: end, key: "selection" }]);
  }, [mode]);

  async function loadSales() {
    if (!selectedBranchId) {
      toast.error("Please select a branch");
      return;
    }

    setLoading(true);

    // Padded query window, then kept by the local day each row displays as —
    // see lib/utils/reportDates.ts. Every page is read, not just the first 1000.
    const period = { startDate: range[0].startDate, endDate: range[0].endDate };
    const { from, to } = paddedBounds(period);

    // Consignment sales are never settled on their own row — the customer
    // pays the whole consignment, and the collections live in
    // `consignment_payments` — so that channel's status is resolved from the
    // consignment ledger after the rows come back.
    const statusFromLedger = channel === "consignment";

    const build = () => {
      let query = supabase
        .from("transactions")
        .select(
          `*,
      transaction_items (*, product:product_id(name))`
        )
        .eq("branch_id", selectedBranchId)
        .gte("created_at", from)
        .lte("created_at", to)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });

      // Channel scoping. Inside a channel tab the type is fixed; otherwise
      // limit to reportable sale types (consignment hand-offs excluded).
      if (channel) {
        query = query.eq("transaction_type", CHANNEL_TX_TYPE[channel]);
      } else {
        query = query.in("transaction_type", REPORTABLE_SALE_TYPES);
        // Manual type dropdown only applies to the standalone (no-channel) view.
        if (txnType !== "All") {
          query = query.eq("transaction_type", txnType);
        }
      }

      if (paymentStatus !== "All" && !statusFromLedger) {
        query = query.eq("payment_status", paymentStatus);
      }
      return query;
    };

    let data: any[] = [];
    try {
      data = (await fetchAllRows(build)).filter((t: any) =>
        inLocalRange(t.created_at, period)
      );
    } catch (error) {
      console.error(error);
      toast.error("Failed to load sales data");
      setLoading(false);
      return;
    }

    let transactions = data;

    // Resolves the consignment behind each consignment sale, so the table can
    // show what has actually been collected against it.
    const consignmentMap = await fetchConsignmentsForSales(transactions);
    setConsignments(consignmentMap);

    if (statusFromLedger && paymentStatus !== "All") {
      transactions = transactions.filter(
        (t: any) => saleStatusOf(t, consignmentMap) === paymentStatus
      );
    }

    setReportData(transactions);

    // Calculate summary
    const totalSales = transactions.reduce(
      (sum, t) => sum + (Number(t.total_amount) || 0),
      0
    );
    const totalItems = transactions.reduce(
      (sum, t) =>
        sum +
        t.transaction_items.reduce(
          (itemSum: number, item: any) => itemSum + (item.quantity || 0),
          0
        ),
      0
    );
    const totalTransactions = transactions.length;
    const averageTransaction =
      totalTransactions > 0 ? totalSales / totalTransactions : 0;

    setSummary({
      totalSales,
      totalTransactions,
      averageTransaction,
      totalItems,
    });

    setLoading(false);
  }

  // Download formatted PDF file
  function downloadPdf() {
    if (!reportData.length) return;

    const money = (n: any) =>
      Number(n || 0).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    const fmtDate = (d: any) =>
      formatDbTime(d, "MMM dd, yyyy HH:mm");

    const rows: (string | number)[][] = [];
    reportData.forEach((t) => {
      t.transaction_items.forEach((item) => {
        rows.push([
          t.transaction_number,
          fmtDate(t.created_at),
          item.product?.name || "-",
          item.quantity,
          money(item.price),
          money(item.total),
          item.batch_no || "-",
          item.date_manufactured || "-",
          item.expiration_date || "-",
          money(t.total_amount),
        ]);
      });
    });

    exportReportPdf({
      title: "Sales Report",
      fileName: "Sales_Report",
      meta: [
        `Period: ${format(range[0].startDate, "MMM dd, yyyy")} - ${format(
          range[0].endDate,
          "MMM dd, yyyy"
        )}`,
      ],
      summary: [
        { label: "Total Sales", value: money(summary.totalSales) },
        { label: "Transactions", value: String(summary.totalTransactions) },
        { label: "Items", value: String(summary.totalItems) },
        { label: "Avg. Transaction", value: money(summary.averageTransaction) },
      ],
      columns: [
        "Transaction #",
        "Date",
        "Product",
        "Qty",
        "Price",
        "Line Total",
        "Batch No",
        "Mfg Date",
        "Exp Date",
        "Transaction Total",
      ],
      numericColumns: [3, 4, 5, 9],
      rows,
    });
  }

  useEffect(() => {
    if (selectedBranchId) {
      loadSales();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txnType, paymentStatus, mode, range, selectedBranchId, channel]);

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
            {/* Date Mode */}
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700">
                Date Range
              </label>
              <Select value={mode} onValueChange={setMode}>
                <SelectTrigger className="h-10">
                  <SelectValue placeholder="Select date range" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily" className="truncate">
                    Today
                  </SelectItem>
                  <SelectItem value="weekly" className="truncate">
                    This Week
                  </SelectItem>
                  <SelectItem value="monthly" className="truncate">
                    This Month
                  </SelectItem>
                  <SelectItem value="custom" className="truncate">
                    Custom Range
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Transaction Type (standalone view only) */}
            {!channel && (
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700">
                Transaction Type
              </label>
              <Select value={txnType} onValueChange={setTxnType}>
                <SelectTrigger className="h-10">
                  <SelectValue placeholder="Select type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All" className="truncate">
                    All Transactions
                  </SelectItem>
                  <SelectItem value="bulk" className="truncate">
                    Bulk
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            )}

            {/* Payment Status */}
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-700">
                Payment Status
              </label>
              <Select value={paymentStatus} onValueChange={setPaymentStatus}>
                <SelectTrigger className="h-10">
                  <SelectValue placeholder="Select status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All" className="truncate">
                    All Status
                  </SelectItem>
                  <SelectItem value="Paid" className="truncate">
                    Paid
                  </SelectItem>
                  <SelectItem value="Unpaid" className="truncate">
                    Unpaid
                  </SelectItem>
                  <SelectItem value="Partial" className="truncate">
                    Partial
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Actions Row */}
          <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t">
            <div className="flex gap-2">
              <Button
                onClick={loadSales}
                variant="blue"
                size="sm"
                disabled={loading || !selectedBranchId}
                className="flex-1 sm:flex-initial"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                ) : (
                  <RefreshCw className="h-4 w-4 mr-2" />
                )}
                Generate
              </Button>
              {reportData.length > 0 && (
                <Button onClick={downloadPdf} variant="green" size="sm">
                  <Download className="h-4 w-4 mr-2" />
                  Export
                </Button>
              )}
            </div>
          </div>

          {/* DATE PICKER FOR CUSTOM */}
          {mode === "custom" && (
            <div className="mt-2 pt-4 border-t">
              <label className="text-sm font-medium text-gray-700 mb-3 block">
                Select Custom Date Range
              </label>
              <div className="flex justify-center">
                <DateRangePicker
                  onChange={(item) =>
                    setRange([
                      {
                        startDate: item.selection.startDate ?? new Date(),
                        endDate: item.selection.endDate ?? new Date(),
                        key: "selection",
                      },
                    ])
                  }
                  moveRangeOnFirstSelection={false}
                  ranges={range}
                />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* SUMMARY CARDS */}
      {reportData.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-1">
                    <p className="text-sm text-gray-500">Total Sales</p>
                    <CardInfo
                      label="Total Sales"
                      text="Sum of the transaction totals for every sale matching the selected filters (date range, transaction type, payment status)."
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
                    <p className="text-sm text-gray-500">Transactions</p>
                    <CardInfo
                      label="Transactions"
                      text="The number of transactions matching the selected filters."
                    />
                  </div>
                  <p className="text-2xl font-bold">
                    {summary.totalTransactions}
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
                    <p className="text-sm text-gray-500">Avg. Transaction</p>
                    <CardInfo
                      label="Avg. Transaction"
                      text="Total Sales divided by the number of transactions — the average value per transaction."
                    />
                  </div>
                  <p className="text-2xl font-bold">
                    ₱
                    {summary.averageTransaction.toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </p>
                </div>
                <TrendingUp className="h-8 w-8 text-purple-500" />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-1">
                    <p className="text-sm text-gray-500">Total Items</p>
                    <CardInfo
                      label="Total Items"
                      text="The total quantity of items sold across all matching transactions."
                    />
                  </div>
                  <p className="text-2xl font-bold">{summary.totalItems}</p>
                </div>
                <Package className="h-8 w-8 text-orange-500" />
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* REPORT TABLE */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Sales Report</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center items-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
            </div>
          ) : reportData.length === 0 ? (
            <div className="text-center py-12">
              <p className="text-gray-500">
                No sales found for selected criteria.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-gray-50">
                    <th className="p-3 text-left font-semibold">Date & Time</th>
                    <th className="p-3 text-left font-semibold">
                      Transaction #
                    </th>
                    <th className="p-3 text-left font-semibold">Customer</th>
                    <th className="p-3 text-left font-semibold">Product</th>
                    <th className="p-3 text-right font-semibold">Qty</th>
                    <th className="p-3 text-right font-semibold">Price</th>
                    <th className="p-3 text-right font-semibold">Line Total</th>
                    <th className="p-3 text-center font-semibold">Payment</th>
                  </tr>
                </thead>
                <tbody>
                  {reportData.map((t) =>
                    t.transaction_items.map((item, idx) => (
                      <tr
                        key={t.id + "-" + idx}
                        className="border-b hover:bg-gray-50"
                      >
                        <td className="p-3">
                          {formatDbTime(t.created_at, "MMM dd, yyyy HH:mm")}
                        </td>
                        <td className="p-3 font-medium">
                          {t.transaction_number}
                        </td>
                        <td className="p-3">{t.customer_name || "-"}</td>
                        <td className="p-3">
                          <div>{item.product?.name || "-"}</div>
                          {item.batch_no && (
                            <div className="text-xs text-gray-500">
                              {item.product_stock_id ? (
                                <button
                                  type="button"
                                  className="font-medium text-blue-600 hover:text-blue-800 hover:underline"
                                  onClick={() =>
                                    setBatchStockId(
                                      item.product_stock_id ?? null
                                    )
                                  }
                                >
                                  Batch: {item.batch_no}
                                </button>
                              ) : (
                                <>Batch: {item.batch_no}</>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="p-3 text-right">{item.quantity}</td>
                        <td className="p-3 text-right">
                          ₱
                          {Number(item.price).toLocaleString("en-US", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </td>
                        <td className="p-3 text-right font-semibold">
                          ₱
                          {Number(item.total).toLocaleString("en-US", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </td>
                        <td className="p-3 text-center">
                          {(() => {
                            const status = saleStatusOf(t, consignments);
                            return (
                              <span
                                className={`px-2 py-1 rounded text-xs ${
                                  status === "Paid"
                                    ? "bg-green-100 text-green-700"
                                    : status === "Unpaid"
                                      ? "bg-red-100 text-red-700"
                                      : "bg-orange-100 text-orange-700"
                                }`}
                              >
                                {status}
                              </span>
                            );
                          })()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Batch details for a clicked batch number */}
      <StockBatchDetailsModal
        isOpen={batchStockId !== null}
        onClose={() => setBatchStockId(null)}
        stockId={batchStockId}
      />
    </div>
  );
}
