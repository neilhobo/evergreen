import { apiDownload, apiGet, apiPost, apiPut } from "./client";

// Mirrors Globeweigh.Api Controllers/SageCustomersController.cs (camelCase JSON).

// One mirrored Sage entity's freshness ("Customers"): when the sidecar last pulled it,
// whether that worked, and whether a refresh has been asked for and not yet delivered.
export interface SageSyncState {
  entity: string;
  lastRunUtc: string | null;
  lastSuccessUtc: string | null;
  lastError: string | null;
  rowCount: number;
  detailCount: number;
  durationMs: number;
  machine: string | null;
  requestedUtc: string | null;
  requestedBy: string | null;
}

export interface SageCustomerRow {
  id: number;
  accountRef: string;
  name: string | null;
  address1: string | null;
  address2: string | null;
  address3: string | null;
  address4: string | null;
  address5: string | null;
  contact: string | null;
  telephone: string | null;
  email: string | null;
  defTaxCode: number; // Sage's T-code number (T20 = 20)
  balance: number;
  onHold: boolean;
  inactive: boolean;
  addressCount: number;
  deliveryAddressCount: number;
  lastSeenUtc: string;
}

export interface SageAddressRow {
  addressNumber: number;
  name: string | null;
  description: string | null;
  type: string | null; // Registered | Delivery | Contact
  address1: string | null;
  address2: string | null;
  address3: string | null;
  address4: string | null;
  address5: string | null;
  telephone: string | null;
  contact: string | null;
  email: string | null;
}

export interface SageCustomersResult {
  sync: SageSyncState;
  customers: SageCustomerRow[];
}

export const getSageCustomers = () => apiGet<SageCustomersResult>("/sage/customers");
export const getSageCustomerAddresses = (accountRef: string) =>
  apiGet<SageAddressRow[]>(`/sage/customers/${encodeURIComponent(accountRef)}/addresses`);
export const getSageSync = () => apiGet<SageSyncState[]>("/sage/sync");
// Asks the sidecar on the Sage machine for a fresh pull; it answers on its next poll.
export const requestSageCustomerRefresh = () => apiPost<SageSyncState>("/sage/sync/customers/refresh", {});
// Withdraws it: a pending request is dropped, a pull in progress stops within seconds.
export const cancelSageCustomerRefresh = () => apiPost<SageSyncState>("/sage/sync/customers/cancel", {});

// ---- Products: the Sage stock list and the Evergreen -> Sage mapping (SageStockController.cs) ----

// One Sage product record, as mirrored.
export interface SageStockRow {
  stockCode: string;
  description: string | null;
  nominalCode: string | null;
  taxCode: number;
  salesPrice: number;
  unitOfSale: string | null;
  category: string | null;
  inactive: boolean;
  /** How many Evergreen products are mapped to it. */
  mappedProducts: number;
}

// One Evergreen product and the Sage product it posts as.
export interface SageMappedProduct {
  id: number;
  skuCode: string | null;
  description: string | null;
  /** Litres, and bags per pallet: what the closest-match search compares with Sage's text. */
  size?: number | null;
  upp?: number | null;
  categoryName?: string | null;
  /** How many Evergreen orders (not deleted) this product is on. */
  orders?: number;
  categoryId?: number;
  /** Hidden from the mapping list: this product itself, or its whole category. */
  hidden?: boolean;
  categoryHidden?: boolean;
  sageStockCode: string | null;
  sageDescription: string | null;
  /** Missing = mapped to a code Sage no longer has; Inactive = Sage has it marked inactive. */
  status: "Mapped" | "Unmapped" | "Missing" | "Inactive";
  suggestedCode: string | null;
  suggestedDescription: string | null;
  suggestedWhy: string | null;
}

// A category on the mapping grid, in display order.
export interface SageMappingCategory {
  id: number;
  name: string | null;
  hidden: boolean;
  products: number;
}

export interface SageProductMapping {
  sync: SageSyncState;
  products: SageMappedProduct[];
  stock: SageStockRow[];
  categories?: SageMappingCategory[];
}

export const getSageProductMapping = () => apiGet<SageProductMapping>("/sage/product-mapping");
// A null code clears the mapping. All or nothing: an unknown code rejects the whole call.
export const setSageProductMapping = (items: { productId: number; sageStockCode: string | null }[]) =>
  apiPut<{ changed: number }>("/sage/product-mapping", { items });
// Hide products / whole categories from the mapping list (hidden: false restores them).
export const setSageMappingHidden = (input: { productIds?: number[]; categoryIds?: number[]; hidden: boolean }) =>
  apiPut<{ changed: number }>("/sage/product-mapping/hidden", input);
// The order the categories are listed in on the mapping grid, first to last.
export const setSageMappingCategoryOrder = (categoryIds: number[]) =>
  apiPut<{ saved: boolean }>("/sage/product-mapping/category-order", { categoryIds });
export const requestSageStockRefresh = () => apiPost<SageSyncState>("/sage/sync/stock/refresh", {});

// ---- Comparison: Sage as the source of truth (Services/SageComparison.cs) ----

// One thing out of date on the Evergreen side.
export interface SageComparisonIssue {
  category: string;
  accountRef: string;
  name: string | null;
  detail: string;
  evergreen: string | null;
  sage: string | null;
  sageAddressType: string | null;
  evergreenCustomerId: number | null;
  orders: number;
  lastOrder: string | null;
}

export interface SageComparisonSummary {
  sageCustomers: number;
  evergreenCustomers: number;
  matched: number;
  customersWithIssues: number;
  customersWithOrdersWithIssues: number;
  // Category → count, in the order the report lists categories (zero counts included).
  byCategory: Record<string, number>;
}

export interface SageComparisonResult {
  sync: SageSyncState;
  summary: SageComparisonSummary;
  issues: SageComparisonIssue[];
}

export interface SageAddressSide {
  id: number | null; // Evergreen address id
  number: number | null; // Sage address number
  type: string | null; // Sage: Registered | Delivery | Contact
  name: string | null;
  description: string | null;
  lines: string[];
  telephone: string | null;
  contact: string | null;
  email: string | null;
  modified: string | null; // Evergreen: DateLastModified
}

export interface SageCustomerSide {
  id: number | null;
  name: string | null;
  inactive: boolean;
  onHold: boolean | null;
  taxCode: number | null;
  balance: number | null;
  orders: number;
  lastOrder: string | null;
  addresses: SageAddressSide[];
}

// One account as both systems hold it.
export interface SageSideBySide {
  accountRef: string;
  evergreen: SageCustomerSide | null;
  sage: SageCustomerSide | null;
}

export const getSageComparison = (includeBlanks: boolean) =>
  apiGet<SageComparisonResult>(`/sage/comparison?includeBlanks=${includeBlanks}`);
export const getSageComparisonDetail = (accountRef: string) =>
  apiGet<SageSideBySide>(`/sage/comparison/${encodeURIComponent(accountRef)}`);
export const downloadSageComparisonCsv = (p: { includeBlanks: boolean; withOrders: boolean; category?: string }) =>
  apiDownload(
    `/sage/comparison/export.csv?includeBlanks=${p.includeBlanks}&withOrders=${p.withOrders}` +
      (p.category ? `&category=${encodeURIComponent(p.category)}` : ""),
  );

// Comparison > Missing in Evergreen > "Copy to Evergreen" (Services/SageComparison.cs,
// PlanMissingAsync / ImportMissingAsync): the plan shown in the popup, then the copy itself.
export interface SageImportAddress {
  sageNumber: number | null;
  type: string | null;
  name: string | null;
  description: string | null;
  lines: string[];
  telephone: string | null;
  contact: string | null;
  email: string | null;
}
export interface SageImportCustomer {
  accountRef: string;
  name: string;
  inactive: boolean;
  onHold: boolean;
  addresses: SageImportAddress[];
}
export interface SageImportPlan {
  customers: SageImportCustomer[];
  skipped: { accountRef: string; name: string | null; reason: string }[];
}
export interface SageImportResult {
  customers: number;
  addresses: number;
  noLongerMissing: number; // added to Evergreen by someone else since the plan was shown
}
export const getSageMissingPlan = () => apiGet<SageImportPlan>("/sage/comparison/missing");
export const importSageMissing = (accountRefs: string[]) =>
  apiPost<SageImportResult>("/sage/comparison/missing/import", { accountRefs });
// Accounts that will never be copied: Missing in Evergreen -> the Ignored category, and back.
export const ignoreSageAccounts = (accountRefs: string[]) =>
  apiPost<{ changed: number }>("/sage/comparison/ignore", { accountRefs });
export const unignoreSageAccounts = (accountRefs: string[]) =>
  apiPost<{ changed: number }>("/sage/comparison/unignore", { accountRefs });

// ---- Export to Sage: completed orders -> Sage sales orders (Controllers/SageController.cs,
// Services/SageExportPretest.cs). The API only queues; the sidecar on the Sage machine posts.

/** Which Sage company the orders go into. "Test" = the sidecar's test company: nothing
 *  reaches the client's live accounts. Decided on the server, never by the page. */
export type SageExportTarget = "Test" | "Live";

export interface SageExportIssue {
  severity: "block" | "warn";
  text: string;
}

export interface SageExportOrderCheck {
  orderId: number;
  orderNo: number;
  customerName: string | null;
  accountRef: string | null;
  dispatched: string | null;
  lines: number; // lines that shipped something
  netTotal: number;
  status: "Ready" | "Warning" | "Blocked";
  issues: SageExportIssue[];
}

export interface SageExportPretest {
  target: SageExportTarget;
  sidecar: {
    online: boolean;
    lastSeenUtc: string | null;
    machine: string | null;
    supportsTarget: boolean;
    testCompany: string | null; // the test ACCDATA folder, as the sidecar reports it
  };
  blockers: string[]; // what stops the whole batch (no sidecar, no test company, ...)
  orders: SageExportOrderCheck[];
  ready: number;
  warnings: number;
  blocked: number;
  canExport: boolean;
}

export interface SageExportJob {
  id: number;
  dispatchOrderId: number;
  orderNo: number;
  status: "Queued" | "Exporting" | "Done" | "Failed";
  attempts: number;
  lastError: string | null;
  sageOrderNo: number | null;
  target: SageExportTarget;
  createdUtc: string;
  startedUtc?: string | null;
  completedUtc: string | null;
  /** The sidecar machine that picked the job up. */
  claimedBy?: string | null;
  /** Who pressed Export to Sage; empty for an automatic export. */
  requestedBy?: string | null;
}

export interface SageExportResult {
  target: SageExportTarget;
  jobs: SageExportJob[];
  skipped: { orderId: number; orderNo: number; reason: string }[];
}

export const pretestSageExport = (orderIds: number[]) =>
  apiPost<SageExportPretest>("/sage/export/pretest", { orderIds });
export const exportOrdersToSage = (orderIds: number[]) =>
  apiPost<SageExportResult>("/sage/export", { orderIds });
export const getSageExportProgress = (orderIds: number[]) =>
  apiPost<SageExportJob[]>("/sage/export/progress", { orderIds });
