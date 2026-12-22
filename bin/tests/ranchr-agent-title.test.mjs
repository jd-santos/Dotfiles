import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../../herdr/.config/herdr-app/mods/ranchr/main.js", import.meta.url), "utf8");
function element(kind = "div", path = null) {
  const state = { kind, path, children: [], props: {} };
  const proxy = new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "child") return (child) => { state.children.push(child); return proxy; };
      if (key === "when") return (condition, fn) => condition ? fn(proxy) : proxy;
      if (key === "children") return (children) => { state.children.push(...children); return proxy; };
      return (...args) => { state.props[key] = args; return proxy; };
    },
  });
  return proxy;
}
const commands = [];
const { agentTitle, Ranchr } = vm.runInNewContext(
  `${source.replace(/^import .*;\n/gm, "").replace("export default class Ranchr", "class Ranchr")}\n({ agentTitle, Ranchr });`,
  { View: class {}, div: () => element(), h_flex: () => element("row"), v_flex: () => element("column"),
    svg: (path) => element("svg", path), image: (path) => element("image", path),
    Button: { new: (id) => element("button").id(id) },
    run: (name, args) => commands.push([name, { ...args }]) },
);
const a = { address: "t42", app: "pi", program: { key: "pi", name: "Pi", icon: "icons/pi.svg", tint: true }, title: "Pi - Dotfiles - Main", tab_name: "Main", space_name: "Example", status: "working" };
const label = (title, expiresAt) => ({ labels: { "pi.title": JSON.stringify({ title, expiresAt }) } });

test("Pi cards prefer the generated short title, never the terminal title", () => {
  assert.equal(agentTitle(a, label("Wire summary titles")), "Wire summary titles");
  assert.equal(agentTitle({ ...a, app: null }, label("Manual summary")), "Manual summary");
  assert.equal(agentTitle(a, label(" a ".repeat(90))).length, 80);
});

test("previously published titles still show after their old expiry", () => {
  assert.equal(agentTitle(a, label("Old", 1)), "Old");
});

test("missing, invalid and empty title labels show a placeholder", () => {
  for (const term of [undefined, {}, { labels: { "pi.title": "broken" } }, label(""), label("  "), label(42)]) {
    assert.equal(agentTitle(a, term), "Awaiting summary");
  }
});

test("other agents retain their own session titles and fallback names", () => {
  const claude = { ...a, app: "claude-code", program: { key: "claude", name: "Claude Code" }, title: "✦ Fix login" };
  assert.equal(agentTitle(claude, label("Stale Pi summary")), "Fix login");
  assert.equal(agentTitle({ ...claude, title: "", tab_name: "2" }, {}), "Claude Code");
  assert.equal(agentTitle({ ...claude, title: "" }, {}), "Main");
});

test("Antigravity cards prefer antigravity.title, ignore stale Pi titles, and show a placeholder", () => {
  const agy = { ...a, app: "antigravity", program: { key: "antigravity", name: "Antigravity" }, title: "" };
  const agyLabel = (title) => ({ labels: { "antigravity.title": JSON.stringify({ title }) } });
  assert.equal(agentTitle(agy, agyLabel("Wire Antigravity summaries")), "Wire Antigravity summaries");
  assert.equal(agentTitle({ ...agy, app: null, program: { key: "agy", name: "Antigravity" } }, agyLabel("Resume work")), "Resume work");
  assert.equal(agentTitle(agy, label("Stale Pi summary")), "Awaiting summary");
  assert.equal(agentTitle(a, agyLabel("Stale Antigravity summary")), "Awaiting summary");
  for (const term of [undefined, {}, { labels: { "antigravity.title": "broken" } }, agyLabel(""), agyLabel("  ")]) {
    assert.equal(agentTitle(agy, term), "Awaiting summary");
  }
});

test("Board cards keep the space and controls visible while activity is hover-only", () => {
  const mod = new Ranchr();
  mod.width = 320;
  mod.laneFor = () => ({ id: "running", auto: ["working"], tone: "working" });
  mod.card = (_theme, options) => options;
  const term = { ...label("Wire summary titles"), turn: 7, report: { msg: "Checking the layout" } };
  const card = mod.agentCard({}, { ...a, tab_name: "3" }, new Map([[a.address, term]]), new Map([[a.address, 2]]));
  assert.equal(card.head.length, 1);
  const [title] = card.head;
  assert.equal(title.children[0], "Wire summary titles");
  assert.deepEqual(title.props.text_size, [12]);
  assert.deepEqual(title.props.font_weight, [400]);
  const details = "Wire summary titles\nChecking the layout\nExample\n2 helpers";
  assert.deepEqual(title.props.tooltip, [details]);
  assert.deepEqual(title.props.accessibility_label, [details]);
  assert.equal(card.lines.length, 0);
  assert.equal(card.foot[0].children[0].path, "icons/pi.svg");
  assert.match(card.foot[1].children[0].path, /spinner\.svg$/);
  assert.equal(card.foot[3].children[0], "Example");
});

test("sidebar cards give the title its own row and the pin does not open the agent", () => {
  const mod = new Ranchr();
  mod.laneFor = () => ({ id: "running", auto: ["working"] });
  mod.card = (_theme, options) => options;
  const term = { ...label("Wire summary titles"), turn: 7, report: { msg: "Checking the layout" } };
  const nested = mod.agentCard({}, { ...a, pinned: true }, new Map([[a.address, term]]), new Map(), { nested: true });
  assert.equal(nested.compact, true);
  assert.equal(nested.lines.length, 0);
  assert.equal(nested.head.length, 1);
  assert.equal(nested.foot.length, 3);
  const [title] = nested.head;
  const [logo, mark, pin] = nested.foot;
  assert.equal(logo.children[0].path, "icons/pi.svg");
  assert.deepEqual(title.props.tooltip, ["Wire summary titles\nChecking the layout"]);
  assert.match(mark.children[0].path, /spinner\.svg$/);
  assert.deepEqual(pin.props.selected, [true]);
  assert.deepEqual(pin.props.accessibility_label, ["Unpin agent"]);
  let stopped = false;
  pin.props.on_click[0]({}, { stop_propagation: () => { stopped = true; } });
  assert.ok(stopped);
  assert.deepEqual(commands.splice(0), [["terminal.pin", { terminal: a.address, pinned: false }]]);
});

test("an agent without an icon keeps its title visible", () => {
  const mod = new Ranchr();
  mod.width = 320;
  mod.laneFor = () => ({ id: "running", auto: ["working"] });
  mod.callMark = () => null;
  mod.card = (_theme, options) => options;
  const card = mod.agentCard({}, { ...a, program: { key: "pi", name: "Pi" } }, new Map([[a.address, label("Fix layout")]]), new Map());
  assert.equal(card.head[0].children[0], "Fix layout");
});

test("the card presents the complete title at narrow widths", () => {
  const mod = new Ranchr();
  mod.width = 160;
  mod.laneFor = () => ({ id: "running", auto: ["working"] });
  mod.card = (_theme, options) => options;
  const title = "Check whether the long project summary stays readable at the narrowest width";
  const card = mod.agentCard({}, a, new Map([[a.address, label(title)]]), new Map(), { nested: true });
  assert.equal(card.head.length, 1);
  assert.equal(card.head[0].children[0], title);
  assert.equal(card.head[0].props.max_h, undefined);
  assert.equal(card.head[0].props.truncate, undefined);
});

test("settled cards omit activity and helpers even on hover", () => {
  const mod = new Ranchr();
  mod.card = (_theme, options) => options;
  const term = { ...label("Fix layout"), report: { msg: "Checking the layout" } };
  const card = mod.agentCard({}, a, new Map([[a.address, term]]), new Map([[a.address, 1]]), {
    lane: { id: "done", auto: [], icon: "done" },
  });
  assert.deepEqual(card.head[0].props.tooltip, ["Fix layout\nExample"]);
});

test("the Running strip shows the same hover details and skips duplicate or invalid reports", () => {
  const mod = new Ranchr();
  const lane = { id: "running", auto: ["working"] };
  const row = (msg) => mod.agentRow({}, a, { ...label("Fix layout"), report: { msg } }, 1, lane, () => {});
  assert.equal(row("Checking the layout").children[0].children[0], "Fix layout");
  assert.deepEqual(row("Checking the layout").children[0].props.tooltip, ["Fix layout\nChecking the layout\nExample\n1 helper"]);
  for (const msg of [" Fix layout ", " ", 42, undefined]) {
    assert.deepEqual(row(msg).children[0].props.tooltip, ["Fix layout\nExample\n1 helper"]);
  }
});

test("all full and compact views use the shared title selector", () => {
  assert.equal((source.match(/agentTitle\(a, /g) ?? []).length, 3); // Definition and two call sites.
  assert.equal((source.match(/clean\(a\.title\)/g) ?? []).length, 1); // Non-Pi fallback only.
});
