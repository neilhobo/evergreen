import { useCallback, useEffect, useState } from "react";
import Modal from "./Modal";
import { messageDialog } from "./confirmDialog";
import { GridLayout, getGridLayout, saveGridLayout } from "../api/gridLayouts";
import { useSession } from "../session";
import { useRowMenu } from "../pages/dispatch/useRowMenu";
import "../pages/dispatch/Dispatch.css";

// A column the user may show or hide. Columns a grid cannot do without (its key column, the
// "⋮" menu) are simply not offered.
export interface GridColumnChoice {
  key: string;
  label: string;
}

// The signed-in user's layout of one grid: the column keys they have hidden, and a save. Kept
// on the server (api/gridLayouts), so it follows the user from PC to PC; a copy in
// localStorage, per user, draws the grid the right way at once instead of every column
// flashing up until the server answers.
export function useGridLayout(gridKey: string) {
  const { user } = useSession();
  const cacheKey = `gridLayout:${user.id}:${gridKey}`;
  const [layout, setLayout] = useState<GridLayout>(() => readCache(cacheKey));

  useEffect(() => {
    let cancelled = false;
    setLayout(readCache(cacheKey));
    getGridLayout(gridKey)
      .then((l) => {
        if (cancelled) return;
        const next = clean(l);
        // Unchanged from the cached copy: keep the same object, so the grid is not handed its
        // widths a second time.
        setLayout((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
        writeCache(cacheKey, next);
      })
      // Offline or an older API: carry on with the cached layout (or every column).
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [gridKey, cacheKey]);

  // The column picker's Save: throws on failure, for the dialog to report.
  const save = useCallback(
    async (hidden: string[]) => {
      const saved = clean(await saveGridLayout(gridKey, { hidden }));
      setLayout((cur) => ({ ...cur, hidden: saved.hidden }));
      writeCache(cacheKey, saved);
    },
    [gridKey, cacheKey],
  );

  // A column drag ending (DataTable onWidthsChange): saved quietly. The grid already shows
  // these widths, so the state is left alone rather than handed back to it.
  const saveWidths = useCallback(
    (widths: Record<string, number>) => {
      writeCache(cacheKey, { ...readCache(cacheKey), widths });
      saveGridLayout(gridKey, { widths }).catch(() => undefined);
    },
    [gridKey, cacheKey],
  );

  return { hidden: layout.hidden, widths: layout.widths, save, saveWidths };
}

function clean(l: Partial<GridLayout> | null | undefined): GridLayout {
  const hidden = Array.isArray(l?.hidden) ? l.hidden.filter((k) => typeof k === "string") : [];
  const widths: Record<string, number> = {};
  if (l?.widths && typeof l.widths === "object")
    for (const [k, v] of Object.entries(l.widths)) if (typeof v === "number" && v > 0) widths[k] = v;
  return { hidden, widths };
}
function readCache(key: string): GridLayout {
  try {
    return clean(JSON.parse(localStorage.getItem(key) ?? "null"));
  } catch {
    return clean(null);
  }
}
function writeCache(key: string, layout: GridLayout) {
  try {
    localStorage.setItem(key, JSON.stringify(layout));
  } catch {
    // A full or blocked store only costs the instant first draw.
  }
}

interface Props {
  choices: GridColumnChoice[];
  hidden: string[];
  onSave: (hidden: string[]) => Promise<void>;
}

const MENU_ROW = { id: 1 };

// The settings cog beside a grid's search box. It opens a small menu (one item for now,
// Configure grid…) and that opens the dialog where the user ticks the columns they want.
export default function GridSettings({ choices, hidden, onSave }: Props) {
  const [menu, menuApi] = useRowMenu<{ id: number }>();
  const [configuring, setConfiguring] = useState(false);

  return (
    <>
      <button
        type="button"
        className="toolbar-btn toolbar-btn-icon grid-settings-btn"
        title="Grid settings"
        aria-label="Grid settings"
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => menuApi.open(MENU_ROW, e.currentTarget)}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </button>

      {menu && (
        <div ref={menuApi.ref} className="dsp-row-menu" role="menu" style={{ top: menu.top, right: menu.right }}>
          <button
            type="button"
            role="menuitem"
            className="dsp-row-menu-item"
            onClick={() => {
              menuApi.close();
              setConfiguring(true);
            }}
          >
            Configure grid…
          </button>
        </div>
      )}

      {configuring && (
        <ConfigureGridModal
          choices={choices}
          hidden={hidden}
          onSave={onSave}
          onClose={() => setConfiguring(false)}
        />
      )}
    </>
  );
}

function ConfigureGridModal({ choices, hidden, onSave, onClose }: Props & { onClose: () => void }) {
  const [off, setOff] = useState<Set<string>>(() => new Set(hidden));
  const [busy, setBusy] = useState(false);

  function toggle(key: string, show: boolean) {
    setOff((cur) => {
      const next = new Set(cur);
      if (show) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function save() {
    setBusy(true);
    try {
      // Only the keys this grid offers: a column since removed from it is dropped.
      await onSave(choices.filter((c) => off.has(c.key)).map((c) => c.key));
      onClose();
    } catch (err) {
      void messageDialog("Failed to save the grid layout.\n" + (err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Configure Grid"
      width={300}
      onClose={onClose}
      footer={
        <>
          <button className="toolbar-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-blue" disabled={busy} onClick={() => void save()}>
            {busy ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div className="grid-settings">
        <div className="grid-settings-head">
          <span>Columns to show</span>
          <button type="button" className="link-btn" disabled={off.size === 0} onClick={() => setOff(new Set())}>
            Show all
          </button>
        </div>
        {choices.map((c) => (
          <label key={c.key} className="ld-check">
            <input type="checkbox" checked={!off.has(c.key)} onChange={(e) => toggle(c.key, e.target.checked)} />
            <span>{c.label}</span>
          </label>
        ))}
        <p className="grid-settings-note">Saved for your login only.</p>
      </div>
    </Modal>
  );
}
