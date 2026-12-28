import { method, obj, plugin, Session, SessionId, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";

export const rename = plugin("mtgr.autorename");
export const Titles = rename.remote("titles", {
  version: 1,
  params: { session: SessionId },
  hostAddress: ({ session }) => Session({ session }),
  admission: obj({}),
  state: {},
  methods: { generate: method(obj({ conversation: ConversationKey }), str({ max: 80 })) },
  ticks: { send: { gives: ["generate"] } },
});
