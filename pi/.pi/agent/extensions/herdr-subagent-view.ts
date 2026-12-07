import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const REGISTER = "pi-subagents:inspector-register:v1";
const PLUGIN = "herdr-app-view";
const TIMEOUT = { timeout: 5000 };

interface AppListing {
  spaces: { machine: string | null; tabs: { terminals: { terminal: string; pane: string | null }[] }[] }[];
}

interface Launch {
  executable: string;
  argv: string[];
}

function readOnlyArgv({ executable, argv }: Launch): string[] {
  const args = [executable, ...argv];
  for (const flag of ["--allow-steer", "--allow-stop"]) {
    const index = args.findIndex((arg, i) => i >= 2 && i % 2 === 0 && arg === flag);
    if (index === -1 || !["true", "false"].includes(args[index + 1])) {
      throw new Error("Unrecognized subagent inspector arguments.");
    }
    args[index + 1] = "false";
  }
  return args;
}

function result(text: string, isError = false) {
  return { content: [{ type: "text" as const, text }], details: {}, isError };
}

export default function (pi: ExtensionAPI) {
  let registration: { dispose(): void } | undefined;

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui" || !process.env.HC_TERMINAL_ID) return;
    const request: { version: number; plugin: object; result?: { ok: true; registration: { dispose(): void } } | { ok: false } } = {
      version: 1,
      plugin: {
        name: PLUGIN,
        available: ({ env }: { env: NodeJS.ProcessEnv }) => Boolean(env.HC_TERMINAL_ID),
        owns: () => false,
        async open({ env }: { env: NodeJS.ProcessEnv }, launch: Launch) {
          try {
            const terminal = env.HC_TERMINAL_ID;
            if (!terminal) throw new Error("View requires a local Pi pane in Herdr App.");
            const argv = readOnlyArgv(launch);
            // Core terminals may start without the user's shell PATH.
            const localCli = join(homedir(), ".local", "bin", "herdr-app");
            const cli = existsSync(localCli) ? localCli : "herdr-app";
            const listing = await pi.exec(cli, ["ls"], TIMEOUT);
            if (listing.code !== 0) throw new Error("Could not reach Herdr App.");
            const { spaces } = JSON.parse(listing.stdout) as AppListing;
            const source = spaces.filter((space) => space.machine === null)
              .flatMap((space) => space.tabs.flatMap((tab) => tab.terminals))
              .find((item) => item.terminal === terminal && item.pane);
            if (!source) throw new Error("Could not find this local Pi pane in Herdr App.");
            const split = await pi.exec(cli, ["do", "pane.split", JSON.stringify({
              pane: source.pane, direction: "right", argv,
            })], TIMEOUT);
            if (split.code !== 0 || !JSON.parse(split.stdout).pane) throw new Error("Could not open the subagent viewer pane.");
            return result("Opened the read-only subagent viewer.");
          } catch (error) {
            return result(error instanceof Error ? error.message : String(error), true);
          }
        },
      },
    };
    pi.events.emit(REGISTER, request);
    if (request.result?.ok) registration = request.result.registration;
  });

  pi.on("session_shutdown", () => {
    registration?.dispose();
    registration = undefined;
  });
}
