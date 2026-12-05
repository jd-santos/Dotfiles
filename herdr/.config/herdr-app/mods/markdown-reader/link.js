import { notify, run } from "herdr";
import { isMarkdownPath, isReadablePath } from "./paths.js";

/** @param {import("herdr").LinkClick} click */
export function handleLink({ link, source }) {
  if (link.kind !== "file" || source.machine !== null || !source.pane || !isMarkdownPath(link.path)) return "pass";
  if (!isReadablePath(link.path)) {
    notify({ title: "Markdown reader", body: "This file is in a protected path.", level: "warning" });
    return "handled";
  }
  run("pane.split", { pane: source.pane, direction: "right", mod: "markdown-reader", props: { path: link.path } });
  return "handled";
}
