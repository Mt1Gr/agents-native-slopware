import { arr, bool, int, method, obj, Server, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { worktrees } from "./plugin.ts";

const days = int({ min: 1, max: 30 });
const defaults = obj({ days, setup: bool() });
export const WorktreeSettings = worktrees.remote("settings", {
  version: 1,
  params: { workspace: WorkspaceId },
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    read: method(obj({}), obj({ mode: str(), defaults })),
    setMode: method(obj({ mode: str() }), obj({})),
    setDays: method(obj({ days }), obj({})),
    setSetup: method(obj({ setup: bool() }), obj({})),
  },
});

export const Worktrees = worktrees.remote("worktrees", {
  version: 1,
  params: { workspace: WorkspaceId, machine: MachineId },
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    request: method(
      obj({ action: str(), cwd: str(), task: str(), paths: arr(str(), { max: 32 }), name: str() }),
      obj({ json: str() }),
    ),
  },
});
