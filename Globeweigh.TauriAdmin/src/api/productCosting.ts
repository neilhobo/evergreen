import { apiGet, apiPost, apiPut, request } from "./client";

// Product costing (ProductCostingController): what a bag costs to make, against every costing
// zone's price. One read is the whole sheet, and every write returns the sheet again — the
// server does all the sums, so the screen never shows a cost it worked out for itself.

export const MATERIAL_KIND = {
  /** The raw material a product is made of (peat, bark), priced per CBM. */
  base: 0,
  /** An additive, priced per pack and dosed in kg per cube. */
  additive: 1,
} as const;

export interface CostRates {
  palletCost: number;
  hoodingCost: number;
  labourHours: number;
  labourOperators: number;
  labourRate: number;
  cbmPerPallet: number;
  /** Sterling for one euro: costs are in sterling, so a euro zone's profit needs it. */
  euroRate: number;
}

export interface CostMaterial {
  id: number;
  name: string;
  kind: number;
  price: number;
  packKg: number;
  unitLabel: string;
  /** How many costed products it goes into. */
  usedIn: number;
}

export interface CostZone {
  id: number;
  name: string;
  /** The zone's secondary description without its currency words ("30 Days"). */
  note: string;
  isEuro: boolean;
  group: "GB" | "NI" | "ROI" | "Other";
}

export interface CostAdditive {
  materialId: number;
  kgPerCube: number;
  cost: number;
}

export interface CostedProduct {
  productId: number;
  description: string;
  size: number | null;
  skuCode: string | null;
  category: string;
  upp: number;
  costed: boolean;
  baseMaterialId: number | null;
  bagsPerPallet: number | null;
  palletsPerLoad: number | null;
  bagCost: number | null;
  additives: CostAdditive[];
  baseCost: number | null;
  palletCost: number | null;
  hoodingCost: number | null;
  labourCost: number | null;
  /** Null while the product is not costed, or cannot be (no bag size). */
  total: number | null;
  /** Only the zones the product has a price in. */
  prices: { zoneId: number; price: number }[];
}

export interface CostingSheet {
  rates: CostRates;
  materials: CostMaterial[];
  zones: CostZone[];
  products: CostedProduct[];
}

export interface ProductCostInput {
  bagsPerPallet?: number;
  palletsPerLoad?: number;
  bagCost?: number;
  baseMaterialId?: number;
}

/** Whether Costing offers the Cost to make tab to the signed-in user. */
export const getProductCostingAccess = () => apiGet<{ canView: boolean }>(`/product-costing/access/me`);
export const getCostingSheet = () => apiGet<CostingSheet>(`/product-costing`);
export const updateCostRates = (input: Partial<CostRates>) => apiPut<CostingSheet>(`/product-costing/rates`, input);
export const updateCostMaterial = (id: number, price: number) =>
  apiPut<CostingSheet>(`/product-costing/materials/${id}`, { price });
export const addProductCosting = (productId: number) =>
  apiPost<CostingSheet>(`/product-costing/products/${productId}`, {});
export const updateProductCosting = (productId: number, input: ProductCostInput) =>
  apiPut<CostingSheet>(`/product-costing/products/${productId}`, input);
export const updateProductDose = (productId: number, materialId: number, kgPerCube: number) =>
  apiPut<CostingSheet>(`/product-costing/products/${productId}/materials/${materialId}`, { kgPerCube });
export const removeProductCosting = (productId: number) =>
  request<CostingSheet>("DELETE", `/product-costing/products/${productId}`);
