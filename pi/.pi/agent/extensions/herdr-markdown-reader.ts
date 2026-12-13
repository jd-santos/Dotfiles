import { randomUUID } from "node:crypto";
import { lstatSync, rmSync } from "node:fs";
import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";

const MOD = "markdown-reader";
const SHORTCUT = process.platform === "darwin" ? "super+r" : "ctrl+alt+r";
const LIMIT = 1024 * 1024;
const TIMEOUT = { timeout: 2000 };

function latestReply(branch: SessionEntry[]): string {
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const text = entry.message.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n\n").trim();
    if (text || entry.message.stopReason === "stop") return text;
  }
  return "";
}

interface AppListing {
  spaces: { id: string; machine: string | null; tabs: { id: string; terminals: { terminal: string; pane: string | null; sub_agents?: string[] }[] }[] }[];
}

function sourcePane(listing: AppListing, terminalId: string): string | undefined {
  const local = listing.spaces.filter((space) => space.machine === null).flatMap((space) => space.tabs.flatMap((tab) => tab.terminals));
  return local.find((terminal) => terminal.terminal === terminalId && terminal.pane)?.pane
    ?? local.find((terminal) => terminal.sub_agents?.includes(terminalId) && terminal.pane)?.pane
    ?? undefined;
}

function markdownPath(input: string, cwd: string): string {
  const path = /^file:\/\//i.test(input)
    ? fileURLToPath(input)
    : resolve(cwd, input.startsWith("~/") ? join(homedir(), input.slice(2)) : input);
  if (!/\.(md|markdown)$/i.test(path)) throw new Error("Choose a .md or .markdown file.");
  return path;
}

async function openReader(pi: ExtensionAPI, terminalId: string, path: string, reply: boolean) {
  const listing = await pi.exec("herdr-app", ["ls"], { timeout: 5000 });
  if (listing.code !== 0) throw new Error("Could not reach Herdr App.");
  const pane = sourcePane(JSON.parse(listing.stdout), terminalId);
  if (!pane) throw new Error("Could not find this local terminal in Herdr App.");

  const result = await pi.exec("herdr-app", ["do", "pane.split", JSON.stringify({
    pane, direction: "right", mod: "markdown-reader", props: { path, reply },
  })], { timeout: 5000 });
  if (result.code !== 0 || !JSON.parse(result.stdout).pane) {
    throw new Error("Could not open the Markdown pane. Check that the Herdr mod is installed.");
  }
}

interface AppStatus {
  space: string;
  tab: string;
  focused_pane: string | null;
  overlays: string[];
}

function focusedSource(listing: AppListing, status: AppStatus, terminal: string): string | undefined {
  const space = listing.spaces.find((item) => item.machine === null && item.id === status.space);
  const tab = space?.tabs.find((item) => item.id === status.tab);
  const pane = tab?.terminals.find((item) => item.terminal === terminal)?.pane;
  return pane && pane === status.focused_pane ? pane : undefined;
}

interface ReplySnapshot {
  markdown: string;
  manual: boolean;
  pane: string;
  space: string;
  tab: string;
  terminal: string;
  created: number;
}

function isSubstantial(markdown: string): boolean {
  return markdown.length >= 1600 || markdown.split("\n").length >= 24;
}

export default function (pi: ExtensionAPI) {
  const terminalId = process.env.HC_TERMINAL_ID;
  const localId = terminalId && /^[a-zA-Z0-9_-]+$/.test(terminalId) ? terminalId : undefined;
  const snapshots = new Set<string>();
  const appHome = process.env.HERDR_APP_HOME || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "herdr-app");
  const dir = join(appHome, "reply-reader");
  const feed = localId && join(dir, `${localId}.json`);
  let written: { ino: number; dev: number } | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let automatic = true;
  let shown = false;
  let completed = false;
  let opening: Promise<void> | undefined;
  let activeRequest: { epoch: number; manual: boolean } | undefined;
  let epoch = 0;

  async function app(args: string[]) {
    const reply = await pi.exec("herdr-app", args, TIMEOUT);
    if (reply.code !== 0) throw new Error("Herdr App could not open the reader. Check that the Markdown reader mod is installed.");
    return JSON.parse(reply.stdout);
  }

  // mod.open cannot receive props. Publish one bounded, private snapshot for the focused terminal.
  async function publish(path: string, packet: ReplySnapshot) {
    const raw = JSON.stringify(packet);
    if (Buffer.byteLength(raw) > LIMIT) throw new Error("This reply exceeds Herdr's 1 MiB reader limit.");
    await mkdir(dir, { mode: 0o700 }).catch((error) => { if (error.code !== "EEXIST") throw error; });
    const folder = await lstat(dir);
    if (!folder.isDirectory() || (folder.mode & 0o077) !== 0 || folder.uid !== userInfo().uid) {
      throw new Error("The reply-reader directory is not private.");
    }
    const temporary = join(dir, `${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, raw, { mode: 0o600, flag: "wx" });
      const { ino, dev } = await lstat(temporary);
      await rename(temporary, path);
      written = { ino, dev };
      clearTimeout(expiry);
      expiry = setTimeout(clearFeed, 6000);
      expiry.unref();
    } finally {
      await rm(temporary, { force: true });
    }
  }

  function clearFeed() {
    if (!feed || !written) return;
    const snapshot = written;
    written = undefined;
    clearTimeout(expiry);
    try {
      const current = lstatSync(feed, { throwIfNoEntry: false });
      if (current?.ino === snapshot.ino && current.dev === snapshot.dev) rmSync(feed, { force: true });
    } catch {
      // Cleanup must not interrupt Pi input or shutdown.
    }
  }

  async function float(ctx: ExtensionContext, manual: boolean, request: number) {
    if (!feed || !localId) throw new Error("The reply reader requires a local Pi pane in Herdr App.");
    const ready = () => request === epoch && (manual || (automatic && !ctx.ui.getEditorText().trim()));
    if (!ready()) return;
    const listing: AppListing = await app(["ls"]);
    const status: AppStatus = await app(["status"]);
    const pane = focusedSource(listing, status, localId);
    if (!ready()) return;
    if (!pane) {
      if (manual) ctx.ui.notify("Focus a local Pi terminal in Herdr App to open its reply reader.", "info");
      return;
    }
    if (status.overlays.includes(MOD)) {
      shown = true;
      if (manual) await app(["do", `${MOD}.focus-${localId}`]);
      return;
    }
    if (status.overlays.length) return;
    const markdown = latestReply(ctx.sessionManager.getBranch());
    if (!markdown) { if (manual) ctx.ui.notify("No assistant reply to read yet.", "info"); return; }
    await publish(feed, { markdown, manual, pane, space: status.space, tab: status.tab, terminal: localId, created: Date.now() });
    try {
      if (!ready()) { clearFeed(); return; }
      await app(["do", "mod.open", JSON.stringify({ name: MOD })]);
      shown = true;
      if (!ready()) { await sendDismiss(); clearFeed(); }
    } catch (error) {
      clearFeed();
      throw error;
    }
  }

  async function openFloat(ctx: ExtensionContext, manual: boolean) {
    const request = epoch;
    if (opening) {
      if (activeRequest?.epoch === request && (!manual || activeRequest.manual)) return opening;
      await opening;
      if (request === epoch) await openFloat(ctx, manual);
      return;
    }
    activeRequest = { epoch: request, manual };
    opening = float(ctx, manual, request).catch((error) => {
      if (manual) ctx.ui.notify(error instanceof Error ? error.message : String(error), "warning");
    }).finally(() => { opening = undefined; });
    return opening;
  }

  async function sendDismiss() {
    // Only a visible reader for this terminal handles the command. A missing mod is normal.
    if (!localId || !shown) return;
    shown = false;
    await app(["do", `${MOD}.dismiss-${localId}`]).catch(() => {});
  }

  function dismiss() {
    epoch++;
    void sendDismiss();
    clearFeed();
  }

  if (terminalId) {
    pi.on("before_agent_start", (event, ctx) => {
      if (ctx.mode !== "tui") return;
      return { systemPrompt: `${event.systemPrompt}\nWhen linking to a local Markdown file in your reply, use a Markdown link with an absolute file:// URI and URL-encode spaces. This lets Herdr App open it in the Markdown reader.` };
    });
  }

  pi.on("input", () => { dismiss(); });
  pi.on("agent_start", () => { completed = false; });
  pi.on("message_end", (event) => {
    if (event.message.role === "assistant") completed = event.message.stopReason === "stop" &&
      event.message.content.some((block) => block.type === "text" && block.text.trim());
  });
  pi.on("agent_settled", (event, ctx) => {
    if (!localId || ctx.mode !== "tui" || !completed || event.aborted || !automatic) return;
    completed = false;
    if (isSubstantial(latestReply(ctx.sessionManager.getBranch()))) void openFloat(ctx, false);
  });
  pi.on("session_tree", () => { dismiss(); });
  pi.on("session_shutdown", async () => {
    dismiss();
    await opening;
    clearFeed();
    await Promise.allSettled([...snapshots].map((path) => rm(path, { recursive: true, force: true })));
  });

  pi.registerShortcut(SHORTCUT, {
    description: "Open or focus the floating reply reader in Herdr App",
    handler: async (ctx) => { await openFloat(ctx, true); },
  });
  pi.registerCommand("reader", {
    description: "Floating reply reader (/reader [on|off])",
    handler: async (args, ctx) => {
      const mode = args.trim();
      if (!mode) { await openFloat(ctx, true); return; }
      if (mode !== "on" && mode !== "off") { ctx.ui.notify("Usage: /reader [on|off]", "info"); return; }
      automatic = mode === "on";
      if (!automatic) dismiss();
      ctx.ui.notify(`Automatic reply reader ${automatic ? "on" : "off"} for this Pi session.`, "info");
    },
  });

  pi.registerCommand("read", {
    description: "Open the latest reply or a Markdown file in Herdr App (/read [path])",
    handler: async (args, ctx) => {
      if (!terminalId) {
        ctx.ui.notify("/read requires a local Pi session in Herdr App.", "warning");
        return;
      }
      try {
        const input = args.trim();
        if (input) {
          await openReader(pi, terminalId, markdownPath(input, ctx.cwd), false);
          return;
        }
        const text = latestReply(ctx.sessionManager.getBranch());
        if (!text) {
          ctx.ui.notify("No assistant reply to read yet.", "info");
          return;
        }
        if (Buffer.byteLength(text) > 1024 * 1024) {
          ctx.ui.notify("This reply exceeds Herdr's 1 MiB reader limit.", "warning");
          return;
        }
        const snapshot = await mkdtemp(join(tmpdir(), "pi-herdr-reader-"));
        const path = join(snapshot, "reply.md");
        snapshots.add(snapshot);
        try {
          await writeFile(path, text, { mode: 0o600, flag: "wx" });
          await openReader(pi, terminalId, path, true);
        } catch (error) {
          await rm(snapshot, { recursive: true, force: true });
          snapshots.delete(snapshot);
          throw error;
        }
      } catch (error) {
        ctx.ui.notify(`/read: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
    },
  });
}
