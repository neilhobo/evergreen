import DataTable, { Column } from "../../components/DataTable";
import { RoleConfigRow, roleLabel } from "../../api/staff";

interface Props {
  rows: RoleConfigRow[];
  loading: boolean;
  /** The role being saved, if any: its boxes are held until the save returns. */
  savingRoleId: number | null;
  onIntercomCalls: (roleId: number, enabled: boolean) => void;
}

// Admin > Staff (Login) > Role Config: what each role gives by default, one row per role and
// one tick column per configuration, saved as it is ticked. A person's own setting (Staff List
// > Selected Details > Custom Configurations) overrides their role's.
export default function RoleConfigPanel({ rows, loading, savingRoleId, onIntercomCalls }: Props) {
  const columns: Column<RoleConfigRow>[] = [
    {
      key: "roleId",
      header: "Role",
      width: 200,
      render: (r) => roleLabel(r.roleId),
    },
    {
      key: "intercomCalls",
      header: "Intercom calls",
      width: 130,
      render: (r) => (
        <input
          type="checkbox"
          aria-label={`${roleLabel(r.roleId)}: intercom incoming calls`}
          checked={r.intercomCalls}
          disabled={savingRoleId === r.roleId}
          onChange={(e) => onIntercomCalls(r.roleId, e.target.checked)}
        />
      ),
    },
    // Takes up the rest of the row, so the two columns above keep their widths.
    { key: "spacer", header: "", render: () => null },
  ];

  return (
    <div className="po-main">
      <div className="toolbar">
        <span className="toolbar-note">
          What everyone in a role gets, unless it has been set for the person on the Staff List.
        </span>
      </div>
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.roleId}
        emptyText={loading ? "Loading…" : "No roles"}
      />
    </div>
  );
}
