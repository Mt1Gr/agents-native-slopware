import assert from "node:assert/strict";
import {test} from "node:test";
import toolPreview, {eligible} from "../../extensions/tool-preview/index.ts";

function render(calls, isError = false) {
  let resolve;
  toolPreview({registerToolRenderer(renderer) { resolve = renderer; }});
  const renderer = resolve("codemode", () => ({renderCall() {}, renderResult() {}}));
  const theme = {fg: (_, text) => text, bg: (_, text) => text, bold: text => text};
  return renderer.renderResult({details:{calls},content:[]}, {}, theme, {state:{},isError});
}

test("collapsed timing shows the longest call, never a sum or a guess", () => {
  function preview(...times) {
    const calls = times.map(durationMs => ({name:"bash", args:'{"command":"npm test"}', status:"ok", durationMs}));
    return render(calls);
  }
  const run = preview(13500);
  assert.deepEqual(run.render(80), ["✓ codemode · Ran npm test …".padEnd(75) + "13.5s"]);
  assert.deepEqual(run.render(19), ["✓ 1 command … 13.5s"]);
  assert.deepEqual(run.render(14), ["✓ 1 command …"]);
  assert.deepEqual(preview(100).render(80), ["✓ codemode · Ran npm test …".padEnd(76) + "0.1s"]);
  assert.deepEqual(preview(3).render(80), ["✓ codemode · Ran npm test …".padEnd(75) + "<0.1s"]);
  assert.deepEqual(preview(13500, 12000).render(80), ["✓ codemode · 2 commands …".padEnd(71) + "max 13.5s"]);
  for (const missing of [undefined, NaN, Infinity, -1]) {
    assert.deepEqual(preview(missing).render(80), ["✓ codemode · Ran npm test …"]);
    assert.deepEqual(preview(100, missing).render(80), ["✓ codemode · 2 commands …"]);
  }
});

test("failed calls show only complete targets and keep script errors distinct", () => {
  const bad = {name:"bash", args:'{"command":"npm test"}', status:"error"};
  const other = {...bad, name:"task_status"};
  assert.deepEqual(render([bad]).render(29), ["✗ Command failed: npm test …"]);
  assert.deepEqual(render([bad]).render(20), ["✗ Command failed …"]);
  assert.deepEqual(render([bad,other]).render(80), ["✗ codemode · 2 calls failed: npm test …"]);
  assert.deepEqual(render([other]).render(80), ["✗ codemode · task_status failed …"]);
  assert.deepEqual(render([{...bad,args:'{"command":"npm'}],true).render(80), ["✗ codemode · Script failed · Command failed …"]);
});

test("mixed scripts keep both outcomes and time each block separately", () => {
  const ok = {name:"write", args:'{"path":"a"}', status:"ok", durationMs:100};
  const bad = {name:"bash", args:'{"command":"false"}', status:"error", durationMs:2300};
  const mixed = render([ok,bad]);
  assert.deepEqual(mixed.render(50).map(line=>line.trimEnd()), [
    "✓ codemode · Wrote a …".padEnd(46)+"0.1s", "", "✗ codemode · Command failed: false …".padEnd(46)+"2.3s",
  ]);
  assert.deepEqual(mixed.render(20).map(line=>line.trimEnd()), ["✓ Wrote a …     0.1s", "", "✗ Command failed …"]);
  assert.deepEqual(render([ok],true).render(50).map(line=>line.trimEnd()), [
    "✓ codemode · Wrote a …".padEnd(46)+"0.1s", "", "✗ codemode · Script failed …",
  ]);
});

test("only known completed calls with ordinary output qualify", () => {
  const call = {id:"a", name:"read", args:"{}", status:"ok"};
  const plain = [{type:"text",text:"arbitrary output"}];
  const result = (calls, extra={}) => ({details:{calls,...extra},content:plain});
  assert.deepEqual(eligible(result([])),[]);
  assert.deepEqual(eligible(result([call])),[call]);
  for (const other of [null,{}, {...call,status:"unknown"}, {...call,status:"cancelled"},
    {...call,status:"running"}, {...call,status:"error",cost:0}, {...call,cost:0}, {...call,error:"failed"}]) {
    assert.equal(eligible(result([call,other])),undefined);
  }
  for (const other of [{content:plain},result(null),result([], {fullOutputPath:"output"}),
    {...result([]),content:[{type:"image"}]}, {...result([]),content:[{type:"unknown"}]}]) {
    assert.equal(eligible(other),undefined);
  }
});

test("unrelated tools and self-framed renderers retain ownership", () => {
  let resolve;
  toolPreview({registerToolRenderer(renderer) { resolve = renderer; }});
  const base = {renderCall() {}, renderResult() {}};
  assert.equal(resolve("bash", () => base),base);
  const custom = {...base,renderShell:"self"};
  assert.equal(resolve("codemode", () => custom),custom);
  assert.equal(resolve("codemode", () => undefined),undefined);
});
