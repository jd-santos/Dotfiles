#!/usr/bin/env node
/**
 * Antigravity PreToolUse hook entrypoint for the safety-gate plugin.
 *
 * Reads the PreToolUse protojson payload from stdin, evaluates policy rules,
 * and writes either `{}` (no opinion) or `{ decision, reason }` to stdout.
 */
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { evaluateToolCall } from "./lib/rules.mjs";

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
	let output = {};
	try {
		const raw = await readStdin();
		const payload = raw.trim() ? JSON.parse(raw) : null;
		const result = evaluateToolCall(payload?.toolCall);
		if (result) {
			output = result;
		}
	} catch {
		// Fail open on malformed input so a broken payload does not lock out tools.
		output = {};
	}
	process.stdout.write(`${JSON.stringify(output)}\n`);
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

export { evaluateToolCall };
