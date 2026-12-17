/* eslint-disable @typescript-eslint/no-explicit-any */
import { supabase } from "@/lib/supabase/client";
import {
  chunk,
  fetchAllRows,
  inLocalRange,
  localMonthKey,
  monthsInRange,
  paddedBounds,
  dayKey,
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
 * - Expenses: branch operating expenses dated in the period. Expenses are not
 *   tagged by channel, so this is the branch-wide figure.
 * - Net profit: Gross profit − Expenses.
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

export interface Totals {
  sales: number;
  cost: number;
  grossProfit: number;
  collections: number;
  expenses: number;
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
}

const emptyTotals = (): Totals => ({
  sales: 0,
  cost: 0,
  grossProfit: 0,
  collections: 0,
  expenses: 0,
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
  const { from, to } = paddedBounds(range);

  // 1. Sales with their items and FIFO cost.
  const txRows = await fetchAllRows(() =>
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
  );
  const transactions = txRows.filter((t: any) => inLocalRange(t.created_at, range));

  // 2. Collections. Bulk/agent invoices are paid through transaction_payments;
  //    consignments are settled as a whole through consignment_payments.
  const wantsInvoicePayments = txTypes.some((t) => t !== "consignment_sale");
  const wantsConsignment = txTypes.includes("consignment_sale");

  const [invoicePayments, consignmentPayments, expenses] = await Promise.all([
    wantsInvoicePayments
      ? loadInvoicePayments(branchId, txTypes, range, from, to)
      : Promise.resolve([] as CollectionRow[]),
    wantsConsignment
      ? loadConsignmentPayments(branchId, range, from, to)
      : Promise.resolve([] as CollectionRow[]),
    // 3. Branch expenses — a plain DATE column, so the exact range is safe.
    fetchAllRows(() =>
      supabase
        .from("expenses")
        .select("id, expense_date, amount")
        .eq("branch_id", branchId)
        .gte("expense_date", dayKey(range.startDate))
        .lte("expense_date", dayKey(range.endDate))
        .order("expense_date", { ascending: true })
        .order("id", { ascending: true })
    ),
  ]);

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
    m.cost += cost;
    m.transactions += 1;

    const ch = channelMap.get(t.transaction_type);
    if (ch) {
      ch.sales += sales;
      ch.cost += cost;
      ch.transactions += 1;
    }
  });

  collections.forEach((c) => {
    bucket(c.date).collections += c.amount;
  });
  expenses.forEach((e: any) => {
    bucket(e.expense_date).expenses += num(e.amount);
  });

  const months = Array.from(monthMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((m) => ({
      ...m,
      grossProfit: m.sales - m.cost,
      netProfit: m.sales - m.cost - m.expenses,
    }));

  const totals = months.reduce((acc, m) => {
    acc.sales += m.sales;
    acc.cost += m.cost;
    acc.collections += m.collections;
    acc.expenses += m.expenses;
    acc.transactions += m.transactions;
    return acc;
  }, emptyTotals());
  totals.grossProfit = totals.sales - totals.cost;
  totals.netProfit = totals.grossProfit - totals.expenses;

  const channels = Array.from(channelMap.values()).map((c) => ({
    ...c,
    grossProfit: c.sales - c.cost,
  }));

  return { totals, months, channels, lines, collections };
}

async function loadInvoicePayments(
  branchId: number,
  txTypes: string[],
  range: DateRange,
  from: string,
  to: string
): Promise<CollectionRow[]> {
  const payments = (
    await fetchAllRows(() =>
      supabase
        .from("transaction_payments")
        .select("id, amount, payment_date, payment_method, transaction_id")
        .gte("payment_date", from)
        .lte("payment_date", to)
        .order("payment_date", { ascending: true })
        .order("id", { ascending: true })
    )
  ).filter((p: any) => inLocalRange(p.payment_date, range));

  const ids = Array.from(
    new Set(payments.map((p: any) => p.transaction_id).filter(Boolean))
  );
  const txMap = new Map<number, any>();
  for (const part of chunk(ids)) {
    const data = await fetchAllRows(() =>
      supabase
        .from("transactions")
        .select("id, transaction_number, customer_name, transaction_type")
        .in("id", part)
        .eq("branch_id", branchId)
        .in("transaction_type", txTypes)
        .order("id", { ascending: true })
    );
    data.forEach((t: any) => txMap.set(t.id, t));
  }

  const rows: CollectionRow[] = [];
  payments.forEach((p: any) => {
    // Payments of other branches / channels have no match and drop out.
    const t = txMap.get(p.transaction_id);
    if (!t) return;
    rows.push({
      id: `tp-${p.id}`,
      date: p.payment_date,
      source: t.transaction_type === "agent_sale" ? "Agent" : "Bulk invoice",
      reference: t.transaction_number,
      customer: t.customer_name || "-",
      method: p.payment_method || "-",
      amount: num(p.amount),
    });
  });
  return rows;
}

async function loadConsignmentPayments(
  branchId: number,
  range: DateRange,
  from: string,
  to: string
): Promise<CollectionRow[]> {
  const payments = (
    await fetchAllRows(() =>
      supabase
        .from("consignment_payments")
        .select("id, consignment_id, amount, payment_date, payment_method")
        .gte("payment_date", from)
        .lte("payment_date", to)
        .order("payment_date", { ascending: true })
        .order("id", { ascending: true })
    )
  ).filter((p: any) => inLocalRange(p.payment_date, range));

  const ids = Array.from(
    new Set(payments.map((p: any) => p.consignment_id).filter(Boolean))
  );
  const cMap = new Map<number, any>();
  for (const part of chunk(ids)) {
    const data = await fetchAllRows(() =>
      supabase
        .from("consignments")
        .select("id, branch_id, consignment_number, customer_name")
        .in("id", part)
        .eq("branch_id", branchId)
        .order("id", { ascending: true })
    );
    data.forEach((c: any) => cMap.set(c.id, c));
  }

  const rows: CollectionRow[] = [];
  payments.forEach((p: any) => {
    const c = cMap.get(p.consignment_id);
    if (!c) return;
    rows.push({
      id: `cp-${p.id}`,
      date: p.payment_date,
      source: "Consignment",
      reference: c.consignment_number,
      customer: c.customer_name || "-",
      method: p.payment_method || "-",
      amount: num(p.amount),
    });
  });
  return rows;
}

export const marginOf = (profit: number, sales: number) =>
  sales > 0 ? (profit / sales) * 100 : 0;
