import { useEffect, useState } from "react";
import DataTable, { Column } from "../../components/DataTable";
import { confirmDialog, messageDialog } from "../../components/confirmDialog";
import { fmtDateTime } from "../../format";
import {
  BagEntry,
  BagEntryItem,
  StockTake,
  StockTakeItem,
  deleteBagEntry,
  deleteStockTake,
  getBagEntries,
  getBagEntry,
  getStockTake,
  getStockTakes,
  makeBagTakeCurrent,
} from "../../api/stock";
import StockTakeEditModal from "./StockTakeEditModal";
import MakeCurrentStockModal from "./MakeCurrentStockModal";
import StockTakeReportPanel from "./StockTakeReportPanel";
import NewTransferModal from "./NewTransferModal";
import AddManualStockModal from "./AddManualStockModal";
import BagEntryModal from "./BagEntryModal";
import ToolbarMenu from "../../components/ToolbarMenu";

// One grid for everything entered against stock: pallet stock takes and transfers
// (dbo.StockTake) and bag stock takes and bag deliveries (dbo.BagStockEntry). The two
// number separately, so bag entries show as B1, B2…
type Row =
  | { kind: "pallet"; key: string; date: string; take: StockTake }
  | { kind: "bag"; key: string; date: string; entry: BagEntry };

// Stock Takes — one row per take (counts entered per product, no pallet identity),
// master/detail like Completed Orders: selecting a take shows its items on the right.
// New/Edit open a draft editor; nothing is stored until it's saved there.
export default function StockTakesPanel() {
  const [rows, setRows] = useState<Row[]>([]);
  const [selected, setSelected] = useState<Row | null>(null);
  const [items, setItems] = useState<StockTakeItem[]>([]);
  const [bagItems, setBagItems] = useState<BagEntryItem[]>([]);
  const [loading, setLoading] = useState(false);
  // null = closed; { existing: null } = new take; { existing: row } = edit.
  const [editModal, setEditModal] = useState<{ existing: StockTake | null } | null>(null);
  const [bagModal, setBagModal] = useState<{ mode: "take" | "received"; existing: BagEntry | null } | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      const [takes, bagEntries] = await Promise.all([getStockTakes(), getBagEntries()]);
      const merged: Row[] = [
        ...takes.map((t): Row => ({ kind: "pallet", key: `p${t.id}`, date: t.dateCreated, take: t })),
        ...bagEntries.map((e): Row => ({ kind: "bag", key: `b${e.id}`, date: e.dateCreated, entry: e })),
      ].sort((a, b) => b.date.localeCompare(a.date));
      setRows(merged);
      setSelected(null);
      setItems([]);
      setBagItems([]);
    } catch (err) {
      setRows([]);
      void messageDialog("Failed to load stock takes.\n" + (err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function selectRow(row: Row) {
    setSelected(row);
    setItems([]);
    setBagItems([]);
    try {
      if (row.kind === "pallet") setItems((await getStockTake(row.take.id)).items);
      else setBagItems((await getBagEntry(row.entry.id)).items);
    } catch (err) {
      void messageDialog("Failed to load items.\n" + (err as Error).message);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  // The take being applied via the Make Current Stock dialog (summary → confirm → spinner).
  const [makeCurrentTake, setMakeCurrentTake] = useState<StockTake | null>(null);

  const selTake = selected?.kind === "pallet" ? selected.take : null;
  const selBag = selected?.kind === "bag" ? selected.entry : null;
  const showReport = selTake != null && !selTake.isTransfer && selTake.dateMadeCurrentStock != null;
  const openBagTake = selBag != null && selBag.entryType === "Take" && selBag.dateApplied == null;

  const canEdit = selTake ? !selTake.isTransfer && selTake.dateMadeCurrentStock == null : openBagTake;
  // A made-current take (pallet or bag) stays; a bag delivery entered wrongly can go.
  const canDelete = selTake
    ? selTake.dateMadeCurrentStock == null
    : selBag != null && (selBag.entryType === "Received" || selBag.dateApplied == null);
  const canMakeCurrent = selTake ? !selTake.isTransfer && selTake.dateMadeCurrentStock == null : openBagTake;

  function editSelected() {
    if (selTake) setEditModal({ existing: selTake });
    else if (selBag && openBagTake) setBagModal({ mode: "take", existing: selBag });
  }

  async function makeCurrent() {
    if (selTake) {
      if (!selTake.locationId) {
        void messageDialog("Set a location on this stock take first (Edit).");
        return;
      }
      setMakeCurrentTake(selTake);
      return;
    }
    if (!selBag || !openBagTake) return;
    const ok = await confirmDialog(
      `Make Bag Take B${selBag.id} current?\n\nThe ${selBag.productCount.toLocaleString()} counted products are set to their counted bag figures. Products not on this take, and all pallet counts, are left as they are.`,
    );
    if (!ok) return;
    try {
      await makeBagTakeCurrent(selBag.id);
      await refresh();
    } catch (err) {
      void messageDialog("Failed to make the bag take current.\n" + (err as Error).message);
    }
  }

  async function removeSelected() {
    if (!selected) return;
    const label = selTake
      ? `Stock Take #${selTake.id}`
      : selBag!.entryType === "Take"
        ? `Bag Take B${selBag!.id}`
        : `Bags Received B${selBag!.id} (its ${selBag!.bagCount.toLocaleString()} bags come back off the count)`;
    if (!(await confirmDialog(`Delete ${label}?`))) return;
    try {
      if (selTake) await deleteStockTake(selTake.id);
      else await deleteBagEntry(selBag!.id);
      await refresh();
    } catch (err) {
      void messageDialog("Failed to delete.\n" + (err as Error).message);
    }
  }

  const dash = <span className="muted">—</span>;

  const columns: Column<Row>[] = [
    // Best-fit fixed columns; the flexible Created By column absorbs the slack and
    // truncates with an ellipsis, so the grid never scrolls horizontally.
    { key: "id", header: "ID", fit: true, render: (r) => (r.kind === "pallet" ? r.take.id : `B${r.entry.id}`) },
    {
      key: "type",
      header: "Type",
      fit: true,
      render: (r) =>
        r.kind === "bag" ? (
          r.entry.entryType === "Take" ? (
            <span className="row-badge row-badge-bagtake">Bag Take</span>
          ) : (
            <span className="row-badge row-badge-bagsin">Bags In</span>
          )
        ) : r.take.isTransfer ? (
          <span className="row-badge row-badge-transfer">Transfer</span>
        ) : (
          <span className="row-badge row-badge-take">Stock Take</span>
        ),
    },
    { key: "dateCreated", header: "Date", fit: true, render: (r) => fmtDateTime(r.date) },
    {
      key: "locationName",
      header: "Location",
      fit: true,
      // Transfers show the movement; takes just their location; bags have none.
      render: (r) =>
        r.kind === "bag"
          ? dash
          : r.take.isTransfer
            ? `${r.take.fromLocationName ?? "?"} → ${r.take.locationName ?? "?"}`
            : r.take.locationName,
    },
    { key: "createdBy", header: "Created By", render: (r) => (r.kind === "pallet" ? r.take.createdBy : r.entry.createdBy) },
    {
      key: "productCount",
      header: "Products",
      fit: true,
      align: "right",
      render: (r) => (r.kind === "pallet" ? r.take.productCount : r.entry.productCount).toLocaleString(),
    },
    {
      key: "palletCount",
      header: "Pallets",
      fit: true,
      align: "right",
      render: (r) => (r.kind === "pallet" ? r.take.palletCount.toLocaleString() : dash),
    },
    {
      key: "bagCount",
      header: "Bags",
      fit: true,
      align: "right",
      render: (r) =>
        r.kind === "pallet"
          ? dash
          : (r.entry.entryType === "Received" ? "+" : "") + r.entry.bagCount.toLocaleString(),
    },
    {
      key: "status",
      header: "Status",
      fit: true,
      render: (r) =>
        r.kind === "bag"
          ? r.entry.entryType === "Received"
            ? "Received"
            : r.entry.dateApplied
              ? `Made Current ${fmtDateTime(r.entry.dateApplied)}`
              : "Open"
          : r.take.isTransfer
            ? "Transferred"
            : r.take.dateMadeCurrentStock
              ? `Made Current ${fmtDateTime(r.take.dateMadeCurrentStock)}`
              : r.take.dateCompleted
                ? "Completed"
                : "Open",
    },
  ];

  // Best-fit columns hugging the left; the empty trailing column soaks up the
  // spare width so the data doesn't get pushed to the panel's right edge.
  const itemColumns: Column<StockTakeItem>[] = [
    { key: "description", header: "Product", fit: true, render: (r) => r.description ?? `#${r.productId}` },
    { key: "size", header: "Size", fit: true, align: "right", render: (r) => r.size },
    { key: "upp", header: "UPP", fit: true, align: "right", render: (r) => r.upp },
    { key: "palletCount", header: "Pallet Count", fit: true, align: "right", render: (r) => r.palletCount.toLocaleString() },
    { key: "_fill", header: "", render: () => null },
  ];

  // Bag take items: what the system held against what was counted. On an open take the
  // system figure is live; once made current it is the figure the take replaced.
  const isBagTake = selBag?.entryType === "Take";
  const bagDiff = (r: BagEntryItem) => r.quantity - (r.systemQuantity ?? 0);
  const bagItemColumns: Column<BagEntryItem>[] = [
    { key: "description", header: "Product", fit: true, render: (r) => r.description ?? `#${r.productId}` },
    { key: "size", header: "Size", fit: true, align: "right", render: (r) => r.size },
    { key: "upp", header: "UPP", fit: true, align: "right", render: (r) => r.upp },
    ...(isBagTake
      ? ([
          {
            key: "systemQuantity",
            header: "System Bags",
            fit: true,
            align: "right",
            render: (r) => (r.systemQuantity ?? 0).toLocaleString(),
          },
        ] as Column<BagEntryItem>[])
      : []),
    {
      key: "quantity",
      header: isBagTake ? "Counted Bags" : "Bags Received",
      fit: true,
      align: "right",
      render: (r) => <strong>{r.quantity.toLocaleString()}</strong>,
    },
    ...(isBagTake
      ? ([
          {
            key: "diff",
            header: "Difference",
            fit: true,
            align: "right",
            render: (r) => {
              const d = bagDiff(r);
              return (
                <strong style={{ color: d === 0 ? undefined : d > 0 ? "#0b63c4" : "#b45309" }}>
                  {d > 0 ? `+${d.toLocaleString()}` : d < 0 ? `−${(-d).toLocaleString()}` : "0"}
                </strong>
              );
            },
          },
        ] as Column<BagEntryItem>[])
      : []),
    { key: "_fill", header: "", render: () => null },
  ];

  return (
    <div className="po-open-layout production-page" style={{ flex: 1, minHeight: 0 }}>
      {/* Fixed-width list; the items panel (shown once a take is selected) takes the rest. */}
      <div className="po-main" style={{ flex: "none", width: 880 }}>
        <div className="toolbar">
          {/* Everything that can be created sits in two menus, one per unit, so the toolbar
              stays on one row. */}
          <ToolbarMenu
            label="Pallets"
            items={[
              { label: "New Stock Take", hint: "Count what is at a yard", onClick: () => setEditModal({ existing: null }) },
              { label: "New Transfer", hint: "Move pallets between yards", onClick: () => setTransferOpen(true) },
              { label: "Add Manual Stock", hint: "Add pallets without a count", onClick: () => setManualOpen(true) },
            ]}
          />
          <ToolbarMenu
            label="Bags"
            items={[
              { label: "New Stock Take", hint: "Count the empty bags", onClick: () => setBagModal({ mode: "take", existing: null }) },
              { label: "Bags Received", hint: "Book in a delivery of bags", onClick: () => setBagModal({ mode: "received", existing: null }) },
            ]}
          />
          <span className="toolbar-sep" aria-hidden="true" />
          <button className="toolbar-btn" disabled={!canEdit} onClick={editSelected}>
            Edit
          </button>
          <button className="toolbar-btn toolbar-btn-danger" disabled={!canDelete} onClick={() => void removeSelected()}>
            Delete
          </button>
          {loading && <span className="toolbar-note">Loading…</span>}
          <div className="toolbar-right">
            <button
              className="toolbar-btn toolbar-btn-icon"
              title="Refresh"
              aria-label="Refresh"
              onClick={() => void refresh()}
              disabled={loading}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <path d="M21 3v6h-6" />
              </svg>
            </button>
            <button
              className="btn-lavender"
              disabled={!canMakeCurrent}
              title={
                selected && !canMakeCurrent
                  ? "Only an open stock take or bag take can be made current"
                  : undefined
              }
              onClick={() => void makeCurrent()}
            >
              Make Current Stock
            </button>
          </div>
        </div>

        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(r) => r.key}
          selectedKey={selected?.key ?? null}
          onSelect={(r) => void selectRow(r)}
          onDoubleClick={(r) => {
            if (r.kind === "pallet") setEditModal({ existing: r.take });
            else if (r.entry.entryType === "Take" && r.entry.dateApplied == null)
              setBagModal({ mode: "take", existing: r.entry });
          }}
          emptyText={loading ? "Loading…" : "No stock takes yet"}
        />
      </div>

      {/* A made-current take shows its variance report; an open take or a transfer its items. */}
      {selTake && showReport && <StockTakeReportPanel take={selTake} />}

      {selTake && !showReport && (
        <div className="po-side stock-take-items" style={{ width: "auto", flex: 1, minWidth: 0 }}>
          <h3 className="po-side-title">
            {`Stock Take #${selTake.id} Items (${items.length.toLocaleString()} products, ${items
              .reduce((s, i) => s + i.palletCount, 0)
              .toLocaleString()} pallets)`}
          </h3>
          <DataTable columns={itemColumns} rows={items} rowKey={(r) => r.id} emptyText="No items" />
        </div>
      )}

      {selBag && (
        <div className="po-side stock-take-items" style={{ width: "auto", flex: 1, minWidth: 0 }}>
          <h3 className="po-side-title">
            {isBagTake
              ? `Bag Take B${selBag.id} Items (${bagItems.length.toLocaleString()} products counted)`
              : `Bags Received B${selBag.id} (${bagItems.length.toLocaleString()} products, ${bagItems
                  .reduce((s, i) => s + i.quantity, 0)
                  .toLocaleString()} bags)`}
          </h3>
          <DataTable columns={bagItemColumns} rows={bagItems} rowKey={(r) => r.id} emptyText="No items" />
          {openBagTake && (
            <div className="muted" style={{ flex: "none", fontSize: 11, padding: "4px 2px" }}>
              This take is open, so nothing has changed yet. Make Current Stock sets each counted product to its
              counted figure.
            </div>
          )}
        </div>
      )}

      {editModal && (
        <StockTakeEditModal
          existing={editModal.existing}
          onClose={(saved) => {
            setEditModal(null);
            if (saved) void refresh();
          }}
        />
      )}

      {bagModal && (
        <BagEntryModal
          mode={bagModal.mode}
          existing={bagModal.existing}
          onClose={(saved) => {
            setBagModal(null);
            if (saved) void refresh();
          }}
        />
      )}

      {makeCurrentTake && (
        <MakeCurrentStockModal
          take={makeCurrentTake}
          onClose={(applied) => {
            setMakeCurrentTake(null);
            if (applied) void refresh();
          }}
        />
      )}

      {transferOpen && (
        <NewTransferModal
          onClose={(saved) => {
            setTransferOpen(false);
            if (saved) void refresh();
          }}
        />
      )}

      {manualOpen && (
        <AddManualStockModal
          onClose={(saved) => {
            setManualOpen(false);
            if (saved) void refresh();
          }}
        />
      )}
    </div>
  );
}
