import { useEffect, useState } from "react";
import {
  AUDIENCE,
  AdminNote,
  AdminRelease,
  AdminReleaseRow,
  NOTE_KINDS,
  NoteInput,
  NoteKind,
  RELEASE_STATUS,
  addReleaseNote,
  deleteReleaseNote,
  getAdminRelease,
  getAdminReleases,
  publishRelease,
  setReleaseStatus,
  updateReleaseNote,
} from "../../api/releaseNotes";
import { STAGED_FEATURES } from "../../api/features";
import { useFeatures } from "../../features";
import UnreleasedNotes from "./UnreleasedNotes";
import styles from "./ReleaseNotesPanel.module.css";

// Super Admin > Release notes: review the draft a deploy left, then publish it.
//
// Each deploy ships the notes written for it (release-notes/draft.json in the repo) and the API
// files them as a Draft. Staff see nothing until Publish. Here every line gets its wording and
// its audience (everyone / office admins / hidden); a line tied to a staged feature is held and
// appears by itself when that feature is switched on in Staging.

const STATUS_LABEL: Record<number, string> = {
  [RELEASE_STATUS.draft]: "Draft",
  [RELEASE_STATUS.published]: "Published",
  [RELEASE_STATUS.skipped]: "Skipped",
};
const AUDIENCES = [
  { value: AUDIENCE.everyone, label: "Everyone" },
  { value: AUDIENCE.admins, label: "Admins" },
  { value: AUDIENCE.hidden, label: "Hidden" },
];

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const dayTime = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const BLANK: NoteInput = {
  kind: "Improved",
  title: "",
  body: null,
  area: null,
  audience: AUDIENCE.everyone,
  feature: null,
};

function inputOf(n: AdminNote): NoteInput {
  return { kind: n.kind, title: n.title, body: n.body, area: n.area, audience: n.audience, feature: n.feature };
}

export default function ReleaseNotesPanel() {
  const { isOn } = useFeatures();
  const [rows, setRows] = useState<AdminReleaseRow[] | null>(null);
  // Dev PC only: the look at the NEXT release (UnreleasedNotes) in place of the released ones.
  const [unreleasedOpen, setUnreleasedOpen] = useState(false);
  const [release, setRelease] = useState<AdminRelease | null>(null);
  // Which line is being reworded: a note id, "new", or nothing.
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [form, setForm] = useState<NoteInput>(BLANK);
  const [emailOn, setEmailOn] = useState(false);
  const [emailTo, setEmailTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function loadList(selectId?: number) {
    const list = await getAdminReleases();
    setRows(list.releases);
    setEmailTo((prev) => prev || list.defaultEmailTo || "");
    const id = selectId ?? list.releases[0]?.id;
    setRelease(id ? await getAdminRelease(id) : null);
  }

  useEffect(() => {
    loadList().catch((e) => setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // One server call at a time; every call answers with the release as it now stands.
  async function run(work: () => Promise<AdminRelease | void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await work();
      if (updated) setRelease(updated);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const featureTitle = (name: string) => STAGED_FEATURES.find((f) => f.name === name)?.title ?? name;
  const isHeld = (n: AdminNote) => n.feature != null && !isOn(n.feature);

  function startEdit(n: AdminNote) {
    setForm(inputOf(n));
    setEditing(n.id);
  }

  function saveEdit() {
    if (!release || editing == null) return;
    const input: NoteInput = {
      ...form,
      title: form.title.trim(),
      body: form.body?.trim() || null,
      area: form.area?.trim() || null,
    };
    if (!input.title) {
      setError("A line needs a title.");
      return;
    }
    const target = editing;
    void run(async () => {
      const updated =
        target === "new" ? await addReleaseNote(release.id, input) : await updateReleaseNote(target, input);
      setEditing(null);
      return updated;
    });
  }

  function editor() {
    return (
      <div className={styles.editor}>
        <div className={styles.editorRow}>
          <label className={styles.field} style={{ flex: "none", width: 130 }}>
            <span>Type</span>
            <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as NoteKind })}>
              {NOTE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>Where in the app</span>
            <input
              value={form.area ?? ""}
              maxLength={100}
              placeholder="e.g. Admin › Staff"
              onChange={(e) => setForm({ ...form, area: e.target.value })}
            />
          </label>
        </div>
        <label className={styles.field}>
          <span>Title</span>
          <input
            autoFocus
            value={form.title}
            maxLength={200}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
        </label>
        <label className={styles.field}>
          <span>Detail (optional)</span>
          <textarea
            rows={3}
            value={form.body ?? ""}
            maxLength={1000}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
          />
        </label>
        <label className={styles.field}>
          <span>Hold until this staged feature is switched on</span>
          <select value={form.feature ?? ""} onChange={(e) => setForm({ ...form, feature: e.target.value || null })}>
            <option value="">Not held</option>
            {STAGED_FEATURES.map((f) => (
              <option key={f.name} value={f.name}>
                {f.title} ({isOn(f.name) ? "on" : "off"})
              </option>
            ))}
            {/* A flag that has since left the staged list (released in code). */}
            {form.feature && !STAGED_FEATURES.some((f) => f.name === form.feature) && (
              <option value={form.feature}>{form.feature}</option>
            )}
          </select>
        </label>
        <div className={styles.editorActions}>
          <button type="button" className={styles.primaryBtn} disabled={busy} onClick={saveEdit}>
            Save
          </button>
          <button type="button" className={styles.plainBtn} disabled={busy} onClick={() => setEditing(null)}>
            Cancel
          </button>
          {editing !== "new" && editing != null && (
            <button
              type="button"
              className={styles.dangerBtn}
              disabled={busy}
              onClick={() => {
                const id = editing;
                void run(async () => {
                  const updated = await deleteReleaseNote(id);
                  setEditing(null);
                  return updated;
                });
              }}
            >
              Delete line
            </button>
          )}
        </div>
      </div>
    );
  }

  if (unreleasedOpen) return <UnreleasedNotes onBack={() => setUnreleasedOpen(false)} />;

  if (rows === null) {
    return (
      <div className="po-main">
        <div className={styles.wrap}>{error ? <p className={styles.error}>{error}</p> : <p className={styles.note}>Loading…</p>}</div>
      </div>
    );
  }

  const notes = release?.notes ?? [];
  const shown = notes.filter((n) => n.audience !== AUDIENCE.hidden && !isHeld(n));
  const forEveryone = shown.filter((n) => n.audience === AUDIENCE.everyone);
  const forAdmins = shown.filter((n) => n.audience === AUDIENCE.admins);
  const held = notes.filter((n) => n.audience !== AUDIENCE.hidden && isHeld(n));
  const published = release?.status === RELEASE_STATUS.published;

  return (
    <div className="po-main">
      <div className={styles.wrap}>
        <div className={styles.head}>
          <h2 className={styles.title}>Release notes</h2>
          {/* Under npm run dev:full only: what the next dist would carry. */}
          {import.meta.env.DEV && (
            <button type="button" className={styles.devBtn} onClick={() => setUnreleasedOpen(true)}>
              Unreleased changes (this PC)
            </button>
          )}
          {rows.length > 0 && release && (
            <select
              className={styles.picker}
              value={release.id}
              disabled={busy}
              onChange={(e) => {
                setEditing(null);
                const id = Number(e.target.value);
                void run(() => getAdminRelease(id));
              }}
            >
              {rows.map((r) => (
                <option key={r.id} value={r.id}>
                  {day(r.dateCreated)} · {r.version} · {STATUS_LABEL[r.id === release.id ? release.status : r.status]}
                </option>
              ))}
            </select>
          )}
          {release && (
            <span className={`${styles.status} ${styles[`status${release.status}`]}`}>
              {release.status === RELEASE_STATUS.draft && "Not published · staff see nothing yet"}
              {published && `Published ${release.datePublished ? dayTime(release.datePublished) : ""}`}
              {release.status === RELEASE_STATUS.skipped && "Skipped · staff see nothing"}
            </span>
          )}
        </div>

        {error && <p className={styles.error}>{error}</p>}
        {notice && <p className={styles.notice}>{notice}</p>}

        {!release ? (
          <p className={styles.note}>
            No releases yet. The next deploy that carries a release-notes draft will appear here as a
            draft to review.
          </p>
        ) : (
          <div className={styles.columns}>
            <div className={styles.lines}>
              {notes.length === 0 && <p className={styles.note}>This release has no lines.</p>}
              {notes.map((n) =>
                editing === n.id ? (
                  <div key={n.id} className={styles.line}>
                    {editor()}
                  </div>
                ) : (
                  <div key={n.id} className={`${styles.line} ${n.audience === AUDIENCE.hidden ? styles.lineHidden : ""}`}>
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
                        <button type="button" className={styles.linkBtn} disabled={busy} onClick={() => startEdit(n)}>
                          Edit wording
                        </button>
                      </div>
                    </div>
                    <div className={styles.segment} role="group" aria-label="Who sees this line">
                      {AUDIENCES.map((a) => (
                        <button
                          key={a.value}
                          type="button"
                          className={n.audience === a.value ? styles.segmentOn : undefined}
                          aria-pressed={n.audience === a.value}
                          disabled={busy}
                          onClick={() =>
                            n.audience !== a.value &&
                            void run(() => updateReleaseNote(n.id, { ...inputOf(n), audience: a.value }))
                          }
                        >
                          {a.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ),
              )}
              {editing === "new" ? (
                <div className={styles.line}>{editor()}</div>
              ) : (
                <div className={styles.addRow}>
                  <button
                    type="button"
                    className={styles.linkBtn}
                    disabled={busy}
                    onClick={() => {
                      setForm(BLANK);
                      setEditing("new");
                    }}
                  >
                    Add a line
                  </button>
                </div>
              )}
            </div>

            <div className={styles.side}>
              <section className={styles.box}>
                <div className={styles.boxLabel}>What staff will see</div>
                {forEveryone.length === 0 ? (
                  <p className={styles.boxEmpty}>Nothing for everyone.</p>
                ) : (
                  <ul className={styles.previewList}>
                    {forEveryone.map((n) => (
                      <li key={n.id}>{n.title}</li>
                    ))}
                  </ul>
                )}
                {forAdmins.length > 0 && (
                  <div className={styles.previewAdmins}>
                    <span>Office admins also see:</span>
                    <ul className={styles.previewList}>
                      {forAdmins.map((n) => (
                        <li key={n.id}>{n.title}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>

              {held.length > 0 && (
                <section className={styles.box}>
                  <div className={styles.boxLabel}>Held until switched on</div>
                  <ul className={styles.previewList}>
                    {held.map((n) => (
                      <li key={n.id}>
                        {n.title} <span className={styles.heldFeature}>({featureTitle(n.feature!)})</span>
                      </li>
                    ))}
                  </ul>
                  <p className={styles.boxHint}>
                    These appear by themselves when the feature is turned on in Staging.
                  </p>
                </section>
              )}

              <section className={styles.box}>
                {!published ? (
                  <>
                    <label className={styles.check}>
                      <input type="checkbox" checked={emailOn} onChange={(e) => setEmailOn(e.target.checked)} />
                      Also email the summary
                    </label>
                    {emailOn && (
                      <input
                        className={styles.emailTo}
                        value={emailTo}
                        placeholder="name@example.com; another@example.com"
                        onChange={(e) => setEmailTo(e.target.value)}
                      />
                    )}
                    <button
                      type="button"
                      className={styles.primaryBtn}
                      disabled={busy || editing != null || (emailOn && !emailTo.trim())}
                      onClick={() =>
                        void run(async () => {
                          const result = await publishRelease(release.id, emailOn ? emailTo.trim() : null);
                          if (result.emailError) setError(result.emailError);
                          else setNotice(emailOn ? "Published and emailed." : "Published.");
                          setRows((prev) =>
                            prev ? prev.map((r) => (r.id === release.id ? { ...r, status: RELEASE_STATUS.published } : r)) : prev,
                          );
                          return result.release;
                        })
                      }
                    >
                      Publish {shown.length} {shown.length === 1 ? "note" : "notes"}
                    </button>
                    {release.status === RELEASE_STATUS.draft ? (
                      <button
                        type="button"
                        className={styles.plainBtn}
                        disabled={busy}
                        onClick={() => void run(() => setReleaseStatus(release.id, RELEASE_STATUS.skipped))}
                      >
                        Skip this release
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={styles.plainBtn}
                        disabled={busy}
                        onClick={() => void run(() => setReleaseStatus(release.id, RELEASE_STATUS.draft))}
                      >
                        Back to draft
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <p className={styles.boxHint} style={{ marginTop: 0 }}>
                      Live in the What's new panel. Wording and audience can still be changed.
                      {release.dateEmailed && release.emailTo
                        ? ` Emailed ${dayTime(release.dateEmailed)} to ${release.emailTo}.`
                        : ""}
                    </p>
                    <button
                      type="button"
                      className={styles.plainBtn}
                      disabled={busy}
                      onClick={() => void run(() => setReleaseStatus(release.id, RELEASE_STATUS.draft))}
                    >
                      Back to draft
                    </button>
                  </>
                )}
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
