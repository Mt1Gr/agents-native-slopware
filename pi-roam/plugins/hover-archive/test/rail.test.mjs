import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { archiveItem, hoveredRow } from "../rail.ts";

test("hover follows the row from its title to its action group, not adjacent rows", (t) => {
  const { window } = new JSDOM(`<nav data-coding-rail>
    <section data-coding-pinned><div><a data-coding-row="pin"><span>Title</span></a>
      <span><button data-coding-more><svg></svg></button></span></div></section>
    <section data-coding-places><div><a data-coding-row="other"></a><button data-coding-more></button></div></section>
    <div><a data-coding-row="archive"></a><button data-coding-more></button></div>
  </nav>`);
  t.after(() => window.close());
  const rail = window.document.querySelector("nav");
  const find = (selector) => hoveredRow(rail, rail.querySelector(selector));
  assert.equal(find("a span").id, "pin");
  assert.equal(find("svg").more, rail.querySelector("button"));
  assert.equal(find("[data-coding-places] a").id, "other");
  assert.equal(find("nav > div a"), undefined);
  rail.querySelector("a").hidden = true;
  assert.equal(find("svg"), undefined);
  rail.querySelector("[data-coding-places] button").remove();
  assert.equal(find("[data-coding-places] a"), undefined);
});

test("only exposes the hovered session's native runnable archive action", () => {
  const session = { kind: "workspace", workspace: "s", presence: { kind: "present" } };
  const archive = { kind: "run", id: "pi.coding.archive", run() {} };
  const levels = { sessions: { kind: "ready", value: { sessions: [session] } } };
  const menu = { kind: "ready", end: [{ kind: "run", id: "delete" }, archive] };
  const model = {
    level: (value) => value,
    menus: {
      menu(row, input) {
        assert.equal(row, session);
        assert.equal(input, levels);
        return menu;
      },
    },
  };
  assert.equal(archiveItem(model, "project", levels), undefined);
  assert.equal(archiveItem(model, "s", levels), archive);
  archive.kind = "dialog";
  assert.equal(archiveItem(model, "s", levels), undefined);
  menu.end.pop();
  assert.equal(archiveItem(model, "s", levels), undefined);
  levels.sessions.kind = "loading";
  assert.equal(archiveItem(model, "s", levels), undefined);
});
