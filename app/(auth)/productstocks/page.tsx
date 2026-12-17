'use client'

import LoadingSkeleton from '@/components/LoadingSkeleton'
import Notfoundpage from '@/components/Notfoundpage'
import { Button } from '@/components/ui/button'
import { PER_PAGE } from '@/lib/constants'
import { useAppDispatch, useAppSelector } from '@/lib/redux/hook'
import { addList } from '@/lib/redux/listSlice'
import { supabase } from '@/lib/supabase/client'
import { fetchAllRows } from '@/lib/utils/reportDates'
import { ChipGroup } from '@/components/reports/ReportKit'
import { AlertTriangle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AddStockModal } from './AddStockModal'
import { Filter } from './Filter'
import { List } from './List'

export default function Page() {
  const [totalCount, setTotalCount] = useState(0)
  const [page, setPage] = useState(1)
  const [modalAddOpen, setModalAddOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [filter, setFilter] = useState({
    keyword: '',
    batchNo: '',
    category: ''
  })

  // Batches whose cost breaks the profit figures: no purchase cost (sales
  // count as 100% profit), or a product list price below the batch cost.
  const [issueIds, setIssueIds] = useState<{
    missing: number[]
    below: number[]
  } | null>(null)
  const [issue, setIssue] = useState<'all' | 'missing' | 'below'>('all')

  // Links such as the dashboard's "Review in Stocks" open on a filter:
  // /productstocks?issue=below or ?issue=missing.
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('issue')
    if (fromUrl === 'below' || fromUrl === 'missing') setIssue(fromUrl)
  }, [])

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
            .select('id, purchase_price, product:product_id(selling_price)')
            .eq('inventory_type', 'stock')
            .eq('branch_id', selectedBranchId)
            .order('id', { ascending: true })
        )
        const missing: number[] = []
        const below: number[] = []
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        rows.forEach((s: any) => {
          const cost = Number(s.purchase_price) || 0
          const price = Number(s.product?.selling_price) || 0
          if (cost <= 0) missing.push(s.id)
          else if (price > 0 && price < cost) below.push(s.id)
        })
        if (isMounted) setIssueIds({ missing, below })
      } catch (err) {
        console.error('Error checking stock costs:', err)
      }
    }
    loadIssues()
    return () => {
      isMounted = false
    }
    // Re-checked whenever the list reloads, so a fixed batch drops off.
  }, [selectedBranchId, page, filter])

  const issueKey =
    issue === 'all' ? '' : `${issue}:${(issueIds?.[issue] ?? []).join(',')}`

  useEffect(() => {
    let isMounted = true
    dispatch(addList([])) // reset list

    const fetchData = async () => {
      setLoading(true)

      let productIds: number[] = []

      // Only fetch matching product IDs if there's a filter
      if (filter.keyword || filter.category) {
        const { data: matchingProducts, error: productError } = await supabase
          .from('products')
          .select('id')
          .ilike('name', filter.keyword ? `%${filter.keyword}%` : '%')
          .ilike('category', filter.category ? `%${filter.category}%` : '%')

        if (productError) {
          console.error('Error fetching products:', productError)
          if (isMounted) setLoading(false)
          return
        }

        productIds = matchingProducts?.map((p) => p.id) || []
        // If no matching products, avoid querying stocks
        if (productIds.length === 0) {
          if (isMounted) {
            dispatch(addList([]))
            setTotalCount(0)
            setLoading(false)
          }
          return
        }
      }

      // Fetch product_stocks
      let query = supabase
        .from('product_stocks')
        .select(
          `
        *,
        product:products (
          id,
          name,
          category,
          unit,
          selling_price
        ),
        supplier:supplier_id(name)
      `,
          { count: 'exact' }
        )
        .eq('inventory_type', 'stock')
        .eq('branch_id', selectedBranchId)

      // Batch number lives on product_stocks itself, so filter it directly.
      if (filter.batchNo) {
        query = query.ilike('batch_no', `%${filter.batchNo}%`)
      }

      if (issue !== 'all') {
        const ids = issueIds?.[issue] ?? []
        query = query.in('id', ids.length ? ids : [-1])
      }

      // Apply product filter only if there are matching IDs
      if (productIds.length > 0) {
        query = query.in('product_id', productIds)
      } else {
        query = query.range((page - 1) * PER_PAGE, page * PER_PAGE - 1)
      }

      const { data, count, error } = await query.order('created_at', {
        ascending: false
      })

      // Only update state if component is still mounted
      if (!isMounted) return

      if (error) {
        console.error('Error fetching stocks:', error)
      } else {
        dispatch(addList(data))
        setTotalCount(count || 0)
      }

      setLoading(false)
    }

    fetchData()

    // Cleanup function
    return () => {
      isMounted = false
    }
    // issueIds is read through issueKey, which only changes when an issue
    // filter is on and its set of batches actually changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, filter, dispatch, selectedBranchId, issue, issueKey])

  if (user?.type === 'user' || user?.type === 'cashier') return <Notfoundpage />

  return (
    <div>
      <div className="app__title">
        <h1 className="text-3xl font-normal">Product Stocks</h1>
        <div className="ml-auto space-x-2">
          <Button
            variant="green"
            onClick={() => setModalAddOpen(true)}
            size="xs"
          >
            Add Stock
          </Button>
        </div>
      </div>
      <Filter filter={filter} setFilter={setFilter} />
      {issueIds && (issue !== 'all' || issueIds.missing.length + issueIds.below.length > 0) && (
        <div
          role="status"
          className="mb-4 flex flex-col gap-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 lg:flex-row lg:items-center"
        >
          <AlertTriangle className="hidden h-4 w-4 shrink-0 text-amber-600 lg:block" aria-hidden />
          <p className="flex-1">
            <strong>{issueIds.missing.length}</strong> batch
            {issueIds.missing.length === 1 ? ' has' : 'es have'} no purchase cost
            (their sales count as 100% profit) and{' '}
            <strong>{issueIds.below.length}</strong> batch
            {issueIds.below.length === 1 ? ' costs' : 'es cost'} more than the
            product&apos;s selling price.
          </p>
          <ChipGroup
            label="Show batches"
            value={issue}
            onChange={(v) => {
              setIssue(v)
              setPage(1)
            }}
            options={[
              { value: 'all', label: 'All batches' },
              { value: 'missing', label: 'No cost', hint: String(issueIds.missing.length) },
              { value: 'below', label: 'Price below cost', hint: String(issueIds.below.length) }
            ]}
          />
        </div>
      )}
      <div className="app__content">
        <div className="py-2 text-xs  text-gray-500">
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

        <AddStockModal
          isOpen={modalAddOpen}
          onClose={() => setModalAddOpen(false)}
        />
      </div>
    </div>
  )
}
