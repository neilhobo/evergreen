import { useEffect, useMemo, useRef, useState } from "react";
import { messageDialog } from "../../../components/confirmDialog";
import { HaulierRow, getHauliers } from "../../../api/hauliers";
import {
  LidlOrderRow,
  LidlOrderUpdateInput,
  LidlSetup,
  getLidlOrders,
  getLidlSetup,
  getLidlSummary,
  lidlUpdateOf,
  updateLidlOrder,
} from "../../../api/lidl";
import { fmtDateTime } from "../../../format";
import { LidlOrderModal, LidlSlotModal } from "./LidlDialogs";
import LidlSetupModal from "./LidlSetupModal";
import "../../../styles/LedgerGrid.css";
import "./Lidl.css";

interface Props {
  /** Send the order confirmation for an order: DispatchPage owns that dialog. */
  onEmailOrder: (dispatchOrderId: number) => void;
  /** Open the load detail panel, which DispatchPage also owns (it covers the whole card). */
  onViewLoad: (loadId: number) => void;
  /** Bumped by DispatchPage when something this grid shows changed elsewhere (an email sent). */
  refreshKey: number;
}

type Missing = "invoice" | "haulier" | "slot" | "paperwork";

const errorText = (err: unknown) => (err as Error)?.message || "Something went wrong.";

// "Mon 1 Mar": the day matters as much as the date when booking a lorry. Read from the date
// part only, so a UTC-vs-BST shift cannot move it a day.
function fmtDay(iso: string | null): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "";
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

const thisYear = new Date().getFullYear();

// What a row is still missing, in the words of the chips above the grid.
const missingOf = (r: LidlOrderRow): Missing[] => [
  ...(!r.invoiceDone ? (["invoice"] as const) : []),
  ...(!r.haulierDone ? (["haulier"] as const) : []),
  ...(!r.slotDone ? (["slot"] as const) : []),
  ...(r.dateDispatched && !r.paperworkReturned ? (["paperwork"] as const) : []),
];

// Dispatch > Lidl: the office's Lidl tracker spreadsheet as a grid. One row per order (a full
// load), in the spreadsheet's five coloured sections; every gap is a dashed button that fills
// in place. Each row is also an ordinary order on Open Orders: the Loading section is never
// typed, it is read from the load the order goes on.
export default function LidlOrdersPanel({ onEmailOrder, onViewLoad, refreshKey }: Props) {
  const [setup, setSetup] = useState<LidlSetup | null>(null);
  const [lineId, setLineId] = useState(0);
  const [openCounts, setOpenCounts] = useState<Record<number, number>>({});
  const [rows, setRows] = useState<LidlOrderRow[]>([]);
  const [hauliers, setHauliers] = useState<HaulierRow[]>([]);
  const [scope, setScope] = useState<"open" | "year">("open");
  const [year, setYear] = useState(thisYear);
  const [search, setSearch] = useState("");
  const [only, setOnly] = useState<Missing | null>(null);
  const [loading, setLoading] = useState(false);

  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<LidlOrderRow | null>(null);
  const [slotFor, setSlotFor] = useState<LidlOrderRow | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  // The one cell being typed in: the invoice number or the haulier of a row.
  const [cell, setCell] = useState<{ id: number; field: "invoice" | "haulier"; text: string } | null>(null);
  const savingCell = useRef(false);

  useEffect(() => {
    getLidlSetup()
      .then((s) => {
        setSetup(s);
        setLineId((cur) => cur || s.lines[0]?.id || 0);
      })
      .catch((err) => void messageDialog("Failed to load the Lidl setup.\n" + errorText(err)));
    getHauliers()
      .then((all) =>
        setHauliers(all.filter((h) => h.name?.trim()).sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""))),
      )
      .catch(() => {
        // The grid still shows who is assigned; only the picker is empty.
      });
  }, []);

  async function refresh() {
    if (!lineId) return;
    setLoading(true);
    try {
      const [list, summary] = await Promise.all([
        getLidlOrders(lineId, scope === "year" ? year : undefined),
        getLidlSummary(),
      ]);
      setRows(list);
      setOpenCounts(Object.fromEntries(summary.map((s) => [s.lineId, s.open])));
    } catch (err) {
      void messageDialog("Failed to load the Lidl orders.\n" + errorText(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setOnly(null);
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineId, scope, year, refreshKey]);

  const line = setup?.lines.find((l) => l.id === lineId) ?? null;

  // A saved row replaces its old self where it is: a row that has just become complete stays
  // on the Open list (showing Done) until the next refresh, so it does not vanish under the
  // cursor.
  function adopt(saved: LidlOrderRow) {
    setRows((cur) => (cur.some((r) => r.id === saved.id) ? cur.map((r) => (r.id === saved.id ? saved : r)) : [...cur, saved]));
    void getLidlSummary()
      .then((summary) => setOpenCounts(Object.fromEntries(summary.map((s) => [s.lineId, s.open]))))
      .catch(() => {});
  }

  async function save(row: LidlOrderRow, patch: Partial<LidlOrderUpdateInput>) {
    try {
      adopt(await updateLidlOrder(row.id, lidlUpdateOf(row, patch)));
    } catch (err) {
      void messageDialog(errorText(err));
    }
  }

  // text: the value to save when it is not the one in state yet (a select saves on change).
  async function commitCell(text?: string) {
    if (!cell || savingCell.current) return;
    const row = rows.find((r) => r.id === cell.id);
    const c = text == null ? cell : { ...cell, text };
    setCell(null);
    if (!row) return;
    savingCell.current = true;
    try {
      if (c.field === "invoice") {
        const text = c.text.trim();
        if (text !== (row.invoiceNo ?? "")) await save(row, { invoiceNo: text || null });
      } else {
        const id = Number(c.text);
        if (id !== row.haulierId) await save(row, { haulierId: id });
      }
    } finally {
      savingCell.current = false;
    }
  }

  const term = search.trim().toLowerCase();
  const shown = useMemo(
    () =>
      rows.filter(
        (r) =>
          (!only || missingOf(r).includes(only)) &&
          (!term ||
            [r.poNumber, String(r.orderNo), r.depotName, r.invoiceNo, r.haulierName, r.tsmReference, r.trailerNo].some(
              (v) => v?.toLowerCase().includes(term),
            )),
      ),
    [rows, only, term],
  );

  const counts = useMemo(() => {
    const c: Record<Missing, number> = { invoice: 0, haulier: 0, slot: 0, paperwork: 0 };
    rows.forEach((r) => missingOf(r).forEach((m) => c[m]++));
    return c;
  }, [rows]);

  const chip = (key: Missing, cls: string, one: string, many: string) =>
    counts[key] > 0 && (
      <button
        type="button"
        className={`lidl-chip ${cls}`}
        aria-pressed={only === key}
        title={only === key ? "Show every order" : "Show only these"}
        onClick={() => setOnly(only === key ? null : key)}
      >
        {counts[key]} {counts[key] === 1 ? one : many}
      </button>
    );

  if (!setup) return <div className="lg-page" />;

  const cantOrder = !line ? "" : line.productId <= 0 ? `${line.name} has no product yet: pick it in Setup.` : "";

  return (
    <div className="lg-page">
      <div className="lg-tb">
        <div className="lg-seg" role="group" aria-label="Order line">
          {setup.lines.map((l) => (
            <button key={l.id} type="button" aria-pressed={l.id === lineId} onClick={() => setLineId(l.id)}>
              {l.name}
              {openCounts[l.id] ? ` (${openCounts[l.id]})` : ""}
            </button>
          ))}
        </div>
        <div className="lg-seg" role="group" aria-label="Which orders">
          <button type="button" aria-pressed={scope === "open"} onClick={() => setScope("open")}>
            Open
          </button>
          <button type="button" aria-pressed={scope === "year"} onClick={() => setScope("year")}>
            Whole year
          </button>
        </div>
        {scope === "year" && (
          <label>
            Year
            <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {[thisYear + 1, thisYear, thisYear - 1, thisYear - 2].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
        )}
        <input
          type="search"
          placeholder="Search PO, invoice, haulier…"
          aria-label="Search the Lidl orders"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {loading && <span className="lg-tb-note">Loading…</span>}
        <span className="lg-sp" />
        {cantOrder && <span className="lg-tb-note">{cantOrder}</span>}
        <button className="lg-btn" onClick={() => setShowSetup(true)}>
          Setup
        </button>
        <button className="lg-btn" onClick={() => void refresh()} disabled={loading}>
          Refresh
        </button>
        <button className="lg-btn blue" disabled={!line || !!cantOrder} onClick={() => setAdding(true)}>
          New Lidl order
        </button>
      </div>

      <div className="lg-body">
        <div className="lidl-missing">
          {counts.invoice + counts.haulier + counts.slot + counts.paperwork > 0 ? (
            <>
              <b>Still missing:</b>
              {chip("slot", "s", "delivery slot", "delivery slots")}
              {chip("invoice", "i", "invoice", "invoices")}
              {chip("haulier", "h", "haulier", "hauliers")}
              {chip("paperwork", "l", "paperwork back", "paperwork back")}
              <span>Click a dashed gap in the grid to fill it.</span>
            </>
          ) : (
            <span>{rows.length > 0 ? "Nothing is missing on these orders." : ""}</span>
          )}
        </div>

        <div className="lg-grid-wrap">
          <table className="lg-grid lidl-grid">
            <thead>
              <tr className="bands">
                <th className="o" colSpan={4}>
                  Order details
                </th>
                <th className="i" colSpan={2}>
                  Invoice
                </th>
                <th className="h">Haulier</th>
                <th className="s" colSpan={3}>
                  Delivery slot
                </th>
                <th className="l" colSpan={4}>
                  Loading
                </th>
                <th className="o" />
              </tr>
              <tr className="cols">
                <th className="o">Lidl PO no.</th>
                <th className="o">Depot</th>
                <th className="o">Wanted</th>
                <th className="o">Pallets</th>
                <th className="i">Inv no.</th>
                <th className="i">Emailed</th>
                <th className="h">Haulier</th>
                <th className="s">Date and time</th>
                <th className="s">TSM reference</th>
                <th className="s">Linked</th>
                <th className="l">Load</th>
                <th className="l">Trailer</th>
                <th className="l">Del. note</th>
                <th className="l">Paperwork</th>
                <th className="o">Complete</th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 && (
                <tr>
                  <td className="lg-empty" colSpan={15}>
                    {loading
                      ? "Loading…"
                      : rows.length > 0
                        ? "No orders match."
                        : scope === "open"
                          ? `No open ${line?.name ?? "Lidl"} orders. New Lidl order starts one from its PO number.`
                          : `No ${line?.name ?? "Lidl"} orders in ${year}.`}
                  </td>
                </tr>
              )}
              {shown.map((r) => {
                const sent = !!r.dateDispatched;
                return (
                  <tr key={r.id}>
                    <td className="mono po">
                      <button
                        type="button"
                        className="lidl-val"
                        title={`Order ${r.orderNo}${r.onHold ? " (on hold)" : ""}: change the order details`}
                        onClick={() => setEditing(r)}
                      >
                        {r.poNumber || `Order ${r.orderNo}`}
                      </button>
                    </td>
                    <td>{r.depotName}</td>
                    <td>{fmtDay(r.deliveryDate) || "ASAP"}</td>
                    <td title={r.lidlProductNo ? `Lidl product no. ${r.lidlProductNo}` : undefined}>
                      {r.pallets}
                      {r.upp > 0 && <span className="lidl-mu"> × {r.upp}</span>}
                    </td>

                    <td className="i mono">
                      {cell?.id === r.id && cell.field === "invoice" ? (
                        <input
                          className="lidl-cell-in"
                          aria-label={`Invoice number for PO ${r.poNumber}`}
                          autoFocus
                          value={cell.text}
                          onChange={(e) => setCell({ ...cell, text: e.target.value })}
                          onBlur={() => void commitCell()}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void commitCell();
                            if (e.key === "Escape") {
                              e.stopPropagation();
                              setCell(null);
                            }
                          }}
                        />
                      ) : r.invoiceNo ? (
                        <button
                          type="button"
                          className="lidl-val"
                          title="Change the invoice number"
                          onClick={() => setCell({ id: r.id, field: "invoice", text: r.invoiceNo ?? "" })}
                        >
                          {r.invoiceNo}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="lidl-gap"
                          onClick={() => setCell({ id: r.id, field: "invoice", text: "" })}
                        >
                          Add
                        </button>
                      )}
                    </td>
                    <td className="i">
                      {r.emailedAt ? (
                        <button
                          type="button"
                          className="lidl-val lidl-ok"
                          title={`Order confirmation emailed ${fmtDateTime(r.emailedAt)} to ${r.emailedTo}. Click to send it again.`}
                          onClick={() => onEmailOrder(r.dispatchOrderId)}
                        >
                          {fmtDay(r.emailedAt)}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="lidl-gap"
                          title="Email the order confirmation to Lidl"
                          onClick={() => onEmailOrder(r.dispatchOrderId)}
                        >
                          Send
                        </button>
                      )}
                    </td>

                    <td className="h">
                      {cell?.id === r.id && cell.field === "haulier" ? (
                        <select
                          className="lidl-cell-in"
                          aria-label={`Haulier for PO ${r.poNumber}`}
                          autoFocus
                          value={cell.text}
                          onChange={(e) => void commitCell(e.target.value)}
                          onBlur={() => void commitCell()}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void commitCell();
                            if (e.key === "Escape") {
                              e.stopPropagation();
                              setCell(null);
                            }
                          }}
                        >
                          <option value={0}>Not assigned</option>
                          {hauliers.map((h) => (
                            <option key={h.id} value={h.id}>
                              {h.name}
                            </option>
                          ))}
                        </select>
                      ) : sent ? (
                        r.haulierName
                      ) : r.haulierName ? (
                        <button
                          type="button"
                          className="lidl-val"
                          title="Change the haulier"
                          onClick={() => setCell({ id: r.id, field: "haulier", text: String(r.haulierId) })}
                        >
                          {r.haulierName}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="lidl-gap"
                          onClick={() => setCell({ id: r.id, field: "haulier", text: "0" })}
                        >
                          Assign
                        </button>
                      )}
                    </td>

                    <td className="s">
                      {r.slotDate ? (
                        <button type="button" className="lidl-val" title="Change the slot" onClick={() => setSlotFor(r)}>
                          {fmtDay(r.slotDate)}
                          {r.slotTime ? `, ${r.slotTime}` : ""}
                        </button>
                      ) : (
                        <button type="button" className="lidl-gap" onClick={() => setSlotFor(r)}>
                          Book slot
                        </button>
                      )}
                    </td>
                    <td className="s mono">
                      {r.tsmReference ? (
                        <button type="button" className="lidl-val" title="Change the slot" onClick={() => setSlotFor(r)}>
                          {r.tsmReference}
                        </button>
                      ) : r.slotDate ? (
                        <button type="button" className="lidl-gap" onClick={() => setSlotFor(r)}>
                          Add
                        </button>
                      ) : null}
                    </td>
                    <td className="s">
                      {(r.slotDate || r.tsmReference) && (
                        <button type="button" className="lidl-val" title="Change the slot" onClick={() => setSlotFor(r)}>
                          {r.linked || "No"}
                        </button>
                      )}
                    </td>

                    <td className="l">
                      {r.loadId ? (
                        <>
                          <button
                            type="button"
                            className="link-btn"
                            title="View the load"
                            onClick={() => onViewLoad(r.loadId!)}
                          >
                            {r.loadId}
                          </button>
                          {!sent && r.pickedQuantity > 0 && (
                            <span className="lidl-mu">
                              {" "}
                              {r.pickedQuantity}/{r.pallets}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="lidl-mu">{r.onHold ? "On hold" : "Not on a load"}</span>
                      )}
                    </td>
                    <td className="l">{r.trailerNo}</td>
                    <td className="l mono">{r.orderNo}</td>
                    <td className="l">
                      {sent ? (
                        <label title="The signed paperwork has come back">
                          <input
                            type="checkbox"
                            checked={r.paperworkReturned}
                            onChange={(e) => void save(r, { paperworkReturned: e.target.checked })}
                          />{" "}
                          {r.paperworkReturned ? <span className="lidl-ok">Back</span> : "Back?"}
                        </label>
                      ) : null}
                    </td>

                    <td>
                      <span
                        className={`lidl-done ${r.complete ? "all" : r.ready ? "ready" : r.stepsDone <= 1 ? "new" : "part"}`}
                        title={
                          r.complete
                            ? "All five sections are complete"
                            : r.ready
                              ? "Everything is in place: it is waiting to be loaded"
                              : sent && !r.paperworkReturned && r.stepsDone === 4
                                ? "Gone: waiting on the paperwork"
                                : `${r.stepsDone} of 5 sections complete`
                        }
                      >
                        {r.complete ? "Done" : r.ready ? "Ready" : `${r.stepsDone} of 5`}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="lidl-foot">
          <span>The green Loading columns are never typed: they come from the load the order goes on.</span>
          <span>Every row is also an ordinary order on Open Orders.</span>
        </div>
      </div>

      {adding && line && (
        <LidlOrderModal
          line={line}
          depots={setup.depots}
          hauliers={hauliers}
          onClose={(saved) => {
            setAdding(false);
            if (saved) adopt(saved);
          }}
        />
      )}
      {editing && line && (
        <LidlOrderModal
          line={line}
          depots={setup.depots}
          hauliers={hauliers}
          row={editing}
          onClose={(saved) => {
            setEditing(null);
            if (saved) adopt(saved);
          }}
        />
      )}
      {slotFor && (
        <LidlSlotModal
          row={slotFor}
          onClose={(saved) => {
            setSlotFor(null);
            if (saved) adopt(saved);
          }}
        />
      )}
      {showSetup && (
        <LidlSetupModal
          setup={setup}
          onChange={(next) => {
            setSetup(next);
            if (!next.lines.some((l) => l.id === lineId)) setLineId(next.lines[0]?.id ?? 0);
          }}
          onClose={() => setShowSetup(false)}
        />
      )}
    </div>
  );
}
