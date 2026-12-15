import { apiGet, apiPut } from "./client";

// Staged features: built and deployed, switched on separately from Super Admin > Staging.
//
// A feature is staged so the work can go out with everything else — one deploy, one build, no
// branch kept alive — and still be dark on the client's screens until they say otherwise. The
// server holds the switch (dbo.FeatureFlag), not the browser, so it is one answer for every PC
// rather than something that has to be set on each of them.

// The names the server files flags under, so a caller cannot mistype one.
export const FEATURE = {
  sageExport: "SageExport",
  productCosting: "ProductCosting",
  lidlOrders: "LidlOrders",
} as const;

// Appearance switches, held in the same store: Super Admin > Scale/Relay Styles. Not staged
// work — both looks are finished and either can be chosen — so they are not in STAGED_FEATURES.
export const STYLE = {
  /** ON = the "Dark dock" Live Weight column on Deliveries/Incoming; OFF = the WPF-carried look. */
  scaleRelayDarkDock: "Style.ScaleRelayDarkDock",
  /** The delivery-note design, picked on Admin > Delivery Note (writable by any signed-in
   *  user, see FeaturesController.OfficeFlags). Two flags for three choices:
   *  the picker keeps at most one ON, neither ON = the original. The API reads the same two
   *  (DispatchController.NoteTemplate) and stamps the choice on every note it serves, so the
   *  preview, the auto-print and the emailed PDF always agree. Ledger wins if both are ON. */
  deliveryNoteLedger: "Style.DeliveryNoteLedger",
  deliveryNoteGreenBand: "Style.DeliveryNoteGreenBand",
  /** How Open Orders marks the orders whose load is already on the Pending list, picked on
   *  Super Admin > Open Orders Styles. ON = Hatched (teal hatch + edge, with an On Pending
   *  filter); OFF (the default) = Grouped (those orders in their own navy band at the top). */
  openOrdersPendingHatched: "Style.OpenOrdersPendingHatched",
} as const;

export interface StagedFeature {
  name: string;
  title: string;
  // What switching it ON does, and what stays in use while it is off.
  description: string;
  whenOff: string;
  /** A part of another staged feature (one of its tabs): listed inside that feature's card,
   *  and it only shows once that feature is on too. */
  parent?: string;
}

// What Super Admin > Staging lists. Held here rather than in the database because it describes
// what the CODE can do: a flag whose feature has been released is deleted from this list and the
// row left behind is simply ignored, and a name nobody has switched yet has no row at all.
export const STAGED_FEATURES: StagedFeature[] = [
  {
    name: FEATURE.sageExport,
    title: "Export to Sage",
    description:
      "Export to Sage button on Dispatch > Completed Orders: pre-test, then post the picked orders " +
      "to Sage as sales orders (the TEST company unless the server says Live).",
    whenOff: "No button; orders are keyed into Sage by hand.",
  },
  {
    name: FEATURE.productCosting,
    title: "Product Costing",
    description:
      "Costing tab on Products for office admins: cost to make each bag against every zone price, " +
      "with profit and margin. Editable and audited.",
    whenOff: "Super-admin only (lavender tab).",
  },
  {
    name: FEATURE.lidlOrders,
    title: "Lidl Orders",
    description:
      "Lidl tab on Orders / Dispatch: the office's Lidl tracker (PO, invoice, haulier, delivery " +
      "slot, loading) with each order made as a normal open order.",
    whenOff: "Super-admin only (lavender tab); the office keeps its spreadsheet.",
  },
];

// Name → on/off, for every flag that has ever been set. A name that is missing has never been
// switched and is OFF.
export type FeatureFlags = Record<string, boolean>;

export const getFeatures = () => apiGet<FeatureFlags>("/features");

// Super-admin only on the server; returns the whole map back so the app stays in step.
export const setFeature = (name: string, enabled: boolean) =>
  apiPut<FeatureFlags>(`/features/${encodeURIComponent(name)}`, { enabled });
