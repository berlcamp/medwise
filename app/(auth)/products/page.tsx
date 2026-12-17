'use client'

import LoadingSkeleton from '@/components/LoadingSkeleton'
import Notfoundpage from '@/components/Notfoundpage'
import { Button } from '@/components/ui/button'
import { PER_PAGE } from '@/lib/constants'
import { useAppDispatch, useAppSelector } from '@/lib/redux/hook'
import { addList } from '@/lib/redux/listSlice'
import { supabase } from '@/lib/supabase/client'
import { fetchAllRows } from '@/lib/utils/reportDates'
import { ProductStock } from '@/types'
import { ChipGroup } from '@/components/reports/ReportKit'
import { AlertTriangle } from 'lucide-react'
import { isAfter, isBefore, isEqual, startOfToday } from 'date-fns'
import { useEffect, useState } from 'react'
import { AddModal } from './AddModal'
import { Filter } from './Filter'
import { List } from './List'

export default function Page() {
  const [totalCount, setTotalCount] = useState(0)
  const [page, setPage] = useState(1)
  const [modalAddOpen, setModalAddOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [filter, setFilter] = useState({
    keyword: '',
    category: ''
  })
  // Products with at least one batch flagged on the Product Stocks page:
  // a batch with no purchase cost, or a batch costing more than the price.
  const [issueIds, setIssueIds] = useState<{
    missing: number[]
    below: number[]
  } | null>(null)
  const [issue, setIssue] = useState<'all' | 'missing' | 'below'>('all')

  const user = useAppSelector((state) => state.user.user)
  const dispatch = useAppDispatch()

  const selectedBranchId = useAppSelector(
    (state) => state.branch.selectedBranchId
  )

  useEffect(() => {
    if (!selectedBranchId) return
    let isMounted = true
    const loadIssues = async () => {
      try {
        const rows = await fetchAllRows(() =>
          supabase
            .from('product_stocks')
            .select('id, product_id, purchase_price, product:product_id(selling_price, type)')
            .eq('inventory_type', 'stock')
            .eq('branch_id', selectedBranchId)
            .order('id', { ascending: true })
        )
        const missing = new Set<number>()
        const below = new Set<number>()
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        rows.forEach((s: any) => {
          if (s.product?.type !== 'for sale') return
          const price = Number(s.product?.selling_price) || 0
          const cost = Number(s.purchase_price) || 0
          if (cost <= 0) missing.add(s.product_id)
          else if (price > 0 && price < cost) below.add(s.product_id)
        })
        if (isMounted)
          setIssueIds({ missing: Array.from(missing), below: Array.from(below) })
      } catch (err) {
        console.error('Error checking product costs:', err)
      }
    }
    loadIssues()
    return () => {
      isMounted = false
    }
    // Re-checked whenever the list reloads, so a fixed price drops off.
  }, [selectedBranchId, page, filter])

  const issueKey =
    issue === 'all' ? '' : `${issue}:${(issueIds?.[issue] ?? []).join(',')}`

  useEffect(() => {
    let isMounted = true

    const fetchData = async () => {
      setLoading(true)
      dispatch(addList([])) // reset list

      let query = supabase
        .from('products')
        .select(
          `
  *,
  product_stocks:product_stocks (branch_id,remaining_quantity, type,expiration_date,purchase_price,inventory_type)
`,
          { count: 'exact' }
        )
        .eq('type', 'for sale')
      if (issue !== 'all') {
        const ids = issueIds?.[issue] ?? []
        query = query.in('id', ids.length ? ids : [-1])
      }
      const { data, count, error } = await query
        // .eq('branch_id', selectedBranchId)
        .ilike('name', `%${filter.keyword}%`)
        .ilike('category', `%${filter.category}%`)
        .range((page - 1) * PER_PAGE, page * PER_PAGE - 1)
        .order('id', { ascending: false })

      // Only update state if component is still mounted
      if (!isMounted) return

      if (error) {
        console.error('Error fetching products:', error)
      } else {
        console.log('xx', data)
        // calculate stock
        const formatted = (data || []).map((p) => {
          const stocks = (p.product_stocks as ProductStock[]) || []

          // Define today's date (ignore time for safety)
          const today = startOfToday()

          const validStocks = stocks.filter((s) => {
            if (s.branch_id !== selectedBranchId) return false

            // If no expiration date → treat as valid
            if (!s.expiration_date) return true

            const exp = new Date(s.expiration_date)
            return isAfter(exp, today) // exp > today
          })

          const expiredStocks = stocks.filter((s) => {
            if (s.branch_id !== selectedBranchId) return false

            if (!s.expiration_date) return false

            const exp = new Date(s.expiration_date)
            return isBefore(exp, today) || isEqual(exp, today) // exp <= today
          })

          // Compute total quantity (excluding expired)
          const stock_qty = validStocks.reduce(
            (acc: number, s) =>
              s.type === 'in'
                ? acc + s.remaining_quantity
                : acc - s.remaining_quantity,
            0
          )

          // Compute total expired
          const total_expired = expiredStocks.reduce(
            (acc: number, s) => acc + s.remaining_quantity,
            0
          )

          // Same batches as the Product Stocks page checks.
          const branchCosts = stocks
            .filter(
              (s) =>
                s.branch_id === selectedBranchId && s.inventory_type === 'stock'
            )
            .map((s) => Number(s.purchase_price) || 0)
          const highest_cost = branchCosts.length ? Math.max(...branchCosts) : null
          const no_cost_batches = branchCosts.filter((c) => c <= 0).length

          return { ...p, stock_qty, total_expired, highest_cost, no_cost_batches }
        })
        console.log('formatted', formatted)
        dispatch(addList(formatted || []))
        setTotalCount(count || 0)
      }

      setLoading(false)
    }

    fetchData()

    // Cleanup function
    return () => {
      isMounted = false
    }
    // issueIds is read through issueKey, which only changes when
    // the filter is on and the set of ids actually changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, filter, dispatch, selectedBranchId, issue, issueKey])

  if (user?.type === 'user' || user?.type === 'cashier') {
    return <Notfoundpage />
  }

  return (
    <div>
      <div className="app__title">
        <h1 className="text-3xl font-normal">Products</h1>
        {(user?.type === 'super admin' || user?.type === 'admin' || user?.type === 'bulk') && (
          <Button
            variant="green"
            onClick={() => setModalAddOpen(true)}
            className="ml-auto"
            size="xs"
          >
            Add Product
          </Button>
        )}
      </div>
      <Filter filter={filter} setFilter={setFilter} />
      {issueIds && (issue !== 'all' || issueIds.missing.length + issueIds.below.length > 0) && (
        <div
          role="status"
          className="mb-4 flex flex-col gap-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 lg:flex-row lg:items-center"
        >
          <AlertTriangle className="hidden h-4 w-4 shrink-0 text-amber-600 lg:block" aria-hidden />
          <p className="flex-1">
            <strong>{issueIds.missing.length}</strong> product
            {issueIds.missing.length === 1 ? ' has' : 's have'} a batch with no
            purchase cost and <strong>{issueIds.below.length}</strong> product
            {issueIds.below.length === 1 ? ' is' : 's are'} priced below the cost of
            one of their batches. See Product Stocks for the batches.
          </p>
          <ChipGroup
            label="Show products"
            value={issue}
            onChange={(v) => {
              setIssue(v)
              setPage(1)
            }}
            options={[
              { value: 'all', label: 'All products' },
              { value: 'missing', label: 'No cost', hint: String(issueIds.missing.length) },
              { value: 'below', label: 'Price below cost', hint: String(issueIds.below.length) }
            ]}
          />
        </div>
      )}
      <div className="app__content">
        <div className="py-2 text-xs text-gray-500">
          Showing {Math.min((page - 1) * PER_PAGE + 1, totalCount)} to{' '}
          {Math.min(page * PER_PAGE, totalCount)} of {totalCount} results
        </div>

        <List />

        {loading && <LoadingSkeleton />}

        {totalCount === 0 && !loading && (
          <div className="mt-4 flex justify-center items-center space-x-2">
            No records found.
          </div>
        )}

        {totalCount > 0 && totalCount > PER_PAGE && (
          <div className="mt-4 text-xs flex justify-center items-center space-x-2">
            <Button
              size="xs"
              variant="blue"
              onClick={() => setPage(page - 1)}
              disabled={page === 1}
            >
              {'<<'}
            </Button>
            <p>
              Page {page} of {Math.ceil(totalCount / PER_PAGE)}
            </p>
            <Button
              size="xs"
              variant="blue"
              onClick={() => setPage(page + 1)}
              disabled={page * PER_PAGE >= totalCount}
            >
              {'>>'}
            </Button>
          </div>
        )}

        <AddModal
          isOpen={modalAddOpen}
          onClose={() => setModalAddOpen(false)}
        />
      </div>
    </div>
  )
}
