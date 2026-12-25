import { homedir } from "node:os";
import { join } from "node:path";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { checkout } from "./checkout.ts";
import { Updates } from "./contract.ts";

export default defineFacet((host) => {
  const repo = checkout(join(homedir(), ".local/share/agents-native-slopware"));
  host.serve(Updates, () => ({
    check: () => repo.check(),
    apply: async ({ target }) => ({ ok: await repo.apply(target) }),
  }), { admit: admitOwner });
});
