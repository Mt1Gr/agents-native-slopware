import type { Theme } from "@earendil-works/pi-coding-agent";
import { foregroundAnsi, mixColors, parseColor, truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

// Extensions can load separate copies of this module. A message opts into
// grouping by exposing its expansion state under the same symbol in both.
export const messageBranch = Symbol.for("agents-native-slopware.messageBranch");
export type MessageBranch = { expanded: boolean; branch?: boolean };

// Branches include pre-styled headers from Pi. Fade their normal foregrounds
// together, leaving status colors and the expanded output alone.
export function quietBranch(theme: Theme, text: string) {
  const background = parseColor(theme.appearance === "light" ? "#ffffff" : "#000000");
  const tokens = ["dim", "muted", "toolTitle", "accent"] as const;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Match ANSI foreground color sequences.
  return text.replace(/\x1b\[(?:38;[25];[\d;]+|3[0-7]|9[0-7])m(?:\x1b\[2m)?/g, (ansi) => {
    const token = tokens.find((key) => theme.getFgAnsi(key) === ansi);
    if (!token) return ansi;
    return foregroundAnsi(mixColors(theme.colors[token], background, 0.45, "srgb"), theme.getColorMode());
  });
}

export function branchLines(label: string, theme: Theme, pad: number, width: number, open = false) {
  const room = Math.max(1, width - 2 * pad - 2);
  const prefix = " ".repeat(pad);
  return wrapTextWithAnsi(label, room).map((text, i) => {
    const guide = i ? "  " : theme.fg("muted", open ? "▾ " : "▸ ");
    const line = prefix + guide + text;
    return truncateToWidth(open ? line : quietBranch(theme, line), width);
  });
}
