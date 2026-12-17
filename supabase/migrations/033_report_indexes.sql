-- =====================================================
-- INDEXES FOR SALES, ITEMS AND PAYMENTS
-- =====================================================
-- transactions, transaction_items and transaction_payments had no index
-- besides their primary keys. Every query that loads a sale's items scanned
-- the whole transaction_items table once per sale (17k rows each time), so a
-- year-to-date Bulk report took ~1.5-4.5 s per page of 1,000 sales, and the
-- same cost hit invoices, lists and every other report that embeds items.
--
-- The tables are small, so a plain CREATE INDEX finishes in well under a
-- second. To avoid even a brief write lock, run each statement on its own as
-- CREATE INDEX CONCURRENTLY (that form cannot run inside a transaction).
-- =====================================================

-- Embedding items under a sale: transaction_items(...) in every select.
CREATE INDEX IF NOT EXISTS idx_transaction_items_transaction
  ON medwise.transaction_items(transaction_id);

-- Reports and lists: one branch, one or more sale types, a date window.
CREATE INDEX IF NOT EXISTS idx_transactions_branch_type_created
  ON medwise.transactions(branch_id, transaction_type, created_at);

-- Dashboard / customer statement: branch or customer plus a date window.
CREATE INDEX IF NOT EXISTS idx_transactions_branch_created
  ON medwise.transactions(branch_id, created_at);
CREATE INDEX IF NOT EXISTS idx_transactions_customer_created
  ON medwise.transactions(customer_id, created_at);

-- Collections: payments by date, and a sale's payment history.
CREATE INDEX IF NOT EXISTS idx_transaction_payments_date
  ON medwise.transaction_payments(payment_date);
CREATE INDEX IF NOT EXISTS idx_transaction_payments_transaction
  ON medwise.transaction_payments(transaction_id);
