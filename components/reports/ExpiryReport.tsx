"use client";

import { StockBatchDetailsModal } from "@/components/StockBatchDetailsModal";
import { useAppSelector } from "@/lib/redux/hook";
import { supabase } from "@/lib/supabase/client";
import { addDays, differenceInDays, format, isBefore, parseISO, subDays } from "date-fns";
import { exportReportPdf } from "@/lib/utils/reportPdf";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { ChipGroup, FilterLabel, ReportHeader } from "./ReportKit";

// Expiry looks forward: which batches on hand expire within a window.
type ExpiryWindow = "expired" | "30" | "90" | "180" | "365";
const WINDOWS: { value: ExpiryWindow; label: string }[] = [
  { value: "expired", label: "Already expired" },
  { value: "30", label: "Next 30 days" },
  { value: "90", label: "Next 90 days" },
  { value: "180", label: "Next 6 months" },
  { value: "365", label: "Next 12 months" },
];
const windowRange = (w: ExpiryWindow) => {
  const now = new Date();
  return w === "expired"
    ? { startDate: new Date(2000, 0, 1), endDate: subDays(now, 1) }
    : { startDate: now, endDate: addDays(now, Number(w)) };
};

type ProductStockExpiry = {
  id: number;
  product_id: number;
  product_name: string;
  batch_no: string | null;
  remaining_quantity: number;
  expiration_date: string | null;
  manufacturer: string | null;
  date_manufactured: string | null;
  supplier_name: string | null;
};

export const ExpiryReport = () => {
  const selectedBranchId = useAppSelector(
    (state) => state.branch.selectedBranchId
  );
  const [list, setList] = useState<ProductStockExpiry[]>([]);

  const [loading, setLoading] = useState(false);
  const [expiryWindow, setExpiryWindow] = useState<ExpiryWindow>("90");
  // Batch number clicked in the table -> batch details modal.
  const [batchStockId, setBatchStockId] = useState<number | null>(null);

  const range = windowRange(expiryWindow);


  const fetchExpiringStocks = async () => {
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

    const start = formatLocalDate(range.startDate);
    const end = formatLocalDate(range.endDate);

    try {
      const { data, error } = await supabase
        .from("product_stocks")
        .select(
          `
          *,
          product:product_id(name, category),
          supplier:supplier_id(name)
        `
        )
        .eq("branch_id", selectedBranchId)
        .gte("remaining_quantity", 1)
        .not("expiration_date", "is", null)
        .gte("expiration_date", `${start} 00:00:00`)
        .lte("expiration_date", `${end} 23:59:59`)
        .order("expiration_date", { ascending: true });

      if (error) throw error;

      const formatted = (data || []).map((d) => ({
        id: d.id,
        product_id: d.product_id,
        product_name: d.product?.name || "",
        batch_no: d.batch_no,
        remaining_quantity: d.remaining_quantity,
        expiration_date: d.expiration_date,
        manufacturer: d.manufacturer,
        date_manufactured: d.date_manufactured,
        supplier_name: d.supplier?.name || "-",
      }));

      setList(formatted);
    } catch (err) {
      console.error(err);
      toast.error("Failed to fetch expiring stocks.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedBranchId) {
      fetchExpiringStocks();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBranchId, expiryWindow]);

  // ---------- EXPORT TO EXCEL ----------
  const exportToPdf = () => {
    exportReportPdf({
      title: "Expiry Report",
      fileName: "expiry_report",
      meta: [`Showing: ${WINDOWS.find((w) => w.value === expiryWindow)?.label}`],
      columns: [
        "Product",
        "Batch #",
        "Supplier",
        "Remaining Qty",
        "Manufacturer",
        "Mfg Date",
        "Expiry Date",
        "Days to Expiry",
      ],
      numericColumns: [3, 7],
      rows: list.map((item) => [
        item.product_name,
        item.batch_no || "-",
        item.supplier_name,
        item.remaining_quantity,
        item.manufacturer || "-",
        item.date_manufactured
          ? format(parseISO(item.date_manufactured), "MMM dd, yyyy")
          : "-",
        item.expiration_date
          ? format(parseISO(item.expiration_date), "MMM dd, yyyy")
          : "-",
        item.expiration_date
          ? differenceInDays(parseISO(item.expiration_date), new Date())
          : "-",
      ]),
    });
  };

  return (
    <div className="space-y-6">
      {/* FILTERS */}
      <ReportHeader
        title="Expiry"
        subtitle={
          expiryWindow === "expired"
            ? "Batches still on hand that have already expired."
            : `Batches on hand expiring ${format(range.startDate, "MMM dd, yyyy")} – ${format(range.endDate, "MMM dd, yyyy")}.`
        }
        loading={loading}
        canExport={list.length > 0}
        onRefresh={fetchExpiringStocks}
        onPdf={exportToPdf}
      >
        <div>
          <FilterLabel>Expiring</FilterLabel>
          <ChipGroup<ExpiryWindow> label="Expiry window" value={expiryWindow} onChange={setExpiryWindow} options={WINDOWS} />
        </div>
      </ReportHeader>

      {/* REPORT TABLE */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Expiry Report</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center items-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
            </div>
          ) : list.length === 0 ? (
            <div className="text-center py-12">
              <p className="text-gray-500">No expiring products found.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="p-3 text-left font-semibold">Product</th>
                    <th className="p-3 text-left font-semibold">
                      Batch / Supplier
                    </th>
                    <th className="p-3 text-right font-semibold">
                      Remaining Qty
                    </th>
                    <th className="p-3 text-left font-semibold">
                      Mfg Date / Exp
                    </th>
                    <th className="p-3 text-center font-semibold">
                      Days to Expiry
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((item) => {
                    const exp = item.expiration_date
                      ? format(parseISO(item.expiration_date), "MMM dd, yyyy")
                      : "-";
                    const mfg = item.date_manufactured
                      ? format(parseISO(item.date_manufactured), "MMM dd, yyyy")
                      : "-";
                    const today = new Date();
                    const isExpired = item.expiration_date
                      ? isBefore(parseISO(item.expiration_date), today)
                      : false;
                    const daysToExpiry = item.expiration_date
                      ? differenceInDays(parseISO(item.expiration_date), today)
                      : null;

                    return (
                      <tr key={item.id} className="border-b hover:bg-gray-50">
                        <td className="p-3 font-medium">{item.product_name}</td>
                        <td className="p-3">
                          {item.batch_no && (
                            <>
                              Batch:{" "}
                              <button
                                type="button"
                                className="font-medium text-blue-600 hover:text-blue-800 hover:underline"
                                onClick={() => setBatchStockId(item.id)}
                              >
                                {item.batch_no}
                              </button>
                              ,{" "}
                            </>
                          )}
                          Supplier: {item.supplier_name}
                        </td>
                        <td className="p-3 text-right font-semibold">
                          {item.remaining_quantity}
                        </td>
                        <td className="p-3">
                          {item.manufacturer && <>Mfg: {item.manufacturer}, </>}
                          {item.date_manufactured && <>Date: {mfg}, </>}
                          Exp: {exp}
                          {isExpired && (
                            <span className="ml-1 text-xs bg-red-100 text-red-600 px-2 py-0.5 rounded">
                              Expired
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-center">
                          {daysToExpiry !== null && (
                            <span
                              className={`px-2 py-1 rounded text-xs font-medium ${
                                daysToExpiry < 0
                                  ? "bg-red-100 text-red-700"
                                  : daysToExpiry <= 30
                                    ? "bg-orange-100 text-orange-700"
                                    : "bg-green-100 text-green-700"
                              }`}
                            >
                              {daysToExpiry < 0
                                ? `${Math.abs(daysToExpiry)} days ago`
                                : `${daysToExpiry} days`}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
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
};
