import { useMemo, useState } from "react";
import Modal from "../../../components/Modal";
import { messageDialog } from "../../../components/confirmDialog";
import { HaulierRow } from "../../../api/hauliers";
import {
  LidlDepot,
  LidlLine,
  LidlOrderRow,
  createLidlOrder,
  lidlUpdateOf,
  readLidlPo,
  updateLidlOrder,
} from "../../../api/lidl";

// Where Lidl's slots are booked (named on every Lidl PO).
const TRANSPORT_PLANNER = "https://lidl.dctransportplanner.com";

const errorText = (err: unknown) => (err as Error)?.message || "Something went wrong.";

interface OrderProps {
  line: LidlLine;
  depots: LidlDepot[];
  hauliers: HaulierRow[];
  /** The row being edited; none = a new order. */
  row?: LidlOrderRow;
  onClose: (saved: LidlOrderRow | null) => void;
}

// New Lidl order / edit its order details. A new order needs little more than the PO number:
// "2569 280726 01" already says which Lidl company (so which depots) and the day it is wanted,
// and the line supplies the product and the full load. Saving makes an ordinary open order.
export function LidlOrderModal({ line, depots, hauliers, row, onClose }: OrderProps) {
  const lineDepots = useMemo(
    () => depots.filter((d) => line.depotCodes.some((c) => c.toLowerCase() === d.code.toLowerCase())),
    [depots, line],
  );
  const [po, setPo] = useState(row?.poNumber ?? "");
  const [depotId, setDepotId] = useState(row?.depotId ?? 0);
  const [date, setDate] = useState(row?.deliveryDate?.slice(0, 10) ?? "");
  // Once the date or depot is set by hand the PO number stops driving it.
  const [dateTouched, setDateTouched] = useState(!!row);
  const [depotTouched, setDepotTouched] = useState(!!row);
  const [pallets, setPallets] = useState(String(row?.pallets ?? line.pallets));
  const [haulierId, setHaulierId] = useState(row?.haulierId ?? 0);
  const [productNo, setProductNo] = useState(row ? (row.lidlProductNo ?? "") : (line.lidlProductNo ?? ""));
  const [busy, setBusy] = useState(false);

  const dispatched = !!row?.dateDispatched;
  const onLoad = !!row?.loadId;

  const read = readLidlPo(po);
  // The depots the PO's supplier number allows. None matching = the number is not one of
  // Lidl's (or is half typed): offer them all rather than an empty list.
  const matching = lineDepots.filter((d) => d.supplierNo === read.supplierNo);
  const offered = matching.length > 0 ? matching : lineDepots;

  function onPo(value: string) {
    setPo(value);
    const r = readLidlPo(value);
    if (!dateTouched && r.deliveryDate) setDate(r.deliveryDate);
    if (!depotTouched) {
      const m = lineDepots.filter((d) => d.supplierNo === r.supplierNo);
      // One depot fits: it is that one. More than one: the user says which.
      setDepotId(m.length === 1 ? m[0].id : m.some((d) => d.id === depotId) ? depotId : 0);
    }
  }

  const depot = lineDepots.find((d) => d.id === depotId);
  const palletCount = Number(pallets);
  const valid =
    po.trim().length > 0 && !!depot && !!date && Number.isInteger(palletCount) && palletCount >= 1 && palletCount <= 99;

  async function save() {
    if (!valid || !depot) return;
    setBusy(true);
    try {
      const saved = row
        ? await updateLidlOrder(
            row.id,
            lidlUpdateOf(row, {
              poNumber: po.trim(),
              deliveryDate: date,
              depotId: depot.id,
              pallets: palletCount,
              haulierId,
              lidlProductNo: productNo.trim() || null,
            }),
          )
        : await createLidlOrder({
            lineId: line.id,
            depotId: depot.id,
            poNumber: po.trim(),
            deliveryDate: date,
            pallets: palletCount,
            haulierId,
            lidlProductNo: productNo.trim() || null,
          });
      onClose(saved);
    } catch (err) {
      void messageDialog(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={row ? `Lidl order ${row.orderNo}: order details` : `New Lidl order: ${line.name}`}
      width={560}
      draggable
      onClose={() => onClose(null)}
      footer={
        <>
          <button className="toolbar-btn" onClick={() => onClose(null)}>
            Cancel
          </button>
          <button className="btn-blue" disabled={busy || !valid} onClick={() => void save()}>
            {busy ? "Saving…" : row ? "Save" : "Create order"}
          </button>
        </>
      }
    >
      <div className="lidl-form">
        <label className="wide">
          Lidl PO number
          <input
            className="form-input"
            value={po}
            autoFocus
            disabled={dispatched}
            placeholder="e.g. 256928072601"
            onChange={(e) => onPo(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void save()}
          />
        </label>
        <label>
          Deliver to
          <select
            className="form-input"
            value={depotId}
            disabled={dispatched || onLoad}
            onChange={(e) => {
              setDepotId(Number(e.target.value));
              setDepotTouched(true);
            }}
          >
            <option value={0}>Choose the depot…</option>
            {offered.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Wanted on
          <input
            className="form-input"
            type="date"
            value={date}
            disabled={dispatched}
            onChange={(e) => {
              setDate(e.target.value);
              setDateTouched(true);
            }}
          />
        </label>
        <label>
          Pallets
          <input
            className="form-input"
            type="number"
            min={1}
            max={99}
            value={pallets}
            disabled={dispatched || onLoad}
            onChange={(e) => setPallets(e.target.value)}
          />
        </label>
        <label>
          Lidl product no.
          <input className="form-input" value={productNo} onChange={(e) => setProductNo(e.target.value)} />
        </label>
        <label className="wide">
          Haulier (can be left until later)
          <select
            className="form-input"
            value={haulierId}
            disabled={dispatched}
            onChange={(e) => setHaulierId(Number(e.target.value))}
          >
            <option value={0}>Not assigned yet</option>
            {hauliers.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="lidl-hint">
        {line.productDescription ?? "No product"} · {line.upp} per pallet
        {depot && (
          <>
            {" "}
            · {depot.customerName}, {depot.address}
          </>
        )}
      </p>
      {!row && (
        <p className="lidl-hint">
          The depot and date are read from the PO number. The order is made as a normal open order, so it is on Open
          Orders straight away.
        </p>
      )}
      {row && (dispatched || onLoad) && (
        <p className="lidl-hint warn">
          {dispatched
            ? "This order has been dispatched: only the Lidl product number can be changed here."
            : "This order is on a load: take it off the load to change the depot or the pallets."}
        </p>
      )}
    </Modal>
  );
}

interface SlotProps {
  row: LidlOrderRow;
  onClose: (saved: LidlOrderRow | null) => void;
}

// The delivery slot, as booked on Lidl's DC Transport Planner: its day and time, the TSM
// reference the planner gives back, and what the delivery is linked with.
export function LidlSlotModal({ row, onClose }: SlotProps) {
  const [date, setDate] = useState(row.slotDate?.slice(0, 10) ?? row.deliveryDate?.slice(0, 10) ?? "");
  const [time, setTime] = useState(row.slotTime ?? "");
  const [ref, setRef] = useState(row.tsmReference ?? "");
  const [linked, setLinked] = useState(row.linked ?? "No");
  const [busy, setBusy] = useState(false);

  // The planner's references read DEPOT_ddmmyy + three digits (NUT_270226843).
  const refHint = useMemo(() => {
    if (!date || !row.depotCode) return "";
    const [y, m, d] = date.split("-");
    return `${row.depotCode}_${d}${m}${y.slice(2)}…`;
  }, [date, row.depotCode]);

  async function save() {
    setBusy(true);
    try {
      onClose(
        await updateLidlOrder(
          row.id,
          lidlUpdateOf(row, {
            slotDate: date || null,
            slotTime: time.trim() || null,
            tsmReference: ref.trim() || null,
            linked: linked.trim() || null,
          }),
        ),
      );
    } catch (err) {
      void messageDialog(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Delivery slot: PO ${row.poNumber ?? row.orderNo}`}
      width={520}
      draggable
      onClose={() => onClose(null)}
      footer={
        <>
          <button className="toolbar-btn" onClick={() => onClose(null)}>
            Cancel
          </button>
          <button className="btn-blue" disabled={busy} onClick={() => void save()}>
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div className="lidl-form">
        <label>
          Slot date
          <input className="form-input" type="date" value={date} autoFocus onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          Slot time
          <input
            className="form-input"
            value={time}
            placeholder="e.g. 9.00am"
            onChange={(e) => setTime(e.target.value)}
          />
        </label>
        <label className="wide">
          TSM reference
          <input
            className="form-input"
            value={ref}
            placeholder={refHint}
            onChange={(e) => setRef(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void save()}
          />
        </label>
        <label className="wide">
          Linked
          <input
            className="form-input"
            value={linked}
            list="lidl-linked-choices"
            onChange={(e) => setLinked(e.target.value)}
          />
          <datalist id="lidl-linked-choices">
            <option value="No" />
            <option value="Yes" />
            <option value="Above" />
            <option value="Below" />
            <option value="Bark" />
            <option value="Compost" />
          </datalist>
        </label>
      </div>
      <p className="lidl-hint">
        {row.depotName} · wanted {row.deliveryDate ? new Date(row.deliveryDate).toLocaleDateString("en-GB") : "ASAP"} ·
        book the slot on{" "}
        <a href={TRANSPORT_PLANNER} target="_blank" rel="noreferrer">
          lidl.dctransportplanner.com
        </a>
        , then copy its reference in here.
      </p>
      <p className="lidl-hint">The slot counts as done once it has a date and a TSM reference.</p>
    </Modal>
  );
}
