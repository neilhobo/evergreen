import { useEffect, useRef, useState } from "react";
import {
  PreviewResult,
  ProdConn,
  SyncResult,
  getSyncTables,
  previewSync,
  syncFromProd,
  testProdConnection,
} from "../../api/devSync";

// Everything the Sync Data page knows and can do, apart from how it is drawn: the PROD
// connection, the table choice, the preview and the run. SyncDataView draws a SyncModel; the
// page gives it this one.

export type SyncPhase = "idle" | "running" | "done" | "error";

export interface SyncModel {
  conn: ProdConn;
  setField: (field: keyof ProdConn, value: string) => void;
  canConnect: boolean;
  testing: boolean;
  test: { ok: boolean; message: string } | null;
  testConnection: () => void;

  /** Every local table ("schema.table"); null until read. */
  tables: string[] | null;
  tablesError: string;
  /** The tables a sync is limited to; null = all of them (and any added later). */
  selected: string[] | null;
  setSelected: (selection: string[] | null) => void;

  previewing: boolean;
  preview: PreviewResult | null;
  previewSecs: number;
  generatePreview: () => void;
  /** The changed tables a successful preview found: a sync then does just those. */
  previewedTables: string[] | null;

  phase: SyncPhase;
  syncSecs: number;
  result: SyncResult | null;
  error: string;
  run: () => void;
  /** Stops the preview or sync in flight. */
  cancel: () => void;
  /** Back to the start after a finished run. */
  reset: () => void;
}

const CONN_KEY = "devSyncProdConn";
const TABLES_KEY = "devSyncTables"; // saved table subset; absent = all tables

// Sensible starting point: the prod server's LAN IP + instance, and the prod DB name.
// Credentials are left blank for the developer to fill in.
const DEFAULT_CONN: ProdConn = {
  server: "192.168.250.5\\NTPRO",
  database: "GbEvergreen",
  user: "",
  password: "",
};

function loadConn(): ProdConn {
  try {
    const raw = localStorage.getItem(CONN_KEY);
    if (raw) return { ...DEFAULT_CONN, ...JSON.parse(raw) };
  } catch {
    // ignore corrupt storage
  }
  return { ...DEFAULT_CONN };
}

function loadSelectedTables(): string[] | null {
  try {
    const raw = localStorage.getItem(TABLES_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore corrupt storage
  }
  return null;
}

const isAbort = (e: unknown) =>
  e instanceof DOMException ? e.name === "AbortError" : /abort/i.test(String(e));

export function useSyncData(): SyncModel {
  const [conn, setConn] = useState<ProdConn>(loadConn);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; message: string } | null>(null);

  const [tables, setTables] = useState<string[] | null>(null);
  const [tablesError, setTablesError] = useState("");
  const [selected, setSelectedState] = useState<string[] | null>(loadSelectedTables);

  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewSecs, setPreviewSecs] = useState(0);

  const [phase, setPhase] = useState<SyncPhase>("idle");
  const [syncSecs, setSyncSecs] = useState(0);
  const [result, setResult] = useState<SyncResult | null>(null);
  const [error, setError] = useState("");

  // Aborts the preview or sync in flight; dropping the connection cancels the work on the API too.
  const abortRef = useRef<AbortController | null>(null);
  const cancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
  };
  // Leaving the page mid-run abandons it.
  useEffect(() => cancel, []);

  function setField(field: keyof ProdConn, value: string) {
    setConn((c) => {
      const next = { ...c, [field]: value };
      try {
        localStorage.setItem(CONN_KEY, JSON.stringify(next));
      } catch {
        // ignore storage failures
      }
      return next;
    });
    setTest(null); // any edit invalidates the last test result
    setPreview(null); // …and the last preview
  }

  function setSelected(selection: string[] | null) {
    setSelectedState(selection);
    try {
      if (selection) localStorage.setItem(TABLES_KEY, JSON.stringify(selection));
      else localStorage.removeItem(TABLES_KEY);
    } catch {
      // ignore storage failures
    }
    setPreview(null); // a different choice of tables is a different preview
  }

  const canConnect = conn.server.trim() !== "" && conn.database.trim() !== "";

  async function testConnection() {
    setTesting(true);
    setTest(null);
    try {
      const r = await testProdConnection(conn);
      setTest({ ok: r.success, message: r.message });
    } catch (e) {
      setTest({ ok: false, message: String(e) });
    } finally {
      setTesting(false);
    }
  }

  // On arrival: the table list, and a connection test if there is a server to try.
  useEffect(() => {
    let live = true;
    getSyncTables()
      .then((t) => live && setTables(t))
      .catch((e) => live && setTablesError(String(e)));
    if (canConnect) void testConnection();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!previewing) return;
    setPreviewSecs(0);
    const id = setInterval(() => setPreviewSecs((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [previewing]);

  useEffect(() => {
    if (phase !== "running") return;
    setSyncSecs(0);
    const id = setInterval(() => setSyncSecs((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [phase]);

  async function generatePreview() {
    setPreviewing(true);
    setPreview(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      setPreview(await previewSync(conn, selected, ac.signal));
    } catch (e) {
      setPreview({
        success: false,
        durationMs: 0,
        tables: [],
        message: isAbort(e) ? "Preview cancelled." : String(e),
      });
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
      setPreviewing(false);
    }
  }

  // A successful preview already found exactly which tables changed — syncing just those skips
  // re-diffing every table on the server. Rows the preview could not diff ("… — preview
  // error: …") aren't real table names and are dropped.
  const previewedTables =
    preview?.success && preview.tables.length > 0
      ? preview.tables.map((t) => t.table).filter((t) => !t.includes(" — preview error:"))
      : null;

  async function run() {
    setPhase("running");
    setError("");
    setResult(null);
    // The preview proved local already matches prod: nothing to send.
    if (preview?.success && preview.tables.length === 0) {
      setResult({ success: true, durationMs: 0, tables: [], message: preview.message ?? "Already up to date." });
      setPhase("done");
      return;
    }
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      // Only the previewed tables when there are some; otherwise the chosen ones (or all).
      const r = await syncFromProd(
        conn,
        previewedTables && previewedTables.length > 0 ? previewedTables : selected,
        ac.signal,
      );
      setResult(r);
      setPhase(r.success ? "done" : "error");
    } catch (e) {
      // Cancelled: straight back to the start, so another run can be made.
      if (isAbort(e)) {
        setPhase("idle");
        return;
      }
      setError(String(e));
      setPhase("error");
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
    }
  }

  function reset() {
    setPhase("idle");
    setResult(null);
    setError("");
    setPreview(null);
  }

  return {
    conn,
    setField,
    canConnect,
    testing,
    test,
    testConnection: () => void testConnection(),
    tables,
    tablesError,
    selected,
    setSelected,
    previewing,
    preview,
    previewSecs,
    generatePreview: () => void generatePreview(),
    previewedTables,
    phase,
    syncSecs,
    result,
    error,
    run: () => void run(),
    cancel,
    reset,
  };
}
