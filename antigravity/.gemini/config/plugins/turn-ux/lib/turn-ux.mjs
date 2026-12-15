import {
	closeSync,
	fstatSync,
	mkdirSync,
	openSync,
	readFileSync,
	readSync,
	renameSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";

export const STATE_FILENAME = "turn-ux-state.json";
export const MAX_TAIL_BYTES = 512 * 1024;
export const WRAP_UP_PERCENT = 50;
export const STOP_PERCENT = 80;

const DEFAULT_STATE = Object.freeze({
	lastReceiptStepIndex: null,
	lastAdvisoryBucket: null,
});

function toFiniteNonNegative(value) {
	if (typeof value !== "number" && typeof value !== "string") return null;
	const num = Number(value);
	return Number.isFinite(num) && num >= 0 ? num : null;
}

export function resolveContextWindow(modelName, env = process.env) {
	const override = env?.AGY_CONTEXT_WINDOW;
	if (typeof override === "string" && override.trim() !== "") {
		const parsed = Number(override.trim());
		if (Number.isFinite(parsed) && parsed > 0) {
			return Math.floor(parsed);
		}
	}

	if (typeof modelName !== "string" || !modelName.trim()) {
		return null;
	}

	const normalized = modelName.trim().toLowerCase();
	if (normalized === "auto") return null;
	if (normalized.includes("gemini")) return 1_000_000;
	if (normalized.includes("claude")) return 200_000;
	if (normalized.includes("codex") || normalized.includes("gpt-6")) return 272_000;
	return null;
}

export function formatElapsed(ms) {
	const seconds = Math.max(0, Math.round(ms / 1000));
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) {
		return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
	}
	return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export function formatCount(count) {
	const value = Math.max(0, Number(count) || 0);
	if (value < 1_000) return `${Math.round(value)}`;
	if (value < 1_000_000) {
		return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
	}
	return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

export function formatTokens(tokens) {
	return Math.round(tokens).toLocaleString("en-US");
}

export function formatTimeRule(date = new Date()) {
	const hours = String(date.getHours()).padStart(2, "0");
	const minutes = String(date.getMinutes()).padStart(2, "0");
	return `── ${hours}:${minutes} ────────────────────`;
}

export function parseTimestampMs(entry) {
	const raw = entry?.created_at ?? entry?.createdAt;
	if (typeof raw === "number") {
		return Number.isFinite(raw) ? raw : null;
	}
	if (typeof raw === "string" && raw.trim() !== "") {
		const parsed = Date.parse(raw);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

export function getStepIndex(entry, fallbackIndex = null) {
	const raw = entry?.step_index ?? entry?.stepIndex;
	if (typeof raw === "number" && Number.isFinite(raw)) {
		return raw;
	}
	return fallbackIndex;
}

export function extractTokenUsage(entry) {
	const sources = [entry, entry?.usage, entry?.token_usage].filter(
		(src) => src && typeof src === "object",
	);

	let inputTokens = null;
	let outputTokens = null;
	let cacheReadTokens = null;

	for (const src of sources) {
		if (inputTokens === null) {
			inputTokens = toFiniteNonNegative(src.input_tokens ?? src.inputTokens);
		}
		if (outputTokens === null) {
			outputTokens = toFiniteNonNegative(src.output_tokens ?? src.outputTokens);
		}
		if (cacheReadTokens === null) {
			cacheReadTokens = toFiniteNonNegative(src.cache_read_tokens ?? src.cacheReadTokens);
		}
	}

	return { inputTokens, outputTokens, cacheReadTokens };
}

export function parseTranscriptEntries(rawText) {
	if (typeof rawText !== "string" || !rawText) return [];
	const entries = [];
	for (const line of rawText.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		try {
			const parsed = JSON.parse(trimmed);
			if (parsed && typeof parsed === "object") {
				entries.push(parsed);
			}
		} catch {
			// Skip malformed or partial lines.
		}
	}
	return entries;
}

export function readTranscriptTail(transcriptPath, maxBytes = MAX_TAIL_BYTES) {
	if (typeof transcriptPath !== "string" || !transcriptPath.trim()) {
		return [];
	}

	let fd;
	try {
		fd = openSync(transcriptPath, "r");
		const stats = fstatSync(fd);
		const fileSize = stats.size;
		if (fileSize <= 0) return [];

		const truncated = fileSize > maxBytes;
		const length = truncated ? maxBytes : fileSize;
		const position = truncated ? fileSize - maxBytes : 0;

		const buffer = Buffer.allocUnsafe(length);
		let offset = 0;
		while (offset < length) {
			const bytesRead = readSync(fd, buffer, offset, length - offset, position + offset);
			if (bytesRead <= 0) break;
			offset += bytesRead;
		}

		let text = buffer.toString("utf8", 0, offset);
		if (truncated) {
			const firstNewline = text.indexOf("\n");
			text = firstNewline >= 0 ? text.slice(firstNewline + 1) : "";
		}
		return parseTranscriptEntries(text);
	} catch {
		return [];
	} finally {
		if (fd !== undefined) {
			try {
				closeSync(fd);
			} catch {
				// Ignore close errors.
			}
		}
	}
}

export function analyzeTranscript(entries, contextWindow) {
	let lastPlannerIdx = -1;
	for (let i = entries.length - 1; i >= 0; i -= 1) {
		if (entries[i]?.type === "PLANNER_RESPONSE") {
			lastPlannerIdx = i;
			break;
		}
	}

	if (lastPlannerIdx === -1) {
		return { previousTurn: null, latestContext: null };
	}

	let turnStartUserIdx = -1;
	for (let i = lastPlannerIdx - 1; i >= 0; i -= 1) {
		if (entries[i]?.type === "USER_INPUT") {
			turnStartUserIdx = i;
			break;
		}
	}

	const finalPlanner = entries[lastPlannerIdx];
	const finalStepIndex = getStepIndex(finalPlanner, lastPlannerIdx);

	let outputTokens = 0;
	let hasOutputTokens = false;
	for (let i = turnStartUserIdx + 1; i <= lastPlannerIdx; i += 1) {
		if (entries[i]?.type !== "PLANNER_RESPONSE") continue;
		const usage = extractTokenUsage(entries[i]);
		if (usage.outputTokens !== null) {
			outputTokens += usage.outputTokens;
			hasOutputTokens = true;
		}
	}

	let elapsedMs = null;
	if (turnStartUserIdx >= 0) {
		const startMs = parseTimestampMs(entries[turnStartUserIdx]);
		const endMs = parseTimestampMs(finalPlanner);
		if (startMs !== null && endMs !== null && endMs >= startMs) {
			elapsedMs = endMs - startMs;
		}
	}

	const latestUsage = extractTokenUsage(finalPlanner);
	const hasInputOrCache =
		latestUsage.inputTokens !== null || latestUsage.cacheReadTokens !== null;
	const totalPromptTokens = hasInputOrCache
		? (latestUsage.inputTokens ?? 0) + (latestUsage.cacheReadTokens ?? 0)
		: null;

	let cachePercent = null;
	if (
		latestUsage.cacheReadTokens !== null &&
		totalPromptTokens !== null &&
		totalPromptTokens > 0
	) {
		cachePercent = Math.round((latestUsage.cacheReadTokens / totalPromptTokens) * 100);
	}

	let contextPercent = null;
	if (
		typeof contextWindow === "number" &&
		contextWindow > 0 &&
		totalPromptTokens !== null
	) {
		contextPercent = (totalPromptTokens / contextWindow) * 100;
	}

	return {
		previousTurn: {
			stepIndex: finalStepIndex,
			elapsedMs,
			outputTokens: hasOutputTokens ? outputTokens : null,
			cachePercent,
			contextPercent,
		},
		latestContext:
			totalPromptTokens !== null &&
			typeof contextWindow === "number" &&
			contextWindow > 0
				? {
						tokens: totalPromptTokens,
						contextWindow,
						percent: contextPercent,
					}
				: null,
	};
}

export function formatReceipt(turn) {
	if (!turn) return null;
	const parts = [];
	if (typeof turn.elapsedMs === "number" && Number.isFinite(turn.elapsedMs)) {
		parts.push(formatElapsed(turn.elapsedMs));
	}
	if (typeof turn.outputTokens === "number" && Number.isFinite(turn.outputTokens)) {
		parts.push(`${formatCount(turn.outputTokens)} out`);
	}
	if (typeof turn.cachePercent === "number" && Number.isFinite(turn.cachePercent)) {
		parts.push(`cache ${Math.round(turn.cachePercent)}%`);
	}
	if (typeof turn.contextPercent === "number" && Number.isFinite(turn.contextPercent)) {
		parts.push(`ctx ${Math.round(turn.contextPercent)}%`);
	}
	if (parts.length === 0) return null;
	return `✓ ${parts.join(" · ")}`;
}

export function advisoryBucketForPercent(percent) {
	if (typeof percent !== "number" || !Number.isFinite(percent)) return null;
	if (percent >= STOP_PERCENT) return "80";
	if (percent >= WRAP_UP_PERCENT) return "50";
	return null;
}

export function buildContextAdvisory(contextInfo, bucket) {
	const { tokens, contextWindow, percent } = contextInfo;
	if (bucket === "80") {
		return [
			"<context-planning-advisory>",
			`Context usage is ${formatTokens(tokens)} / ${formatTokens(contextWindow)} tokens (${percent.toFixed(1)}%).`,
			"Planning state: stop.",
			"The 80% working ceiling has been reached. Do not start new work. Only perform small fixes needed to leave the project coherent and prepare a handoff with bounded next steps.",
			"This advisory is planning input only and does not authorize compaction, TODO edits, session switching, or subagent execution.",
			"</context-planning-advisory>",
		].join("\n");
	}

	const ceilingTokens = contextWindow * (STOP_PERCENT / 100);
	const tokensUntilCeiling = Math.max(0, ceilingTokens - tokens);
	return [
		"<context-planning-advisory>",
		`Context usage is ${formatTokens(tokens)} / ${formatTokens(contextWindow)} tokens (${percent.toFixed(1)}%, ~${formatTokens(tokensUntilCeiling)} tokens before the 80% working ceiling).`,
		"Planning state: wrap-up.",
		"Wrap-up planning is active. Prefer finishing the current coherent unit and documenting remaining work over expanding scope. Divide remaining work into bounded future-agent or future-subagent packets.",
		"This advisory is planning input only and does not authorize compaction, TODO edits, session switching, or subagent execution.",
		"</context-planning-advisory>",
	].join("\n");
}

export function resolveStatePath(artifactDirectoryPath) {
	if (typeof artifactDirectoryPath !== "string" || !artifactDirectoryPath.trim()) {
		return null;
	}
	return path.join(artifactDirectoryPath, "scratch", STATE_FILENAME);
}

export function loadState(statePath) {
	if (!statePath) return { ...DEFAULT_STATE };
	try {
		const parsed = JSON.parse(readFileSync(statePath, "utf8"));
		if (!parsed || typeof parsed !== "object") {
			return { ...DEFAULT_STATE };
		}
		const lastReceiptStepIndex =
			typeof parsed.lastReceiptStepIndex === "number" &&
			Number.isFinite(parsed.lastReceiptStepIndex)
				? parsed.lastReceiptStepIndex
				: null;
		const lastAdvisoryBucket =
			parsed.lastAdvisoryBucket === "50" || parsed.lastAdvisoryBucket === "80"
				? parsed.lastAdvisoryBucket
				: null;
		return { lastReceiptStepIndex, lastAdvisoryBucket };
	} catch {
		return { ...DEFAULT_STATE };
	}
}

export function saveStateAtomic(statePath, state) {
	if (!statePath) return;
	const dir = path.dirname(statePath);
	mkdirSync(dir, { recursive: true });
	const tmpPath = `${statePath}.${process.pid}.${Date.now()}.tmp`;
	try {
		writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
		renameSync(tmpPath, statePath);
	} catch (error) {
		try {
			unlinkSync(tmpPath);
		} catch {
			// Ignore cleanup failure.
		}
		throw error;
	}
}

export function processPreInvocation(payload, { now = new Date(), env = process.env } = {}) {
	if (!payload || typeof payload !== "object" || payload.invocationNum !== 0) {
		return {};
	}

	const statePath = resolveStatePath(payload.artifactDirectoryPath);
	const prevState = loadState(statePath);
	const nextState = { ...prevState };

	const contextWindow = resolveContextWindow(payload.modelName, env);
	const entries = readTranscriptTail(payload.transcriptPath);
	const { previousTurn, latestContext } = analyzeTranscript(entries, contextWindow);

	let receiptLine = null;
	if (
		previousTurn &&
		(prevState.lastReceiptStepIndex === null ||
			previousTurn.stepIndex > prevState.lastReceiptStepIndex)
	) {
		receiptLine = formatReceipt(previousTurn);
		nextState.lastReceiptStepIndex = previousTurn.stepIndex;
	}

	const timeRule = formatTimeRule(now);
	const userMarkdown = receiptLine ? `${receiptLine}\n${timeRule}` : timeRule;

	const injectSteps = [
		{
			systemMessage: {
				systemMessage: "",
				metadata: {
					user_markdown: userMarkdown,
				},
			},
		},
	];

	if (latestContext) {
		const bucket = advisoryBucketForPercent(latestContext.percent);
		if (bucket === null) {
			nextState.lastAdvisoryBucket = null;
		} else if (bucket !== prevState.lastAdvisoryBucket) {
			injectSteps.push({
				systemMessage: {
					systemMessage: buildContextAdvisory(latestContext, bucket),
				},
			});
			nextState.lastAdvisoryBucket = bucket;
		}
	}

	const stateChanged =
		nextState.lastReceiptStepIndex !== prevState.lastReceiptStepIndex ||
		nextState.lastAdvisoryBucket !== prevState.lastAdvisoryBucket;
	if (statePath && stateChanged) {
		try {
			saveStateAtomic(statePath, nextState);
		} catch {
			// State persistence failure should never block the turn.
		}
	}

	return injectSteps.length > 0 ? { injectSteps } : {};
}
