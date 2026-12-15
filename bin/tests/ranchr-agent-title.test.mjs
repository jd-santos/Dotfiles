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

test("the full title gets the entire header and the footer holds identity and controls", () => {
  const mod = new Ranchr();
  mod.width = 320;
  mod.laneFor = () => ({ id: "running", auto: ["working"], tone: "working" });
  mod.card = (_theme, options) => options;
  const term = { ...label("Wire summary titles"), turn: 7 };
  const card = mod.agentCard({}, a, new Map([[a.address, term]]), new Map([[a.address, 2]]));
  assert.equal(card.head.length, 1);
  assert.equal(card.head[0].children[0], "Wire summary titles");
  assert.equal(card.foot[0].children[0].path, "icons/pi.svg");
  assert.equal(card.foot[0].children[0].props.size[0], 14);
  assert.match(card.foot[1].children[0].path, /spinner\.svg$/);
  assert.equal(card.foot[3].children[0], "Example · Main · 2 helpers · turn 7");
  const nested = mod.agentCard({}, { ...a, pinned: true }, new Map([[a.address, term]]), new Map(), { nested: true });
  assert.equal(nested.foot[3].children[0], "Main · turn 7");
  assert.deepEqual(nested.foot[2].props.selected, [true]);
  assert.deepEqual(nested.foot[2].props.accessibility_label, ["Unpin agent"]);
  let stopped = false;
  nested.foot[2].props.on_click[0]({}, { stop_propagation: () => { stopped = true; } });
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
  assert.equal(card.head[0].children[0], title);
  assert.equal(card.head[0].props.max_h, undefined);
});

test("all full and compact views use the shared title selector", () => {
  assert.equal((source.match(/agentTitle\(a, /g) ?? []).length, 3); // Definition and two call sites.
  assert.equal((source.match(/clean\(a\.title\)/g) ?? []).length, 1); // Non-Pi fallback only.
});
