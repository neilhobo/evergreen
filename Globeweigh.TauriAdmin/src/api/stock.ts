import { apiGet, apiPost, apiPut, request } from "./client";

// Current stock — per-product summary of the CodicoPallet master list (never pallet-level).
export interface StockSummaryItem { productId:number|null; code13:string|null; gtin:string|null; description:string|null; size:number|null; upp:number|null; categoryId:number|null; category:string|null; palletCount:number; totalWeight:number; }
// locationId: undefined = All (real in-stock pallet summary); a location id returns that
// location's standing counts (its latest made-current stock take, no weights).
export const getStockSummary = (locationId?: number) =>
  apiGet<StockSummaryItem[]>(`/stock/summary${locationId ? `?locationId=${locationId}` : ""}`);

// Stock takes — counts entered per product (no pallet identity). The UI edits a local
// draft (dispatch-order style) and saves the whole take in one call; Cancel saves
// nothing. Saving changes nothing else yet; "Make Current Stock" is a later phase.
export interface StockLocation { id:number; name:string|null; }
// Takes and transfers share this grid: transfers (isTransfer) move counts
// fromLocationName -> locationName and can only be deleted, never edited/made current.
export interface StockTake { id:number; dateCreated:string; dateCompleted:string|null; dateMadeCurrentStock:string|null; createdBy:string|null; locationId:number|null; locationName:string|null; isTransfer:boolean; fromLocationName:string|null; productCount:number; palletCount:number; }
export interface StockTakeItem { id:number; productId:number; gtin:string|null; description:string|null; size:number|null; upp:number|null; palletCount:number; notCounted:boolean; }
export interface StockTakeDetail extends StockTake { items: StockTakeItem[]; }
// notCounted: a 0 line added by "Zero all other products" (the product was not counted).
export interface StockTakeItemInput { productId:number; palletCount:number; notCounted?:boolean; }

export const getStockLocations = () => apiGet<StockLocation[]>(`/stock/locations`);

// Live stock movement feed: production/stock-take additions (+1), order depletions
// (-1) and transfers (0, net-zero moves between locations). productId is null on
// whole-take rows.
export interface StockMovement { id:string; date:string|null; type:string; productId:number|null; description:string|null; size:number|null; reference:string; qty:number; direction:number; note?:string|null; }
// productId narrows the feed to one product ON THE SERVER — the feed is capped, so
// filtering the capped list in the UI loses that product's older movements.
export const getStockHistory = (from: string, to: string, productId?: number) =>
  apiGet<StockMovement[]>(`/stock/history?from=${from}&to=${to}${productId != null ? `&productId=${productId}` : ""}`);

// Sidebar counts for Current Stock: All = real in-stock pallets; per location = its
// standing counts (latest made-current take's pallet total, 0 if none applied).
export interface StockLocationCount { id:number; name:string|null; palletCount:number; }
export interface StockLocationCounts { allPallets:number; locations:StockLocationCount[]; }
export const getStockLocationCounts = () => apiGet<StockLocationCounts>(`/stock/location-counts`);
export const getStockTakes = () => apiGet<StockTake[]>(`/stock/takes`);
export const getStockTake = (id: number) => apiGet<StockTakeDetail>(`/stock/takes/${id}`);
export const createStockTake = (locationId: number, items: StockTakeItemInput[]) =>
  apiPost<StockTake>(`/stock/takes`, { locationId, items });
export const updateStockTake = (id: number, locationId: number, items: StockTakeItemInput[]) =>
  apiPut<StockTake>(`/stock/takes/${id}`, { locationId, items });
// A made-current take as a variance report: what its location held just before the take
// (systemBefore) against what was counted. isEstimated = the take predates the recorded
// figure, so systemBefore is rebuilt; broughtBack null = not recorded for that take.
export interface StockTakeReportRow { productId:number; gtin:string|null; description:string|null; size:number|null; upp:number|null; systemBefore:number; counted:number; notCounted:boolean; }
export interface StockTakeReport { id:number; locationName:string|null; createdBy:string|null; dateCreated:string; dateMadeCurrentStock:string|null; isEstimated:boolean; markedOut:number; broughtBack:number|null; palletsCreated:number; rows:StockTakeReportRow[]; }
export const getStockTakeReport = (id: number) => apiGet<StockTakeReport>(`/stock/takes/${id}/report`);
export const deleteStockTake = (id: number) => request<void>("DELETE", `/stock/takes/${id}`);

// Move counted stock between locations (counts-only; pallet in/out state untouched).
export const createStockTransfer = (fromLocationId: number, toLocationId: number, items: StockTakeItemInput[]) =>
  apiPost<StockTake>(`/stock/transfers`, { fromLocationId, toLocationId, items });

// Manual stock correction: add N pallets of a product at a location (the count was short).
export const manualAddStock = (productId: number, locationId: number, palletCount: number) =>
  apiPost<void>(`/stock/manual-add`, { productId, locationId, palletCount });

// Apply an open stock take to the pallet list: newest pallets matching the effective
// counts (this take + the latest made-current take of each other location) stay in
// stock — previously-out pallets come back if now covered — everything else goes out.
export interface MakeCurrentResult { broughtBack:number; markedOut:number; created:number; inStock:number; }
export const makeCurrentStock = (id: number) =>
  apiPost<MakeCurrentResult>(`/stock/takes/${id}/make-current`, {});

// ---- Bag stock: a count of EMPTY bags per finished product ----
// The count is derived on the API: latest made-current bag take + bags received since
// − pallets made since × UPP. bagCount null = never counted and no delivery entered.
export interface BagSummaryItem { productId:number; gtin:string|null; description:string|null; size:number|null; upp:number; categoryId:number; category:string|null; bagCount:number|null; }
export const getBagSummary = () => apiGet<BagSummaryItem[]>(`/stock/bags/summary`);
// Same shape as the pallet history: Production (bags used, −), Bags In (+), Bag Take (±).
export const getBagHistory = (from: string, to: string) =>
  apiGet<StockMovement[]>(`/stock/bags/history?from=${from}&to=${to}`);

// A bag stock take ("Take": open until made current) or a delivery of bags ("Received":
// counts as soon as it is saved).
export interface BagEntry { id:number; entryType:"Take"|"Received"; dateCreated:string; dateApplied:string|null; createdBy:string|null; productCount:number; bagCount:number; }
export interface BagEntryItem { id:number; productId:number; gtin:string|null; description:string|null; size:number|null; upp:number|null; quantity:number; systemQuantity:number|null; }
export interface BagEntryDetail extends BagEntry { items: BagEntryItem[]; }
export interface BagEntryItemInput { productId:number; quantity:number; }
export const getBagEntries = () => apiGet<BagEntry[]>(`/stock/bags/entries`);
export const getBagEntry = (id: number) => apiGet<BagEntryDetail>(`/stock/bags/entries/${id}`);
export const createBagTake = (items: BagEntryItemInput[]) => apiPost<BagEntry>(`/stock/bags/takes`, { items });
export const updateBagTake = (id: number, items: BagEntryItemInput[]) => apiPut<BagEntry>(`/stock/bags/takes/${id}`, { items });
export const receiveBags = (items: BagEntryItemInput[]) => apiPost<BagEntry>(`/stock/bags/received`, { items });
export const makeBagTakeCurrent = (id: number) => apiPost<void>(`/stock/bags/takes/${id}/make-current`, {});
export const deleteBagEntry = (id: number) => request<void>("DELETE", `/stock/bags/entries/${id}`);

// A free-text note in the bag history (moves no bags). productId ties it to one product.
export const addBagNote = (note: string, productId: number | null) =>
  apiPost<void>(`/stock/bags/notes`, { note, productId });
