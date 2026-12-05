import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, SessionEntry } from "@earendil-works/pi-coding-agent";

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
  spaces: { machine: string | null; tabs: { terminals: { terminal: string; pane: string | null; sub_agents?: string[] }[] }[] }[];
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

export default function (pi: ExtensionAPI) {
  const terminalId = process.env.HC_TERMINAL_ID;
  const snapshots = new Set<string>();

  if (terminalId) {
    pi.on("before_agent_start", (event, ctx) => {
      if (ctx.mode !== "tui") return;
      return { systemPrompt: `${event.systemPrompt}\nWhen linking to a local Markdown file in your reply, use a Markdown link with an absolute file:// URI and URL-encode spaces. This lets Herdr App open it in the Markdown reader.` };
    });
  }

  pi.on("session_shutdown", async () => {
    await Promise.allSettled([...snapshots].map((dir) => rm(dir, { recursive: true, force: true })));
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
