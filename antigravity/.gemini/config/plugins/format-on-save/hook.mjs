#!/usr/bin/env node
/**
 * Antigravity PostToolUse hook that auto-formats files after write_file or edit_file.
 *
 * Runs best-effort via execFileSync (no shell) with a 10s timeout. Missing
 * binaries or formatter errors are silently ignored so edits are never blocked.
 */
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";

const FORMAT_TIMEOUT_MS = 10_000;

/** @type {Record<string, readonly [string, ...string[]]>} */
const FORMATTERS = {
	".js": ["prettier", "--write"],
	".jsx": ["prettier", "--write"],
	".ts": ["prettier", "--write"],
	".tsx": ["prettier", "--write"],
	".mjs": ["prettier", "--write"],
	".cjs": ["prettier", "--write"],
	".json": ["prettier", "--write"],
	".css": ["prettier", "--write"],
	".scss": ["prettier", "--write"],
	".html": ["prettier", "--write"],
	".md": ["prettier", "--write"],
	".yaml": ["prettier", "--write"],
	".yml": ["prettier", "--write"],
	".svelte": ["prettier", "--write"],
	".py": ["ruff", "format"],
	".pyi": ["ruff", "format"],
	".go": ["gofmt", "-w"],
	".gd": ["gdformat"],
};

function getFormatter(filePath) {
	if (!filePath || typeof filePath !== "string") return null;
	const ext = extname(filePath).toLowerCase();
	return Object.hasOwn(FORMATTERS, ext) ? FORMATTERS[ext] : null;
}

function formatFile(filePath, execFn = execFileSync) {
	const formatter = getFormatter(filePath);
	if (!formatter) return false;
	const [cmd, ...args] = formatter;
	try {
		execFn(cmd, [...args, filePath], {
			timeout: FORMAT_TIMEOUT_MS,
			stdio: "ignore",
		});
		return true;
	} catch {
		// Formatter not installed or failed; never disrupt the edit.
		return false;
	}
}

function handlePostToolUse(payload, { exists = existsSync, execFn = execFileSync } = {}) {
	if (!payload || typeof payload !== "object") return false;
	if (payload.error) return false;

	const args = payload.toolCall?.args;
	const filePath = args?.Path ?? args?.path;
	if (!filePath || typeof filePath !== "string") return false;
	if (!exists(filePath)) return false;

	return formatFile(filePath, execFn);
}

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
		handlePostToolUse(payload);
	} catch {
		// Fail open on malformed input or unexpected errors.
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

export { FORMATTERS, formatFile, getFormatter, handlePostToolUse };
