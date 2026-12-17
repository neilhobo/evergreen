import { useEffect, useMemo, useRef, useState } from "react";
import DataTable, { Column } from "../../components/DataTable";
import Highlight from "../../components/Highlight";
import { confirmDialog, messageDialog } from "../../components/confirmDialog";
import {
  getSageProductMapping,
  getSageSync,
  requestSageStockRefresh,
  setSageProductMapping,
  setSageMappingHidden,
  SageMappedProduct,
  SageMappingCategory,
  SageStockRow,
  SageSyncState,
} from "../../api/sage";
import { fmtDateTime, fmtQty2 } from "../../format";
import { closestSageProducts } from "./sageMatch";
import MappingSettingsModal from "./MappingSettingsModal";

type Filter = "all" | "unmapped" | "mapped" | "problem";

// The Products tab: every Evergreen product beside the Sage stock code it posts as. The two
// systems number their products differently, so the link is made here, once, by hand: pick a
// product on the left, then Assign a Sage product from the list on the right (or take the
// suggestion where the two share a code or a description). An exported order line posts as
// the mapped Sage product; the Sage list is the sidecar's mirror, never Sage live.
export default function ProductMappingPanel({ onSync }: { onSync: (sync: SageSyncState) => void }) {
  const [products, setProducts] = useState<SageMappedProduct[]>([]);
  const [stock, setStock] = useState<SageStockRow[]>([]);
  const [sync, setSyncState] = useState<SageSyncState | null>(null);
  const [selected, setSelected] = useState<SageMappedProduct | null>(null);
  const [search, setSearch] = useState("");
  const [stockSearch, setStockSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  // Hidden products and categories stay out of sight until this is ticked; that is also
  // where they are restored from.
  const [showHidden, setShowHidden] = useState(false);
  const [categories, setCategories] = useState<SageMappingCategory[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const pollRef = useRef<number | null>(null);

  function setSync(s: SageSyncState) {
    setSyncState(s);
    onSync(s);
  }

  async function load() {
    setLoading(true);
    try {
      const data = await getSageProductMapping();
      setProducts(data.products);
      setStock(data.stock);
      setCategories(data.categories ?? []);
      setSync(data.sync);
      setSelected((cur) => (cur ? data.products.find((p) => p.id === cur.id) ?? null : null));
    } catch (err) {
      void messageDialog("Failed to load the product mapping.\n" + (err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  function stopPolling() {
    if (pollRef.current != null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }

  useEffect(() => {
    void load();
    return stopPolling;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ask the sidecar for a fresh read of Sage's product list, then watch the sync row move.
  // Short (seconds once the sidecar is free), so a toolbar note rather than a cover.
  async function refreshFromSage() {
    if (waiting) return;
    // The list refreshes itself once a day and Sage's products rarely change, so asking for
    // a refresh is only worth it when a product just added in Sage is not in the list yet.
    if (sync?.lastSuccessUtc) {
      const ok = await confirmDialog(
        `The Sage product list refreshes by itself once a day. It was last read ${fmtDateTime(sync.lastSuccessUtc)}.\n\n` +
          "Only refresh if a product you need is missing from the list, for example one just added in Sage. " +
          "It usually takes under a minute, longer if Sage is busy with another sync.\n\nRefresh now?",
      );
      if (!ok) return;
    }
    let before: string | null;
    try {
      const s = await requestSageStockRefresh();
      before = s.lastRunUtc;
      setSync(s);
    } catch (err) {
      void messageDialog("Could not request a refresh.\n" + (err as Error).message);
      return;
    }
    const startedAt = Date.now();
    setWaiting(true);
    stopPolling();
    pollRef.current = window.setInterval(async () => {
      try {
        const s = (await getSageSync()).find((x) => x.entity === "Stock");
        if (!s) return;
        if (s.lastRunUtc !== before) {
          stopPolling();
          if (s.lastError) {
            setSync(s);
            void messageDialog("The Sage sidecar could not read the product list.\n" + s.lastError);
          } else {
            await load();
          }
          setWaiting(false);
        } else if (Date.now() - startedAt > 15 * 60_000) {
          stopPolling();
          setWaiting(false);
          void messageDialog(
            "No answer from the Sage sidecar after 15 minutes.\nIs the GlobeweighSageSidecar service running on the server?",
          );
        }
      } catch {
        // keep polling
      }
    }, 5000);
  }

  async function save(items: { productId: number; sageStockCode: string | null }[]) {
    if (items.length === 0 || saving) return;
    setSaving(true);
    try {
      await setSageProductMapping(items);
      await load();
    } catch (err) {
      void messageDialog("Could not save the mapping.\n" + (err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function setHidden(input: { productIds?: number[]; categoryIds?: number[]; hidden: boolean }) {
    if (saving) return;
    setSaving(true);
    try {
      await setSageMappingHidden(input);
      await load();
    } catch (err) {
      void messageDialog("Could not update the list.\n" + (err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const isHidden = (p: SageMappedProduct) => !!p.hidden || !!p.categoryHidden;
  const hiddenCount = useMemo(() => products.filter(isHidden).length, [products]);
  // Everything the page counts, filters and suggests works on what is not hidden.
  const listed = useMemo(() => products.filter((p) => !isHidden(p)), [products]);

  const suggested = useMemo(() => listed.filter((p) => !p.sageStockCode && p.suggestedCode), [listed]);

  async function useAllSuggestions() {
    const ok = await confirmDialog(
      `Map ${suggested.length} product${suggested.length === 1 ? "" : "s"} to the suggested Sage product?\n` +
        "Each one shares its code or its exact description with a single Sage product.",
    );
    if (ok) await save(suggested.map((p) => ({ productId: p.id, sageStockCode: p.suggestedCode })));
  }

  const counts = useMemo(() => {
    let mapped = 0;
    let problem = 0;
    for (const p of listed) {
      if (p.status === "Mapped") mapped++;
      else if (p.status !== "Unmapped") problem++;
    }
    return { mapped, problem, unmapped: listed.length - mapped - problem };
  }, [listed]);

  const term = search.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      (showHidden ? products : listed).filter((p) => {
        if (filter === "unmapped" && p.status !== "Unmapped") return false;
        if (filter === "mapped" && p.status !== "Mapped") return false;
        if (filter === "problem" && (p.status === "Mapped" || p.status === "Unmapped")) return false;
        if (!term) return true;
        return [p.skuCode, p.description, p.categoryName, p.sageStockCode, p.sageDescription].some((v) =>
          v?.toLowerCase().includes(term),
        );
      }),
    [products, listed, showHidden, filter, term],
  );

  const stockTerm = stockSearch.trim().toLowerCase();
  const filteredStock = useMemo(
    () =>
      stockTerm
        ? stock.filter((s) => [s.stockCode, s.description, s.category].some((v) => v?.toLowerCase().includes(stockTerm)))
        : stock,
    [stock, stockTerm],
  );

  // Selecting a product that is not mapped looks for its nearest Sage products straight away,
  // so the usual case is one press on Assign rather than a search.
  const closest = useMemo(
    () =>
      selected && !selected.sageStockCode
        ? closestSageProducts(
            { description: selected.description, size: selected.size ?? null, upp: selected.upp ?? null },
            stock,
          )
        : [],
    [selected, stock],
  );

  const columns: Column<SageMappedProduct>[] = [
    { key: "skuCode", header: "SKU", width: 110, render: (p) => <Highlight text={p.skuCode} term={term} /> },
    { key: "description", header: "Evergreen Product", render: (p) => <Highlight text={p.description} term={term} /> },
    {
      key: "orders",
      header: "Orders",
      width: 62,
      align: "right",
      render: (p) => <span title="Evergreen orders this product is on">{p.orders ? p.orders.toLocaleString() : ""}</span>,
      sortValue: (p) => p.orders ?? 0,
    },
    {
      key: "sageStockCode",
      header: "Sage Code",
      width: 120,
      render: (p) => <Highlight text={p.sageStockCode} term={term} />,
    },
    {
      key: "sageDescription",
      header: "Sage Product",
      render: (p) =>
        p.sageStockCode ? (
          <Highlight text={p.sageDescription} term={term} />
        ) : p.suggestedCode ? (
          <span className="sl-map-suggest" title={`${p.suggestedWhy}: ${p.suggestedCode}`}>
            {p.suggestedCode} · {p.suggestedDescription}
          </span>
        ) : (
          ""
        ),
    },
    {
      key: "status",
      header: "Status",
      width: 104,
      align: "center",
      sortValue: (p) => ["Missing", "Inactive", "Unmapped", "Mapped"].indexOf(p.status),
      render: (p) =>
        p.status === "Mapped" ? (
          <span className="sl-badge sl-badge-mapped">Mapped</span>
        ) : p.status === "Missing" ? (
          <span className="sl-badge sl-badge-hold" title="This code is no longer in Sage's product list">
            Not in Sage
          </span>
        ) : p.status === "Inactive" ? (
          <span className="sl-badge sl-badge-hold" title="Sage has this product marked inactive">
            Inactive in Sage
          </span>
        ) : (
          <span className="sl-badge sl-badge-inactive">Not mapped</span>
        ),
    },
    {
      key: "hide",
      header: "",
      width: 58,
      align: "center",
      render: (p) =>
        p.hidden ? (
          <button
            className="sl-map-link"
            disabled={saving}
            title="Put this product back on the list"
            onClick={(e) => {
              e.stopPropagation();
              void setHidden({ productIds: [p.id], hidden: false });
            }}
          >
            Restore
          </button>
        ) : p.categoryHidden ? (
          ""
        ) : (
          <button
            className="sl-map-link sl-map-link-quiet"
            disabled={saving}
            title="Hide this product from the list. Tick Show hidden to bring it back."
            onClick={(e) => {
              e.stopPropagation();
              void setHidden({ productIds: [p.id], hidden: true });
            }}
          >
            Hide
          </button>
        ),
    },
    {
      key: "action",
      header: "",
      width: 74,
      align: "center",
      render: (p) =>
        p.sageStockCode ? (
          <button
            className="sl-map-link"
            disabled={saving}
            onClick={(e) => {
              e.stopPropagation();
              void save([{ productId: p.id, sageStockCode: null }]);
            }}
          >
            Clear
          </button>
        ) : p.suggestedCode ? (
          <button
            className="sl-map-link"
            disabled={saving}
            title={`${p.suggestedWhy}: ${p.suggestedCode} ${p.suggestedDescription ?? ""}`}
            onClick={(e) => {
              e.stopPropagation();
              void save([{ productId: p.id, sageStockCode: p.suggestedCode }]);
            }}
          >
            Use
          </button>
        ) : (
          ""
        ),
    },
  ];

  const stockColumns: Column<SageStockRow>[] = [
    { key: "stockCode", header: "Code", width: 104, render: (s) => <Highlight text={s.stockCode} term={stockTerm} /> },
    {
      key: "description",
      header: "Sage Product",
      render: (s) => (
        <span className={s.inactive ? "sl-map-inactive" : undefined} title={s.inactive ? "Inactive in Sage" : undefined}>
          <Highlight text={s.description} term={stockTerm} />
        </span>
      ),
    },
    {
      key: "salesPrice",
      header: "Price",
      width: 62,
      align: "right",
      render: (s) => (s.salesPrice ? fmtQty2(s.salesPrice) : ""),
      sortValue: (s) => s.salesPrice,
    },
    {
      key: "mappedProducts",
      header: "Used",
      width: 46,
      align: "right",
      render: (s) => <span title="Evergreen products mapped to this Sage product">{s.mappedProducts || ""}</span>,
      sortValue: (s) => s.mappedProducts,
    },
    {
      key: "assign",
      header: "",
      width: 62,
      align: "center",
      render: (s) => (
        <button
          className="sl-map-link"
          disabled={!selected || saving || s.inactive || selected.sageStockCode === s.stockCode}
          title={selected ? `Map ${selected.description ?? "the selected product"} to ${s.stockCode}` : "Select a product first"}
          onClick={(e) => {
            e.stopPropagation();
            if (selected) void save([{ productId: selected.id, sageStockCode: s.stockCode }]);
          }}
        >
          Assign
        </button>
      ),
    },
  ];

  const never = !!sync && !sync.lastSuccessUtc;

  return (
    <div className="po-open-layout">
      <div className="po-main">
        <div className="toolbar">
          <input
            className="form-input toolbar-search"
            placeholder="Search products…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select className="form-input" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
            <option value="all">All ({listed.length})</option>
            <option value="unmapped">Not mapped ({counts.unmapped})</option>
            <option value="mapped">Mapped ({counts.mapped})</option>
            <option value="problem">Problems ({counts.problem})</option>
          </select>
          <span className="toolbar-note">
            {loading
              ? "Loading…"
              : waiting
                ? "Refresh requested — waiting for the Sage sidecar…"
                : `${counts.mapped} of ${listed.length} mapped`}
          </span>
          {hiddenCount > 0 && (
            <label className="toolbar-note sl-map-show-hidden" title="Hidden products and categories, to restore them">
              <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} />
              Show hidden ({hiddenCount})
            </label>
          )}
          <div className="toolbar-right">
            {suggested.length > 0 && (
              <button className="toolbar-btn" disabled={saving} onClick={() => void useAllSuggestions()}>
                Use all suggestions ({suggested.length})
              </button>
            )}
            <button
              className="toolbar-btn"
              onClick={() => void refreshFromSage()}
              disabled={waiting}
              title="Only needed if a Sage product is missing from the list. The list refreshes by itself once a day."
            >
              {waiting ? "Refreshing…" : "Refresh from Sage"}
            </button>
            <button className="toolbar-btn" onClick={() => void load()} disabled={loading}>
              Reload
            </button>
            <button
              className="toolbar-btn sl-map-cog"
              title="Product list settings: the order of the categories"
              aria-label="Product list settings"
              disabled={categories.length === 0}
              onClick={() => setSettingsOpen(true)}
            >
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
              </svg>
            </button>
          </div>
        </div>

        {never && !waiting && (
          <div className="sl-banner">
            <strong>No product list from Sage yet.</strong> The Sage sidecar on the server reads it in — press{" "}
            <em>Refresh from Sage</em> to ask it now.
            {sync?.lastError && <div className="sl-banner-error">Last attempt failed: {sync.lastError}</div>}
          </div>
        )}
        {!never && !waiting && sync?.lastError && (
          <div className="sl-banner sl-banner-warn">
            Last refresh failed ({fmtDateTime(sync.lastRunUtc)}): {sync.lastError}. Showing the previous list.
          </div>
        )}

        <DataTable
          sortable
          columns={columns}
          rows={filtered}
          rowKey={(p) => p.id}
          selectedKey={selected?.id ?? null}
          onSelect={(p) => setSelected(p)}
          groupKey={(p) => p.categoryName ?? "No category"}
          groupLabel={(p) => (
            <span className="sl-map-group">
              <span>{p.categoryName ?? "No category"}</span>
              {p.categoryHidden && <span className="sl-map-group-tag">hidden</span>}
              {p.categoryId != null && (
                <button
                  className="sl-map-group-link"
                  disabled={saving}
                  title={
                    p.categoryHidden
                      ? "Put this category back on the list"
                      : "Hide this whole category from the list. Tick Show hidden to bring it back."
                  }
                  onClick={() => void setHidden({ categoryIds: [p.categoryId!], hidden: !p.categoryHidden })}
                >
                  {p.categoryHidden ? "Restore category" : "Hide category"}
                </button>
              )}
            </span>
          )}
          rowClass={(p) => (isHidden(p) ? "sl-map-hidden-row" : undefined)}
          emptyText={loading ? "Loading…" : "No products match"}
        />
      </div>

      {settingsOpen && (
        <MappingSettingsModal
          categories={categories}
          onClose={(saved) => {
            setSettingsOpen(false);
            if (saved) void load();
          }}
        />
      )}

      <div className="po-side" style={{ width: 670 }}>
        <h3 className="po-side-title">
          {selected ? `Sage product for: ${selected.description ?? selected.skuCode ?? "product"}` : "Sage Products"}
        </h3>
        {selected && !selected.sageStockCode && stock.length > 0 && (
          <div className="sl-map-closest">
            <div className="sl-map-closest-title">
              Closest Sage products
              {(selected.size || selected.upp) && (
                <span>
                  {[selected.size ? `${selected.size} L` : "", selected.upp ? `${selected.upp} per pallet` : ""]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              )}
            </div>
            {closest.length === 0 ? (
              <div className="sl-map-closest-none">Nothing similar found. Search the full list below.</div>
            ) : (
              closest.map((m) => (
                <div key={m.stock.stockCode} className="sl-map-closest-row">
                  <span className={`sl-badge ${m.score >= 0.85 ? "sl-badge-mapped" : "sl-badge-inactive"}`}>
                    {m.score >= 0.85 ? "Close" : "Similar"}
                  </span>
                  <span className="sl-map-closest-code">{m.stock.stockCode}</span>
                  <span className="sl-map-closest-desc" title={m.stock.description ?? ""}>
                    {m.stock.description}
                  </span>
                  <span className="sl-map-closest-why">
                    {[m.sameSize ? "same size" : "", m.samePalletQty ? "same pallet qty" : ""].filter(Boolean).join(", ")}
                  </span>
                  <button
                    className="sl-map-link"
                    disabled={saving}
                    onClick={() => void save([{ productId: selected.id, sageStockCode: m.stock.stockCode }])}
                  >
                    Assign
                  </button>
                </div>
              ))
            )}
          </div>
        )}
        <div className="sl-map-side-search">
          <input
            className="form-input"
            placeholder={`Search ${stock.length.toLocaleString()} Sage products…`}
            value={stockSearch}
            onChange={(e) => setStockSearch(e.target.value)}
          />
          {sync?.lastSuccessUtc && <span className="toolbar-note">synced {fmtDateTime(sync.lastSuccessUtc)}</span>}
        </div>
        {!never && (
          <div className="sl-map-side-hint">
            This list updates by itself once a day. Only use <em>Refresh from Sage</em> if you cannot find the product
            you need here.
          </div>
        )}
        <DataTable
          sortable
          columns={stockColumns}
          rows={filteredStock}
          rowKey={(s) => s.stockCode}
          emptyText={never ? "Nothing synced from Sage yet" : "No Sage products match"}
        />
      </div>
    </div>
  );
}
