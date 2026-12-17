import { useCallback, useEffect, useState } from "react";
import {
  NoteKind,
  RELEASES_PAGE,
  Release,
  getRecentReleases,
  getWhatsNew,
  markReleaseNotesSeen,
} from "../api/releaseNotes";
import styles from "./WhatsNew.module.css";

// The What's new panel and the sidebar button that opens it.
//
// Release notes are published by hand (Super Admin > Release notes), usually a while after the
// build that carries the changes, so the panel is tied to PUBLISHING rather than to the UI
// refresh: it opens by itself once, the next time the app starts (sign-in or an update refresh)
// with lines this user has not seen. Notes published while the app is already open only light
// the dot on the button - a panel sliding over someone mid-order would be a nuisance.
//
// Closing it records "seen" on the server, per user, so it follows them between PCs.

const RECHECK_MS = 10 * 60 * 1000;
const KIND_ORDER: NoteKind[] = ["New", "Improved", "Fixed", "Internal"];

function longDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export function ReleaseNotesList({ releases }: { releases: Release[] }) {
  return (
    <>
      {releases.map((release) => (
        <section key={release.id} className={styles.release}>
          <div className={styles.releaseDate}>{longDate(release.datePublished)}</div>
          {KIND_ORDER.filter((k) => release.notes.some((n) => n.kind === k)).map((kind) => (
            <div key={kind} className={styles.group}>
              <div className={`${styles.kind} ${styles[`kind${kind}`]}`}>{kind}</div>
              {release.notes
                .filter((n) => n.kind === kind)
                .map((n) => (
                  <div key={n.id} className={styles.note}>
                    <div className={styles.noteTitle}>{n.title}</div>
                    {n.body && <div className={styles.noteBody}>{n.body}</div>}
                    {(n.area || n.adminsOnly) && (
                      <div className={styles.noteArea}>
                        {n.area}
                        {n.adminsOnly && <span className={styles.adminsOnly}>Office admins</span>}
                      </div>
                    )}
                  </div>
                ))}
            </div>
          ))}
        </section>
      ))}
    </>
  );
}

export default function WhatsNew({ sidebarOpen = true }: { sidebarOpen?: boolean }) {
  const [hasAny, setHasAny] = useState(false);
  const [unseen, setUnseen] = useState(false);
  // null = closed. `fresh` = it opened with the unseen lines, not the history. `take` = how many
  // releases of history are listed (0 while fresh); `hasMore` = Show older has somewhere to go.
  const [panel, setPanel] = useState<{
    releases: Release[];
    fresh: boolean;
    take: number;
    hasMore: boolean;
  } | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let first = true;
    async function check() {
      try {
        const w = await getWhatsNew();
        if (cancelled) return;
        setHasAny(w.hasAny);
        setUnseen(w.unseen.length > 0);
        if (first && w.unseen.length > 0) setPanel({ releases: w.unseen, fresh: true, take: 0, hasMore: true });
      } catch {
        // No notes is the right answer when the server cannot be asked.
      } finally {
        first = false;
      }
    }
    void check();
    const timer = window.setInterval(() => void check(), RECHECK_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const close = useCallback(() => {
    setPanel(null);
    setUnseen(false);
    void markReleaseNotesSeen().catch(() => {});
  }, []);

  useEffect(() => {
    if (!panel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel, close]);

  async function showHistory(take: number) {
    const recent = await getRecentReleases(take);
    setPanel({ releases: recent.releases, fresh: false, take, hasMore: recent.hasMore });
  }

  async function open() {
    try {
      // With something unread, lead with exactly that; otherwise the last few releases.
      const w = await getWhatsNew();
      if (w.unseen.length > 0) setPanel({ releases: w.unseen, fresh: true, take: 0, hasMore: true });
      else await showHistory(RELEASES_PAGE);
    } catch {
      // stay closed
    }
  }

  // Show older: from the unread lines to the recent history, then further back a page at a
  // time. The list is re-read whole, so it stays in step with anything published meanwhile.
  async function showOlder() {
    if (!panel || loadingOlder) return;
    setLoadingOlder(true);
    try {
      await showHistory(panel.take + RELEASES_PAGE);
    } catch {
      // leave the list as it is
    } finally {
      setLoadingOlder(false);
    }
  }

  if (!hasAny) return null;

  return (
    <>
      <button
        type="button"
        className={`${styles.button} ${sidebarOpen ? "" : styles.buttonCollapsed}`}
        onClick={() => void open()}
        title="What's new"
      >
        <span className={`${styles.dot} ${unseen ? styles.dotOn : ""}`} />
        {sidebarOpen && <span>What's new</span>}
      </button>

      {panel && (
        <div className={styles.scrim} onMouseDown={close}>
          <aside
            className={styles.panel}
            role="dialog"
            aria-label="What's new"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <header className={styles.header}>
              <div className={styles.headerText}>
                {panel.fresh && <div className={styles.eyebrow}>Since you last looked</div>}
                <h2 className={styles.title}>What's new</h2>
              </div>
              <button type="button" className={styles.close} onClick={close} aria-label="Close">
                ✕
              </button>
            </header>
            <div className={styles.scroll}>
              {panel.releases.length === 0 ? (
                <p className={styles.empty}>Nothing new.</p>
              ) : (
                <ReleaseNotesList releases={panel.releases} />
              )}
              {panel.hasMore && (
                <button
                  type="button"
                  className={styles.older}
                  disabled={loadingOlder}
                  onClick={() => void showOlder()}
                >
                  {loadingOlder ? "Loading…" : "Show older"}
                </button>
              )}
            </div>
            <footer className={styles.footer}>
              <button type="button" className={styles.gotIt} onClick={close}>
                Got it
              </button>
            </footer>
          </aside>
        </div>
      )}
    </>
  );
}
