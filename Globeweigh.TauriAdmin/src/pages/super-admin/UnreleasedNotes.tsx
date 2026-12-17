import { useEffect, useState } from "react";
import { AUDIENCE, Release, Unreleased, UnreleasedNote, getUnreleased } from "../../api/releaseNotes";
import { STAGED_FEATURES } from "../../api/features";
import { useFeatures } from "../../features";
import { ReleaseNotesList } from "../../components/WhatsNew";
import styles from "./ReleaseNotesPanel.module.css";

// Super Admin > Release notes > Unreleased changes. Dev PC only (npm run dev:full).
//
// A look at the NEXT release before it is deployed: the files changed since the last deploy,
// the notes written for them (release-notes\draft.json in the repo) and those notes drawn the
// way the What's new panel will draw them. Show-only on purpose - the draft is written in the
// repo (ask Claude for it) and Refresh re-reads it; the reviewing and publishing still happen
// on the real draft after the deploy.

const AUDIENCE_LABEL: Record<number, string> = {
  [AUDIENCE.everyone]: "Everyone",
  [AUDIENCE.admins]: "Admins",
  [AUDIENCE.hidden]: "Hidden",
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export default function UnreleasedNotes({ onBack }: { onBack: () => void }) {
  const { isOn } = useFeatures();
  const [data, setData] = useState<Unreleased | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Whose What's new panel the preview is drawing.
  const [asAdmin, setAsAdmin] = useState(false);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      setData(await getUnreleased());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const featureTitle = (name: string) => STAGED_FEATURES.find((f) => f.name === name)?.title ?? name;
  const isHeld = (n: UnreleasedNote) => n.feature != null && !isOn(n.feature);

  const draft = data?.draft ?? null;
  // What the panel would show this viewer if the draft were published as it stands.
  const preview: Release[] =
    draft == null
      ? []
      : [
          {
            id: 0,
            version: "next",
            datePublished: new Date().toISOString(),
            notes: draft
              .filter((n) => n.audience !== AUDIENCE.hidden && !isHeld(n))
              .filter((n) => asAdmin || n.audience === AUDIENCE.everyone)
              .map((n, i) => ({
                id: i,
                kind: n.kind,
                title: n.title,
                body: n.body,
                area: n.area,
                adminsOnly: n.audience === AUDIENCE.admins,
              })),
          },
        ];
  const added = data?.files.reduce((sum, f) => sum + f.added, 0) ?? 0;
  const removed = data?.files.reduce((sum, f) => sum + f.removed, 0) ?? 0;

  return (
    <div className="po-main">
      <div className={styles.wrap}>
        <div className={styles.head}>
          <h2 className={styles.title}>Unreleased changes</h2>
          <span className={styles.devTag}>This PC only</span>
          <button type="button" className={styles.plainBtn} disabled={loading} onClick={() => void load()}>
            {loading ? "Reading…" : "Refresh"}
          </button>
          <button type="button" className={styles.plainBtn} onClick={onBack}>
            Back to releases
          </button>
        </div>

        {error && <p className={styles.error}>{error}</p>}
        {!data && !error && <p className={styles.note}>Comparing this checkout with the last deploy…</p>}

        {data && (
          <div className={styles.columns}>
            <div className={styles.unreleasedMain}>
              <div className={styles.lines}>
                <div className={styles.sectionHead}>
                  Draft notes for the next release
                  {data.draftModified && <span> · written {when(data.draftModified)}</span>}
                </div>
                {data.draftError && <p className={styles.error}>{data.draftError}</p>}
                {draft == null && !data.draftError && (
                  <p className={styles.note}>
                    No draft yet. Ask Claude to "write the release notes draft" and press Refresh. It
                    is written to release-notes\draft.json, and the next dist ships that file.
                  </p>
                )}
                {draft?.length === 0 && <p className={styles.note}>The draft has no lines.</p>}
                {draft?.map((n, i) => (
                  <div key={i} className={`${styles.line} ${n.audience === AUDIENCE.hidden ? styles.lineHidden : ""}`}>
                    <div className={`${styles.kind} ${styles[`kind${n.kind}`]}`}>{n.kind}</div>
                    <div className={styles.lineText}>
                      <div className={styles.lineTitle}>{n.title}</div>
                      {n.body && <div className={styles.lineBody}>{n.body}</div>}
                      <div className={styles.lineMeta}>
                        {n.area && <span>{n.area}</span>}
                        {n.feature && (
                          <span className={isHeld(n) ? styles.heldTag : styles.liveTag}>
                            {isHeld(n) ? "Held until" : "Behind"} {featureTitle(n.feature)}
                            {isHeld(n) ? " is on" : " (on)"}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className={styles.audienceTag}>{AUDIENCE_LABEL[n.audience]}</span>
                  </div>
                ))}
              </div>

              <div className={styles.lines}>
                <div className={styles.sectionHead}>
                  {data.files.length} files changed
                  <span>
                    {" "}
                    · +{added} −{removed} ·{" "}
                    {data.lastDeploy
                      ? `since the deploy of ${when(data.lastDeploy)}`
                      : "uncommitted work only (no deploy has been recorded on this PC yet)"}
                  </span>
                </div>
                {data.filesError && <p className={styles.error}>{data.filesError}</p>}
                {data.files.map((f) => (
                  <div key={f.path} className={styles.fileRow}>
                    <span className={styles.filePath} title={f.path}>
                      {f.path}
                    </span>
                    <span className={styles.fileAdded}>+{f.added}</span>
                    <span className={styles.fileRemoved}>−{f.removed}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className={`${styles.side} ${styles.sideWide}`}>
              <section className={styles.box}>
                <div className={styles.boxLabel}>What's new panel preview</div>
                <div className={styles.segment} role="group" aria-label="Preview as" style={{ alignSelf: "flex-start" }}>
                  <button
                    type="button"
                    className={!asAdmin ? styles.segmentOn : undefined}
                    aria-pressed={!asAdmin}
                    onClick={() => setAsAdmin(false)}
                  >
                    Staff
                  </button>
                  <button
                    type="button"
                    className={asAdmin ? styles.segmentOn : undefined}
                    aria-pressed={asAdmin}
                    onClick={() => setAsAdmin(true)}
                  >
                    Office admins
                  </button>
                </div>
                {preview.length === 0 || preview[0].notes.length === 0 ? (
                  <p className={styles.boxEmpty}>
                    {draft == null ? "Nothing to preview until there is a draft." : "Nothing would show for this audience."}
                  </p>
                ) : (
                  <div className={styles.previewPanel}>
                    <ReleaseNotesList releases={preview} />
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
