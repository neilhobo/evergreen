import { priceUnitsPer } from "../../api/products";
import ToolbarDate from "../../components/ToolbarDate";
import { MouseEvent, useEffect, useMemo, useState } from "react";
import styles from "../../widgets/DetailPanel.module.css";
import { Field } from "../../widgets/DetailPanel";
import DataTable, { Column } from "../../components/DataTable";
import Highlight from "../../components/Highlight";
import { confirmDialog, messageDialog } from "../../components/confirmDialog";
import {
  DispatchOrder,
  DispatchOrderItem,
  OrderEditDetail,
  getCompletedOrders,
  getOrderItems,
  getOrderEditItems,
  deleteOrder,
} from "../../api/dispatch";
import { fmtDateTime, fmtDelivery, fmtQty, todayInput } from "../../format";
import { AdminUserDto } from "../../types";
import DeliveryNoteModal from "./DeliveryNoteModal";
import DispatchOrderEditModal from "../dispatch/DispatchOrderEditModal";
import SageExportModal from "../sage-link/SageExportModal";
import { SageExportJob, getSageExportProgress } from "../../api/sage";
import { useFeature } from "../../features";
import { FEATURE } from "../../api/features";

interface Props {
  user: AdminUserDto;
  // "View Order" hands the order UP rather than opening the detail panel here: the panel flies in
  // over the whole content card, page header and tabs included, and this page is only the body of
  // that card. DispatchPage owns the card, so DispatchPage owns the panel.
  onViewOrder: (order: DispatchOrder) => void;
  // My Orders > Completed: only the signed-in rep's orders, and read-only (no Edit / Delete).
  mine?: boolean;
}

// Whether the Selected Order column is folded away, remembered per signed-in user in this
// browser's storage (so two people sharing a PC each keep their own choice). The storage may be
// unreadable (a locked-down profile) — the column then simply opens.
const sideCollapsedKey = (userId: number) => `completedOrders.sideCollapsed.${userId}`;

function readSideCollapsed(userId: number): boolean {
  try {
    return localStorage.getItem(sideCollapsedKey(userId)) === "1";
  } catch {
    return false;
  }
}

function writeSideCollapsed(userId: number, collapsed: boolean) {
  try {
    localStorage.setItem(sideCollapsedKey(userId), collapsed ? "1" : "0");
  } catch {
    // The choice just will not survive the session.
  }
}

// Completed (dispatched) orders master/detail — mirrors the WPF CompletedOrderListView (read-only).
export default function CompletedOrdersPage({ user, onViewOrder, mine = false }: Props) {
  const [sideCollapsed, setSideCollapsed] = useState(() => readSideCollapsed(user.id));
  function toggleSide() {
    const next = !sideCollapsed;
    setSideCollapsed(next);
    writeSideCollapsed(user.id, next);
  }
  const [rows, setRows] = useState<DispatchOrder[]>([]);
  const [selected, setSelected] = useState<DispatchOrder | null>(null);
  const [items, setItems] = useState<DispatchOrderItem[]>([]);
  // Comments etc. for the selected order's header block (not carried on the grid row).
  const [detail, setDetail] = useState<OrderEditDetail | null>(null);
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState(todayInput(-30));
  const [to, setTo] = useState(todayInput());
  const [loading, setLoading] = useState(false);
  const [noteOrderId, setNoteOrderId] = useState<number | null>(null);
  const [editing, setEditing] = useState<DispatchOrder | null>(null);
  // Multi-selection for delete: shift-click extends from the last plain click,
  // ctrl-click toggles a row. A plain click clears it back to one row.
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [anchorId, setAnchorId] = useState<number | null>(null);
  // Export to Sage (staged: Super Admin > Staging) — the orders handed to the pre-test dialog.
  // Acts on the same rows as Delete: the Ctrl/Shift-picked ones, else the highlighted one.
  const sageExportOn = useFeature(FEATURE.sageExport);
  const [exportIds, setExportIds] = useState<number[] | null>(null);
  // In grid order, so the dialog lists them as the grid does.
  const actionIds =
    checked.size > 0 ? rows.filter((r) => checked.has(r.id)).map((r) => r.id) : selected ? [selected.id] : [];

  // Each listed order's newest Sage export job, for the Sage column: the icon shows once the
  // order is in Sage. Only fetched while Export to Sage is switched on; a failure just leaves
  // the column empty (it is an indicator, not worth a dialog).
  const [sageJobs, setSageJobs] = useState<Record<number, SageExportJob>>({});
  const showSage = sageExportOn && !mine;
  async function loadSageJobs(ids: number[]) {
    if (!showSage) return;
    try {
      const found: Record<number, SageExportJob> = {};
      // In slices: a long date range can list more orders than one query should carry.
      for (let i = 0; i < ids.length; i += 500)
        for (const j of await getSageExportProgress(ids.slice(i, i + 500))) found[j.dispatchOrderId] = j;
      setSageJobs(found);
    } catch {
      setSageJobs({});
    }
  }
  // The staging switch arrives after the first load of the grid.
  useEffect(() => {
    if (showSage) void loadSageJobs(rows.map((r) => r.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showSage]);

  // The selected order's export, for the Sage Export section. While it is still on its way the
  // section follows it by itself, so the office sees it land (or fail) without pressing Refresh.
  const selectedJob = selected ? sageJobs[selected.id] : undefined;
  const selectedJobPending = selectedJob?.status === "Queued" || selectedJob?.status === "Exporting";
  const selectedId = selected?.id;
  useEffect(() => {
    if (!showSage || !selectedJobPending || selectedId == null) return;
    const timer = window.setInterval(async () => {
      try {
        const [j] = await getSageExportProgress([selectedId]);
        if (j) setSageJobs((prev) => ({ ...prev, [j.dispatchOrderId]: j }));
      } catch {
        /* the next tick tries again */
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [showSage, selectedJobPending, selectedId]);

  async function refresh() {
    setLoading(true);
    try {
      const loaded = await getCompletedOrders(from, to, mine);
      setRows(loaded);
      void loadSageJobs(loaded.map((r) => r.id));
      setSelected(null);
      setItems([]);
      setDetail(null);
      setChecked(new Set());
    } catch (err) {
      void messageDialog("Failed to load completed orders.\n" + (err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function selectOrder(order: DispatchOrder) {
    setSelected(order);
    setDetail(null);
    try {
      const [its, det] = await Promise.all([getOrderItems(order.id), getOrderEditItems(order.id)]);
      setItems(its);
      setDetail(det);
    } catch (err) {
      setItems([]);
      void messageDialog("Failed to load order items.\n" + (err as Error).message);
    }
  }

  function handleSelect(order: DispatchOrder, e?: MouseEvent) {
    if (e?.shiftKey && anchorId != null) {
      const a = filtered.findIndex((r) => r.id === anchorId);
      const b = filtered.findIndex((r) => r.id === order.id);
      if (a !== -1 && b !== -1) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        setChecked(new Set(filtered.slice(lo, hi + 1).map((r) => r.id)));
      }
    } else if (e?.ctrlKey) {
      setChecked((prev) => {
        const next = new Set(prev);
        if (next.has(order.id)) next.delete(order.id);
        else next.add(order.id);
        return next;
      });
      setAnchorId(order.id);
    } else {
      setChecked(new Set());
      setAnchorId(order.id);
    }
    void selectOrder(order);
  }

  // Soft delete (the API stamps DateDeleted) — the orders drop out of the grids
  // but stay in the database. Deletes the ticked rows; with none ticked, the
  // highlighted row.
  async function onDelete() {
    const ids = checked.size > 0 ? [...checked] : selected ? [selected.id] : [];
    if (ids.length === 0) return;
    const label =
      ids.length === 1
        ? `order ${rows.find((r) => r.id === ids[0])?.orderNo ?? ids[0]}`
        : `${ids.length} orders`;
    if (!(await confirmDialog(`Delete ${label}?`))) return;
    try {
      for (const id of ids) await deleteOrder(id);
      await refresh();
    } catch (err) {
      void messageDialog("Failed to delete.\n" + (err as Error).message);
      await refresh();
    }
  }

  const term = search.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!term) return rows;
    return rows.filter((r) =>
      [String(r.orderNo), r.customerName, r.haulierName, r.poNumber].some((v) =>
        v?.toLowerCase().includes(term),
      ),
    );
  }, [rows, term]);

  const columns: Column<DispatchOrder>[] = [
    { key: "orderNo", header: "Order No", width: 80, render: (r) => r.orderNo },
    { key: "dateDispatched", header: "Dispatched", width: 130, render: (r) => fmtDateTime(r.dateDispatched) },
    { key: "customerName", header: "Customer", render: (r) => <Highlight text={r.customerName} term={term} /> },
    { key: "haulierName", header: "Haulier", render: (r) => <Highlight text={r.haulierName} term={term} /> },
    { key: "vehicleReg", header: "Vehicle", width: 90, render: (r) => r.vehicleReg },
    { key: "pickedQuantity", header: "Picked", width: 80, align: "right", render: (r) => fmtQty(r.pickedQuantity) },
    // In Sage? A green tick once the order has been exported; a clock while it is on its
    // way, a red mark when the export failed. Hover says which Sage order and which company.
    ...(showSage
      ? [
          {
            key: "sage",
            header: "Sage",
            width: 56,
            align: "center",
            render: (r: DispatchOrder) => {
              const j = sageJobs[r.id];
              if (!j) return null;
              const where = j.target === "Live" ? "Sage" : "the Sage TEST company";
              if (j.status === "Failed")
                return (
                  <span className="co-sage-failed" title={`Export to ${where} failed: ${j.lastError ?? "no reason given"}`}>
                    !
                  </span>
                );
              const done = j.status === "Done";
              const title = done
                ? `In ${where} as sales order ${j.sageOrderNo}${j.completedUtc ? `, exported ${fmtDateTime(j.completedUtc)}` : ""}`
                : `On its way to ${where} (${j.status.toLowerCase()})`;
              return (
                <span className="co-sage-cell" title={title}>
                  {/* In Sage: a green tick. Still queued or posting: a clock on its own. */}
                  {done ? (
                    <svg className="co-sage-tick" viewBox="0 0 16 16" role="img" aria-label="In Sage">
                      <path d="M3 8.5 L6.5 12 L13 4.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : (
                    <svg className="co-sage-clock" viewBox="0 0 16 16" role="img" aria-label="On its way to Sage">
                      <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
                      <path d="M8 4.5 V8 L10.5 9.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </span>
              );
            },
          } as Column<DispatchOrder>,
        ]
      : []),
    {
      key: "deliveryNote",
      header: "",
      width: 100,
      render: (r) => (
        <button
          className="link-btn"
          onClick={(e) => {
            e.stopPropagation();
            setNoteOrderId(r.id);
          }}
        >
          Delivery Note
        </button>
      ),
    },
    {
      key: "viewOrder",
      header: "",
      width: 80,
      render: (r) => (
        <button
          className="link-btn"
          onClick={(e) => {
            e.stopPropagation();
            onViewOrder(r);
          }}
        >
          View Order
        </button>
      ),
    },
  ];

  // Same columns as the View Order items grid.
  const priceByProduct = useMemo(() => {
    const map: Record<number, number | null> = {};
    detail?.items.forEach((i) => (map[i.productId] = i.price));
    return map;
  }, [detail]);

  const itemColumns: Column<DispatchOrderItem>[] = [
    { key: "productDescription", header: "Product", render: (r) => r.productDescription },
    { key: "size", header: "Size", width: 45, align: "right", render: (r) => r.size },
    {
      key: "quantity",
      header: "Order Quantity",
      width: 95,
      align: "right",
      // A short/over pick flags the ordered quantity red too, matching the Picked cell.
      render: (r) =>
        (r.pickedQuantity ?? 0) !== (r.quantity ?? 0) ? (
          <span style={{ color: "#dc2626", fontWeight: 600 }}>{r.quantity}</span>
        ) : (
          r.quantity
        ),
    },
    {
      key: "pickedQuantity",
      header: "Picked",
      width: 55,
      align: "right",
      // Short-picked (or over-picked) lines flag in red.
      render: (r) =>
        (r.pickedQuantity ?? 0) !== (r.quantity ?? 0) ? (
          <span style={{ color: "#dc2626", fontWeight: 600 }}>{r.pickedQuantity ?? 0}</span>
        ) : (
          r.pickedQuantity
        ),
    },
    {
      key: "price",
      header: "Price",
      width: 55,
      align: "right",
      render: (r) => {
        const p = priceByProduct[r.productId];
        return p != null ? p.toFixed(2) : "";
      },
    },
    {
      key: "total",
      header: "Total",
      width: 65,
      align: "right",
      // Price is per unit with quantity in pallets (scaled by UPP), or per m³ for a cubic meter product.
      render: (r) => {
        const p = priceByProduct[r.productId];
        return r.quantity != null && p != null ? (r.quantity * priceUnitsPer(r.soldBy, r.upp) * p).toFixed(2) : "";
      },
    },
  ];

  return (
    <div className="po-page completed-orders">
      <div className="po-open-layout">
        <div className="po-main">
          <div className="toolbar">
            <input
              className="form-input toolbar-search"
              placeholder="Search orders…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <ToolbarDate label="From" value={from} onChange={setFrom} />
            <ToolbarDate label="To" value={to} onChange={setTo} />
            {loading && <span className="toolbar-note">Loading…</span>}
            <div className="toolbar-right">
              {checked.size > 0 && <span className="toolbar-note">{checked.size} selected</span>}
              {!mine && sageExportOn && (
                <button
                  className="toolbar-btn btn-sage"
                  disabled={actionIds.length === 0}
                  title={
                    actionIds.length === 0
                      ? "Select an order first (Ctrl/Shift+click for several)"
                      : "Check these orders against Sage, then post them as sales orders"
                  }
                  onClick={() => setExportIds(actionIds)}
                >
                  <img src="images/sage-96.svg" alt="" />
                  {actionIds.length > 1 ? `Export to Sage (${actionIds.length})` : "Export to Sage"}
                </button>
              )}
              {!mine && (
                <>
                  <button
                    className="toolbar-btn"
                    disabled={!selected}
                    title={selected ? undefined : "Select an order first"}
                    onClick={() => selected && setEditing(selected)}
                  >
                    Edit
                  </button>
                  <button
                    className="toolbar-btn"
                    disabled={checked.size === 0 && !selected}
                    onClick={() => void onDelete()}
                  >
                    {checked.size > 1 ? `Delete (${checked.size})` : "Delete"}
                  </button>
                </>
              )}
              <button className="toolbar-btn" onClick={() => void refresh()} disabled={loading}>
                Refresh
              </button>
            </div>
          </div>

          <DataTable
            columns={columns}
            rows={filtered}
            rowKey={(r) => r.id}
            selectedKey={selected?.id ?? null}
            onSelect={handleSelect}
            onDoubleClick={(r) => onViewOrder(r)}
            rowClass={(r) => (checked.has(r.id) ? "selected" : undefined)}
            emptyText={loading ? "Loading…" : "No orders"}
          />
        </div>
        {/* Folded away: a narrow rail that only carries the button to bring the column back, so
            the orders grid takes the width. */}
        {sideCollapsed ? (
          <div className="po-side co-side-collapsed">
            <button
              type="button"
              className="co-side-toggle"
              title="Show the selected order"
              aria-label="Show the selected order"
              aria-expanded={false}
              onClick={toggleSide}
            >
              «
            </button>
            <span className="co-side-rail-label">
              {selected ? `Order ${selected.orderNo}` : "Selected Order"}
            </span>
          </div>
        ) : (
        /* +200px over the default 360 — narrows the orders column by the same amount. */
        <div className="po-side" style={{ width: 560 }}>
          <h3 className="po-side-title">
            {selected ? `Order ${selected.orderNo}` : "Selected Order"}
            <span style={{ flex: 1 }} />
            <button
              type="button"
              className="co-side-toggle"
              title="Hide the selected order"
              aria-label="Hide the selected order"
              aria-expanded
              onClick={toggleSide}
            >
              »
            </button>
          </h3>
          {/* The order's header, laid out as the Order Details page lays out its left panel — the
              same section titles and label/value rows — so the two read alike. */}
          {selected && showSage && <SageExportSection job={selectedJob} />}
          {selected && (
            <div className="co-detail">
              <section className={styles.section}>
                <h3 className={styles.sectionTitle}>Order Details</h3>
                <Field label="Customer" value={selected.customerName} />
                <Field
                  label="Address"
                  value={<span className={styles.prose}>{selected.addressFull}</span>}
                />
                <Field label="PO Number" value={selected.poNumber} />
                <Field label="Haulier" value={selected.haulierName} />
                <Field label="Vehicle Reg" value={selected.vehicleReg} />
                <Field label="Trailer No" value={selected.trailerNo} />
                <Field
                  label="Delivery"
                  value={fmtDelivery(selected.deliveryDate, selected.deliveryIsWeek, true)}
                />
                <Field label="Dispatched" value={fmtDateTime(selected.dateDispatched)} />
              </section>
              <section className={styles.section}>
                <h3 className={styles.sectionTitle}>Comments</h3>
                <Field
                  label="Delivery Note"
                  value={detail ? <span className={styles.prose}>{detail.comments}</span> : "…"}
                />
                <Field
                  label="Picking"
                  value={
                    detail ? <span className={styles.prose}>{detail.pickingComments}</span> : "…"
                  }
                />
                <Field
                  label="Rep"
                  value={detail ? <span className={styles.prose}>{detail.repComments}</span> : "…"}
                />
              </section>
            </div>
          )}
          <DataTable
            columns={itemColumns}
            rows={items}
            rowKey={(r) => r.id}
            emptyText={selected ? "No items" : "Select an order"}
          />
        </div>
        )}
      </div>

      {noteOrderId != null && (
        <DeliveryNoteModal orderId={noteOrderId} onClose={() => setNoteOrderId(null)} />
      )}

      {exportIds && <SageExportModal
          orderIds={exportIds}
          onClose={(exported) => {
            setExportIds(null);
            if (exported) void loadSageJobs(rows.map((r) => r.id));
          }}
        />}

      {editing && (
        <DispatchOrderEditModal
          existing={editing}
          onClose={(saved) => {
            setEditing(null);
            if (saved) void refresh();
          }}
        />
      )}
    </div>
  );
}

/** How long ago a UTC stamp was, in words short enough for a label row. */
function ago(utc: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(utc).getTime()) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ${mins % 60} min ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

/** The selected order's Sage export: where it stands, and for one still waiting or one that
 *  failed, the detail the office needs to know what happens next. */
function SageExportSection({ job }: { job: SageExportJob | undefined }) {
  const where = job ? (job.target === "Live" ? "Sage" : "Sage TEST company") : "";
  const state = !job
    ? { cls: "none", text: "Not exported" }
    : job.status === "Done"
      ? { cls: "done", text: "Exported" }
      : job.status === "Failed"
        ? { cls: "failed", text: "Failed" }
        : job.status === "Exporting"
          ? { cls: "pending", text: "Exporting now" }
          : { cls: "pending", text: job.attempts > 0 ? "Waiting to retry" : "Waiting for Sage" };
  return (
    <section className={`co-sage-panel co-sage-panel-${state.cls}`}>
      <h3 className="co-sage-panel-head">
        <img src="images/sage-96.svg" alt="" />
        <span>Sage Export</span>
        <span className={`co-sage-status co-sage-status-${state.cls}`}>{state.text}</span>
      </h3>
      <div className={`${styles.section} co-sage-panel-body`}>
      {!job && (
        <Field label="" value={<span className="co-sage-hint">This order has not been sent to Sage.</span>} />
      )}
      {job && (
        <>
          <Field label="Company" value={where} />
          {job.status === "Done" && (
            <>
              <Field label="Sage Order" value={job.sageOrderNo != null ? String(job.sageOrderNo) : ""} />
              <Field label="Exported" value={job.completedUtc ? fmtDateTime(job.completedUtc) : ""} />
            </>
          )}
          {job.status !== "Done" && (
            <>
              <Field label="Requested" value={`${fmtDateTime(job.createdUtc)} (${ago(job.createdUtc)})`} />
              {job.status === "Exporting" && job.startedUtc && (
                <Field
                  label="Started"
                  value={`${fmtDateTime(job.startedUtc)}${job.claimedBy ? ` on ${job.claimedBy}` : ""}`}
                />
              )}
              {job.status === "Failed" && job.completedUtc && (
                <Field label="Failed" value={fmtDateTime(job.completedUtc)} />
              )}
              <Field label="Attempts" value={String(job.attempts)} />
            </>
          )}
          <Field label="By" value={job.requestedBy || "Automatic"} />
          {job.status === "Queued" && job.attempts === 0 && (
            <Field
              label=""
              value={
                <span className="co-sage-hint">
                  In the queue. Exports wait while the Sage sync is running, so this can take a few minutes.
                </span>
              }
            />
          )}
          {job.status !== "Done" && job.lastError && (
            <Field
              label={job.status === "Failed" ? "Reason" : "Last error"}
              value={<span className={`${styles.prose} co-sage-error`}>{job.lastError}</span>}
            />
          )}
          {job.status === "Failed" && (
            <Field
              label=""
              value={<span className="co-sage-hint">Nothing was written to Sage. Use Export to Sage to try again.</span>}
            />
          )}
        </>
      )}
      </div>
    </section>
  );
}
