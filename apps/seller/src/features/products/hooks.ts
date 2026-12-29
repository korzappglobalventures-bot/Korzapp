import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addProductImage,
  createBrand,
  deleteProduct,
  removeProductImage,
  reorderProductImages,
  changeProductStatus,
  setProductCod,
  undoProductStatus,
  createProduct,
  deleteCustomisationField,
  fetchCategories,
  fetchCommissionQuote,
  fetchCommissionRates,
  fetchCategoryAttributes,
  fetchProduct,
  fetchSellerBrands,
  fetchSellerId,
  fetchSellerProducts,
  saveCustomisationField,
  saveSku,
  setPrice,
  setStock,
  submitProduct,
  updateProduct,
} from "./api";
import type { Brand, ProductDetail } from "./detail-schema";
import type { ProductStatus } from "./filters";
import type { ProductsCursor } from "./schema";

export function useSellerProducts(status: ProductStatus | undefined, query: string | undefined) {
  return useInfiniteQuery({
    queryKey: ["seller-products", status ?? "all", query ?? ""],
    queryFn: ({ pageParam }) => fetchSellerProducts(status, query, pageParam),
    initialPageParam: null as ProductsCursor | null,
    getNextPageParam: (last) => last.next,
    retry: 1,
  });
}

/** Dashboard summary: the status counts and first page, unfiltered. A separate key from the list's own infinite query. */
export function useSellerProductsSummary() {
  return useQuery({
    queryKey: ["seller-products-summary"],
    queryFn: () => fetchSellerProducts(undefined, undefined, null),
    retry: 1,
  });
}

// ---------- listing tools ----------
const detailKey = (id: string) => ["seller-product", id] as const;

export function useProduct(productId: string) {
  return useQuery({
    queryKey: detailKey(productId),
    queryFn: () => fetchProduct(productId),
    retry: (count, err) => err.message !== "not_found" && count < 1,
  });
}

export const useCategories = () =>
  useQuery({ queryKey: ["categories"], queryFn: fetchCategories, staleTime: 5 * 60_000 });

export const useCategoryAttributes = (categoryId: string) =>
  useQuery({
    queryKey: ["category-attributes", categoryId],
    queryFn: () => fetchCategoryAttributes(categoryId),
    enabled: categoryId !== "",
    staleTime: 5 * 60_000,
  });

export const useSellerId = () =>
  useQuery({ queryKey: ["seller-id"], queryFn: fetchSellerId, staleTime: Infinity });

/** The brands this seller may pick (their own first). */
export const useSellerBrands = (sellerId: string | undefined) =>
  useQuery({
    queryKey: ["seller-brands", sellerId],
    queryFn: () => fetchSellerBrands(sellerId as string),
    enabled: Boolean(sellerId),
    staleTime: 5 * 60_000,
    retry: 1,
  });

/** A new brand joins the cached list at once, so the picker can select it. */
export function useCreateBrand() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createBrand,
    onSuccess: (brand, vars) => {
      qc.setQueryData<Brand[]>(["seller-brands", vars.sellerId], (old) =>
        old && !old.some((b) => b.id === brand.id) ? [brand, ...old] : (old ?? [brand]),
      );
    },
  });
}

/** A write answers with the whole product: the cache is replaced from the server's answer and the list is refreshed. */
function useProductWrite<A>(fn: (args: A) => Promise<ProductDetail>) {
  const qc = useQueryClient();
  return useMutation<ProductDetail, Error, A>({
    mutationFn: fn,
    onSuccess: (product) => {
      qc.setQueryData(detailKey(product.product_id), product);
      void qc.invalidateQueries({ queryKey: ["seller-products"] });
    },
    onError: (e) => {
      if (["stale_version", "not_editable"].includes(e.message))
        void qc.invalidateQueries({ queryKey: ["seller-product"] });
    },
  });
}

export const useCreateProduct = () => useProductWrite(createProduct);
export const useUpdateProduct = () => useProductWrite(updateProduct);
export const useSaveSku = () => useProductWrite(saveSku);
export const useSetPrice = () => useProductWrite(setPrice);
export const useSetStock = () => useProductWrite(setStock);
export const useSubmitProduct = () => useProductWrite(submitProduct);
export const useChangeProductStatus = () => useProductWrite(changeProductStatus);
export const useUndoProductStatus = () => useProductWrite(undoProductStatus);
export const useSetProductCod = () => useProductWrite(setProductCod);

export const useAddProductImage = () => useProductWrite(addProductImage);
export const useRemoveProductImage = () => useProductWrite(removeProductImage);
export const useReorderProductImages = () => useProductWrite(reorderProductImages);

export const useSaveCustomisationField = () => useProductWrite(saveCustomisationField);
export const useDeleteCustomisationField = () => useProductWrite(deleteCustomisationField);

/** A deleted product leaves the list, the dashboard counts and the cache. */
export function useDeleteProduct() {
  const qc = useQueryClient();
  return useMutation<
    { productId: string },
    Error,
    { productId: string; expectedVersion: number; idempotencyKey: string }
  >({
    mutationFn: deleteProduct,
    onSuccess: ({ productId }) => {
      qc.removeQueries({ queryKey: detailKey(productId) });
      void qc.invalidateQueries({ queryKey: ["seller-products"] });
      void qc.invalidateQueries({ queryKey: ["seller-products-summary"] });
    },
  });
}

/** Advisory commission quote: any failure is just "no line". Disabled until the caller says the inputs are complete. */
export function useCommissionQuote(
  a: {
    productId: string | null;
    categoryId: string | null;
    pricePaise: number;
  },
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["commission-quote", a.productId, a.categoryId, a.pricePaise],
    queryFn: () => fetchCommissionQuote(a),
    enabled,
    retry: false,
    staleTime: 60_000,
  });
}

/** One batched read for a page of products (max 100 ids). */
export function useCommissionRates(productIds: string[], enabled: boolean) {
  const ids = productIds.slice(0, 100);
  return useQuery({
    queryKey: ["commission-rates", ids],
    queryFn: () => fetchCommissionRates(ids),
    enabled: enabled && ids.length > 0,
    retry: false,
    staleTime: 60_000,
  });
}
