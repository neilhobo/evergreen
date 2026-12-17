import { apiGet, apiPost, apiPut } from "./client";

// Release notes: a deploy leaves a Draft, the super-admin reviews and publishes it (Super Admin >
// Release notes), staff read it in the What's new panel. See ReleaseNotesController.

export type NoteKind = "New" | "Improved" | "Fixed" | "Internal";
export const NOTE_KINDS: NoteKind[] = ["New", "Improved", "Fixed", "Internal"];

// ---- what staff read ----

export interface ReleaseNote {
  id: number;
  kind: NoteKind;
  title: string;
  body: string | null;
  /** Where in the app, as the menu names it. */
  area: string | null;
  /** Only office admins are shown this line. */
  adminsOnly: boolean;
}

export interface Release {
  id: number;
  version: string;
  datePublished: string | null;
  notes: ReleaseNote[];
}

export interface WhatsNew {
  /** Lines that became readable since this user last closed the panel. */
  unseen: Release[];
  /** Whether there is anything at all to read (shows the sidebar button). */
  hasAny: boolean;
}

export const getWhatsNew = () => apiGet<WhatsNew>("/release-notes/whats-new");
/** How many releases the panel lists to begin with, and how many more Show older adds. */
export const RELEASES_PAGE = 5;

export interface RecentReleases {
  releases: Release[];
  /** Older published releases exist beyond these. */
  hasMore: boolean;
}

export const getRecentReleases = (take: number = RELEASES_PAGE) =>
  apiGet<RecentReleases>(`/release-notes/recent?take=${take}`);
export const markReleaseNotesSeen = () => apiPost<void>("/release-notes/seen", {});

// ---- Super Admin > Release notes ----

export const RELEASE_STATUS = { draft: 0, published: 1, skipped: 2 } as const;
export const AUDIENCE = { everyone: 0, admins: 1, hidden: 2 } as const;

export interface AdminNote {
  id: number;
  sortOrder: number;
  kind: NoteKind;
  title: string;
  body: string | null;
  area: string | null;
  audience: number;
  /** The staged feature (flag name) the line is held behind, if any. */
  feature: string | null;
  visibleFrom: string | null;
}

export interface AdminRelease {
  id: number;
  version: string;
  status: number;
  dateCreated: string;
  datePublished: string | null;
  emailTo: string | null;
  dateEmailed: string | null;
  notes: AdminNote[];
}

export interface AdminReleaseRow {
  id: number;
  version: string;
  status: number;
  dateCreated: string;
  noteCount: number;
}

export interface AdminReleaseList {
  releases: AdminReleaseRow[];
  /** Who the last summary was emailed to. */
  defaultEmailTo: string | null;
}

export interface NoteInput {
  kind: NoteKind;
  title: string;
  body: string | null;
  area: string | null;
  audience: number;
  feature: string | null;
}

export const getAdminReleases = () => apiGet<AdminReleaseList>("/release-notes/admin");
export const getAdminRelease = (id: number) => apiGet<AdminRelease>(`/release-notes/admin/${id}`);
export const addReleaseNote = (releaseId: number, input: NoteInput) =>
  apiPost<AdminRelease>(`/release-notes/admin/${releaseId}/notes`, input);
export const updateReleaseNote = (noteId: number, input: NoteInput) =>
  apiPut<AdminRelease>(`/release-notes/admin/notes/${noteId}`, input);
export const deleteReleaseNote = (noteId: number) =>
  apiPost<AdminRelease>(`/release-notes/admin/notes/${noteId}/delete`, {});
export const publishRelease = (releaseId: number, emailTo: string | null) =>
  apiPost<{ release: AdminRelease; emailError: string | null }>(
    `/release-notes/admin/${releaseId}/publish`,
    { emailTo },
  );
export const setReleaseStatus = (releaseId: number, status: number) =>
  apiPost<AdminRelease>(`/release-notes/admin/${releaseId}/status/${status}`, {});

// ---- dev PC only: what the NEXT release would say (Unreleased changes) ----

export interface UnreleasedFile {
  path: string;
  added: number;
  removed: number;
}

export interface UnreleasedNote {
  kind: NoteKind;
  title: string;
  body: string | null;
  area: string | null;
  audience: number;
  feature: string | null;
}

export interface Unreleased {
  /** When the last deploy was recorded; null = none yet, so files is only uncommitted work. */
  lastDeploy: string | null;
  files: UnreleasedFile[];
  filesError: string | null;
  /** release-notes\draft.json as it stands; null = not written yet. */
  draft: UnreleasedNote[] | null;
  draftError: string | null;
  draftModified: string | null;
}

/** 404 anywhere but a Development API running from a checkout (npm run dev:full). */
export const getUnreleased = () => apiGet<Unreleased>("/release-notes/admin/unreleased");
