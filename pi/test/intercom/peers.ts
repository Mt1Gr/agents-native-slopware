import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { IntercomClient } from "pi-intercom/broker/client.ts";

export default function peers(pi: ExtensionAPI) {
  const clients: IntercomClient[] = [];
  pi.registerCommand("add-peers", {
    handler: async (_, ctx) => {
      for (let i = 1; i <= 8; i++) {
        const client = new IntercomClient();
        await client.connect({
          name: `Peer ${i}`,
          cwd: `/project/${i}`,
          model: "fake",
          pid: process.pid,
          startedAt: Date.now(),
          lastActivity: Date.now(),
        });
        clients.push(client);
      }
      ctx.ui.notify("Peers connected", "info");
    },
  });
  pi.on("session_shutdown", async () => {
    await Promise.all(clients.map((client) => client.disconnect()));
  });
}
