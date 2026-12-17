/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { AddModal as ProductModal } from "@/app/(auth)/products/AddModal";
import { EditStockModal } from "@/app/(auth)/productstocks/EditStockModal";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { REPORTABLE_SALE_TYPES } from "@/lib/constants";
import { useAppSelector } from "@/lib/redux/hook";
import { supabase } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { fetchAllRows, formatDbTime } from "@/lib/utils/reportDates";
import { downloadWorkbook } from "@/lib/utils/reportExcel";
import { exportReportPdf } from "@/lib/utils/reportPdf";
import type { Product, ProductStock } from "@/types";
import { CircleOff, Coins, PackageX, Pencil, Search, Tag, TrendingDown, X } from "lucide-react";
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import {
  ChipGroup,
  EmptyState,
  FilterLabel,
  KpiGrid,
  ReportHeader,
  ShowMore,
  Th,
  peso,
  type Kpi,
} from "./ReportKit";

/**
 * Cost check: product batches whose purchase cost breaks the profit figures.
 *
 * Profit is sales minus units × the batch's purchase cost, so:
 *  - a batch with no cost counts every sale of it as 100% profit;
 *  - a batch that costs more than the product sells for loses money on every
 *    sale (or the cost / price was entered wrong).
 * Fixing the cost here also corrects past profit reports, because they read
 * the cost from the batch.
 */

type Issue = "missing" | "below";
type Filter = "all" | Issue;

const ISSUE_LABEL: Record<Issue, string> = {
  missing: "No cost",
  below: "Price below cost",
};

const ISSUE_STYLE: Record<Issue, string> = {
  missing: "bg-red-50 text-red-700 ring-red-600/20",
  below: "bg-amber-50 text-amber-800 ring-amber-600/20",
};

interface Row {
  stock: ProductStock;
  product: string;
  batch: string;
  received: string;
  cost: number;
  listPrice: number | null;
  /** Average price this batch actually sold at; null when not sold yet. */
  soldPrice: number | null;
  soldQty: number;
  sales: number;
  /** Money lost on sales below cost: (cost − sold price) × units. */
  lossAmount: number;
  remaining: number;
  issue: Issue;
  search: string;
}

const PREVIEW = 100;
const EDIT_ROLES = ["admin", "super admin", "bulk"];
const num = (v: unknown) => Number(v) || 0;

export function CostCheckReport() {
  const selectedBranchId = useAppSelector((s) => s.branch.selectedBranchId);
  const user = useAppSelector((s) => s.user.user);
  const canEdit = EDIT_ROLES.includes(user?.type ?? "");

  const [raw, setRaw] = useState<{
    stocks: any[];
    sold: Map<number, { qty: number; sales: number }>;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState<ProductStock | null>(null);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  const load = useCallback(async () => {
    if (!selectedBranchId) return;
    setLoading(true);
    try {
      const [stocks, lines] = await Promise.all([
        fetchAllRows(() =>
          supabase
            .from("product_stocks")
            .select("*, product:product_id(*)")
            .eq("branch_id", selectedBranchId)
            .order("id", { ascending: true })
        ),
        fetchAllRows(() =>
          supabase
            .from("transaction_items")
            .select("id, product_stock_id, quantity, total, sale:transaction_id!inner(branch_id, transaction_type)")
            .eq("sale.branch_id", selectedBranchId)
            .in("sale.transaction_type", REPORTABLE_SALE_TYPES)
            .not("product_stock_id", "is", null)
            .order("id", { ascending: true })
        ),
      ]);
      const sold = new Map<number, { qty: number; sales: number }>();
      lines.forEach((l: any) => {
        const s = sold.get(l.product_stock_id) ?? { qty: 0, sales: 0 };
        s.qty += num(l.quantity);
        s.sales += num(l.total);
        sold.set(l.product_stock_id, s);
      });
      setRaw({ stocks, sold });
      setShowAll(false);
    } catch (err) {
      console.error(err);
      toast.error("Failed to load cost check");
    } finally {
      setLoading(false);
    }
  }, [selectedBranchId]);

  useEffect(() => {
    load();
  }, [load]);

  // ---- Evaluate every batch (re-runs after a cost is fixed) ----
  const rows = useMemo<Row[] | null>(() => {
    if (!raw) return null;
    const out: Row[] = [];
    raw.stocks.forEach((s: any) => {
      const sale = raw.sold.get(s.id);
      const remaining = num(s.remaining_quantity);
      // Batches never sold and with nothing left cannot affect any report.
      if (!sale && remaining <= 0) return;

      const cost = num(s.purchase_price);
      const list = num(s.product?.selling_price);
      const listPrice = list > 0 ? list : null;
      const soldPrice = sale && sale.qty > 0 && sale.sales > 0 ? sale.sales / sale.qty : null;

      let issue: Issue | null = null;
      if (cost <= 0) issue = "missing";
      else if ((listPrice !== null && listPrice < cost) || (soldPrice !== null && soldPrice < cost))
        issue = "below";
      if (!issue) return;

      const name: string = (s.product?.name || "-").trim();
      out.push({
        stock: s,
        product: name,
        batch: s.batch_no || "-",
        received: s.transaction_date || s.created_at,
        cost,
        listPrice,
        soldPrice,
        soldQty: sale?.qty ?? 0,
        sales: sale?.sales ?? 0,
        lossAmount:
          issue === "below" && soldPrice !== null && soldPrice < cost ? (cost - soldPrice) * (sale?.qty ?? 0) : 0,
        remaining,
        issue,
        search: `${name} ${s.batch_no ?? ""}`.toLowerCase(),
      });
    });
    // Biggest effect on the reports first.
    return out.sort((a, b) => b.sales - a.sales || b.lossAmount - a.lossAmount || b.remaining - a.remaining);
  }, [raw]);

  // ---- Filtering ----
  const searched = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return (rows ?? []).filter((r) => !q || r.search.includes(q));
  }, [rows, deferredQuery]);

  const visible = useMemo(
    () => (filter === "all" ? searched : searched.filter((r) => r.issue === filter)),
    [searched, filter]
  );

  const k = useMemo(() => {
    const missing = searched.filter((r) => r.issue === "missing");
    const below = searched.filter((r) => r.issue === "below");
    return {
      missingCount: missing.length,
      missingSales: missing.reduce((s, r) => s + r.sales, 0),
      missingInStock: missing.filter((r) => r.remaining > 0).length,
      missingUnits: missing.reduce((s, r) => s + r.remaining, 0),
      belowCount: below.length,
      lossAmount: below.reduce((s, r) => s + r.lossAmount, 0),
      lossCount: below.filter((r) => r.lossAmount > 0).length,
    };
  }, [searched]);

  const filterOptions = [
    { value: "all" as Filter, label: "All", hint: searched.length.toLocaleString() },
    { value: "missing" as Filter, label: "No cost", hint: k.missingCount.toLocaleString() },
    { value: "below" as Filter, label: "Price below cost", hint: k.belowCount.toLocaleString() },
  ];

  const kpis: Kpi[] = [
    {
      label: "Sales with no cost",
      value: peso(k.missingSales),
      sub: `${k.missingCount.toLocaleString()} batch${k.missingCount === 1 ? "" : "es"} · counted as 100% profit`,
      help: "Sales of batches with no purchase cost saved. Profit reports count the whole amount as profit until a cost is entered.",
      icon: CircleOff,
      tone: "bg-red-50 text-red-600",
    },
    {
      label: "No-cost batches in stock",
      value: k.missingInStock.toLocaleString(),
      sub: `${k.missingUnits.toLocaleString()} units still to be sold`,
      help: "Batches with no cost that still have stock. Their future sales will also count as 100% profit unless the cost is entered.",
      icon: PackageX,
      tone: "bg-orange-50 text-orange-600",
    },
    {
      label: "Price below cost",
      value: k.belowCount.toLocaleString(),
      sub: "list or sold price lower than cost",
      help: "Batches whose purchase cost is higher than the product's list price or the average price the batch sold at.",
      icon: TrendingDown,
      tone: "bg-amber-50 text-amber-600",
    },
    {
      label: "Lost on those sales",
      value: peso(k.lossAmount),
      sub: `${k.lossCount.toLocaleString()} batch${k.lossCount === 1 ? "" : "es"} sold below cost`,
      help: "(Cost − average sold price) × units sold, for batches sold below their cost.",
      icon: Coins,
      tone: "bg-gray-100 text-gray-700",
    },
  ];

  // ---- Downloads ----
  const money = (n: number | null) =>
    n === null ? "-" : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const filterNote = [
    filter !== "all" ? `Filter: ${ISSUE_LABEL[filter]}` : "",
    deferredQuery.trim() ? `Search: "${deferredQuery.trim()}"` : "",
  ].filter(Boolean);

  const exportPdf = () =>
    exportReportPdf({
      title: "Cost check",
      fileName: "Cost_Check",
      meta: ["Batches with no purchase cost, or a selling price below the purchase cost.", ...filterNote],
      summary: [
        { label: "Sales with no cost", value: money(k.missingSales) },
        { label: "No-cost batches in stock", value: String(k.missingInStock) },
        { label: "Price below cost", value: String(k.belowCount) },
        { label: "Lost on those sales", value: money(k.lossAmount) },
      ],
      columns: ["Product", "Batch", "Received", "Cost", "List price", "Avg sold price", "Sold", "Sales", "Left", "Issue"],
      numericColumns: [3, 4, 5, 6, 7, 8],
      rows: visible.map((r) => [
        r.product,
        r.batch,
        formatDbTime(r.received, "MMM dd, yyyy"),
        r.cost > 0 ? money(r.cost) : "Not set",
        money(r.listPrice),
        money(r.soldPrice),
        r.soldQty.toLocaleString(),
        money(r.sales),
        r.remaining.toLocaleString(),
        ISSUE_LABEL[r.issue],
      ]),
    });

  const exportExcel = () =>
    downloadWorkbook("Cost_Check", [
      {
        name: "Cost check",
        rows: [
          ["Product", "Batch", "Received", "Cost", "List price", "Avg sold price", "Units sold", "Sales", "Lost below cost", "Remaining", "Issue", "Stock ID"],
          ...visible.map((r) => [
            r.product,
            r.batch,
            formatDbTime(r.received, "yyyy-MM-dd"),
            r.cost,
            r.listPrice ?? "",
            r.soldPrice ?? "",
            r.soldQty,
            r.sales,
            r.lossAmount,
            r.remaining,
            ISSUE_LABEL[r.issue],
            r.stock.id,
          ]),
        ],
        money: [3, 4, 5, 7, 8],
        int: [6, 9],
        widths: [44, 14, 12, 11, 12, 14, 10, 14, 14, 10, 16, 9],
      },
    ]);

  const shown = showAll ? visible : visible.slice(0, PREVIEW);
  const below = (price: number | null, cost: number) => price !== null && cost > 0 && price < cost;

  return (
    <div className="space-y-6">
      <ReportHeader
        title="Cost check"
        subtitle="Batches with no purchase cost, or a selling price below the purchase cost. All sales to date for this branch."
        loading={loading}
        canExport={visible.length > 0}
        onRefresh={load}
        onPdf={exportPdf}
        onExcel={exportExcel}
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <FilterLabel>Show</FilterLabel>
            <ChipGroup label="Issue" options={filterOptions} value={filter} onChange={setFilter} />
          </div>
          <div className="relative w-full lg:w-72">
            <label htmlFor="cost-check-search" className="sr-only">
              Search product or batch
            </label>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
            <Input
              id="cost-check-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search product or batch"
              className="h-9 pl-9 pr-9"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </ReportHeader>

      <KpiGrid items={kpis} loading={loading || !rows} />

      <Card className="py-0">
        <CardContent className="p-5">
          <p className="mb-3 text-sm text-gray-500">
            Profit = sales − units × the batch&apos;s purchase cost. Fixing a batch&apos;s cost here also
            corrects past profit reports. Prices lower than the cost are shown in red. Fixing the list
            price only changes future sales; past sales keep the price they were sold at.
          </p>
          {loading || !rows ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : visible.length === 0 ? (
            <EmptyState
              text={rows.length === 0 ? "Every batch has a cost, and no product sells below its cost." : "No batches match these filters."}
              hint={rows.length === 0 ? "" : "Clear the search or pick another filter."}
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-gray-50 text-gray-600">
                      <Th>Product / batch</Th>
                      <Th right>Cost</Th>
                      <Th right>List price</Th>
                      <Th right>Avg sold price</Th>
                      <Th right>Sold</Th>
                      <Th right>Sales</Th>
                      <Th right>Left</Th>
                      <Th>Issue</Th>
                      {canEdit && (
                        <Th>
                          <span className="sr-only">Action</span>
                        </Th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {shown.map((r) => (
                      <tr key={r.stock.id} className="border-b align-top hover:bg-gray-50">
                        <td className="min-w-60 max-w-sm p-3">
                          <div className="font-medium text-gray-900">{r.product}</div>
                          <div className="text-xs text-gray-500">
                            Batch {r.batch} · received {formatDbTime(r.received, "MMM dd, yyyy")}
                          </div>
                        </td>
                        <td className={cn("whitespace-nowrap p-3 text-right", r.cost <= 0 && "font-semibold text-red-600")}>
                          {r.cost > 0 ? peso(r.cost) : "Not set"}
                        </td>
                        <td className={cn("whitespace-nowrap p-3 text-right", below(r.listPrice, r.cost) && "font-semibold text-red-600")}>
                          {r.listPrice === null ? "—" : peso(r.listPrice)}
                        </td>
                        <td className={cn("whitespace-nowrap p-3 text-right", below(r.soldPrice, r.cost) && "font-semibold text-red-600")}>
                          {r.soldPrice === null ? "—" : peso(r.soldPrice)}
                          {r.lossAmount > 0 && (
                            <div className="text-xs font-normal text-red-600">−{peso(r.lossAmount)} total</div>
                          )}
                        </td>
                        <td className="p-3 text-right">{r.soldQty ? r.soldQty.toLocaleString() : "—"}</td>
                        <td className="whitespace-nowrap p-3 text-right font-medium">{r.sales ? peso(r.sales) : "—"}</td>
                        <td className="p-3 text-right">{r.remaining ? r.remaining.toLocaleString() : "—"}</td>
                        <td className="p-3">
                          <span
                            className={cn(
                              "inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
                              ISSUE_STYLE[r.issue]
                            )}
                          >
                            {ISSUE_LABEL[r.issue]}
                          </span>
                        </td>
                        {canEdit && (
                          <td className="p-3">
                            <div className="flex flex-col items-stretch gap-1.5">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setEditing(r.stock)}
                                aria-label={`Fix cost of ${r.product} batch ${r.batch}`}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                Fix cost
                              </Button>
                              {/* Only when the list price itself is the problem. */}
                              {below(r.listPrice, r.cost) && r.stock.product && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setEditingProduct(r.stock.product as Product)}
                                  aria-label={`Fix list price of ${r.product}`}
                                >
                                  <Tag className="h-3.5 w-3.5" />
                                  Fix price
                                </Button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ShowMore shown={shown.length} total={visible.length} onClick={() => setShowAll(true)} />
            </>
          )}
        </CardContent>
      </Card>

      <EditStockModal
        isOpen={editing !== null}
        onClose={() => setEditing(null)}
        selectedItem={editing}
        syncList={false}
        onUpdated={(updated) =>
          // Re-evaluate in place: a fixed batch drops off the list.
          setRaw((prev) =>
            prev
              ? {
                  ...prev,
                  stocks: prev.stocks.map((s: any) =>
                    s.id === updated.id ? { ...s, ...updated, product: s.product } : s
                  ),
                }
              : prev
          )
        }
      />
      <ProductModal
        isOpen={editingProduct !== null}
        onClose={() => setEditingProduct(null)}
        editData={editingProduct}
        syncList={false}
        onSaved={(updated) =>
          // Every batch of the product shares the list price.
          setRaw((prev) =>
            prev
              ? {
                  ...prev,
                  stocks: prev.stocks.map((s: any) =>
                    s.product_id === updated.id
                      ? { ...s, product: { ...s.product, selling_price: updated.selling_price } }
                      : s
                  ),
                }
              : prev
          )
        }
      />
    </div>
  );
}
