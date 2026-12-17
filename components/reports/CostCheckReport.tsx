/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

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
import type { ProductStock } from "@/types";
import {
  AlertTriangle,
  CircleOff,
  Layers,
  Pencil,
  Search,
  TrendingDown,
  X,
} from "lucide-react";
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
 * Cost check: finds product batches whose purchase cost looks wrong next to
 * the price they sell for. Profit is sales minus quantity × the batch's
 * purchase cost, so a missing or mistyped cost directly inflates (or
 * deflates) every profit figure. Fixing the cost here corrects past reports
 * too, because they read the cost from the batch.
 */

type Issue = "missing" | "under10" | "under25" | "differs" | "loss";

const ISSUE_LABEL: Record<Issue, string> = {
  missing: "No cost",
  under10: "Under 10%",
  under25: "Under 25%",
  differs: "Differs from other batches",
  loss: "Sold at a loss",
};

const ISSUE_STYLE: Record<Issue, string> = {
  missing: "bg-red-50 text-red-700 ring-red-600/20",
  under10: "bg-amber-50 text-amber-800 ring-amber-600/20",
  under25: "bg-yellow-50 text-yellow-800 ring-yellow-600/20",
  differs: "bg-violet-50 text-violet-700 ring-violet-600/20",
  loss: "bg-gray-100 text-gray-800 ring-gray-500/30",
};

const ISSUE_HELP: Record<Issue, string> = {
  missing: "No purchase cost saved, so every sale of this batch counts as 100% profit.",
  under10: "Cost is under 10% of the selling price — often a per-piece cost on a product sold per box.",
  under25: "Cost is under 25% of the selling price. Check it is correct.",
  differs: "Cost is less than half, or more than double, what other batches of the same product cost.",
  loss: "Cost is equal to or higher than the selling price.",
};

type Filter = "all" | Issue;

interface Row {
  stock: ProductStock;
  product: string;
  unit: string;
  batch: string;
  received: string;
  cost: number;
  /** Average price actually sold at; falls back to the product's list price. */
  price: number;
  priceSource: "sold" | "list" | "none";
  costPct: number | null;
  peerCost: number | null;
  soldQty: number;
  sales: number;
  remaining: number;
  issues: Issue[];
  /** "Cost × 12 = ₱750.00" when a pack size explains the gap. */
  packHint: string | null;
  search: string;
}

const PREVIEW = 100;
const EDIT_ROLES = ["admin", "super admin", "bulk"];

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Pack size from names like "AMLODIPINE 5mg, 100's" or "D5LR 12's". */
const packSizeOf = (name: string) => {
  const m = name.match(/(\d+)\s*['’]s\b/i);
  const n = m ? Number(m[1]) : 0;
  return n >= 2 ? n : null;
};

const num = (v: unknown) => Number(v) || 0;

export function CostCheckReport() {
  const selectedBranchId = useAppSelector((s) => s.branch.selectedBranchId);
  const user = useAppSelector((s) => s.user.user);
  const canEdit = EDIT_ROLES.includes(user?.type ?? "");

  const [rows, setRows] = useState<Row[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState<ProductStock | null>(null);

  // Raw data is kept so a fixed cost can be re-evaluated without a reload.
  const [raw, setRaw] = useState<{ stocks: any[]; sold: Map<number, { qty: number; sales: number }> } | null>(null);

  const load = useCallback(async () => {
    if (!selectedBranchId) return;
    setLoading(true);
    try {
      const [stocks, lines] = await Promise.all([
        fetchAllRows(() =>
          supabase
            .from("product_stocks")
            .select("*, product:product_id(id, name, selling_price, unit)")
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

  // ---- Evaluate every batch ----
  useEffect(() => {
    if (!raw) return;
    const { stocks, sold } = raw;

    const costsByProduct = new Map<number, { id: number; cost: number }[]>();
    stocks.forEach((s: any) => {
      const c = num(s.purchase_price);
      if (c <= 0) return;
      const list = costsByProduct.get(s.product_id) ?? [];
      list.push({ id: s.id, cost: c });
      costsByProduct.set(s.product_id, list);
    });

    const out: Row[] = [];
    stocks.forEach((s: any) => {
      const name: string = (s.product?.name || "-").trim();
      const cost = num(s.purchase_price);
      const sale = sold.get(s.id);
      const listPrice = num(s.product?.selling_price);
      const price = sale && sale.qty > 0 ? sale.sales / sale.qty : listPrice;
      const priceSource: Row["priceSource"] = sale && sale.qty > 0 && sale.sales > 0 ? "sold" : listPrice > 0 ? "list" : "none";
      const costPct = cost > 0 && price > 0 ? cost / price : null;
      const peerCost = median(
        (costsByProduct.get(s.product_id) ?? []).filter((p) => p.id !== s.id).map((p) => p.cost)
      );

      const issues: Issue[] = [];
      if (cost <= 0) issues.push("missing");
      else {
        if (costPct !== null && costPct < 0.1) issues.push("under10");
        else if (costPct !== null && costPct < 0.25) issues.push("under25");
        if (peerCost && (cost < peerCost / 2 || cost > peerCost * 2)) issues.push("differs");
        if (costPct !== null && costPct >= 1) issues.push("loss");
      }
      // Batches with nothing sold and nothing left have no effect on reports.
      const remaining = num(s.remaining_quantity);
      if (!issues.length || (!sale && remaining <= 0)) return;

      let packHint: string | null = null;
      const pack = packSizeOf(name);
      if (pack && cost > 0) {
        const boxed = cost * pack;
        const target = peerCost ?? (price > 0 ? price : null);
        const fits = peerCost
          ? Math.abs(boxed - peerCost) / peerCost <= 0.15
          : target !== null && boxed <= target && boxed >= target * 0.3;
        if (fits && (issues.includes("under10") || issues.includes("under25") || issues.includes("differs"))) {
          packHint = `× ${pack} = ${peso(boxed)}${peerCost ? ", like other batches" : ""}`;
        }
      }

      out.push({
        stock: { ...s, product: s.product },
        product: name,
        unit: s.product?.unit || "",
        batch: s.batch_no || "-",
        received: s.transaction_date || s.created_at,
        cost,
        price,
        priceSource,
        costPct,
        peerCost,
        soldQty: sale?.qty ?? 0,
        sales: sale?.sales ?? 0,
        remaining,
        issues,
        packHint,
        search: `${name} ${s.batch_no ?? ""}`.toLowerCase(),
      });
    });

    out.sort((a, b) => b.sales - a.sales || b.remaining - a.remaining);
    setRows(out);
  }, [raw]);

  // ---- Filtering ----
  const searched = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return (rows ?? []).filter((r) => !q || r.search.includes(q));
  }, [rows, deferredQuery]);

  const counts = useMemo(() => {
    const c = new Map<Filter, number>([["all", searched.length]]);
    searched.forEach((r) => r.issues.forEach((i) => c.set(i, (c.get(i) || 0) + 1)));
    return c;
  }, [searched]);

  const visible = useMemo(
    () => (filter === "all" ? searched : searched.filter((r) => r.issues.includes(filter))),
    [searched, filter]
  );

  const filterOptions = (["all", "missing", "under10", "under25", "differs", "loss"] as Filter[]).map((f) => ({
    value: f,
    label: f === "all" ? "All flagged" : ISSUE_LABEL[f],
    hint: (counts.get(f) || 0).toLocaleString(),
  }));

  // ---- KPIs (whole list, search applied) ----
  const k = useMemo(() => {
    const sum = (f: (r: Row) => number, pick: (r: Row) => boolean) =>
      searched.filter(pick).reduce((s, r) => s + f(r), 0);
    return {
      flagged: searched.length,
      missingSales: sum((r) => r.sales, (r) => r.issues.includes("missing")),
      missingCount: counts.get("missing") || 0,
      missingStock: sum((r) => r.remaining, (r) => r.issues.includes("missing") && r.remaining > 0),
      lowSales: sum((r) => r.sales, (r) => r.issues.includes("under10") || r.issues.includes("under25")),
      lowCount: (counts.get("under10") || 0) + (counts.get("under25") || 0),
      differs: counts.get("differs") || 0,
      loss: counts.get("loss") || 0,
    };
  }, [searched, counts]);

  const kpis: Kpi[] = [
    {
      label: "Sales with no cost",
      value: peso(k.missingSales),
      sub: `${k.missingCount.toLocaleString()} batches · counted as 100% profit`,
      help: "Sales of batches with no purchase cost saved. Profit reports count the whole amount as profit until a cost is entered.",
      icon: CircleOff,
      tone: "bg-red-50 text-red-600",
    },
    {
      label: "Sales at a very low cost",
      value: peso(k.lowSales),
      sub: `${k.lowCount.toLocaleString()} batches under 25% of price`,
      help: "Sales of batches whose cost is under 25% of the price they sell for. Often the cost was entered per piece for a product sold per box.",
      icon: AlertTriangle,
      tone: "bg-amber-50 text-amber-600",
    },
    {
      label: "Differs from other batches",
      value: k.differs.toLocaleString(),
      sub: "less than ½ or over 2× the usual cost",
      help: "Batches whose cost is far from the median cost of the same product's other batches.",
      icon: Layers,
      tone: "bg-violet-50 text-violet-600",
    },
    {
      label: "Sold at a loss",
      value: k.loss.toLocaleString(),
      sub: "cost at or above selling price",
      help: "Batches whose purchase cost is equal to or higher than the price they sell for.",
      icon: TrendingDown,
      tone: "bg-gray-100 text-gray-700",
    },
  ];

  // ---- Downloads ----
  const pctText = (r: Row) => (r.costPct === null ? "-" : `${(r.costPct * 100).toFixed(1)}%`);
  const money = (n: number | null) =>
    n === null ? "-" : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const priceText = (r: Row) => (r.priceSource === "none" ? "-" : `${money(r.price)}${r.priceSource === "list" ? " (list)" : ""}`);
  const filterNote = [
    filter !== "all" ? `Filter: ${ISSUE_LABEL[filter]}` : "",
    deferredQuery.trim() ? `Search: "${deferredQuery.trim()}"` : "",
  ].filter(Boolean);

  const exportPdf = () =>
    exportReportPdf({
      title: "Cost check",
      fileName: "Cost_Check",
      meta: [
        "Batches whose purchase cost looks wrong next to their selling price. Selling price = average price sold at (or list price if not sold yet).",
        ...filterNote,
      ],
      summary: [
        { label: "Sales with no cost", value: money(k.missingSales) },
        { label: "Sales under 25% cost", value: money(k.lowSales) },
        { label: "Differs from others", value: String(k.differs) },
        { label: "Sold at a loss", value: String(k.loss) },
      ],
      columns: ["Product", "Batch", "Cost", "Selling price", "Cost %", "Other batches", "Sold", "Sales", "Remaining", "Issues"],
      numericColumns: [2, 3, 4, 5, 6, 7, 8],
      rows: visible.map((r) => [
        r.product,
        r.batch,
        money(r.cost),
        priceText(r),
        pctText(r),
        money(r.peerCost),
        r.soldQty.toLocaleString(),
        money(r.sales),
        r.remaining.toLocaleString(),
        r.issues.map((i) => ISSUE_LABEL[i]).join(", ") + (r.packHint ? `; cost ${r.packHint}` : ""),
      ]),
    });

  const exportExcel = () =>
    downloadWorkbook("Cost_Check", [
      {
        name: "Cost check",
        rows: [
          ["Product", "Batch", "Received", "Cost", "Selling price", "Price source", "Cost % of price", "Other batches (median cost)", "Units sold", "Sales", "Remaining", "Issues", "Pack-size hint", "Stock ID"],
          ...visible.map((r) => [
            r.product,
            r.batch,
            formatDbTime(r.received, "yyyy-MM-dd"),
            r.cost,
            r.priceSource === "none" ? "" : r.price,
            r.priceSource === "sold" ? "Avg sold" : r.priceSource === "list" ? "List price" : "",
            r.costPct ?? "",
            r.peerCost ?? "",
            r.soldQty,
            r.sales,
            r.remaining,
            r.issues.map((i) => ISSUE_LABEL[i]).join(", "),
            r.packHint ? `Cost ${r.packHint}` : "",
            r.stock.id,
          ]),
        ],
        money: [3, 4, 7, 9],
        pct: [6],
        int: [8, 10],
        widths: [44, 14, 12, 11, 13, 11, 10, 14, 10, 14, 10, 30, 30, 9],
      },
    ]);

  const shown = showAll ? visible : visible.slice(0, PREVIEW);

  return (
    <div className="space-y-6">
      <ReportHeader
        title="Cost check"
        subtitle="Batches whose purchase cost looks wrong next to their selling price. All sales to date for this branch."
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
            Profit = sales − units × the batch&apos;s purchase cost. Fixing a batch&apos;s cost here
            also corrects past profit reports. <span className="font-medium text-gray-700">Selling price</span> is
            the average price the batch sold at, or the product&apos;s list price if it has not sold yet.
          </p>
          {loading || !rows ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : visible.length === 0 ? (
            <EmptyState
              text={rows.length === 0 ? "No cost problems found. Every batch has a sensible cost." : "No batches match these filters."}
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
                      <Th right>Selling price</Th>
                      <Th right>Cost %</Th>
                      <Th right>Other batches</Th>
                      <Th right>Sold</Th>
                      <Th right>Sales</Th>
                      <Th right>Left</Th>
                      <Th>Issues</Th>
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
                        <td className={cn("p-3 text-right", r.cost <= 0 && "font-semibold text-red-600")}>
                          {r.cost > 0 ? peso(r.cost) : "Not set"}
                        </td>
                        <td className="whitespace-nowrap p-3 text-right">
                          {r.priceSource === "none" ? "—" : peso(r.price)}
                          {r.priceSource === "list" && <div className="text-xs text-gray-500">list price</div>}
                        </td>
                        <td className="p-3 text-right">{r.costPct === null ? "—" : `${(r.costPct * 100).toFixed(1)}%`}</td>
                        <td className="p-3 text-right">{r.peerCost === null ? "—" : peso(r.peerCost)}</td>
                        <td className="p-3 text-right">{r.soldQty ? r.soldQty.toLocaleString() : "—"}</td>
                        <td className="p-3 text-right font-medium">{r.sales ? peso(r.sales) : "—"}</td>
                        <td className="p-3 text-right">{r.remaining ? r.remaining.toLocaleString() : "—"}</td>
                        <td className="min-w-44 p-3">
                          <div className="flex flex-wrap gap-1">
                            {r.issues.map((i) => (
                              <span
                                key={i}
                                title={ISSUE_HELP[i]}
                                className={cn(
                                  "inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
                                  ISSUE_STYLE[i]
                                )}
                              >
                                {ISSUE_LABEL[i]}
                              </span>
                            ))}
                          </div>
                          {r.packHint && (
                            <p className="mt-1 text-xs text-violet-700">
                              Maybe a per-piece cost: {r.packHint}
                            </p>
                          )}
                        </td>
                        {canEdit && (
                          <td className="whitespace-nowrap p-3">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setEditing(r.stock)}
                              aria-label={`Fix cost of ${r.product} batch ${r.batch}`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Fix cost
                            </Button>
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
          // Re-evaluate in place: a fixed batch drops off the list (or moves).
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
    </div>
  );
}
