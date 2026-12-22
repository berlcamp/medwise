/* eslint-disable @typescript-eslint/no-explicit-any */
import { supabase } from "@/lib/supabase/client";
import { REPORTABLE_SALE_TYPES } from "@/lib/constants";
import {
  dayBoundsUtc,
  dayKey,
  fetchAllRows,
  inLocalRange,
  localMonthKey,
  monthsInRange,
  type DateRange,
} from "@/lib/utils/reportDates";

/**
 * Data behind the Bulk / Consignment / Bulk + Consignments profit dashboards.
 *
 * Definitions (shown to users in the card help popovers):
 * - Sales: invoiced total (`transactions.total_amount`) of sales dated in the
 *   period — the same figure the Sales and Daily tabs add up.
 * - Cost of goods: FIFO purchase price × quantity of each item sold.
 * - Gross profit: Sales − Cost of goods.
 * - Collections: cash actually received in the period (bulk invoice payments
 *   and consignment settlements), including payments on older invoices.
 * - Expenses (allocated): expenses are recorded per branch, not per channel,
 *   so each month's branch expenses are shared out by that month's share of
 *   the branch's sales. The channels then add up to the branch total instead
 *   of each one carrying every expense.
 * - Net profit: Gross profit − Expenses (allocated).
 */

export const TX_TYPE_LABEL: Record<string, string> = {
  bulk: "Bulk",
  consignment_sale: "Consignment",
  agent_sale: "Agent",
};

export interface SaleLine {
  txId: number;
  date: string;
  transactionNumber: string;
  type: string;
  customer: string;
  product: string;
  quantity: number;
  price: number;
  lineTotal: number;
  costPrice: number;
  cost: number;
  profit: number;
}

export interface CollectionRow {
  id: string;
  date: string;
  source: "Bulk invoice" | "Consignment" | "Agent";
  reference: string;
  customer: string;
  method: string;
  amount: number;
}

/** A payment with the cost and profit of the sale it pays for, pro rata. */
export interface CollectedRow extends CollectionRow {
  /** Date of the invoice being paid ("" for a consignment, which has many). */
  saleDate: string;
  cost: number;
  profit: number;
  /** Some of the goods paid for have no purchase cost, so profit is overstated. */
  missingCost: boolean;
}

export interface CollectedTotals {
  payments: number;
  collected: number;
  cost: number;
  profit: number;
}

export interface CollectedProfitData {
  totals: CollectedTotals;
  months: (CollectedTotals & { month: string })[];
  rows: CollectedRow[];
}

export interface Totals {
  sales: number;
  cost: number;
  grossProfit: number;
  collections: number;
  /** Expenses allocated to this report's channels by sales share. */
  expenses: number;
  /** All branch expenses in the period, before allocation. */
  branchExpenses: number;
  /** Sales of every channel in the branch — the allocation base. */
  branchSales: number;
  netProfit: number;
  transactions: number;
}

export interface MonthRow extends Totals {
  month: string; // yyyy-MM
}

export interface ChannelRow {
  type: string;
  label: string;
  sales: number;
  cost: number;
  grossProfit: number;
  transactions: number;
}

export interface ProfitDashboardData {
  totals: Totals;
  months: MonthRow[];
  channels: ChannelRow[];
  lines: SaleLine[];
  collections: CollectionRow[];
  /** True when the report covers every sales channel (no allocation needed). */
  coversAllChannels: boolean;
}

const emptyTotals = (): Totals => ({
  sales: 0,
  cost: 0,
  grossProfit: 0,
  collections: 0,
  expenses: 0,
  branchExpenses: 0,
  branchSales: 0,
  netProfit: 0,
  transactions: 0,
});

const num = (v: any) => Number(v) || 0;

export async function loadProfitDashboard(params: {
  branchId: number;
  txTypes: string[];
  range: DateRange;
}): Promise<ProfitDashboardData> {
  const { branchId, txTypes, range } = params;
  // Exact UTC bounds of the local days (see lib/utils/dbTime.ts); rows are
  // still kept by local day below, so the month buckets always agree.
  const { from, to } = dayBoundsUtc(range.startDate, range.endDate);

  const otherTypes = REPORTABLE_SALE_TYPES.filter((t) => !txTypes.includes(t));
  const coversAllChannels = otherTypes.length === 0;
  const wantsInvoicePayments = txTypes.some((t) => t !== "consignment_sale");
  const wantsConsignment = txTypes.includes("consignment_sale");

  // Everything is independent, so it all loads at once.
  const [txRows, otherSales, invoicePayments, consignmentPayments, expenses] =
    await Promise.all([
      // 1. Sales with their items and FIFO cost.
      fetchAllRows(() =>
        supabase
          .from("transactions")
          .select(
            `id, transaction_number, transaction_type, customer_name, total_amount, created_at,
             transaction_items(quantity, price, total, product:product_id(name), stock:product_stock_id(purchase_price))`
          )
          .eq("branch_id", branchId)
          .in("transaction_type", txTypes)
          .gte("created_at", from)
          .lte("created_at", to)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
      ),
      // 2. The branch's other sales channels — totals only, for allocating
      //    expenses by sales share.
      coversAllChannels
        ? Promise.resolve([] as any[])
        : fetchAllRows(() =>
            supabase
              .from("transactions")
              .select("id, total_amount, created_at")
              .eq("branch_id", branchId)
              .in("transaction_type", otherTypes)
              .gte("created_at", from)
              .lte("created_at", to)
              .order("id", { ascending: true })
          ),
      // 3. Collections. Bulk/agent invoices are paid through
      //    transaction_payments; consignments are settled as a whole through
      //    consignment_payments.
      wantsInvoicePayments
        ? loadInvoicePayments(branchId, txTypes, range, from, to)
        : Promise.resolve([] as CollectionRow[]),
      wantsConsignment
        ? loadConsignmentPayments(branchId, range, from, to)
        : Promise.resolve([] as CollectionRow[]),
      // 4. Branch expenses — a plain DATE column, so the day keys are exact.
      fetchAllRows(() =>
        supabase
          .from("expenses")
          .select("id, expense_date, amount")
          .eq("branch_id", branchId)
          .gte("expense_date", dayKey(range.startDate))
          .lte("expense_date", dayKey(range.endDate))
          .order("id", { ascending: true })
      ),
    ]);

  const transactions = txRows.filter((t: any) => inLocalRange(t.created_at, range));
  const collections = [...invoicePayments, ...consignmentPayments].sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  // ---- Aggregate ----
  const monthMap = new Map<string, MonthRow>(
    monthsInRange(range).map((m) => [m, { month: m, ...emptyTotals() }])
  );
  const bucket = (value: string) => {
    const key = localMonthKey(value);
    let row = monthMap.get(key);
    if (!row) {
      row = { month: key, ...emptyTotals() };
      monthMap.set(key, row);
    }
    return row;
  };

  const channelMap = new Map<string, ChannelRow>(
    txTypes.map((t) => [
      t,
      { type: t, label: TX_TYPE_LABEL[t] || t, sales: 0, cost: 0, grossProfit: 0, transactions: 0 },
    ])
  );

  const lines: SaleLine[] = [];

  transactions.forEach((t: any) => {
    const sales = num(t.total_amount);
    let cost = 0;
    (t.transaction_items || []).forEach((item: any) => {
      const costPrice = num(item.stock?.purchase_price);
      const qty = num(item.quantity);
      const lineTotal = num(item.total);
      const lineCost = costPrice * qty;
      cost += lineCost;
      lines.push({
        txId: t.id,
        date: t.created_at,
        transactionNumber: t.transaction_number,
        type: TX_TYPE_LABEL[t.transaction_type] || t.transaction_type,
        customer: t.customer_name || "-",
        product: item.product?.name || "-",
        quantity: qty,
        price: num(item.price),
        lineTotal,
        costPrice,
        cost: lineCost,
        profit: lineTotal - lineCost,
      });
    });

    const m = bucket(t.created_at);
    m.sales += sales;
    m.branchSales += sales;
    m.cost += cost;
    m.transactions += 1;

    const ch = channelMap.get(t.transaction_type);
    if (ch) {
      ch.sales += sales;
      ch.cost += cost;
      ch.transactions += 1;
    }
  });

  otherSales
    .filter((t: any) => inLocalRange(t.created_at, range))
    .forEach((t: any) => {
      bucket(t.created_at).branchSales += num(t.total_amount);
    });
  collections.forEach((c) => {
    bucket(c.date).collections += c.amount;
  });
  expenses.forEach((e: any) => {
    bucket(e.expense_date).branchExpenses += num(e.amount);
  });

  // Allocate each month's branch expenses by this report's share of that
  // month's branch sales. A month with no sales at all has no basis for a
  // split, so only a report covering every channel carries its expenses.
  const months = Array.from(monthMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((m) => {
      const share = coversAllChannels
        ? 1
        : m.branchSales > 0
          ? m.sales / m.branchSales
          : 0;
      const allocated = m.branchExpenses * share;
      return {
        ...m,
        expenses: allocated,
        grossProfit: m.sales - m.cost,
        netProfit: m.sales - m.cost - allocated,
      };
    });

  const totals = months.reduce((acc, m) => {
    acc.sales += m.sales;
    acc.cost += m.cost;
    acc.collections += m.collections;
    acc.expenses += m.expenses;
    acc.branchExpenses += m.branchExpenses;
    acc.branchSales += m.branchSales;
    acc.transactions += m.transactions;
    return acc;
  }, emptyTotals());
  totals.grossProfit = totals.sales - totals.cost;
  totals.netProfit = totals.grossProfit - totals.expenses;

  const channels = Array.from(channelMap.values()).map((c) => ({
    ...c,
    grossProfit: c.sales - c.cost,
  }));

  return { totals, months, channels, lines, collections, coversAllChannels };
}

/**
 * "Payments received" basis: every payment dated in the period, whenever the
 * sale was made. Each payment carries cost in proportion to its sale's
 * cost-to-revenue ratio, so a partial payment recognises a partial profit.
 */
export async function loadCollectedProfit(params: {
  branchId: number;
  txTypes: string[];
  range: DateRange;
}): Promise<CollectedProfitData> {
  const { branchId, txTypes, range } = params;
  const { from, to } = dayBoundsUtc(range.startDate, range.endDate);

  const [invoice, consignment] = await Promise.all([
    txTypes.some((t) => t !== "consignment_sale")
      ? loadInvoicePayments(branchId, txTypes, range, from, to, true)
      : Promise.resolve([] as CollectedRow[]),
    txTypes.includes("consignment_sale")
      ? loadConsignmentPayments(branchId, range, from, to, true)
      : Promise.resolve([] as CollectedRow[]),
  ]);
  const rows = [...invoice, ...consignment].sort((a, b) => a.date.localeCompare(b.date));

  const empty = (): CollectedTotals => ({ payments: 0, collected: 0, cost: 0, profit: 0 });
  const totals = empty();
  const months = monthsInRange(range).map((month) => ({ month, ...empty() }));
  const byMonth = new Map(months.map((m) => [m.month, m]));
  rows.forEach((r) => {
    [totals, byMonth.get(localMonthKey(r.date))].forEach((t) => {
      if (!t) return;
      t.payments += 1;
      t.collected += r.amount;
      t.cost += r.cost;
      t.profit += r.profit;
    });
  });

  return { totals, months, rows };
}

const ITEM_COST_FIELDS =
  "transaction_items(quantity, total, stock:product_stock_id(purchase_price))";

/** Splits a payment into cost and profit using the items it pays for. */
function costOfPayment(amount: number, items: any[]) {
  let revenue = 0;
  let itemCost = 0;
  let missingCost = items.length === 0;
  items.forEach((i) => {
    const unitCost = num(i.stock?.purchase_price);
    revenue += num(i.total);
    itemCost += unitCost * num(i.quantity);
    if (unitCost <= 0 && num(i.total) > 0) missingCost = true;
  });
  const cost = revenue > 0 ? (amount * itemCost) / revenue : 0;
  return { cost, profit: amount - cost, missingCost };
}

/**
 * Invoice payments in the period, matched to their sale by the database: the
 * inner join keeps only payments on this branch's sales of these channels, in
 * one query instead of fetching every branch's payments and looking their
 * transactions up in batches.
 */
async function loadInvoicePayments(
  branchId: number,
  txTypes: string[],
  range: DateRange,
  from: string,
  to: string,
  /** Also load each sale's items, to fill in cost and profit. */
  withCost = false
): Promise<CollectedRow[]> {
  const payments = await fetchAllRows(() =>
    supabase
      .from("transaction_payments")
      .select(
        `id, amount, payment_date, payment_method, sale:transaction_id!inner(transaction_number, customer_name, transaction_type, branch_id, created_at${withCost ? `, ${ITEM_COST_FIELDS}` : ""})`
      )
      .eq("sale.branch_id", branchId)
      .in("sale.transaction_type", txTypes)
      .gte("payment_date", from)
      .lte("payment_date", to)
      .order("payment_date", { ascending: true })
      .order("id", { ascending: true })
  );

  return payments
    .filter((p: any) => p.sale && inLocalRange(p.payment_date, range))
    .map((p: any) => ({
      id: `tp-${p.id}`,
      date: p.payment_date,
      source: p.sale.transaction_type === "agent_sale" ? "Agent" : "Bulk invoice",
      reference: p.sale.transaction_number,
      customer: p.sale.customer_name || "-",
      method: p.payment_method || "-",
      amount: num(p.amount),
      saleDate: p.sale.created_at || "",
      ...costOfPayment(num(p.amount), p.sale.transaction_items || []),
    }));
}

/** Consignment settlements in the period, scoped to the branch the same way. */
async function loadConsignmentPayments(
  branchId: number,
  range: DateRange,
  from: string,
  to: string,
  /** Also load each sale's items, to fill in cost and profit. */
  withCost = false
): Promise<CollectedRow[]> {
  const payments = await fetchAllRows(() =>
    supabase
      .from("consignment_payments")
      .select(
        `id, amount, payment_date, payment_method, consignment:consignment_id!inner(consignment_number, customer_name, branch_id${withCost ? `, sales:transactions!consignment_id(transaction_type, ${ITEM_COST_FIELDS})` : ""})`
      )
      .eq("consignment.branch_id", branchId)
      .gte("payment_date", from)
      .lte("payment_date", to)
      .order("payment_date", { ascending: true })
      .order("id", { ascending: true })
  );

  return payments
    .filter((p: any) => p.consignment && inLocalRange(p.payment_date, range))
    .map((p: any) => ({
      id: `cp-${p.id}`,
      date: p.payment_date,
      source: "Consignment" as const,
      reference: p.consignment.consignment_number,
      customer: p.consignment.customer_name || "-",
      method: p.payment_method || "-",
      amount: num(p.amount),
      saleDate: "",
      ...costOfPayment(
        num(p.amount),
        (p.consignment.sales || [])
          .filter((t: any) => t.transaction_type === "consignment_sale")
          .flatMap((t: any) => t.transaction_items || [])
      ),
    }));
}

export const marginOf = (profit: number, sales: number) =>
  sales > 0 ? (profit / sales) * 100 : 0;
