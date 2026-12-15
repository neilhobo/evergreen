// Date/number display helpers matching the WPF grid formats.

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()}`;
}

// An order's delivery: "ASAP" (no date), the day, or — when the order is for a week rather
// than a day (deliveryIsWeek; the date is that week's Monday) — "W/C 30/11/2026". long spells
// it out ("Week commencing 30/11/2026") where there is room.
export function fmtDelivery(iso: string | null | undefined, isWeek?: boolean | null, long = false): string {
  if (!iso) return "ASAP";
  return isWeek ? `${long ? "Week commencing" : "W/C"} ${fmtDate(iso)}` : fmtDate(iso);
}

// yyyy-MM-dd of the Monday of the week a day falls in (today's when none is given).
export function mondayOf(day?: string | Date | null): string {
  const d = day ? new Date(day) : new Date();
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  return toDateInput(m.toISOString());
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${fmtDate(iso)} ${hh}:${mi}`;
}

export function fmtQty(n: number | null | undefined): string {
  if (n == null) return "";
  return Math.round(n).toLocaleString("en-GB");
}

// A cubic meter quantity: up to 2 decimals, none when whole (46.7, 90). fmtQty would round
// 46.7 m³ to 47.
export function fmtM3(n: number | null | undefined): string {
  if (n == null) return "";
  return n.toLocaleString("en-GB", { maximumFractionDigits: 2 });
}

// Like fmtQty but keeps 2 decimal places (e.g. sample box weights).
export function fmtQty2(n: number | null | undefined): string {
  if (n == null) return "";
  return n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// yyyy-MM-dd for <input type="date"> values.
export function toDateInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

// yyyy-MM-ddTHH:mm in local time for <input type="datetime-local"> values.
export function toDateTimeInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function todayInput(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}
