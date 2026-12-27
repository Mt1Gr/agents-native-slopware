import { CURSOR_MARKER, renderFakeCursor, stripTerminalSequences } from "@earendil-works/pi-tui";

const [cursorStart, cursorEnd] = renderFakeCursor("\0").split("\0");

export function withoutCursor(row: string) {
  return row.replace(CURSOR_MARKER, "").replace(cursorStart, "").replace(cursorEnd, "");
}

export function line(value: unknown) {
  return typeof value === "string"
    ? stripTerminalSequences(value)
        .replace(/[\s\p{Cc}\p{Cf}]+/gu, " ")
        .trim()
    : "";
}
