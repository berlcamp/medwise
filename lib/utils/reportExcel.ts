import * as XLSX from "xlsx";
import { format } from "date-fns";

export const MONEY_FMT = "#,##0.00";
export const PCT_FMT = "0.00%";
export const INT_FMT = "#,##0";

export interface SheetSpec {
  name: string;
  rows: (string | number | null | undefined)[][];
  /** Column indexes formatted as money / percent (ratio) / whole numbers. */
  money?: number[];
  pct?: number[];
  int?: number[];
  widths: number[];
  /** Rows before the data starts (title + header lines). Default 1. */
  headerRows?: number;
}

/** Builds a sheet, keeping numbers numeric and formatting the given columns. */
export function buildSheet(spec: SheetSpec) {
  const rows = spec.rows.map((r) => r.map((c) => (c === null || c === undefined ? "" : c)));
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const start = spec.headerRows ?? 1;
  const apply = (cols: number[] | undefined, z: string) =>
    cols?.forEach((c) => {
      for (let r = start; r < rows.length; r++) {
        const cell = ws[XLSX.utils.encode_cell({ r, c })];
        if (cell && cell.t === "n") cell.z = z;
      }
    });
  apply(spec.money, MONEY_FMT);
  apply(spec.pct, PCT_FMT);
  apply(spec.int, INT_FMT);
  ws["!cols"] = spec.widths.map((wch) => ({ wch }));
  return ws;
}

/** Builds a workbook from sheet specs and downloads it. */
export function downloadWorkbook(fileName: string, sheets: SheetSpec[]) {
  const wb = XLSX.utils.book_new();
  sheets.forEach((s) => XLSX.utils.book_append_sheet(wb, buildSheet(s), s.name));
  XLSX.writeFile(wb, `${fileName}_${format(new Date(), "yyyyMMdd_HHmmss")}.xlsx`);
}
