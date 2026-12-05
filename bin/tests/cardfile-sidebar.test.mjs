import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../../herdr/.config/herdr-app/mods/cardfile/main.js", import.meta.url), "utf8");
function element() {
  const state = { nodes: [], props: {} };
  const proxy = new Proxy(state, { get(target, key) {
    if (key in target) return target[key];
    if (key === "child") return (child) => { state.nodes.push(child); return proxy; };
    if (key === "children") return (children) => { state.nodes.push(...children); return proxy; };
    if (key === "when") return (condition, fn) => condition ? fn(proxy) : proxy;
    return (...args) => { state.props[key] = args; return proxy; };
  } });
  return proxy;
}

function setup({ scope = "all", spaces = [], machines = [], agents = [] } = {}) {
  const called = [];
  let order;
  let notified = 0;
  const CardFile = vm.runInNewContext(
    source.replace(/^import .*;\n/gm, "").replace("export default class CardFile", "class CardFile") + "\nCardFile;",
    { View: class {}, div: element, h_flex: element, v_flex: element, svg: element,
      Button: { new: (id) => element().id(id) }, Checkbox: { new: (id) => element().id(id) },
      Popover: { new: (id) => element().id(id) },
      spaces: () => spaces, machines: () => machines, agents: () => agents, terminals: () => [],
      shared: () => scope, setAgentOrder: (next) => { order = Array.from(next); },
      run: (name, args) => called.push([name, { ...args }]) },
  );
  const mod = new CardFile();
  mod.folded = new Set();
  const running = { auto: ["working"] }, blocked = { auto: ["blocked"] };
  mod.config = { lanes: [blocked, running] };
  mod.laneFor = (a) => a.status === "blocked" ? blocked : running;
  mod.agentCard = (_t, a) => element().id(`card-${a.address}`);
  mod.agentRow = (_t, a) => element().id(`row-${a.address}`);
  const click = (node) => {
    let stopped = false;
    node.props.on_click[0]({}, { notify: () => { notified++; }, stop_propagation: () => { stopped = true; } });
    return stopped;
  };
  const mouse = (node, event, button = "left") => {
    const args = node.props[`on_mouse_${event}`];
    args.at(-1)({ pressed_button: button }, { notify: () => { notified++; } });
  };
  return { mod, called, click, mouse, order: () => order, notified: () => notified };
}

function find(node, id) {
  if (node?.props?.id?.[0] === id) return node;
  const children = [...(node?.nodes ?? []), ...(node?.props?.trigger ?? []), ...(node?.props?.content ?? [])];
  for (const child of children) {
    const found = find(child, id);
    if (found) return found;
  }
}
const texts = (node) => typeof node === "string" ? [node] : (node?.nodes ?? []).flatMap(texts);
const local = { id: "s1", name: "Project", machine: null, active: true };
const remote = { id: "remote/s1", name: "Project", machine: "remote" };
const agent = (space, address, props = {}) => ({ space: space.id, space_name: space.name, address, status: "working", pinned: false, seq: 1, ...props });

test("All groups matching space names independently and keeps visible cards first in navigation", () => {
  const { mod, click, order } = setup({ spaces: [local, remote], agents: [
    agent(remote, "remote/t1", { status: "blocked" }), agent(local, "t1", { status: "blocked" }),
    agent(local, "t2", { pinned: true }),
  ] });
  const render = () => mod.renderAgents({});
  let node = render();
  assert.ok(texts(find(node, "sec-agent-space-s1")).includes("Project"));
  assert.ok(texts(find(node, "sec-agent-space-remote/s1")).includes("Project · remote"));
  assert.deepEqual(order(), ["t2", "t1", "remote/t1"]);
  click(find(node, "sec-agent-space-s1"));
  node = render();
  assert.equal(find(node, "card-t1"), undefined);
  assert.ok(find(node, "card-remote/t1"));
  assert.deepEqual(order(), ["remote/t1", "t2", "t1"]);
  click(find(node, "sec-agent-space-s1"));
  assert.ok(find(render(), "card-t1"));
});

test("This space still shows local cards and urgent agents elsewhere", () => {
  const { mod, order } = setup({ scope: "space", spaces: [local, remote], agents: [
    agent(local, "t1"), agent(remote, "remote/t1", { status: "blocked" }), agent(remote, "remote/t2"),
  ] });
  const node = mod.renderAgents({});
  assert.ok(find(node, "sec-elsewhere"));
  assert.ok(find(node, "card-t1"));
  assert.ok(find(node, "row-remote/t1"));
  assert.equal(find(node, "card-remote/t2"), undefined);
  assert.deepEqual(order(), ["remote/t1", "t1"]);
});

test("Spaces groups all machines by default, with independent collapse and per-host actions", () => {
  const { mod, click, mouse, called } = setup({ spaces: [local, remote], machines: [
    { name: null, layout: "ready" }, { name: "remote", layout: "ready" },
    { name: "offline", layout: "unavailable" }, { name: "loading", layout: "loading" },
    { name: "empty", layout: "ready" },
  ] });
  const render = () => mod.renderSpaces({});
  let node = render();
  assert.ok(find(node, "sp-remote/s1"));
  assert.ok(texts(find(node, "sec-machine-null")).includes("This machine"));
  assert.ok(texts(node).includes("Spaces unavailable"));
  assert.ok(texts(node).includes("Loading spaces…"));
  assert.ok(texts(node).includes("No spaces yet."));
  assert.equal(find(node, 'machine-"offline"-new'), undefined);
  assert.equal(find(node, 'machine-"loading"-new'), undefined);
  assert.ok(click(find(node, "machine-null-new")));
  assert.ok(click(find(node, 'machine-"remote"-new')));
  mouse(find(node, "sp-remote/s1"), "down");
  mouse(find(node, "sp-remote/s1"), "up");
  assert.deepEqual(called, [
    ["space.new", { machine: "" }], ["space.new", { machine: "remote" }],
    ["space.select", { id: "remote/s1" }],
  ]);
  click(find(node, 'sec-machine-"remote"'));
  node = render();
  assert.equal(find(node, "sp-remote/s1"), undefined);
  assert.ok(find(node, "sp-s1"));
  click(find(node, 'sec-machine-"remote"'));
  assert.ok(find(render(), "sp-remote/s1"));
});

test("Dragging a space moves it within its machine and Agents follows the resulting model order", () => {
  const second = { ...remote, id: "remote/s2" };
  const spaces = [local, remote, second];
  const { mod, mouse, called, order } = setup({ spaces, machines: [
    { name: null, layout: "ready" }, { name: "remote", layout: "ready" },
  ], agents: [agent(remote, "remote/t1"), agent(second, "remote/t2")] });
  mod.selectedMachines = new Set(["remote"]);
  let node = mod.renderSpaces({});
  mouse(find(node, "sp-remote/s1"), "down");
  mouse(find(node, "sp-remote/s2"), "move");
  node = mod.renderSpaces({});
  assert.ok(find(node, "sp-remote/s2").nodes.some((child) => child.props?.bottom));
  mouse(find(node, "sp-remote/s2"), "up");
  assert.deepEqual(called, [["space.move", { id: "remote/s1", index: 3 }]]);
  spaces.splice(1, 2, second, remote); // The app publishes the new order after the move.
  mod.renderAgents({});
  assert.deepEqual(order(), ["remote/t2", "remote/t1"]);
  mod.selectedMachines = null;
  node = mod.renderSpaces({});
  mouse(find(node, "sp-remote/s1"), "down");
  mouse(find(node, "sp-s1"), "move");
  mouse(find(node, "sp-s1"), "up");
  assert.equal(called.length, 1, "cross-machine drops do not move or select a space");
});

test("Machine filter warns about login, even before the remote layout is listed", () => {
  const { mod } = setup({ spaces: [local], machines: [
    { name: null, layout: "ready" }, { name: "waiting", layout: "loading" },
    { name: "offline", layout: "unavailable" },
  ] });
  mod.machineStates = new Map([["remote", "needs_login"]]);
  const node = mod.renderSpaces({});
  assert.ok(texts(find(node, 'machine-option-"remote"')).includes("Needs login"));
  assert.ok(texts(find(node, 'machine-option-"waiting"')).includes("Loading…"));
  assert.ok(texts(find(node, 'machine-option-"offline"')).includes("Unavailable"));
  assert.deepEqual(texts(find(node, "machine-option-null")), ["✓", "This machine"]);
});

test("Machine filter supports none, individual checkboxes, and all; one host is ungrouped", () => {
  const { mod, click } = setup({ spaces: [local, remote], machines: [
    { name: null, layout: "ready" }, { name: "remote", layout: "ready" },
  ] });
  const render = () => mod.renderSpaces({});
  click(find(render(), 'sec-machine-"remote"')); // A collapsed group must not hide a sole selection.
  click(find(render(), "machine-none"));
  let node = render();
  assert.ok(texts(node).includes("No machines selected."));
  assert.equal(find(node, "sp-s1"), undefined);
  const change = (id, checked) => find(render(), id).props.on_change[0](checked, { notify() {} });
  change('machine-option-"remote"', true);
  node = render();
  assert.ok(find(node, "sp-remote/s1"));
  assert.equal(find(node, 'sec-machine-"remote"'), undefined);
  assert.equal(find(node, "sp-s1"), undefined);
  assert.equal(find(node, 'machine-option-"remote"').props.checked[0], true);
  change("machine-option-null", true);
  assert.ok(find(render(), "sec-machine-null"));
  assert.ok(find(render(), 'sec-machine-"remote"'));
  change("machine-option-null", false);
  assert.equal(find(render(), "sp-s1"), undefined);
  click(find(render(), "machine-all"));
  assert.ok(find(render(), "sp-s1"));
  assert.deepEqual(find(render(), 'machine-option-"remote"').props.checked, [true]);
});
