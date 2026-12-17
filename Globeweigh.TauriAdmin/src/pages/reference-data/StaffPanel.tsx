import { ReactNode, useEffect, useMemo, useState } from "react";
import styles from "../../widgets/DetailPanel.module.css";
import { cx } from "../../widgets/DetailPanel";
import DataTable, { Column } from "../../components/DataTable";
import Highlight from "../../components/Highlight";
import { confirmDialog, messageDialog } from "../../components/confirmDialog";
import PageTabs, { PageTab } from "../../widgets/PageTabs";
import RoleConfigPanel from "./RoleConfigPanel";
import {
  RoleConfigRow,
  StaffRow,
  deleteStaff,
  getRoleConfig,
  getStaff,
  roleLabel,
  setRoleIntercomCalls,
  setStaffIntercomCalls,
  tagLabel,
  UserType,
  userTypeLabel,
} from "../../api/staff";
import { LeaveProfile, getAnnualLeaveAccessMe, getLeaveProfile, getStaffLeave } from "../../api/annualLeave";
import StaffEditModal from "./StaffEditModal";

// List order of the roles: Office Admin (2), Sales (6), Office User (3); any other role, or
// none (No login staff), goes last.
const ROLE_ORDER = [2, 6, 3];

function roleRank(r: StaffRow): number {
  const ranks = r.roleIds.map((id) => ROLE_ORDER.indexOf(id)).filter((i) => i >= 0);
  return ranks.length ? Math.min(...ranks) : ROLE_ORDER.length;
}

const STAFF_TABS: readonly PageTab<"list" | "roles">[] = [
  { key: "list", label: "Staff List" },
  { key: "roles", label: "Role Config" },
];

// Admin "Staff (Login)" — mirrors the WPF GlobeweighUserListView (add/edit/delete).
export default function StaffPanel() {
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [selected, setSelected] = useState<StaffRow | null>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<StaffRow | null | "new">(null);
  // Annual Leave (staged): whether this user manages it, and each Staff user's leave category.
  // Annual Leave has no staff of its own: people are put in it here, on their Staff record.
  const [canManageLeave, setCanManageLeave] = useState(false);
  const [leaveByUser, setLeaveByUser] = useState<Map<number, string>>(new Map());
  const [selectedLeave, setSelectedLeave] = useState<LeaveProfile | null>(null);

  async function loadLeave() {
    try {
      const rows = await getStaffLeave();
      setLeaveByUser(new Map(rows.map((r) => [r.userId, r.categoryName])));
    } catch {
      setLeaveByUser(new Map());
    }
  }

  useEffect(() => {
    getAnnualLeaveAccessMe()
      .then((a) => {
        setCanManageLeave(a.canView);
        if (a.canView) void loadLeave();
      })
      .catch(() => {});
  }, []);

  async function load() {
    setLoading(true);
    try {
      const data = await getStaff();
      setStaff(data);
      setSelected((cur) => (cur ? data.find((r) => r.id === cur.id) ?? null : null));
    } catch (err) {
      setStaff([]);
      void messageDialog("Failed to load staff.\n" + (err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  // The selected person's leave profile, for the details column (only for whoever manages
  // Annual Leave, and only for someone who is in it). Re-read when the list reloads.
  const selectedId = selected?.id ?? null;
  const selectedInLeave = selectedId !== null && leaveByUser.has(selectedId);
  useEffect(() => {
    setSelectedLeave(null);
    if (selectedId === null || !canManageLeave || !selectedInLeave) return;
    let stale = false;
    getLeaveProfile(selectedId)
      .then((p) => {
        if (!stale) setSelectedLeave(p);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [selectedId, canManageLeave, selectedInLeave, staff]);

  async function onDelete() {
    if (!selected) return;
    const name = `${selected.firstName ?? ""} ${selected.surname ?? ""}`.trim();
    if (!(await confirmDialog(`Delete user "${name}"?`))) return;
    try {
      await deleteStaff(selected.id);
      await load();
    } catch (err) {
      void messageDialog("Failed to delete.\n" + (err as Error).message);
    }
  }

  // Custom Configurations are changed straight from the details column, one switch at a time.
  const [savingConfig, setSavingConfig] = useState(false);

  async function onIntercomCalls(row: StaffRow, enabled: boolean) {
    setSavingConfig(true);
    try {
      const saved = await setStaffIntercomCalls(row.id, enabled);
      setStaff((cur) => cur.map((s) => (s.id === saved.id ? saved : s)));
      setSelected((cur) => (cur?.id === saved.id ? saved : cur));
    } catch (err) {
      void messageDialog("Failed to save.\n" + (err as Error).message);
    } finally {
      setSavingConfig(false);
    }
  }

  // The page's two tabs, and Role Config's rows: what each role gives by default. Loaded with
  // the page (the Edit dialog needs them too, for a role's default), ticked on the Role Config
  // tab. A role's default changing moves everyone on it, so the staff list is re-read.
  const [tab, setTab] = useState<"list" | "roles">("list");
  const [roleConfig, setRoleConfig] = useState<RoleConfigRow[]>([]);
  const [roleConfigLoading, setRoleConfigLoading] = useState(true);
  const [savingRoleId, setSavingRoleId] = useState<number | null>(null);

  useEffect(() => {
    getRoleConfig()
      .then(setRoleConfig)
      .catch(() => {}) // an API from before Role Config: the tab is simply empty
      .finally(() => setRoleConfigLoading(false));
  }, []);

  async function onRoleIntercomCalls(roleId: number, enabled: boolean) {
    setSavingRoleId(roleId);
    try {
      setRoleConfig(await setRoleIntercomCalls(roleId, enabled));
      await load();
    } catch (err) {
      void messageDialog("Failed to save.\n" + (err as Error).message);
    } finally {
      setSavingRoleId(null);
    }
  }

  const term = search.trim().toLowerCase();
  const filtered = useMemo(() => {
    const rows = term
      ? staff.filter((s) =>
          [s.firstName, s.surname, s.username].some((v) => v?.toLowerCase().includes(term)),
        )
      : staff;
    // Grouped by role: Office Admin, then Sales, then Office User, then everyone else. The sort
    // is stable, so the API's name order holds inside each group.
    return [...rows].sort((a, b) => roleRank(a) - roleRank(b));
  }, [staff, term]);

  const columns: Column<StaffRow>[] = [
    {
      key: "firstName",
      header: "First Name",
      render: (r) => <Highlight text={r.firstName} term={term} />,
    },
    {
      key: "surname",
      header: "Surname",
      render: (r) => <Highlight text={r.surname} term={term} />,
    },
    {
      key: "username",
      header: "Username",
      render: (r) => <Highlight text={r.username} term={term} />,
    },
    {
      key: "userTypeId",
      header: "Type",
      width: 100,
      render: (r) => <span className={`type-badge ut-${r.userTypeId}`}>{userTypeLabel(r.userTypeId)}</span>,
      sortValue: (r) => userTypeLabel(r.userTypeId),
    },
    {
      key: "roleIds",
      header: "Roles",
      render: (r) => r.roleIds.map(roleLabel).join(", "),
    },
    {
      // Not roles: extra features switched on for the person (Edit > Tags).
      key: "tags",
      header: "Tags",
      render: (r) =>
        (r.tags ?? []).map((t) => (
          <span key={t} className="staff-tag">
            {tagLabel(t)}
          </span>
        )),
      sortValue: (r) => (r.tags ?? []).map(tagLabel).join(", "),
    },
    {
      key: "disabled",
      header: "Status",
      width: 90,
      render: (r) => (r.disabled ? "Disabled" : "Active"),
    },
    ...(canManageLeave
      ? [
          {
            key: "annualLeave",
            header: "Annual Leave",
            width: 120,
            render: (r: StaffRow) => leaveByUser.get(r.id) ?? "",
            sortValue: (r: StaffRow) => leaveByUser.get(r.id) ?? "",
          } as Column<StaffRow>,
        ]
      : []),
  ];

  const selectedName = selected ? `${selected.firstName ?? ""} ${selected.surname ?? ""}`.trim() : "";
  const approver = selectedLeave?.approverUserId
    ? staff.find((s) => s.id === selectedLeave.approverUserId)
    : null;

  return (
    <div className="staff-page">
    <PageTabs tabs={STAFF_TABS} active={tab} onChange={setTab} />
    {tab === "roles" ? (
      <RoleConfigPanel
        rows={roleConfig}
        loading={roleConfigLoading}
        savingRoleId={savingRoleId}
        onIntercomCalls={(roleId, enabled) => void onRoleIntercomCalls(roleId, enabled)}
      />
    ) : (
    <div className="po-open-layout">
    <div className="po-main">
      <div className="toolbar">
        <input
          className="form-input toolbar-search"
          placeholder="Search staff…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {loading && <span className="toolbar-note">Loading…</span>}
        <div className="toolbar-right">
          <button className="btn-primary" onClick={() => setEditing("new")}>
            Add
          </button>
          <button className="toolbar-btn" disabled={!selected} onClick={() => setEditing(selected)}>
            Edit
          </button>
          <button className="toolbar-btn" disabled={!selected} onClick={onDelete}>
            Delete
          </button>
          <button
            className="toolbar-btn"
            onClick={() => {
              void load();
              if (canManageLeave) void loadLeave();
            }}
            disabled={loading}
          >
            Refresh
          </button>
        </div>
      </div>

      <DataTable
        columns={columns}
        rows={filtered}
        rowKey={(r) => r.id}
        selectedKey={selected?.id ?? null}
        onSelect={setSelected}
        onDoubleClick={(r) => setEditing(r)}
        emptyText={loading ? "Loading…" : "No staff"}
      />

      {editing !== null && (
        <StaffEditModal
          existing={editing === "new" ? null : editing}
          canManageLeave={canManageLeave}
          roleConfig={roleConfig}
          onClose={(saved) => {
            setEditing(null);
            if (saved) {
              void load();
              if (canManageLeave) void loadLeave();
            }
          }}
        />
      )}
    </div>

    {/* The selected person's details: a column of its own beside the grid, always there (it
        never folds away); with nobody selected it says so. No password or passcode here: those
        stay behind Edit. */}
    <div className="po-side staff-side">
      <h3 className="po-side-title">Selected Details</h3>
      {!selected ? (
        <div className="staff-side-empty">
          <span className="staff-side-empty-mark" aria-hidden="true" />
          <strong>Nothing selected</strong>
          <span>Click a person in the list to see their details here.</span>
        </div>
      ) : (
        <div className="staff-side-body">
          <section className={styles.section}>
            <h3 className={cx(styles.sectionTitle, styles.sectionTitleRow)}>
              <span>User Details</span>
              <span className={cx(styles.statusTag, selected.disabled && styles.statusDeleted)}>
                {selected.disabled ? "Disabled" : "Active"}
              </span>
            </h3>
            <DetailField label="Name" value={selectedName} />
            <DetailField
              label="User Type"
              value={
                <span className={`type-badge ut-${selected.userTypeId}`}>
                  {userTypeLabel(selected.userTypeId)}
                </span>
              }
            />
            <DetailField label="Username" value={selected.username} stacked />
          </section>

          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>Access</h3>
            <DetailField label="Role" value={selected.roleIds.map(roleLabel).join(", ")} />
            <DetailField
              label="Tags"
              value={
                selected.tags?.length
                  ? selected.tags.map((t) => (
                      <span key={t} className="staff-tag">
                        {tagLabel(t)}
                      </span>
                    ))
                  : null
              }
            />
          </section>

          {canManageLeave && (
            <section className={styles.section}>
              <h3 className={styles.sectionTitle}>Annual Leave</h3>
              {!leaveByUser.has(selected.id) ? (
                <DetailField label="Annual Leave" value={null} empty="Not in Annual Leave" />
              ) : (
                <>
                  <DetailField label="Category" value={leaveByUser.get(selected.id)} />
                  <DetailField label="Started" value={fmtDate(selectedLeave?.startDate)} />
                  <DetailField label="Leaving" value={fmtDate(selectedLeave?.endDate)} />
                  <DetailField
                    label="Approver"
                    value={approver ? `${approver.firstName ?? ""} ${approver.surname ?? ""}`.trim() : null}
                  />
                  <DetailField label="Email" value={selectedLeave?.email ?? selectedLeave?.loginEmail} stacked />
                </>
              )}
            </section>
          )}

          {/* Features set person by person (not roles, not tags), changed here and saved at
              once. Intercom calls: off for Sales unless switched on, on for everyone else. */}
          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>Custom Configurations</h3>
            <DetailField
              label="Intercom"
              value={
                selected.userTypeId === UserType.Touch || selected.userTypeId === UserType.NoLogin ? (
                  <span className={styles.muted}>No office login</span>
                ) : (
                  <label className="staff-side-switch">
                    <input
                      type="checkbox"
                      checked={selected.intercomCalls ?? true}
                      disabled={savingConfig || selected.intercomCalls === undefined}
                      onChange={(e) => void onIntercomCalls(selected, e.target.checked)}
                    />
                    <span>Incoming calls</span>
                  </label>
                )
              }
            />
          </section>
        </div>
      )}
    </div>
    </div>
    )}
    </div>
  );
}

// One label/value row of the details column; a blank value shows as a muted dash.
// `stacked` puts the value on its own line under the label, across both columns, so a long one
// (an email address as the username) is not broken mid-word.
function DetailField({
  label,
  value,
  empty = "—",
  stacked = false,
}: {
  label: string;
  value: ReactNode;
  empty?: string;
  stacked?: boolean;
}) {
  const blank = value === null || value === undefined || value === "";
  return (
    <div className={cx(styles.field, stacked && "staff-side-stacked")}>
      <span className={styles.fieldLabel}>{label}</span>
      <span className={cx(styles.fieldValue, blank && styles.muted)}>{blank ? empty : value}</span>
    </div>
  );
}

// yyyy-mm-dd (as the API sends a date) → dd/mm/yyyy.
function fmtDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}
