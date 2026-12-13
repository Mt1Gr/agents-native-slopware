import { isToolCallEventType, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./uv.bash", import.meta.url));
const setup = `source '${script.replaceAll("'", "'\\''")}' || exit 1\n`;

export default function uv(pi: ExtensionAPI) {
  pi.on("tool_call", event => {
    if (!isToolCallEventType("bash", event)) return;
    // Let Bash resolve actual commands, including pipelines and subshells.
    if (/\b(?:python3?|pip3?|poetry)\b/.test(event.input.command)) {
      event.input.command = setup + event.input.command;
    }
  });
}
