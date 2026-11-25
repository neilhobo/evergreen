import { useState } from "react";
import Modal from "../../components/Modal";
import { messageDialog } from "../../components/confirmDialog";
import { addBagNote } from "../../api/stock";

const MAX_NOTE = 500;

interface Props {
  // The product the Bag History is filtered to, if any — the note is offered against it.
  product: { productId: number; label: string } | null;
  onClose: (saved: boolean) => void;
}

// Add Note — a free-text note that becomes a row in the Bag History. It moves no bags;
// it is there to explain the figures around it.
export default function BagNoteModal({ product, onClose }: Props) {
  const [note, setNote] = useState("");
  // Only offered when a product is selected in the grid; ticked by default.
  const [aboutProduct, setAboutProduct] = useState(product != null);
  const [busy, setBusy] = useState(false);
  const text = note.trim();

  async function save() {
    if (!text) return;
    setBusy(true);
    try {
      await addBagNote(text, product && aboutProduct ? product.productId : null);
      onClose(true);
    } catch (err) {
      void messageDialog("Failed to save the note.\n" + (err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Add Note"
      width={480}
      onClose={() => onClose(false)}
      footer={
        <>
          <span className="toolbar-note" style={{ marginRight: "auto" }}>
            {note.length} / {MAX_NOTE}
          </span>
          <button className="toolbar-btn" onClick={() => onClose(false)}>
            Cancel
          </button>
          <button className="btn-blue" disabled={busy || !text} onClick={() => void save()}>
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="form-field">
          <label className="form-label" htmlFor="bag-note-text">
            Note
          </label>
          <textarea
            id="bag-note-text"
            className="form-input"
            autoFocus
            rows={5}
            maxLength={MAX_NOTE}
            style={{ width: "100%", height: "auto", resize: "vertical", padding: 6 }}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        {product && (
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
            <input type="checkbox" checked={aboutProduct} onChange={(e) => setAboutProduct(e.target.checked)} />
            This note is about {product.label}
          </label>
        )}
        <div className="muted" style={{ fontSize: 11 }}>
          The note appears in the Bag History with your name and the time. It does not change any bag count.
        </div>
      </div>
    </Modal>
  );
}
