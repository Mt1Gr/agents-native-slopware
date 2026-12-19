export const panelOverlay = { overlay: true, overlayOptions: { width: "75%", minWidth: 86 } } as const;

// Keep ten items at 24 rows, then grow with the terminal. Reserve seven frame rows and one spare.
export function listPage(rows: number) {
  return Math.max(1, Math.min(10, rows - 8), rows - 14);
}
