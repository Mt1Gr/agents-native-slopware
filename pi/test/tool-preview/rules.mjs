import assert from "node:assert/strict";
import {test} from "node:test";
import toolPreview, {eligible} from "../../extensions/tool-preview/index.ts";

function render(calls, isError = false, durationMs) {
  let resolve;
  toolPreview({on() {}, registerToolRenderer(renderer) { resolve = renderer; }});
  const renderer = resolve("codemode", () => ({renderCall() {}, renderResult() {}}));
  const theme = {fg: (_, text) => text, bold: text => text};
  const ctx = {state:{},args:{},isPartial:false,expanded:false,outputPad:0,isError,durationMs};
  renderer.renderCall(ctx.args,theme,ctx);
  return renderer.renderResult({details:{calls},content:[]}, {}, theme, ctx);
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
  assert.deepEqual(render([bad,other]).render(80), ["codemode", "  ✗ bash  npm test", "  ✗ task_status"]);
  assert.deepEqual(render([other]).render(80), ["✗ codemode · task_status failed …"]);
  assert.deepEqual(render([{...bad,args:'{"command":"npm'}],true).render(80), ["codemode", "  ✗ bash", "  ✗ Script failed"]);
});

test("mixed scripts show retries in order under one elapsed time", () => {
  const ok = {name:"write", args:'{"path":"a"}', status:"ok", durationMs:100};
  const bad = {name:"bash", args:'{"command":"false"}', status:"error", durationMs:2300};
  const mixed = render([bad,ok,{...bad,status:"ok"},ok,ok,bad],false,3200);
  for (const width of [20,50]) assert.deepEqual(mixed.render(width), [
    "codemode".padEnd(width-4)+"3.2s", "  ✗ bash  false", "  ✓ bash  false", "  ✗ bash  false",
    width === 20 ? "  … ✓ 3" : "  … 3 other successes",
  ]);
  assert.deepEqual(render([ok],true).render(50), ["codemode", "  ✗ Script failed", "  … 1 other success"]);
  assert.deepEqual(render(Array(30).fill(bad)).render(40).slice(-1), ["  … 22 more failures"]);
  const overflow = render([...Array(9).fill(bad),ok,{...bad,status:"ok"}]);
  assert.equal(overflow.render(20).at(-1), "  … ✗ 1  ✓ 2");
  assert.equal(overflow.render(60).at(-1), "  … 1 more failure, 2 other successes");
});

test("only later successes with the same tool and complete failed target consume rows", () => {
  const read = {name:"read", args:'{"path":"a"}', status:"ok"};
  const write = {...read,name:"write"};
  const calls = [...Array(4).fill([read,write]).flat(), {...read,status:"error"}, write, read, {...read,args:'{"path":"b"}'}];
  assert.deepEqual(render(calls).render(60), ["codemode", "  ✗ read  a", "  ✓ read  a", "  … 10 other successes"]);
  const partial = {...read,args:'{"path":"a'};
  assert.deepEqual(render([{...partial,status:"error"},partial]).render(60), ["codemode", "  ✗ read", "  … 1 other success"]);
});

test("resizing never presents two partial paths as the same target", () => {
  const paths = ["src/features/authentication/validate.spec.ts", "src/features/authentication/validate.ts"];
  const mixed = render(paths.map(path=>({name:"read",args:JSON.stringify({path}),status:"error"})));
  assert.deepEqual(mixed.render(34), ["codemode", "  ✗ read", "  ✗ read"]);
  assert.deepEqual(mixed.render(80), ["codemode", ...paths.map(path=>"  ✗ read  "+path)]);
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
  toolPreview({on() {}, registerToolRenderer(renderer) { resolve = renderer; }});
  const base = {renderCall() {}, renderResult() {}};
  assert.equal(resolve("grep", () => base),base);
  const custom = {...base,renderShell:"self"};
  for (const name of ["codemode","read","write","edit","bash"]) assert.equal(resolve(name, () => custom),custom);
  assert.equal(resolve("codemode", () => undefined),undefined);
});
