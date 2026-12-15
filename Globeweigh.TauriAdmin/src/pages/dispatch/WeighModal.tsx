import { useEffect, useState } from "react";
import Modal from "../../components/Modal";
import { messageDialog } from "../../components/confirmDialog";
import { getPreviousWeighOut, weighIn, weighOut, type PreviousWeighOut } from "../../api/dispatch";
import { getLiveWeight } from "../../api/gateBarrier";
import { fmtDateTime, fmtQty, toDateTimeInput } from "../../format";

const WEIGHT_POLL_MS = 1000;

interface Props {
  recordId: number;
  mode: "in" | "out";
  onClose: (saved: boolean) => void;
}

// Weigh-in / weigh-out: shows the live weighbridge reading (polled like the
// Weighbridge Records page) with a "Use live weight" button + manual entry.
//
// Weighing out a load that was Un-completed is a different question: the lorry is usually long
// gone, so there is nothing on the bridge to read. The dialog then says what the load weighed
// out at before and offers to put that back as it was, or to type a weight and a date/time.
export default function WeighModal({ recordId, mode, onClose }: Props) {
  const [live, setLive] = useState("—");
  const [liveStale, setLiveStale] = useState(true);
  const [weight, setWeight] = useState("");
  const [busy, setBusy] = useState(false);
  // undefined = still asking; null = the load has no earlier weigh-out (the ordinary dialog).
  const [previous, setPrevious] = useState<PreviousWeighOut | null | undefined>(mode === "out" ? undefined : null);
  const [choice, setChoice] = useState<"previous" | "manual">("previous");
  const [when, setWhen] = useState(() => toDateTimeInput(new Date().toISOString()));

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      const r = await getLiveWeight();
      if (cancelled) return;
      if (r && r.isConnected && r.ageMs >= 0 && r.ageMs < 5000) {
        setLive(r.weight || "0");
        setLiveStale(false);
      } else {
        setLiveStale(true);
      }
    };
    void tick();
    const id = setInterval(tick, WEIGHT_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (mode !== "out") return;
    let cancelled = false;
    getPreviousWeighOut(recordId)
      .then((p) => {
        if (!cancelled) setPrevious(p && p.weightOut > 0 ? p : null);
      })
      // Not being able to ask must not stop a weigh-out: fall back to the ordinary dialog.
      .catch(() => {
        if (!cancelled) setPrevious(null);
      });
    return () => {
      cancelled = true;
    };
  }, [recordId, mode]);

  function useLive() {
    if (liveStale) return;
    setWeight(String(Math.round(Number(live)) || 0));
  }

  async function onSave() {
    const usePrevious = previous != null && choice === "previous";
    const w = usePrevious ? previous.weightOut : parseInt(weight, 10);
    if (!usePrevious && (!Number.isFinite(w) || weight.trim() === "")) {
      void messageDialog("Please enter a weight.");
      return;
    }
    // Only an Un-completed load carries a date/time; any other weigh-out is stamped now.
    let at: string | undefined;
    if (usePrevious) at = previous.dateWeightOut;
    else if (previous != null) {
      if (!when) {
        void messageDialog("Please enter the weigh-out date and time.");
        return;
      }
      at = `${when}:00`;
    }
    setBusy(true);
    try {
      if (mode === "in") await weighIn(recordId, w);
      else await weighOut(recordId, w, at);
      onClose(true);
    } catch (err) {
      void messageDialog("Failed to save.\n" + (err as Error).message);
      setBusy(false);
    }
  }

  const manualFields = (
    <>
      <div className="form-field">
        <label className="form-label">Live Weight</label>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className={`wb-weight-value${liveStale ? " stale" : ""}`} style={{ fontSize: 22 }}>
            {live}
          </span>
          <span className="wb-weight-unit">Kg</span>
          <span className="spacer" />
          <button className="toolbar-btn" disabled={liveStale} onClick={useLive}>
            Use live weight
          </button>
        </div>
      </div>
      <div className="form-field">
        <label className="form-label">Weight (Kg) *</label>
        <input
          className="form-input"
          type="number"
          autoFocus
          value={weight}
          onChange={(e) => setWeight(e.target.value)}
        />
      </div>
    </>
  );

  return (
    <Modal
      title={mode === "in" ? "Weigh In" : "Weigh Out"}
      width={previous ? 500 : 440}
      onClose={() => onClose(false)}
      footer={
        <>
          <button className="toolbar-btn" onClick={() => onClose(false)}>
            Cancel
          </button>
          <button className="btn-blue" disabled={busy || previous === undefined} onClick={onSave}>
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      {previous === undefined ? (
        <div className="wo-loading">Checking the load…</div>
      ) : previous === null ? (
        manualFields
      ) : (
        <>
          <div className="wo-notice">
            <strong>This load was un-completed.</strong> It was weighed out before at{" "}
            <strong>{fmtQty(previous.weightOut)} kg</strong> on{" "}
            <strong>{fmtDateTime(previous.dateWeightOut)}</strong>, and un-completed on{" "}
            {fmtDateTime(previous.uncompletedAt)}
            {previous.uncompletedBy ? ` by ${previous.uncompletedBy}` : ""}.
          </div>

          <label className={`wo-option${choice === "previous" ? " selected" : ""}`}>
            <input
              type="radio"
              name="wo-choice"
              checked={choice === "previous"}
              onChange={() => setChoice("previous")}
            />
            <span className="wo-option-body">
              <span className="wo-option-title">Use the previous weigh-out</span>
              <span className="wo-option-detail">
                {fmtQty(previous.weightOut)} kg · {fmtDateTime(previous.dateWeightOut)}
              </span>
            </span>
          </label>

          <label className={`wo-option${choice === "manual" ? " selected" : ""}`}>
            <input
              type="radio"
              name="wo-choice"
              checked={choice === "manual"}
              onChange={() => setChoice("manual")}
            />
            <span className="wo-option-body">
              <span className="wo-option-title">Enter a new weight and date/time</span>
              <span className="wo-option-detail">Replaces both the weight and when it was weighed out.</span>
            </span>
          </label>

          {choice === "manual" && (
            <div className="wo-manual">
              {manualFields}
              <div className="form-field">
                <label className="form-label">Weigh Out Date/Time *</label>
                <input
                  className="form-input"
                  type="datetime-local"
                  value={when}
                  onChange={(e) => setWhen(e.target.value)}
                />
              </div>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
