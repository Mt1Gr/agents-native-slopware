import {
  arr,
  bool,
  method,
  obj,
  oneOf,
  opt,
  type PersonId,
  Server,
  SessionId,
  type ShareRow,
  type Static,
  str,
  WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { yolo } from "./plugin.ts";

export function unchanged(row: ShareRow, owner: PersonId, previous: Entry["previous"]) {
  return (
    row.rowHere &&
    row.set === "admin" &&
    (previous !== undefined || !row.extrasHere.length) &&
    row.elevation === null &&
    row.by.kind === "person" &&
    row.by.person === owner
  );
}

export const Entry = obj({
  session: SessionId,
  name: str(),
  previous: opt(oneOf("viewer", "participant", "editor")),
  phase: oneOf("granting", "interrupted", "active", "removing", "review", "excluded"),
});
export type Entry = Static<typeof Entry>;
export const Ledger = obj({ enabled: bool(), entries: arr(Entry) });
export const Mode = yolo.remote("mode", {
  version: 1,
  params: { pi: WorkspaceId },
  hostAddress: () => Server(),
  admission: obj({}),
  state: { ledger: Ledger, stopFailed: bool() },
  methods: {
    toggle: method(obj({ enabled: bool() })),
    reconcile: method(obj({ session: SessionId, action: oneOf("check", "keep", "remove", "retry", "skip") })),
  },
});
