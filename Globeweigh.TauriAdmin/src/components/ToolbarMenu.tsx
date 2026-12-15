import { useEffect, useRef, useState } from "react";

export type ToolbarMenuItem = { label: string; hint?: string; onClick: () => void };

// A toolbar button that drops a short menu of actions (Stock Takes: "+ Pallets", "+ Bags").
// Closes on a pick, a click outside, or Escape.
export default function ToolbarMenu({ label, items }: { label: string; items: ToolbarMenuItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="tbm" ref={ref}>
      <button className="btn-blue tbm-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        + {label}
        <span className="tbm-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open && (
        <div className="tbm-menu" role="menu">
          {items.map((it) => (
            <button
              key={it.label}
              className="tbm-item"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                it.onClick();
              }}
            >
              <span className="tbm-item-label">{it.label}</span>
              {it.hint && <span className="tbm-item-hint">{it.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
