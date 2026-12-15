import { Fragment, KeyboardEvent, MouseEvent, ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface Column<T> {
  key: string;
  header: ReactNode; // pass a fragment with <br /> for a two-line header
  width?: number; // fixed px; omit for flexible
  // Best-fit: column shrinks to its content. When any column is best-fit, the flexible
  // (width-less) columns clamp with ellipsis so the table can never scroll horizontally.
  fit?: boolean;
  align?: "left" | "right" | "center";
  render?: (row: T) => ReactNode;
  // WPF-style auto-filter row: when any column has a filter, a free-typing input row is
  // rendered under the headers (the caller owns the value and does the row filtering).
  filter?: { value: string; onChange: (value: string) => void; placeholder?: string };
  // Hovering this column's header highlights the whole column (Costing Full zone columns).
  hoverHighlight?: boolean;
  // Globeweigh-internal column, only ever built when the signed-in user is the super
  // admin (types.ts isSuperAdmin). Shaded lavender — the same cue as the super-admin
  // nav section — so it's obvious the client never sees it.
  superAdmin?: boolean;
  // Extra class on every cell of the column — header, body, filter and footer — e.g.
  // "col-tint-orange" to shade a column (see App.css).
  className?: string;
  // Totals row pinned under the grid: when any column defines this, a footer row is
  // rendered (given every row, so a column can total, count, or just label the row).
  footer?: (rows: T[]) => ReactNode;
  // Click-to-sort (grids with sortable set): what this column sorts on. Without it the
  // column falls back to row[key], so a plain data column needs nothing; give it for a
  // column whose render() builds its text out of something else.
  sortValue?: (row: T) => string | number | Date | null | undefined;
  // Never sortable, even on a sortable grid (action/button columns).
  noSort?: boolean;
}

interface Props<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => number | string;
  selectedKey?: number | string | null;
  // The click event is passed through so callers can do shift/ctrl multi-select, with the
  // rows in the order they are on screen (after any header sort) for a shift-click range.
  onSelect?: (row: T, e?: MouseEvent, view?: T[]) => void;
  onDoubleClick?: (row: T) => void;
  rowClass?: (row: T) => string | undefined;
  emptyText?: string;
  maxHeight?: number | string;
  // Optional grouping: whenever groupKey changes between consecutive rows a full-width
  // header row is inserted showing groupLabel (rows must arrive pre-sorted by group).
  groupKey?: (row: T) => string;
  groupLabel?: (row: T) => ReactNode;
  // Opt in to click-to-sort headers: first click sorts ascending, the second descending,
  // the third returns the grid to the order the caller supplied. Off by default so no
  // existing grid changes behaviour. With grouping, a sort works inside each group: the
  // groups keep the order they arrived in, so their header rows are never repeated.
  sortable?: boolean;
  // Drag a header's right edge to resize that column; double-click the edge to put it back.
  // On by default for every grid; widths last as long as the grid is on screen.
  resizable?: boolean;
  // Remembered column widths (px by column key), e.g. the user's saved layout: the grid takes
  // them whenever this object changes, and tells the caller each time a drag (or a
  // double-click reset) ends so they can be saved.
  savedWidths?: Record<string, number>;
  onWidthsChange?: (widths: Record<string, number>) => void;
}

const MIN_COL_WIDTH = 30;

// Compact read-only grid in the SpecGauge table style. Selection + double-click
// mirror the WPF GridControl behaviour.
export default function DataTable<T>({
  columns,
  rows,
  rowKey,
  selectedKey,
  onSelect,
  onDoubleClick,
  rowClass,
  emptyText = "No records",
  maxHeight,
  groupKey,
  groupLabel,
  sortable,
  resizable = true,
  savedWidths,
  onWidthsChange,
}: Props<T>) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hoverCol, setHoverCol] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  // Widths the user has dragged, by column key. A resized column is a plain fixed-width
  // column from then on (no longer best-fit), so its cells clamp to exactly that width.
  const [widths, setWidths] = useState<Record<string, number>>({});
  // The click that ends a drag lands on the header; it must not also sort the column.
  const resizingRef = useRef(false);
  // Resizing never makes the grid scroll sideways: a column dragged wider than the grid has
  // room for is cut back to what fits (fitToWrap), and again if the grid itself is later made
  // narrower. Only for a grid that fitted when the drag began - one that scrolls sideways by
  // design (Costing Full) is left to.
  const keepFitRef = useRef(false);
  const lastResizedRef = useRef<string | null>(null);
  // The columns on screen: a remembered width for one that is hidden is not there to cut back.
  const shownKeysRef = useRef<string[]>([]);
  shownKeysRef.current = columns.map((c) => c.key);
  const fitToWrap = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap || !keepFitRef.current) return;
    const over = wrap.scrollWidth - wrap.clientWidth;
    if (over <= 0) return;
    setWidths((prev) => {
      // Take it off the column being dragged; failing that, the widest resized one.
      const keys = Object.keys(prev).filter((k) => prev[k] > MIN_COL_WIDTH && shownKeysRef.current.includes(k));
      if (keys.length === 0) return prev;
      const last = lastResizedRef.current;
      const key = last && keys.includes(last) ? last : keys.reduce((a, b) => (prev[a] >= prev[b] ? a : b));
      return { ...prev, [key]: Math.max(MIN_COL_WIDTH, prev[key] - over) };
    });
  }, []);
  // Before paint, so an over-wide drag never shows a scrollbar; it re-runs until it fits.
  useLayoutEffect(fitToWrap, [fitToWrap, widths, columns.length]);
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(fitToWrap);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [fitToWrap]);
  // Saved widths arrive after the first draw (they are fetched); a set that no longer fits —
  // a smaller screen than they were dragged on — is cut back like any other.
  useEffect(() => {
    if (!savedWidths) return;
    keepFitRef.current = true;
    lastResizedRef.current = null;
    setWidths(savedWidths);
  }, [savedWidths]);
  // The widths as they stand once a drag has settled, for onWidthsChange.
  const widthsRef = useRef(widths);
  widthsRef.current = widths;
  const reportWidths = () => setTimeout(() => onWidthsChange?.(widthsRef.current), 0);
  const widthOf = (c: Column<T>) => widths[c.key] ?? c.width;
  const isFit = (c: Column<T>) => !!c.fit && widths[c.key] == null;
  const hasFit = columns.some(isFit);

  const startResize = (c: Column<T>, e: MouseEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const th = e.currentTarget.parentElement as HTMLElement;
    const startX = e.clientX;
    const startWidth = th.offsetWidth;
    const wrap = wrapRef.current;
    if (Object.keys(widths).length === 0) keepFitRef.current = !!wrap && wrap.scrollWidth <= wrap.clientWidth;
    lastResizedRef.current = c.key;
    resizingRef.current = true;
    document.body.classList.add("data-table-resizing");
    const move = (ev: globalThis.MouseEvent) => {
      const w = Math.max(MIN_COL_WIDTH, Math.round(startWidth + ev.clientX - startX));
      setWidths((prev) => (prev[c.key] === w ? prev : { ...prev, [c.key]: w }));
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      document.body.classList.remove("data-table-resizing");
      // Cleared after the click that follows this mouseup has been dispatched.
      setTimeout(() => (resizingRef.current = false), 0);
      reportWidths();
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  const resetWidth = (c: Column<T>, e: MouseEvent<HTMLSpanElement>) => {
    e.stopPropagation();
    setWidths((prev) => {
      const next = { ...prev };
      delete next[c.key];
      return next;
    });
    reportWidths();
  };

  const canSort = (c: Column<T>) => !!sortable && !c.noSort;
  // Shared by body/footer/filter cells: hover tint and the lavender super-admin shading.
  const cellClass = (c: Column<T>) =>
    [hoverCol === c.key ? "col-hover" : "", c.superAdmin ? "col-superadmin" : "", c.className ?? ""]
      .filter(Boolean)
      .join(" ") || undefined;
  // Header click cycles asc -> desc -> back to the caller's own order.
  const toggleSort = (c: Column<T>) => {
    if (!canSort(c)) return;
    setSort((prev) =>
      prev?.key !== c.key
        ? { key: c.key, dir: "asc" }
        : prev.dir === "asc"
          ? { key: c.key, dir: "desc" }
          : null,
    );
  };

  // The rows as displayed: the caller's order until a header is clicked. Blanks sort
  // last either way, so an empty cell never pushes real values off the top.
  const sortCol = sort ? columns.find((c) => c.key === sort.key) : null;
  const view = (() => {
    if (!sort || !sortCol) return rows;
    const value = (row: T) => {
      const v = sortCol.sortValue ? sortCol.sortValue(row) : (row as never)[sortCol.key];
      return v instanceof Date ? v.getTime() : v;
    };
    const dir = sort.dir === "asc" ? 1 : -1;
    // Grouped grid: each group's rank is where it first appears, so groups stay in place.
    const groupRank = new Map<string, number>();
    if (groupKey) for (const r of rows) {
      const g = groupKey(r);
      if (!groupRank.has(g)) groupRank.set(g, groupRank.size);
    }
    return [...rows].sort((a, b) => {
      if (groupKey) {
        const ga = groupRank.get(groupKey(a))!;
        const gb = groupRank.get(groupKey(b))!;
        if (ga !== gb) return ga - gb;
      }
      const x = value(a);
      const y = value(b);
      const xBlank = x == null || x === "";
      const yBlank = y == null || y === "";
      if (xBlank || yBlank) return xBlank && yBlank ? 0 : xBlank ? 1 : -1;
      if (typeof x === "number" && typeof y === "number") return (x - y) * dir;
      return String(x).localeCompare(String(y), "en-GB", { numeric: true }) * dir;
    });
  })();

  // The selected row is brought into view whenever the selection is set from outside — a
  // dialog opened on a record already chosen (the customer picker) shows that record, not the
  // top of the list. Only the grid's own box scrolls, never the page, and only as far as it
  // must: the row lands just under the sticky header or just above the bottom edge.
  useEffect(() => {
    if (selectedKey == null) return;
    const wrap = wrapRef.current;
    const row = wrap?.querySelector<HTMLTableRowElement>("tbody tr.selected");
    if (!wrap || !row) return;
    const head = wrap.querySelector<HTMLElement>("thead")?.offsetHeight ?? 0;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top - head < wrap.scrollTop) wrap.scrollTop = top - head;
    else if (bottom > wrap.scrollTop + wrap.clientHeight) wrap.scrollTop = bottom - wrap.clientHeight;
  }, [selectedKey]);

  // Arrow up/down moves the selection like the WPF GridControl.
  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!onSelect || view.length === 0) return;
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const current = selectedKey != null ? view.findIndex((r) => rowKey(r) === selectedKey) : -1;
    const next =
      e.key === "ArrowDown" ? Math.min(current + 1, view.length - 1) : Math.max(current - 1, 0);
    if (next === current) return;
    onSelect(view[next]);
    wrapRef.current
      ?.querySelectorAll("tbody tr:not(.data-table-group-row)")
      [next]?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div
      ref={wrapRef}
      className="data-table-wrap"
      style={maxHeight ? { maxHeight } : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onKeyDown={handleKeyDown}
    >
      <table className="data-table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                className={
                  [
                    hoverCol === c.key ? "col-hover" : "",
                    canSort(c) ? "sortable" : "",
                    c.superAdmin ? "col-superadmin" : "",
                    c.className ?? "",
                  ]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                style={{
                  width: isFit(c) ? "1%" : widthOf(c),
                  minWidth: widthOf(c),
                  maxWidth: widths[c.key],
                  overflow: widths[c.key] != null ? "hidden" : undefined,
                  textOverflow: widths[c.key] != null ? "ellipsis" : undefined,
                  whiteSpace: isFit(c) ? "nowrap" : undefined,
                  textAlign: c.align ?? "left",
                }}
                onMouseEnter={c.hoverHighlight ? () => setHoverCol(c.key) : undefined}
                onMouseLeave={c.hoverHighlight ? () => setHoverCol(null) : undefined}
                onClick={canSort(c) ? () => !resizingRef.current && toggleSort(c) : undefined}
                title={canSort(c) ? "Click to sort" : undefined}
              >
                {c.header}
                {sort?.key === c.key && (
                  <span className="data-table-sort">{sort.dir === "asc" ? "▲" : "▼"}</span>
                )}
                {resizable && (
                  <span
                    className="data-table-resize"
                    title="Drag to resize · double-click to reset"
                    onMouseDown={(e) => startResize(c, e)}
                    onDoubleClick={(e) => resetWidth(c, e)}
                    onClick={(e) => e.stopPropagation()}
                  />
                )}
              </th>
            ))}
          </tr>
          {columns.some((c) => c.filter) && (
            <tr className="data-table-filter-row">
              {columns.map((c) => (
                <th key={c.key} className={cellClass(c)}>
                  {c.filter && (
                    <input
                      className="form-input"
                      value={c.filter.value}
                      placeholder={c.filter.placeholder}
                      onChange={(e) => c.filter!.onChange(e.target.value)}
                    />
                  )}
                </th>
              ))}
            </tr>
          )}
        </thead>
        <tbody>
          {view.length === 0 && (
            <tr>
              <td className="data-table-empty" colSpan={columns.length}>
                {emptyText}
              </td>
            </tr>
          )}
          {view.map((row, idx) => {
            const key = rowKey(row);
            const group = groupKey?.(row);
            const showGroup =
              groupKey && (idx === 0 || groupKey(view[idx - 1]) !== group);
            const classes = [
              selectedKey != null && key === selectedKey ? "selected" : "",
              rowClass?.(row) ?? "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <Fragment key={key}>
              {showGroup && (
                <tr className="data-table-group-row">
                  <td colSpan={columns.length}>{groupLabel ? groupLabel(row) : group}</td>
                </tr>
              )}
              <tr
                className={classes || undefined}
                onClick={(e) => {
                  onSelect?.(row, e, view);
                  // Focus the grid for arrow-key selection — but only when it has a
                  // selection, and never when the click was on a control inside a cell:
                  // the grid's scroll box is focusable in current Chromium even without
                  // a tabIndex, so focusing it pulled the caret out of an input the user
                  // had just clicked into (the bag entry dialogs).
                  const onControl = (e.target as HTMLElement).closest("input, select, textarea, button, a");
                  if (onSelect && !onControl) wrapRef.current?.focus();
                }}
                onDoubleClick={() => onDoubleClick?.(row)}
              >
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={cellClass(c)}
                    style={{
                      textAlign: c.align ?? "left",
                      // Flexible columns clamp (maxWidth 0 + the existing ellipsis CSS) when the
                      // table has best-fit columns, so it can never overflow horizontally.
                      maxWidth: widthOf(c) ?? (hasFit && !isFit(c) ? 0 : undefined),
                      width: isFit(c) ? "1%" : widths[c.key],
                      whiteSpace: isFit(c) ? "nowrap" : undefined,
                    }}
                    title={
                      !c.render ? String((row as never)[c.key] ?? "") || undefined : undefined
                    }
                  >
                    {c.render ? c.render(row) : String((row as never)[c.key] ?? "")}
                  </td>
                ))}
              </tr>
              </Fragment>
            );
          })}
        </tbody>
        {/* Totals sit under the last row — skipped when there's nothing to total. */}
        {view.length > 0 && columns.some((c) => c.footer) && (
          <tfoot>
            <tr>
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={cellClass(c)}
                  style={{ textAlign: c.align ?? "left" }}
                >
                  {c.footer?.(view)}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
