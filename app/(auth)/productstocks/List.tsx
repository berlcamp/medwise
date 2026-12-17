'use client'

import { ConfirmationModal } from '@/components/ConfirmationModal'
import { StockBatchDetailsModal } from '@/components/StockBatchDetailsModal'
import { Button } from '@/components/ui/button'
import { useAppDispatch, useAppSelector } from '@/lib/redux/hook'
import { deleteItem } from '@/lib/redux/listSlice'
import { supabase } from '@/lib/supabase/client'
import { ProductStock, RootState } from '@/types'
import { format, isBefore, isValid, parseISO } from 'date-fns'
import { AlertTriangle, History, MinusCircle, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import toast from 'react-hot-toast'
import { useSelector } from 'react-redux'
import { RemoveStockModal } from './RemoveStockModal'
import { EditStockModal } from './EditStockModal'
import { TrackMovementModal } from './TrackMovementModal'

// view table
const table = 'product_stocks'

export const List = () => {
  const dispatch = useAppDispatch()
  const list = useSelector((state: RootState) => state.list.value)
  const user = useAppSelector((state) => state.user.user)

  const [isModalOpen, setIsModalOpen] = useState(false)
  const [modalRemoveOpen, setModalRemoveOpen] = useState(false)
  const [modalEditOpen, setModalEditOpen] = useState(false)
  const [modalTrackOpen, setModalTrackOpen] = useState(false)
  const [modalBatchOpen, setModalBatchOpen] = useState(false)

  const [selectedItem, setSelectedItem] = useState<ProductStock | null>(null)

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
            <th className="app__th">Product / Details</th>
            <th className="app__th">Category / Batch</th>
            <th className="app__th">Remaining Stocks</th>
            <th className="app__th">Purchase Cost</th>
            <th className="app__th"></th>
          </tr>
        </thead>
        <tbody>
          {list.map((item: ProductStock) => {
            const expDate = item.expiration_date
              ? parseISO(item.expiration_date)
              : null
            const today = new Date()
            today.setHours(0, 0, 0, 0)
            const isExpired =
              expDate && isValid(expDate) ? isBefore(expDate, today) : false
            const formattedExp =
              expDate && isValid(expDate)
                ? format(expDate, 'MMM dd, yyyy')
                : '-'
            const mfgDate = item.date_manufactured
              ? parseISO(item.date_manufactured)
              : null
            const formattedMfg =
              mfgDate && isValid(mfgDate)
                ? format(mfgDate, 'MMM dd, yyyy')
                : '-'

            return (
              <tr key={item.id} className="app__tr">
                {/* Product column: name + manufacturer + manufacturing + expiration */}
                <td className="app__td">
                  <div className="font-semibold">{item.product?.name}</div>
                  <div className="text-xs text-gray-600">
                    {item.manufacturer && <>Mfg: {item.manufacturer}, </>}
                    {item.date_manufactured && (
                      <>Manufactured: {formattedMfg}, </>
                    )}
                    Exp: {formattedExp}
                    {isExpired && (
                      <span className="ml-1 text-[10px] bg-red-100 text-red-600 px-1 py-0.5 rounded">
                        Expired
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800 hover:underline"
                    onClick={() => {
                      setSelectedItem(item)
                      setModalTrackOpen(true)
                    }}
                  >
                    <History className="w-3 h-3" />
                    Track Movement
                  </button>
                </td>

                {/* Category column: category + batch # + supplier */}
                <td className="app__td">
                  <div className="text-xs font-semibold">
                    {item.product?.category}
                  </div>
                  <div className="text-xs text-gray-600">
                    {item.batch_no && (
                      <>
                        Batch:{' '}
                        <button
                          type="button"
                          className="font-medium text-blue-600 hover:text-blue-800 hover:underline"
                          onClick={() => {
                            setSelectedItem(item)
                            setModalBatchOpen(true)
                          }}
                        >
                          {item.batch_no}
                        </button>
                        ,{' '}
                      </>
                    )}
                    Supplier: {item.supplier?.name || '-'}
                  </div>
                </td>

                <td className="app__td">{item.remaining_quantity}</td>

                <td className="app__td">
                  {(() => {
                    const cost = Number(item.purchase_price) || 0
                    const price = Number(item.product?.selling_price) || 0
                    const money = (n: number) =>
                      n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                    if (cost <= 0) {
                      return (
                        <span
                          className="inline-flex items-center gap-1 text-xs font-semibold text-red-600"
                          title="No purchase cost: every sale of this batch counts as 100% profit."
                        >
                          <AlertTriangle className="h-3 w-3" aria-hidden />
                          No cost set
                        </span>
                      )
                    }
                    const below = price > 0 && price < cost
                    return (
                      <>
                        <span className={below ? 'font-semibold text-red-600' : ''}>
                          {money(cost)}
                        </span>
                        {below && (
                          <div
                            className="mt-0.5 flex items-center gap-1 text-xs text-red-600"
                            title="The product's selling price is lower than this batch's purchase cost."
                          >
                            <AlertTriangle className="h-3 w-3" aria-hidden />
                            Sells for {money(price)}
                          </div>
                        )}
                      </>
                    )
                  })()}
                </td>

                <td className="app__td">
                  <div className="flex items-center justify-center gap-2">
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
                    {(user?.type === 'super admin' ||
                    user?.type === 'bulk' ||
                      user?.type === 'admin') && (
                      <>
                        <Button
                          variant="outline"
                          size="xs"
                          className="text-blue-500"
                          onClick={() => {
                            setSelectedItem(item)
                            setModalEditOpen(true)
                          }}
                        >
                          <Pencil className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="outline"
                          size="xs"
                          className="text-yellow-500"
                          onClick={() => {
                            setSelectedItem(item)
                            setModalRemoveOpen(true)
                          }}
                        >
                          <MinusCircle className="w-4 h-4" />
                        </Button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>

      <RemoveStockModal
        isOpen={modalRemoveOpen}
        onClose={() => setModalRemoveOpen(false)}
        selectedItem={selectedItem}
      />

      <EditStockModal
        isOpen={modalEditOpen}
        onClose={() => setModalEditOpen(false)}
        selectedItem={selectedItem}
      />

      <StockBatchDetailsModal
        isOpen={modalBatchOpen}
        onClose={() => setModalBatchOpen(false)}
        stock={selectedItem}
        syncList
      />

      <TrackMovementModal
        isOpen={modalTrackOpen}
        onClose={() => setModalTrackOpen(false)}
        selectedItem={selectedItem}
      />

      <ConfirmationModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onConfirm={handleDelete}
        message="Are you sure you want to delete this?"
      />
    </div>
  )
}
