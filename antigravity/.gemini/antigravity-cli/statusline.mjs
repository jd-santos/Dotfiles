#!/usr/bin/env node
/**
 * Antigravity CLI custom statusLine script.
 *
 * Self-contained (no relative imports across Stow symlinks). Reads the session
 * state JSON piped on stdin by `agy` and prints the cached rolling summary
 * written by the `herdr-summary` plugin.
 */
import { readFileSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const STATE_FILENAME = "herdr-summary.json";
const GENERATING_STALE_MS = 30_000;
const SAFE_ID_RE = /^[A-Za-z0-9._-]+$/;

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

export function resolveSummaryStatePath(payload, { env = process.env, homeDir = os.homedir() } = {}) {
	const conversationId =
		payload?.conversation_id ||
		payload?.session_id ||
		payload?.conversationId ||
		env.ANTIGRAVITY_CONVERSATION_ID;
	if (typeof conversationId !== "string" || !SAFE_ID_RE.test(conversationId)) {
		return undefined;
	}
	const appDataDir =
		(typeof env.ANTIGRAVITY_APP_DATA_DIR === "string" && env.ANTIGRAVITY_APP_DATA_DIR.trim()) ||
		path.join(homeDir, ".gemini", "antigravity-cli");
	return path.join(appDataDir, "brain", conversationId, "scratch", STATE_FILENAME);
}

export function renderStatusLine(payload, { env = process.env, homeDir = os.homedir(), now = Date.now() } = {}) {
	const statePath = resolveSummaryStatePath(payload, { env, homeDir });
	let state = null;
	if (statePath) {
		try {
			state = JSON.parse(readFileSync(statePath, "utf8"));
		} catch {
			state = null;
		}
	}

	const summary = typeof state?.summary === "string" ? state.summary.trim() : "";
	const generatingAt = Number(state?.generatingAt);
	const generating =
		Number.isFinite(generatingAt) &&
		generatingAt > 0 &&
		now - generatingAt < GENERATING_STALE_MS;

	if (summary) {
		return generating ? `${summary} ↻` : summary;
	}
	if (generating) {
		return "(generating summary...)";
	}
	return "(awaiting first exchange)";
}

async function main() {
	try {
		const raw = await readStdin();
		const payload = raw.trim() ? JSON.parse(raw) : {};
		process.stdout.write(`${renderStatusLine(payload)}\n`);
	} catch {
		process.stdout.write("(awaiting first exchange)\n");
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
