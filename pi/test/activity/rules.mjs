import assert from "node:assert/strict";
import {test} from "node:test";
import activity, {eligible} from "../../extensions/activity/index.ts";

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
