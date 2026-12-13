#!/usr/bin/env node
/**
 * Antigravity SessionStart / Stop hook entrypoint.
 *
 * Antigravity hooks run synchronously on the agent loop, so this script parses
 * stdin, spawns the detached background worker, and immediately returns `{}`.
 */
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const workerPath = fileURLToPath(new URL("./worker.mjs", import.meta.url));

function readStdin() {
	return new Promise((resolve) => {
		let data = "";
		process.stdin.setEncoding("utf8");
		process.stdin.on("data", (chunk) => {
			data += chunk;
		});
		process.stdin.on("end", () => resolve(data));
		process.stdin.on("error", () => resolve(data));
	});
}

function shouldSpawnWorker(payload, env = process.env) {
	if (env.AGY_SUMMARIZER_ACTIVE === "1") return false;
	if (!payload || typeof payload !== "object") return false;

	const event = payload.hookEventName;
	if (event === "SessionStart") {
		return Boolean(env.HC_TERMINAL_ID || payload.conversationId);
	}
	if (event === "Stop") {
		if (payload.continuationActive === true) return false;
		if (payload.terminationReason && payload.terminationReason !== "NO_TOOL_CALL") {
			return false;
		}
		return Boolean(payload.transcriptPath || payload.conversationId);
	}
	return false;
}

async function main() {
	try {
		const raw = await readStdin();
		const payload = raw.trim() ? JSON.parse(raw) : null;
		if (shouldSpawnWorker(payload, process.env)) {
			const child = spawn(process.execPath, [workerPath], {
				detached: true,
				stdio: "ignore",
				env: {
					...process.env,
					AGY_SUMMARIZER_ACTIVE: "1",
					AGY_SUMMARY_PAYLOAD: JSON.stringify(payload),
				},
			});
			child.unref();
		}
	} catch {
		// Never block or fail the agent loop on summary hook errors.
	}
	process.stdout.write("{}\n");
}

function isEntryPoint() {
	if (!process.argv[1]) return false;
	try {
		return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
	} catch {
		return false;
	}
}

if (isEntryPoint()) {
	void main();
}

export { shouldSpawnWorker };
