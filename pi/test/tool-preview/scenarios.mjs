import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { resolve } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { sandbox, until } from "../subagents/support/pi.mjs";

const preview = resolve(import.meta.dirname, "../../extensions/tool-preview/index.ts");

async function session(t, {fixture = false, fullscreen = false, stock = false, settings = {}} = {}) {
  const extensions = stock ? [] : [preview];
  if (fixture) {
    const path = resolve(import.meta.dirname, "fixture.ts");
    if (fixture === "last") extensions.push(path);
    else extensions.unshift(path);
  }
  const pi = await sandbox(t, {subagents:false, extensions, prompt:"Check the project.",
    settings:{theme:"dark", hideThinkingBlock:true, tuiMode:fullscreen ? "fullscreen" : "regular", codemode:{mode:"only"}, ...settings}});
  const tm = (...a) => pi.tm("parent", ...a);
  const press = (...keys) => tm("send-keys", ...keys);
  const resize = (w, h = 70) => tm("resize-window", "-x", String(w), "-y", String(h));
  resize(100);
  const pane = () => tm("capture-pane", "-p");
  const see = (pattern, label) => until(String(pattern), () => {
    const text = pane();
    if (!pattern.test(text)) return;
    if (label && process.env.EVIDENCE) {
      const dir = resolve(process.env.EVIDENCE, "cases");
      mkdirSync(dir, {recursive:true});
      writeFileSync(resolve(dir,label+".txt"),text);
      writeFileSync(resolve(dir,label+".ansi"),tm("capture-pane","-eNp"));
    }
    return text;
  });
  let q = pi.start;
  async function call(code, notice) {
    q.call("codemode", {code});
    q = notice ? await pi.input(notice) : await pi.tool();
    return q.input;
  }
  const entries = () => readFileSync(globSync(pi.dir+"/sessions/**/*"+pi.id+".jsonl")[0],"utf8").trim().split("\n").map(JSON.parse);
  async function prompt(text) {
    press(text,"Enter");
    q = await pi.input(text);
  }
  function click(pattern, first = false) {
    // The sandbox trims leading whitespace. Count from the footer instead.
    const lines = pane().split("\n").reverse();
    const offset = first ? lines.findLastIndex(line=>pattern.test(line)) : lines.findIndex(line=>pattern.test(line));
    assert.ok(offset>=0);
    const y = Number(tm("display-message","-p","#{pane_height}"))-offset;
    press("-l",`\x1b[<0;5;${y}M\x1b[<0;5;${y}m`);
  }
  return {pi,tm,press,resize,pane,see,call,entries,prompt,click,get request(){return q;}};
}

function readBatch(request, calls) {
  request.toolDelta(calls.map((args,index)=>({index,id:`call_reads_${index}`,type:"function",
    function:{name:args.code ? "codemode" : "read",arguments:JSON.stringify(args)}})),true);
}

test("passive messages and entries group separately without tools or hidden controls", async t => {
  const s = await session(t,{fixture:true,fullscreen:true});
  s.request.say("Ready for replay.");
  await s.see(/Ready for replay/);
  const history = SessionManager.create(s.pi.dir,globSync(s.pi.dir+"/sessions/*")[0]);
  history.appendMessage({role:"user",content:"Inspect logs",timestamp:Date.now()});
  for (const id of [1,2]) history.appendCustomMessageEntry("trace",`m${id}`,true);
  for (const id of [1,2]) history.appendCustomEntry("trace",`e${id}`);
  for (const id of [1,2]) history.appendCustomMessageEntry("action",`option ${id}`,true);
  for (const id of [1,2]) history.appendCustomMessageEntry("trace",`risk ${id}`,true,{severity:"warning"});
  for (const id of [1,2]) history.appendCustomMessageEntry("log",`raw ${id}`,true);
  history.appendCustomMessageEntry("log","Approval required",true);
  history.appendCustomMessageEntry("log","last record",true);
  history.appendMessage(s.entries().find(e => e.message?.role === "assistant").message);
  const file = history.getSessionFile();
  s.tm("new-window","pi","--model","fixture/fake","--session",history.getSessionId());
  s.resize(96);
  await s.see(/last record/);
  // The first restored frame can precede Pi's input handlers. Exercise a
  // reload before clicking so the test also catches stale transcript hooks.
  s.press("/reload","Enter");
  const closed = await s.see(/Reloaded keybindings/,"blocks-closed");
  const saved = readFileSync(file,"utf8");
  assert.match(closed,/▸ trace × 2 messages[\s\S]*▸ trace × 2 entries[\s\S]*Choose option 1[\s\S]*Choose option 2[\s\S]*risk 1[\s\S]*risk 2[\s\S]*▸ log × 2[\s\S]*Approval required/);
  assert.doesNotMatch(closed,/message m|entry e|raw 1/);
  s.click(/Choose option 2/);
  await s.see(/Selected option 2/);
  s.click(/▸ trace/,true);
  assert.doesNotMatch(await s.see(/Full message m1[\s\S]*Full message m2/,"blocks-open"),/entry e/);
  s.click(/▾ trace/);
  await s.see(/▸ trace × 2[\s\S]*▸ trace × 2/);
  s.click(/▸ trace/);
  assert.doesNotMatch(await s.see(/Full entry e1[\s\S]*Full entry e2/),/message m/);
  s.press("C-o");
  await s.see(/Full message m2[\s\S]*Full entry e1[\s\S]*raw 1[\s\S]*raw 2/,"blocks-all");
  s.press("C-o");
  assert.doesNotMatch(await s.see(/▸ log × 2/),/Full entry|Full message/);
  assert.equal(readFileSync(file,"utf8"),saved);
});

test("self-framed reports expand with the extension's original renderer", async t => {
  const s = await session(t,{fixture:true,fullscreen:true,settings:{codemode:{mode:"on"}}});
  s.request.call("report",{id:"one"});
  (await s.pi.tool()).call("report",{id:"two"});
  const next = await s.pi.tool();
  assert.match(next.input,/raw two/);
  const closed = await s.see(/▸ report × 2/,"reports-closed");
  assert.doesNotMatch(closed,/Generating|Short report/);
  s.click(/▸ report/);
  await s.see(/Generating one[\s\S]*Full report one[\s\S]*Generating two[\s\S]*Full report two/,"reports-open");
  s.click(/Full report one/);
  next.call("report",{id:"three"});
  (await s.pi.tool()).say("Reports complete.");
  const added = await s.see(/Reports complete/,"reports-added");
  assert.match(added,/▾ report × 3[\s\S]*Full report one[\s\S]*Full report two[\s\S]*Full report three/);
  s.click(/▾ report/);
  await s.see(/▸ report × 3/);
  s.press("C-o");
  await s.see(/Full report three/);
  s.press("C-o");
  assert.doesNotMatch(await s.see(/▸ report × 3/),/Full report/);
});

test("failed tool controls and results with broken headers remain usable", async t => {
  const s = await session(t,{fixture:true,fullscreen:true,settings:{codemode:{mode:"on"}}});
  s.request.call("inspect",{retry:true});
  (await s.pi.tool()).call("inspect",{retry:false});
  (await s.pi.tool()).say("Inspected both jobs.");
  const screen = await s.see(/Inspected both jobs/,"retry-visible");
  assert.match(screen,/Retry job[\s\S]*▸ inspect/);
  s.click(/Retry job/);
  await s.see(/Retry selected/);
  s.press("C-o");
  assert.match(await s.see(/Tool output: expanded/,"broken-header"),/Original job details/);
  s.press("C-o");
  await s.see(/▸ inspect/);
});

test("renderer-less diagnostics retain Pi's collapsed limits and full multiline output", async t => {
  const s = await session(t,{fixture:true,fullscreen:true,settings:{codemode:{mode:"on"}}});
  s.request.call("diagnose",{query:"x".repeat(110)+"\nend of query"});
  const next = await s.pi.tool();
  assert.match(next.input,/sample 12/);
  next.say("Scan completed.");
  const closed = await s.see(/Scan completed/,"diagnostics-closed");
  // The 100-character argument preview wraps inside Pi's padded box.
  assert.match(closed.replace(/\s/g,""),/diagnosequery="x{90}\.\.\./);
  assert.match(closed,/Warning: incomplete scan[\s\S]*sample 9\s+\.\.\. \(3 more lines,/);
  assert.doesNotMatch(closed,/end of query|sample 10/);
  s.press("C-o");
  const expanded = await s.see(/sample 12/,"diagnostics-expanded");
  assert.match(expanded.replace(/\s/g,""),/query:x{110}endofquery/);
  assert.match(expanded,/\n +end of query/);
  s.press("C-o");
  assert.doesNotMatch(await s.see(/3 more lines/),/sample 12/);
});

test("direct browser and other extension results collapse by tool and expand independently", async t => {
  const extensions = [preview, resolve(import.meta.dirname,"../../extensions/browser/index.ts"), resolve(import.meta.dirname,"fixture.ts")];
  const s = await session(t,{fullscreen:true,settings:{extensions,codemode:{mode:"on"}}});
  s.request.call("browser",{args:["--version"]});
  const version = await s.pi.tool();
  assert.match(version.input,/^\d+\.\d+\.\d+/);
  version.call("browser",{args:["--help"]});
  const help = await s.pi.tool();
  assert.match(help.input,/playwright-cli/i);
  help.call("lint_project",{});
  const next = await s.pi.tool();
  next.call("lint_project",{fail:true});
  (await s.pi.tool()).say("Finished checking.");
  const closed = await s.see(/Finished checking\./,"extensions-closed");
  assert.match(closed,/┌─ ▸ browser × 2\n +├─ ▸ 1 failed · lint_project × 2/);
  assert.doesNotMatch(closed,/playwright-cli|result from lint_project|evaluation failed/i);
  const saved = s.entries();
  s.tm("new-window","pi","--model","fixture/fake","--session",s.pi.id);
  s.resize(100);
  const restored = await s.see(/Finished checking\./,"extensions-restored");
  const transcript = text => text.slice(text.indexOf("Check the project."),text.indexOf("Finished checking."));
  assert.equal(transcript(restored),transcript(closed));
  s.click(/▸ browser × 2/);
  const list = await s.see(/▸ browser --help/,"extensions-list");
  assert.ok(!list.includes(version.input));
  s.click(/▸ browser --version/);
  const detail = await s.see(/▾ browser --version/,"extensions-detail");
  assert.ok(detail.includes(version.input));
  assert.doesNotMatch(detail,/playwright-cli/i);
  s.click(/▾ browser × 2/);
  await s.see(/▸ browser × 2/);
  s.press("C-o");
  assert.match(await s.see(/evaluation failed/),/Lint report: result from lint_project/);
  assert.deepEqual(s.entries(),saved);
});

test("mixed history branches in order across web, ranged reads and review, keeping warnings separate", async t => {
  const extensions = [preview, ...["web","subagents"].map(name => resolve(import.meta.dirname,`../../extensions/${name}/index.ts`))];
  const s = await session(t,{fullscreen:true,settings:{extensions,codemode:{mode:"on"}}});
  // Replay offline so the real Web renderer runs without a search provider.
  s.request.say("Ready for replay.");
  await s.see(/Ready for replay/);
  const assistant = s.entries().find(e => e.message?.role === "assistant").message;
  const history = SessionManager.create(s.pi.dir,globSync(s.pi.dir+"/sessions/*")[0]);
  const task = {name:"review-provision",id:"review",model:"fixture/fake"};
  const tools = [
    ["bash",{command:"ls scripts"}],
    ["read",{path:"scripts/check.sh",offset:2,limit:1}],
    ["bash",{command:"grep preflight scripts/check.sh"}],
    ["web_search",{query:"connector docs"},{count:3,provider:"exa"}],
    ["web_fetch",{url:"https://example.org"},{title:"Connector guide",returnedChars:10,totalChars:50}],
    ["write",{path:"issue.py",content:""}],
    ["task",{...task,prompt:"Review"},{...task,state:"starting"}],
    ["read",{path:"record_edit.py",offset:918,limit:2}],
    ["write",{path:"run.py",content:""}],
    ["task_status",{action:"list"},[{...task,state:"completed"}]],
    ["mcp__docs__lookup_deployment_instructions",{query:"guide"},{server:"docs",tool:"lookup_deployment_instructions"}],
    ["grep",{pattern:"deployment_status",path:"src/integrations"}],
    ["task_status",{action:"list"},[{...task,id:"other",name:"deploy",state:"failed"}]],
    ["write",{path:"one/config.ts",content:""}],
    ["write",{path:"two/config.ts",content:""}],
  ];
  history.appendMessage({role:"user",content:"Review setup",timestamp:Date.now()});
  for (const [index,[name,args,details]] of tools.entries()) {
    const id = `call_${index}`;
    history.appendMessage({...assistant,stopReason:"toolUse",timestamp:Date.now(),
      content:[{type:"toolCall",name,id,arguments:args}]});
    history.appendMessage({role:"toolResult",toolName:name,toolCallId:id,details,isError:false,
      content:[{type:"text",text:`output-${index}`}],timestamp:Date.now()});
  }
  s.tm("new-window","pi","--model","fixture/fake","--session",history.getSessionId());
  s.resize(96);
  const closed = await s.see(/▸ Wrote 2 files/,"mixed-history");
  assert.deepEqual(closed.match(/[┌├]─ ▸ .*|✗ .*/g),[
    "┌─ ▸ 1 command", "├─ ▸ read scripts/check.sh:2-2", "├─ ▸ 1 command",
    "├─ ▸ 3 results · exa · connector docs", "├─ ▸ Excerpt 10/50 · Connector guide",
    "├─ ▸ Wrote issue.py", "├─ ▸ Started review-provision · fixture/fake", "├─ ▸ read record_edit.py:918-919",
    "├─ ▸ Wrote run.py", "├─ ▸ Tasks · review-provision completed", "├─ ▸ docs/lookup_deployment_instructions",
    "├─ ▸ grep deployment_status in src/integrations",
    "✗ failed · deploy", "┌─ ▸ Wrote 2 files",
  ]);
  s.click(/▸ read record_edit/);
  const expanded = await s.see(/output-7/,"mixed-read");
  assert.doesNotMatch(expanded,/output-1\b/);
  assert.equal(expanded.match(/read record_edit\.py:918-919/g).length,1);
  s.resize(36);
  const narrow = await s.see(/│    src\/integrations/,"mixed-narrow");
  assert.match(narrow.replaceAll("\n   │    ",""),/▸ docs\/lookup_deployment_instructions/);
  assert.match(narrow,/Wrote issue\.py[\s\S]*output-7[\s\S]*Wrote run\.py/);
  assert.match(narrow,/✗ failed · deploy/);
  s.resize(96,160);
  await s.see(/^─{96}$/m);
  s.press("C-o");
  const all = await s.see(/Tool output: expanded/,"mixed-expanded");
  assert.match(all,/task \{"name":"review-provision","id":"review","model":"fixture\/fake","prompt":"Review"\}/);
  assert.equal(all.match(/task_status \{"action":"list"\}/g)?.length,2);
  s.press("C-o");
  const again = await s.see(/Tool output: collapsed/);
  assert.deepEqual(again.match(/[┌├]─ ▸ .*|✗ .*/g),closed.match(/[┌├]─ ▸ .*|✗ .*/g));
});

test("a narrow summary keeps a running child visible and counts path aliases once", async t => {
  const extensions = [preview,resolve(import.meta.dirname,"../../extensions/subagents/index.ts")];
  const s = await session(t,{fullscreen:true,settings:{extensions,codemode:{mode:"on"}}});
  const path = "review_report.json";
  s.request.call("write",{path,content:"one"});
  (await s.pi.tool()).call("write",{path:`./${path}`,content:"two"});
  (await s.pi.tool()).call("codemode",{code:`await tools.write({path:${JSON.stringify(resolve(s.pi.dir,path))},content:"three"})`});
  const next = await s.pi.tool();
  assert.equal(readFileSync(resolve(s.pi.dir,path),"utf8"),"three");
  next.call("task",{name:"review-provision",prompt:"REVIEW_REPORT"});
  const started = await s.pi.tool();
  const review = await s.pi.input("REVIEW_REPORT");
  started.call("task_status",{action:"list"});
  const running = await s.pi.tool();
  const wide = await s.see(/review-provision running/,"running-wide");
  assert.match(wide,/▸ Wrote review_report\.json\n   ├─ ▸ review-provision running/);
  s.resize(36);
  const narrow = await s.see(/─{36}/,"running-narrow");
  assert.match(narrow,/▸ Wrote review_report\.json\n   ├─ ▸ review-provision running/);
  review.say("Reviewed.");
  running.call("task_status",{action:"wait-all",ids:[JSON.parse(started.input).id]});
  (await s.pi.tool()).say("Review finished.");
  assert.match(await s.see(/Review finished/),/▸ Wrote review_report\.json\n/);
});

test("a task wake opens independently of global expansion", async t => {
  const extensions = [preview,resolve(import.meta.dirname,"../../extensions/subagents/index.ts")];
  const s = await session(t,{fullscreen:true,settings:{extensions,codemode:{mode:"on"}}});
  s.request.call("task",{name:"reviewer",prompt:"REVIEW_CHANGES"});
  const response = await s.pi.tool();
  response.say("Waiting for review.");
  (await s.pi.input("REVIEW_CHANGES")).say("No issues found.");
  const {q} = await s.pi.wake(JSON.parse(response.input),"completed");
  q.say("Review received.");
  await s.see(/▸ Tasks .*reviewer · completed[\s\S]*Review received/,"notice-closed");
  s.click(/▸ Tasks/);
  const opened = await s.see(/▾ Tasks[\s\S]*Task updates/,"notice-open");
  assert.match(opened,/▸ Started reviewer/);
  s.click(/▾ Tasks/);
  assert.doesNotMatch(await s.see(/▸ Tasks/),/Task updates/);
});

test("wrapped branches keep the sender between commands and the next reply flush left", async t => {
  const extensions = [preview, resolve(import.meta.dirname,"../../extensions/intercom/index.ts")];
  const s = await session(t,{fullscreen:true,settings:{extensions,codemode:{mode:"on"}}});
  s.request.say("Checked the results.");
  await s.see(/Checked the results/);
  const assistant = s.entries().find(e => e.message?.role === "assistant").message;
  const history = SessionManager.create(s.pi.dir,globSync(s.pi.dir+"/sessions/*")[0]);
  history.appendMessage({role:"user",content:"Check both.",timestamp:Date.now()});
  function tool(name,id,args) {
    history.appendMessage({...assistant,stopReason:"toolUse",content:[{type:"toolCall",name,id,arguments:args}]});
    history.appendMessage({role:"toolResult",toolName:name,toolCallId:id,isError:false,
      content:[{type:"text",text:id}],timestamp:Date.now()});
  }
  tool("bash","first",{command:"echo first"});
  history.appendCustomMessageEntry("intercom_message","Incoming body",true,{
    from:{name:"Check deployment status for 東京 and Warsaw",cwd:"/work"},message:{content:{text:"Incoming body"}},
  });
  tool("bash","second",{command:"echo second"});
  tool("write","saved",{path:"deployment-results-for-tokyo-and-warsaw.txt",content:""});
  history.appendMessage(assistant);
  s.tm("new-window","pi","--model","fixture/fake","--session",history.getSessionId());
  s.resize(96);
  const wide = /┌─ ▸ 1 command\n   ├─ ▸ Message from Check deployment status for 東京 and Warsaw\n   ├─ ▸ 1 command\n   ├─ ▸ Wrote deployment-results-for-tokyo-and-warsaw.txt\n Checked the results/;
  await s.see(wide);
  s.resize(38);
  const narrow = await s.see(/│    .*Warsaw/,"wrapped-sender");
  const block = narrow.slice(narrow.indexOf("┌─ ▸ 1 command"),narrow.indexOf(" Checked the results"));
  assert.match(block,/^┌─ ▸ 1 command\n   ├─ ▸ Message from .*\n(   │    \S.*\n)+   ├─ ▸ 1 command\n   ├─ ▸ Wrote.*\n(   │    \S.*\n)+$/);
  assert.ok(block.replace(/\n   │    /g,"").includes("deployment-results-for-tokyo-and-warsaw.txt"));
  s.click(/│    .*Warsaw/);
  await s.see(/Incoming body/);
  s.click(/Incoming body/);
  s.resize(96);
  await s.see(wide);
});

test("incoming Intercom messages show only the sender until clicked or expanded globally", async t => {
  const extensions = [preview, resolve(import.meta.dirname,"../../extensions/intercom/index.ts")];
  const s = await session(t,{fullscreen:true,settings:{extensions}});
  s.request.say("Ready for replay.");
  await s.see(/Ready for replay/);
  const history = SessionManager.create(s.pi.dir,globSync(s.pi.dir+"/sessions/*")[0]);
  history.appendMessage({role:"user",content:"Check the deployment.",timestamp:Date.now()});
  history.appendMessage(s.entries().find(e => e.message?.role === "assistant").message);
  for (const [name,text] of [["Deployment review","Migration checks passed."],["Notifications","Waiting for approval."],["Deployment review","Release is ready."]]) {
    history.appendCustomMessageEntry("intercom_message",text,true,{
      from:{name,cwd:"/work/services"},message:{content:{text}},replyCommand:"intercom send",
    });
  }
  s.tm("new-window","pi","--model","fixture/fake","--session",history.getSessionId());
  // Leave room for asynchronous startup warnings so they don't scroll the click target.
  s.resize(80);
  const closed = await s.see(/├─ ▸ Message from Notifications/,"incoming");
  assert.equal(closed.match(/▸ Message from/g).length,3);
  assert.doesNotMatch(closed,/Migration checks|Waiting for approval|Release is ready|\/work\/services|Ctrl\+O to expand/);
  s.click(/Message from Notifications/);
  const open = await s.see(/Waiting for approval/,"incoming-open");
  assert.match(open,/To reply: intercom send/);
  assert.doesNotMatch(open,/Migration checks|Release is ready/);
  s.click(/Waiting for approval/);
  await s.see(/├─ ▸ Message from Notifications/);
  s.press("C-o");
  await s.see(/Migration checks passed[\s\S]*Waiting for approval[\s\S]*Release is ready/);
  s.press("C-o");
  await s.see(/├─ ▸ Message from Notifications/);
});

test("task checks fold by run set and stay inspectable across Intercom and reload", async t => {
  const extensions = [preview, ...["subagents","intercom"].map(name => resolve(import.meta.dirname,`../../extensions/${name}/index.ts`))];
  const s = await session(t,{fullscreen:true,settings:{extensions,codemode:{mode:"on"}}});
  s.resize(100,120);
  let request = s.request;
  async function call(name,args) {
    request.call(name,args);
    request = await s.pi.tool();
    return request.input;
  }
  const a = JSON.parse(await call("task",{name:"emulator-test",prompt:"RUN_TESTS"}));
  const b = JSON.parse(await call("task",{name:"emulator-review",prompt:"REVIEW_TESTS"}));
  const tester = await s.pi.input("RUN_TESTS");
  const reviewer = await s.pi.input("REVIEW_TESTS");
  const ids = [a.id,b.id];
  request.call("task_status",{action:"wait-any",ids});
  await s.see(/Waiting for tasks…/,"waiting");
  tester.say("Tests passed.");
  request = await s.pi.tool();
  const recipient = JSON.parse(request.input).find(r=>r.id===b.id).childId;
  assert.ok(recipient);
  await call("task_status",{action:"wait-any",ids:[b.id,a.id]});
  assert.match(await call("intercom",{action:"send",to:recipient,message:"Return findings now."}),/Message sent/);
  reviewer.say("Checking.");
  (await s.pi.input("Return findings now.")).say("Review complete.");
  await call("task_status",{action:"wait-all",ids});
  await call("task_status",{action:"wait-any",ids});
  await call("task_status",{action:"wait-all",ids:[b.id]});
  request.say("Both agents finished.");
  for (const reload of [false,true]) {
    if (reload) s.press("/reload","Enter");
    const screen = await s.see(reload ? /Reloaded keybindings/ : /Both agents finished/,"tasks");
    assert.match(screen,/▸ 2 checks · emulator-test completed · emulator-review running\n   ├─ ▸ Sent · emulator-review\n   ├─ ▸ 2 checks · emulator-test completed · emulator-review completed\n   ├─ ▸ wait-all · emulator-review completed/);
    assert.ok(!screen.includes(a.id) && !screen.includes("Return findings now."));
    s.click(/▸ 2 checks/,true);
    await s.see(/▾ 2 checks.*\s+│  ▸ Started emulator-test.*\s+│  ▸ Started emulator-review.*\s+│  ▸ wait-any.*\s+│  ▸ wait-any/,"checks");
    s.click(/▸ wait-any/,true);
    await s.see(/▾ wait-any[\s\S]*Tests\s+passed\./,"check-output");
    s.click(/▾ 2 checks/);
    await s.see(/▸ 2 checks .*running/);
    s.resize(48,120);
    await s.see(/▸ 2 checks · 1 running · 1 completed/,"narrow-waits");
    s.resize(100,120);
    await s.see(/▸ 2 checks · emulator-test completed · emulator-review running/);
    s.click(/▸ Sent · emulator-review/);
    await s.see(/Return findings now\./,"message");
    s.press("C-o");
    await s.see(/RUN_TESTS[\s\S]*Review\s+complete\./);
    s.press("C-o");
    await s.see(/▸ Sent · emulator-review/);
  }
  const settings = resolve(s.pi.dir,"settings.json");
  writeFileSync(settings, JSON.stringify({...JSON.parse(readFileSync(settings,"utf8")), extensions:extensions.slice(1)}));
  s.press("/reload","Enter");
  const stock = await s.see(/task_status action="wait-any"/);
  assert.doesNotMatch(stock,/▸ 2 checks/);
});

test("adjacent direct and Code Mode reads fold together live and on reload", async t => {
  const s = await session(t,{fullscreen:true,settings:{codemode:{mode:"on"}}});
  for (const path of ["alpha","beta","gamma"]) writeFileSync(resolve(s.pi.dir,path),`contents-${path}`);
  readBatch(s.request,[{path:"alpha"},{path:"beta"},{code:'text(await tools.read({path:"gamma"})); text(await tools.read({path:"alpha"}))'}]);
  (await s.pi.tool()).say("Reads finished.");
  const group = /▸ 4 reads/;
  const details = /contents-alpha[\s\S]*contents-beta[\s\S]*contents-gamma[\s\S]*contents-alpha/;
  for (const reload of [false,true]) {
    if (reload) s.press("/reload","Enter");
    const screen = await s.see(reload ? /Reloaded keybindings/ : /Reads finished/,"read-group");
    assert.match(screen,group);
    assert.doesNotMatch(screen,/contents-|read alpha|read beta|▸ codemode/);
    if (!reload) {
      s.press("/export check.html","Enter");
      assert.match(await s.see(/Session exported to:/),group);
      const html = readFileSync(resolve(s.pi.dir,"check.html"),"utf8");
      const data = JSON.parse(Buffer.from(html.match(/id="session-data"[^>]+>([^<]+)/)[1],"base64").toString());
      const script = data.renderedTools.call_reads_2;
      assert.match(script.callHtml.split("</div>")[0].replace(/<[^>]+>/g,""),/^ *codemode/);
      assert.match(script.resultHtmlExpanded,/contents-gamma/);
    }
    s.click(group);
    const list = await s.see(/▾ 4 reads\n   │  ▸ read alpha\n   │  ▸ read beta\n   │  ▸ codemode · 2 reads/,"read-list");
    assert.doesNotMatch(list,/contents-/);
    s.click(/▸ read beta/);
    assert.doesNotMatch(await s.see(/contents-beta/,"read-details"),/contents-alpha|contents-gamma/);
    s.click(/▾ 4 reads/);
    await s.see(group);
    s.press("C-o");
    await s.see(details);
    s.press("C-o");
    await s.see(group);
  }
});

test("a saved Code Mode result and a failed shell stay compact between replies", async t => {
  const s = await session(t,{fullscreen:true,settings:{codemode:{mode:"on"}}});
  writeFileSync(resolve(s.pi.dir,"notes"),"read marker");
  s.request.stream("Inspect the project.");
  s.request.call("read",{path:"notes"});
  const next = await s.pi.tool();
  next.think("Check the log.");
  next.call("codemode",{code:'// @options: {"max_output_tokens": 100}\nawait tools.read({path:"notes"}); text("long-log".repeat(1000))'});
  const check = await s.pi.tool();
  check.stream("Check the command.");
  check.call("bash",{command:"echo failure-marker; exit 2"});
  (await s.pi.tool()).call("bash",{command:"echo first\necho last"});
  (await s.pi.tool()).say("Checks finished.");
  const group = /▸ 1 failed · 2 commands/;
  for (const reload of [false,true]) {
    if (reload) s.press("/reload","Enter");
    const screen = await s.see(reload ? /Reloaded keybindings/ : /Checks finished/);
    assert.match(screen,/Inspect the project\.\n\n   ┌─ ▸ 2 reads · output saved\n Check the command\.\n\n   ┌─ ▸ 1 failed · 2 commands\n Checks finished/);
    assert.doesNotMatch(screen,/long-log|failure-marker|Thinking\.\.\.|read marker/);
    s.click(group);
    await s.see(/▸ ✗ exit 2 \$ echo failure-marker; exit 2\n   │  ▸ \$ echo first …/);
    s.click(/▸ ✗ exit 2/);
    assert.doesNotMatch(await s.see(/Command exited with code 2/),/long-log|read marker/);
    s.click(/▾ 1 failed/);
    await s.see(group);
    s.click(/▸ 2 reads/);
    const calls = await s.see(/▸ codemode · Read notes · output saved/);
    assert.doesNotMatch(calls,/Full output:|long-log/);
    s.click(/▸ codemode/);
    assert.match(await s.see(/long-log/),/Warning: truncated output[\s\S]*Full output: .*pi-codemode/);
    s.press("C-o");
    await s.see(/Tool output: expanded/);
    s.press("C-o");
    await s.see(group);
  }
});

test("Playwright and other nested tools fold by server and expand in script order", async t => {
  const s = await session(t,{fixture:true,fullscreen:true});
  const tabs = 'text(await tools.mcp__playwright__browser_tabs({}))';
  const evaluate = 'await tools.mcp__playwright__browser_evaluate({})';
  for (const code of [tabs,tabs,evaluate,evaluate,evaluate,tabs]) await s.call(code);
  await s.call('try { await tools.mcp__playwright__browser_evaluate({fail:true}) } catch {}\nawait tools.mcp__docs__lookup({})');
  await s.call('await tools.lint_project({}); await tools.lint_project({})');
  s.request.say("Inspection complete.");
  const closed = await s.see(/Inspection complete/,"tools-closed");
  const headers = ["▸ playwright × 6", "▸ lint_project × 2"];
  assert.deepEqual(closed.match(/▸ .*/g),headers);
  s.click(/▸ playwright × 6/);
  const list = await s.see(/▾ playwright × 6/,"tools-list");
  assert.equal(list.match(/│  ▸ codemode/g).length,6);
  assert.match(list,/✗ playwright\/browser_evaluate\n +… 1 other success/);
  s.click(/▸ codemode · playwright\/browser_tabs/,true);
  await s.see(/result from mcp__playwright__browser_tabs/,"tools-detail");
  s.press("/reload","Enter");
  assert.deepEqual((await s.see(/Reloaded keybindings/)).match(/▸ .*/g),headers);
  s.resize(36);
  assert.match(await s.see(/^─{36}$/m),/✗ playwright\/browser_evaluate/);
});

test("caught edits never claim success and narrow groups prioritize saved output", async t => {
  const s = await session(t,{fullscreen:true});
  await s.call('try { await tools.edit({path:"missing.json",edits:[{oldText:"a",newText:"b"}]}) } catch { text("handled") }');
  await s.call('// @options: {"max_output_tokens": 100}\nawait tools.write({path:"development-settings.json",content:"{}"}); text("log".repeat(2000))');
  s.request.say("Check complete.");
  const wide = await s.see(/Check complete/,"failed-edit");
  const branches = /✗ Edit failed: missing\.json\n   ├─ ▸ Wrote development-settings\.json · output saved/;
  assert.match(wide,branches);
  assert.doesNotMatch(wide,/Edited missing/);
  s.resize(58);
  assert.match(await s.see(/─{58}/,"failed-edit-narrow"),branches);
});

test("a standalone failed command keeps its exit code and opens at the first line", async t => {
  const s = await session(t,{fullscreen:true,settings:{codemode:{mode:"on"}}});
  s.resize(82,25);
  writeFileSync(resolve(s.pi.dir,"notes"),"marker");
  s.request.call("bash",{command:"seq 1 100; exit 7"});
  (await s.pi.tool()).call("read",{path:"notes"});
  (await s.pi.tool()).say("Checking the failure.");
  const closed = await s.see(/Checking the failure\.\n\n─{82}/,"single-closed");
  s.click(/failed|exit 7/);
  const open = await s.see(/\n +\d+\n +\d+\n/,"single-open");
  assert.match(open,/seq 1 100; exit 7[\s\S]*\n +1\n +2\n +3\n/);
  assert.match(closed,/▸ ✗ exit 7 · 1 command\n   ├─ ▸ read notes/);
  s.click(/seq 1 100/);
  await s.see(/▸ ✗ exit 7 · 1 command/);
});

test("wrapped call titles expose the full path and accept continuation clicks", async t => {
  const s = await session(t,{fullscreen:true,settings:{codemode:{mode:"on"}}});
  s.resize(38,25);
  const path = "project-development-settings.json";
  writeFileSync(resolve(s.pi.dir,path),"first marker");
  writeFileSync(resolve(s.pi.dir,"other"),"second marker");
  readBatch(s.request,[{path},{path:"other"}]);
  (await s.pi.tool()).say("Read both files.");
  await s.see(/▸ 2 reads\n Read both files\.\n\n─{38}/);
  s.click(/▸ 2 reads/);
  await s.see(/▾ 2 reads\n   │  ▸ read\n   │    project-development-settings\.\n   │    json\n   │  ▸ read other/,"paths-list");
  s.click(/json/);
  assert.doesNotMatch(await s.see(/first marker/,"paths-detail"),/second marker/);
});

test("a tall result keeps its disclosure visible and closes back to the list", async t => {
  const s = await session(t,{fullscreen:true,settings:{codemode:{mode:"on"}}});
  s.resize(82,25);
  s.request.call("bash",{command:"seq 1 100; exit 7"});
  (await s.pi.tool()).call("bash",{command:"echo next"});
  (await s.pi.tool()).say("Finished commands.");
  await s.see(/Finished commands\.\n\n─{82}\n\n─{82}/);
  s.click(/▸ 1 failed/);
  await s.see(/▸ ✗ exit 7/);
  s.click(/▸ ✗ exit 7/);
  const opened = await s.see(/▾ ✗ exit 7 \$ seq 1 100; exit 7[\s\S]*\n +1\n +2\n +3\n/);
  assert.doesNotMatch(opened,/▸ \$ echo next/);
  s.click(/▾ ✗ exit 7/);
  await s.see(/▸ ✗ exit 7 \$ seq 1 100; exit 7\n   │  ▸ \$ echo next/);
});

test("write previews name the file Pi actually wrote when paths conflict", async t => {
  const s = await session(t,{fullscreen:true,settings:{codemode:{mode:"on"}}});
  s.request.call("write",{path:"direct",file_path:"decoy",content:"marker"});
  (await s.pi.tool()).call("codemode",{code:'await tools.write({path:"nested",file_path:"decoy",content:"marker"})'});
  (await s.pi.tool()).call("read",{path:"nested",file_path:"decoy"});
  (await s.pi.tool()).say("Finished writes.");
  assert.match(await s.see(/Finished writes/),/▸ Wrote direct, nested/);
  s.click(/▸ Wrote direct/);
  const screen = await s.see(/▾ Wrote direct/);
  for (const path of ["direct","nested"]) assert.equal(readFileSync(resolve(s.pi.dir,path),"utf8"),"marker");
  assert.ok(!existsSync(resolve(s.pi.dir,"decoy")));
  assert.match(screen,/▸ write direct\s+│  ▸ codemode · Wrote nested/);
  assert.match(screen,/▸ read nested/);
  s.press("C-o");
  assert.doesNotMatch(await s.see(/Tool output: expanded/),/\b(?:write|read) decoy/);
});

test("Pi's example replacement renderers keep their own results", async t => {
  const example = resolve(import.meta.dirname,"../../../node_modules/@earendil-works/pi-coding-agent/examples/extensions/built-in-tool-renderer.ts");
  const s = await session(t,{settings:{codemode:{mode:"on"},extensions:[preview,example]}});
  s.request.call("read",{path:"models.json"});
  (await s.pi.tool()).call("bash",{command:"echo hello"});
  (await s.pi.tool()).say("Checked overrides.");
  assert.match(await s.see(/Checked overrides/),/read models.json\s+1 lines[\s\S]*done \(1 lines\)/);
});

test("read headers retain Pi's ranges and labels, and the group obeys the configured shortcut", async t => {
  const s = await session(t,{fullscreen:true,settings:{codemode:{mode:"on"},outputPad:0}});
  mkdirSync(resolve(s.pi.dir,"demo"));
  let q = s.request;
  for (const path of ["sample.ts","demo/SKILL.md","AGENTS.md"]) {
    writeFileSync(resolve(s.pi.dir,path),"one\ntwo\nthree\nfour\n");
    q.call("read",{path,offset:2,limit:2});
    q = await s.pi.tool();
  }
  readBatch(q,[{path:"sample.ts"},{path:"sample.ts"}]);
  (await s.pi.tool()).say("Checked ranges.");
  assert.match(await s.see(/Checked ranges/),/^  ┌─ ▸ 5 reads$/m);
  s.click(/▸ 5 reads/);
  const screen = await s.see(/▾ 5 reads/);
  assert.match(screen,/^  │  ▸ read sample.ts:2-3$/m);
  assert.match(screen,/^  │  ▸ \[skill\] demo:2-3 \(ctrl\+o to expand\)$/m);
  assert.match(screen,/^  │  ▸ read resource AGENTS.md:2-3 \(ctrl\+o to expand\)$/m);
  writeFileSync(resolve(s.pi.dir,"keybindings.json"),JSON.stringify({"app.tools.expand":"f8"}));
  s.press("/reload","Enter");
  const hint = /▸ 5 reads$/m;
  await s.see(hint,"read-hints");
  s.press("F8");
  await s.see(/Tool output: expanded/);
  s.click(/read sample.ts$/);
  await s.see(/▸ read sample.ts$/m);
  s.click(/^read sample.ts$/);
  await s.see(/▸ 2 reads/);
  s.click(/▸ 2 reads/);
  await s.see(/▾ 2 reads\s+│  ▸ read sample.ts\s+│  ▸ read sample.ts/);
  s.press("F8");
  assert.match(await s.see(/Tool output: collapsed/),hint);
});

test("pending and failed calls never swallow reads or a manually opened result", async t => {
  const s = await session(t,{fullscreen:true,settings:{codemode:{mode:"on"}}});
  for (const path of ["one","two","three","four"]) writeFileSync(resolve(s.pi.dir,path),`contents-${path}`);
  const code = 'await tools.bash({command:"while [ ! -f release ]; do sleep 0.1; done",timeout:10}); throw Error("failed")';
  readBatch(s.request,[{path:"one"},{path:"two"},{code},{path:"three"},{path:"four"}]);
  await s.see(/▸ 2 reads[\s\S]*release/);
  s.click(/▸ 2 reads/,true);
  await s.see(/▸ read one/);
  s.click(/▸ read one/);
  await s.see(/contents-one/);
  writeFileSync(resolve(s.pi.dir,"release"),"");
  (await s.pi.tool()).say("Mixed batch finished.");
  const mixed = await s.see(/Mixed batch finished/);
  assert.match(mixed,/contents-one[\s\S]*▸ read two[\s\S]*✗ Script failed[\s\S]*▸ 2 reads/);
  s.click(/▾ 2 reads/);
  await s.see(/▸ 2 reads[\s\S]*✗ Script failed[\s\S]*▸ 2 reads/);
  s.click(/▸ 2 reads/);
  const opened = await s.see(/▸ read three[\s\S]*▸ read four/);
  assert.doesNotMatch(opened,/contents-one|contents-two/);
});

test("disable Tool Preview, reload and continue with the original results", async t => {
  const s = await session(t,{fullscreen:true,settings:{codemode:{mode:"on"}}});
  const settings = resolve(s.pi.dir,"settings.json");
  const enabled = readFileSync(settings,"utf8");
  s.request.call("write",{path:"answer.txt",content:"before"});
  (await s.pi.tool()).call("edit",{path:"answer.txt",edits:[{oldText:"before",newText:"after"}]});
  (await s.pi.tool()).call("read",{path:"answer.txt"});
  (await s.pi.tool()).call("bash",{command:"cat answer.txt"});
  (await s.pi.tool()).call("codemode",{code:'text(await tools.read({path:"answer.txt"}))'});
  const result = await s.pi.tool();
  result.say("Checked the answer.");
  const group = /┌─ ▸ Wrote answer.txt\n   ├─ ▸ Edited answer.txt\n   ├─ ▸ read answer.txt\n   ├─ ▸ 1 command\n   ├─ ▸ Read answer.txt\n Checked the answer/;
  assert.match(await s.see(/Checked the answer/,"direct-tools"),group);
  const file = globSync(s.pi.dir+"/sessions/**/*"+s.pi.id+".jsonl")[0];
  const saved = readFileSync(file,"utf8");
  s.click(/▸ Edited/);
  await s.see(/before[\s\S]*after/,"edit-diff");
  writeFileSync(settings,JSON.stringify({...JSON.parse(enabled),extensions:[]}));
  s.press("/reload","Enter");
  const stock = await s.see(/Reloaded keybindings/,"disabled");
  assert.doesNotMatch(stock,/▸ (Wrote|Edited|Read|Ran|codemode)/);
  assert.match(stock,/before[\s\S]*after[\s\S]*cat answer.txt[\s\S]*after[\s\S]*tools.read/);
  assert.equal(readFileSync(file,"utf8"),saved);
  await s.prompt("Copy the earlier answer.");
  const tools = messages => messages.filter(m=>m.role==="tool");
  const history = tools(s.request.messages);
  assert.equal(history.length,5);
  assert.deepEqual(history,tools(result.messages));
  assert.equal(history[2].content,"after");
  await s.pi.receipt(s.request,history[2].content);
  await s.see(/Parent continued/);
  const continued = readFileSync(file,"utf8");
  assert.ok(continued.startsWith(saved) && continued.length > saved.length);
  writeFileSync(settings,enabled);
  s.press("/reload","Enter");
  const restored = await s.see(/▸ Wrote receipt-/);
  assert.match(restored,group);
  assert.equal(restored.match(/▸ Wrote answer.txt/g)?.length,1);
  assert.equal(readFileSync(file,"utf8"),continued);
});

test("review: accepted approval separates prior, approved and later scripts", async t => {
  const s = await session(t,{fixture:true});
  await s.call('text("before")');
  const approval = s.call('text("confirm")');
  await s.see(/Approve test operation\?/);
  s.press("Enter");
  assert.match(await approval,/Script completed/);
  await s.call('text("after")');
  s.request.say("Approval complete.");
  const screen = await s.see(/Approval complete/,"accepted");
  assert.match(screen,/▸ 2 scripts[\s\S]*Warning: Approval pending[\s\S]*▸ 1 script/);
});

test("review: caught failure visible before parallel sibling finishes", async t => {
  const s = await session(t,{fixture:true});
  const codes = ['try { await tools.read({path:"missing.txt"}) } catch { text("handled") }',
    'await tools.bash({command:"sleep 3; touch slow-done"})'];
  s.request.toolDelta(codes.map((code,index)=>({index,id:index ? "call_slow" : "call_fast",type:"function",
    function:{name:"codemode",arguments:JSON.stringify({code})}})),true);
  const file = resolve(s.pi.dir,"fast-result.json");
  await until("fast result",()=>existsSync(file));
  assert.equal(JSON.parse(readFileSync(file,"utf8")).details.calls[0].status,"error");
  await s.see(/sleep 3/);
  await sleep(200);
  const screen = await s.see(/sleep 3/,"parallel");
  assert.equal(existsSync(resolve(s.pi.dir,"slow-done")),false);
  assert.match(screen,/✗ Read failed: missing\.txt[\s\S]*Running sleep 3/);
  (await s.pi.tool()).say("Both done.");
  const done = await s.see(/Both done/);
  assert.match(done,/✗ Read failed: missing\.txt\n   ├─ ▸ 1 command/);
});

test("split-turn compaction keeps the retained read visible live and on reload", async t => {
  const s = await session(t,{fixture:true,settings:{compaction:{keepRecentTokens:1}}});
  for (const name of ["first","second","retained"]) {
    writeFileSync(resolve(s.pi.dir,`${name}.txt`),name);
    await s.call(`await tools.read({path:"${name}.txt"})`);
  }
  s.request.say("Three finished.");
  assert.deepEqual((await s.see(/Three finished/)).match(/▸ .*/g),["▸ 3 reads"]);
  s.press("/compact","Enter");
  await until("saved compaction",()=>s.entries().at(-1).type === "compaction");
  const live = await s.see(/Three finished[\s\S]*Compacted from/,"compacted");
  s.press("/reload","Enter");
  const replay = await s.see(/Reloaded keybindings/,"replayed");
  s.press("C-o");
  const expanded = await s.see(/tools\.read.*retained\.txt/,"retained");
  assert.doesNotMatch(expanded,/tools\.read.*(first|second)\.txt/);
  for (const screen of [live,replay]) assert.deepEqual(screen.match(/▸ .*/g),["▸ Read retained.txt"]);
});

test("review: expanding mid-execution includes time spent collapsed", async t => {
  const s = await session(t);
  s.request.call("codemode",{code:'await tools.bash({command:"sleep 5"})'});
  await s.see(/sleep 5/);
  await sleep(2200);
  s.press("C-o");
  const screen = await s.see(/Elapsed [\d.]+s/,"elapsed");
  const elapsed = Number(screen.match(/Elapsed ([\d.]+)s/)[1]);
  t.diagnostic(`First expanded frame after 2200 ms collapsed: ${elapsed}s`);
  assert.ok(elapsed >= 2);
  (await s.pi.tool()).say("Timer done.");
  assert.match(await s.see(/Timer done/),/Took [5-9]\.\ds/);
});

test("review: a mouse-expanded singleton is not counted by later summaries", async t => {
  const s = await session(t,{fullscreen:true});
  await s.call('text("one")');
  await s.see(/▸ 1 script/);
  s.click(/▸ 1 script/);
  await s.see(/text\("one"\)/);
  await s.call('text("two")');
  s.request.say("More work arrived.");
  const screen = await s.see(/More work arrived/,"singleton");
  assert.match(screen,/text\("one"\)[\s\S]*▸ 1 script/);
  assert.doesNotMatch(screen,/2 scripts/);
});

test("clicking expanded scripts never duplicates or loses a script", async t => {
  const s = await session(t,{fullscreen:true});
  for (const name of ["one","two","three"]) await s.call(`text("${name}")`);
  s.request.say("Ready for clicks.");
  await s.see(/Ready for clicks/);
  s.press("C-o");
  await s.see(/text\("three"\)/);
  s.click(/^ *three$/);
  await sleep(200);
  const screen = await s.see(/Ready for clicks/,"clicked-result");
  assert.match(screen,/text\("one"\)[\s\S]*text\("two"\)[\s\S]*▸ 1 script/);
  s.click(/text\("one"\)/);
  await until("first collapsed",()=>!s.pane().includes('text("one")'));
  assert.match(await s.see(/Ready for clicks/,"clicked-call"),/▸ 1 script[\s\S]*text\("two"\)[\s\S]*▸ 1 script/);
});

test("native: a text-only spill warning is retained on expansion", async t => {
  const s = await session(t,{fixture:true});
  const output = await s.call('// @options: {"max_output_tokens": 200}\ntext("unsaved-log".repeat(1000))');
  assert.match(output,/Script completed[\s\S]*Could not save the full output:.*ENOTDIR/);
  s.request.say("Log checked.");
  const screen = await s.see(/Log checked/,"unsaved");
  assert.match(screen,/▸ 1 script/);
  assert.doesNotMatch(screen,/Could not save the full output/);
  s.press("/reload","Enter");
  assert.match(await s.see(/Reloaded keybindings/),/▸ 1 script/);
  s.press("C-o");
  assert.match(await s.see(/ENOTDIR/),/Could not save the full output/);
});

const caughtRead = 'try { await tools.read({path:"missing.txt"}) } catch { text("handled") }';
const generate = prompt => `await models.generateImages({provider:"test-images",id:"pixel"},{input:[{type:"text",text:"${prompt}"}]})`;

test("Code Mode distinguishes mixed outcomes, script failures and a successful retry", async t => {
  const s = await session(t,{fullscreen:true});
  writeFileSync(resolve(s.pi.dir,"test.sh"),"echo failing-test; exit 1\n");
  await s.call('await tools.write({path:"config.json",content:"{}"}); text(await tools.bash({command:"sh test.sh"}))');
  await s.call('throw new Error("missing configuration")');
  await s.call('await tools.write({path:"test.sh",content:"echo passed"})');
  await s.call('text(await tools.bash({command:"sh test.sh"}))');
  s.request.say("Retry complete.");
  const screen = await s.see(/Retry complete/,"outcomes");
  const results = s.entries().filter(e=>e.message?.role==="toolResult").map(e=>e.message);
  assert.equal(results[0].isError,false);
  assert.deepEqual(results[0].details.calls.map(c=>c.status),["ok","error"]);
  assert.equal(results[1].isError,true);
  const mixed = /codemode +[\d.<]+s\n +✗ bash  sh test\.sh\n +… 1 other success/;
  assert.match(screen,mixed);
  assert.match(screen,/✗ Script failed[\s\S]*▸ Wrote test\.sh/);
  assert.doesNotMatch(screen,/config\.json|failing-test|missing configuration/);
  for (const row of [/… 1 other success/, /✗ bash  sh test/]) {
    s.click(row);
    const clicked = await s.see(/failing-test/,"outcomes-clicked");
    assert.match(clicked,/✓ write .*config\.json[\s\S]*✗ bash[\s\S]*✗ Script failed/);
    s.click(/✗ bash/);
    await s.see(mixed);
  }
  s.press("C-o");
  assert.match(await s.see(/Tool output: expanded/),/failing-test[\s\S]*missing configuration[\s\S]*passed/);
  s.press("C-o");
  s.press("/reload","Enter");
  assert.match(await s.see(/Reloaded keybindings/),mixed);
});

test("native: paused duplicate ID cannot report a second success", async t => {
  const s = await session(t);
  const delta = args => [{index:0,id:"call_0",type:"function",function:{name:"codemode",arguments:args}}];
  s.request.toolDelta(delta(JSON.stringify({code:'await tools.write({path:"expiry.ts",content:"ok"})'})),true);
  const q = await s.pi.tool();
  await s.see(/▸ Wrote expiry.ts/);
  const args = JSON.stringify({code:'text("still streaming")'});
  q.toolDelta(delta(args.slice(0,-3)));
  const partial = await s.see(/▸ Working…|Wrote expiry.ts[\s\S]*Wrote expiry.ts/,"duplicate");
  assert.doesNotMatch(partial,/still streaming|codemode/);
  assert.doesNotMatch(partial,/Wrote expiry.ts[\s\S]*Wrote expiry.ts/);
  assert.equal(s.entries().filter(e=>e.message?.role==="toolResult").length,1);
  q.toolDelta([{index:0,function:{arguments:args.slice(-3)}}],true);
  (await s.pi.tool()).say("Both complete.");
  assert.deepEqual((await s.see(/Both complete/)).match(/▸ .*/g),["▸ Wrote expiry.ts","▸ 1 script"]);
  s.press("C-o");
  assert.match(await s.see(/Tool output: expanded/),/✓ write[\s\S]*still streaming/);
});

test("a notification without a prompt stays between independent executions", async t => {
  const s = await session(t,{fixture:true});
  for (const path of ["before.txt","after.txt"]) {
    writeFileSync(resolve(s.pi.dir,path),path);
    await s.call(`await tools.read({path:"${path}"})`);
  }
  s.request.say("Notification checked.");
  const live = await s.see(/Notification checked/,"notification");
  assert.match(live,/▸ Read before\.txt[\s\S]*Warning: Review only[\s\S]*▸ Read after\.txt/);
  s.press("C-o");
  assert.match(await s.see(/Tool output: expanded/),/tools\.read.*before\.txt[\s\S]*Warning: Review only[\s\S]*tools\.read.*after\.txt/);
});

for (const stock of [true,false]) test(`${stock ? "stock" : "tool-preview"}: completed scripts stop requesting redraws`, async t => {
  const s = await session(t,{fixture:true,stock});
  const log = resolve(s.pi.dir,"redraws.log");
  const running = s.call('await tools.bash({command:"while [ ! -f release ]; do sleep 0.1; done",timeout:10})');
  await until("native redraw while running",()=>existsSync(log) && readFileSync(log,"utf8").length);
  writeFileSync(resolve(s.pi.dir,"release"),"");
  assert.match(await running,/Script completed/);
  for (let i=0;i<3;i++) assert.match(await s.call(`text("sample-${i}")`),/Script completed/);
  s.request.say("Redraw check complete.");
  const screen = await s.see(/Redraw check complete/);
  if (!stock) assert.match(screen,/▸ 1 command\n   ├─ ▸ 3 scripts/);
  const before = readFileSync(log,"utf8");
  await sleep(2100);
  const idle = readFileSync(log,"utf8").slice(before.length);
  t.diagnostic(`Active redraws: ${before.trim().split("\n").length}; redraws in 2.1s after four completions: ${idle.match(/\n/g)?.length ?? 0}`);
  assert.equal(idle,"");
});

test("ambiguous targets cannot change the apparent file or action count", async t => {
  const s = await session(t,{fullscreen:true});
  const paths = ["@abc","a\u00a0b","foo · Ran echo 1","zero\u200bwidth","normal.ts"];
  for (const path of paths) {
    assert.match(await s.call(`await tools.write(${JSON.stringify({path,content:"saved"})})`),/Script completed/);
  }
  await s.call('await tools.bash({command:"echo foo · Ran echo 1"})');
  await s.call('await tools.read({path:"normal.ts"}); await tools.bash({command:"echo 1"})');
  await s.call('await tools.bash({command:"echo 1"}); await tools.read({path:"normal.ts"})');
  s.request.say("File check complete.");
  const screen = await s.see(/File check complete/,"ambiguous");
  for (const path of ["abc","a b",...paths.slice(2)]) assert.equal(readFileSync(resolve(s.pi.dir,path),"utf8"),"saved");
  assert.equal(existsSync(resolve(s.pi.dir,"@abc")),false);
  assert.equal(existsSync(resolve(s.pi.dir,paths[1])),false);
  const expected = [...Array(4).fill("1 write"),"Wrote normal.ts"].map(label=>"▸ codemode · "+label);
  const other = ["▸ 1 command","▸ 1 read · 1 command","▸ 1 command · 1 read"];
  s.press("C-o");
  assert.match(await s.see(/Tool output: expanded/),/foo · Ran echo 1/);
  s.press("C-o");
  s.press("/reload","Enter");
  for (const frame of [screen,await s.see(/Reloaded keybindings/)]) assert.deepEqual(frame.match(/▸ .*/g),["▸ 5 writes",...other]);
  s.click(/▸ 5 writes/);
  assert.deepEqual((await s.see(/▾ 5 writes/)).match(/▸ .*/g),[...expected,...other]);
});

test("targets preserve internal spaces and use counts for ambiguous whitespace", async t => {
  const s = await session(t,{fullscreen:true});
  await s.call(`await tools.write({path:"a  b",content:"ok"})`);
  await s.call(`await tools.bash({command:"cat 'a  b'"})`);
  await s.call(`await tools.bash({command:"echo first\\necho second"})`);
  await s.call(`await tools.write({path:" trailing ",content:"ok"})`);
  s.request.say("Targets checked.");
  await s.see(/Targets checked/);
  s.click(/▸ 2 commands/);
  const screen = await s.see(/▾ 2 commands/,"targets");
  assert.match(screen,/▸ Wrote a  b[\s\S]*▸ codemode · Ran cat 'a  b'[\s\S]*▸ codemode · 1 command[\s\S]*▸ 1 write/);
});

for (const fixture of ["first", "last"]) test(`late checkpoint with fixture ${fixture} keeps every script in place`, async t => {
  const s = await session(t,{fixture});
  await s.call('text("first")');
  const args = JSON.stringify({code:'text("during stream")'});
  s.request.toolDelta([{index:0,id:"call_late",type:"function",function:{name:"codemode",arguments:args.slice(0,-3)}}]);
  await s.see(/▸ Working…/);
  s.request.toolDelta([{index:0,function:{arguments:args.slice(-3)}}],true);
  (await s.pi.tool()).call("codemode",{code:'text("after")'});
  (await s.pi.tool()).say("Late checkpoint recorded.");
  const live = await s.see(/Late checkpoint recorded/,`late-${fixture}`);
  s.press("C-o");
  const expanded = await s.see(/Tool output: expanded/,"late-expanded");
  assert.match(expanded,/text\("first"\)[\s\S]*Review checkpoint[\s\S]*text\("after"\)/);
  s.press("C-o");
  s.press("/reload","Enter");
  const replay = await s.see(/Reloaded keybindings/,"late-replay");
  assert.match(replay,/▸ 1 script[\s\S]*Review checkpoint[\s\S]*▸ 2 scripts/);
  const before = expanded.split("Review checkpoint")[0].match(/text\("/g).length;
  assert.deepEqual(live.match(/▸ .*/g),before === 1 ? ["▸ 1 script","▸ 2 scripts"] : ["▸ 2 scripts","▸ 1 script"]);
});

test("native: custom reasoning separates scripts even while folded", async t => {
  const s = await session(t,{fixture:true});
  await s.call('text("first")');
  s.request.think("Inspect the clock.");
  await s.call('text("second")');
  s.request.say("Reasoning checked.");
  const folded = await s.see(/Reasoning checked/,"folded");
  s.press("C-t");
  const shown = await s.see(/Inspect the clock/,"shown");
  assert.match(folded,/▸ 1 script[\s\S]*Reasoning folded[\s\S]*▸ 1 script/);
  assert.match(shown,/▸ 1 script[\s\S]*Inspect the clock[\s\S]*▸ 1 script/);
});

test("native: a reported model cost separates scripts", async t => {
  const s = await session(t,{fixture:true});
  await s.call('text("first")');
  await s.call(`${generate("billed")};`);
  await s.call('text("last")');
  s.request.say("Cost checked.");
  const screen = await s.see(/Cost checked/,"cost");
  assert.equal(s.entries().filter(e=>e.message?.role==="toolResult")[1].message.details.calls[0].cost,0.25);
  assert.match(screen,/▸ 1 script[\s\S]*codemode[\s\S]*\$0\.25[\s\S]*▸ 1 script/);
});

test("ownership: repeated provider IDs keep the failure and success independent", async t => {
  const s = await session(t);
  let request = s.request;
  for (const code of [caughtRead, 'text("second output")']) {
    request.toolDelta([{index:0,id:"call_0",type:"function",function:{name:"codemode",arguments:JSON.stringify({code})}}],true);
    request = await s.pi.tool();
  }
  request.say("Checked both results.");
  const live = await s.see(/Checked both results/,"reused");
  assert.deepEqual(s.entries().filter(e=>e.message?.role==="toolResult").map(e=>e.message.toolCallId),["call_0","call_0"]);
  s.press("/reload","Enter");
  for (const screen of [live,await s.see(/Reloaded keybindings/,"reused-reload")]) {
    assert.match(screen,/✗ Read failed: missing\.txt\n   ├─ ▸ 1 script/);
    assert.doesNotMatch(screen,/^ codemode$|handled/m);
  }
  s.press("C-o");
  assert.match(await s.see(/Tool output: expanded/),/✗ read[\s\S]*\n handled\n[\s\S]*\n second output\n/);
});

for (const fixture of [false,true]) {
  test(`ownership: preserve ${fixture ? "custom" : "native"} hidden reasoning without tools`, async t => {
    const s = await session(t,{fixture});
    s.request.think("Compare both clocks.");
    s.request.say("The clocks agree.");
    const hidden = await s.see(/The clocks agree/,fixture ? "custom" : "native");
    s.press("C-t");
    await s.see(/Compare both clocks/);
    s.press("C-t");
    for (const screen of [hidden,await s.see(/Thinking blocks: hidden/)]) {
      assert.match(screen,fixture ? /Reasoning folded/ : /Thinking\.\.\./);
      assert.doesNotMatch(screen,/Compare both clocks/);
    }
  });
}

test("ownership: rendered extension entries separate live and replayed scripts", async t => {
  const s = await session(t,{fixture:true});
  await s.call('text("checkpoint")');
  await s.call('text("later")');
  s.request.say("Checkpoint recorded.");
  const live = await s.see(/Checkpoint recorded/,"checkpoint");
  s.press("/reload","Enter");
  for (const screen of [live,await s.see(/Reloaded keybindings/,"checkpoint-reload")]) {
    assert.match(screen,/▸ 1 script[\s\S]*Review checkpoint[\s\S]*▸ 1 script/);
  }
});

test("native: image save error matches stock Pi at 100 and 36 columns", async t => {
  async function previews(stock) {
    const s = await session(t,{fixture:true,stock});
    await s.call(`/* unsaved-log */ image((${generate("pixel")}).output[0])`);
    s.request.say("Short image checked.");
    const label = stock ? "stock-short" : "short";
    const wide = await s.see(/Short image checked/,label);
    assert.match(wide,/ENOTDIR/);
    assert.equal(wide.match(/could not be saved/g)?.length,1);
    s.resize(36);
    const narrow = await s.see(/^─{36}\n\n─{36}$/m,label+"-36");
    return [wide,narrow].map(screen => screen.slice(screen.indexOf("\n codemode"),screen.indexOf("Short image checked"))
      .replace(/\b\d+(?:\.\d+)?m?s\b/g,"TIME").replace(/pi-proof-\w+/g,"HOME").replace(/[a-f0-9]{16}/g,"ID"));
  }
  assert.deepEqual(await previews(true),await previews(false));
});

test("native: long image output keeps Pi's own preview and expanded error", async t => {
  const s = await session(t,{fixture:true});
  await s.call(`text("unsaved-log\\n".repeat(12)); image((${generate("pixel")}).output[0])`);
  s.request.say("Checked image save.");
  const live = await s.see(/Checked image save/,"save");
  const result = s.entries().find(e=>e.message?.role==="toolResult").message;
  assert.match(result.content.at(-2).text,/could not be saved:.*ENOTDIR/);
  assert.equal(result.content.at(-1).type,"image");
  s.press("/reload","Enter");
  const replay = await s.see(/Reloaded keybindings/);
  s.press("C-o");
  for (const screen of [live,replay]) assert.doesNotMatch(screen,/Warning: Image could not be saved/);
  assert.equal((await s.see(/ENOTDIR/,"save-expanded")).match(/could not be saved/g)?.length,1);
});

test("caught errors collapse only after completion and expand natively", async t => {
  const s = await session(t);
  writeFileSync(resolve(s.pi.dir,"ok.txt"),"ok");
  await s.call('text("previous")');
  const pending = s.call(`${caughtRead}\nawait tools.bash({command:"sleep 2"});\nfor(let i=0;i<8;i++) await tools.read({path:"ok.txt"})`);
  const live = await s.see(/✗ read[\s\S]*sleep 2/,"live");
  await pending;
  s.request.say("Finished reads.");
  const final = await s.see(/Finished reads/,"finished");
  const calls = s.entries().filter(e=>e.message?.role==="toolResult").at(-1).message.details.calls;
  assert.deepEqual(calls.map(c=>c.status),["error",...Array(9).fill("ok")]);
  s.press("/reload","Enter");
  const replay = await s.see(/Reloaded keybindings/);
  s.press("C-o");
  const expanded = await s.see(/Tool output: expanded/);
  assert.equal(expanded.match(/✗ read/g)?.length,1);
  assert.equal(expanded.match(/✓ read .*ok\.txt/g)?.length,8);
  assert.match(expanded,/✓ bash .*sleep 2/);
  assert.match(live,/▸ 1 script[\s\S]*✗ read/);
  for (const screen of [final,replay]) {
    assert.match(screen,/▸ 1 script[\s\S]*✗ read  missing\.txt\n +… 9 other successes/);
    assert.doesNotMatch(screen,/Earlier:/);
  }
});

test("native: a cancelled nested call is delegated and expandable", async t => {
  const s = await session(t,{fixture:true});
  writeFileSync(resolve(s.pi.dir,"ok.txt"),"ok");
  await s.call(`${generate("cancel")}; for(let i=0;i<8;i++) await tools.read({path:"ok.txt"})`);
  s.request.say("Cancellation checked.");
  const screen = await s.see(/Cancellation checked/,"cancelled");
  assert.equal(s.entries().find(e=>e.message?.role==="toolResult").message.details.calls[0].status,"cancelled");
  assert.match(screen,/codemode/);
  assert.doesNotMatch(screen,/Earlier:/);
  s.press("C-o");
  assert.match(await s.see(/Tool output: expanded/),/⊘ models\.generateImages/);
});

test("native: caught errors keep Pi's own output save diagnostics", async t => {
  const s = await session(t,{fixture:true});
  const output = await s.call(`// @options: {"max_output_tokens": 200}\n${caughtRead}\ntext("unsaved-log".repeat(1000))`);
  assert.match(output,/Could not save the full output:.*ENOTDIR/);
  s.request.say("Checked both warnings.");
  const screen = await s.see(/Checked both warnings/,"spill-error");
  assert.match(screen,/✗ Read failed: missing\.txt/);
  assert.doesNotMatch(screen,/Warning: truncated output\. Could not save/);
  s.press("C-o");
  assert.equal((await s.see(/ENOTDIR/)).match(/Could not save the full output/g)?.length,1);
});

test("native: successful text stays behind expansion regardless of wording", async t => {
  const s = await session(t,{fixture:true});
  const result = await s.call(`text("private output\\n".repeat(12)); ${generate("pixel")};`);
  const note = /models\.generateImages\(\) returned 1 image that the script did not show/;
  assert.match(result,note);
  await s.call('text("next")');
  s.request.say("Checked image.");
  const screen = await s.see(/Checked image/,"missing-image");
  assert.doesNotMatch(screen,note);
  assert.match(screen,/▸ models.generateImages[\s\S]*▸ 1 script/);
  assert.doesNotMatch(screen,/private output/);
  s.press("/reload","Enter");
  assert.match(await s.see(/Reloaded keybindings/),/▸ models.generateImages[\s\S]*▸ 1 script/);
  s.press("C-o");
  assert.equal((await s.see(/Tool output: expanded/)).split("models.generateImages() returned").length,2);
});

test("native: full output files keep Pi's renderer even for image notes", async t => {
  const s = await session(t,{fixture:true});
  const result = await s.call(`// @options: {"max_output_tokens": 67}\ntext("x".repeat(1000)); ${generate("pixel")};`);
  assert.match(result,/tokens truncated…Note: models\.generateImages/);
  s.request.say("Checked truncated image.");
  const screen = await s.see(/Checked truncated image/,"truncated-image");
  const note = /returned 1 image that the script did not show/;
  assert.match(screen,/codemode[\s\S]*Warning: truncated output/);
  assert.match(screen,/Full output:/);
  s.press("/reload","Enter");
  assert.match(await s.see(/Reloaded keybindings/),/Full output:/);
  s.press("C-o");
  assert.match((await s.see(/Tool output: expanded/)).replace(/\s+/g," "),note);
});

test("custom notices, warnings, approval and user messages stay visible", async t => {
  const s = await session(t,{fixture:true});
  await s.call('text("notice")', "Review required before release");
  await s.call('text("private-output")');
  const notice = await s.see(/Review required before release[\s\S]*▸/,"notice");
  assert.doesNotMatch(notice,/private-output/);
  assert.match(notice,/▸ 1 script[\s\S]*Review required before release[\s\S]*▸ 1 script/);
  s.request.call("codemode",{code:'text("confirm")'});
  await s.see(/Approve test operation\?/,"approval");
  s.press("Escape");
  const blocked = await s.pi.tool();
  assert.match(blocked.input,/Declined by reviewer/);
  blocked.say("I stopped here.");
  const screen = await s.see(/I stopped here\./,"decline");
  assert.match(screen,/Declined by reviewer/);
  assert.match(screen,/Warning: Approval pending/);
  await s.prompt("Continue without release.");
  await s.call('text("later")');
  s.request.say("Finished safely.");
  const end = await s.see(/Finished safely\./,"messages");
  assert.match(end,/I stopped here\.[\s\S]*Continue without release\.[\s\S]*▸ 1 script/);
  s.press("C-o");
  await s.see(/private-output/);
});

test("failures, caught errors, images and truncated arguments", async t => {
  const s = await session(t);
  await s.call('text("before")');
  assert.match(await s.call('throw new Error("boundary failed")'), /boundary failed/);
  await s.call('try { await tools.read({path:"missing.txt"}) } catch { text("handled") }');
  await s.call('await tools.bash({command:"true #" + "x".repeat(300)})');
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  await s.call(`image("data:image/png;base64,${png}")`);
  await s.call('text("after")');
  s.request.say("Exceptions checked.");
  const screen = await s.see(/Exceptions checked/,"exceptions");
  const results = s.entries().filter(e=>e.message?.role==="toolResult").map(e=>e.message);
  assert.equal(results[1].isError,true);
  assert.equal(results[2].isError,false);
  assert.equal(results[2].details.calls[0].status,"error");
  assert.throws(()=>JSON.parse(results[3].details.calls[0].args));
  assert.ok(results[4].content.some(c=>c.type==="image" && c.data===png));
  assert.match(screen,/▸ 1 script[\s\S]*✗ Script failed[\s\S]*✗ Read failed: missing\.txt\n   ├─ ▸ 1 command[\s\S]*image\([\s\S]*▸ 1 script/);
  assert.doesNotMatch(screen,/true #/);
  assert.match(screen,/\[Image: .*image\/png/);

  // Pi disables graphics under tmux. Replay in a separate PTY advertising Kitty support.
  for (const variant of ["stock", "tool-preview"]) {
    const flags = variant === "stock" ? "-ne -e builtin:codemode" : "";
    const child = spawn("script", ["-qec", `stty rows 130 cols 100; exec pi ${flags} --session ${s.pi.id} --model fixture/fake`, "/dev/null"], {
      cwd:s.pi.dir, timeout:10000, env:{PATH:process.env.PATH, HOME:s.pi.dir, TMPDIR:s.pi.dir, LANG:"C.UTF-8",
        TERM:"xterm-kitty", TERM_PROGRAM:"kitty", PI_OFFLINE:"1", PI_CODING_AGENT_DIR:s.pi.dir},
    });
    let output = "";
    child.stdout.on("data", data => {
      output += data;
      if (output.includes("Exceptions checked.") && !child.stdin.writableEnded) child.stdin.end("\x04");
    });
    const [status] = await once(child,"close");
    assert.equal(status,0,output.slice(-300));
    const payload = /\x1b_Ga=T,[^;]+;([^\x1b]+)\x1b\\/.exec(output)?.[1];
    assert.equal(payload,png);
    t.diagnostic(`${variant}: ${Buffer.from(payload,"base64").length} identical PNG bytes in Kitty output`);
  }
});

test("resume after crash, branch switch, fork and stock replay", async t => {
  const s = await session(t,{fixture:true});
  await s.call('text("first")');
  await s.call('text("second")');
  s.request.say("Shared result.");
  await s.see(/Shared result\./);
  const shared = s.entries().at(-1).id;
  await s.prompt("Check branch A.");
  await s.call('await tools.bash({command:"echo branch-A"})');
  s.request.say("Branch A finished.");
  await s.see(/Branch A finished/);
  const branch = s.entries().at(-1).id;
  s.press("/jump "+shared,"Enter");
  await until("branch A absent",()=>!s.pane().includes("Branch A finished"));
  await s.prompt("Check branch B.");
  await s.call('await tools.bash({command:"echo branch-B"})');
  s.request.say("Branch B finished.");
  assert.doesNotMatch(await s.see(/Branch B finished/,"branch-b"),/branch-A/);
  s.press("/jump "+branch,"Enter");
  const screen = await s.see(/Branch A finished/,"branch-a");
  const branchA = /▸ 2 scripts[\s\S]*▸ 1 command\n Branch A finished/;
  assert.match(screen,branchA);
  assert.doesNotMatch(screen,/branch-B/);
  await s.prompt("Start a slow operation.");
  s.request.call("codemode",{code:'await tools.bash({command:"sleep 4"})'});
  await s.see(/Running sleep 4/,"running");
  const pid = Number(s.tm("display-message","-p","#{pane_pid}"));
  assert.ok(pid>1 && readFileSync(`/proc/${pid}/environ`,"utf8").split("\0").includes("HOME="+s.pi.dir));
  s.tm("new-window","-d","-n","keep","cat");
  process.kill(pid,"SIGKILL");
  function open(...args) {
    s.tm("new-window","pi","--model","fixture/fake",...args);
    s.resize(100,120);
  }
  open("--session",s.pi.id);
  const resumed = await s.see(branchA,"resumed");
  s.press("/reload","Enter");
  const reloaded = await s.see(/Reloaded keybindings/,"resumed-reload");
  const file = globSync(s.pi.dir+"/sessions/**/*"+s.pi.id+".jsonl")[0];
  const before = readFileSync(file,"utf8");
  open("--fork",file);
  const fork = await s.see(branchA,"fork");
  for (const restored of [resumed,reloaded,fork]) {
    assert.match(restored,branchA);
    assert.match(restored,/Start a slow operation\.\s+▸ No result recorded/);
    assert.doesNotMatch(restored,/branch-B|▸ .*sleep 4|Running sleep|▸ Working…/);
  }
  open("--session",s.pi.id,"-ne","-e","builtin:codemode");
  const stock = await s.see(/echo branch-A/,"stock-replay");
  assert.match(stock,/text\("first"\)[\s\S]*text\("second"\)/);
  assert.doesNotMatch(stock,/▸ 1 script/);
  assert.equal(readFileSync(file,"utf8"),before);
});

test("narrow summaries preserve actions and spilled output stays discoverable", async t => {
  const s = await session(t);
  await s.call('await tools.write({path:"src/authorization/token.ts",content:"old"})');
  s.request.stream("Patch the token check.");
  await s.call('await tools.edit({path:"src/authorization/token.ts",edits:[{oldText:"old",newText:"new"}]}); await tools.bash({command:"cat src/authorization/token.ts"})');
  s.request.stream("Check the build log.");
  await s.call('// @options: {"max_output_tokens": 100}\ntext("build-log".repeat(1000))');
  await s.call('text("after spill")');
  s.request.say("Finished checking.");
  const wide = await s.see(/Finished checking/,"spill");
  assert.match(wide,/Edited token.ts · 1 command/);
  const path = s.entries().find(e=>e.message?.details?.fullOutputPath).message.details.fullOutputPath;
  assert.equal(readFileSync(path,"utf8").trim(),"build-log".repeat(1000));
  assert.match(wide,/Full output:[\s\S]*▸ 1 script/);
  assert.ok(wide.replace(/\s/g,"").includes(path));
  assert.match(wide,/codemode[\s\S]*build-log/);
  assert.doesNotMatch(wide,/after spill/);
  s.resize(36);
  // tmux first wraps the old 100-column frame, including its horizontal rules.
  const narrow = await s.see(/^─{36}\n\n─{36}$/m,"counts");
  assert.match(narrow,/▸ Edited token.ts · 1 command/);
  assert.ok(narrow.replace(/\s/g,"").includes(path));
  s.resize(100);
  s.press("/reload","Enter");
  assert.match(await s.see(/Reloaded keybindings/),/Full output:/);
});

test("native: a pending middle script completes in place", async t => {
  const s = await session(t);
  const codes = ['text("first")','await tools.bash({command:"while [ ! -f release ]; do sleep 0.1; done",timeout:10})','text("last")'];
  s.request.toolDelta(codes.map((code,index)=>({index,id:`call_gap_${index}`,type:"function",
    function:{name:"codemode",arguments:JSON.stringify({code})}})),true);
  const live = await s.see(/▸ 1 script[\s\S]*Running while[\s\S]*▸ 1 script/,"gap");
  writeFileSync(resolve(s.pi.dir,"release"),"ok");
  (await s.pi.tool()).say("Gap closed.");
  const final = await s.see(/Gap closed/,"joined");
  assert.equal(live.match(/▸ 1 script/g)?.length,2);
  assert.deepEqual(final.match(/▸ .*/g),["▸ 1 script","▸ 1 command","▸ 1 script"]);
  s.press("C-o");
  await s.see(/text\("first"\)[\s\S]*while .*done[\s\S]*text\("last"\)/);
});

test("streaming, reverse nested completion, narrow resize and cancellation", async t => {
  const s = await session(t);
  const code = `await Promise.all([tools.bash({command:"sleep 2; echo slow >> order"}),tools.bash({command:"echo fast >> order"})])`;
  const args = JSON.stringify({code});
  s.request.toolDelta([{index:0, id:"call_stream", type:"function", function:{name:"codemode",arguments:args.slice(0,26)}}]);
  const partial = await s.see(/▸ Working…/,"stream");
  assert.doesNotMatch(partial,/codemode|Preparing script|tools\.|Promise/);
  assert.doesNotMatch(partial,/✓/);
  s.request.toolDelta([{index:0,function:{arguments:args.slice(26)}}],true);
  const running = await s.see(/▸ Running sleep 2/,"overlap");
  assert.doesNotMatch(running,/codemode|tools\.|Promise|Elapsed/);
  // Check again after the old inline spinner would have started.
  await sleep(250);
  assert.match(s.pane(),/▸ Running sleep 2/);
  s.resize(36,24);
  const narrow = await s.see(/Working [─]+\n\n─{36}\n~/,"narrow");
  assert.match(narrow,/▸ Running sleep 2/);
  s.resize(100);
  const next = await s.pi.tool();
  assert.equal(readFileSync(resolve(s.pi.dir,"order"),"utf8"),"fast\nslow\n");
  await s.see(/▸ 2 commands/);
  next.call("codemode",{code:'await tools.bash({command:"sleep 6"})'});
  await s.see(/Running sleep 6/);
  s.press("Escape");
  const aborted = await s.see(/aborted|cancelled/i,"aborted");
  assert.doesNotMatch(aborted,/▸ .*sleep 6|Running sleep 6/);
  assert.match(aborted,/▸ 2 commands/);
});

test("mouse clicks expand only the selected preview", async t => {
  const s = await session(t,{fullscreen:true});
  await s.call('text("one")');
  await s.call('text("two")');
  s.request.stream("A separate operation.");
  await s.call('text("single")');
  s.request.say("Ready for clicks.");
  await s.see(/Ready for clicks/,"before-click");
  s.click(/▸ 1 script/);
  const detail = await s.see(/text\("single"\)/,"mouse");
  assert.deepEqual(detail.match(/▸ .*/g),["▸ 2 scripts"]);
  assert.doesNotMatch(detail,/text\("two"\)/);
});

test("30 scripts collapse, expand and survive resizing", async t => {
  const s = await session(t);
  s.resize(100,180);
  for (let i=0;i<30;i++) await s.call(`text("result-${i}")`);
  s.request.say("Thirty done.");
  const collapsed = await s.see(/Thirty done/,"thirty");
  assert.deepEqual(collapsed.match(/▸ .*/g),["▸ 30 scripts"]);
  s.resize(36,420);
  s.press("C-o");
  for (const width of [36,100]) {
    s.resize(width,420);
    const screen = await s.see(new RegExp(`result-29[\\s\\S]*─{${width}}\\n`));
    assert.equal(screen.match(/text\("result-/g)?.length,30);
    assert.equal(screen.match(/\n *result-\d+\n/g)?.length,30);
  }
  s.press("C-o");
  assert.deepEqual((await s.see(/▸ 30 scripts/)).match(/▸ .*/g),["▸ 30 scripts"]);
});

test("multiple scripts in one message preserve order and isolate middle failures", async t => {
  const s = await session(t);
  const codes = ['await tools.bash({command:"sleep 1; echo first >> record"})',
    'throw new Error("middle failure")', 'await tools.bash({command:"echo last >> record"})'];
  s.request.toolDelta(codes.map((code,index)=>({index,id:`call_multi_${index}`,type:"function",
    function:{name:"codemode",arguments:JSON.stringify({code})}})),true);
  const next = await s.pi.tool();
  next.say("Batch finished.");
  const result = await s.see(/Batch finished/,"batch");
  const batch = /▸ 1 command[\s\S]*✗ Script failed[\s\S]*▸ 1 command/;
  assert.match(result,batch);
  t.diagnostic("Completion order: "+readFileSync(resolve(s.pi.dir,"record"),"utf8").trim().split("\n").join(", "));
  s.press("/reload","Enter");
  assert.match(await s.see(/Reloaded keybindings/),batch);
});

for (const stock of [true,false]) {
  test(`${stock ? "stock" : "tool-preview"}: 120 live scripts and repeated terminal redraws`, async t => {
    const s = await session(t,{stock,fullscreen:true});
    s.resize(100,30);
    for (let n=1;n<=120;n++) {
      assert.match(await s.call(`text("sample-${n}")`),/Script completed/);
      if (n!==30 && n!==120) continue;
      await s.see(stock ? new RegExp(`sample-${n}`) : new RegExp(`▸ ${n} scripts`));
      const times = [];
      for (const w of [36,100,36,100,36,100]) {
        const start = performance.now();
        s.resize(w,30);
        const screen = await until(`redraw ${w}`,()=>{
          const text = s.pane();
          return text.split("\n").some(line=>line.length===w && line.startsWith("──")) && text;
        });
        times.push(Math.round(performance.now()-start));
        assert.ok(screen.includes(stock ? `sample-${n}` : `▸ ${n} scripts`));
      }
      const sorted = times.toSorted((a,b)=>a-b);
      t.diagnostic(`${n} scripts, resize to observed frame including tmux and 60ms polling: ${times.join(", ")} ms; median ${(sorted[2]+sorted[3])/2} ms`);
    }
    s.request.say("Long session finished.");
    const screen = await s.see(/Long session finished/,stock ? "long-stock" : "long-tool-preview");
    assert.equal(s.entries().filter(e=>e.message?.role==="toolResult").length,120);
    if (!stock) {
      assert.match(screen,/▸ 120 scripts/);
      s.resize(100,540);
      assert.deepEqual((await s.see(/Check the project\.[\s\S]*Long session finished/)).match(/▸ .*/g),["▸ 120 scripts"]);
      s.press("/reload","Enter");
      assert.deepEqual((await s.see(/Reloaded keybindings/)).match(/▸ .*/g),["▸ 120 scripts"]);
    }
  });
}
