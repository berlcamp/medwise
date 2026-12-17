/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import { parseDbTime } from "@/lib/utils/dbTime";
import { PaymentHistoryPrint } from "@/components/printables/PaymentHistoryPrint";
import { StockBatchDetailsModal } from "@/components/StockBatchDetailsModal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { supabase } from "@/lib/supabase/client";
import { formatMoney } from "@/lib/utils";
import { Transaction } from "@/types";
import { Dialog, DialogPanel, DialogTitle } from "@headlessui/react";
import { differenceInCalendarDays, format, parseISO } from "date-fns";
import { Printer } from "lucide-react";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  transaction: Transaction;
}

export function TransactionDetailsModal({
  isOpen,
  onClose,
  transaction,
}: Props) {
  const [cart, setCart] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [printData, setPrintData] = useState<any>(null);
  const [receiptDate, setReceiptDate] = useState(
    transaction.delivery_receipt_date || ""
  );
  // Saved value (drives the duration label); kept separate so typing in the
  // input doesn't change the label until Save succeeds.
  const [savedReceiptDate, setSavedReceiptDate] = useState(
    transaction.delivery_receipt_date || ""
  );
  const [savingReceiptDate, setSavingReceiptDate] = useState(false);
  const [batchStockId, setBatchStockId] = useState<number | null>(null);

  useEffect(() => {
    if (!transaction?.id) return;

    const fetchItems = async () => {
      setLoading(true);
      const { data, error } = await supabase
        .from("transaction_items")
        .select(
          `
          id,
          quantity,
          price,
          total,
          product_id,
          product_stock_id,
          batch_no,
          products ( name, unit ),
          stock:product_stock_id ( purchase_price )
        `
        )
        .eq("transaction_id", transaction.id);

      if (error) {
        console.error(error);
        toast.error("Failed to load transaction items");
      } else {
        const formatted = data.map((item: any) => {
          const quantity = Number(item.quantity);
          const total = Number(item.total);
          // Unit cost comes from the batch the item was deducted from
          // (product_stocks.purchase_price), same basis as the profit report.
          const cost = Number(item.stock?.purchase_price || 0);

          return {
            id: item.id,
            quantity,
            price: Number(item.price),
            total,
            cost,
            profit: total - cost * quantity,
            name: item.products?.name || "Unknown Product",
            unit: item.products?.unit || "",
            batchNo: item.batch_no || "",
            productStockId: item.product_stock_id || null,
          };
        });
        setCart(formatted);
      }

      setLoading(false);
    };

    fetchItems();
  }, [transaction]);

  useEffect(() => {
    setReceiptDate(transaction.delivery_receipt_date || "");
    setSavedReceiptDate(transaction.delivery_receipt_date || "");
  }, [isOpen, transaction.delivery_receipt_date]);

  const handleUpdateReceiptDate = async () => {
    if (!transaction?.id) return;

    setSavingReceiptDate(true);
    const { error } = await supabase
      .from("transactions")
      .update({ delivery_receipt_date: receiptDate || null })
      .eq("id", transaction.id);

    if (error) {
      console.error(error);
      toast.error("Failed to update delivery receipt date");
    } else {
      // Update local state so the day count refreshes immediately.
      setSavedReceiptDate(receiptDate || "");
      toast.success("Delivery receipt date updated");
    }
    setSavingReceiptDate(false);
  };

  const totalItems = cart.reduce((sum, item) => sum + item.quantity, 0);
  const totalCost = cart.reduce(
    (sum, item) => sum + item.cost * item.quantity,
    0
  );
  const totalProfit = cart.reduce((sum, item) => sum + item.profit, 0);

  // Days lapsed since the order was delivered (delivery date -> today). Nothing
  // is shown while the order is still pending. The delivery date is taken from
  // the delivery receipt date when available, falling back to the auto-stamped
  // delivered_at.
  const pluralizeDays = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

  const deliveredOn = savedReceiptDate
    ? parseISO(savedReceiptDate)
    : transaction.delivered_at
      ? new Date(transaction.delivered_at)
      : null;

  let deliveryDurationLabel: string | null = null;
  if (deliveredOn) {
    const days = Math.max(0, differenceInCalendarDays(new Date(), deliveredOn));
    deliveryDurationLabel =
      days === 0 ? "Delivered today" : `Delivered ${pluralizeDays(days)} ago`;
  }

  return (
    <>
      <Dialog
        open={isOpen}
        as="div"
        className="relative z-50 focus:outline-none"
        onClose={() => {}}
      >
        {/* Background overlay */}
        <div
          className="fixed inset-0 bg-gray-600 opacity-80"
          aria-hidden="true"
        />

        {/* Centered panel container */}
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <DialogPanel
            transition
            className="w-full max-w-5xl max-h-[90vh] overflow-y-auto rounded-xl bg-white shadow-lg backdrop-blur-2xl"
          >
            {/* Sticky Header */}
            <div className="sticky top-0 z-10 bg-white border-b px-6 py-4">
              <DialogTitle as="h3" className="text-base font-medium">
                Transaction Details
              </DialogTitle>
            </div>

            {/* Scrollable Content */}
            <div className="px-6 py-4">
              {loading ? (
                <p>Loading...</p>
              ) : (
                <>
                  {/* Header Info */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 border-b pb-4 mb-4 text-sm">
                    <div>
                      <p className="text-gray-500 text-xs">Transaction No.</p>
                      <p className="font-semibold">
                        {transaction.transaction_number}
                      </p>
                    </div>
                    <div>
                      <p className="text-gray-500 text-xs">Customer</p>
                      <p className="font-semibold">
                        {transaction.customer?.name || "-"}
                      </p>
                    </div>
                    <div>
                      <p className="text-gray-500 text-xs">Payment Method</p>
                      <p className="font-semibold">
                        {transaction.payment_type || "-"}
                      </p>
                    </div>
                    <div>
                      <p className="text-gray-500 text-xs">Date</p>
                      <p className="font-semibold">
                        {transaction.created_at &&
                          format(
                            parseDbTime(transaction.created_at),
                            "MMM dd, yyyy"
                          )}
                      </p>
                    </div>
                  </div>

                  {/* Summary Cards */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
                    <div className="bg-blue-50 p-3 rounded-lg border border-blue-200">
                      <p className="text-xs text-blue-600">Total Items</p>
                      <p className="text-xl font-bold text-blue-900">
                        {totalItems}
                      </p>
                    </div>
                    <div className="bg-green-50 p-3 rounded-lg border border-green-200">
                      <p className="text-xs text-green-600">Total Amount</p>
                      <p className="text-xl font-bold text-green-900">
                        {formatMoney(transaction.total_amount)}
                      </p>
                    </div>
                    <div className="bg-orange-50 p-3 rounded-lg border border-orange-200">
                      <p className="text-xs text-orange-600">Payment Status</p>
                      <div className="mt-1">
                        {transaction.payment_status === "Paid" && (
                          <Badge variant="green">Paid</Badge>
                        )}
                        {transaction.payment_status === "Partial" && (
                          <Badge variant="orange">Partial</Badge>
                        )}
                        {transaction.payment_status === "Unpaid" && (
                          <Badge variant="red">Unpaid</Badge>
                        )}
                        {transaction.payment_status === "Pending" && (
                          <Badge variant="orange">Pending</Badge>
                        )}
                      </div>
                    </div>
                    <div className="bg-purple-50 p-3 rounded-lg border border-purple-200">
                      <p className="text-xs text-purple-600">Delivery Status</p>
                      <div className="mt-1">
                        {transaction.delivery_status === "Delivered" && (
                          <Badge variant="green">Delivered</Badge>
                        )}
                        {transaction.delivery_status === "Pending" && (
                          <Badge variant="orange">Pending</Badge>
                        )}
                        {transaction.delivery_status === "In Transit" && (
                          <Badge variant="blue">In Transit</Badge>
                        )}
                      </div>
                      {deliveryDurationLabel && (
                        <p
                          className={`mt-1 text-xs font-medium ${
                            deliveredOn ? "text-green-700" : "text-orange-700"
                          }`}
                        >
                          {deliveryDurationLabel}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Delivery Receipt Date */}
                  <div className="mb-4 p-4 bg-gray-50 rounded-lg">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="text-sm font-medium text-gray-600">
                        Delivery Receipt Date:
                      </label>
                      <Input
                        type="date"
                        className="w-48 h-8 text-sm"
                        value={receiptDate}
                        onChange={(e) => setReceiptDate(e.target.value)}
                      />
                      <Button
                        variant="blue"
                        size="xs"
                        onClick={handleUpdateReceiptDate}
                        disabled={savingReceiptDate}
                      >
                        {savingReceiptDate ? "Saving..." : "Save"}
                      </Button>
                      <span className="text-xs text-gray-500">
                        Used to compute the delivery duration.
                      </span>
                    </div>
                  </div>

                  {/* Items Table */}
                  <div className="border rounded-lg">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Product</TableHead>
                          <TableHead className="text-center">
                            Quantity
                          </TableHead>
                          <TableHead className="text-right">
                            Unit Price
                          </TableHead>
                          <TableHead className="text-right">
                            Product Cost
                          </TableHead>
                          <TableHead className="text-right">Total</TableHead>
                          <TableHead className="text-right">Profit</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {cart.length === 0 ? (
                          <TableRow>
                            <TableCell
                              colSpan={6}
                              className="text-center text-gray-500"
                            >
                              No items found
                            </TableCell>
                          </TableRow>
                        ) : (
                          cart.map((item, idx) => (
                            <TableRow key={idx}>
                              <TableCell className="max-w-[240px]">
                                <div
                                  className="font-medium truncate max-w-[240px]"
                                  title={item.name}
                                >
                                  {item.name}
                                </div>
                                <div className="text-xs text-gray-500 truncate max-w-[240px]">
                                  {item.unit && <>Unit: {item.unit}</>}
                                  {item.unit && item.batchNo && " • "}
                                  {item.batchNo &&
                                    (item.productStockId ? (
                                      <button
                                        type="button"
                                        className="font-medium text-blue-600 hover:text-blue-800 hover:underline"
                                        onClick={() =>
                                          setBatchStockId(item.productStockId)
                                        }
                                      >
                                        Batch: {item.batchNo}
                                      </button>
                                    ) : (
                                      <>Batch: {item.batchNo}</>
                                    ))}
                                </div>
                              </TableCell>
                              <TableCell className="text-center">
                                <span className="font-semibold">
                                  {item.quantity}
                                </span>
                              </TableCell>
                              <TableCell className="text-right">
                                {formatMoney(item.price)}
                              </TableCell>
                              <TableCell className="text-right">
                                <div>{formatMoney(item.cost)}</div>
                                <div className="text-xs text-gray-500">
                                  {formatMoney(item.cost * item.quantity)} total
                                </div>
                              </TableCell>
                              <TableCell className="text-right font-semibold">
                                {formatMoney(item.total)}
                              </TableCell>
                              <TableCell
                                className={`text-right font-semibold ${
                                  item.profit < 0
                                    ? "text-red-600"
                                    : "text-green-700"
                                }`}
                              >
                                {formatMoney(item.profit)}
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                      {cart.length > 0 && (
                        <TableFooter>
                          <TableRow>
                            <TableCell colSpan={3} className="text-right">
                              Total
                            </TableCell>
                            <TableCell className="text-right">
                              {formatMoney(totalCost)}
                            </TableCell>
                            <TableCell className="text-right">
                              {formatMoney(transaction.total_amount)}
                            </TableCell>
                            <TableCell
                              className={`text-right ${
                                totalProfit < 0
                                  ? "text-red-600"
                                  : "text-green-700"
                              }`}
                            >
                              {formatMoney(totalProfit)}
                            </TableCell>
                          </TableRow>
                        </TableFooter>
                      )}
                    </Table>
                  </div>

                  {/* Footer */}
                  <div className="mt-4 flex justify-between items-center border-t pt-4">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        const { data: payments, error } = await supabase
                          .from("transaction_payments")
                          .select("*")
                          .eq("transaction_id", transaction.id)
                          .order("payment_date", { ascending: false });

                        if (error) {
                          toast.error("Failed to load payments");
                          return;
                        }

                        setPrintData({ transaction, payments: payments || [] });
                        setTimeout(() => {
                          window.print();
                          setTimeout(() => {
                            setPrintData(null);
                          }, 500);
                        }, 200);
                      }}
                    >
                      <Printer className="w-4 h-4 mr-2" />
                      Print Payment History
                    </Button>
                    <Button variant="outline" onClick={onClose}>
                      Close
                    </Button>
                  </div>
                </>
              )}
            </div>
          </DialogPanel>
        </div>
      </Dialog>

      {/* Batch details for a clicked batch number */}
      <StockBatchDetailsModal
        isOpen={batchStockId !== null}
        onClose={() => setBatchStockId(null)}
        stockId={batchStockId}
      />

      {/* Print Component */}
      {printData && <PaymentHistoryPrint data={printData} />}
    </>
  );
}
