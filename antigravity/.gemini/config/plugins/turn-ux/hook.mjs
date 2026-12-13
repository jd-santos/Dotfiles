#!/usr/bin/env node
/**
 * Antigravity PreInvocation hook entrypoint for the turn-ux plugin.
 *
 * Immediately short-circuits with `{}` when invocationNum !== 0 so follow-up
 * tool rounds add zero overhead and never duplicate injections.
 */
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { processPreInvocation } from "./lib/turn-ux.mjs";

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

async function main() {
	try {
		const raw = await readStdin();
		const payload = raw.trim() ? JSON.parse(raw) : null;
		if (!payload || typeof payload !== "object" || payload.invocationNum !== 0) {
			process.stdout.write("{}\n");
			return;
		}
		const result = processPreInvocation(payload);
		process.stdout.write(`${JSON.stringify(result)}\n`);
	} catch {
		// Fail open on any hook error.
		process.stdout.write("{}\n");
	}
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
