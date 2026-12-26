import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { neighbour } from "../rail.ts";

test("follow sidebar order, including pins once, and wrap past either edge", (t) => {
  const { window } = new JSDOM(`<nav>
    <div data-coding-pinned-item="a"><a href="#a" data-coding-row="a"></a></div>
    <div data-coding-item="p" data-coding-item-of="place"><a href="#p" data-coding-row="p"></a></div>
    <div data-coding-item="b" data-coding-item-of="session"><a href="#b" data-coding-row="b" aria-current="page"></a></div>
    <div data-coding-item="a" data-coding-item-of="session"><a href="#a" data-coding-row="a"></a></div>
    <div data-coding-item="x" data-coding-item-of="session" hidden><a href="#x" data-coding-row="x"></a></div>
    <div data-coding-item="c" data-coding-item-of="session"><a href="#c" data-coding-row="c"></a></div>
  </nav>`);
  t.after(() => window.close());
  const rail = window.document.querySelector("nav");
  const pin = rail.querySelector("a");
  const last = neighbour(rail, 1);
  assert.equal(last.hash, "#c");
  assert.equal(neighbour(rail, -1), pin);
  rail.querySelector("[aria-current]").removeAttribute("aria-current");
  assert.equal(neighbour(rail, 1), undefined);
  pin.setAttribute("aria-current", "page");
  assert.equal(neighbour(rail, -1), last);
  // An unread session rises above the more recent idle session, below the pin.
  const idle = neighbour(rail, 1);
  idle.getBoundingClientRect = () => ({ top: 90 });
  last.getBoundingClientRect = () => ({ top: 60 });
  assert.equal(neighbour(rail, 1), last);
  assert.equal(neighbour(rail, -1), idle);
  pin.removeAttribute("aria-current");
  last.setAttribute("aria-current", "page");
  assert.equal(neighbour(rail, 1), idle);
});
