import { useEffect, useMemo, useState } from "react";
import Modal from "../../components/Modal";
import DataTable, { Column } from "../../components/DataTable";
import Highlight from "../../components/Highlight";
import { messageDialog } from "../../components/confirmDialog";
import {
  BagEntry,
  BagEntryItemInput,
  BagSummaryItem,
  createBagTake,
  getBagEntry,
  getBagSummary,
  receiveBags,
  updateBagTake,
} from "../../api/stock";

interface Props {
  // "take" = a bag stock take (type what was counted); "received" = a delivery of new
  // bags (type what arrived).
  mode: "take" | "received";
  existing: BagEntry | null; // an open take being edited; always null for "received"
  onClose: (saved: boolean) => void;
}

// One dialog for both bag entries: every finished product is listed with the bag count
// the system holds, and a box to type into. A row left blank is not part of the entry —
// on a take it keeps its system figure, on a delivery nothing arrived for it.
// Nothing is stored until Save.
export default function BagEntryModal({ mode, existing, onClose }: Props) {
  const isTake = mode === "take";
  const [products, setProducts] = useState<BagSummaryItem[]>([]);
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [summary, detail] = await Promise.all([
          getBagSummary(),
          existing ? getBagEntry(existing.id) : Promise.resolve(null),
        ]);
        if (cancelled) return;
        setProducts(summary);
        if (detail) {
          const map: Record<number, string> = {};
          detail.items.forEach((i) => (map[i.productId] = String(i.quantity)));
          setTyped(map);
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

  // The typed value as a whole number, or null when the box is blank.
  const valueOf = (productId: number): number | null => {
    const raw = (typed[productId] ?? "").trim();
    if (raw === "") return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 ? n : NaN;
  };

  const entered = useMemo(
    () =>
      products
        .map((p) => ({ p, qty: valueOf(p.productId) }))
        .filter((x): x is { p: BagSummaryItem; qty: number } => x.qty !== null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [products, typed],
  );
  // Take: counted − system. Delivery: simply the bags arriving.
  const net = entered.reduce(
    (s, x) => s + (Number.isNaN(x.qty) ? 0 : isTake ? x.qty - (x.p.bagCount ?? 0) : x.qty),
    0,
  );

  async function onSave() {
    if (entered.some((x) => Number.isNaN(x.qty))) {
      void messageDialog("Bag quantities must be whole numbers, zero or more.");
      return;
    }
    const items: BagEntryItemInput[] = entered
      .filter((x) => isTake || x.qty > 0)
      .map((x) => ({ productId: x.p.productId, quantity: x.qty }));
    if (items.length === 0) {
      void messageDialog(isTake ? "Enter a counted figure for at least one product." : "Enter the bags received for at least one product.");
      return;
    }
    setBusy(true);
    try {
      if (!isTake) await receiveBags(items);
      else if (existing) await updateBagTake(existing.id, items);
      else await createBagTake(items);
      onClose(true);
    } catch (err) {
      void messageDialog("Failed to save.\n" + (err as Error).message);
      setBusy(false);
    }
  }

  const term = search.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      term
        ? products.filter((p) => [p.gtin, p.description].some((v) => v?.toLowerCase().includes(term)))
        : products,
    [products, term],
  );

  const fmt = (n: number) => n.toLocaleString();
  const signed = (n: number) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : "0");

  const columns: Column<BagSummaryItem>[] = [
    { key: "gtin", header: "Evergreen Code", width: 125, render: (p) => <Highlight text={p.gtin} term={term} /> },
    { key: "description", header: "Product", render: (p) => <Highlight text={p.description} term={term} /> },
    { key: "size", header: "Size", width: 55, align: "right" },
    { key: "upp", header: "UPP", width: 55, align: "right" },
    {
      key: "bagCount",
      header: isTake ? "System Bags" : "Current Bags",
      width: 100,
      align: "right",
      render: (p) => (p.bagCount == null ? <span className="muted">—</span> : fmt(p.bagCount)),
    },
    {
      key: "typed",
      header: isTake ? "Counted Bags" : "Bags Received",
      width: 125,
      render: (p) => (
        <input
          className="form-input"
          inputMode="numeric"
          aria-label={`${isTake ? "Counted bags" : "Bags received"}, ${p.description ?? ""} ${p.size ?? ""}`}
          placeholder={isTake ? "not counted" : ""}
          style={{ width: "100%", height: 22, textAlign: "right", fontWeight: 600 }}
          value={typed[p.productId] ?? ""}
          onChange={(e) => setTyped((t) => ({ ...t, [p.productId]: e.target.value }))}
        />
      ),
    },
    {
      key: "result",
      header: isTake ? "Difference" : "New Total",
      width: 100,
      align: "right",
      render: (p) => {
        const v = valueOf(p.productId);
        if (v === null) return null;
        if (Number.isNaN(v)) return <span style={{ color: "#dc2626" }}>invalid</span>;
        if (!isTake) return <strong>{fmt((p.bagCount ?? 0) + v)}</strong>;
        const d = v - (p.bagCount ?? 0);
        return (
          <strong style={{ color: d === 0 ? undefined : d > 0 ? "#0b63c4" : "#b45309" }}>{signed(d)}</strong>
        );
      },
    },
  ];

  const title = !isTake ? "Bags Received" : existing ? `Edit Bag Stock Take B${existing.id}` : "New Bag Stock Take";

  return (
    <Modal
      title={title}
      width={920}
      height={640}
      onClose={() => onClose(false)}
      footer={
        <>
          <span className="prod-summary-total" style={{ marginRight: "auto" }}>
            {isTake ? "Counted" : "Products"}: <strong>{fmt(entered.length)}</strong>
            {isTake ? ` of ${fmt(products.length)}` : ""}&nbsp;&nbsp; {isTake ? "Net difference" : "Bags in"}:{" "}
            <strong>{isTake ? signed(net) : fmt(net)}</strong>
          </span>
          <button className="toolbar-btn" onClick={() => onClose(false)}>
            Cancel
          </button>
          <button className="btn-blue" disabled={busy || loading} onClick={() => void onSave()}>
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 8, height: "100%", minHeight: 0 }}>
        <div className="toolbar" style={{ flex: "none" }}>
          <input
            className="form-input toolbar-search"
            placeholder="Search products…"
            value={search}
            autoFocus
            onChange={(e) => setSearch(e.target.value)}
          />
          <span className="toolbar-note">
            {isTake
              ? "Type what you counted. A row left blank is not counted and keeps its system figure. Nothing changes until the take is made current."
              : "Type the bags that arrived against each product. They are added to the count as soon as you save."}
          </span>
        </div>
        <DataTable
          columns={columns}
          rows={filtered}
          rowKey={(p) => p.productId}
          groupKey={(p) => String(p.categoryId)}
          groupLabel={(p) => p.category ?? "Uncategorised"}
          emptyText={loading ? "Loading…" : "No finished products"}
        />
      </div>
    </Modal>
  );
}
