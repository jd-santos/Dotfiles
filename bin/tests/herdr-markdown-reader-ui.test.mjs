import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../../herdr/.config/herdr-app/mods/markdown-reader/main.js", import.meta.url), "utf8");

function fixture() {
  const origin = { space: "space", tab: "tab", pane: "pi", terminal: "local-pi" };
  const markdown = "# Exact reply\n\nKeep this **Markdown**.";
  const opened = [], closed = [], timers = [];
  let input, focusedPane = origin, now = 0;
  const cx = { focus_handle: () => ({}), spawn() {}, timer: { after: (_ms, handler, options) => timers.push({ handler, options }) } };
  const Reader = vm.runInNewContext(source.replace(/^import .*;\n/gm, "").replace("export default class", "class") + "\nMarkdownReader", {
    View: class {}, randomUUID, Date: { now: () => now }, props: () => input, checking: () => false, focused: () => focusedPane,
    run: (name, args) => opened.push([name, structuredClone(args)]), closeOverlay: (id) => closed.push(id),
  });
  const mount = (props) => {
    input = props;
    const view = new Reader();
    view.init(null, cx);
    return view;
  };
  const float = mount({ overlay: "reader" });
  Object.assign(float, { source: origin, markdown });
  return { float, cx, mount, opened, closed, timers, markdown, advance: (ms) => { now += ms; }, switchPane: () => { focusedPane = { ...origin, pane: "other" }; } };
}

for (const target of ["pane", "tab"]) {
  test(`opens the exact float reply in a ${target}, without saving text in props`, () => {
    const { float, cx, opened, closed, mount, markdown } = fixture();
    float.openReply(target, cx);
    float.openReply(target, cx);
    assert.equal(opened.length, 1);
    assert.deepEqual(closed, []);
    const [[name, { props, ...args }]] = opened;
    const mod = "markdown-reader";
    assert.deepEqual([name, args], target === "pane"
      ? ["pane.split", { mod, pane: "pi", direction: "right" }]
      : ["tab.new", { mod, space: "space", name: "Pi reply", focus: true }]);
    assert.deepEqual(Object.keys(props), ["handoff"]);
    float.markdown = "A newer reply";
    assert.equal(mount(props).markdown, markdown);
    assert.deepEqual(closed, ["reader"]);
    assert.match(mount(props).status, /no longer available/);
  });
}

test("expired handoffs do not close the float and can be retried", () => {
  const { float, cx, timers, opened, closed, mount, markdown } = fixture();
  float.openReply("pane", cx);
  assert.equal(timers[0].options.owner, null);
  timers[0].handler();
  assert.match(mount(opened[0][1].props).status, /no longer available/);
  assert.deepEqual(closed, []);
  float.openReply("tab", cx);
  assert.equal(mount(opened[1][1].props).markdown, markdown);
});

test("a handoff survives a focus change and float teardown before the destination initializes", () => {
  const { float, cx, opened, closed, mount, markdown, switchPane } = fixture();
  float.openReply("pane", cx);
  switchPane();
  assert.equal(float.sourceIsShown(), false);
  float.dismiss();
  float.close?.();
  assert.deepEqual(closed, ["reader"]);
  assert.equal(mount(opened[0][1].props).markdown, markdown);
});

test("a handoff cannot start from a different source or load past expiry even if cleanup is delayed", () => {
  const { float, cx, opened, closed, mount, advance, switchPane } = fixture();
  float.openReply("pane", cx);
  advance(5001);
  assert.match(mount(opened[0][1].props).status, /no longer available/);
  assert.deepEqual(closed, []);
  switchPane();
  float.openReply("tab", cx);
  assert.equal(opened.length, 1);
});
