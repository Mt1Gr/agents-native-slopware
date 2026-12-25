import { bool, oneOf, method, obj, Server, str } from "@earendil-works/pi-roam/v1";
import { updater } from "./plugin.ts";

export const Updates = updater.remote("updates", {
  version: 4,
  params: {},
  hostAddress: () => Server(),
  admission: obj({}),
  state: {
    status: obj({
      target: str(),
      phase: oneOf("idle", "checking", "checked", "available", "updating", "updated", "retry"),
    }),
  },
  methods: {
    check: method(obj({ manual: bool() }), obj({})),
    apply: method(obj({ target: str({ max: 64 }) }), obj({})),
  },
});
