import { View, div } from "gpui-kit";
import { TextView } from "gpui-base";
import { checking, exec, props, readTextFile, theme } from "herdr";
import { isMarkdownPath, isReadablePath } from "./paths.js";

export default class MarkdownReader extends View {
  /** @param {unknown} _props @param {import("gpui-kit").AsyncContext} cx */
  init(_props, cx) {
    const input = /** @type {{ path?: string, reply?: boolean } | null} */ (props());
    this.title = input?.reply ? "Pi reply" : input?.path?.split("/").pop() || "Markdown";
    this.status = "Loading Markdown…";
    if (checking()) return;
    const path = input?.path;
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
        this.status = input?.reply
          ? "Reply snapshot unavailable. Run /read again in Pi."
          : "Could not read this file. It may be missing, unreadable, or larger than 1 MiB.";
      }
      cx.notify();
    });
  }

  render() {
    const t = /** @type {Record<string, `#${string}`>} */ (theme());
    return div().size_full().flex().flex_col().min_h(0).bg(t.background).text_color(t.foreground)
      .child(div().flex_none().px(20).py(10).truncate().text_size(13).text_color(t.muted).child(this.title))
      .child(this.markdown?.trim()
        ? div().flex_1().min_h(0).flex().justify_center().px(20).pb(12).child(
            TextView.markdown("markdown", this.markdown)
              .raw_html(false).selectable(true).scrollable(true)
              .on_link_click((url, cx) => { if (/^https?:\/\//i.test(url)) cx.open_url(url); })
              .size_full().max_w(700).font_family("Geist").text_size(16).line_height("24px"),
          )
        : div().px(20).py(8).text_size(14).text_color(t.muted).child(this.status));
  }
}
