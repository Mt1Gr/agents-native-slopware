import { bool, method, obj, Server, str } from "@earendil-works/pi-roam/v1";
import { updater } from "./plugin.ts";

export const Updates = updater.remote("updates", {
  version: 2,
  params: {},
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    check: method(obj({}), obj({ current: str(), target: str() })),
    apply: method(obj({ target: str({ max: 64 }) }), obj({ ok: bool(), merged: bool() })),
  },
});
