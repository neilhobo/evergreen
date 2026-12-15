import { apiGet, apiPost, apiPut, request } from "./client";

// Lidl orders (LidlController; Dispatch > Lidl): the office's Lidl tracker spreadsheet, kept in
// the system. A Lidl order is an ordinary dispatch order with a tracker row beside it; the API
// serves the two as one row in the spreadsheet's five sections and counts what is done.

/** A repeat order line: one product, a full load, a fixed few depots. A sub-tab of the Lidl tab. */
export interface LidlLine {
  id: number;
  name: string;
  /** 0 until the office picks the product in Setup; no order can be made on the line before. */
  productId: number;
  productDescription: string | null;
  upp: number;
  lidlProductNo: string | null;
  pallets: number;
  depotCodes: string[];
}

/** An RDC, tied to the customer + delivery address its orders are raised against. */
export interface LidlDepot {
  id: number;
  code: string;
  name: string;
  /** The four digits its PO numbers start with (2569 Lidl NI, 3641 Lidl Ireland). */
  supplierNo: string;
  customerId: number;
  addressId: number;
  customerName: string | null;
  address: string | null;
}

export interface LidlSetup {
  lines: LidlLine[];
  depots: LidlDepot[];
}

export interface LidlLineInput {
  name: string;
  productId: number;
  lidlProductNo: string | null;
  pallets: number;
  depotCodes: string[];
}

export interface LidlDepotInput {
  customerId: number;
  addressId: number;
  supplierNo: string;
}

/** One tracker row. */
export interface LidlOrderRow {
  id: number;
  lineId: number;

  // Order details
  dispatchOrderId: number;
  /** Also the delivery note number. */
  orderNo: number;
  poNumber: string | null;
  depotId: number;
  depotCode: string | null;
  depotName: string | null;
  deliveryDate: string | null;
  dateCreated: string | null;
  pallets: number;
  upp: number;
  lidlProductNo: string | null;
  onHold: boolean;

  // Invoice
  invoiceNo: string | null;
  emailedAt: string | null;
  emailedTo: string | null;

  // Haulier: the load's once the order is on one that has it, else the order's.
  haulierId: number;
  haulierName: string | null;

  // Delivery slot
  slotDate: string | null;
  slotTime: string | null;
  tsmReference: string | null;
  linked: string | null;

  // Loading: all from the load, except paperworkReturned.
  loadId: number | null;
  trailerNo: string | null;
  pickedQuantity: number;
  dateDispatched: string | null;
  paperworkReturned: boolean;

  invoiceDone: boolean;
  haulierDone: boolean;
  slotDone: boolean;
  loadingDone: boolean;
  /** Out of 5; "Order details" is done by the order existing. */
  stepsDone: number;
  complete: boolean;
  /** Everything the office does before it leaves is done; it is waiting on the load. */
  ready: boolean;
}

export interface LidlOrderCreateInput {
  lineId: number;
  depotId: number;
  poNumber: string;
  /** yyyy-MM-dd */
  deliveryDate: string;
  pallets: number;
  haulierId: number;
  lidlProductNo: string | null;
}

/** The whole row is sent on every save; the API ignores what the order's state no longer allows. */
export interface LidlOrderUpdateInput {
  poNumber: string | null;
  deliveryDate: string | null;
  depotId: number;
  pallets: number | null;
  lidlProductNo: string | null;
  haulierId: number;
  invoiceNo: string | null;
  slotDate: string | null;
  slotTime: string | null;
  tsmReference: string | null;
  linked: string | null;
  paperworkReturned: boolean;
}

export const getLidlAccess = () => apiGet<{ canView: boolean }>("/lidl/access/me");
export const getLidlSetup = () => apiGet<LidlSetup>("/lidl/setup");
export const addLidlLine = (input: LidlLineInput) => apiPost<LidlSetup>("/lidl/lines", input);
export const updateLidlLine = (id: number, input: LidlLineInput) => apiPut<LidlSetup>(`/lidl/lines/${id}`, input);
export const deleteLidlLine = (id: number) => request<LidlSetup>("DELETE", `/lidl/lines/${id}`);
export const updateLidlDepot = (id: number, input: LidlDepotInput) =>
  apiPut<LidlSetup>(`/lidl/depots/${id}`, input);

/** No year: the orders still owed something. A year: every order of that year, done or not. */
export const getLidlOrders = (lineId: number, year?: number) =>
  apiGet<LidlOrderRow[]>(`/lidl/orders?lineId=${lineId}${year ? `&year=${year}` : ""}`);
export const getLidlSummary = () => apiGet<{ lineId: number; open: number }[]>("/lidl/summary");
export const createLidlOrder = (input: LidlOrderCreateInput) => apiPost<LidlOrderRow>("/lidl/orders", input);
export const updateLidlOrder = (id: number, input: LidlOrderUpdateInput) =>
  apiPut<LidlOrderRow>(`/lidl/orders/${id}`, input);

/** A row as the update the API expects, with some of it changed. */
export function lidlUpdateOf(row: LidlOrderRow, patch: Partial<LidlOrderUpdateInput> = {}): LidlOrderUpdateInput {
  return {
    poNumber: row.poNumber,
    deliveryDate: row.deliveryDate ? row.deliveryDate.slice(0, 10) : null,
    depotId: row.depotId,
    pallets: null, // null = leave the order's quantity alone
    lidlProductNo: row.lidlProductNo,
    haulierId: row.haulierId,
    invoiceNo: row.invoiceNo,
    slotDate: row.slotDate ? row.slotDate.slice(0, 10) : null,
    slotTime: row.slotTime,
    tsmReference: row.tsmReference,
    linked: row.linked,
    paperworkReturned: row.paperworkReturned,
    ...patch,
  };
}

/** What a Lidl PO number says about itself: "2569 280726 01" = supplier 2569, wanted 28 July
 *  2026, the first order for that day. Null fields where the number does not read that way. */
export function readLidlPo(po: string): { supplierNo: string | null; deliveryDate: string | null } {
  const digits = po.replace(/\D/g, "");
  if (digits.length < 10) return { supplierNo: digits.length >= 4 ? digits.slice(0, 4) : null, deliveryDate: null };
  const dd = Number(digits.slice(4, 6));
  const mm = Number(digits.slice(6, 8));
  const yyyy = 2000 + Number(digits.slice(8, 10));
  const d = new Date(yyyy, mm - 1, dd);
  const real = d.getFullYear() === yyyy && d.getMonth() === mm - 1 && d.getDate() === dd;
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    supplierNo: digits.slice(0, 4),
    deliveryDate: real ? `${yyyy}-${pad(mm)}-${pad(dd)}` : null,
  };
}
