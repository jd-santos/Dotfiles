import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../../herdr/.config/herdr-app/mods/ranchr-tabs/main.js", import.meta.url), "utf8");

function render(board = false, panel = null) {
  const elements = new Map();
  const calls = [];
  const storage = new Map();
  function element() {
    const state = { children: [] };
    const el = new Proxy(state, {
      get(_target, key) {
        if (key === "id") return (id) => { elements.set(id, state); state.id = id; return el; };
        if (key === "when") return (on, callback) => on ? callback(el) : el;
        if (key === "child") return (child) => { state.children.push(child); return el; };
        if (key === "children") return (children) => { state.children.push(...children); return el; };
        return (...args) => { state[key] = args[0]; return el; };
      },
    });
    state.el = el;
    return el;
  }
  const Tabs = vm.runInNewContext(`${source.replace(/^import .*;\n/gm, "").replace("export default class", "class")}\nRanchrTabs;`, {
    View: class {}, div: element, h_flex: element, svg: element,
    ScrollHandle: { new: () => ({ scroll_to_item() {} }) },
    localStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    theme: () => ({ input: "divider", surface: "actions", selected: "selected" }),
    panes: () => [],
    spaces: () => [{ id: "space", active: true, tabs: [] }],
    settings: () => ({ zoom: 1.2 }), window: () => ({}), shared: () => undefined,
    layout: () => ({ children: [
      { id: "center", active: board ? "board" : "main" },
      { id: "panel", hidden: !panel, children: [{ id: "panel-body", active: panel }] },
    ] }),
    run: (name, args) => calls.push([name, { ...args }]),
    setShared: (key, value) => calls.push([key, value]),
  });
  const tabs = new Tabs();
  tabs.init();
  const row = tabs.render();
  const root = [...elements.values()].find((state) => state.el === row);
  return { row: root, elements, calls, tabs, storage };
}

test("actions stay together after the scrolling tabs and new-tab button", () => {
  const { row, elements } = render();
  const expected = ["tab-scroll", "tab-new", "tab-actions-divider", "tab-actions"];
  assert.deepEqual(row.children, expected.map((id) => elements.get(id).el));
  const actionIds = ["panel-files", "panel-changes", "panel-todo", "tab-board"];
  assert.deepEqual(elements.get("tab-actions").children, actionIds.map((id) => elements.get(id).el));
  assert.equal(elements.get("tab-actions-divider").bg, "divider");
});

test("icon-only actions keep tooltips, accessible names, and behavior", () => {
  const { elements, calls } = render(false, "files");
  for (const [id, label] of [["panel-files", "Files"], ["panel-changes", "Changes"], ["panel-todo", "Todo"], ["tab-board", "Board"]]) {
    const action = elements.get(id);
    assert.equal(action.children.length, 1);
    assert.equal(action.tooltip, label);
    assert.equal(action.accessibility_label, label);
  }
  elements.get("panel-files").on_click();
  elements.get("panel-todo").on_click();
  elements.get("tab-board").on_click();
  assert.deepEqual(calls.slice(0, 3), [
    ["layout.hide", { id: "panel" }],
    ["layout.select", { stack: "panel-body", child: "todo" }],
    ["layout.show", { id: "panel" }],
  ]);
  assert.equal(calls[3][0], "ranchr.board-opened");
  assert.deepEqual(calls[4], ["layout.select", { stack: "center", child: "board" }]);
});

test("switching spaces restores Todo and remembers panel closures", () => {
  const { tabs, storage, calls } = render(false, "todo");
  const enabled = ["files", "changes", "todo"];
  const sync = (id, active) => tabs.syncPanel({ id }, { hidden: active === null }, { active }, enabled);
  const saved = () => JSON.parse(storage.get("panels"));
  assert.deepEqual(saved(), { space: "todo" });

  sync("other", "todo");
  assert.deepEqual(calls.splice(0), [["layout.hide", { id: "panel" }]]);
  sync("other", "todo"); // The close command has not been applied yet.
  assert.deepEqual(saved(), { space: "todo" });
  sync("other", null);
  sync("other", "changes");
  assert.deepEqual(saved(), { space: "todo", other: "changes" });

  sync("space", "changes");
  assert.deepEqual(calls.splice(0), [
    ["layout.select", { stack: "panel-body", child: "todo" }],
    ["layout.show", { id: "panel" }],
  ]);
  sync("space", "todo");
  sync("space", null);
  assert.deepEqual(saved(), { space: null, other: "changes" });
});
