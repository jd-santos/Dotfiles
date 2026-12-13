import { View, div, svg } from "gpui-kit";
import { Button, TextView } from "gpui-base";
import { appHome, checking, closeOverlay, exec, focused, nextCommand, props, readTextFile, theme, window as appWindow } from "herdr";
import { isMarkdownPath, isReadablePath } from "./paths.js";

export default class MarkdownReader extends View {
  /** @param {unknown} _props @param {import("gpui-kit").AsyncContext} cx */
  init(_props, cx) {
    const input = /** @type {{ path?: string, reply?: boolean, overlay?: string } | null} */ (props());
    this.title = input?.reply || input?.overlay ? "Pi reply" : input?.path?.split("/").pop() || "Markdown";
    this.status = "Loading Markdown…";
    this.copied = false;
    this.overlay = input?.overlay;
    this.handle = this.overlay ? cx.focus_handle() : undefined;
    if (checking()) return;
    if (this.overlay) {
      cx.spawn((cx) => this.loadFloat(cx));
      return;
    }
    this.loadFile(input?.path, input?.reply, cx);
  }

  /** @param {unknown} path @param {boolean | undefined} reply @param {import("gpui-kit").AsyncContext} cx */
  loadFile(path, reply, cx) {
    if (!isMarkdownPath(path) || !isReadablePath(path)) {
      this.status = "Choose a local Markdown file outside protected paths.";
      return;
    }
    cx.spawn(async (cx) => {
      try {
        const resolved = await exec("realpath", [path]);
        const canonical = resolved.stdout.replace(/\n$/, "");
        if (resolved.code !== 0) throw new Error("Missing file");
        if (!isMarkdownPath(canonical) || !isReadablePath(canonical)) {
          this.status = "This file resolves outside the allowed Markdown paths.";
        } else {
          const regular = await exec("test", ["-f", canonical]);
          if (regular.code !== 0) throw new Error("Not a regular file");
          const text = await readTextFile(canonical);
          if (text === null || text.includes("\0")) throw new Error("Not a text file");
          this.markdown = text;
          this.status = "This file is empty.";
        }
      } catch {
        this.status = reply
          ? "Reply snapshot unavailable. Run /read again in Pi."
          : "Could not read this file. It may be missing, unreadable, or larger than 1 MiB.";
      }
      cx.notify();
    });
  }

  /** @param {import("gpui-kit").AsyncContext} cx */
  async loadFloat(cx) {
    try {
      const current = focused();
      const terminal = current?.shown ?? current?.terminal;
      if (!terminal || !/^[a-zA-Z0-9_-]+$/.test(terminal)) throw new Error("No local terminal");
      const raw = await readTextFile(`${appHome()}/reply-reader/${terminal}.json`);
      if (!raw) throw new Error("No request");
      const request = /** @type {{markdown: string, manual: boolean, pane: string, space: string, tab: string, terminal: string, created: number}} */ (JSON.parse(raw));
      this.source = request;
      const age = Date.now() - request.created;
      if (request.terminal !== terminal || !(age >= 0 && age < 5000) || !this.sourceIsShown() || (!request.manual && !appWindow()?.active)) {
        this.dismiss();
        return;
      }
      if (typeof request.markdown !== "string" || !request.markdown.trim()) throw new Error("No reply");
      this.markdown = request.markdown;
      this.status = "This reply is empty.";
      // This only checks in-memory focus while the float exists; no polling Pi or the filesystem.
      cx.timer.every(250, () => { if (!this.sourceIsShown()) this.dismiss(); });
      if (request.manual) this.handle?.focus();
      cx.notify();
      for (;;) {
        const command = await nextCommand();
        if (command === `focus-${request.terminal}` && this.sourceIsShown()) this.handle?.focus();
        if (command === `dismiss-${request.terminal}`) { this.dismiss(); return; }
      }
    } catch {
      this.dismiss();
    }
  }

  sourceIsShown() {
    const current = focused();
    const source = this.source;
    return Boolean(source && current && current.space === source.space && current.tab === source.tab &&
      current.pane === source.pane && (current.shown ?? current.terminal) === source.terminal);
  }

  dismiss() {
    if (this.overlay) closeOverlay(this.overlay);
  }

  render() {
    const t = /** @type {Record<string, `#${string}`>} */ (theme());
    const mac = appWindow()?.platform === "macos";
    const markdown = this.markdown;
    const panel = div().size_full().flex().flex_col().min_h(0).bg(t.background).text_color(t.foreground);
    if (this.overlay) panel.rounded(8).overflow_hidden().border(1).border_color(t.muted);
    const header = div().flex_none().flex().items_center().justify_between().gap(8).px(16).py(8)
      .bg(t.raised).border_b(1).border_color(t.border).text_size(13)
      .child(div().min_w(0).truncate().font_semibold().child(this.title));
    const actions = div().flex().flex_none().gap(4).items_center();
    /** @param {string} id @param {string} label @param {string} icon */
    const button = (id, label, icon) => Button.new(id).size(28).flex().items_center().justify_center().rounded(4)
      .text_color(t.foreground).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected))
      .accessibility_label(label).tooltip(label).child(svg(icon).size(15));
    if (markdown?.trim()) {
      actions.child(button("copy-markdown", this.copied ? "Copied Markdown" : "Copy Markdown",
        this.copied ? "mods/workspace-chrome/check.svg" : "mods/markdown-reader/copy.svg")
        .on_click((_event, cx) => {
          cx.stop_propagation();
          cx.write_to_clipboard(markdown);
          this.copied = true;
          cx.notify();
        }));
    }
    if (this.handle) {
      const toggleKey = mac ? "cmd-r" : "ctrl-alt-r";
      panel.track_focus(this.handle).on_key_down((event, cx) => {
        if (event.key === "escape" || event.keystroke === toggleKey) {
          cx.stop_propagation();
          this.dismiss();
        }
      });
      actions.child(button("close-reader", "Close reader (Esc)", "mods/pane/close.svg").on_click((_event, cx) => {
        cx.stop_propagation();
        this.dismiss();
      }));
    }
    return panel.child(header.child(actions))
      .child(markdown?.trim()
        ? div().flex_1().min_h(0).flex().justify_center().px(20).pt(10).pb(12).child(
            TextView.markdown("markdown", markdown)
              .raw_html(false).selectable(true).scrollable(true)
              .on_link_click((url, cx) => { if (/^https?:\/\//i.test(url)) cx.open_url(url); })
              .size_full().max_w(700).font_family(mac ? "Charter" : "Geist").text_size(17).line_height("26px"),
          )
        : div().px(20).py(8).text_size(14).text_color(t.muted).child(this.status));
  }
}
