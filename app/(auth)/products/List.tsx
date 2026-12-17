'use client'

import { ConfirmationModal } from '@/components/ConfirmationModal'
import { Button } from '@/components/ui/button'
import { useAppDispatch, useAppSelector } from '@/lib/redux/hook'
import { deleteItem } from '@/lib/redux/listSlice'
import { supabase } from '@/lib/supabase/client'
import { formatMoney } from '@/lib/utils'
import { Product, RootState } from '@/types'
import { AlertTriangle, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import toast from 'react-hot-toast'
import { useSelector } from 'react-redux'
import { AddModal } from './AddModal'

// view table
const table = 'products'

export const List = () => {
  const dispatch = useAppDispatch()
  const list = useSelector((state: RootState) => state.list.value)
  const user = useAppSelector((state) => state.user.user)

  const [isModalOpen, setIsModalOpen] = useState(false)
  const [modalAddOpen, setModalAddOpen] = useState(false)
  const [selectedItem, setSelectedItem] = useState<Product | null>(null)

  const handleDelete = async () => {
    if (!selectedItem) return
    const { error } = await supabase
      .from(table)
      .delete()
      .eq('id', selectedItem.id)
    if (error) {
      if (error.code === '23503')
        toast.error('Selected record cannot be deleted.')
      else toast.error(error.message)
      return
    }
    toast.success('Successfully deleted!')
    dispatch(deleteItem(selectedItem))
    setIsModalOpen(false)
  }

  return (
    <div className="overflow-x-none">
      <table className="app__table">
        <thead className="app__thead">
          <tr>
            <th className="app__th">Product Name</th>
            <th className="app__th">Category</th>
            <th className="app__th text-right">Price</th>
            <th className="app__th text-right">Stock</th>
            <th className="app__th text-right">Expired Stocks</th>
            <th className="app__th"> </th>
          </tr>
        </thead>
        <tbody>
          {list.map((item) => (
            <tr key={item.id} className="app__tr">
              <td className="app__td">
                {item.name || '-'} ({item.unit || '-'})
              </td>
              <td className="app__td">
                {' '}
                {typeof item.category === 'object'
                  ? item.category?.name
                  : item.category || '-'}
              </td>
              <td className="app__td text-right">
                {(() => {
                  const price = Number(item.selling_price) || 0
                  const cost = item.highest_cost
                  const below = price > 0 && cost != null && price < cost
                  const noCost = Number(item.no_cost_batches) || 0
                  return (
                    <>
                      <span className={below ? 'font-semibold text-red-600' : ''}>
                        {formatMoney(price)}
                      </span>
                      {below && (
                        <span
                          className="mt-0.5 flex items-center justify-end gap-1 text-xs text-red-600"
                          title="The selling price is lower than the purchase cost of at least one batch in this branch."
                        >
                          <AlertTriangle className="h-3 w-3" aria-hidden />
                          Below cost {formatMoney(cost)}
                        </span>
                      )}
                      {noCost > 0 && (
                        <span
                          className="mt-0.5 flex items-center justify-end gap-1 text-xs text-red-600"
                          title="Batches with no purchase cost count every sale as 100% profit. Enter the cost on Product Stocks."
                        >
                          <AlertTriangle className="h-3 w-3" aria-hidden />
                          {noCost} batch{noCost === 1 ? '' : 'es'} with no cost
                        </span>
                      )}
                    </>
                  )
                })()}
              </td>
              <td
                className={`app__td text-right ${
                  item.total_remaining <= (item.reorder_point || 0)
                    ? 'text-red-500 font-semibold'
                    : ''
                }`}
              >
                {item.stock_qty ?? '-'}
              </td>
              <td className="app__td text-right">{item.total_expired ?? '-'}</td>
              <td className="app__td">
                {(user?.type === 'super admin' ||
                  user?.type === 'bulk' ||
                  user?.type === 'admin') && (
                  <div className="flex items-center justify-center gap-2">
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        setSelectedItem(item)
                        setModalAddOpen(true)
                      }}
                    >
                      <Pencil className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      className="text-red-500"
                      onClick={() => {
                        setSelectedItem(item)
                        setIsModalOpen(true)
                      }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <ConfirmationModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onConfirm={handleDelete}
        message="Are you sure you want to delete this product?"
      />

      <AddModal
        isOpen={modalAddOpen}
        editData={selectedItem}
        onClose={() => setModalAddOpen(false)}
      />
    </div>
  )
}
