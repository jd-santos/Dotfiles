import assert from "node:assert/strict";
import { basename } from "node:path";
import { test } from "node:test";
import extension from "../herdr-subagent-view.ts";

const launch = {
  executable: "/node",
  argv: ["/inspector.mjs", "--run-id", "sample-run", "--allow-steer", "true", "--allow-stop", "true", "--index", "1"],
};

function setup({ mode = "tui", terminal = "t1", splitCode = 0 } = {}) {
  const previous = process.env.HC_TERMINAL_ID;
  if (terminal) process.env.HC_TERMINAL_ID = terminal;
  else delete process.env.HC_TERMINAL_ID;
  const handlers = new Map();
  const calls = [];
  let disposed = false;
  let plugin;
  try {
    extension({
      on: (name, handler) => handlers.set(name, handler),
      events: { emit(name, request) {
        assert.equal(name, "pi-subagents:inspector-register:v1");
        plugin = request.plugin;
        request.result = { ok: true, registration: { dispose: () => { disposed = true; } } };
      } },
      async exec(binary, argv) {
        assert.equal(basename(binary), "herdr-app");
        calls.push(argv);
        if (argv[0] === "ls") {
          const space = (machine, pane) => ({ machine, tabs: [{ terminals: [{ terminal: "t1", pane }] }] });
          return { code: 0, stdout: JSON.stringify({ spaces: [space("remote", "remote-pane"), space(null, "source-pane")] }) };
        }
        return { code: splitCode, stdout: '{"pane":"viewer"}' };
      },
    });
    handlers.get("session_start")({}, { mode });
  } finally {
    if (previous === undefined) delete process.env.HC_TERMINAL_ID;
    else process.env.HC_TERMINAL_ID = previous;
  }
  return {
    plugin, calls, disposed: () => disposed, shutdown: handlers.get("session_shutdown"),
    open: (args = launch) => plugin.open({ env: { HC_TERMINAL_ID: terminal } }, args),
  };
}

test("opens the selected inspector beside the exact local parent with both controls disabled", async () => {
  const { calls, open, shutdown, disposed } = setup();
  assert.equal((await open()).isError, false);
  const [action, command, input] = calls[1];
  assert.deepEqual([action, command], ["do", "pane.split"]);
  assert.deepEqual(JSON.parse(input), {
    pane: "source-pane", direction: "right",
    argv: ["/node", "/inspector.mjs", "--run-id", "sample-run", "--allow-steer", "false", "--allow-stop", "false", "--index", "1"],
  });
  assert.equal(launch.argv[4], "true");
  shutdown();
  assert.equal(disposed(), true);
});

test("fails closed on an unsupported inspector launch or an unmapped terminal", async () => {
  const { calls, open } = setup({ terminal: "missing" });
  assert.equal((await open({ ...launch, argv: launch.argv.slice(0, 5) })).isError, true);
  assert.equal(calls.length, 0);
  assert.equal((await open()).isError, true);
  assert.deepEqual(calls, [["ls"]]);
});

test("reports a split failure and does not retry in another pane", async () => {
  const { calls, open } = setup({ splitCode: 1 });
  assert.equal((await open()).isError, true);
  assert.equal(calls.length, 2);
});

test("does not register for noninteractive or non-Core sessions", () => {
  assert.equal(setup({ mode: "rpc" }).plugin, undefined);
  assert.equal(setup({ terminal: "" }).plugin, undefined);
});
