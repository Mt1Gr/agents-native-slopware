import assert from "node:assert/strict";
import {test} from "node:test";
import activity, {eligible} from "../../extensions/activity/index.ts";

test("collapsed timing shows the longest call, never a sum or a guess", () => {
  let resolve;
  activity({registerToolRenderer(renderer) { resolve = renderer; }});
  const renderer = resolve("codemode", () => ({renderCall() {}, renderResult() {}}));
  const theme = {fg: (_, text) => text, bold: text => text};
  function preview(...times) {
    const calls = times.map(durationMs => ({name:"bash", args:'{"command":"npm test"}', status:"ok", durationMs}));
    return renderer.renderResult({details:{calls},content:[]}, {}, theme, {state:{}});
  }
  const run = preview(13500);
  assert.deepEqual(run.render(80), ["✓ Ran npm test … 13.5s"]);
  assert.deepEqual(run.render(19), ["✓ 1 command … 13.5s"]);
  assert.deepEqual(run.render(14), ["✓ 1 command …"]);
  assert.deepEqual(preview(100).render(80), ["✓ Ran npm test … 0.1s"]);
  assert.deepEqual(preview(3).render(80), ["✓ Ran npm test … <0.1s"]);
  assert.deepEqual(preview(13500, 12000).render(80), ["✓ 2 commands … max 13.5s"]);
  for (const missing of [undefined, NaN, Infinity, -1]) {
    assert.deepEqual(preview(missing).render(80), ["✓ Ran npm test …"]);
    assert.deepEqual(preview(100, missing).render(80), ["✓ 2 commands …"]);
  }
});

test("only known successes with ordinary output qualify", () => {
  const call = {id:"a", name:"read", args:"{}", status:"ok"};
  const plain = [{type:"text",text:"arbitrary output"}];
  const result = (calls, extra={}) => ({details:{calls,...extra},content:plain});
  assert.deepEqual(eligible(result([])),[]);
  assert.deepEqual(eligible(result([call])),[call]);
  for (const other of [null,{}, {...call,status:"unknown"}, {...call,status:"cancelled"},
    {...call,status:"running"}, {...call,status:"error"}, {...call,cost:0}, {...call,error:"failed"}]) {
    assert.equal(eligible(result([call,other])),undefined);
  }
  for (const other of [{content:plain},result(null),result([], {fullOutputPath:"output"}),
    {...result([]),content:[{type:"image"}]}, {...result([]),content:[{type:"unknown"}]}]) {
    assert.equal(eligible(other),undefined);
  }
});

test("unrelated tools and self-framed renderers retain ownership", () => {
  let resolve;
  activity({registerToolRenderer(renderer) { resolve = renderer; }});
  const base = {renderCall() {}, renderResult() {}};
  assert.equal(resolve("bash", () => base),base);
  const custom = {...base,renderShell:"self"};
  assert.equal(resolve("codemode", () => custom),custom);
  assert.equal(resolve("codemode", () => undefined),undefined);
});
