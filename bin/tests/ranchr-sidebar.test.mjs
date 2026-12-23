import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../../herdr/.config/herdr-app/mods/ranchr/main.js", import.meta.url), "utf8");
function element() {
  const state = { nodes: [], props: {} };
  const proxy = new Proxy(state, { get(target, key) {
    if (key in target) return target[key];
    if (key === "child") return (child) => { state.nodes.push(child); return proxy; };
    if (key === "children") return (children) => { state.nodes.push(...children); return proxy; };
    if (key === "when") return (condition, fn) => condition ? fn(proxy) : proxy;
    return (...args) => {
      if (key === "on_mouse_down" || key === "on_mouse_up") (state.props[key] ??= {})[args[0]] = args[1];
      else state.props[key] = args;
      return proxy;
    };
  } });
  return proxy;
}

function setup({ spaces = [], machines = [], agents = [], terminals = [], panes = [], knownAgents = async () => [], sharedState = new Map(), width = 300, board = false } = {}) {
  const called = [];
  const overlays = [];
  const closed = [];
  let order;
  let notified = 0;
  const Ranchr = vm.runInNewContext(
    `${source.replace(/^import .*;\n/gm, "").replace("export default class Ranchr", "class Ranchr")}\nRanchr;`,
    { Error, View: class {}, div: element, h_flex: element, v_flex: element, svg: element, image: element,
      Button: { new: (id) => element().id(id) }, Checkbox: { new: (id) => element().id(id) },
      Popover: { new: (id) => element().id(id) },
      spaces: () => spaces, machines: () => machines, agents: () => agents, terminals: () => terminals,
      panes: () => panes, knownAgents, checking: () => false, props: () => ({ overlay: "popup" }),
      closeOverlay: (id) => closed.push(id),
      theme: () => ({}),
      layout: () => ({ children: [{ id: "sidebar", size: { px: width } }, { id: "center", active: board ? "board" : "main" }] }),
      shared: (key) => sharedState.get(key), setShared: (key, value) => sharedState.set(key, value), setAgentOrder: (next) => { order = Array.from(next); },
      run: (name, args) => called.push([name, { ...args }]),
      openOverlay: (spec) => overlays.push(JSON.parse(JSON.stringify(spec))) },
  );
  const mod = new Ranchr();
  mod.folded = new Set();
  mod.spaceFocus = new Map();
  mod.syncSpaceFocus({ focus_handle: () => ({ release() {} }) });
  const running = { auto: ["working"] }, blocked = { auto: ["blocked"] }, review = { auto: ["finished"] }, parked = { auto: [] };
  mod.config = { lanes: [blocked, review, parked, running] };
  mod.laneFor = (a, term) => term?.parked ? parked : a.status === "blocked" ? blocked : a.status === "done" ? review : running;
  mod.agentCard = (_t, a, _byAddress, _kids, opts) => element().id(`card-${a.address}`).on_click(opts.onClick);
  const click = (node) => {
    assert.notEqual(node.props.disabled?.[0], true);
    let stopped = false;
    node.props.on_click[0]({}, { notify: () => { notified++; }, stop_propagation: () => { stopped = true; } });
    return stopped;
  };
  const eventContext = { notify: () => { notified++; }, stop_propagation() {} };
  const mouse = (node, event, button = "left") => {
    const handlers = node.props[`on_${event}`];
    if (event.endsWith("_move")) handlers[0]({ pressed_button: button }, eventContext);
    else handlers[button]({ button }, eventContext);
  };
  const key = (node, keystroke) => node.props.on_key_down[0]({ keystroke }, eventContext);
  return { mod, called, overlays, closed, click, mouse, key, eventContext, order: () => order, notified: () => notified };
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

const hosts = [{ name: null, layout: "ready" }, { name: "remote", layout: "ready" }];

const launchableRemote = { ...remote, tabs: [{ id: "remote/old" }, { id: "remote/current", active: true }] };
const launchPanes = [{ pane: "local-pane", tab: "local-tab", focused: true },
  { pane: "remote/first", tab: "remote/old" }, { pane: "remote/target", tab: "remote/current" }];

function initLauncher(mod, target) {
  let discovery;
  mod.initLauncher(target, { focus_handle: () => ({ focus() {} }), spawn: (fn) => { discovery = fn({ notify() {} }); } });
  return discovery;
}

test("the row plus appears on hover, is keyboard reachable, and opens for the clicked space", () => {
  const { mod, click, overlays, called, eventContext } = setup({ spaces: [local, launchableRemote], machines: hosts, panes: launchPanes });
  const tree = () => mod.renderSidebar({ muted: "#888888" });
  const add = () => find(tree(), "add-remote/s1");
  assert.equal(add().props.text_color[0], "#00000000");
  assert.equal(add().props.tab_stop[0], true);
  const row = find(tree(), "space-row-remote/s1");
  row.props.on_hover[0](true, eventContext);
  assert.equal(add().props.text_color[0], "#888888");
  assert.equal(click(add()), true);
  row.props.on_hover[0](false, eventContext);
  assert.equal(add().props.text_color[0], "#00000000");
  assert.deepEqual(called, []);
  assert.deepEqual(overlays[0].props.launcher, { space: remote.id, machine: remote.machine, pane: "remote/target" });
});

test("the launcher discovers installed agents on the target machine and passes argv to an explicit split", async () => {
  const requests = [];
  const argv = ["pi", "--profile", "two words"];
  const { mod, click, called, closed } = setup({ spaces: [local, launchableRemote], machines: hosts, panes: launchPanes, board: true,
    knownAgents: async ({ on }) => {
      requests.push(on);
      return [{ key: "pi", name: "Pi", installed: true, run: argv }, { key: "other", name: "Other", installed: false }];
    } });
  const discovery = initLauncher(mod, { space: remote.id, machine: remote.machine, pane: "remote/target" });
  const tree = () => mod.renderLauncher({});
  assert.ok(texts(tree()).includes("Checking for installed agents…"));
  await discovery;
  assert.deepEqual(requests, ["remote"]);
  assert.equal(find(tree(), "launch-agent-other"), undefined);
  click(find(tree(), "launch-place-down"));
  assert.deepEqual(called, [], "choosing a placement does not launch anything");
  click(find(tree(), "launch-agent-pi"));
  assert.deepEqual(closed, ["popup"]);
  assert.deepEqual(called, [["layout.select", { stack: "center", child: "main" }],
    ["pane.split", { pane: "remote/target", direction: "down", argv }]]);
});

test("a failed agent check leaves a shell tab available and a stale target never falls back", async () => {
  const spaces = [local, launchableRemote];
  const panes = launchPanes.slice();
  const { mod, click, called, eventContext } = setup({ spaces, machines: hosts, panes,
    knownAgents: async () => { throw new Error("unavailable"); } });
  await initLauncher(mod, { space: remote.id, machine: remote.machine, pane: "remote/target" });
  const tree = () => mod.renderLauncher({});
  assert.ok(texts(tree()).includes("Couldn't check for installed agents."));
  click(find(tree(), "launch-place-right"));
  const oldChoice = find(tree(), "launch-shell");
  panes.pop();
  oldChoice.props.on_click[0]({}, eventContext);
  assert.deepEqual(called, []);
  assert.ok(texts(tree()).some((text) => text.startsWith("That pane is gone.")));
  click(find(tree(), "launch-place-tab"));
  click(find(tree(), "launch-shell"));
  assert.deepEqual(called, [["tab.new", { space: remote.id }]]);
  const oldTabChoice = find(tree(), "launch-shell");
  spaces.pop();
  oldTabChoice.props.on_click[0]({}, eventContext);
  assert.equal(called.length, 1);
});

test("new spaces render before focus is synchronized and stale handles are released", () => {
  const spaces = [local];
  const { mod, key, called } = setup({ spaces, machines: hosts });
  const localHandle = mod.spaceFocus.get(local.id);
  spaces.push(remote);
  const render = () => mod.renderSidebar({}, { focus_handle: () => assert.fail("focus allocated during render") });
  assert.ok(find(render(), "sp-remote/s1"));
  assert.equal(find(render(), "sp-remote/s1").props.track_focus, undefined);
  let released = 0;
  const handle = { release: () => { released++; } };
  const cx = { focus_handle: () => handle };
  assert.equal(mod.syncSpaceFocus(cx), true);
  assert.equal(mod.spaceFocus.get(local.id), localHandle);
  const row = find(render(), "sp-remote/s1");
  assert.deepEqual(row.props.track_focus, [handle]);
  key(row, "enter");
  assert.deepEqual(called, [["space.select", { id: remote.id }]]);
  assert.equal(mod.syncSpaceFocus(cx), false);
  spaces.pop();
  assert.equal(mod.syncSpaceFocus(cx), true);
  assert.equal(released, 1);
});

test("a sidebar render error can be copied and does not stick after recovery", () => {
  const { mod } = setup({ spaces: [local], machines: hosts });
  const renderSidebar = mod.renderSidebar.bind(mod);
  mod.renderSidebar = () => { throw new Error("Example render failure"); };
  const fallback = mod.render();
  assert.ok(texts(fallback).includes("Example render failure"));
  let copied;
  find(fallback, "copy-sidebar-error").props.on_click[0]({}, { write_to_clipboard: (text) => { copied = text; } });
  assert.match(copied, /Error: Example render failure\n\s+at /);
  mod.renderSidebar = renderSidebar;
  assert.ok(find(mod.render(), "sp-s1"));
});

test("each space is listed once, and its chevron opens agents without selecting the space", () => {
  const spaces = [{ ...local }, { ...remote }];
  const { mod, click, key, called, order } = setup({ spaces, machines: hosts, agents: [
    agent(remote, "remote/t1", { status: "blocked" }),
    agent(local, "t1", { status: "blocked" }),
    agent(local, "t2", { pinned: true }),
  ] });
  const render = () => mod.renderSidebar({});
  let node = render();
  assert.equal(find(node, "card-t1"), undefined, "even the active space starts folded");
  assert.equal(find(node, "card-remote/t1"), undefined);
  assert.equal(texts(node).filter((s) => s === "Project").length, 2);
  assert.equal(click(find(node, "fold-s1")), true);
  assert.equal(click(find(render(), "fold-remote/s1")), true);
  node = render();
  assert.deepEqual(called, []);
  assert.ok(find(node, "card-t1"));
  assert.ok(find(node, "card-remote/t1"));
  assert.deepEqual(order(), ["t2", "t1", "remote/t1"]);
  spaces[0].active = false;
  spaces[1].active = true;
  node = render();
  assert.ok(find(node, "card-t1"), "switching focus leaves the previous space expanded");
  assert.ok(find(node, "card-remote/t1"));
  click(find(node, "fold-remote/s1"));
  node = render();
  assert.ok(find(node, "card-t1"));
  assert.equal(find(node, "card-remote/t1"), undefined, "the active space can stay folded");
  assert.deepEqual(order(), ["t2", "t1", "remote/t1"]);
  assert.deepEqual(called, []);
  const title = find(node, "sp-remote/s1");
  assert.deepEqual(title.props.tab_stop, [true]);
  assert.deepEqual(title.props.accessibility_label, ["Open space Project, remote, 1 need you"]);
  click(title);
  key(title, "enter");
  assert.deepEqual(called, [["space.select", { id: "remote/s1" }], ["space.select", { id: "remote/s1" }]]);
  assert.equal(find(render(), "card-remote/t1"), undefined);
});

test("bulk folds persist, leave the selected pane alone, and apply only to selected machines", () => {
  const empty = { ...local, id: "s2", active: false };
  const sharedState = new Map();
  const options = { spaces: [local, empty, remote], machines: hosts, sharedState, agents: [
    agent(local, "t1", { focused: true, status: "blocked" }),
    agent(local, "t2", { status: "done" }),
    agent(local, "t3", { status: "done" }),
    agent(local, "t4", { status: "blocked" }),
    agent(remote, "remote/t1"),
  ], terminals: [{ address: "t3", parked: true }, { address: "t4", parked: true }] };
  const { mod, click, called } = setup(options);
  const render = () => mod.renderSidebar({});
  assert.equal(find(render(), "fold-s2"), undefined);
  assert.equal(click(find(render(), "expand-all")), true);
  assert.ok(find(render(), "card-t1"));
  assert.ok(find(render(), "card-remote/t1"));
  assert.deepEqual(find(render(), "expand-all").props.disabled, [true]);
  mod.selectedMachines = new Set([null]);
  assert.equal(click(find(render(), "collapse-all")), true);
  const restarted = setup(options);
  const node = restarted.mod.renderSidebar({});
  assert.equal(find(node, "card-t1"), undefined);
  assert.ok(find(node, "card-remote/t1"));
  assert.deepEqual(restarted.order(), ["remote/t1", "t1", "t2", "t4", "t3"]);
  assert.equal(find(node, "sp-s1").props.tooltip[0], "Project: 1 need you, 1 new review");
  assert.ok(texts(find(node, "sp-s1")).includes("!"));
  assert.deepEqual(called, []);
});

test("navigation lists visible agents, then folded agents, then filtered agents", () => {
  const folded = { ...remote, id: "remote/s2" };
  const { mod, order } = setup({ spaces: [local, remote, folded], machines: hosts,
    agents: [agent(local, "t1"), agent(folded, "remote/t2"), agent(remote, "remote/t1")],
    sharedState: new Map([["ranchr.space-folds", { [remote.id]: true }]]) });
  mod.selectedMachines = new Set(["remote"]);
  const node = mod.renderSidebar({});
  assert.ok(find(node, "card-remote/t1"));
  assert.equal(find(node, "card-remote/t2"), undefined);
  assert.equal(find(node, "sp-s1"), undefined);
  assert.deepEqual(order(), ["remote/t1", "remote/t2", "t1"]);
});

test("pinned-only filters cards but preserves space rows, attention, and navigation", () => {
  const quiet = { ...local, id: "s2", active: false };
  const { mod, click, order } = setup({ spaces: [local, quiet], machines: [hosts[0]],
    sharedState: new Map([["ranchr.space-folds", { [local.id]: true }]]),
    agents: [agent(local, "t1", { status: "blocked" }), agent(local, "t2", { pinned: true }), agent(quiet, "t3")] });
  const render = () => mod.renderSidebar({ selected: "selected" });
  assert.equal(find(render(), "pinned-only").props.bg, undefined);
  click(find(render(), "pinned-only"));
  const node = render();
  assert.deepEqual(find(node, "pinned-only").props.selected, [true]);
  assert.deepEqual(find(node, "pinned-only").props.bg, ["selected"]);
  assert.ok(find(node, "card-t2"));
  assert.equal(find(node, "card-t1"), undefined);
  assert.ok(find(node, "sp-s2"));
  assert.equal(find(node, "fold-s2"), undefined);
  assert.ok(texts(find(node, "sp-s1")).includes("!"));
  assert.deepEqual(order(), ["t2", "t1", "t3"]);
  click(find(node, "pinned-only"));
  assert.ok(find(render(), "card-t1"));
});

test("pinned-only shows an empty message and can always be turned off", () => {
  const { mod, click } = setup({ spaces: [local], machines: [hosts[0]], agents: [agent(local, "t1")] });
  const render = () => mod.renderSidebar({});
  click(find(render(), "pinned-only"));
  assert.ok(texts(render()).includes("No pinned agents on shown machines."));
  click(find(render(), "pinned-only"));
  click(find(render(), "fold-s1"));
  assert.ok(find(render(), "card-t1"));
});

test("the tight toolbar gives the controls priority over its title", () => {
  const render = (width) => setup({ width, spaces: [local], machines: [hosts[0]] }).mod.renderSidebar({});
  const compact = render(160);
  assert.equal(find(compact, "spaces-heading"), undefined);
  for (const id of ["machine-filter-trigger", "expand-all", "collapse-all", "pinned-only", "machine-null-new"]) {
    assert.ok(find(compact, id), id);
  }
  assert.ok(find(render(220), "spaces-heading"));
  for (const node of [compact, render(300)]) {
    const dropdown = find(node, "machine-filter-trigger");
    assert.equal(dropdown.props.bg, undefined);
    assert.ok(find(dropdown, "machine-caret"));
  }
  const folds = find(compact, "bulk-folds");
  assert.deepEqual(folds.nodes.map((button) => button.props.id[0]), ["expand-all", "collapse-all"]);
  const toolbar = compact.nodes.find((node) => node.nodes.includes(folds));
  assert.equal(toolbar.nodes.at(-2), find(compact, "pinned-only"));
  assert.equal(toolbar.nodes.at(-1), folds);
  assert.equal(folds.nodes[0].nodes[0].props.size[0], 11);
  assert.equal(find(compact, "pinned-only").nodes[0].props.size[0], 14);
});

test("agent clicks return from the board to the focused pane, even in another space", () => {
  const { mod, click, called } = setup({ spaces: [local, remote], machines: hosts, board: true,
    agents: [agent(remote, "remote/t1", { pane: "remote/p1" })] });
  click(find(mod.renderSidebar({}), "fold-remote/s1"));
  assert.deepEqual(called, [], "disclosure does not leave the board or focus an agent");
  click(find(mod.renderSidebar({}), "card-remote/t1"));
  assert.deepEqual(called, [
    ["layout.select", { stack: "center", child: "main" }], ["pane.focus", { pane: "remote/p1" }],
  ]);
});

test("the compact rail can reopen the full sidebar", () => {
  const { mod, click, called } = setup({ width: 76, sharedState: new Map([["sidebar.width", 220]]) });
  const node = mod.renderSidebar({});
  assert.equal(find(node, "machine-filter"), undefined);
  click(find(node, "open-sidebar"));
  assert.deepEqual(called, [["layout.resize", { id: "sidebar", px: 220 }]]);
});

test("space rows share a left edge, and only the active space has a resting highlight", () => {
  const { mod, click } = setup({ spaces: [local, remote], machines: hosts, agents: [agent(remote, "remote/t1")] });
  const theme = { selected: "#3e2c35", surface: "#252321" };
  let node = mod.renderSidebar(theme);
  const active = find(node, "space-row-s1");
  const folded = find(node, "space-row-remote/s1");
  assert.deepEqual(active.props.bg, [theme.selected]);
  assert.equal(folded.props.bg, undefined);
  assert.deepEqual(folded.props.mt, [4]);
  assert.deepEqual(active.nodes[0].props.id, ["sp-s1"]);
  assert.deepEqual(folded.nodes.map((child) => child.props.id[0]), ["sp-remote/s1", "add-remote/s1", "fold-remote/s1"]);
  assert.equal(find(node, "space-agents-remote/s1"), undefined);
  click(find(node, "fold-remote/s1"));
  node = mod.renderSidebar(theme);
  const children = find(node, "space-agents-remote/s1");
  assert.equal(children.props.border_l, undefined);
  assert.deepEqual(children.props.pl, [16]);
  assert.ok(find(children, "card-remote/t1"));
});

test("machine rules appear only between visible groups", () => {
  const { mod } = setup({ spaces: [local, remote], machines: hosts });
  const theme = { accent: "#ffb0db" };
  const node = mod.renderSidebar(theme);
  const tree = find(node, "ranchr-space-tree");
  assert.deepEqual(tree.nodes.map((child) => child.props.id[0]), [
    "machine-null", "space-row-s1", 'machine-divider-"remote"', 'machine-"remote"', "space-row-remote/s1",
  ]);
  assert.deepEqual(find(node, 'machine-divider-"remote"').props.bg, ["#ffb0db40"]);
  mod.selectedMachines = new Set(["remote"]);
  assert.equal(find(mod.renderSidebar(theme), 'machine-divider-"remote"'), undefined);
});

test("Spaces groups all machines by default, with non-collapsible headings and per-host actions", () => {
  const { mod, click, called } = setup({ spaces: [local, remote], machines: [
    { name: null, layout: "ready" }, { name: "remote", layout: "ready" },
    { name: "offline", layout: "unavailable" }, { name: "loading", layout: "loading" },
    { name: "empty", layout: "ready" },
  ] });
  const render = () => mod.renderSidebar({});
  let node = render();
  assert.ok(find(node, "sp-remote/s1"));
  assert.ok(texts(find(node, "machine-null")).includes("This machine"));
  assert.ok(texts(node).includes("Spaces unavailable"));
  assert.ok(texts(node).includes("Loading spaces…"));
  assert.ok(texts(node).includes("No spaces yet."));
  assert.equal(find(node, 'machine-"offline"-new'), undefined);
  assert.equal(find(node, 'machine-"loading"-new'), undefined);
  click(find(node, "machine-null-new"));
  click(find(node, 'machine-"remote"-new'));
  click(find(node, "sp-remote/s1"));
  assert.deepEqual(called, [
    ["space.new", { machine: "" }], ["space.new", { machine: "remote" }],
    ["space.select", { id: "remote/s1" }],
  ]);
  assert.equal(find(node, 'machine-"remote"').props.on_click, undefined);
});

test("Dragging a space moves it within its machine and Agents follows the resulting model order", () => {
  const second = { ...remote, id: "remote/s2" };
  const spaces = [local, remote, second];
  const { mod, mouse, called, order } = setup({ spaces, machines: [
    { name: null, layout: "ready" }, { name: "remote", layout: "ready" },
  ], agents: [agent(remote, "remote/t1"), agent(second, "remote/t2")] });
  mod.selectedMachines = new Set(["remote"]);
  let node = mod.renderSidebar({});
  mouse(find(node, "sp-remote/s1"), "mouse_down");
  mouse(find(node, "sp-remote/s2"), "mouse_move");
  node = mod.renderSidebar({});
  assert.ok(find(node, "sp-remote/s2").nodes.some((child) => child.props?.bottom));
  mouse(find(node, "sp-remote/s2"), "mouse_up");
  assert.deepEqual(called, [["space.move", { id: "remote/s1", index: 3 }]]);
  spaces.splice(1, 2, second, remote); // The app publishes the new order after the move.
  mod.renderSidebar({});
  assert.deepEqual(order(), ["remote/t2", "remote/t1"]);
  mod.selectedMachines = null;
  node = mod.renderSidebar({});
  mouse(find(node, "sp-remote/s1"), "mouse_down");
  mouse(find(node, "sp-s1"), "mouse_move");
  mouse(find(node, "sp-s1"), "mouse_up");
  assert.equal(called.length, 1, "cross-machine drops do not move or select a space");
  mouse(find(node, "sp-remote/s1"), "mouse_down");
  mouse(node, "window_mouse_move", "none");
  mouse(find(node, "sp-remote/s2"), "mouse_up");
  assert.equal(called.length, 1, "a release outside the window does not leave a pending drag");
  mouse(find(node, "sp-remote/s1"), "mouse_down");
  mouse(find(node, "sp-remote/s2"), "mouse_up");
  assert.deepEqual(called, [
    ["space.move", { id: "remote/s1", index: 3 }],
    ["space.move", { id: "remote/s1", index: 2 }],
  ]);
});

test("right-click and Shift+F10 open the native menu for the targeted space without selecting it", () => {
  const { mod, mouse, key, called, overlays } = setup({ spaces: [local, remote], machines: hosts });
  const title = find(mod.renderSidebar({}), "sp-remote/s1");
  mouse(title, "mouse_down", "right");
  key(title, "shift-f10");
  const menu = { mod: "menu", kind: "popup", width: 200, height: 260,
    props: { tab: "space", target: { id: "remote/s1" } } };
  assert.deepEqual(overlays, [menu, menu]);
  assert.deepEqual(called, []);
});

test("Machine filter warns about login, even before the remote layout is listed", () => {
  const { mod } = setup({ spaces: [local], machines: [
    { name: null, layout: "ready" }, { name: "waiting", layout: "loading" },
    { name: "offline", layout: "unavailable" },
  ] });
  mod.machineStates = new Map([["remote", "needs_login"]]);
  const node = mod.renderSidebar({});
  assert.ok(texts(find(node, 'machine-option-"remote"')).includes("Needs login"));
  assert.ok(texts(find(node, 'machine-option-"waiting"')).includes("Loading…"));
  assert.ok(texts(find(node, 'machine-option-"offline"')).includes("Unavailable"));
  assert.deepEqual(texts(find(node, "machine-option-null")), ["✓", "This machine"]);
});

test("a machine that needs login gets a compact, keyboard-accessible action instead of New space", () => {
  const name = "remote with a long name";
  const id = `machine-${JSON.stringify(name)}`;
  const { mod, click, called } = setup({ width: 160, board: true,
    spaces: [{ ...remote, machine: name, active: true }, { ...local, active: false }],
    machines: [{ name: null, layout: "ready" }, { name, layout: "ready" }] });
  mod.machineStates = new Map([[name, "needs_login"]]);
  const render = () => mod.renderSidebar({ blocked: "warning" });
  const grouped = render();
  assert.ok(find(find(grouped, id), `${id}-login`));
  assert.equal(find(grouped, `${id}-new`), undefined);
  assert.equal(texts(grouped).includes("Needs login"), false, "status text stays in the picker");
  mod.selectedMachines = new Set([name]);
  const single = render();
  assert.equal(find(single, id), undefined);
  const button = find(single, `${id}-login`);
  assert.deepEqual(button.props.accessibility_label, [`Log in to ${name}`]);
  assert.deepEqual(button.props.tooltip, [`Log in to ${name}`]);
  assert.deepEqual(button.props.tab_stop, [true]);
  assert.deepEqual(button.props.size, [24]);
  assert.deepEqual(called, [], "rendering never starts login");
  assert.equal(click(button), true);
  assert.deepEqual(called[0], ["layout.select", { stack: "center", child: "main" }]);
  const [command, { argv, ...options }] = called[1];
  assert.equal(command, "tab.new");
  assert.deepEqual(options, { space: local.id, name: "SSH login" });
  const [shell, flag, script, arg0, target] = argv;
  // Substitute a local stand-in for hc so no real login can run.
  const result = spawnSync(shell, [flag, `hc() { printf 'hc arg: <%s>\\n' "$@"; }; ${script.replace("exec hc", "hc")}`, arg0, target], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Reconnecting to remote with a long name over SSH\.\nComplete the SSH prompt/);
  assert.ok(result.stdout.endsWith("hc arg: <machine>\nhc arg: <login>\nhc arg: <-->\nhc arg: <remote with a long name>\n"));
  mod.machineStates.set(name, "connected");
  assert.equal(find(render(), `${id}-login`), undefined);
  assert.ok(find(render(), `${id}-new`));
});

test("login creates a local space if only remote spaces exist", () => {
  const { mod, click, called } = setup({ spaces: [remote], machines: hosts });
  mod.machineStates = new Map([["remote", "needs_login"]]);
  click(find(mod.renderSidebar({}), 'machine-"remote"-login'));
  const [command, { argv, ...options }] = called[0];
  assert.equal(command, "space.new");
  assert.deepEqual(options, { machine: "", tab: "SSH login" });
  assert.equal(argv.at(-1), "remote");
});

test("Machine filter supports none, individual checkboxes, and all; one host is ungrouped", () => {
  const { mod, click } = setup({ spaces: [local, remote], machines: [
    { name: null, layout: "ready" }, { name: "remote", layout: "ready" },
  ] });
  const render = () => mod.renderSidebar({});
  click(find(render(), "machine-none"));
  let node = render();
  assert.ok(texts(node).includes("No machines selected."));
  assert.equal(find(node, "sp-s1"), undefined);
  const change = (id, checked) => find(render(), id).props.on_change[0](checked, { notify() {} });
  change('machine-option-"remote"', true);
  node = render();
  assert.ok(find(node, "sp-remote/s1"));
  assert.equal(find(node, 'machine-"remote"'), undefined);
  assert.equal(find(node, "sp-s1"), undefined);
  assert.equal(find(node, 'machine-option-"remote"').props.checked[0], true);
  change("machine-option-null", true);
  assert.ok(find(render(), "machine-null"));
  assert.ok(find(render(), 'machine-"remote"'));
  change("machine-option-null", false);
  assert.equal(find(render(), "sp-s1"), undefined);
  click(find(render(), "machine-all"));
  assert.ok(find(render(), "sp-s1"));
  assert.deepEqual(find(render(), 'machine-option-"remote"').props.checked, [true]);
});
