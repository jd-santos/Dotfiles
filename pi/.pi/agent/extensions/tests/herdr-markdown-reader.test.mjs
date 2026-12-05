import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { test } from "node:test";
import extension from "../herdr-markdown-reader.ts";

function setup(t, { terminalId = "local-pi", splitFails = false, branch = [] } = {}) {
  const previous = process.env.HC_TERMINAL_ID;
  if (terminalId) process.env.HC_TERMINAL_ID = terminalId;
  else delete process.env.HC_TERMINAL_ID;
  let command;
  const events = new Map();
  const calls = [];
  const notices = [];
  const listing = {
    spaces: [
      { machine: "remote", tabs: [{ terminals: [{ terminal: "local-pi", pane: "remote-pane" }] }] },
      { machine: null, tabs: [{ terminals: [{ terminal: "local-pi", pane: "local-pane", sub_agents: ["child"] }] }] },
    ],
  };
  try {
    extension({
      on(name, handler) { events.set(name, handler); },
      registerCommand(name, options) { assert.equal(name, "read"); command = options.handler; },
      async exec(program, args) {
        assert.equal(program, "herdr-app");
        calls.push(args);
        if (args[0] === "ls") return { code: 0, stdout: JSON.stringify(listing) };
        return splitFails ? { code: 1, stdout: "" } : { code: 0, stdout: '{"pane":"reader"}' };
      },
    });
  } finally {
    if (previous === undefined) delete process.env.HC_TERMINAL_ID;
    else process.env.HC_TERMINAL_ID = previous;
  }
  const shutdown = () => events.get("session_shutdown")();
  t.after(shutdown);
  return {
    read: (args) => command(args, { cwd: "/project", sessionManager: { getBranch: () => branch }, ui: { notify: (msg) => notices.push(msg) } }),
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
