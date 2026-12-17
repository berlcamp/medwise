/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { StockBatchDetailsModal } from "@/components/StockBatchDetailsModal";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  CHANNEL_TX_TYPE,
  REPORTABLE_SALE_TYPES,
  type ReportChannel,
} from "@/lib/constants";
import { useAppSelector } from "@/lib/redux/hook";
import { supabase } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import {
  fetchConsignmentsForSales,
  saleStatusOf,
} from "@/lib/utils/consignmentPayments";
import {
  dayBoundsUtc,
  fetchAllRows,
  formatDbTime,
  formatPeriod,
  inLocalRange,
  presetRange,
  type DateRange,
  type PeriodPreset,
} from "@/lib/utils/reportDates";
import { downloadWorkbook } from "@/lib/utils/reportExcel";
import { exportReportPdf } from "@/lib/utils/reportPdf";
import {
  Boxes,
  ChevronRight,
  Receipt,
  Search,
  ShoppingCart,
  Wallet,
  X,
} from "lucide-react";
import {
  Fragment,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";
import toast from "react-hot-toast";
import { ReportPeriodPicker } from "./ReportPeriodPicker";
import {
  ChipGroup,
  EmptyState,
  FilterLabel,
  KpiGrid,
  ReportHeader,
  STATUS_ORDER,
  ShowMore,
  StatusBadge,
  Th,
  pct,
  peso,
  type Kpi,
} from "./ReportKit";

const CHANNEL_TITLE: Record<string, string> = {
  bulk: "Bulk",
  consignment: "Consignment",
  agent: "Agent",
};

const PRESETS: PeriodPreset[] = ["today", "this_week", "this_month", "last_month", "ytd"];
const PREVIEW = 100;

interface Invoice {
  id: number;
  number: string;
  date: string;
  customer: string;
  total: number;
  /** Amount received on the invoice; null for consignment sales, which are
   *  settled per consignment rather than per sale. */
  paid: number | null;
  balance: number | null;
  status: string;
  units: number;
  items: any[];
  search: string;
}

/**
 * Sales invoices for one channel: every sale in the period with what has been
 * paid on it, filterable by payment status and searchable. Totals match the
 * Overview & Profit and Daily summary tabs for the same period.
 */
export default function SalesReport({ channel }: { channel?: ReportChannel } = {}) {
  const selectedBranchId = useAppSelector((state) => state.branch.selectedBranchId);

  const [preset, setPreset] = useState<PeriodPreset>("this_month");
  const [range, setRange] = useState<DateRange>(() => presetRange("this_month"));
  const [status, setStatus] = useState("All");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);

  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [showAll, setShowAll] = useState(false);
  const [batchStockId, setBatchStockId] = useState<number | null>(null);

  // Consignment sales are settled as a whole consignment, so they have no
  // per-sale paid amount and their status comes from the consignment ledger.
  const isConsignment = channel === "consignment";
  const title = `${channel ? CHANNEL_TITLE[channel] : "All"} sales invoices`;

  const load = useCallback(async () => {
    if (!selectedBranchId) return;
    setLoading(true);
    try {
      const { from, to } = dayBoundsUtc(range.startDate, range.endDate);
      const rows = (
        await fetchAllRows(() =>
          supabase
            .from("transactions")
            .select(
              `id, transaction_number, transaction_type, customer_name, total_amount,
               payment_status, consignment_id, created_at,
               transaction_items(*, product:product_id(name)),
               transaction_payments(amount)`
            )
            .eq("branch_id", selectedBranchId)
            .in(
              "transaction_type",
              channel ? [CHANNEL_TX_TYPE[channel]] : REPORTABLE_SALE_TYPES
            )
            .gte("created_at", from)
            .lte("created_at", to)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
        )
      ).filter((t: any) => inLocalRange(t.created_at, range));

      const consignments = await fetchConsignmentsForSales(rows);

      setInvoices(
        rows.map((t: any) => {
          const total = Number(t.total_amount) || 0;
          const items = t.transaction_items || [];
          const settledPerConsignment = t.transaction_type === "consignment_sale";
          const paid = settledPerConsignment
            ? null
            : (t.transaction_payments || []).reduce(
                (s: number, p: any) => s + (Number(p.amount) || 0),
                0
              );
          return {
            id: t.id,
            number: t.transaction_number,
            date: t.created_at,
            customer: t.customer_name || "-",
            total,
            paid,
            balance: paid === null ? null : Math.max(Math.round((total - paid) * 100) / 100, 0),
            status: saleStatusOf(t, consignments),
            units: items.reduce((s: number, i: any) => s + (Number(i.quantity) || 0), 0),
            items,
            search: [
              t.transaction_number,
              t.customer_name,
              ...items.map((i: any) => i.product?.name),
            ]
              .filter(Boolean)
              .join(" ")
              .toLowerCase(),
          };
        })
      );
      setExpanded(new Set());
      setShowAll(false);
    } catch (err) {
      console.error(err);
      toast.error("Failed to load sales");
    } finally {
      setLoading(false);
    }
  }, [selectedBranchId, channel, range]);

  useEffect(() => {
    load();
  }, [load]);

  // ---- Filtering (client side, instant) ----
  const searched = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return (invoices ?? []).filter((i) => !q || i.search.includes(q));
  }, [invoices, deferredQuery]);

  const statusCounts = useMemo(() => {
    const m = new Map<string, number>();
    searched.forEach((i) => m.set(i.status, (m.get(i.status) || 0) + 1));
    return m;
  }, [searched]);

  const visible = useMemo(
    () => (status === "All" ? searched : searched.filter((i) => i.status === status)),
    [searched, status]
  );

  // Keep the chosen status if it disappears from the data (shows an empty
  // list with a clear message rather than silently resetting).
  const statusOptions = [
    { value: "All", label: "All", hint: searched.length.toLocaleString() },
    ...[...STATUS_ORDER, ...Array.from(statusCounts.keys())]
      .filter((s, i, arr) => arr.indexOf(s) === i)
      .filter((s) => statusCounts.has(s) || s === status)
      .map((s) => ({
        value: s,
        label: s,
        hint: (statusCounts.get(s) || 0).toLocaleString(),
      })),
  ];

  // ---- Totals for what is shown ----
  const t = useMemo(() => {
    const sum = (f: (i: Invoice) => number) => visible.reduce((s, i) => s + f(i), 0);
    const sales = sum((i) => i.total);
    const settled = isConsignment
      ? sum((i) => (i.status === "Paid" ? i.total : 0))
      : sum((i) => i.paid ?? 0);
    const outstanding = isConsignment
      ? sum((i) => (i.status !== "Paid" ? i.total : 0))
      : sum((i) => i.balance ?? 0);
    return {
      sales,
      count: visible.length,
      settled,
      outstanding,
      openCount: visible.filter((i) => i.status !== "Paid").length,
      units: sum((i) => i.units),
      lines: sum((i) => i.items.length),
    };
  }, [visible, isConsignment]);

  const kpis: Kpi[] = [
    {
      label: "Total sales",
      value: peso(t.sales),
      sub: `${t.count.toLocaleString()} invoices · avg ${peso(t.count ? t.sales / t.count : 0)}`,
      help: "Invoiced total of the sales listed below (period, status and search applied). With no status or search filter this matches Overview & Profit and Daily summary.",
      icon: ShoppingCart,
      tone: "bg-blue-50 text-blue-600",
    },
    isConsignment
      ? {
          label: "Settled sales",
          value: peso(t.settled),
          sub: `${pct(t.sales ? (t.settled / t.sales) * 100 : 0)} of sales`,
          help: "Consignment sales are paid as a whole consignment. This is the total of sales whose consignment is fully paid.",
          icon: Wallet,
          tone: "bg-green-50 text-green-700",
        }
      : {
          label: "Collected",
          value: peso(t.settled),
          sub: `${pct(t.sales ? (t.settled / t.sales) * 100 : 0)} of sales`,
          help: "Payments recorded against the invoices listed below, whenever they were received.",
          icon: Wallet,
          tone: "bg-green-50 text-green-700",
        },
    {
      label: isConsignment ? "Not yet settled" : "Outstanding balance",
      value: peso(t.outstanding),
      sub: `${t.openCount.toLocaleString()} unpaid or partial`,
      help: isConsignment
        ? "Total of sales whose consignment is not fully paid yet."
        : "What customers still owe on the invoices listed below: invoice total minus payments received.",
      icon: Receipt,
      tone: "bg-red-50 text-red-600",
    },
    {
      label: "Units sold",
      value: t.units.toLocaleString(),
      sub: `${t.lines.toLocaleString()} line items`,
      help: "Total quantity of all items on the invoices listed below.",
      icon: Boxes,
      tone: "bg-violet-50 text-violet-600",
    },
  ];

  const toggle = (id: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // ---- Downloads (exactly what is listed) ----
  const filterNote = [
    status !== "All" ? `Status: ${status}` : "",
    deferredQuery.trim() ? `Search: "${deferredQuery.trim()}"` : "",
  ]
    .filter(Boolean)
    .join("   |   ");
  const money = (n: number | null) =>
    n === null
      ? "-"
      : Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fileName = `Sales_Invoices_${channel ? CHANNEL_TITLE[channel] : "All"}`;

  const exportPdf = () => {
    exportReportPdf({
      title,
      fileName,
      meta: [`Period: ${formatPeriod(range)}`, ...(filterNote ? [filterNote] : [])],
      summary: [
        { label: "Total sales", value: money(t.sales) },
        { label: "Invoices", value: String(t.count) },
        { label: isConsignment ? "Settled" : "Collected", value: money(t.settled) },
        { label: isConsignment ? "Not yet settled" : "Outstanding", value: money(t.outstanding) },
      ],
      columns: [
        "Date",
        "Invoice #",
        "Customer",
        "Products",
        "Units",
        "Total",
        ...(isConsignment ? [] : ["Paid", "Balance"]),
        "Status",
      ],
      numericColumns: isConsignment ? [4, 5] : [4, 5, 6, 7],
      rows: visible.map((i) => [
        formatDbTime(i.date, "MMM dd, yyyy HH:mm"),
        i.number,
        i.customer,
        i.items.map((it: any) => it.product?.name).filter(Boolean).join(", ") || "-",
        i.units,
        money(i.total),
        ...(isConsignment ? [] : [money(i.paid), money(i.balance)]),
        i.status,
      ]),
    });
  };

  const exportExcel = () => {
    downloadWorkbook(fileName, [
      {
        name: "Invoices",
        rows: [
          ["Date", "Invoice #", "Customer", "Units", "Total", ...(isConsignment ? [] : ["Paid", "Balance"]), "Status"],
          ...visible.map((i) => [
            formatDbTime(i.date, "MMM dd, yyyy HH:mm"),
            i.number,
            i.customer,
            i.units,
            i.total,
            ...(isConsignment ? [] : [i.paid ?? 0, i.balance ?? 0]),
            i.status,
          ]),
        ],
        int: [3],
        money: isConsignment ? [4] : [4, 5, 6],
        widths: [18, 16, 28, 8, 14, ...(isConsignment ? [] : [14, 14]), 10],
      },
      {
        name: "Items",
        rows: [
          ["Date", "Invoice #", "Customer", "Product", "Batch", "Mfg date", "Expiry", "Qty", "Price", "Line total", "Status"],
          ...visible.flatMap((i) =>
            i.items.map((it: any) => [
              formatDbTime(i.date, "MMM dd, yyyy HH:mm"),
              i.number,
              i.customer,
              it.product?.name || "-",
              it.batch_no || "-",
              it.date_manufactured || "-",
              it.expiration_date || "-",
              Number(it.quantity) || 0,
              Number(it.price) || 0,
              Number(it.total) || 0,
              i.status,
            ])
          ),
        ],
        int: [7],
        money: [8, 9],
        widths: [18, 16, 26, 30, 12, 12, 12, 7, 12, 13, 10],
      },
    ]);
  };

  const shown = showAll ? visible : visible.slice(0, PREVIEW);
  const colCount = isConsignment ? 7 : 9;

  return (
    <div className="space-y-6">
      <ReportHeader
        title={title}
        subtitle={formatPeriod(range)}
        loading={loading}
        canExport={visible.length > 0}
        onRefresh={load}
        onPdf={exportPdf}
        onExcel={exportExcel}
      >
        <div>
          <FilterLabel>Period</FilterLabel>
          <ReportPeriodPicker
            preset={preset}
            range={range}
            presets={PRESETS}
            onChange={(p, r) => {
              setPreset(p);
              setRange(r);
            }}
          />
        </div>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <FilterLabel>Payment status</FilterLabel>
            <ChipGroup label="Payment status" options={statusOptions} value={status} onChange={setStatus} />
          </div>
          <div className="relative w-full lg:w-80">
            <label htmlFor={`sales-search-${channel ?? "all"}`} className="sr-only">
              Search invoices
            </label>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
            <Input
              id={`sales-search-${channel ?? "all"}`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search invoice #, customer or product"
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

      <KpiGrid items={kpis} loading={loading || !invoices} />

      <Card className="py-0">
        <CardContent className="p-5">
          {isConsignment && (
            <p className="mb-3 text-sm text-gray-500">
              Consignment sales are paid as a whole consignment, so each sale shows its
              consignment&apos;s payment status. See the Payments tab for collections.
            </p>
          )}
          {loading || !invoices ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : visible.length === 0 ? (
            <EmptyState
              text={
                invoices.length === 0
                  ? "No sales in this period."
                  : "No invoices match these filters."
              }
              hint={invoices.length === 0 ? "Try a longer period above." : "Clear the search or pick another status."}
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-gray-50 text-gray-600">
                      <Th className="w-10">
                        <span className="sr-only">Show items</span>
                      </Th>
                      <Th>Date</Th>
                      <Th>Invoice #</Th>
                      <Th>Customer</Th>
                      <Th right>Units</Th>
                      <Th right>Total</Th>
                      {!isConsignment && <Th right>Paid</Th>}
                      {!isConsignment && <Th right>Balance</Th>}
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((i) => {
                      const open = expanded.has(i.id);
                      return (
                        <Fragment key={i.id}>
                          <tr
                            className={cn("cursor-pointer border-b hover:bg-gray-50", open && "bg-blue-50/40")}
                            onClick={() => toggle(i.id)}
                          >
                            <td className="p-3">
                              <button
                                type="button"
                                aria-expanded={open}
                                aria-label={`${open ? "Hide" : "Show"} items of ${i.number}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggle(i.id);
                                }}
                                className="rounded p-1 text-gray-500 hover:bg-gray-100"
                              >
                                <ChevronRight
                                  className={cn("h-4 w-4 transition-transform", open && "rotate-90")}
                                />
                              </button>
                            </td>
                            <td className="whitespace-nowrap p-3">{formatDbTime(i.date, "MMM dd, yyyy HH:mm")}</td>
                            <td className="whitespace-nowrap p-3 font-medium">{i.number}</td>
                            <td className="p-3">{i.customer}</td>
                            <td className="p-3 text-right tabular-nums">{i.units.toLocaleString()}</td>
                            <td className="p-3 text-right font-medium tabular-nums">{peso(i.total)}</td>
                            {!isConsignment && (
                              <td className="p-3 text-right tabular-nums">{peso(i.paid ?? 0)}</td>
                            )}
                            {!isConsignment && (
                              <td
                                className={cn(
                                  "p-3 text-right tabular-nums",
                                  (i.balance ?? 0) > 0 ? "font-semibold text-red-600" : "text-gray-400"
                                )}
                              >
                                {peso(i.balance ?? 0)}
                              </td>
                            )}
                            <td className="p-3">
                              <StatusBadge status={i.status} />
                            </td>
                          </tr>
                          {open && (
                            <tr className="border-b bg-gray-50/60">
                              <td />
                              <td colSpan={colCount - 1} className="px-3 pb-3 pt-1">
                                <ItemsTable items={i.items} onBatch={setBatchStockId} />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                  <tfoot className="tabular-nums">
                    <tr className="bg-gray-100 font-semibold">
                      <td />
                      <td className="p-3" colSpan={3}>
                        Total · {t.count.toLocaleString()} invoices
                      </td>
                      <td className="p-3 text-right">{t.units.toLocaleString()}</td>
                      <td className="p-3 text-right">{peso(t.sales)}</td>
                      {!isConsignment && <td className="p-3 text-right">{peso(t.settled)}</td>}
                      {!isConsignment && <td className="p-3 text-right text-red-600">{peso(t.outstanding)}</td>}
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
              <ShowMore shown={shown.length} total={visible.length} onClick={() => setShowAll(true)} />
            </>
          )}
        </CardContent>
      </Card>

      <StockBatchDetailsModal
        isOpen={batchStockId !== null}
        onClose={() => setBatchStockId(null)}
        stockId={batchStockId}
      />
    </div>
  );
}

function ItemsTable({
  items,
  onBatch,
}: {
  items: any[];
  onBatch: (stockId: number) => void;
}) {
  if (!items.length) return <p className="py-2 text-sm text-gray-500">No items.</p>;
  return (
    <table className="w-full rounded-md border bg-white text-xs">
      <thead>
        <tr className="border-b text-gray-500">
          <th className="p-2 text-left font-medium">Product</th>
          <th className="p-2 text-left font-medium">Batch</th>
          <th className="p-2 text-left font-medium">Expiry</th>
          <th className="p-2 text-right font-medium">Qty</th>
          <th className="p-2 text-right font-medium">Price</th>
          <th className="p-2 text-right font-medium">Line total</th>
        </tr>
      </thead>
      <tbody className="tabular-nums">
        {items.map((it: any, idx: number) => (
          <tr key={it.id ?? idx} className="border-b last:border-0">
            <td className="p-2">{it.product?.name || "-"}</td>
            <td className="p-2">
              {it.batch_no ? (
                it.product_stock_id ? (
                  <button
                    type="button"
                    className="font-medium text-blue-600 hover:text-blue-800 hover:underline"
                    onClick={(e) => {
                      e.stopPropagation();
                      onBatch(it.product_stock_id);
                    }}
                  >
                    {it.batch_no}
                  </button>
                ) : (
                  it.batch_no
                )
              ) : (
                "-"
              )}
            </td>
            <td className="p-2">{it.expiration_date || "-"}</td>
            <td className="p-2 text-right">{Number(it.quantity) || 0}</td>
            <td className="p-2 text-right">{peso(Number(it.price) || 0)}</td>
            <td className="p-2 text-right font-medium">{peso(Number(it.total) || 0)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
