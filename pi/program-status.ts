// Pi consumes the OSC 7501 handshake before extension input listeners run.
export function usesProgramStatus() {
  const { PI_PROGRAM_STATUS, HC_TERMINAL_ID, REX_BLOCK, TMUX, STY } = process.env;
  if (PI_PROGRAM_STATUS === "0" || PI_PROGRAM_STATUS === "1") return PI_PROGRAM_STATUS === "1";
  return !TMUX && !STY && Boolean(HC_TERMINAL_ID || REX_BLOCK);
}
