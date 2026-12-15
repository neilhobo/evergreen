import { useEffect, useMemo, useState } from "react";
import Modal from "../../components/Modal";
import DataTable, { Column } from "../../components/DataTable";
import { confirmDialog, messageDialog } from "../../components/confirmDialog";
import { fmtDateTime } from "../../format";
import { getProducts, Product } from "../../api/products";
import {
  StockLocation,
  StockTake,
  createStockTake,
  getStockLocations,
  getStockSummary,
  getStockTake,
  updateStockTake,
} from "../../api/stock";
import AddStockTakeItemModal, { StockTakeItemDraft } from "./AddStockTakeItemModal";

interface Props {
  existing: StockTake | null; // null = new
  onClose: (saved: boolean) => void;
}

// Add/edit a stock take, dispatch-order style: items are a local draft and nothing
// touches the database until Save — Cancel discards everything. Saving stores counts
// only; "Make Current Stock" is a later phase.
//
// A take sets only the products on it. "Zero all other products" is the opt-in for a
// full count: while ticked, every product that has stock at the take's location but is
// not on the take is added at 0 (a 0 row clears the product there when the take is made
// current). Those rows are derived, never stored in the draft, so they follow the
// location and drop out as soon as the product is counted; they are saved as ordinary
// 0 rows, which is how the take records what was zeroed.
type Row = StockTakeItemDraft & { auto?: boolean };

export default function StockTakeEditModal({ existing, onClose }: Props) {
  const isNew = existing === null;

  const [products, setProducts] = useState<Product[]>([]);
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [locationId, setLocationId] = useState(existing?.locationId ?? 0);
  const [items, setItems] = useState<StockTakeItemDraft[]>([]);
  // index = a counted row being edited; productId = a not-counted (zero) row being given
  // a count; neither = Add Item.
  const [itemModal, setItemModal] = useState<{ index: number | null; productId?: number } | null>(null);
  // What the take's location holds now (productId -> pallets); null while it loads.
  const [stock, setStock] = useState<Map<number, number> | null>(null);
  const [zeroOthers, setZeroOthers] = useState(false);
  // Zero rows the user removed: those products are left as they are.
  const [kept, setKept] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Load the lookups (and, when editing, the take's saved items) on mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [prods, locs, detail] = await Promise.all([
          getProducts(),
          getStockLocations(),
          existing ? getStockTake(existing.id) : Promise.resolve(null),
        ]);
        if (cancelled) return;
        setProducts(prods);
        setLocations(locs);
        if (detail) {
          setLocationId(detail.locationId ?? 0);
          setItems(
            detail.items.map((i) => ({
              productId: i.productId,
              palletCount: i.palletCount,
              notCounted: i.notCounted && i.palletCount === 0,
            })),
          );
        }
      } catch (err) {
        if (!cancelled) void messageDialog("Failed to load.\n" + (err as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [existing]);

  // The location's standing stock, for the In Stock Now column and the zero rows.
  useEffect(() => {
    setStock(null);
    setKept(new Set());
    if (locationId <= 0) return;
    let cancelled = false;
    getStockSummary(locationId)
      .then((rows) => {
        if (cancelled) return;
        const map = new Map<number, number>();
        for (const r of rows) if (r.productId != null && r.palletCount > 0) map.set(r.productId, r.palletCount);
        setStock(map);
      })
      .catch((err) => {
        if (cancelled) return;
        setZeroOthers(false);
        void messageDialog("Failed to load the location's stock.\n" + (err as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [locationId]);

  // Products in stock at the location that are not on the take (in the stock grid's order).
  // Cubic meter products carry no stock, and one not in the product list cannot be shown.
  const unlisted = useMemo(() => {
    if (!stock) return [];
    const listed = new Set(items.map((i) => i.productId));
    return [...stock.entries()]
      .filter(([id]) => !listed.has(id))
      .map(([id, pallets]) => ({ product: products.find((p) => p.id === id), pallets }))
      .filter((u) => u.product && u.product.soldBy !== "CubicMeter")
      .map((u) => ({ productId: u.product!.id, pallets: u.pallets }));
  }, [stock, items, products]);

  const autoRows = useMemo<Row[]>(
    () =>
      zeroOthers
        ? unlisted.filter((u) => !kept.has(u.productId)).map((u) => ({ productId: u.productId, palletCount: 0, auto: true }))
        : [],
    [zeroOthers, unlisted, kept],
  );
  const rows = useMemo<Row[]>(() => [...items, ...autoRows], [items, autoRows]);
  const locationName = locations.find((l) => l.id === locationId)?.name ?? "this location";
  const inStock = (productId: number) => stock?.get(productId) ?? 0;

  function applyItem(draft: StockTakeItemDraft) {
    setItems((rows) => {
      if (itemModal?.index != null) {
        return rows.map((r, i) => (i === itemModal.index ? draft : r));
      }
      return [...rows, draft];
    });
  }

  async function removeItem(row: Row) {
    if (row.auto) {
      const name = product(row.productId)?.description ?? "this product";
      if (!(await confirmDialog(`Leave ${name} as it is?\n\nIt will not be set to zero by this stock take.`))) return;
      setKept((k) => new Set(k).add(row.productId));
      return;
    }
    if (!(await confirmDialog("Remove this item?"))) return;
    setItems((rows) => rows.filter((r) => r !== row));
  }

  function editRow(row: Row) {
    if (row.auto) setItemModal({ index: null, productId: row.productId });
    else setItemModal({ index: items.indexOf(row) });
  }

  function product(id: number) {
    return products.find((p) => p.id === id) ?? null;
  }

  async function onSave() {
    if (locationId <= 0) {
      void messageDialog("Select a location.");
      return;
    }
    setBusy(true);
    try {
      const toSave = rows.map((r) => ({
        productId: r.productId,
        palletCount: r.palletCount,
        notCounted: r.palletCount === 0 && (!!r.auto || !!r.notCounted),
      }));
      if (isNew) await createStockTake(locationId, toSave);
      else await updateStockTake(existing!.id, locationId, toSave);
      onClose(true);
    } catch (err) {
      void messageDialog("Failed to save.\n" + (err as Error).message);
      setBusy(false);
    }
  }

  const totals = useMemo(
    () => ({
      products: items.length,
      pallets: items.reduce((s, i) => s + i.palletCount, 0),
      zeroed: autoRows.length,
      zeroedPallets: autoRows.reduce((s, r) => s + (stock?.get(r.productId) ?? 0), 0),
      unlisted: unlisted.length,
      unlistedPallets: unlisted.reduce((s, u) => s + u.pallets, 0),
    }),
    [items, autoRows, unlisted, stock],
  );

  const columns: Column<Row>[] = [
    { key: "gtin", header: "Evergreen Code", width: 140, render: (r) => product(r.productId)?.gtin ?? "" },
    {
      key: "product",
      header: "Product",
      render: (r) => (
        <>
          {product(r.productId)?.description ?? `#${r.productId}`}
          {(r.auto || r.notCounted) && <span className="stz-tag">Not counted</span>}
        </>
      ),
    },
    { key: "size", header: "Size", width: 70, align: "right", render: (r) => product(r.productId)?.size ?? "" },
    { key: "upp", header: "UPP", width: 70, align: "right", render: (r) => product(r.productId)?.upp ?? "" },
    {
      key: "inStock",
      header: "In Stock Now",
      width: 100,
      align: "right",
      render: (r) => (stock ? <span className="muted">{inStock(r.productId).toLocaleString()}</span> : ""),
    },
    {
      key: "palletCount",
      header: "Pallet Count",
      width: 110,
      align: "right",
      render: (r) =>
        r.auto || r.notCounted ? <strong className="stz-zero">0</strong> : r.palletCount.toLocaleString(),
    },
    {
      key: "actions",
      header: " ",
      width: 80,
      render: (r) => (
        <button
          className="link-btn"
          onClick={(e) => {
            e.stopPropagation();
            void removeItem(r);
          }}
        >
          Remove
        </button>
      ),
    },
  ];

  return (
    <>
      <Modal
        title={isNew ? "New Stock Take" : `Edit Stock Take #${existing!.id}`}
        width={860}
        height={620}
        onClose={() => onClose(false)}
        footer={
          <>
            <span className="prod-summary-total" style={{ marginRight: "auto" }}>
              Products: <strong>{totals.products.toLocaleString()}</strong>&nbsp;&nbsp; Pallets:{" "}
              <strong>{totals.pallets.toLocaleString()}</strong>
              {totals.zeroed > 0 && (
                <span className="stz-total">
                  &nbsp;&nbsp;·&nbsp;&nbsp;Set to zero: <strong>{totals.zeroed.toLocaleString()}</strong> products,{" "}
                  <strong>{totals.zeroedPallets.toLocaleString()}</strong> pallets out
                </span>
              )}
            </span>
            <button className="toolbar-btn" onClick={() => onClose(false)}>
              Cancel
            </button>
            <button
              className="btn-blue"
              disabled={busy || loading || locationId <= 0}
              onClick={() => void onSave()}
            >
              {busy ? "Saving…" : "Save"}
            </button>
          </>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 8, height: "100%", minHeight: 0 }}>
          <div className="form-field form-field-inline" style={{ flex: "none" }}>
            <label className="form-label">Location *</label>
            <select
              className="form-input"
              style={{ width: 220, flex: "none" }}
              value={locationId}
              disabled={loading}
              onChange={(e) => setLocationId(Number(e.target.value))}
            >
              <option value={0}>— Select —</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
          <div className="toolbar">
            <button className="btn-blue" disabled={loading} onClick={() => setItemModal({ index: null })}>
              Add Item
            </button>
            <label
              className={`stz-tick${zeroOthers ? " on" : ""}`}
              title={locationId <= 0 ? "Select a location first" : undefined}
            >
              <input
                type="checkbox"
                checked={zeroOthers}
                disabled={loading || !stock}
                onChange={(e) => {
                  setZeroOthers(e.target.checked);
                  setKept(new Set());
                }}
              />
              <span>Zero all other products in stock at {locationName}</span>
              {stock && (
                <span className="stz-tick-count">
                  ({totals.unlisted.toLocaleString()} products, {totals.unlistedPallets.toLocaleString()} pallets)
                </span>
              )}
            </label>
            <div className="toolbar-right">
              <span className="toolbar-note">
                {existing
                  ? `Created ${fmtDateTime(existing.dateCreated)}${existing.createdBy ? ` by ${existing.createdBy}` : ""}`
                  : ""}
              </span>
            </div>
          </div>

          {zeroOthers && totals.zeroed > 0 ? (
            <div className="stz-note on">
              <strong>
                {totals.zeroed.toLocaleString()} {totals.zeroed === 1 ? "product" : "products"} not counted{" "}
                {totals.zeroed === 1 ? "has" : "have"} been added at 0.
              </strong>{" "}
              When this take is made current, every pallet of them at {locationName} is marked out of stock. Remove a
              row to leave that product as it is.
            </div>
          ) : (
            stock &&
            totals.unlisted > 0 && (
              <div className="stz-note">
                Only the products listed below are changed. The other{" "}
                <strong>
                  {totals.unlisted.toLocaleString()} {totals.unlisted === 1 ? "product" : "products"}
                </strong>{" "}
                with stock at {locationName} {totals.unlisted === 1 ? "is" : "are"} left exactly as{" "}
                {totals.unlisted === 1 ? "it is" : "they are"}
                {zeroOthers ? "." : ", unless you tick the box above."}
              </div>
            )
          )}

          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(r) => (r.auto ? `z${r.productId}` : items.indexOf(r))}
            rowClass={(r) => (r.auto || r.notCounted ? "stz-row" : undefined)}
            onDoubleClick={editRow}
            emptyText={loading ? "Loading…" : "No items — click Add Item to count a product"}
          />
        </div>
      </Modal>

      {itemModal && (
        <AddStockTakeItemModal
          alreadySelectedProductIds={items
            .filter((_, i) => i !== itemModal.index)
            .map((i) => i.productId)}
          existing={
            itemModal.index != null
              ? items[itemModal.index]
              : itemModal.productId != null
                ? { productId: itemModal.productId, palletCount: 0 }
                : null
          }
          onAdd={applyItem}
          onClose={() => setItemModal(null)}
        />
      )}
    </>
  );
}
