import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../../herdr/.config/herdr-app/mods/ranchr/main.js", import.meta.url), "utf8");

function boardHelpers(exec = () => assert.fail("Unexpected command")) {
  return vm.runInNewContext(
    `${source.replace(/^import .*;\n/gm, "").replace("export default class Ranchr", "class Ranchr")}\n({ laneOf, setCall, DEFAULT_LANES });`,
    { View: class {}, exec },
  );
}

test("Ranchr restores existing terminal lane assignments until the next turn", () => {
  const { laneOf, DEFAULT_LANES } = boardHelpers();
  const agent = { status: "idle" };
  assert.equal(laneOf({ status: "working" }, {}, DEFAULT_LANES).id, "running");
  assert.equal(laneOf({ status: "blocked" }, {}, DEFAULT_LANES).id, "needs-you");
  const terminal = { turn: 6, labels: { "cardfile.lane": "done", "cardfile.turn": "6" } };
  assert.equal(laneOf(agent, terminal, DEFAULT_LANES).id, "done");
  assert.equal(laneOf(agent, { ...terminal, turn: 7 }, DEFAULT_LANES).id, "review");
  assert.equal(laneOf(agent, { turn: 7, labels: { "cardfile.lane": "parked" } }, DEFAULT_LANES).id, "parked");
});

test("Ranchr still writes and clears the original terminal labels", async () => {
  const calls = [];
  const { setCall } = boardHelpers(async (cmd, args) => {
    calls.push([cmd, ...args]);
    return { code: 0 };
  });
  await setCall("t3", "done", 6);
  await setCall("t3", null);
  assert.deepEqual(calls, [
    ["hc", "label", "t3", "cardfile.lane=done", "cardfile.turn=6"],
    ["hc", "label", "t3", "cardfile.lane=", "cardfile.turn="],
  ]);
});
