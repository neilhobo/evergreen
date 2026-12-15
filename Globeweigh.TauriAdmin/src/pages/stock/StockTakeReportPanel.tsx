import { useEffect, useMemo, useState } from "react";
import DataTable, { Column } from "../../components/DataTable";
import { messageDialog } from "../../components/confirmDialog";
import { fmtDateTime } from "../../format";
import { StockTake, StockTakeReport, StockTakeReportRow, getStockTakeReport } from "../../api/stock";
import { exportStockTakeReport } from "./exportStockTakeReport";

interface Props {
  take: StockTake; // a stock take that has been made current
}

type Filter = "all" | "diff" | "short" | "over" | "notCounted";

const diffOf = (r: StockTakeReportRow) => r.counted - r.systemBefore;
const signed = (n: number) => (n > 0 ? `+${n.toLocaleString()}` : n < 0 ? `−${(-n).toLocaleString()}` : "0");

const TESTS: Record<Filter, (r: StockTakeReportRow) => boolean> = {
  all: () => true,
  diff: (r) => diffOf(r) !== 0,
  short: (r) => diffOf(r) < 0 && !r.notCounted,
  over: (r) => diffOf(r) > 0,
  notCounted: (r) => r.notCounted,
};
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "diff", label: "Differences" },
  { id: "short", label: "Short" },
  { id: "over", label: "Over" },
  { id: "notCounted", label: "Not counted" },
];

// The right-hand panel for a made-current stock take: a variance report of what the
// system held at the take's location just before it against what was counted. Biggest
// difference first; the chips narrow the grid (and its totals) without re-fetching.
export default function StockTakeReportPanel({ take }: Props) {
  const [report, setReport] = useState<StockTakeReport | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setReport(null);
    setFilter("all");
    getStockTakeReport(take.id)
      .then((r) => {
        if (!cancelled) setReport(r);
      })
      .catch((err) => {
        if (!cancelled) void messageDialog("Failed to load the stock take report.\n" + (err as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [take.id]);

  const sorted = useMemo(
    () =>
      [...(report?.rows ?? [])].sort(
        (a, b) =>
          Math.abs(diffOf(b)) - Math.abs(diffOf(a)) || (a.description ?? "").localeCompare(b.description ?? ""),
      ),
    [report],
  );
  const shown = useMemo(() => sorted.filter(TESTS[filter]), [sorted, filter]);

  const stats = useMemo(() => {
    const sum = (rows: StockTakeReportRow[], f: (r: StockTakeReportRow) => number) => rows.reduce((s, r) => s + f(r), 0);
    const before = sum(sorted, (r) => r.systemBefore);
    const counted = sum(sorted, (r) => r.counted);
    const notCounted = sorted.filter(TESTS.notCounted);
    return {
      before,
      counted,
      diff: counted - before,
      pct: before > 0 ? ((counted - before) / before) * 100 : null,
      short: sum(sorted, (r) => Math.max(0, -diffOf(r))),
      over: sum(sorted, (r) => Math.max(0, diffOf(r))),
      countedProducts: sorted.length - notCounted.length,
      nMatched: sorted.filter((r) => diffOf(r) === 0).length,
      nShort: sorted.filter(TESTS.short).length,
      nOver: sorted.filter(TESTS.over).length,
      nNotCounted: notCounted.length,
      // The bar scale: the biggest difference on the take fills its half.
      maxDiff: Math.max(1, ...sorted.map((r) => Math.abs(diffOf(r)))),
    };
  }, [sorted]);

  const title = `Stock Take #${take.id} Report · ${take.locationName ?? ""}`;

  if (!report) {
    return (
      <div className="po-side str-panel" style={{ width: "auto", flex: 1, minWidth: 0 }}>
        <div className="str-head">
          <h3 className="str-title">{title}</h3>
        </div>
        <div className="muted str-loading">Loading…</div>
      </div>
    );
  }

  const diffClass = (d: number) => (d < 0 ? "str-short" : d > 0 ? "str-over" : "str-match");
  const columns: Column<StockTakeReportRow>[] = [
    {
      key: "description",
      header: "Product",
      render: (r) => (
        <>
          {r.description ?? `#${r.productId}`}
          {r.notCounted && <span className="stz-tag">Not counted</span>}
        </>
      ),
      footer: (rows) => `Total · ${rows.length.toLocaleString()} ${rows.length === 1 ? "product" : "products"}`,
    },
    { key: "size", header: "Size", fit: true, align: "right", render: (r) => r.size },
    {
      key: "systemBefore",
      header: "System Before",
      fit: true,
      align: "right",
      render: (r) => r.systemBefore.toLocaleString(),
      footer: (rows) => rows.reduce((s, r) => s + r.systemBefore, 0).toLocaleString(),
    },
    {
      key: "counted",
      header: "Counted",
      fit: true,
      align: "right",
      render: (r) => <strong>{r.counted.toLocaleString()}</strong>,
      footer: (rows) => rows.reduce((s, r) => s + r.counted, 0).toLocaleString(),
    },
    {
      key: "diff",
      header: "Difference",
      fit: true,
      align: "right",
      render: (r) => <strong className={diffClass(diffOf(r))}>{signed(diffOf(r))}</strong>,
      footer: (rows) => {
        const d = rows.reduce((s, r) => s + diffOf(r), 0);
        return <span className={diffClass(d)}>{signed(d)}</span>;
      },
    },
    {
      key: "bar",
      header: "Short ◂ ▸ Over",
      width: 190,
      align: "center",
      render: (r) => {
        const d = diffOf(r);
        const w = `${Math.round((Math.abs(d) / stats.maxDiff) * 100)}%`;
        return (
          <span className="str-bar" aria-hidden="true">
            <span className="str-bar-left">
              {d < 0 && <span className={r.notCounted ? "str-fill-zeroed" : "str-fill-short"} style={{ width: w }} />}
            </span>
            <span className="str-bar-axis" />
            <span className="str-bar-right">{d > 0 && <span className="str-fill-over" style={{ width: w }} />}</span>
          </span>
        );
      },
    },
  ];

  async function onExport() {
    setExporting(true);
    try {
      await exportStockTakeReport(report!, sorted);
    } catch (err) {
      void messageDialog("Failed to export.\n" + (err as Error).message);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="po-side str-panel" style={{ width: "auto", flex: 1, minWidth: 0 }}>
      <div className="str-head">
        <div className="str-head-text">
          <h3 className="str-title">{title}</h3>
          <div className="str-meta">
            {report.createdBy ? `Counted by ${report.createdBy} · ` : ""}created {fmtDateTime(report.dateCreated)}
            {report.dateMadeCurrentStock ? ` · made current ${fmtDateTime(report.dateMadeCurrentStock)}` : ""}
          </div>
        </div>
        <button className="toolbar-btn" disabled={exporting || sorted.length === 0} onClick={() => void onExport()}>
          {exporting ? "Exporting…" : "Export to Excel"}
        </button>
      </div>

      <div className="str-tiles">
        <div className="str-tile">
          <span className="str-tile-label">System before</span>
          <span className="str-tile-value">{stats.before.toLocaleString()}</span>
          <span className="str-tile-sub">
            pallets across {sorted.length.toLocaleString()} {sorted.length === 1 ? "product" : "products"}
          </span>
        </div>
        <div className="str-tile">
          <span className="str-tile-label">Counted</span>
          <span className="str-tile-value">{stats.counted.toLocaleString()}</span>
          <span className="str-tile-sub">
            pallets across {stats.countedProducts.toLocaleString()} {stats.countedProducts === 1 ? "product" : "products"}
          </span>
        </div>
        <div className={`str-tile ${stats.diff < 0 ? "str-tile-short" : stats.diff > 0 ? "str-tile-over" : ""}`}>
          <span className="str-tile-label">Difference</span>
          <span className="str-tile-value">
            {signed(stats.diff)}
            {stats.pct != null && <small> ({signed(Math.round(stats.pct * 10) / 10)}%)</small>}
          </span>
          <span className="str-tile-sub">
            {stats.short.toLocaleString()} short, {stats.over.toLocaleString()} over
          </span>
        </div>
        <div className="str-tile">
          <span className="str-tile-label">Products</span>
          <span
            className="str-split"
            role="img"
            aria-label={`${stats.nMatched} matched, ${stats.nShort} short, ${stats.nOver} over, ${stats.nNotCounted} not counted`}
          >
            {stats.nMatched > 0 && <span className="str-fill-match" style={{ flex: stats.nMatched }} />}
            {stats.nShort > 0 && <span className="str-fill-short" style={{ flex: stats.nShort }} />}
            {stats.nOver > 0 && <span className="str-fill-over" style={{ flex: stats.nOver }} />}
            {stats.nNotCounted > 0 && <span className="str-fill-zeroed" style={{ flex: stats.nNotCounted }} />}
          </span>
          <span className="str-tile-sub">
            {stats.nMatched} matched · {stats.nShort} short · {stats.nOver} over
            {stats.nNotCounted > 0 ? ` · ${stats.nNotCounted} not counted, set to 0` : ""}
          </span>
        </div>
      </div>

      <div className="str-chips">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            className={`str-chip${filter === f.id ? " on" : ""}`}
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
          >
            {f.label} <span>{sorted.filter(TESTS[f.id]).length.toLocaleString()}</span>
          </button>
        ))}
        <span className="str-chips-note">Biggest difference first</span>
      </div>

      <DataTable
        columns={columns}
        rows={shown}
        rowKey={(r) => r.productId}
        rowClass={(r) => (r.notCounted ? "stz-row" : undefined)}
        emptyText="No products"
      />

      <div className="str-foot">
        <strong>What making it current did:</strong> {report.markedOut.toLocaleString()} pallets marked out of stock
        {report.broughtBack != null ? ` · ${report.broughtBack.toLocaleString()} brought back into stock` : ""} ·{" "}
        {report.palletsCreated.toLocaleString()} placeholder pallets created.
        {report.isEstimated && (
          <>
            {" "}
            This take was made current before the system figures were recorded, so <em>System before</em> is rebuilt
            from the earlier stock takes, transfers and pallet dates.
          </>
        )}
      </div>
    </div>
  );
}
