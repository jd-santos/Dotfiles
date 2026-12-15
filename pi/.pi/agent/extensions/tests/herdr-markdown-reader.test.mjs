import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import extension from "../herdr-markdown-reader.ts";

function setup(t, { terminalId = "local-pi", splitFails = false, branch = [], appHome, focusedPane = "local-pane", overlays = [], draft = "", statusGate } = {}) {
  const previous = process.env.HC_TERMINAL_ID;
  const previousHome = process.env.HERDR_APP_HOME;
  if (appHome) process.env.HERDR_APP_HOME = appHome;
  if (terminalId) process.env.HC_TERMINAL_ID = terminalId;
  else delete process.env.HC_TERMINAL_ID;
  let shortcut;
  const commands = new Map();
  const events = new Map();
  const calls = [];
  const notices = [];
  const listing = {
    spaces: [
      { id: "remote-space", machine: "remote", tabs: [{ id: "remote-tab", terminals: [{ terminal: "local-pi", pane: "remote-pane" }] }] },
      { id: "local-space", machine: null, tabs: [{ id: "local-tab", terminals: [{ terminal: "local-pi", pane: "local-pane", sub_agents: ["child"] }] }] },
    ],
  };
  try {
    extension({
      on(name, handler) { events.set(name, handler); },
      registerCommand(name, options) { commands.set(name, options.handler); },
      registerShortcut(key, options) { assert.equal(key, process.platform === "darwin" ? "super+r" : "ctrl+alt+r"); shortcut = options.handler; },
      async exec(program, args) {
        assert.equal(program, "herdr-app");
        calls.push(args);
        if (args[0] === "ls") return { code: 0, stdout: JSON.stringify(listing) };
        if (args[0] === "status") {
          await statusGate;
          return { code: 0, stdout: JSON.stringify({ space: "local-space", tab: "local-tab", focused_pane: focusedPane, overlays }) };
        }
        if (args[1] === "mod.open") overlays.push("markdown-reader");
        return splitFails ? { code: 1, stdout: "" } : { code: 0, stdout: '{"pane":"reader"}' };
      },
    });
  } finally {
    if (previous === undefined) delete process.env.HC_TERMINAL_ID;
    else process.env.HC_TERMINAL_ID = previous;
    if (previousHome === undefined) delete process.env.HERDR_APP_HOME;
    else process.env.HERDR_APP_HOME = previousHome;
  }
  const ctx = { mode: "tui", cwd: "/project", sessionManager: { getBranch: () => branch }, ui: { getEditorText: () => draft, notify: (msg) => notices.push(msg) } };
  const shutdown = () => events.get("session_shutdown")();
  t.after(shutdown);
  return {
    read: (args) => commands.get("read")(args, ctx),
    reader: (args) => commands.get("reader")(args, ctx),
    shortcut: () => shortcut(ctx),
    emit: (name, event = {}) => events.get(name)(event, ctx),
    opened: () => JSON.parse(calls.at(-1)[2]),
    calls, notices, shutdown,
  };
}

const reply = [
  { type: "message", message: { role: "assistant", stopReason: "stop", content: [{ type: "thinking", thinking: "hidden" }, { type: "text", text: "# A reply" }, { type: "text", text: "More text." }] } },
  { type: "message", message: { role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall" }] } },
  { type: "message", message: { role: "toolResult", content: [{ type: "text", text: "tool output" }] } },
];

test("opens only the latest reply text beside the originating local terminal", async (t) => {
  const { read, opened, notices, shutdown } = setup(t, { branch: reply });
  await read("");
  assert.deepEqual(notices, []);
  const { pane, direction, mod, props } = opened();
  assert.deepEqual({ pane, direction, mod }, { pane: "local-pane", direction: "right", mod: "markdown-reader" });
  assert.equal(props.reply, true);
  assert.equal((await stat(dirname(props.path))).mode & 0o777, 0o700);
  assert.equal((await stat(props.path)).mode & 0o777, 0o600);
  assert.equal(await readFile(props.path, "utf8"), "# A reply\n\nMore text.");
  await shutdown();
  await assert.rejects(stat(props.path), { code: "ENOENT" });
});

test("accepts a Markdown path with spaces or a local file URI", async (t) => {
  const { read, opened } = setup(t, { terminalId: "child" });
  await read("docs/a b.MARKDOWN");
  assert.equal(opened().pane, "local-pane");
  assert.deepEqual(opened().props, { path: "/project/docs/a b.MARKDOWN", reply: false });
  await read("file:///project/docs/a%20b.md");
  assert.equal(opened().props.path, "/project/docs/a b.md");
});

test("rejects missing replies, unsupported paths and detached terminals", async (t) => {
  const { read, calls, notices } = setup(t);
  await read("");
  await read("notes.txt");
  await read("file://example.org/notes.md");
  assert.equal(notices.length, 3);
  assert.deepEqual(calls, []);
  const detached = setup(t, { terminalId: null });
  await detached.read("README.md");
  assert.match(detached.notices[0], /requires a local Pi session/);
  assert.deepEqual(detached.calls, []);
});

test("cleans private snapshots when the split fails", async (t) => {
  const { read, opened, notices } = setup(t, { branch: reply, splitFails: true });
  await read("");
  assert.match(notices[0], /Could not open the Markdown pane/);
  await assert.rejects(stat(dirname(opened().props.path)), { code: "ENOENT" });
});

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), "pi-reader-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const longReply = [{ type: "message", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "A long response. ".repeat(110) }] } }];

function settle(fixture, message = longReply[0].message) {
  fixture.emit("agent_start");
  fixture.emit("message_end", { message });
  fixture.emit("agent_settled", { aborted: false });
}

test("shortcut opens a private manual snapshot and focuses an already-open reader", async (t) => {
  const appHome = await scratch(t);
  const fixture = setup(t, { appHome, branch: reply });
  await fixture.shortcut();
  assert.deepEqual(fixture.calls.at(-1), ["do", "mod.open", '{"name":"markdown-reader"}']);
  const path = join(appHome, "reply-reader", "local-pi.json");
  assert.equal((await stat(dirname(path))).mode & 0o777, 0o700);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  const { created, ...snapshot } = JSON.parse(await readFile(path, "utf8"));
  assert.ok(Math.abs(Date.now() - created) < 5000);
  assert.deepEqual(snapshot, {
    terminal: "local-pi", pane: "local-pane", space: "local-space", tab: "local-tab",
    manual: true, markdown: "# A reply\n\nMore text.",
  });
  await fixture.shortcut();
  assert.deepEqual(fixture.calls.at(-1), ["do", "markdown-reader.focus-local-pi"]);
  fixture.emit("input");
  assert.deepEqual(fixture.calls.at(-1), ["do", "markdown-reader.dismiss-local-pi"]);
  await fixture.shutdown();
  await assert.rejects(stat(path), { code: "ENOENT" });
});

async function waitForOpen(fixture) {
  await new Promise((resolve, reject) => {
    const until = Date.now() + 1000;
    const check = setInterval(() => {
      if (!fixture.calls.some((args) => args[1] === "mod.open") && Date.now() < until) return;
      clearInterval(check);
      if (fixture.calls.some((args) => args[1] === "mod.open")) resolve();
      else reject(new Error("Reader did not open"));
    }, 10);
  });
}

test("automatic reader sends a non-focusing snapshot for a substantial settled reply", async (t) => {
  const appHome = await scratch(t);
  const fixture = setup(t, { appHome, branch: longReply });
  settle(fixture);
  await waitForOpen(fixture);
  const { manual } = JSON.parse(await readFile(join(appHome, "reply-reader", "local-pi.json"), "utf8"));
  assert.equal(manual, false);
});

test("automatic reader skips short replies, drafts, other panes, and disabled sessions", async (t) => {
  const appHome = await scratch(t);
  const short = setup(t, { appHome, branch: reply });
  settle(short, reply[0].message);
  assert.deepEqual(short.calls, []);
  const draft = setup(t, { appHome, branch: longReply, draft: "unfinished" });
  settle(draft);
  assert.deepEqual(draft.calls, []);
  const elsewhere = setup(t, { appHome, branch: longReply, focusedPane: "different-pane" });
  await elsewhere.shortcut();
  assert.deepEqual(elsewhere.calls, [["ls"], ["status"]]);
  const disabled = setup(t, { appHome, branch: longReply });
  await disabled.reader("off");
  settle(disabled);
  assert.deepEqual(disabled.calls, []);
  await disabled.shortcut();
  assert.equal(disabled.calls.at(-1)[1], "mod.open");
});

test("new input invalidates an automatic open in flight", async (t) => {
  const appHome = await scratch(t);
  let release;
  const statusGate = new Promise((resolve) => { release = resolve; });
  const fixture = setup(t, { appHome, branch: longReply, statusGate });
  settle(fixture);
  fixture.emit("input");
  release();
  await fixture.shutdown();
  assert.ok(!fixture.calls.some((args) => args[1] === "mod.open"));
});

test("a new settled reply queues behind a canceled open", async (t) => {
  const appHome = await scratch(t);
  let release;
  const statusGate = new Promise((resolve) => { release = resolve; });
  const branch = [...longReply];
  const fixture = setup(t, { appHome, branch, statusGate });
  settle(fixture);
  fixture.emit("input");
  const next = { ...longReply[0].message, content: [{ type: "text", text: "New reply. ".repeat(200) }] };
  branch.push({ type: "message", message: next });
  settle(fixture, next);
  release();
  await waitForOpen(fixture);
  const { markdown } = JSON.parse(await readFile(join(appHome, "reply-reader", "local-pi.json"), "utf8"));
  assert.match(markdown, /^New reply/);
  assert.equal(fixture.calls.filter((args) => args[1] === "mod.open").length, 1);
});

test("a failed overlay open removes its handoff snapshot", async (t) => {
  const appHome = await scratch(t);
  const fixture = setup(t, { appHome, branch: reply, splitFails: true });
  await fixture.shortcut();
  assert.match(fixture.notices[0], /could not open the reader/);
  await assert.rejects(stat(join(appHome, "reply-reader", "local-pi.json")), { code: "ENOENT" });
});
