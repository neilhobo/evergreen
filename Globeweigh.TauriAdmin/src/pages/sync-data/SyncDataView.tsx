import { useEffect, useState } from "react";
import { ProdConn } from "../../api/devSync";
import { SyncModel } from "./useSyncData";
import "./SyncData.css";

// The Sync Data page as drawn: PROD -> Local across the top with the buttons, then the
// connection and table choice on the left and the changes (or the run) on the right. All in the
// page; nothing opens over it.

const FIELDS: { key: keyof ProdConn; label: string; placeholder?: string; password?: boolean }[] = [
  { key: "server", label: "Server", placeholder: "host\\instance" },
  { key: "database", label: "Database" },
  { key: "user", label: "User", placeholder: "(blank = Windows auth)" },
  { key: "password", label: "Password", password: true },
];

const busy = (m: SyncModel) => m.previewing || m.phase === "running";
const tableSummary = (m: SyncModel) =>
  m.selected ? `${m.selected.length} of ${m.tables?.length ?? "…"} tables` : "All tables";
const syncLabel = (m: SyncModel) =>
  m.previewedTables && m.previewedTables.length > 0
    ? `Sync ${m.previewedTables.length} changed table${m.previewedTables.length === 1 ? "" : "s"}`
    : "Sync PROD → Local";

// ---- the parts ----

function ConnFields({ m }: { m: SyncModel }) {
  return (
    <div className="sd-fields">
      {FIELDS.map((f) => (
        <label key={f.key} className="sd-field">
          <span>{f.label}</span>
          <input
            className="form-input"
            type={f.password ? "password" : "text"}
            value={m.conn[f.key]}
            placeholder={f.placeholder}
            autoComplete="off"
            disabled={busy(m)}
            onChange={(e) => m.setField(f.key, e.target.value)}
          />
        </label>
      ))}
    </div>
  );
}

function ConnStatus({ m }: { m: SyncModel }) {
  const state = m.testing ? "busy" : m.test ? (m.test.ok ? "ok" : "bad") : "idle";
  return (
    <span className={`sd-status sd-status-${state}`} title={m.test?.message}>
      <i />
      {m.testing ? "Testing connection…" : (m.test?.message ?? "Not tested")}
    </span>
  );
}

function TestButton({ m }: { m: SyncModel }) {
  return (
    <button className="toolbar-btn" onClick={m.testConnection} disabled={!m.canConnect || m.testing || busy(m)}>
      Test connection
    </button>
  );
}

function TablePicker({ m }: { m: SyncModel }) {
  const [filter, setFilter] = useState("");
  // Which list is showing: the tables a sync covers, or the ones left out of it.
  const [tab, setTab] = useState<"included" | "ignored">("included");
  if (m.tablesError) return <p className="sd-bad">{m.tablesError}</p>;
  if (!m.tables) return <p className="sd-muted">Loading tables…</p>;
  const all = m.tables;
  const checked = new Set(m.selected ?? all);
  const ignoredCount = all.length - all.filter((t) => checked.has(t)).length;
  const shown = all.filter(
    (t) => checked.has(t) === (tab === "included") && t.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  // Everything ticked is saved as "all", so a table added later is included too.
  const save = (next: Set<string>) => m.setSelected(next.size === all.length ? null : all.filter((t) => next.has(t)));
  const toggle = (t: string) => {
    const next = new Set(checked);
    if (next.has(t)) next.delete(t);
    else next.add(t);
    save(next);
  };
  return (
    <div className="sd-picker">
      <div className="sd-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "included"}
          className={tab === "included" ? "active" : undefined}
          onClick={() => setTab("included")}
        >
          Included <b>{all.length - ignoredCount}</b>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "ignored"}
          className={tab === "ignored" ? "active" : undefined}
          onClick={() => setTab("ignored")}
        >
          Ignored <b>{ignoredCount}</b>
        </button>
      </div>
      <div className="sd-picker-tools">
        <input
          className="form-input"
          value={filter}
          placeholder="Find a table"
          onChange={(e) => setFilter(e.target.value)}
        />
        <button className="toolbar-btn" onClick={() => m.setSelected(null)} disabled={busy(m)}>
          All
        </button>
        <button className="toolbar-btn" onClick={() => m.setSelected([])} disabled={busy(m)}>
          None
        </button>
      </div>
      <ul className="sd-picker-list">
        {shown.map((t) => (
          <li key={t}>
            <label>
              <input type="checkbox" checked={checked.has(t)} disabled={busy(m)} onChange={() => toggle(t)} />
              <span>{t}</span>
            </label>
          </li>
        ))}
        {shown.length === 0 && (
          <li className="sd-muted">
            {filter.trim()
              ? "No table matches"
              : tab === "ignored"
                ? "No tables are ignored — untick one under Included to leave it out."
                : "Every table is ignored."}
          </li>
        )}
      </ul>
    </div>
  );
}

function Working({ title, sub, onCancel }: { title: string; sub: string; onCancel: () => void }) {
  return (
    <div className="sd-working">
      <div className="sd-spinner" aria-hidden="true" />
      <p className="sd-working-title">{title}</p>
      <div className="sd-progress" aria-hidden="true">
        <div />
      </div>
      <p className="sd-muted">{sub}</p>
      <button className="toolbar-btn" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

// What a sync would change, each table with its share of the changes drawn as a bar.
function Changes({ m }: { m: SyncModel }) {
  if (m.previewing)
    return (
      <Working
        title="Generating preview…"
        sub={`Comparing prod and local tables — ${m.previewSecs}s`}
        onCancel={m.cancel}
      />
    );
  const p = m.preview;
  if (!p)
    return (
      <p className="sd-placeholder">
        Generate a preview to list the changes a sync would make. A sync without one compares and copies every
        chosen table.
      </p>
    );
  if (!p.success) return <p className="sd-bad">{p.message}</p>;
  if (p.tables.length === 0) return <p className="sd-ok">{p.message ?? "Local already matches PROD."}</p>;
  const max = Math.max(1, ...p.tables.map((t) => t.inserts + t.updates + t.deletes));
  return (
    <table className="sd-changes">
      <thead>
        <tr>
          <th>Table</th>
          <th />
          <th>New</th>
          <th>Updated</th>
          <th>Deleted</th>
        </tr>
      </thead>
      <tbody>
        {p.tables.map((t) => (
          <tr key={t.table}>
            <td>{t.table}</td>
            <td className="sd-bar-cell">
              <span className="sd-bar">
                <i className="new" style={{ width: `${(t.inserts / max) * 100}%` }} />
                <i className="upd" style={{ width: `${(t.updates / max) * 100}%` }} />
                <i className="del" style={{ width: `${(t.deletes / max) * 100}%` }} />
              </span>
            </td>
            <td className={t.inserts ? "new" : "zero"}>{t.inserts.toLocaleString()}</td>
            <td className={t.updates ? "upd" : "zero"}>{t.updates.toLocaleString()}</td>
            <td className={t.deletes ? "del" : "zero"}>{t.deletes.toLocaleString()}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// New / updated / deleted across the whole preview.
function Totals({ m }: { m: SyncModel }) {
  const p = m.preview;
  if (!p?.success || p.tables.length === 0) return null;
  const rows = p.tables;
  const sum = (f: (t: (typeof rows)[number]) => number) => rows.reduce((n, t) => n + f(t), 0).toLocaleString();
  return (
    <span className="sd-totals">
      <b>{rows.length}</b> table{rows.length === 1 ? "" : "s"}
      <span className="new">+{sum((t) => t.inserts)} new</span>
      <span className="upd">{sum((t) => t.updates)} updated</span>
      <span className="del">−{sum((t) => t.deletes)} deleted</span>
    </span>
  );
}

function PreviewButton({ m }: { m: SyncModel }) {
  return (
    <button className="toolbar-btn" onClick={m.generatePreview} disabled={!m.test?.ok || busy(m)}>
      {m.previewing ? "Generating…" : m.preview ? "Preview again" : "Generate preview"}
    </button>
  );
}

function SyncButton({ m }: { m: SyncModel }) {
  return (
    <button className="btn-primary sd-sync-btn" onClick={m.run} disabled={!m.canConnect || busy(m)}>
      {syncLabel(m)}
    </button>
  );
}

// The run: in progress, or how it ended.
function Run({ m }: { m: SyncModel }) {
  if (m.phase === "running")
    return (
      <Working
        title="Syncing changes from PROD…"
        sub={`Applying changes to local data — ${m.syncSecs}s`}
        onCancel={m.cancel}
      />
    );
  const failures = m.result?.tables.filter((t) => t.error) ?? [];
  const ok = m.phase === "done";
  return (
    <div className={ok ? "sd-result sd-result-ok" : "sd-result sd-result-bad"}>
      <p className="sd-result-title">{ok ? "Sync complete" : "Sync failed"}</p>
      <p>
        {m.error || m.result?.message}
        {m.result && m.result.durationMs > 0 && ` (${(m.result.durationMs / 1000).toFixed(1)}s)`}
      </p>
      {m.result && (
        <p className="sd-muted">
          {m.result.tables.length} table(s), {m.result.tables.reduce((n, t) => n + t.rowsCopied, 0).toLocaleString()}{" "}
          rows copied.
        </p>
      )}
      {failures.length > 0 && (
        <ul className="sd-failures">
          {failures.map((t) => (
            <li key={t.table}>
              <b>{t.table}</b>: {t.error}
            </li>
          ))}
        </ul>
      )}
      <button className="toolbar-btn" onClick={m.reset}>
        {ok ? "Done" : "Back"}
      </button>
    </div>
  );
}

// ---- the page ----

export default function SyncDataView({ m }: { m: SyncModel }) {
  const moving = m.phase === "running" || m.previewing;
  // The connection rarely changes, so it starts folded away (the band above already names the
  // server and database). A failed test opens it: that is when it needs looking at.
  const [connOpen, setConnOpen] = useState(false);
  const testFailed = m.test != null && !m.test.ok;
  useEffect(() => {
    if (testFailed) setConnOpen(true);
  }, [testFailed]);
  return (
    <div className="sd sd-3">
      <div className="sd-hero">
        <div className="sd-node">
          <span>PROD</span>
          <b>{m.conn.server || "—"}</b>
          <small>{m.conn.database || "—"}</small>
        </div>
        <div className={moving ? "sd-arrow moving" : "sd-arrow"} aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <div className="sd-node">
          <span>Local</span>
          <b>This PC</b>
          <small>{tableSummary(m)}</small>
        </div>
        <div className="sd-hero-side">
          <ConnStatus m={m} />
          {m.phase === "idle" && (
            <div className="sd-row">
              <PreviewButton m={m} />
              <SyncButton m={m} />
            </div>
          )}
        </div>
      </div>

      <div className="sd-cards">
        <section className="sd-card sd-card-setup">
          <button
            type="button"
            className={connOpen ? "sd-fold open" : "sd-fold"}
            aria-expanded={connOpen}
            onClick={() => setConnOpen((o) => !o)}
          >
            <i aria-hidden="true" />
            Connection
          </button>
          {connOpen && (
            <>
              <ConnFields m={m} />
              <div className="sd-row">
                <TestButton m={m} />
              </div>
            </>
          )}
          <h2>Tables</h2>
          <TablePicker m={m} />
        </section>
        <section className="sd-card sd-card-changes">
          <h2>
            {m.phase === "idle" ? "Changes" : "Sync"}
            {m.phase === "idle" && <Totals m={m} />}
          </h2>
          <div className="sd-scroll">{m.phase === "idle" ? <Changes m={m} /> : <Run m={m} />}</div>
        </section>
      </div>
    </div>
  );
}
