"use client";

import { parseDbTime } from "@/lib/utils/dbTime";
import { StockBatchDetailsModal } from "@/components/StockBatchDetailsModal";
import { useAppSelector } from "@/lib/redux/hook";
import { supabase } from "@/lib/supabase/client";
import { Branch, Product, User } from "@/types";
import { format, parseISO } from "date-fns";
import { exportReportPdf } from "@/lib/utils/reportPdf";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { ChipGroup, FilterLabel, FilterRow, ReportHeader, SearchBox } from "./ReportKit";

type StockMovement = {
  id: number;
  product_id: number;
  branch: Branch;
  product_name: string;
  batch_no: string | null;
  type: string;
  quantity: number;
  remaining_quantity: number | null;
  remarks: string | null;
  created_at: string;
  user_name: string;
  product_stock_id: number;
  expiration_date: string | null;
  date_manufactured: string | null;
  manufacturer: string | null;
  product: Product;
  user: User;
};

export const StockCardReport = () => {
  const selectedBranchId = useAppSelector(
    (state) => state.branch.selectedBranchId
  );
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  // Batch number clicked in the table -> batch details modal.
  const [batchStockId, setBatchStockId] = useState<number | null>(null);

  const fetchStockMovements = async () => {
    if (!selectedBranchId) {
      toast.error("Please select a branch");
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase
        .from("stock_movements")
        .select(
          `
          *,
          product:product_id(name, category),
          branch:dest_branch(name),
          user:user_id(name)
        `
        )
        .or(
          `dest_branch.eq.${selectedBranchId},source_branch.eq.${selectedBranchId}`
        )
        .order("created_at", { ascending: false });

      if (error) throw error;

      const formatted = (data || []).map((d) => ({
        id: d.id,
        product_id: d.product_id,
        product_name: d.product?.name || "",
        branch: d.branch || null,
        batch_no: d.batch_no,
        type: d.type,
        quantity: d.quantity,
        remaining_quantity: d.remaining_quantity,
        remarks: d.remarks,
        created_at: d.created_at,
        user_name: d.user?.username || "Unknown",
        product_stock_id: d.product_stock_id,
        expiration_date: d.expiration_date,
        date_manufactured: d.date_manufactured,
        manufacturer: d.manufacturer,
      }));

      setMovements(formatted as StockMovement[]);
    } catch (err) {
      console.error(err);
      toast.error("Failed to fetch stock movements.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedBranchId) {
      fetchStockMovements();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBranchId]);

  const searchedMovements = movements.filter((m) =>
    m.product_name.toLowerCase().includes(filter.toLowerCase())
  );
  const filteredMovements =
    typeFilter === "all"
      ? searchedMovements
      : searchedMovements.filter((m) => m.type === typeFilter);

  // One chip per movement type found, with how many of each.
  const typeCounts = new Map<string, number>();
  searchedMovements.forEach((m) =>
    typeCounts.set(m.type, (typeCounts.get(m.type) || 0) + 1)
  );
  const typeLabel = (t: string) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : "-");

  // ---------- EXPORT TO EXCEL ----------
  const exportToPdf = () => {
    if (!filteredMovements.length) {
      toast.error("No data to export!");
      return;
    }

    exportReportPdf({
      title: "Stock Card Report",
      fileName: "stock_card_report",
      columns: [
        "Date",
        "Product",
        "Batch / Mfg / Exp",
        "Type",
        "Quantity",
        "User",
        "Remarks",
      ],
      numericColumns: [4],
      rows: filteredMovements.map((m) => [
        format(parseDbTime(m.created_at), "MMM dd, yyyy HH:mm"),
        m.product_name,
        `${m.batch_no ? `Batch: ${m.batch_no}, ` : ""}${
          m.manufacturer ? `Mfg: ${m.manufacturer}, ` : ""
        }${
          m.date_manufactured
            ? `Date: ${format(parseISO(m.date_manufactured), "MMM dd, yyyy")}, `
            : ""
        }Exp: ${
          m.expiration_date
            ? format(parseISO(m.expiration_date), "MMM dd, yyyy")
            : "-"
        }`,
        `${m.type} ${m.branch ? `(${m.branch?.name})` : ""}`.trim(),
        m.quantity,
        m.user?.name || "-",
        m.remarks || "-",
      ]),
    });
  };

  return (
    <div className="space-y-6">
      {/* FILTERS */}
      <ReportHeader
        title="Stock movements"
        subtitle="Stock adjustments recorded for this branch (damaged, missing, expired, transfers), newest first."
        loading={loading}
        canExport={filteredMovements.length > 0}
        onRefresh={fetchStockMovements}
        onPdf={exportToPdf}
      >
        <FilterRow>
          <div>
            <FilterLabel>Type</FilterLabel>
            <ChipGroup
              label="Movement type"
              value={typeFilter}
              onChange={setTypeFilter}
              options={[
                { value: "all", label: "All", hint: searchedMovements.length.toLocaleString() },
                ...Array.from(typeCounts.entries())
                  .sort((a, b) => b[1] - a[1])
                  .map(([t, n]) => ({ value: t, label: typeLabel(t), hint: n.toLocaleString() })),
              ]}
            />
          </div>
          <SearchBox
            id="stock-movements-search"
            value={filter}
            onChange={setFilter}
            placeholder="Search product"
          />
        </FilterRow>
      </ReportHeader>

      {/* REPORT TABLE */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Stock Movement History</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center items-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
            </div>
          ) : filteredMovements.length === 0 ? (
            <div className="text-center py-12">
              <p className="text-gray-500">No stock movements found.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="p-3 text-left font-semibold">Date</th>
                    <th className="p-3 text-left font-semibold">Product</th>
                    <th className="p-3 text-left font-semibold">
                      Batch / Mfg / Exp
                    </th>
                    <th className="p-3 text-left font-semibold">Type</th>
                    <th className="p-3 text-right font-semibold">Quantity</th>
                    <th className="p-3 text-left font-semibold">User</th>
                    <th className="p-3 text-left font-semibold">Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMovements.map((m) => {
                    const exp = m.expiration_date
                      ? format(parseISO(m.expiration_date), "MMM dd, yyyy")
                      : "-";
                    const mfg = m.date_manufactured
                      ? format(parseISO(m.date_manufactured), "MMM dd, yyyy")
                      : "-";

                    return (
                      <tr key={m.id} className="border-b hover:bg-gray-50">
                        <td className="p-3">
                          {format(parseDbTime(m.created_at), "MMM dd, yyyy HH:mm")}
                        </td>
                        <td className="p-3 font-medium">{m.product_name}</td>
                        <td className="p-3 text-sm">
                          {m.batch_no &&
                            (m.product_stock_id ? (
                              <>
                                Batch:{" "}
                                <button
                                  type="button"
                                  className="font-medium text-blue-600 hover:text-blue-800 hover:underline"
                                  onClick={() =>
                                    setBatchStockId(m.product_stock_id)
                                  }
                                >
                                  {m.batch_no}
                                </button>
                                ,{" "}
                              </>
                            ) : (
                              `Batch: ${m.batch_no}, `
                            ))}
                          {m.manufacturer ? `Mfg: ${m.manufacturer}, ` : ""}
                          {m.date_manufactured ? `Date: ${mfg}, ` : ""}
                          Exp: {exp}
                        </td>
                        <td className="p-3">
                          <span
                            className={`px-2 py-1 rounded text-xs ${
                              m.type === "in"
                                ? "bg-green-100 text-green-700"
                                : m.type === "out"
                                  ? "bg-red-100 text-red-700"
                                  : "bg-blue-100 text-blue-700"
                            }`}
                          >
                            {m.type}
                            {m.branch && ` (${m.branch?.name})`}
                          </span>
                        </td>
                        <td className="p-3 text-right font-semibold">
                          {m.quantity}
                        </td>
                        <td className="p-3">{m.user?.name || "-"}</td>
                        <td className="p-3 text-sm">{m.remarks || "-"}</td>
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
