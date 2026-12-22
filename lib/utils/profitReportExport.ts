/* eslint-disable @typescript-eslint/no-explicit-any */
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { format } from "date-fns";
import { BRAND_NAME, HEAD_FILL, exportReportPdf } from "@/lib/utils/reportPdf";
import { buildSheet, downloadWorkbook, PCT_FMT } from "@/lib/utils/reportExcel";
import {
  marginOf,
  type CollectedProfitData,
  type ProfitDashboardData,
} from "@/lib/utils/channelProfit";
import { formatDbTime, formatPeriod, monthLabel, type DateRange } from "@/lib/utils/reportDates";

/** Chart series, shared by the on-screen chart and the PDF so they match. */
export const PROFIT_SERIES = [
  { key: "sales", label: "Sales", light: "#257de0", dark: "#338ced" },
  { key: "cost", label: "Cost of goods", light: "#f47230", dark: "#e76624" },
  { key: "grossProfit", label: "Gross profit", light: "#00b894", dark: "#00a888" },
  { key: "expenses", label: "Expenses", light: "#f2a600", dark: "#d28e05" },
] as const;

export type ProfitSeriesKey = (typeof PROFIT_SERIES)[number]["key"];

interface ExportArgs {
  title: string;
  fileName: string;
  range: DateRange;
  data: ProfitDashboardData;
  showChannels: boolean;
}

// Helvetica has no peso glyph, so the PDF uses the ISO code.
const money = (n: number) =>
  Number(n || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const pct = (n: number) => `${n.toFixed(2)}%`;
const stamp = () => format(new Date(), "yyyyMMdd_HHmmss");
const fmtDateTime = (v: string) => formatDbTime(v, "MMM dd, yyyy HH:mm");

const hexToRgb = (hex: string): [number, number, number] => {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
};

const compact = (n: number) => {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return n.toFixed(0);
};

/** A round axis step giving roughly `ticks` gridlines up to `max`. */
const niceStep = (max: number, ticks = 5) => {
  if (max <= 0) return 1;
  const raw = max / ticks;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
};

/** Column/tile label for expenses: allocated unless the report is the whole branch. */
export const expenseLabel = (data: ProfitDashboardData) =>
  data.coversAllChannels ? "Expenses" : "Expenses (allocated)";

/** Share of branch expenses this report carries, in percent. */
export const expenseShare = (data: ProfitDashboardData) =>
  data.totals.branchExpenses > 0
    ? (data.totals.expenses / data.totals.branchExpenses) * 100
    : 0;

/** One-line explanation of the allocation, for downloads (no peso glyph). */
export const allocationNote = (data: ProfitDashboardData) =>
  data.coversAllChannels
    ? ""
    : `Expenses are recorded per branch, so each month's branch expenses are shared by that month's share of branch sales. This report carries ${money(data.totals.expenses)} (${pct(expenseShare(data))}) of ${money(data.totals.branchExpenses)} branch expenses.`;

export function kpiList(data: ProfitDashboardData) {
  const t = data.totals;
  return [
    { label: "Total sales", value: t.sales, sub: `${t.transactions} transactions` },
    { label: "Collections", value: t.collections, sub: "Cash received" },
    { label: "Cost of goods", value: t.cost, sub: "FIFO purchase cost" },
    { label: "Gross profit", value: t.grossProfit, sub: `${pct(marginOf(t.grossProfit, t.sales))} margin` },
    {
      label: expenseLabel(data),
      value: t.expenses,
      sub: data.coversAllChannels
        ? "Branch operating"
        : `${pct(expenseShare(data))} of ${money(t.branchExpenses)} branch`,
    },
    { label: "Net profit", value: t.netProfit, sub: `${pct(marginOf(t.netProfit, t.sales))} net margin` },
    {
      label: "Average sale",
      value: t.transactions > 0 ? t.sales / t.transactions : 0,
      sub: "Per transaction",
    },
    {
      label: "Units sold",
      value: data.lines.reduce((s, l) => s + l.quantity, 0),
      sub: `${data.lines.length} line items`,
      count: true,
    },
  ] as { label: string; value: number; sub: string; count?: boolean }[];
}

// =====================================================================
// PDF
// =====================================================================

export function exportProfitPdf({ title, fileName, range, data, showChannels }: ExportArgs) {
  const doc = new jsPDF({ unit: "pt", format: "a4", orientation: "landscape" });
  const W = doc.internal.pageSize.getWidth();
  const M = 40;
  const innerW = W - M * 2;

  // ----- Header -----
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(BRAND_NAME, W / 2, 40, { align: "center" });
  doc.setFontSize(15);
  doc.text(title, W / 2, 60, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(110);
  doc.text(
    `Period: ${formatPeriod(range)}   |   Generated: ${format(new Date(), "MMM dd, yyyy HH:mm")}   |   Amounts in PHP`,
    W / 2,
    76,
    { align: "center" }
  );
  const note = allocationNote(data);
  if (note) {
    doc.setFontSize(8);
    doc.text(note, W / 2, 89, { align: "center", maxWidth: innerW });
  }
  doc.setTextColor(0);

  // ----- KPI tiles (2 rows × 4) -----
  const kpis = kpiList(data);
  const gap = 10;
  const tileW = (innerW - gap * 3) / 4;
  const tileH = 50;
  let y = note ? 100 : 92;
  kpis.forEach((k, i) => {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x = M + col * (tileW + gap);
    const ty = y + row * (tileH + gap);
    doc.setDrawColor(222, 226, 232);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(x, ty, tileW, tileH, 4, 4, "FD");
    doc.setFontSize(8);
    doc.setTextColor(100);
    doc.text(k.label.toUpperCase(), x + 10, ty + 14);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.setTextColor(k.value < 0 ? 200 : 20, k.value < 0 ? 40 : 20, k.value < 0 ? 40 : 20);
    doc.text(k.count ? k.value.toLocaleString("en-US") : money(k.value), x + 10, ty + 31);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(k.sub, x + 10, ty + 43);
  });
  doc.setTextColor(0);
  y += tileH * 2 + gap + 22;

  // ----- Monthly bar chart -----
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("Monthly performance", M, y);
  doc.setFont("helvetica", "normal");

  // Legend, right-aligned on the title row.
  doc.setFontSize(8);
  let lx = W - M;
  [...PROFIT_SERIES].reverse().forEach((s) => {
    const w = doc.getTextWidth(s.label);
    lx -= w;
    doc.setTextColor(60);
    doc.text(s.label, lx, y);
    lx -= 12;
    doc.setFillColor(...hexToRgb(s.light));
    doc.roundedRect(lx, y - 7, 8, 8, 1.5, 1.5, "F");
    lx -= 14;
  });
  doc.setTextColor(0);

  const chartTop = y + 12;
  const chartH = 190;
  const axisW = 44;
  const plotX = M + axisW;
  const plotW = innerW - axisW;
  const baseY = chartTop + chartH;

  const values = data.months.flatMap((m) => PROFIT_SERIES.map((s) => m[s.key]));
  const maxV = Math.max(0, ...values);
  const minV = Math.min(0, ...values);
  const step = niceStep(Math.max(maxV, -minV, 1));
  const top = Math.ceil(maxV / step) * step || step;
  const bottom = Math.floor(minV / step) * step;
  const span = top - bottom;
  const yOf = (v: number) => baseY - ((v - bottom) / span) * chartH;

  // Gridlines + axis labels
  doc.setFontSize(7);
  for (let v = bottom; v <= top + 1e-6; v += step) {
    const gy = yOf(v);
    doc.setDrawColor(v === 0 ? 150 : 230);
    doc.setLineWidth(v === 0 ? 0.8 : 0.5);
    doc.line(plotX, gy, plotX + plotW, gy);
    doc.setTextColor(120);
    doc.text(compact(v), plotX - 6, gy + 2.5, { align: "right" });
  }

  const n = Math.max(data.months.length, 1);
  const groupW = plotW / n;
  const barGap = 1.5;
  const groupPad = Math.min(groupW * 0.18, 18);
  const barW = Math.max((groupW - groupPad * 2 - barGap * 3) / PROFIT_SERIES.length, 1.5);
  const zeroY = yOf(0);

  data.months.forEach((m, i) => {
    const gx = plotX + i * groupW + groupPad;
    PROFIT_SERIES.forEach((s, si) => {
      const v = m[s.key];
      if (!v) return;
      const by = yOf(Math.max(v, 0));
      const bh = Math.abs(yOf(v) - zeroY);
      doc.setFillColor(...hexToRgb(s.light));
      doc.rect(gx + si * (barW + barGap), by, barW, Math.max(bh, 0.5), "F");
    });
    doc.setTextColor(90);
    doc.setFontSize(n > 14 ? 6 : 7);
    doc.text(
      monthLabel(m.month, n > 6 ? "MMM yy" : "MMM yyyy"),
      plotX + i * groupW + groupW / 2,
      baseY + 11,
      { align: "center" }
    );
  });
  doc.setTextColor(0);

  // ----- Tables -----
  const tableBase = {
    margin: { left: M, right: M },
    styles: { fontSize: 8, cellPadding: 4, overflow: "linebreak" as const },
    headStyles: { fillColor: HEAD_FILL, textColor: 255, fontStyle: "bold" as const },
    alternateRowStyles: { fillColor: [245, 247, 250] as [number, number, number] },
  };
  // Right-aligns numeric columns in the header and total rows too, not just
  // the body, and prints the total row once at the end of the table.
  const right = (cols: number[]) => ({
    columnStyles: Object.fromEntries(cols.map((c) => [c, { halign: "right" as const }])),
    showFoot: "lastPage" as const,
    didParseCell: (hook: any) => {
      if (hook.section !== "body" && cols.includes(hook.column.index)) {
        hook.cell.styles.halign = "right";
      }
    },
  });

  const t = data.totals;
  autoTable(doc, {
    ...tableBase,
    startY: baseY + 28,
    head: [["Month", "Txns", "Sales", "Cost of goods", "Gross profit", "Margin", "Collections", expenseLabel(data), "Net profit"]],
    body: data.months.map((m) => [
      monthLabel(m.month),
      m.transactions,
      money(m.sales),
      money(m.cost),
      money(m.grossProfit),
      pct(marginOf(m.grossProfit, m.sales)),
      money(m.collections),
      money(m.expenses),
      money(m.netProfit),
    ]),
    foot: [[
      "Total",
      t.transactions,
      money(t.sales),
      money(t.cost),
      money(t.grossProfit),
      pct(marginOf(t.grossProfit, t.sales)),
      money(t.collections),
      money(t.expenses),
      money(t.netProfit),
    ]],
    footStyles: { fillColor: [226, 232, 240], textColor: 20, fontStyle: "bold" },
    ...right([1, 2, 3, 4, 5, 6, 7, 8]),
  });

  const nextY = () => ((doc as any).lastAutoTable?.finalY ?? 0) + 24;
  const sectionTitle = (text: string) => {
    let sy = nextY();
    if (sy > doc.internal.pageSize.getHeight() - 80) {
      doc.addPage();
      sy = 50;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text(text, M, sy);
    doc.setFont("helvetica", "normal");
    return sy + 8;
  };

  if (showChannels) {
    autoTable(doc, {
      ...tableBase,
      startY: sectionTitle("By channel"),
      head: [["Channel", "Txns", "Sales", "Cost of goods", "Gross profit", "Margin", "Share of sales"]],
      body: data.channels.map((c) => [
        c.label,
        c.transactions,
        money(c.sales),
        money(c.cost),
        money(c.grossProfit),
        pct(marginOf(c.grossProfit, c.sales)),
        pct(t.sales > 0 ? (c.sales / t.sales) * 100 : 0),
      ]),
      ...right([1, 2, 3, 4, 5, 6]),
    });
  }

  if (data.lines.length) {
    autoTable(doc, {
      ...tableBase,
      startY: sectionTitle("Sales detail"),
      head: [[
        "Date",
        "Transaction #",
        ...(showChannels ? ["Type"] : []),
        "Customer",
        "Product",
        "Qty",
        "Price",
        "Line total",
        "Unit cost",
        "Cost",
        "Profit",
        "Margin",
      ]],
      body: data.lines.map((l) => [
        fmtDateTime(l.date),
        l.transactionNumber,
        ...(showChannels ? [l.type] : []),
        l.customer,
        l.product,
        l.quantity,
        money(l.price),
        money(l.lineTotal),
        money(l.costPrice),
        money(l.cost),
        money(l.profit),
        pct(marginOf(l.profit, l.lineTotal)),
      ]),
      ...right(
        (showChannels ? [5, 6, 7, 8, 9, 10, 11] : [4, 5, 6, 7, 8, 9, 10])
      ),
    });
  }

  if (data.collections.length) {
    autoTable(doc, {
      ...tableBase,
      startY: sectionTitle("Collections"),
      head: [["Payment date", "Source", "Reference", "Customer", "Method", "Amount"]],
      body: data.collections.map((c) => [
        fmtDateTime(c.date),
        c.source,
        c.reference,
        c.customer,
        c.method,
        money(c.amount),
      ]),
      ...right([5]),
    });
  }

  // Page numbers last, so the total is known.
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFontSize(8);
    doc.setTextColor(130);
    doc.text(
      `Page ${p} of ${pages}`,
      W - M,
      doc.internal.pageSize.getHeight() - 18,
      { align: "right" }
    );
  }

  doc.save(`${fileName}_${stamp()}.pdf`);
}

// =====================================================================
// Excel
// =====================================================================

/** Builds a sheet from rows, formatting the given columns as money/percent. */
const sheet = (
  rows: (string | number)[][],
  opts: { money?: number[]; pct?: number[]; widths: number[]; headerRows?: number }
) => buildSheet({ name: "", rows, ...opts });

const ratio = (profit: number, sales: number) => (sales > 0 ? profit / sales : 0);

export function exportProfitExcel({ title, fileName, range, data, showChannels }: ExportArgs) {
  const wb = XLSX.utils.book_new();
  const t = data.totals;

  // Summary
  const summaryRows: (string | number)[][] = [
    [BRAND_NAME],
    [title],
    [`Period: ${formatPeriod(range)}`],
    ...(data.coversAllChannels ? [] : [[allocationNote(data)]]),
    [`Generated: ${format(new Date(), "MMM dd, yyyy HH:mm")}`],
    [],
    ["Metric", "Value (PHP)", "Note"],
    ...kpiList(data).map((k) => [k.label, k.value, k.sub]),
    ["Gross margin", ratio(t.grossProfit, t.sales), "Gross profit ÷ Sales"],
    ["Net margin", ratio(t.netProfit, t.sales), "Net profit ÷ Sales"],
  ];
  const summaryWs = sheet(summaryRows, { money: [1], widths: [26, 18, 30], headerRows: 6 });
  // The two margin rows are percentages, not money.
  [summaryRows.length - 2, summaryRows.length - 1].forEach((r) => {
    const cell = summaryWs[XLSX.utils.encode_cell({ r, c: 1 })];
    if (cell) cell.z = PCT_FMT;
  });
  const unitsRow = summaryRows.findIndex((r) => r[0] === "Units sold");
  const unitsCell = summaryWs[XLSX.utils.encode_cell({ r: unitsRow, c: 1 })];
  if (unitsCell) unitsCell.z = "#,##0";
  XLSX.utils.book_append_sheet(wb, summaryWs, "Summary");

  // Monthly
  const monthly: (string | number)[][] = [
    ["Month", "Transactions", "Sales", "Cost of goods", "Gross profit", "Gross margin", "Collections", expenseLabel(data), "Net profit"],
    ...data.months.map((m) => [
      monthLabel(m.month),
      m.transactions,
      m.sales,
      m.cost,
      m.grossProfit,
      ratio(m.grossProfit, m.sales),
      m.collections,
      m.expenses,
      m.netProfit,
    ]),
    ["Total", t.transactions, t.sales, t.cost, t.grossProfit, ratio(t.grossProfit, t.sales), t.collections, t.expenses, t.netProfit],
  ];
  XLSX.utils.book_append_sheet(
    wb,
    sheet(monthly, { money: [2, 3, 4, 6, 7, 8], pct: [5], widths: [12, 13, 15, 15, 15, 13, 15, 15, 15] }),
    "Monthly"
  );

  if (showChannels) {
    const ch: (string | number)[][] = [
      ["Channel", "Transactions", "Sales", "Cost of goods", "Gross profit", "Gross margin", "Share of sales"],
      ...data.channels.map((c) => [
        c.label,
        c.transactions,
        c.sales,
        c.cost,
        c.grossProfit,
        ratio(c.grossProfit, c.sales),
        t.sales > 0 ? c.sales / t.sales : 0,
      ]),
    ];
    XLSX.utils.book_append_sheet(
      wb,
      sheet(ch, { money: [2, 3, 4], pct: [5, 6], widths: [14, 13, 15, 15, 15, 13, 14] }),
      "By Channel"
    );
  }

  const lineHead = [
    "Date",
    "Transaction #",
    ...(showChannels ? ["Type"] : []),
    "Customer",
    "Product",
    "Qty",
    "Price",
    "Line total",
    "Unit cost",
    "Cost",
    "Profit",
    "Margin",
  ];
  const off = showChannels ? 1 : 0;
  const lines: (string | number)[][] = [
    lineHead,
    ...data.lines.map((l) => [
      fmtDateTime(l.date),
      l.transactionNumber,
      ...(showChannels ? [l.type] : []),
      l.customer,
      l.product,
      l.quantity,
      l.price,
      l.lineTotal,
      l.costPrice,
      l.cost,
      l.profit,
      ratio(l.profit, l.lineTotal),
    ]),
  ];
  XLSX.utils.book_append_sheet(
    wb,
    sheet(lines, {
      money: [5, 6, 7, 8, 9].map((c) => c + off),
      pct: [10 + off],
      widths: [18, 16, ...(showChannels ? [12] : []), 26, 30, 7, 12, 13, 12, 13, 13, 9],
    }),
    "Sales Detail"
  );

  const cols: (string | number)[][] = [
    ["Payment date", "Source", "Reference", "Customer", "Method", "Amount"],
    ...data.collections.map((c) => [
      fmtDateTime(c.date),
      c.source,
      c.reference,
      c.customer,
      c.method,
      c.amount,
    ]),
  ];
  XLSX.utils.book_append_sheet(
    wb,
    sheet(cols, { money: [5], widths: [18, 14, 18, 26, 14, 14] }),
    "Collections"
  );

  XLSX.writeFile(wb, `${fileName}_${stamp()}.xlsx`);
}

// =====================================================================
// "Payments received" basis
// =====================================================================

interface CollectedExportArgs {
  title: string;
  fileName: string;
  range: DateRange;
  data: CollectedProfitData;
}

const COLLECTED_BASIS = "Basis: Collected (payments received)";
const COLLECTED_NOTE =
  "Note: Cash received in the period, including payments on sales from earlier periods. It is not the sales total for these dates.";

const saleDateOf = (v: string) => formatDbTime(v, "MMM dd, yyyy");

export function exportCollectedPdf({ title, fileName, range, data }: CollectedExportArgs) {
  const t = data.totals;
  exportReportPdf({
    title,
    fileName: `${fileName}_Payments_Received`,
    meta: [`Period: ${formatPeriod(range)}`, COLLECTED_BASIS, COLLECTED_NOTE],
    summary: [
      { label: "Collected", value: money(t.collected) },
      { label: "Est. cost", value: money(t.cost) },
      { label: "Est. profit", value: money(t.profit) },
      { label: "Margin", value: pct(marginOf(t.profit, t.collected)) },
    ],
    columns: [
      "Payment date",
      "Reference",
      "Sale date",
      "Customer",
      "Method",
      "Collected",
      "Est. cost",
      "Est. profit",
      "Margin",
    ],
    numericColumns: [5, 6, 7, 8],
    rows: data.rows.map((r) => [
      fmtDateTime(r.date),
      r.reference,
      saleDateOf(r.saleDate),
      r.customer,
      r.method,
      money(r.amount),
      money(r.cost),
      money(r.profit),
      pct(marginOf(r.profit, r.amount)),
    ]),
  });
}

export function exportCollectedExcel({ title, fileName, range, data }: CollectedExportArgs) {
  const t = data.totals;
  downloadWorkbook(`${fileName}_Payments_Received`, [
    {
      name: "Monthly",
      headerRows: 6,
      money: [2, 3, 4],
      pct: [5],
      widths: [14, 12, 16, 16, 16, 10],
      rows: [
        [title],
        [`Period: ${formatPeriod(range)}`],
        [COLLECTED_BASIS],
        [COLLECTED_NOTE],
        [],
        ["Month", "Payments", "Collected", "Est. cost", "Est. profit", "Margin"],
        ...data.months.map((m) => [
          monthLabel(m.month),
          m.payments,
          m.collected,
          m.cost,
          m.profit,
          ratio(m.profit, m.collected),
        ]),
        ["Total", t.payments, t.collected, t.cost, t.profit, ratio(t.profit, t.collected)],
      ],
    },
    {
      name: "Payments",
      money: [6, 7, 8],
      pct: [9],
      widths: [18, 14, 18, 14, 28, 14, 15, 15, 15, 10],
      rows: [
        ["Payment date", "Source", "Reference", "Sale date", "Customer", "Method", "Collected", "Est. cost", "Est. profit", "Margin"],
        ...data.rows.map((r) => [
          fmtDateTime(r.date),
          r.source,
          r.reference,
          saleDateOf(r.saleDate),
          r.customer,
          r.method,
          r.amount,
          r.cost,
          r.profit,
          ratio(r.profit, r.amount),
        ]),
      ],
    },
  ]);
}
