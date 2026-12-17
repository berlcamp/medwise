'use client'

import { ConfirmationModal } from '@/components/ConfirmationModal'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  productCategories,
  productSubcategories,
  productUnits
} from '@/lib/constants'
import { useAppDispatch, useAppSelector } from '@/lib/redux/hook'
import { addItem, updateList } from '@/lib/redux/listSlice'
import { supabase } from '@/lib/supabase/client'
import { formatMoney, generateSKU } from '@/lib/utils'
import { Product, ProductStock } from '@/types'
import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertTriangle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import toast from 'react-hot-toast'
import { z } from 'zod'

// Always update this on other pages
type ItemType = Product
const table = 'products'
const title = 'Product'

interface ModalProps {
  isOpen: boolean
  onClose: () => void
  editData?: ItemType | null // Optional prop for editing existing item
  // The redux list holds whatever the current page listed, so only sync it
  // when this modal is opened from the products list itself.
  syncList?: boolean
  // Called with the saved product after an edit (e.g. from Cost Check).
  onSaved?: (updated: Product) => void
}
const FormSchema = z.object({
  name: z.string().min(1, 'Product name is required'),
  generic_name: z.string().optional(),
  brand_name: z.string().optional(),
  fda_reg_no: z.string().optional(),
  dosage: z.string().optional(),
  category: z.string().min(1, 'Category is required'),
  subcategory: z.string().optional(),
  unit: z.string().min(1, 'Unit is required'),
  prescription_log_book: z.boolean().optional(),
  selling_price: z.coerce.number().min(0, 'Price is required'),
  reorder_point: z.coerce.number().min(0, 'Reorder level required'),
  gl_percent: z.coerce.number().min(0, 'GL Percent must be at least 0').max(100, 'GL Percent cannot exceed 100').optional()
})

type FormType = z.infer<typeof FormSchema>

export const AddModal = ({
  isOpen,
  onClose,
  editData,
  syncList = true,
  onSaved
}: ModalProps) => {
  const [isSubmitting, setIsSubmitting] = useState(false)
  // Highest purchase cost among the branch's on-hand batches of this product.
  // Selling below it means every remaining unit sells at a loss.
  const [highestCost, setHighestCost] = useState<number | null>(null)
  // Form values held back while the below-cost price is confirmed.
  const [pendingData, setPendingData] = useState<FormType | null>(null)

  const dispatch = useAppDispatch()

  const selectedBranchId = useAppSelector(
    (state) => state.branch.selectedBranchId
  )

  const form = useForm<FormType>({
    resolver: zodResolver(FormSchema),
    defaultValues: {
      name: '',
      category: '',
      subcategory: '',
      generic_name: '',
      brand_name: '',
      fda_reg_no: '',
      dosage: '',
      unit: '',
      prescription_log_book: false, // ✅ FIXED
      selling_price: 0,
      reorder_point: 5,
      gl_percent: 0
    }
  })

  const saveProduct = async (data: FormType) => {
    if (isSubmitting) return
    setIsSubmitting(true)

    try {
      // Only generate SKU for new product
      const sku = editData?.id ? editData.sku : await generateSKU(data)

      const newData = {
        ...data,
        sku,
        type: 'for sale',
        branch_id: selectedBranchId,
        org_id: process.env.NEXT_PUBLIC_ORG_ID
      }

      if (editData?.id) {
        const { data: updated, error } = await supabase
          .from(table)
          .update(newData)
          .eq('id', editData.id)
          .select(
            `
            id,
            name,
            unit,
            gl_percent,
            category,
            selling_price,
            product_stocks:product_stocks (branch_id,remaining_quantity, type,expiration_date)
          `
          )

        if (error) throw new Error(error.message)

        // Calculate stock quantities just like in page.tsx
        const updatedProduct = updated[0]
        const stocks = (updatedProduct.product_stocks as ProductStock[]) || []
        const today = new Date()
        today.setHours(0, 0, 0, 0)

        const validStocks = stocks.filter((s) => {
          if (s.branch_id !== selectedBranchId) return false
          if (!s.expiration_date) return true
          const exp = new Date(s.expiration_date)
          return exp > today
        })

        const expiredStocks = stocks.filter((s) => {
          if (s.branch_id !== selectedBranchId) return false
          if (!s.expiration_date) return false
          const exp = new Date(s.expiration_date)
          return exp <= today
        })

        const stock_qty = validStocks.reduce(
          (acc: number, s) =>
            s.type === 'in'
              ? acc + s.remaining_quantity
              : acc - s.remaining_quantity,
          0
        )

        const total_expired = expiredStocks.reduce(
          (acc: number, s) => acc + s.remaining_quantity,
          0
        )

        if (syncList) {
          dispatch(updateList({ ...updatedProduct, stock_qty, total_expired }))
        }
        onSaved?.({ ...editData, ...updatedProduct } as Product)
        toast.success('Successfully updated!')
      } else {
        const { data: inserted, error } = await supabase
          .from(table)
          .insert(newData)
          .select()

        if (error) throw new Error(error.message)
        if (syncList) dispatch(addItem(inserted[0]))
        toast.success('Successfully added!')
      }

      onClose()
    } catch (err) {
      console.error('Error:', err)
      toast.error('Something went wrong.')
    } finally {
      setIsSubmitting(false)
    }
  }
  useEffect(() => {
    form.reset({
      name: editData?.name || '',
      category: editData?.category || '',
      unit: editData?.unit || '',
      selling_price: editData?.selling_price ?? 0,
      reorder_point: editData?.reorder_point ?? 5,
      prescription_log_book: editData?.prescription_log_book ?? false,
      subcategory: editData?.subcategory || '',
      generic_name: editData?.generic_name || '',
      brand_name: editData?.brand_name || '',
      fda_reg_no: editData?.fda_reg_no || '',
      dosage: editData?.dosage || '',
      gl_percent: editData?.gl_percent ?? 0
    })
  }, [form, editData, isOpen])

  // A price that doesn't cover the stock on hand has to be confirmed first.
  const onSubmit = async (data: FormType) => {
    if (isSubmitting) return

    if (highestCost !== null && data.selling_price < highestCost) {
      setPendingData(data)
      return
    }

    await saveProduct(data)
  }

  // Load the product's highest on-hand purchase cost so the form can flag a
  // selling price that sits below it.
  useEffect(() => {
    if (!isOpen || !editData?.id || !selectedBranchId) {
      setHighestCost(null)
      return
    }

    let isMounted = true

    const fetchHighestCost = async () => {
      const { data, error } = await supabase
        .from('product_stocks')
        .select('purchase_price')
        .eq('product_id', editData.id)
        .eq('branch_id', selectedBranchId)
        .gt('remaining_quantity', 0)
        .order('purchase_price', { ascending: false })
        .limit(1)

      if (!isMounted) return

      if (error) {
        console.error('Error loading purchase cost:', error)
        setHighestCost(null)
        return
      }

      setHighestCost(
        data && data.length > 0 ? Number(data[0].purchase_price) || 0 : null
      )
    }

    fetchHighestCost()

    return () => {
      isMounted = false
    }
  }, [isOpen, editData?.id, selectedBranchId])

  const sellingPrice = Number(form.watch('selling_price')) || 0
  const isBelowCost = highestCost !== null && sellingPrice < highestCost

  const selectedCategory = form.watch('category')
  const hasSub =
    selectedCategory &&
    productSubcategories[selectedCategory] &&
    productSubcategories[selectedCategory].length > 0

  return (
    <>
    <Dialog open={isOpen} as="div" className="relative z-50" onClose={() => {}}>
      <div
        className="fixed inset-0 bg-gray-600 opacity-80"
        aria-hidden="true"
      />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <DialogPanel className="app__modal_dialog_panel_sm">
          <div className="app__modal_dialog_title_container">
            <DialogTitle as="h3" className="text-base font-medium">
              {editData ? 'Edit' : 'Add'} {title}
            </DialogTitle>
          </div>

          <div className="app__modal_dialog_content">
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)}>
                <div className="space-y-6">
                  {/* PRODUCT DETAILS */}
                  <div className="space-y-3">
                    <h4 className="font-medium text-gray-700 border-b pb-1">
                      Product Details
                    </h4>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Product Name */}
                      <FormField
                        control={form.control}
                        name="name"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>
                              Product Name{' '}
                              <span className="text-red-500">*</span>
                            </FormLabel>
                            <FormControl>
                              <Input
                                {...field}
                                placeholder="Ex. Biogesic Tablet"
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      {/* Generic Name */}
                      <FormField
                        control={form.control}
                        name="generic_name"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Generic Name</FormLabel>
                            <FormControl>
                              <Input {...field} placeholder="Ex. Paracetamol" />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      {/* Brand Name */}
                      <FormField
                        control={form.control}
                        name="brand_name"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Brand Name</FormLabel>
                            <FormControl>
                              <Input {...field} placeholder="Ex. Biogesic" />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      {/* Dosage */}
                      <FormField
                        control={form.control}
                        name="dosage"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Dosage</FormLabel>
                            <FormControl>
                              <Input {...field} placeholder="Ex. 500mg" />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      {/* Category */}
                      <FormField
                        control={form.control}
                        name="category"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>
                              Category <span className="text-red-500">*</span>
                            </FormLabel>
                            <Select
                              onValueChange={field.onChange}
                              defaultValue={field.value}
                            >
                              <FormControl>
                                <SelectTrigger>
                                  <SelectValue placeholder="Select category" />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                {productCategories.map((cat) => (
                                  <SelectItem key={cat} value={cat}>
                                    {cat}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      {/* Subcategory */}
                      {hasSub && (
                        <FormField
                          control={form.control}
                          name="subcategory"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Subcategory</FormLabel>
                              <Select
                                onValueChange={field.onChange}
                                defaultValue={field.value}
                              >
                                <FormControl>
                                  <SelectTrigger>
                                    <SelectValue placeholder="Select subcategory" />
                                  </SelectTrigger>
                                </FormControl>

                                <SelectContent>
                                  {productSubcategories[selectedCategory].map(
                                    (sub) => (
                                      <SelectItem key={sub} value={sub}>
                                        {sub}
                                      </SelectItem>
                                    )
                                  )}
                                </SelectContent>
                              </Select>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      )}
                    </div>
                  </div>

                  {/* REGULATORY SECTION */}
                  <div className="space-y-3">
                    <h4 className="font-medium text-gray-700 border-b pb-1">
                      Regulatory Information
                    </h4>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* FDA Reg No */}
                      <FormField
                        control={form.control}
                        name="fda_reg_no"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>FDA Registration No.</FormLabel>
                            <FormControl>
                              <Input {...field} placeholder="Ex. CFR-1234567" />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      {/* Prescription Logbook */}
                      <FormField
                        control={form.control}
                        name="prescription_log_book"
                        render={({ field }) => (
                          <FormItem className="flex flex-row items-center gap-2 mt-6">
                            <FormControl>
                              <input
                                type="checkbox"
                                className="h-4 w-4"
                                checked={field.value}
                                onChange={(e) =>
                                  field.onChange(e.target.checked)
                                }
                              />
                            </FormControl>
                            <FormLabel className="m-0">
                              Requires Prescription Logbook
                            </FormLabel>
                          </FormItem>
                        )}
                      />
                    </div>
                  </div>

                  {/* INVENTORY SECTION */}
                  <div className="space-y-3">
                    <h4 className="font-medium text-gray-700 border-b pb-1">
                      Inventory Information
                    </h4>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {/* Unit */}
                      <FormField
                        control={form.control}
                        name="unit"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>
                              Unit <span className="text-red-500">*</span>
                            </FormLabel>
                            <Select
                              onValueChange={field.onChange}
                              defaultValue={field.value}
                            >
                              <FormControl>
                                <SelectTrigger>
                                  <SelectValue placeholder="Select unit" />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                {productUnits.map((unit) => (
                                  <SelectItem key={unit} value={unit}>
                                    {unit}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      {/* Price */}
                      <FormField
                        control={form.control}
                        name="selling_price"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Selling Price</FormLabel>
                            <FormControl>
                              <Input {...field} type="number" step="any" />
                            </FormControl>
                            {isBelowCost && (
                              <p className="flex items-start gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-800">
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                <span>
                                  Selling price is below the purchase cost of{' '}
                                  <strong>{formatMoney(highestCost ?? 0)}</strong>
                                  . Each unit sold loses{' '}
                                  {formatMoney((highestCost ?? 0) - sellingPrice)}
                                  .
                                </span>
                              </p>
                            )}
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      {/* Reorder Level */}
                      <FormField
                        control={form.control}
                        name="reorder_point"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Reorder Level</FormLabel>
                            <FormControl>
                              <Input {...field} type="number" />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      {/* GL Percent */}
                      <FormField
                        control={form.control}
                        name="gl_percent"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Additional Price if GL (%)</FormLabel>
                            <FormControl>
                              <Input {...field} type="number" step="0.01" max={100} min={0} placeholder="0" />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>
                  </div>
                </div>

                <div className="app__modal_dialog_footer mt-6">
                  <Button type="button" onClick={onClose} variant="outline">
                    Cancel
                  </Button>
                  <Button type="submit">
                    {isSubmitting ? 'Saving...' : 'Save'}
                  </Button>
                </div>
              </form>
            </Form>
          </div>
        </DialogPanel>
      </div>
    </Dialog>

    {/* Selling below the stock's purchase cost needs a deliberate yes */}
    <ConfirmationModal
      isOpen={pendingData !== null}
      onClose={() => setPendingData(null)}
      onConfirm={async () => {
        if (pendingData) await saveProduct(pendingData)
      }}
      message={
        <span>
          The selling price {formatMoney(pendingData?.selling_price ?? 0)} is
          below the purchase cost of{' '}
          <strong>{formatMoney(highestCost ?? 0)}</strong> for the stock on
          hand. Every unit sold would lose{' '}
          {formatMoney((highestCost ?? 0) - (pendingData?.selling_price ?? 0))}.
          Save anyway?
        </span>
      }
    />
    </>
  )
}
