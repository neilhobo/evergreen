import { Fragment, useEffect, useMemo, useState } from "react";
import { confirmDialog, messageDialog } from "../../../components/confirmDialog";
import { AuditEntry, getAuditTrail } from "../../../api/audit";
import {
  addProductCosting,
  CostedProduct,
  CostingSheet,
  CostRates,
  CostZone,
  getCostingSheet,
  MATERIAL_KIND,
  removeProductCosting,
  updateCostMaterial,
  updateCostRates,
  updateProductCosting,
  updateProductDose,
} from "../../../api/productCosting";
import { fmtDateTime } from "../../../format";
import "../../../styles/LedgerGrid.css";
import "./ProductCosting.css";

// Products > Costing: what a bag costs to make, and what is left of every zone's price.
//
//   Zone comparison   one row per costed product, one column per costing zone
//   Cost build-up     the cost line by line, with the recipe and pack details typed in place
//   Materials & rates raw material prices and the costs every product shares
//   Audit trail       every change to any of it
//
// The server does the sums (Services/ProductCostCalculator.cs) and every save returns the whole
// sheet, so a figure on screen is always one the server worked out. Profit and margin are the
// only arithmetic here: the zone price, in sterling, less the cost.

type View = "compare" | "build" | "rates" | "audit";
type Mode = "margin" | "profit" | "price";
type ZoneGroup = "all" | CostZone["group"];

const VIEWS: [View, string][] = [
  ["compare", "Zone comparison"],
  ["build", "Cost build-up"],
  ["rates", "Materials & rates"],
  ["audit", "Audit trail"],
];
const MODES: [Mode, string][] = [
  ["margin", "Margin %"],
  ["profit", "Profit per bag"],
  ["price", "Price"],
];
const GROUPS: [ZoneGroup, string][] = [
  ["all", "All zones"],
  ["GB", "GB zones"],
  ["NI", "N. Ireland"],
  ["ROI", "ROI (€)"],
  ["Other", "Other"],
];

// Margin bands. Pale orange to blue, light to dark, so they still read apart without colour.
const BANDS: { under: number; colour: string; label: string }[] = [
  { under: 0, colour: "#f0a878", label: "Loss" },
  { under: 0.25, colour: "#fbd9b5", label: "Under 25%" },
  { under: 0.35, colour: "#fdf1d6", label: "25–35%" },
  { under: 0.45, colour: "#dbe9f8", label: "35–45%" },
  { under: Infinity, colour: "#b9d4f1", label: "45% and over" },
];
const band = (margin: number) => BANDS.find((b) => margin < b.under)!.colour;

const money = (n: number) => "£" + n.toFixed(2);
const signed = (n: number) => (n < 0 ? "−£" : "+£") + Math.abs(n).toFixed(2);
const pct = (n: number) => Math.round(n * 100) + "%";
/** A cost line to a tenth of a penny; a dash where there is none. */
const line = (n: number | null | undefined) => (n ? n.toFixed(3) : "–");
const sizeOf = (p: CostedProduct) => (p.size ? p.size + "L" : "");

// A figure typed in place. Saves when the box is left (or Enter), only if it changed; Escape
// puts the old figure back.
function NumInput({
  value,
  label,
  width,
  disabled,
  integer,
  onSave,
}: {
  value: number;
  label: string;
  width: number;
  disabled?: boolean;
  integer?: boolean;
  onSave: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  function commit() {
    if (draft == null) return;
    const n = integer ? parseInt(draft, 10) : parseFloat(draft);
    setDraft(null);
    if (!isNaN(n) && n >= 0 && n !== value) onSave(n);
  }
  return (
    <input
      className="pc-in"
      type="text"
      inputMode="decimal"
      aria-label={label}
      style={{ width }}
      disabled={disabled}
      value={draft ?? String(value)}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}

function Seg<K extends string>({ label, options, value, onChange }: { label: string; options: [K, string][]; value: K; onChange: (k: K) => void }) {
  return (
    <div className="lg-seg" role="group" aria-label={label}>
      {options.map(([k, text]) => (
        <button key={k} type="button" aria-pressed={k === value} onClick={() => onChange(k)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** Rows under a bar per product category. */
function byCategory(products: CostedProduct[]): [string, CostedProduct[]][] {
  const map = new Map<string, CostedProduct[]>();
  for (const p of products) map.set(p.category, [...(map.get(p.category) ?? []), p]);
  return [...map.entries()];
}

export default function ProductCostingPanel() {
  const [sheet, setSheet] = useState<CostingSheet | null>(null);
  const [view, setView] = useState<View>("compare");
  const [mode, setMode] = useState<Mode>("margin");
  const [group, setGroup] = useState<ZoneGroup>("all");
  const [busy, setBusy] = useState(false);

  // Every read and write lands here: the server answers with the whole sheet.
  async function run(work: Promise<CostingSheet>, failed: string) {
    setBusy(true);
    try {
      setSheet(await work);
    } catch (err) {
      void messageDialog(failed + "\n" + (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void run(getCostingSheet(), "Failed to load the costing.");
  }, []);

  const costed = useMemo(() => (sheet?.products ?? []).filter((p) => p.costed), [sheet]);
  const uncosted = useMemo(() => (sheet?.products ?? []).filter((p) => !p.costed), [sheet]);

  if (!sheet) return <div className="lg-page" />;

  return (
    <div className="lg-page">
      <div className="lg-tb">
        <Seg label="View" options={VIEWS} value={view} onChange={setView} />
        {view === "compare" && (
          <>
            <label>
              Show <Seg label="Show" options={MODES} value={mode} onChange={setMode} />
            </label>
            <label>
              Zones <Seg label="Zones" options={GROUPS} value={group} onChange={setGroup} />
            </label>
          </>
        )}
        {view === "build" && uncosted.length > 0 && (
          <label>
            Add a product
            <select
              value=""
              disabled={busy}
              onChange={(e) => {
                const id = Number(e.target.value);
                if (id) void run(addProductCosting(id), "Failed to add the product.");
              }}
            >
              <option value="">Choose a product…</option>
              {uncosted.map((p) => (
                <option key={p.productId} value={p.productId}>
                  {p.description} {sizeOf(p)}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="lg-sp" />
        <span className="lg-tb-note">
          {costed.length} of {sheet.products.length} finished products costed
        </span>
        <button type="button" className="lg-btn" disabled={busy} onClick={() => void run(getCostingSheet(), "Failed to load the costing.")}>
          Refresh
        </button>
      </div>
      <div className="lg-body">
        {view === "compare" && <ZoneComparison sheet={sheet} products={costed} mode={mode} group={group} />}
        {view === "build" && <CostBuildUp sheet={sheet} products={costed} busy={busy} run={run} />}
        {view === "rates" && <MaterialsAndRates sheet={sheet} busy={busy} run={run} />}
        {view === "audit" && <CostingAudit />}
      </div>
    </div>
  );
}

type Run = (work: Promise<CostingSheet>, failed: string) => Promise<void>;

// ── Zone comparison ──────────────────────────────────────────────────────────────────────────

function ZoneComparison({ sheet, products, mode, group }: { sheet: CostingSheet; products: CostedProduct[]; mode: Mode; group: ZoneGroup }) {
  const zones = sheet.zones.filter((z) => group === "all" || z.group === group);
  const euro = sheet.rates.euroRate;

  function cell(p: CostedProduct, z: CostZone) {
    const price = p.prices.find((x) => x.zoneId === z.id)?.price;
    if (price == null || p.total == null) {
      return (
        <td key={z.id} className="r dim" title={`${z.name}: ${price == null ? "no price" : "no cost"}`}>
          –
        </td>
      );
    }
    const sterling = z.isEuro ? price * euro : price;
    const profit = sterling - p.total;
    const margin = profit / sterling;
    const priced = (z.isEuro ? "€" : "£") + price.toFixed(2);
    const tip = `${z.name}${z.note ? " · " + z.note : ""}\nPrice ${priced}${z.isEuro ? ` (${money(sterling)})` : ""}\nProfit ${signed(profit)} a bag\nMargin ${pct(margin)}`;
    return (
      <td key={z.id} className="r" style={{ background: band(margin) }} title={tip}>
        {mode === "price" ? priced : mode === "profit" ? signed(profit) : pct(margin)}
      </td>
    );
  }

  return (
    <>
      <div className="pc-legend">
        <span>Margin</span>
        {BANDS.map((b) => (
          <span key={b.label}>
            <i style={{ background: b.colour }} />
            {b.label}
          </span>
        ))}
        <span className="pc-note">Euro zones are turned into sterling at €1 = {money(euro)} (Materials &amp; rates).</span>
      </div>
      <div className="lg-grid-wrap">
        <table className="lg-grid pc-grid">
          <thead>
            <tr>
              <th className="pc-stick pc-name">Product</th>
              <th className="pc-stick pc-size">Size</th>
              <th className="pc-stick pc-cost">Cost to make</th>
              {zones.map((z) => {
                // "Z1 | COD | FL" reads as Z1 over "COD FL"; any other zone as its name over its note.
                const parts = z.name.split("|").map((s) => s.trim());
                return (
                  <th key={z.id} className="pc-zone" title={z.name + (z.note ? " · " + z.note : "")}>
                    {parts[0]}
                    <small>{parts.length > 1 ? parts.slice(1).join(" ") : z.note}</small>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {byCategory(products).map(([category, rows]) => (
              <Fragment key={category}>
                <tr className="pc-group">
                  <td colSpan={3 + zones.length}>
                    <span>{category}</span>
                  </td>
                </tr>
                {rows.map((p) => (
                  <tr key={p.productId}>
                    <td className="pc-stick pc-name" title={p.description}>
                      {p.description}
                    </td>
                    <td className="pc-stick pc-size">{sizeOf(p)}</td>
                    <td className="pc-stick pc-cost">{p.total == null ? "No bag size" : money(p.total)}</td>
                    {zones.map((z) => cell(p, z))}
                  </tr>
                ))}
              </Fragment>
            ))}
            {products.length === 0 && (
              <tr>
                <td className="lg-empty" colSpan={3 + zones.length}>
                  No products are costed yet. Add one on Cost build-up.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ── Cost build-up ────────────────────────────────────────────────────────────────────────────

function CostBuildUp({ sheet, products, busy, run }: { sheet: CostingSheet; products: CostedProduct[]; busy: boolean; run: Run }) {
  const bases = sheet.materials.filter((m) => m.kind === MATERIAL_KIND.base);
  const additives = sheet.materials.filter((m) => m.kind === MATERIAL_KIND.additive);
  const columns = 11 + additives.length;
  const failed = "Failed to save the change.";

  async function remove(p: CostedProduct) {
    if (!(await confirmDialog(`Remove ${p.description} ${sizeOf(p)} from costing?\nIts recipe and pack details are cleared. The audit trail keeps what they were.`))) return;
    void run(removeProductCosting(p.productId), "Failed to remove the product.");
  }

  return (
    <>
      <div className="pc-note">
        Cost per bag, line by line. The boxes can be changed: kg per cube for each raw material (0 means it is not in the product), bags per
        pallet, pallets per load and the bag cost. Every change is saved as you leave the box and written to the audit trail.
      </div>
      <div className="lg-grid-wrap">
        <table className="lg-grid pc-grid">
          <thead>
            <tr>
              <th className="pc-stick pc-name">Product</th>
              <th className="pc-stick pc-size pc-edge">Size</th>
              <th className="pc-wrap">Bags per pallet</th>
              <th className="pc-wrap">Pallets per load</th>
              <th className="pc-mat">
                Raw material<small>£ per bag</small>
              </th>
              {additives.map((m) => (
                <th key={m.id} className="pc-mat">
                  {m.name}
                  <small>{m.packKg === 1 ? "per cube · £" : "kg per cube · £"}</small>
                </th>
              ))}
              <th className="r">Bag</th>
              <th className="r">Pallet</th>
              <th className="r">Hooding</th>
              <th className="r">Labour</th>
              <th className="pc-wrap">Cost to make</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {byCategory(products).map(([category, rows]) => (
              <Fragment key={category}>
                <tr className="pc-group">
                  <td colSpan={columns}>
                    <span>{category}</span>
                  </td>
                </tr>
                {rows.map((p) => {
                  const name = `${p.description} ${sizeOf(p)}`;
                  const save = (input: Parameters<typeof updateProductCosting>[1]) => void run(updateProductCosting(p.productId, input), failed);
                  return (
                    <tr key={p.productId}>
                      <td className="pc-stick pc-name" title={p.description}>
                        {p.description}
                      </td>
                      <td className="pc-stick pc-size pc-edge">{sizeOf(p)}</td>
                      <td className="r pc-edit">
                        <NumInput integer width={50} disabled={busy} label={`${name}: bags per pallet`} value={p.bagsPerPallet ?? 0} onSave={(n) => save({ bagsPerPallet: n })} />
                      </td>
                      <td className="r pc-edit">
                        <NumInput integer width={40} disabled={busy} label={`${name}: pallets per load`} value={p.palletsPerLoad ?? 0} onSave={(n) => save({ palletsPerLoad: n })} />
                      </td>
                      <td className="pc-dose">
                        <select
                          className="pc-in"
                          style={{ width: 66 }}
                          aria-label={`${name}: raw material`}
                          disabled={busy}
                          value={p.baseMaterialId ?? ""}
                          onChange={(e) => save({ baseMaterialId: Number(e.target.value) })}
                        >
                          {bases.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name.replace(/^Raw\s+/i, "").replace(/\s*\(.*\)$/, "")}
                            </option>
                          ))}
                        </select>
                        <span>{line(p.baseCost)}</span>
                      </td>
                      {additives.map((m) => {
                        const a = p.additives.find((x) => x.materialId === m.id);
                        return (
                          <td key={m.id} className="pc-dose">
                            <NumInput
                              width={44}
                              disabled={busy}
                              label={`${name}: ${m.name} kg per cube`}
                              value={a?.kgPerCube ?? 0}
                              onSave={(n) => void run(updateProductDose(p.productId, m.id, n), failed)}
                            />
                            <span className={a?.cost ? undefined : "pc-zero"}>{line(a?.cost)}</span>
                          </td>
                        );
                      })}
                      <td className="r pc-edit">
                        <NumInput width={62} disabled={busy} label={`${name}: bag cost`} value={p.bagCost ?? 0} onSave={(n) => save({ bagCost: n })} />
                      </td>
                      <td className="r">{line(p.palletCost)}</td>
                      <td className="r">{line(p.hoodingCost)}</td>
                      <td className="r">{line(p.labourCost)}</td>
                      <td className="r pc-total">{p.total == null ? "No bag size" : money(p.total)}</td>
                      <td className="c pc-edit">
                        <button type="button" className="pc-remove" title="Remove from costing" aria-label={`Remove ${name} from costing`} disabled={busy} onClick={() => void remove(p)}>
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </Fragment>
            ))}
            {products.length === 0 && (
              <tr>
                <td className="lg-empty" colSpan={columns}>
                  No products are costed yet. Choose one under Add a product.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ── Materials & rates ────────────────────────────────────────────────────────────────────────

function MaterialsAndRates({ sheet, busy, run }: { sheet: CostingSheet; busy: boolean; run: Run }) {
  const r = sheet.rates;
  const failed = "Failed to save the change.";
  const rate = (field: keyof CostRates) => (n: number) => void run(updateCostRates({ [field]: n }), failed);
  const rates: { name: string; pre: string; field: keyof CostRates; unit: string; note?: string }[] = [
    { name: "Pallet", pre: "£", field: "palletCost", unit: "per pallet" },
    { name: "Hooding", pre: "£", field: "hoodingCost", unit: "per pallet", note: "spread as the workbook does" },
    { name: "Labour: hours per load", pre: "", field: "labourHours", unit: "hours" },
    { name: "Labour: operators", pre: "", field: "labourOperators", unit: "people" },
    { name: "Labour: rate", pre: "£", field: "labourRate", unit: "per hour", note: "Labour per load " + money(r.labourHours * r.labourOperators * r.labourRate) },
    { name: "Raw material per pallet", pre: "", field: "cbmPerPallet", unit: "CBM" },
    { name: "Euro rate (€1 =)", pre: "£", field: "euroRate", unit: "sterling", note: "turns euro zone prices into sterling" },
  ];

  return (
    <>
      <div className="pc-note">Change a figure and every product that uses it is re-costed straight away. Every change is written to the audit trail.</div>
      <div className="pc-cards">
        <div className="pc-card">
          <h3>Raw materials</h3>
          {sheet.materials.map((m) => (
            <div key={m.id} className="pc-rate">
              <span className="pc-rate-name">{m.name}</span>
              <span className="pc-rate-pre">£</span>
              <NumInput width={74} disabled={busy} label={`${m.name}: price ${m.unitLabel}`} value={m.price} onSave={(n) => void run(updateCostMaterial(m.id, n), failed)} />
              <span className="pc-rate-unit">{m.unitLabel}</span>
              <span className="pc-rate-note">
                {m.packKg > 1 ? `£${(m.price / m.packKg).toFixed(3)} per kg · ` : ""}
                {m.usedIn} {m.usedIn === 1 ? "product" : "products"}
              </span>
            </div>
          ))}
        </div>
        <div className="pc-card">
          <h3>Other costs</h3>
          {rates.map((x) => (
            <div key={x.field} className="pc-rate">
              <span className="pc-rate-name">{x.name}</span>
              <span className="pc-rate-pre">{x.pre}</span>
              <NumInput width={74} disabled={busy} label={x.name} value={r[x.field]} onSave={rate(x.field)} />
              <span className="pc-rate-unit">{x.unit}</span>
              <span className="pc-rate-note">{x.note ?? ""}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

// ── Audit trail ──────────────────────────────────────────────────────────────────────────────

// The whole costing sheet files under one record (AuditedEntities.ProductCosting, id 1); the
// scope on each row says which product, material or rate it is about.
const AUDIT_ENTITY = "ProductCosting";
const AUDIT_ID = 1;

function CostingAudit() {
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    getAuditTrail(AUDIT_ENTITY, AUDIT_ID)
      .then(setRows)
      .catch((err) => {
        setRows([]);
        void messageDialog("Failed to load the audit trail.\n" + (err as Error).message);
      });
  }, []);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!rows || !q) return rows ?? [];
    return rows.filter((a) => [a.fieldScope, a.fieldLabel, a.userName, a.oldValue, a.newValue].some((v) => (v ?? "").toLowerCase().includes(q)));
  }, [rows, search]);

  return (
    <>
      <div className="lg-tb" style={{ padding: 0, border: 0 }}>
        <input type="search" placeholder="Search the trail…" aria-label="Search the audit trail" value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className="pc-note">Every change to a recipe, pack detail, raw material price or rate: who, when, and the figure before and after.</span>
      </div>
      <div className="lg-grid-wrap">
        <table className="lg-grid pc-grid">
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>About</th>
              <th>What changed</th>
              <th className="r">Before</th>
              <th className="r">After</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((a) => (
              <tr key={a.id}>
                <td>{fmtDateTime(a.dateChanged)}</td>
                <td>{a.userName ?? a.source ?? ""}</td>
                <td>{a.fieldScope}</td>
                <td>{a.action === "Updated" ? a.fieldLabel : `${a.fieldLabel} ${a.action.toLowerCase()}`}</td>
                <td className="r pc-old">{a.action === "Updated" ? a.oldValue : ""}</td>
                <td className="r pc-new">{a.action === "Updated" ? a.newValue : ""}</td>
              </tr>
            ))}
            {rows != null && shown.length === 0 && (
              <tr>
                <td className="lg-empty" colSpan={6}>
                  {rows.length === 0 ? "Nothing has been changed yet." : "Nothing matches the search."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
