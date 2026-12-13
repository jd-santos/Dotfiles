#!/usr/bin/env node
/**
 * Antigravity CLI custom statusLine script.
 *
 * Self-contained (no relative imports across Stow symlinks). Reads the session
 * state JSON piped on stdin by `agy` and prints a Pi-style 2-row Catppuccin
 * Mocha ANSI footer (Row 1: telemetry, Row 2: rolling summary).
 *
 * When invoked with a minimal summary-only payload (no telemetry fields),
 * falls back to printing the plain single-line summary for backward
 * compatibility.
 */
import { closeSync, fstatSync, openSync, readFileSync, readSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const STATE_FILENAME = "herdr-summary.json";
const GENERATING_STALE_MS = 30_000;
const TRANSCRIPT_TAIL_BYTES = 65_536;
const DEFAULT_WIDTH = 120;
const COMPACT_MARKER_PERCENT = 80;
const CONTEXT_BAR_CELLS = 10;
const SAFE_ID_RE = /^[A-Za-z0-9._-]+$/;

// Catppuccin Mocha 24-bit RGB palette
const PALETTE = {
	text: "205;214;244", // #cdd6f4
	subtext1: "186;194;222", // #bac2de
	subtext0: "166;173;200", // #a6adc8 (muted)
	overlay1: "127;132;156", // #7f849c (dim)
	surface2: "88;91;112", // #585b70 (border/empty bar)
	blue: "137;180;250", // #89b4fa
	mauve: "203;166;247", // #cba6f7
	teal: "148;226;213", // #94e2d5
	sky: "137;220;235", // #89dceb
	green: "166;227;161", // #a6e3a1
	yellow: "249;226;175", // #f9e2af
	peach: "250;179;135", // #fab387
	red: "243;139;168", // #f38ba8
};

const ANSI_RE = /\x1B(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1B\\)|[@-Z\\-_])/g;
const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function createStyler(noColor) {
	if (noColor) {
		return {
			fg: (_color, text) => String(text),
			bold: (text) => String(text),
		};
	}
	return {
		fg: (color, text) => {
			const rgb = PALETTE[color];
			if (!rgb || !text) return String(text ?? "");
			return `\x1b[38;2;${rgb}m${text}\x1b[39m`;
		},
		bold: (text) => (text ? `\x1b[1m${text}\x1b[22m` : ""),
	};
}

export function stripAnsi(text) {
	return String(text ?? "").replace(ANSI_RE, "");
}

function isWideCodePoint(cp) {
	return (
		cp >= 0x1100 &&
		(cp <= 0x115f ||
			cp === 0x2329 ||
			cp === 0x232a ||
			(cp >= 0x2e80 && cp <= 0x3247 && cp !== 0x303f) ||
			(cp >= 0x3250 && cp <= 0x4dbf) ||
			(cp >= 0x4e00 && cp <= 0xa4c6) ||
			(cp >= 0xa960 && cp <= 0xa97c) ||
			(cp >= 0xac00 && cp <= 0xd7a3) ||
			(cp >= 0xf900 && cp <= 0xfaff) ||
			(cp >= 0xfe10 && cp <= 0xfe19) ||
			(cp >= 0xfe30 && cp <= 0xfe6b) ||
			(cp >= 0xff01 && cp <= 0xff60) ||
			(cp >= 0xffe0 && cp <= 0xffe6) ||
			(cp >= 0x1f300 && cp <= 0x1faf8) ||
			(cp >= 0x20000 && cp <= 0x3fffd))
	);
}

function graphemeWidth(grapheme) {
	const cp = grapheme.codePointAt(0);
	if (cp === undefined || cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) return 0;
	if (isWideCodePoint(cp)) return 2;
	return 1;
}

export function visibleWidth(text) {
	const plain = stripAnsi(text);
	let width = 0;
	for (const { segment } of GRAPHEME_SEGMENTER.segment(plain)) {
		width += graphemeWidth(segment);
	}
	return width;
}

export function truncateAnsi(text, maxWidth, ellipsis = "…") {
	if (maxWidth <= 0) return "";
	if (visibleWidth(text) <= maxWidth) return text;

	const ellipsisWidth = visibleWidth(ellipsis);
	if (maxWidth <= ellipsisWidth) {
		return ellipsis.slice(0, maxWidth);
	}
	const limit = maxWidth - ellipsisWidth;

	let out = "";
	let width = 0;
	let hasAnsi = false;
	let i = 0;
	const str = String(text);

	while (i < str.length) {
		if (str[i] === "\x1b") {
			ANSI_RE.lastIndex = i;
			const match = ANSI_RE.exec(str);
			if (match && match.index === i) {
				out += match[0];
				hasAnsi = true;
				i += match[0].length;
				continue;
			}
		}

		// Find next escape or end of string
		let nextEsc = str.indexOf("\x1b", i);
		if (nextEsc === -1) nextEsc = str.length;
		const chunk = str.slice(i, nextEsc);

		for (const { segment } of GRAPHEME_SEGMENTER.segment(chunk)) {
			const w = graphemeWidth(segment);
			if (width + w > limit) {
				return out + ellipsis + (hasAnsi ? "\x1b[0m" : "");
			}
			out += segment;
			width += w;
		}
		i = nextEsc;
	}

	return out;
}

function shortenMiddle(text, maxWidth) {
	if (maxWidth <= 0) return "";
	if (visibleWidth(text) <= maxWidth) return text;
	if (maxWidth === 1) return "…";
	const segments = [...GRAPHEME_SEGMENTER.segment(text)].map((s) => s.segment);
	const tailBudget = Math.floor((maxWidth - 1) / 2);
	let tail = "";
	let tailWidth = 0;
	for (let idx = segments.length - 1; idx >= 0; idx--) {
		const w = graphemeWidth(segments[idx]);
		if (tailWidth + w > tailBudget) break;
		tail = segments[idx] + tail;
		tailWidth += w;
	}
	const headBudget = maxWidth - 1 - tailWidth;
	let head = "";
	let headWidth = 0;
	for (const seg of segments) {
		const w = graphemeWidth(seg);
		if (headWidth + w > headBudget) break;
		head += seg;
		headWidth += w;
	}
	return `${head}…${tail}`;
}

function resolveConversationId(payload, env = process.env) {
	const conversationId =
		payload?.conversation_id ||
		payload?.session_id ||
		payload?.conversationId ||
		env.ANTIGRAVITY_CONVERSATION_ID;
	if (typeof conversationId !== "string" || !SAFE_ID_RE.test(conversationId)) {
		return undefined;
	}
	return conversationId;
}

function resolveAppDataDir(env = process.env, homeDir = os.homedir()) {
	return (
		(typeof env.ANTIGRAVITY_APP_DATA_DIR === "string" && env.ANTIGRAVITY_APP_DATA_DIR.trim()) ||
		path.join(homeDir, ".gemini", "antigravity-cli")
	);
}

export function resolveSummaryStatePath(payload, { env = process.env, homeDir = os.homedir() } = {}) {
	const conversationId = resolveConversationId(payload, env);
	if (!conversationId) return undefined;
	return path.join(resolveAppDataDir(env, homeDir), "brain", conversationId, "scratch", STATE_FILENAME);
}

export function resolveTranscriptPath(payload, { env = process.env, homeDir = os.homedir() } = {}) {
	const conversationId = resolveConversationId(payload, env);
	if (!conversationId) return undefined;
	return path.join(
		resolveAppDataDir(env, homeDir),
		"brain",
		conversationId,
		".system_generated",
		"logs",
		"transcript.jsonl",
	);
}

export function readCacheHitPercent(transcriptPath) {
	if (!transcriptPath) return undefined;
	let fd;
	try {
		fd = openSync(transcriptPath, "r");
		const { size } = fstatSync(fd);
		if (size <= 0) return undefined;
		const readSize = Math.min(size, TRANSCRIPT_TAIL_BYTES);
		const start = size - readSize;
		const buf = Buffer.allocUnsafe(readSize);
		const bytesRead = readSync(fd, buf, 0, readSize, start);
		const text = buf.toString("utf8", 0, bytesRead);
		const lines = text.split("\n");
		// If we started mid-file, the first line may be truncated.
		const startIndex = start > 0 ? 1 : 0;

		for (let i = lines.length - 1; i >= startIndex; i--) {
			const line = lines[i].trim();
			if (!line) continue;
			let entry;
			try {
				entry = JSON.parse(line);
			} catch {
				continue;
			}
			if (entry?.type !== "PLANNER_RESPONSE") continue;
			const inputTokens =
				typeof entry.input_tokens === "number"
					? entry.input_tokens
					: typeof entry.usage?.input_tokens === "number"
						? entry.usage.input_tokens
						: undefined;
			const cacheReadTokens =
				typeof entry.cache_read_tokens === "number"
					? entry.cache_read_tokens
					: typeof entry.usage?.cache_read_tokens === "number"
						? entry.usage.cache_read_tokens
						: undefined;
			if (
				typeof inputTokens === "number" &&
				Number.isFinite(inputTokens) &&
				typeof cacheReadTokens === "number" &&
				Number.isFinite(cacheReadTokens)
			) {
				const total = inputTokens + cacheReadTokens;
				if (total > 0) {
					return Math.max(0, Math.min(100, Math.round((cacheReadTokens / total) * 100)));
				}
			}
		}
		return undefined;
	} catch {
		return undefined;
	} finally {
		if (fd !== undefined) {
			try {
				closeSync(fd);
			} catch {
				// ignore close errors
			}
		}
	}
}

function readSummaryState(payload, { env = process.env, homeDir = os.homedir(), now = Date.now() } = {}) {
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

	return { summary, generating };
}

export function renderSummaryText(payload, opts = {}) {
	const { summary, generating } = readSummaryState(payload, opts);
	if (summary) {
		return generating ? `${summary} ↻` : summary;
	}
	if (generating) {
		return "(generating summary...)";
	}
	return "(awaiting first exchange)";
}

function hasTelemetry(payload) {
	if (!payload || typeof payload !== "object") return false;
	return Boolean(
		payload.workspace ||
			payload.cwd ||
			payload.model ||
			payload.context_window ||
			payload.vcs ||
			payload.agent_state ||
			payload.cost ||
			payload.subagents ||
			payload.bg_tasks ||
			payload.quota ||
			payload.rate_limits ||
			payload.sandbox ||
			payload.vim,
	);
}

function normalizeHomePath(rawPath, homeDir) {
	if (!rawPath || typeof rawPath !== "string") return "";
	const trimmed = rawPath.trim().replace(/\/+$/, "") || "/";
	const normalizedHome = homeDir ? homeDir.replace(/\/+$/, "") : "";
	if (normalizedHome && trimmed === normalizedHome) return "~";
	if (normalizedHome && trimmed.startsWith(`${normalizedHome}/`)) {
		return `~/${trimmed.slice(normalizedHome.length + 1)}`;
	}
	return trimmed;
}

export function formatWorkspacePath(rawPath, style, mode = "full", homeDir = os.homedir(), maxWidth = Infinity) {
	const display = normalizeHomePath(rawPath, homeDir);
	if (!display) return "";

	if (display === "~" || display === "/") {
		return style.fg("blue", style.bold(display));
	}

	const parts = display.split("/").filter(Boolean);
	const isAbsolute = display.startsWith("/");
	const leaf = parts[parts.length - 1] ?? display;
	const parents = parts.slice(0, -1);

	let prefix = "";
	if (mode === "full") {
		if (parents.length > 0) {
			prefix = `${isAbsolute ? "/" : ""}${parents.join("/")}/`;
		} else if (isAbsolute) {
			prefix = "/";
		}
	} else if (mode === "abbreviated") {
		if (parents.length > 0) {
			const abbrev = parents.map((seg, idx) => {
				if (idx === 0 && seg === "~") return "~";
				return seg.startsWith(".") && seg.length > 1 ? seg.slice(0, 2) : seg[0];
			});
			prefix = `${isAbsolute ? "/" : ""}${abbrev.join("/")}/`;
		} else if (isAbsolute) {
			prefix = "/";
		}
	} else if (mode === "compact") {
		prefix = parents.length > 0 ? "…/" : isAbsolute ? "/" : "";
	} else if (mode === "leaf") {
		prefix = "";
	}

	let renderedLeaf = leaf;
	if (Number.isFinite(maxWidth)) {
		const prefixWidth = visibleWidth(prefix);
		if (prefixWidth + visibleWidth(renderedLeaf) > maxWidth) {
			if (prefix && visibleWidth(renderedLeaf) <= maxWidth) {
				prefix = "";
			} else {
				const leafBudget = Math.max(1, maxWidth - visibleWidth(prefix));
				renderedLeaf = shortenMiddle(renderedLeaf, leafBudget);
			}
		}
	}

	return `${prefix ? style.fg("overlay1", prefix) : ""}${style.fg("blue", style.bold(renderedLeaf))}`;
}

function modelColor(modelName) {
	const lower = String(modelName ?? "").toLowerCase();
	if (/\b(opus|ultra|pro|max)\b/.test(lower)) return "mauve";
	if (/\b(sonnet|flash)\b/.test(lower)) return "blue";
	if (/\b(haiku|mini|nano|lite)\b/.test(lower)) return "teal";
	return "mauve";
}

function extractContextPercent(contextWindow) {
	if (!contextWindow || typeof contextWindow !== "object") return undefined;
	if (typeof contextWindow.used_percentage === "number" && Number.isFinite(contextWindow.used_percentage)) {
		return Math.max(0, Math.min(100, contextWindow.used_percentage));
	}
	if (
		typeof contextWindow.remaining_percentage === "number" &&
		Number.isFinite(contextWindow.remaining_percentage)
	) {
		return Math.max(0, Math.min(100, 100 - contextWindow.remaining_percentage));
	}
	return undefined;
}

export function formatContextMeter(contextWindow, style, { compact = false } = {}) {
	if (!contextWindow || typeof contextWindow !== "object") return "";
	const rawPercent = extractContextPercent(contextWindow);
	if (rawPercent === undefined) {
		return `${style.fg("overlay1", "ctx ")}${style.fg("subtext0", "?")}`;
	}

	const pct = Math.round(rawPercent);
	const color = pct >= 80 ? "red" : pct >= 50 ? "yellow" : "green";

	if (compact) {
		return `${style.fg("overlay1", "ctx ")}${style.fg(color, `${pct}%`)}`;
	}

	const fill = Math.round((rawPercent / 100) * CONTEXT_BAR_CELLS);
	const marker = Math.min(
		CONTEXT_BAR_CELLS - 1,
		Math.round((COMPACT_MARKER_PERCENT / 100) * CONTEXT_BAR_CELLS),
	);
	let bar = "";
	for (let cell = 0; cell < CONTEXT_BAR_CELLS; cell++) {
		if (cell === marker) {
			bar += style.fg(cell < fill ? color : "subtext0", "┃");
		} else if (cell < fill) {
			bar += style.fg(color, "█");
		} else {
			bar += style.fg("surface2", "░");
		}
	}
	return `${bar} ${style.fg("overlay1", "ctx ")}${style.fg(color, `${pct}%`)}`;
}

function countField(value) {
	if (Array.isArray(value)) return value.length;
	if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.floor(value));
	return 0;
}

function formatAgents(payload, style) {
	const agents = countField(payload?.subagents);
	const bg = countField(payload?.bg_tasks);
	const parts = [];
	if (agents > 0) {
		parts.push(
			`${style.fg("peach", String(agents))} ${style.fg("overlay1", agents === 1 ? "agent" : "agents")}`,
		);
	}
	if (bg > 0) {
		parts.push(`${style.fg("peach", String(bg))} ${style.fg("overlay1", "bg")}`);
	}
	return parts.join(style.fg("surface2", " · "));
}

function formatCost(cost, style) {
	const estimated = cost?.estimated;
	if (typeof estimated !== "number" || !Number.isFinite(estimated) || estimated <= 0) {
		return "";
	}
	const formatted = estimated < 0.01 ? `$${estimated.toFixed(4)}` : `$${estimated.toFixed(2)}`;
	return style.fg("subtext0", formatted);
}

function formatBranch(vcs, style) {
	const branch = typeof vcs?.branch === "string" ? vcs.branch.trim() : "";
	if (!branch) return "";
	const dirty = vcs?.dirty ? style.fg("yellow", "*") : "";
	return `${style.fg("teal", branch)}${dirty}`;
}

function formatModel(model, style) {
	const name =
		(typeof model?.display_name === "string" && model.display_name.trim()) ||
		(typeof model?.id === "string" && model.id.trim()) ||
		"";
	if (!name) return "";
	return style.fg(modelColor(name), name);
}

function formatCache(cachePct, style) {
	if (typeof cachePct !== "number" || !Number.isFinite(cachePct)) return "";
	const color = cachePct >= 70 ? "green" : cachePct >= 40 ? "subtext1" : "yellow";
	return `${style.fg("overlay1", "cache ")}${style.fg(color, `${cachePct}%`)}`;
}

function resolveTerminalWidth(payload, env = process.env) {
	const fromPayload = Number(payload?.terminal_width);
	if (Number.isFinite(fromPayload) && fromPayload > 0) return Math.floor(fromPayload);
	const fromEnv = Number(env?.COLUMNS);
	if (Number.isFinite(fromEnv) && fromEnv > 0) return Math.floor(fromEnv);
	return DEFAULT_WIDTH;
}

function renderTelemetryRow(payload, style, width, { env = process.env, homeDir = os.homedir() } = {}) {
	const rawCwd = payload?.workspace?.current_dir || payload?.workspace?.cwd || payload?.cwd || "";
	const branchStr = formatBranch(payload?.vcs, style);
	const modelStr = formatModel(payload?.model, style);
	const ctxFullStr = formatContextMeter(payload?.context_window, style, { compact: false });
	const ctxCompactStr = formatContextMeter(payload?.context_window, style, { compact: true });

	const transcriptPath = resolveTranscriptPath(payload, { env, homeDir });
	const cachePct = readCacheHitPercent(transcriptPath);
	const cacheStr = formatCache(cachePct, style);
	const agentsStr = formatAgents(payload, style);
	const costStr = formatCost(payload?.cost, style);

	const sep = "  ";
	const joinParts = (parts) => parts.filter(Boolean).join(sep);

	// Build candidate rows in progressive drop order:
	// cost -> subagents -> cache -> model -> branch -> shorten path further -> compact ctx
	const pathFull = formatWorkspacePath(rawCwd, style, "full", homeDir);
	const pathAbbrev = formatWorkspacePath(rawCwd, style, "abbreviated", homeDir);
	const pathCompact = formatWorkspacePath(rawCwd, style, "compact", homeDir);
	const pathLeaf = formatWorkspacePath(rawCwd, style, "leaf", homeDir);

	const candidates = [
		[pathFull, branchStr, modelStr, ctxFullStr, cacheStr, agentsStr, costStr],
		[pathAbbrev, branchStr, modelStr, ctxFullStr, cacheStr, agentsStr, costStr],
		[pathAbbrev, branchStr, modelStr, ctxFullStr, cacheStr, agentsStr],
		[pathAbbrev, branchStr, modelStr, ctxFullStr, cacheStr],
		[pathAbbrev, branchStr, modelStr, ctxFullStr],
		[pathAbbrev, branchStr, ctxFullStr],
		[pathAbbrev, ctxFullStr],
		[pathCompact, ctxFullStr],
		[pathLeaf, ctxFullStr],
		[pathCompact, ctxCompactStr],
		[pathLeaf, ctxCompactStr],
	];

	for (const parts of candidates) {
		const line = joinParts(parts);
		if (visibleWidth(line) <= width) {
			return line;
		}
	}

	// Still too narrow: fit shortened leaf alongside compact context meter, then hard-clip.
	if (rawCwd && ctxCompactStr) {
		const ctxWidth = visibleWidth(ctxCompactStr);
		const pathBudget = width - ctxWidth - visibleWidth(sep);
		if (pathBudget >= 3) {
			const fittedPath = formatWorkspacePath(rawCwd, style, "leaf", homeDir, pathBudget);
			const line = joinParts([fittedPath, ctxCompactStr]);
			if (visibleWidth(line) <= width) return line;
		}
		return truncateAnsi(ctxCompactStr, width, "…");
	}

	const fallback = joinParts([pathLeaf, ctxCompactStr || ctxFullStr]);
	return truncateAnsi(fallback, width, "…");
}

function renderSummaryRow(payload, style, width, opts) {
	const { summary, generating } = readSummaryState(payload, opts);
	const prefix = style.fg("overlay1", "» ");
	let body;
	if (summary) {
		body = generating
			? `${style.fg("subtext0", summary)} ${style.fg("mauve", "↻")}`
			: style.fg("subtext0", summary);
	} else if (generating) {
		body = style.fg("overlay1", "(generating summary...)");
	} else {
		body = style.fg("overlay1", "(awaiting first exchange)");
	}
	return truncateAnsi(`${prefix}${body}`, width, "…");
}

export function renderStatusLine(payload, { env = process.env, homeDir = os.homedir(), now = Date.now() } = {}) {
	if (!hasTelemetry(payload)) {
		return renderSummaryText(payload, { env, homeDir, now });
	}

	const noColor = Boolean(env?.NO_COLOR);
	const style = createStyler(noColor);
	const width = resolveTerminalWidth(payload, env);
	const row1 = renderTelemetryRow(payload, style, width, { env, homeDir });
	const row2 = renderSummaryRow(payload, style, width, { env, homeDir, now });
	return `${row1}\n${row2}`;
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
