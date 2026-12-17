/* eslint-disable react-hooks/exhaustive-deps */
/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { dayBoundsUtc, parseDbTime } from "@/lib/utils/dbTime";
import Notfoundpage from "@/components/Notfoundpage";
import { Button } from "@/components/ui/button";
import { ChipGroup, SearchBox } from "@/components/reports/ReportKit";
import { fetchAllRows } from "@/lib/utils/reportDates";
import Link from "next/link";
import { useAppSelector } from "@/lib/redux/hook";
import { supabase } from "@/lib/supabase/client";
import { formatMoney } from "@/lib/utils";
import {
  eachDayOfInterval,
  format,
  startOfMonth,
  startOfWeek,
  subDays,
} from "date-fns";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CircleDollarSign,
  TrendingDownIcon,
  DollarSign,
  Package,
  RefreshCw,
  ShoppingCart,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { DateRangePicker } from "react-date-range";
import "react-date-range/dist/styles.css";
import "react-date-range/dist/theme/default.css";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type Range = { startDate: Date; endDate: Date; key: string };
type TransactionItem = {
  product: { name: string };
  quantity: number;
  price: number;
  total: number;
};
type Transaction = {
  id: number;
  transaction_number: string;
  created_at: string;
  branch_id: number;
  transaction_items: TransactionItem[];
};
// A product at or below its reorder point in this branch.
type LowStockItem = {
  id: number;
  name: string;
  category: string;
  remaining: number;
  reorder_point: number;
};
// Same rule as the Stocks page and Cost Check: every stock batch in the
// branch, used up or not, whose cost is above the product's selling price.
type CostIssue = { batches: number; products: number; onHand: number };

export default function Page() {
  const [mode, setMode] = useState<"daily" | "weekly" | "monthly" | "custom">(
    "daily"
  );
  const [range, setRange] = useState<Range[]>([
    { startDate: new Date(), endDate: new Date(), key: "selection" },
  ]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [chartData, setChartData] = useState<any[]>([]);
  const [topProducts, setTopProducts] = useState<any[]>([]);
  const [lowStock, setLowStock] = useState<LowStockItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [previousPeriodSales, setPreviousPeriodSales] = useState(0);
  const [inventoryTotalValue, setInventoryTotalValue] = useState(0);
  const [inventoryValueCurrentPrice, setInventoryValueCurrentPrice] =
    useState(0);
  const [belowCost, setBelowCost] = useState<CostIssue | null>(null);
  const [noCost, setNoCost] = useState<CostIssue | null>(null);

  const selectedBranchId = useAppSelector(
    (state) => state.branch.selectedBranchId
  );
  const user = useAppSelector((state) => state.user.user);
  const isBulkUser = user?.type === "bulk";
  const isAdmin = user?.type === "admin" || user?.type === "super admin";

  const loadDashboard = async () => {
    if (!selectedBranchId) return;

    setLoading(true);
    try {
      const today = new Date();
      let start: Date, end: Date;

      switch (mode) {
        case "daily":
          start = today;
          end = today;
          break;
        case "weekly":
          start = startOfWeek(today, { weekStartsOn: 1 });
          end = today;
          break;
        case "monthly":
          start = startOfMonth(today);
          end = today;
          break;
        case "custom":
          start = range[0].startDate;
          end = range[0].endDate;
          break;
        default:
          start = today;
          end = today;
      }

      const startDateObj = new Date(start);
      startDateObj.setHours(0, 0, 0, 0);

      const endDateObj = new Date(end);
      endDateObj.setHours(23, 59, 59, 999);

      // Calculate previous period for comparison
      const periodDays = Math.ceil(
        (endDateObj.getTime() - startDateObj.getTime()) / (1000 * 60 * 60 * 24)
      );
      const prevStartDateObj = subDays(startDateObj, periodDays + 1);
      const prevEndDateObj = subDays(startDateObj, 1);

      // Fetch current period transactions (filtered by branch)
      const { data: txData } = await supabase
        .from("transactions")
        .select(
          `id,transaction_number,created_at,branch_id,transaction_items:transaction_items(*, product:product_id(name))`
        )
        .eq("branch_id", selectedBranchId)
        .gte("created_at", startDateObj.toISOString())
        .lte("created_at", endDateObj.toISOString())
        .order("created_at", { ascending: true });

      setTransactions(txData || []);

      // Fetch previous period transactions for comparison
      const { data: prevTxData } = await supabase
        .from("transactions")
        .select(`id,transaction_items:transaction_items(total)`)
        .eq("branch_id", selectedBranchId)
        .gte("created_at", prevStartDateObj.toISOString())
        .lte("created_at", prevEndDateObj.toISOString());

      const prevSales =
        prevTxData?.reduce(
          (acc, t) =>
            acc + t.transaction_items.reduce((sum, i) => sum + i.total, 0),
          0
        ) || 0;
      setPreviousPeriodSales(prevSales);

      // Chart: every day of the current month so far, whatever period is
      // picked above. Days without sales are plotted as 0. A month can pass
      // the 1,000-row page, so it is fetched in pages.
      const monthStart = startOfMonth(today);
      const { from: monthFrom, to: monthTo } = dayBoundsUtc(monthStart, today);
      const monthTx = await fetchAllRows<any>(() =>
        supabase
          .from("transactions")
          .select("id, created_at, transaction_items:transaction_items(total)")
          .eq("branch_id", selectedBranchId)
          .gte("created_at", monthFrom)
          .lte("created_at", monthTo)
          .order("id", { ascending: true })
      );
      const chartMap: Record<string, number> = {};
      monthTx.forEach((t) => {
        const day = format(parseDbTime(t.created_at), "yyyy-MM-dd");
        const total = (t.transaction_items || []).reduce(
          (acc: number, i: any) => acc + (Number(i.total) || 0),
          0
        );
        chartMap[day] = (chartMap[day] || 0) + total;
      });
      setChartData(
        eachDayOfInterval({ start: monthStart, end: today }).map((d) => {
          const key = format(d, "yyyy-MM-dd");
          return { date: key, label: format(d, "MMM d"), total: chartMap[key] || 0 };
        })
      );

      // Top selling products
      const productMap: Record<string, number> = {};
      txData?.forEach((t) => {
        t.transaction_items.forEach((i) => {
          const name = i.product?.name || "Unknown";
          productMap[name] = (productMap[name] || 0) + i.quantity;
        });
      });
      setTopProducts(
        Object.entries(productMap)
          .map(([name, qty]) => ({ name, qty }))
          .sort((a, b) => b.qty - a.qty)
          .slice(0, 5)
      );

      // Products and this branch's batches. Both pass PostgREST's 1,000-row
      // page (1,400+ products, 3,000+ batches), so they are fetched in pages.
      const [products, stocks] = await Promise.all([
        fetchAllRows<any>(() =>
          supabase
            .from("products")
            .select("id, name, category, reorder_point")
            .order("id", { ascending: true })
        ),
        fetchAllRows<any>(() =>
          supabase
            .from("product_stocks")
            .select(
              "id, product_id, inventory_type, remaining_quantity, purchase_price, product:product_id(selling_price)"
            )
            .eq("branch_id", selectedBranchId)
            .order("id", { ascending: true })
        ),
      ]);

      // Low stock: total on hand at or below the product's reorder point.
      const remainingByProduct = new Map<number, number>();
      stocks.forEach((s) =>
        remainingByProduct.set(
          s.product_id,
          (remainingByProduct.get(s.product_id) || 0) +
            (Number(s.remaining_quantity) || 0)
        )
      );
      setLowStock(
        products
          .map((p) => ({
            id: p.id,
            name: p.name,
            category: p.category || "-",
            remaining: remainingByProduct.get(p.id) || 0,
            reorder_point: Number(p.reorder_point) || 0,
          }))
          .filter((p) => p.remaining <= p.reorder_point)
      );

      // Inventory value of what is on hand, at cost and at selling price.
      let atCost = 0;
      let atPrice = 0;
      stocks.forEach((s) => {
        const qty = Number(s.remaining_quantity) || 0;
        if (qty <= 0) return;
        atCost += qty * (Number(s.purchase_price) || 0);
        atPrice += qty * (Number(s.product?.selling_price) || 0);
      });
      setInventoryTotalValue(atCost);
      setInventoryValueCurrentPrice(atPrice);

      // Cost problems, same rule as the Stocks page and Cost Check: stock
      // batches with no purchase cost (their sales count as 100% profit), and
      // batches that cost more than the product's selling price.
      const summarize = (rows: any[]): CostIssue => ({
        batches: rows.length,
        products: new Set(rows.map((s) => s.product_id)).size,
        onHand: rows.filter((s) => Number(s.remaining_quantity) > 0).length,
      });
      const stockBatches = stocks.filter((s) => s.inventory_type === "stock");
      setNoCost(
        summarize(stockBatches.filter((s) => (Number(s.purchase_price) || 0) <= 0))
      );
      setBelowCost(
        summarize(
          stockBatches.filter((s) => {
            const cost = Number(s.purchase_price) || 0;
            const price = Number(s.product?.selling_price) || 0;
            return cost > 0 && price > 0 && price < cost;
          })
        )
      );
    } catch (error) {
      console.error("Error loading dashboard:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, [mode, range, selectedBranchId]);

  // Summaries
  const monthTotal = chartData.reduce((sum, d) => sum + (d.total || 0), 0);
  const totalSales = transactions.reduce(
    (acc, t) => acc + t.transaction_items.reduce((sum, i) => sum + i.total, 0),
    0
  );
  const totalTransactions = transactions.length;
  const totalProductsSold = transactions.reduce(
    (acc, t) =>
      acc + t.transaction_items.reduce((sum, i) => sum + i.quantity, 0),
    0
  );
  const averageTransactionValue =
    totalTransactions > 0 ? totalSales / totalTransactions : 0;

  // Calculate percentage change
  const salesChange =
    previousPeriodSales > 0
      ? ((totalSales - previousPeriodSales) / previousPeriodSales) * 100
      : 0;

  // Restrict access for cashier users
  if (user?.type === "cashier") return <Notfoundpage />;

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex justify-between items-center">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">Dashboard</h1>
            <p className="text-gray-500 mt-1">Branch Analytics & Performance</p>
          </div>
          <Button
            onClick={loadDashboard}
            disabled={loading}
            className="bg-blue-600 hover:bg-blue-700 text-white"
            size="sm"
          >
            {loading ? (
              <>
                <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                Loading...
              </>
            ) : (
              <>
                <RefreshCw className="w-4 h-4 mr-2" />
                Refresh
              </>
            )}
          </Button>
        </div>

        {/* Period Selector */}
        <div className="bg-white shadow-sm rounded-lg p-4">
          <div className="flex gap-3 items-center flex-wrap">
            <Calendar className="w-5 h-5 text-gray-500" />
            <select
              className="border border-gray-300 px-4 py-2 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
              value={mode}
              onChange={(e) => setMode(e.target.value as any)}
            >
              <option value="daily">Today</option>
              <option value="weekly">This Week</option>
              <option value="monthly">This Month</option>
              <option value="custom">Custom Range</option>
            </select>
            {mode !== "custom" && (
              <span className="text-sm text-gray-500">
                {mode === "daily" && format(new Date(), "MMMM dd, yyyy")}
                {mode === "weekly" &&
                  `${format(startOfWeek(new Date(), { weekStartsOn: 1 }), "MMM dd")} - ${format(new Date(), "MMM dd, yyyy")}`}
                {mode === "monthly" &&
                  `${format(startOfMonth(new Date()), "MMM dd")} - ${format(new Date(), "MMM dd, yyyy")}`}
              </span>
            )}
            {mode === "custom" && (
              <span className="text-sm text-gray-500">
                {format(range[0].startDate, "MMM dd, yyyy")} -{" "}
                {format(range[0].endDate, "MMM dd, yyyy")}
              </span>
            )}
          </div>

          {mode === "custom" && (
            <div className="mt-4 border-t pt-4">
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
          )}
        </div>

        {/* Summary Cards - 3 widgets per row */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {/* Inventory Total Value - Admin only */}
          {isAdmin && (
            <div className="bg-gradient-to-br from-indigo-500 to-indigo-600 shadow-lg rounded-xl p-6 text-white">
              <div className="flex justify-between items-start">
                <div>
                  <p className="text-indigo-100 text-sm font-medium">
                    Inventory Value (Based on Purchase Cost)
                  </p>
                  <h3 className="text-base font-bold mt-2">
                    {formatMoney(inventoryTotalValue)}
                  </h3>
                  <p className="text-sm text-indigo-100 mt-2">On-hand total</p>
                </div>
                <div className="bg-indigo-400/30 p-3 rounded-lg">
                  <Package className="w-6 h-6" />
                </div>
              </div>
            </div>
          )}

          {/* Inventory Value (Based on Current Price) - Admin only */}
          {isAdmin && (
            <div className="bg-gradient-to-br from-purple-500 to-purple-600 shadow-lg rounded-xl p-6 text-white">
              <div className="flex justify-between items-start">
                <div>
                  <p className="text-purple-100 text-sm font-medium">
                    Inventory Value (Based on Current Price)
                  </p>
                  <h3 className="text-base font-bold mt-2">
                    {formatMoney(inventoryValueCurrentPrice)}
                  </h3>
                  <p className="text-sm text-purple-100 mt-2">
                    At selling price
                  </p>
                </div>
                <div className="bg-purple-400/30 p-3 rounded-lg">
                  <DollarSign className="w-6 h-6" />
                </div>
              </div>
            </div>
          )}

          {/* Total Sales - Hidden for bulk users */}
          {!isBulkUser && (
            <div className="bg-gradient-to-br from-blue-500 to-blue-600 shadow-lg rounded-xl p-6 text-white">
              <div className="flex justify-between items-start">
                <div>
                  <p className="text-blue-100 text-sm font-medium">
                    Total Sales
                  </p>
                  <h3 className="text-base font-bold mt-2">
                    {formatMoney(totalSales)}
                  </h3>
                  {salesChange !== 0 && (
                    <div className="flex items-center mt-2 text-sm">
                      {salesChange > 0 ? (
                        <>
                          <TrendingUp className="w-4 h-4 mr-1" />
                          <span>+{salesChange.toFixed(1)}%</span>
                        </>
                      ) : (
                        <>
                          <TrendingDown className="w-4 h-4 mr-1" />
                          <span>{salesChange.toFixed(1)}%</span>
                        </>
                      )}
                      <span className="ml-1 text-blue-100">
                        vs previous period
                      </span>
                    </div>
                  )}
                </div>
                <div className="bg-blue-400/30 p-3 rounded-lg">
                  <DollarSign className="w-6 h-6" />
                </div>
              </div>
            </div>
          )}

          {/* Total Transactions */}
          <div className="bg-white shadow-lg rounded-xl p-6 border border-gray-100">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-gray-500 text-sm font-medium">
                  Total Transactions
                </p>
                <h3 className="text-base font-bold mt-2 text-gray-900">
                  {totalTransactions}
                </h3>
                <p className="text-sm text-gray-400 mt-2">Orders processed</p>
              </div>
              <div className="bg-green-100 p-3 rounded-lg">
                <ShoppingCart className="w-6 h-6 text-green-600" />
              </div>
            </div>
          </div>

          {/* Average Transaction Value - Hidden for bulk users */}
          {!isBulkUser && (
            <div className="bg-white shadow-lg rounded-xl p-6 border border-gray-100">
              <div className="flex justify-between items-start">
                <div>
                  <p className="text-gray-500 text-sm font-medium">
                    Avg. Transaction
                  </p>
                  <h3 className="text-base font-bold mt-2 text-gray-900">
                    {formatMoney(averageTransactionValue)}
                  </h3>
                  <p className="text-sm text-gray-400 mt-2">Per order</p>
                </div>
                <div className="bg-purple-100 p-3 rounded-lg">
                  <TrendingUp className="w-6 h-6 text-purple-600" />
                </div>
              </div>
            </div>
          )}

          {/* Low Stock Alert */}
          <a
            href="#low-stock"
            className="block bg-white shadow-lg rounded-xl p-6 border border-gray-100 transition-colors hover:border-orange-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
          >
            <div className="flex justify-between items-start">
              <div>
                <p className="text-gray-500 text-sm font-medium">
                  Low Stock Items
                </p>
                <h3 className="text-base font-bold mt-2 text-gray-900">
                  {lowStock.length}
                </h3>
                <p className="text-sm text-orange-500 mt-2 flex items-center">
                  {lowStock.length > 0 && (
                    <>
                      <AlertTriangle className="w-4 h-4 mr-1" />
                      Needs attention
                    </>
                  )}
                  {lowStock.length === 0 && "All good!"}
                </p>
              </div>
              <div
                className={`p-3 rounded-lg ${lowStock.length > 0 ? "bg-orange-100" : "bg-green-100"}`}
              >
                <Package
                  className={`w-6 h-6 ${lowStock.length > 0 ? "text-orange-600" : "text-green-600"}`}
                />
              </div>
            </div>
          </a>

          {/* Priced below cost (admin and bulk users) */}
          {(isAdmin || isBulkUser) && belowCost && (
            <Link
              href="/productstocks?issue=below"
              className="group block bg-white shadow-lg rounded-xl p-6 border border-gray-100 transition-colors hover:border-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
            >
              <div className="flex justify-between items-start">
                <div>
                  <p className="text-gray-500 text-sm font-medium">
                    Batches Priced Below Cost
                  </p>
                  <h3
                    className={`text-base font-bold mt-2 ${belowCost.batches > 0 ? "text-red-600" : "text-gray-900"}`}
                  >
                    {belowCost.batches.toLocaleString()}
                  </h3>
                  <p className="text-sm text-gray-500 mt-2">
                    {belowCost.batches > 0
                      ? `${belowCost.products} ${belowCost.products === 1 ? "product" : "products"} · ${belowCost.onHand} still in stock`
                      : "Every price covers its cost"}
                  </p>
                  <p className="text-sm font-medium text-blue-600 mt-2 inline-flex items-center gap-1 group-hover:underline">
                    Review in Stocks
                    <ArrowRight className="w-4 h-4" aria-hidden />
                  </p>
                </div>
                <div
                  className={`p-3 rounded-lg ${belowCost.batches > 0 ? "bg-red-100" : "bg-green-100"}`}
                >
                  <TrendingDownIcon
                    className={`w-6 h-6 ${belowCost.batches > 0 ? "text-red-600" : "text-green-600"}`}
                    aria-hidden
                  />
                </div>
              </div>
            </Link>
          )}

          {/* Products Sold - Hidden for bulk users */}
          {!isBulkUser && (
            <div className="bg-white shadow-sm rounded-lg p-4 border border-gray-100">
              <div className="text-sm text-gray-500 mb-1">Products Sold</div>
              <div className="text-lg font-bold text-gray-900">
                {totalProductsSold}
              </div>
              <div className="text-xs text-gray-400 mt-1">Total units</div>
            </div>
          )}

          {/* Batches without a purchase cost (admin and bulk users) */}
          {(isAdmin || isBulkUser) && noCost && (
            <Link
              href="/productstocks?issue=missing"
              className="group block bg-white shadow-lg rounded-xl p-6 border border-gray-100 transition-colors hover:border-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              <div className="flex justify-between items-start">
                <div>
                  <p className="text-gray-500 text-sm font-medium">
                    Batches Without Purchase Cost
                  </p>
                  <h3
                    className={`text-base font-bold mt-2 ${noCost.batches > 0 ? "text-amber-700" : "text-gray-900"}`}
                  >
                    {noCost.batches.toLocaleString()}
                  </h3>
                  <p className="text-sm text-gray-500 mt-2">
                    {noCost.batches > 0
                      ? `${noCost.products} ${noCost.products === 1 ? "product" : "products"} · ${noCost.onHand} still in stock`
                      : "Every batch has a cost"}
                  </p>
                  <p className="text-sm font-medium text-blue-600 mt-2 inline-flex items-center gap-1 group-hover:underline">
                    Review in Stocks
                    <ArrowRight className="w-4 h-4" aria-hidden />
                  </p>
                </div>
                <div
                  className={`p-3 rounded-lg ${noCost.batches > 0 ? "bg-amber-100" : "bg-green-100"}`}
                >
                  <CircleDollarSign
                    className={`w-6 h-6 ${noCost.batches > 0 ? "text-amber-600" : "text-green-600"}`}
                    aria-hidden
                  />
                </div>
              </div>
            </Link>
          )}
        </div>

        {/* Charts Section - Hidden for bulk users */}
        {!isBulkUser && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Sales Performance Chart */}
            <div className="bg-white shadow-lg rounded-xl p-6 border border-gray-100">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-bold text-lg text-gray-900">
                  Sales Performance
                </h3>
                <div className="text-right">
                  <div className="text-sm text-gray-500">
                    {format(new Date(), "MMMM yyyy")} · daily sales
                  </div>
                  <div className="text-sm font-semibold text-gray-900 tabular-nums">
                    {formatMoney(monthTotal)}
                  </div>
                </div>
              </div>
              {monthTotal > 0 ? (
                <ResponsiveContainer width="100%" height={300}>
                  <LineChart
                    data={chartData}
                    margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
                  >
                    <CartesianGrid stroke="#f0f0f0" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 12 }}
                      stroke="#9ca3af"
                      tickLine={false}
                      interval="preserveStartEnd"
                      minTickGap={16}
                    />
                    <YAxis
                      tick={{ fontSize: 12 }}
                      stroke="#9ca3af"
                      tickLine={false}
                      axisLine={false}
                      width={56}
                      tickFormatter={(v: number) =>
                        `₱${Intl.NumberFormat("en", { notation: "compact" }).format(v)}`
                      }
                    />
                    <Tooltip
                      formatter={(v) => [formatMoney(Number(v)), "Sales"]}
                      labelFormatter={(_, p) =>
                        p?.[0]?.payload?.date
                          ? format(new Date(`${p[0].payload.date}T00:00:00`), "EEE, MMM d, yyyy")
                          : ""
                      }
                      contentStyle={{
                        backgroundColor: "white",
                        border: "1px solid #e5e7eb",
                        borderRadius: "8px",
                        boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.1)",
                      }}
                    />
                    <Line
                      type="linear"
                      dataKey="total"
                      name="Sales"
                      stroke="#3b82f6"
                      strokeWidth={2}
                      dot={{ fill: "#3b82f6", r: 3, strokeWidth: 0 }}
                      activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-[300px] flex items-center justify-center text-gray-400">
                  No sales yet this month
                </div>
              )}
            </div>

            {/* Top Selling Products Chart */}
            <div className="bg-white shadow-lg rounded-xl p-6 border border-gray-100">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-bold text-lg text-gray-900">
                  Top Selling Products
                </h3>
                <div className="text-sm text-gray-500">By quantity</div>
              </div>
              {topProducts.length > 0 ? (
                <ResponsiveContainer width="100%" height={300}>
                  <BarChart data={topProducts}>
                    <CartesianGrid stroke="#f0f0f0" strokeDasharray="3 3" />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 12 }}
                      stroke="#9ca3af"
                    />
                    <YAxis tick={{ fontSize: 12 }} stroke="#9ca3af" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "white",
                        border: "1px solid #e5e7eb",
                        borderRadius: "8px",
                        boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.1)",
                      }}
                    />
                    <Legend />
                    <Bar dataKey="qty" fill="#3b82f6" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-[300px] flex items-center justify-center text-gray-400">
                  No product sales data
                </div>
              )}
            </div>
          </div>
        )}

        {/* Low Stock Products */}
        {selectedBranchId && lowStock.length > 0 && (
          <LowStockPanel items={lowStock} />
        )}

        {/* Empty State when no branch selected */}
        {!selectedBranchId && (
          <div className="bg-white shadow-lg rounded-xl p-12 text-center border border-gray-100">
            <Package className="w-16 h-16 text-gray-300 mx-auto mb-4" />
            <h3 className="text-xl font-semibold text-gray-900 mb-2">
              No Branch Selected
            </h3>
            <p className="text-gray-500">
              Please select a branch to view analytics
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Low stock: a compact, filterable list instead of one row per product in a
// full-width table (a branch can have hundreds of products below reorder).
// ---------------------------------------------------------------------------

type StockLevel = "out" | "critical" | "low";
const LEVEL_LABEL: Record<StockLevel, string> = {
  out: "Out of stock",
  critical: "Critical",
  low: "Low",
};
const levelOf = (i: LowStockItem): StockLevel =>
  i.remaining <= 0
    ? "out"
    : i.reorder_point > 0 && i.remaining < i.reorder_point * 0.5
      ? "critical"
      : "low";
const PAGE_SIZE = 12;

function LowStockPanel({ items }: { items: LowStockItem[] }) {
  const [level, setLevel] = useState<"all" | StockLevel>("all");
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE_SIZE);

  const counts = useMemo(() => {
    const c: Record<StockLevel, number> = { out: 0, critical: 0, low: 0 };
    items.forEach((i) => c[levelOf(i)]++);
    return c;
  }, [items]);

  // Most urgent first: lowest share of the reorder point, then by name.
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    const ratio = (i: LowStockItem) =>
      i.reorder_point > 0 ? i.remaining / i.reorder_point : i.remaining > 0 ? 1 : 0;
    return items
      .filter((i) => level === "all" || levelOf(i) === level)
      .filter(
        (i) =>
          !q ||
          i.name?.toLowerCase().includes(q) ||
          i.category?.toLowerCase().includes(q)
      )
      .sort((a, b) => ratio(a) - ratio(b) || a.name.localeCompare(b.name));
  }, [items, level, search]);

  const visible = list.slice(0, shown);
  const rest = list.length - visible.length;

  return (
    <section
      id="low-stock"
      aria-labelledby="low-stock-title"
      className="scroll-mt-6 bg-white shadow-sm rounded-xl border border-gray-100 p-5 space-y-4"
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-orange-100">
            <AlertTriangle className="w-5 h-5 text-orange-600" aria-hidden />
          </div>
          <div>
            <h3 id="low-stock-title" className="font-semibold text-gray-900">
              Low stock
            </h3>
            <p className="text-sm text-gray-500">
              {items.length.toLocaleString()}{" "}
              {items.length === 1 ? "product is" : "products are"} at or below
              the reorder point
            </p>
          </div>
        </div>
        <Link
          href="/productstocks"
          className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:underline"
        >
          Manage stocks
          <ArrowRight className="w-4 h-4" aria-hidden />
        </Link>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <ChipGroup
          label="Stock level"
          value={level}
          onChange={(v) => {
            setLevel(v);
            setShown(PAGE_SIZE);
          }}
          options={[
            { value: "all", label: "All", hint: items.length.toLocaleString() },
            ...(Object.keys(LEVEL_LABEL) as StockLevel[]).map((l) => ({
              value: l,
              label: LEVEL_LABEL[l],
              hint: counts[l].toLocaleString(),
            })),
          ]}
        />
        <SearchBox
          id="low-stock-search"
          value={search}
          onChange={(v) => {
            setSearch(v);
            setShown(PAGE_SIZE);
          }}
          placeholder="Search product or category"
        />
      </div>

      {visible.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-500">
          No products match.
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-x-6 md:grid-cols-2 xl:grid-cols-3 divide-y divide-gray-100 md:divide-y-0">
          {visible.map((i) => {
            const lvl = levelOf(i);
            const pct =
              i.reorder_point > 0
                ? Math.min(100, Math.max(0, (i.remaining / i.reorder_point) * 100))
                : 0;
            const tone =
              lvl === "low"
                ? "bg-orange-400"
                : "bg-red-500";
            return (
              <li
                key={i.id}
                className="flex items-center gap-3 py-2 md:border-b md:border-gray-100"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-gray-900" title={i.name}>
                    {i.name}
                  </p>
                  <p className="truncate text-xs text-gray-500">{i.category}</p>
                </div>
                <div className="w-24 shrink-0 text-right">
                  <p
                    className={`text-xs font-semibold tabular-nums ${lvl === "low" ? "text-orange-700" : "text-red-700"}`}
                  >
                    {lvl === "out"
                      ? "Out of stock"
                      : `${i.remaining.toLocaleString()} / ${i.reorder_point.toLocaleString()}`}
                  </p>
                  <div
                    className="mt-1 h-1.5 rounded-full bg-gray-100"
                    role="img"
                    aria-label={`${i.remaining} on hand, reorder at ${i.reorder_point}`}
                  >
                    <div
                      className={`h-1.5 rounded-full ${tone}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {(rest > 0 || shown > PAGE_SIZE) && (
        <div className="flex justify-center gap-2">
          {rest > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShown((n) => n + PAGE_SIZE * 3)}
            >
              Show {Math.min(rest, PAGE_SIZE * 3)} more
              <span className="text-gray-400">
                ({rest.toLocaleString()} left)
              </span>
            </Button>
          )}
          {shown > PAGE_SIZE && (
            <Button variant="ghost" size="sm" onClick={() => setShown(PAGE_SIZE)}>
              Show less
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
