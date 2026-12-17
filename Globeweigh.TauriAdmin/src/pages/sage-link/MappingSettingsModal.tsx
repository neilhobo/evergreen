import { useState } from "react";
import Modal from "../../components/Modal";
import { messageDialog } from "../../components/confirmDialog";
import { setSageMappingCategoryOrder, SageMappingCategory } from "../../api/sage";

// Sage Link > Products > the settings cog: the order the categories are listed in on the
// mapping grid. Move a category up or down, then Save; the order is shared by everyone and
// only affects this grid.
export default function MappingSettingsModal({
  categories,
  onClose,
}: {
  categories: SageMappingCategory[];
  onClose: (saved: boolean) => void;
}) {
  const [order, setOrder] = useState(categories);
  const [busy, setBusy] = useState(false);

  function move(index: number, by: number) {
    const to = index + by;
    if (to < 0 || to >= order.length) return;
    const next = [...order];
    [next[index], next[to]] = [next[to], next[index]];
    setOrder(next);
  }

  function alphabetical() {
    setOrder([...order].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")));
  }

  async function save() {
    setBusy(true);
    try {
      await setSageMappingCategoryOrder(order.map((c) => c.id));
      onClose(true);
    } catch (err) {
      void messageDialog("Could not save the category order.\n" + (err as Error).message);
      setBusy(false);
    }
  }

  const changed = order.some((c, i) => c.id !== categories[i]?.id);

  return (
    <Modal
      title="Product list settings"
      width={460}
      onClose={() => onClose(false)}
      footer={
        <>
          <button className="toolbar-btn" onClick={alphabetical} disabled={busy}>
            A to Z
          </button>
          <span className="sl-imp-foot-note" />
          <button className="toolbar-btn" onClick={() => onClose(false)}>
            Cancel
          </button>
          <button className="btn-blue" disabled={busy || !changed} onClick={() => void save()}>
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div className="sl-set">
        <p className="sl-set-intro">The order the categories appear in on the product list. Use the arrows to move one.</p>
        <div className="sl-set-list">
          {order.map((c, i) => (
            <div key={c.id} className="sl-set-row">
              <span className="sl-set-pos">{i + 1}</span>
              <span className="sl-set-name">{c.name ?? "No category"}</span>
              {c.hidden && <span className="sl-set-tag">hidden</span>}
              <span className="sl-set-count">
                {c.products} product{c.products === 1 ? "" : "s"}
              </span>
              <button className="sl-set-move" title="Move up" disabled={i === 0 || busy} onClick={() => move(i, -1)}>
                ▲
              </button>
              <button
                className="sl-set-move"
                title="Move down"
                disabled={i === order.length - 1 || busy}
                onClick={() => move(i, 1)}
              >
                ▼
              </button>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
