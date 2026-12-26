import { arr, method, obj, Server, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { worktrees } from "./plugin.ts";

export const Worktrees = worktrees.remote("worktrees", {
  version: 1,
  params: { workspace: WorkspaceId, machine: MachineId },
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    request: method(obj({ action: str(), cwd: str(), task: str(), paths: arr(str(), { max: 32 }), name: str() }), obj({ json: str() })),
  },
});
