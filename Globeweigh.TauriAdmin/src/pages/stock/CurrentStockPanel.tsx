import ToolbarDate from "../../components/ToolbarDate";
import { useEffect, useMemo, useState } from "react";
import DataTable, { Column } from "../../components/DataTable";
import Highlight from "../../components/Highlight";
import { messageDialog } from "../../components/confirmDialog";
import {
  BagSummaryItem,
  StockLocationCounts,
  StockMovement,
  StockSummaryItem,
  getBagHistory,
  getBagSummary,
  getStockHistory,
  getStockLocationCounts,
  getStockSummary,
} from "../../api/stock";
import { fmtDateTime, todayInput } from "../../format";
import BagNoteModal from "./BagNoteModal";
import Modal from "../../components/Modal";
import "../../styles/LedgerGrid.css"; // the Pallets | Bags segmented switch (lg-seg)

type StockView = "pallets" | "bags";

// Bags view: a product whose bags on hand make fewer pallets than this is shown amber.
const LOW_PALLETS_WORTH = 40;

// Current Stock — per-product pallet counts over the in-stock pallets of the CodicoPallet
// master list. Pallets go in/out of stock via "Make Current Stock" on a stock take.
// The location list on the left filters the view and is a breakdown of "All": the
// satellite yards show their counted stock (latest made-current take, plus transfers and
// manual corrections since), and Main Yard shows the rest of the in-stock pallets — so
// production and dispatch land there without waiting on the next stock take.
//
// The Pallets | Bags switch turns the same screen to the EMPTY bag count per finished
// product (see api/stock.ts): production uses bags up, deliveries and bag takes are
// entered on the Stock Takes tab. Bags are one figure per product, never per yard.
export default function CurrentStockPanel() {
  const [view, setView] = useState<StockView>("pallets");
  const bags = view === "bags";
  const [rows, setRows] = useState<StockSummaryItem[]>([]);
  const [bagRows, setBagRows] = useState<BagSummaryItem[]>([]);
  const [counts, setCounts] = useState<StockLocationCounts | null>(null);
  const [locationId, setLocationId] = useState(0); // 0 = All
  const [search, setSearch] = useState("");
  // WPF-style auto-filter row under the grid headers, one box per column.
  const [codeFilter, setCodeFilter] = useState("");
  const [productFilter, setProductFilter] = useState("");
  const [sizeFilter, setSizeFilter] = useState("");
  const [uppFilter, setUppFilter] = useState("");
  const [loading, setLoading] = useState(false);

  const [history, setHistory] = useState<StockMovement[]>([]);
  // History date range — the 7D preset by default (last 7 days including today).
  const [histFrom, setHistFrom] = useState(todayInput(-6));
  const [histTo, setHistTo] = useState(todayInput());
  // Click a product in the stock grid to filter the history to it (click again to clear).
  const [historyProduct, setHistoryProduct] = useState<{ productId: number; label: string } | null>(null);
  // Pallet history is filtered to the product by the API (the feed is capped, so a
  // filter over the capped list would lose the product's older movements).
  const histProductId = historyProduct?.productId;
  const [noteOpen, setNoteOpen] = useState(false); // Bags view: the Add Note dialog
  const [viewNote, setViewNote] = useState<StockMovement | null>(null); // the note being read

  // Live feed: silently re-poll the movement list every 10s while the tab is open.
  useEffect(() => {
    const id = window.setInterval(() => {
      (bags ? getBagHistory(histFrom, histTo) : getStockHistory(histFrom, histTo, histProductId))
        .then(setHistory)
        .catch(() => {
          /* transient — next tick retries */
        });
    }, 10_000);
    return () => window.clearInterval(id);
  }, [bags, histFrom, histTo, histProductId]);

  async function refresh(locId: number) {
    setLoading(true);
    try {
      if (bags) {
        const [summary, hist] = await Promise.all([getBagSummary(), getBagHistory(histFrom, histTo)]);
        setBagRows(summary);
        setHistory(hist);
      } else {
        const [summary, locCounts, hist] = await Promise.all([
          getStockSummary(locId > 0 ? locId : undefined),
          getStockLocationCounts(),
          getStockHistory(histFrom, histTo, histProductId),
        ]);
        setRows(summary);
        setCounts(locCounts);
        setHistory(hist);
      }
    } catch (err) {
      if (bags) setBagRows([]);
      else setRows([]);
      void messageDialog(`Failed to load ${bags ? "bag stock" : "stock summary"}.\n` + (err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh(locationId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, locationId, histFrom, histTo, histProductId]);

  function switchView(next: StockView) {
    if (next === view) return;
    setHistory([]); // the two histories are different lists — don't flash the other one
    setHistoryProduct(null);
    setView(next);
  }

  const term = search.trim().toLowerCase();
  const codeTerm = codeFilter.trim().toLowerCase();
  const productTerm = productFilter.trim().toLowerCase();
  const sizeTerm = sizeFilter.trim();
  const uppTerm = uppFilter.trim();
  // One filter for both grids: the toolbar search plus the auto-filter row (contains for
  // the text columns, starts-with for the numeric ones).
  function applyFilters<
    T extends { gtin: string | null; description: string | null; size: number | null; upp: number | null },
  >(list: T[], code: (r: T) => string | null): T[] {
    let result = list;
    if (term) {
      result = result.filter((r) => [code(r), r.description].some((v) => v?.toLowerCase().includes(term)));
    }
    if (codeTerm) result = result.filter((r) => code(r)?.toLowerCase().includes(codeTerm));
    if (productTerm) result = result.filter((r) => r.description?.toLowerCase().includes(productTerm));
    if (sizeTerm) result = result.filter((r) => r.size != null && String(r.size).startsWith(sizeTerm));
    if (uppTerm) result = result.filter((r) => r.upp != null && String(r.upp).startsWith(uppTerm));
    return result;
  }
  const filtered = useMemo(
    () => applyFilters(rows, (r) => r.gtin ?? r.code13),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, term, codeTerm, productTerm, sizeTerm, uppTerm],
  );
  const filteredBags = useMemo(
    () => applyFilters(bagRows, (r) => r.gtin),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bagRows, term, codeTerm, productTerm, sizeTerm, uppTerm],
  );

  const totals = useMemo(
    () => ({
      pallets: filtered.reduce((s, r) => s + (r.palletCount || 0), 0),
      bags: filteredBags.reduce((s, r) => s + (r.bagCount ?? 0), 0),
    }),
    [filtered, filteredBags],
  );
  const allBags = useMemo(() => bagRows.reduce((s, r) => s + (r.bagCount ?? 0), 0), [bagRows]);

  const fmt = (n: number) => n.toLocaleString();
  const byLocation = locationId > 0;

  const columns: Column<StockSummaryItem>[] = [
    {
      key: "gtin",
      header: "Evergreen Code",
      width: 140,
      render: (r) => <Highlight text={r.gtin ?? r.code13} term={term} />,
      filter: { value: codeFilter, onChange: setCodeFilter },
    },
    {
      key: "description",
      header: "Product",
      render: (r) =>
        r.description ? (
          <Highlight text={r.description} term={term} />
        ) : (
          <span className="muted">Unknown product{r.code13 ? ` (${r.code13})` : ""}</span>
        ),
      filter: { value: productFilter, onChange: setProductFilter },
    },
    {
      key: "size",
      header: "Size",
      width: 70,
      align: "right",
      filter: { value: sizeFilter, onChange: setSizeFilter },
    },
    {
      key: "upp",
      header: "UPP",
      width: 70,
      align: "right",
      filter: { value: uppFilter, onChange: setUppFilter },
    },
    {
      key: "palletCount",
      header: "No. Of Pallets",
      fit: true,
      align: "right",
      render: (r) => <strong>{fmt(r.palletCount)}</strong>,
    },
  ];

  // Bags view: the bag count, and how many more pallets those bags will make.
  const bagColumns: Column<BagSummaryItem>[] = [
    {
      key: "gtin",
      header: "Evergreen Code",
      width: 140,
      render: (r) => <Highlight text={r.gtin} term={term} />,
      filter: { value: codeFilter, onChange: setCodeFilter },
    },
    {
      key: "description",
      header: "Product",
      render: (r) => <Highlight text={r.description} term={term} />,
      filter: { value: productFilter, onChange: setProductFilter },
    },
    {
      key: "size",
      header: "Size",
      width: 70,
      align: "right",
      filter: { value: sizeFilter, onChange: setSizeFilter },
    },
    {
      key: "upp",
      header: "UPP",
      width: 70,
      align: "right",
      filter: { value: uppFilter, onChange: setUppFilter },
    },
    {
      key: "bagCount",
      header: "No. Of Bags",
      fit: true,
      align: "right",
      render: (r) =>
        r.bagCount == null ? (
          <span className="muted" title="Never counted and no delivery entered">
            —
          </span>
        ) : (
          <strong style={r.bagCount < 0 ? { color: "#dc2626" } : undefined}>{fmt(r.bagCount)}</strong>
        ),
    },
    {
      key: "palletsWorth",
      header: "Pallets' Worth",
      fit: true,
      align: "right",
      render: (r) => {
        if (r.bagCount == null || r.upp <= 0) return null;
        const worth = Math.floor(r.bagCount / r.upp);
        return (
          <span
            style={{
              fontWeight: 600,
              color: worth < 0 ? "#dc2626" : worth < LOW_PALLETS_WORTH ? "#b45309" : undefined,
            }}
          >
            {fmt(worth)}
          </span>
        );
      },
    },
  ];

  // +N additions green, −N depletions red, transfers amber (net-zero moves).
  // A note row moves no bags: its Bags cell is a "View" link that opens the whole note
  // (the grid shows one clipped line, so this is how a multi-line note is read).
  const qtyCell = (r: StockMovement) =>
    r.type === "Note" ? (
      <button
        className="link-btn"
        onClick={(e) => {
          e.stopPropagation();
          setViewNote(r);
        }}
      >
        View
      </button>
    ) : r.direction > 0 ? (
      <span style={{ color: "#16a34a", fontWeight: 700 }}>+{r.qty.toLocaleString()}</span>
    ) : r.direction < 0 ? (
      <span style={{ color: "#dc2626", fontWeight: 700 }}>−{r.qty.toLocaleString()}</span>
    ) : (
      <span style={{ color: "#b8860b", fontWeight: 700 }}>{r.qty.toLocaleString()}</span>
    );

  // Badge colours per movement type, matching the +/− quantity styling.
  const typeBadge = (r: StockMovement) => {
    const cls =
      r.type === "Production"
        ? "row-badge-production"
        : r.type === "Order"
          ? "row-badge-order"
          : r.type === "Transfer"
            ? "row-badge-transfer"
            : r.type === "Manual"
              ? "row-badge-manual"
              : r.type === "Bag Take"
                ? "row-badge-bagtake"
                : r.type === "Bags In"
                  ? "row-badge-bagsin"
                  : r.type === "Note"
                    ? "row-badge-note"
                    : "row-badge-take";
    return <span className={`row-badge ${cls}`}>{r.type}</span>;
  };

  const historyColumns: Column<StockMovement>[] = [
    { key: "date", header: "Date", fit: true, render: (r) => fmtDateTime(r.date) },
    { key: "type", header: "Type", fit: true, render: typeBadge },
    {
      key: "description",
      header: "Product",
      // A note row shows the note itself here (after its product, if it has one); the
      // full text is on the tooltip, as a long note is cut short by the column.
      render: (r) =>
        r.type === "Note" ? (
          <span title={r.note ?? ""} style={{ fontStyle: "italic" }}>
            {r.description ? <strong style={{ fontStyle: "normal" }}>{r.description}: </strong> : null}
            {r.note}
          </span>
        ) : (
          r.description
        ),
    },
    { key: "size", header: "Size", fit: true, align: "right", render: (r) => r.size },
    { key: "reference", header: "Ref", fit: true, render: (r) => r.reference },
    { key: "qty", header: bags ? "Bags" : "Pallets", fit: true, align: "right", render: qtyCell },
  ];

  const toggleHistoryProduct = (productId: number | null, label: string | null) =>
    setHistoryProduct((cur) =>
      cur && cur.productId === productId ? null : productId != null ? { productId, label: label ?? "" } : null,
    );

  return (
    <div className="po-open-layout production-page current-stock" style={{ flex: 1, minHeight: 0 }}>
      {/* Left: location filter — "All" is every in-stock pallet, and the locations below
          break that total down (satellites counted, Main Yard the remainder). Bags are
          not held per yard, so the Bags view shows the one total instead. */}
      <div className="stock-types" style={{ width: 180, flex: "none", overflow: "auto" }}>
        {bags ? (
          <>
            <div className="stock-type-item active" style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span>All bags</span>
              <span>{fmt(allBags)}</span>
            </div>
            <div className="muted" style={{ fontSize: 11, padding: "8px 10px" }}>
              Empty bags are one figure per product, not split by yard.
            </div>
          </>
        ) : (
          <>
            <div
              className={`stock-type-item${locationId === 0 ? " active" : ""}`}
              style={{ display: "flex", justifyContent: "space-between", gap: 8 }}
              onClick={() => setLocationId(0)}
            >
              <span>All</span>
              <span>{counts ? fmt(counts.allPallets) : ""}</span>
            </div>
            {(counts?.locations ?? []).map((l) => (
              <div
                key={l.id}
                className={`stock-type-item${locationId === l.id ? " active" : ""}`}
                style={{ display: "flex", justifyContent: "space-between", gap: 8 }}
                onClick={() => setLocationId(l.id)}
              >
                <span>{l.name}</span>
                <span>{fmt(l.palletCount)}</span>
              </div>
            ))}
          </>
        )}
      </div>

      <div className="po-main">
        <div className="toolbar">
          <button className="toolbar-btn" onClick={() => void refresh(locationId)} disabled={loading}>
            Refresh
          </button>
          <input
            className="form-input toolbar-search"
            placeholder="Search products…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="lg-seg" role="group" aria-label="Stock view">
            <button type="button" aria-pressed={!bags} onClick={() => switchView("pallets")}>
              Pallets
            </button>
            <button type="button" aria-pressed={bags} onClick={() => switchView("bags")}>
              Bags
            </button>
          </div>
          {loading && <span className="toolbar-note">Loading…</span>}
          <div className="toolbar-right">
            <span className="prod-summary-total">
              {bags ? "Bags" : "Pallets"}: <strong>{fmt(bags ? totals.bags : totals.pallets)}</strong>
            </span>
            <span className="prod-summary-total">
              Products: <strong>{fmt(bags ? filteredBags.length : filtered.length)}</strong>
            </span>
          </div>
        </div>

        {bags ? (
          <DataTable
            columns={bagColumns}
            rows={filteredBags}
            rowKey={(r) => r.productId}
            selectedKey={historyProduct?.productId ?? null}
            onSelect={(r) => toggleHistoryProduct(r.productId, r.description ?? r.gtin)}
            groupKey={(r) => String(r.categoryId)}
            groupLabel={(r) => r.category ?? "Uncategorised"}
            emptyText={loading ? "Loading…" : "No finished products"}
          />
        ) : (
          <DataTable
            columns={columns}
            rows={filtered}
            rowKey={(r) => `${r.code13 ?? "no-code"}-${r.gtin ?? ""}`}
            selectedKey={
              historyProduct
                ? (() => {
                    const sel = filtered.find((r) => r.productId === historyProduct.productId);
                    return sel ? `${sel.code13 ?? "no-code"}-${sel.gtin ?? ""}` : null;
                  })()
                : null
            }
            onSelect={(r) => toggleHistoryProduct(r.productId, r.description ?? r.gtin)}
            groupKey={(r) => String(r.categoryId ?? "none")}
            groupLabel={(r) => r.category ?? "Uncategorised"}
            emptyText={
              loading
                ? "Loading…"
                : byLocation
                  ? "No current stock for this location — make a stock take current first"
                  : "No stock"
            }
          />
        )}
        {bags && (
          <div className="muted" style={{ flex: "none", fontSize: 11, padding: "4px 2px" }}>
            Pallets' worth = bags ÷ UPP: how many more pallets the bags on hand will make (amber under{" "}
            {LOW_PALLETS_WORTH}). A dash means the product has never been counted — enter a bag stock take or a
            delivery on the Stock Takes tab to start it.
          </div>
        )}
      </div>

      {/* Right: the live stock movement feed. stock-take-items switches the table to
          auto layout so the best-fit columns size properly. */}
      <div className="po-side stock-take-items" style={{ width: "auto", flex: 1, minWidth: 340 }}>
        <h3 className="po-side-title">
          {bags ? "Bag History" : "Stock History"}
          {historyProduct && (
            <span style={{ marginLeft: 8, fontWeight: 600 }}>
              — {historyProduct.label}{" "}
              <button className="link-btn" onClick={() => setHistoryProduct(null)}>
                show all
              </button>
            </span>
          )}
        </h3>
        <div className="toolbar" style={{ flex: "none" }}>
          <ToolbarDate label="From" value={histFrom} onChange={setHistFrom} />
          <ToolbarDate label="To" value={histTo} onChange={setHistTo} />
          {[2, 4, 7].map((d) => {
            const from = todayInput(-(d - 1));
            const active = histFrom === from && histTo === todayInput();
            return (
              <button
                key={d}
                className={`range-chip${active ? " active" : ""}`}
                onClick={() => {
                  setHistFrom(from);
                  setHistTo(todayInput());
                }}
              >
                {d}D
              </button>
            );
          })}
          {bags && (
            <div className="toolbar-right">
              <button className="btn-blue" onClick={() => setNoteOpen(true)}>
                Add Note
              </button>
            </div>
          )}
        </div>
        <DataTable
          columns={historyColumns}
          rows={
            historyProduct
              ? history.filter((m) => m.productId != null && m.productId === historyProduct.productId)
              : history
          }
          rowKey={(r) => r.id}
          emptyText={loading ? "Loading…" : bags ? "No bag movements in this range" : "No stock movements in this range"}
        />
        <div
          className="muted"
          style={{ flex: "none", fontSize: 11, padding: "4px 2px", display: "flex", alignItems: "center", gap: 6 }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              background: "#dc2626",
              flex: "none",
            }}
          />
          {bags
            ? "Production uses bags (pallets made × UPP), grouped per product per day. Orders and transfers do not move bags."
            : "Production is grouped per product per day — the row grows as pallets arrive."}
        </div>
      </div>

      {viewNote && (
        <Modal
          title="Note"
          width={480}
          onClose={() => setViewNote(null)}
          footer={
            <button className="btn-blue" onClick={() => setViewNote(null)}>
              Close
            </button>
          }
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div className="muted" style={{ fontSize: 11 }}>
              {fmtDateTime(viewNote.date)}
              {viewNote.reference ? ` · ${viewNote.reference}` : ""}
              {viewNote.description
                ? ` · ${viewNote.description}${viewNote.size != null ? ` ${viewNote.size}` : ""}`
                : ""}
            </div>
            {/* pre-wrap keeps the line breaks the note was typed with */}
            <div style={{ fontSize: 13, lineHeight: 1.5, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {viewNote.note}
            </div>
          </div>
        </Modal>
      )}

      {noteOpen && (
        <BagNoteModal
          product={historyProduct}
          onClose={(saved) => {
            setNoteOpen(false);
            if (saved) void refresh(locationId);
          }}
        />
      )}
    </div>
  );
}
