import { stripTerminalSequences } from "@earendil-works/pi-tui";

export function line(value: unknown) {
  return typeof value === "string" ? stripTerminalSequences(value).replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim() : "";
}
