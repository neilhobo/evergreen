import { useEffect, useState } from "react";
import Modal from "../../../components/Modal";
import { confirmDialog, messageDialog } from "../../../components/confirmDialog";
import { FINISHED_PRODUCT_TYPE_ID, Product, getProducts } from "../../../api/products";
import {
  LidlDepot,
  LidlLine,
  LidlLineInput,
  LidlSetup,
  addLidlLine,
  deleteLidlLine,
  updateLidlDepot,
  updateLidlLine,
} from "../../../api/lidl";
import SelectCustomerAddressModal from "../SelectCustomerAddressModal";

interface Props {
  setup: LidlSetup;
  /** Every save hands the fresh setup back, so the tabs behind follow. */
  onChange: (setup: LidlSetup) => void;
  onClose: () => void;
}

interface LineDraft extends LidlLineInput {
  /** 0 = a line not saved yet. */
  id: number;
  dirty: boolean;
}

const draftOf = (l: LidlLine): LineDraft => ({
  id: l.id,
  name: l.name,
  productId: l.productId,
  lidlProductNo: l.lidlProductNo,
  pallets: l.pallets,
  depotCodes: l.depotCodes,
  dirty: false,
});

const errorText = (err: unknown) => (err as Error)?.message || "Something went wrong.";

// Lidl > Setup: the repeat order lines (each a sub-tab: its product, Lidl's number for it, the
// full load, the depots it goes to) and the depots (the customer + delivery address an order to
// each is raised against, and the supplier number its PO numbers start with).
export default function LidlSetupModal({ setup, onChange, onClose }: Props) {
  const [lines, setLines] = useState<LineDraft[]>(() => setup.lines.map(draftOf));
  const [products, setProducts] = useState<Product[]>([]);
  const [busy, setBusy] = useState(false);
  const [linking, setLinking] = useState<LidlDepot | null>(null);
  const [supplierNos, setSupplierNos] = useState<Record<number, string>>(() =>
    Object.fromEntries(setup.depots.map((d) => [d.id, d.supplierNo])),
  );

  useEffect(() => {
    getProducts(FINISHED_PRODUCT_TYPE_ID)
      .then((all) =>
        setProducts(
          all
            .filter((p) => !p.dateDeleted)
            .sort((a, b) => (a.description ?? "").localeCompare(b.description ?? "") || (a.size ?? 0) - (b.size ?? 0)),
        ),
      )
      .catch((err) => void messageDialog("Failed to load products.\n" + errorText(err)));
  }, []);

  // Saved lines keep their unsaved edits when the setup comes back from another save.
  function adopt(next: LidlSetup, savedId?: number, replacedDraft?: LineDraft) {
    onChange(next);
    setLines((cur) => {
      const unsaved = cur.filter((l) => l.id === 0 && l !== replacedDraft);
      return [
        ...next.lines.map((l) => {
          const mine = cur.find((c) => c.id === l.id);
          return mine && mine.dirty && l.id !== savedId ? mine : draftOf(l);
        }),
        ...unsaved,
      ];
    });
  }

  const edit = (draft: LineDraft, patch: Partial<LineDraft>) =>
    setLines((cur) => cur.map((l) => (l === draft ? { ...l, ...patch, dirty: true } : l)));

  async function saveLine(draft: LineDraft) {
    setBusy(true);
    try {
      const input: LidlLineInput = {
        name: draft.name.trim(),
        productId: draft.productId,
        lidlProductNo: draft.lidlProductNo?.trim() || null,
        pallets: draft.pallets,
        depotCodes: draft.depotCodes,
      };
      if (draft.id === 0) {
        const before = new Set(setup.lines.map((l) => l.id));
        const next = await addLidlLine(input);
        adopt(next, next.lines.find((l) => !before.has(l.id))?.id, draft);
      } else {
        adopt(await updateLidlLine(draft.id, input), draft.id);
      }
    } catch (err) {
      void messageDialog(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function removeLine(draft: LineDraft) {
    if (draft.id === 0) {
      setLines((cur) => cur.filter((l) => l !== draft));
      return;
    }
    if (!(await confirmDialog(`Remove the ${draft.name} tab?\nIts finished orders stay on Completed Orders.`))) return;
    setBusy(true);
    try {
      adopt(await deleteLidlLine(draft.id));
    } catch (err) {
      void messageDialog(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveDepot(depot: LidlDepot, customerId: number, addressId: number) {
    setBusy(true);
    try {
      adopt(await updateLidlDepot(depot.id, { customerId, addressId, supplierNo: supplierNos[depot.id] ?? depot.supplierNo }));
    } catch (err) {
      void messageDialog(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Lidl setup"
      width={980}
      draggable
      onClose={onClose}
      footer={
        <button className="toolbar-btn" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="lidl-setup">
        <h4>Order lines (one tab each)</h4>
        <table>
          <thead>
            <tr>
              <th style={{ width: "17%" }}>Tab name</th>
              <th style={{ width: "30%" }}>Product</th>
              <th style={{ width: "13%" }}>Lidl product no.</th>
              <th style={{ width: "8%" }}>Pallets</th>
              <th>Depots</th>
              <th style={{ width: 120 }} />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.id || `new-${i}`}>
                <td>
                  <input
                    className="form-input"
                    aria-label="Tab name"
                    value={l.name}
                    onChange={(e) => edit(l, { name: e.target.value })}
                  />
                </td>
                <td>
                  <select
                    className="form-input"
                    aria-label="Product"
                    value={l.productId}
                    onChange={(e) => edit(l, { productId: Number(e.target.value) })}
                  >
                    <option value={0}>Choose the product…</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.description?.trim()} {p.size ? `${p.size}L` : ""} ({p.upp} per pallet)
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    className="form-input"
                    aria-label="Lidl product number"
                    value={l.lidlProductNo ?? ""}
                    onChange={(e) => edit(l, { lidlProductNo: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    className="form-input"
                    aria-label="Pallets per order"
                    type="number"
                    min={1}
                    max={99}
                    value={l.pallets}
                    onChange={(e) => edit(l, { pallets: Number(e.target.value) })}
                  />
                </td>
                <td>
                  <div className="depots">
                    {setup.depots.map((d) => {
                      const on = l.depotCodes.some((c) => c.toLowerCase() === d.code.toLowerCase());
                      return (
                        <label key={d.id}>
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() =>
                              edit(l, {
                                depotCodes: on
                                  ? l.depotCodes.filter((c) => c.toLowerCase() !== d.code.toLowerCase())
                                  : [...l.depotCodes, d.code],
                              })
                            }
                          />
                          {d.name}
                        </label>
                      );
                    })}
                  </div>
                </td>
                <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                  <button
                    className="btn-blue"
                    disabled={busy || !l.dirty || !l.name.trim() || l.depotCodes.length === 0}
                    onClick={() => void saveLine(l)}
                  >
                    Save
                  </button>{" "}
                  <button className="toolbar-btn" disabled={busy} onClick={() => void removeLine(l)}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="lidl-hint">
          <button
            className="toolbar-btn"
            onClick={() =>
              setLines((cur) => [
                ...cur,
                { id: 0, name: "", productId: 0, lidlProductNo: null, pallets: 30, depotCodes: [], dirty: true },
              ])
            }
          >
            Add a line
          </button>{" "}
          A line needs its product before an order can be made on it. Orders already made keep what they were made
          with.
        </p>

        <h4>Depots</h4>
        <table>
          <thead>
            <tr>
              <th style={{ width: "14%" }}>Depot</th>
              <th style={{ width: "13%" }}>PO starts with</th>
              <th>Orders are raised against</th>
              <th style={{ width: 170 }} />
            </tr>
          </thead>
          <tbody>
            {setup.depots.map((d) => {
              const no = supplierNos[d.id] ?? d.supplierNo;
              return (
                <tr key={d.id}>
                  <td>
                    {d.name} <span className="lidl-mu">({d.code})</span>
                  </td>
                  <td>
                    <input
                      className="form-input"
                      aria-label={`${d.name}: the digits its PO numbers start with`}
                      value={no}
                      onChange={(e) => setSupplierNos((cur) => ({ ...cur, [d.id]: e.target.value }))}
                    />
                  </td>
                  <td>
                    {d.addressId > 0 ? (
                      <>
                        {d.customerName} <span className="lidl-mu">· {d.address}</span>
                      </>
                    ) : (
                      <span className="lidl-hint warn">Not linked to a customer address yet</span>
                    )}
                  </td>
                  <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                    <button
                      className="btn-blue"
                      disabled={busy || no === d.supplierNo || d.addressId <= 0}
                      onClick={() => void saveDepot(d, d.customerId, d.addressId)}
                    >
                      Save
                    </button>{" "}
                    <button className="toolbar-btn" disabled={busy} onClick={() => setLinking(d)}>
                      Change address
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {linking && (
        <SelectCustomerAddressModal
          initialCustomerId={linking.customerId}
          initialAddressId={linking.addressId}
          onClose={() => setLinking(null)}
          onSelect={(customer, address) => {
            const depot = linking;
            setLinking(null);
            if (!address) {
              void messageDialog("Pick one of the customer's delivery addresses.");
              return;
            }
            void saveDepot(depot, customer.id, address.id);
          }}
        />
      )}
    </Modal>
  );
}
