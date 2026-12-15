import { apiGet, apiPut } from "./client";

// The signed-in user's own layout of one grid: the column keys they have hidden (the cog beside
// a grid's search box > Configure grid) and the widths, in px, they have dragged columns to.
// Saved on the server, so it follows the user to whichever PC they sign in on.
export interface GridLayout {
  hidden: string[];
  widths: Record<string, number>;
}

export const getGridLayout = (gridKey: string) =>
  apiGet<GridLayout>(`/grid-layouts/${encodeURIComponent(gridKey)}`);
// Either half on its own: the one left out is kept as it is.
export const saveGridLayout = (gridKey: string, change: Partial<GridLayout>) =>
  apiPut<GridLayout>(`/grid-layouts/${encodeURIComponent(gridKey)}`, change);
