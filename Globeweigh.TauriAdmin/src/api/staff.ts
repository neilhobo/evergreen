import { apiGet, apiPost, apiPut, request } from "./client";

// Mirrors Globeweigh.Api StaffController StaffRow (camelCase JSON).
export interface StaffRow {
  id: number;
  userTypeId: number;
  firstName: string | null;
  surname: string | null;
  username: string | null;
  password: string | null;
  passcode: string | null;
  disabled: boolean;
  costingAccess: boolean;
  /** Gets the intercom's incoming-call card: their own setting, or their role's default
   *  (Sales: no). Absent from an API older than the setting. */
  intercomCalls?: boolean;
  roleIds: number[];
  /** STAFF_TAGS keys: extra features switched on for this person (not roles). */
  tags: string[];
}

// The tags a Staff user can be given (mirrors the API's StaffTags). A tag is NOT a role: it
// switches on one extra feature for that person, whatever their role. A fixed list, because each
// tag arrives with the feature behind it; `gives` says what that is, in the editor.
export const STAFF_TAGS: { key: string; label: string; gives: string }[] = [
  {
    key: "PosCreator",
    label: "POS creator",
    gives: "Mobile app: a POS Boards list of the open orders with a POS board, to mark each product's board made up.",
  },
];

export function tagLabel(key: string): string {
  return STAFF_TAGS.find((t) => t.key === key)?.label ?? key;
}

// Writable fields (mirrors StaffInput).
export interface StaffInput {
  userTypeId: number;
  firstName: string | null;
  surname: string | null;
  username: string | null;
  password: string | null;
  passcode: string | null;
  disabled: boolean;
  costingAccess: boolean;
  roleIds: number[];
  tags: string[];
}

// Mirrors Globeweigh.Model eUserType.
export const UserType = {
  Office: 1,
  Touch: 2,
  Both: 3,
  // Kept for Annual Leave only (drivers, factory): no username, password or passcode, so they
  // cannot sign in to anything until given another type.
  NoLogin: 4,
} as const;

export function userTypeLabel(id: number): string {
  switch (id) {
    case UserType.Office:
      return "Office";
    case UserType.Touch:
      return "Touch";
    case UserType.NoLogin:
      return "No login";
    default:
      return "Both";
  }
}

// Assignable roles (mirrors eUserRole). GlobeweighAdmin (1) is excluded — not user-assignable
// — and so is Factory User (4): the Touch login picker is driven by User Type (Touch/Both),
// not by a role, so that role has been retired. Weighbridge User (5) is retired too (nothing
// was gated on it). A user holds exactly one role.
export const ASSIGNABLE_ROLES: { id: number; label: string }[] = [
  { id: 2, label: "Office Admin" },
  { id: 3, label: "Office User" },
  { id: 6, label: "Sales" },
];

// Labels for display, including retired roles that may still linger on existing users.
const ROLE_LABELS: Record<number, string> = {
  1: "Globeweigh Admin",
  4: "Factory User",
  5: "Weighbridge User",
  ...Object.fromEntries(ASSIGNABLE_ROLES.map((r) => [r.id, r.label])),
};

export function roleLabel(id: number): string {
  return ROLE_LABELS[id] ?? `Role ${id}`;
}

export const getStaff = () => apiGet<StaffRow[]>("/staff");
export const createStaff = (input: StaffInput) => apiPost<StaffRow>("/staff", input);
export const updateStaff = (id: number, input: StaffInput) =>
  apiPut<StaffRow>(`/staff/${id}`, input);
// A custom configuration: whether this person gets the intercom's incoming-call card.
export const setStaffIntercomCalls = (id: number, enabled: boolean) =>
  apiPut<StaffRow>(`/staff/${id}/intercom-calls`, { enabled });

// What one role gives by default (the Role Config tab). A person's own setting overrides it.
export interface RoleConfigRow {
  roleId: number;
  intercomCalls: boolean;
}

export const getRoleConfig = () => apiGet<RoleConfigRow[]>("/staff/role-config");
// Returns every role, as it now stands.
export const setRoleIntercomCalls = (roleId: number, enabled: boolean) =>
  apiPut<RoleConfigRow[]>(`/staff/role-config/${roleId}/intercom-calls`, { enabled });

export const deleteStaff = (id: number) => request<void>("DELETE", `/staff/${id}`);
