/**
 * Pure helpers for the Antigravity Herdr summary plugin.
 *
 * Mirrors the parsing, sketching, and throttling behavior of Pi's
 * conversation-summary.ts and lib/herdr-title.ts without external dependencies.
 */
import path from "node:path";

export const APP_TITLE_LABEL = "antigravity.title";
export const STATE_FILENAME = "herdr-summary.json";

export const PRIMARY_SUMMARY_PROVIDER = "openrouter";
export const PRIMARY_SUMMARY_MODEL_ID = "deepseek/deepseek-v4-flash";
export const FALLBACK_SUMMARY_PROVIDER = "openai";
export const FALLBACK_SUMMARY_MODEL_ID = "gpt-6-luna";

export const MIN_TURNS_BETWEEN_UPDATES = 2;
export const MIN_MS_BETWEEN_UPDATES = 60_000;
export const MAX_AUTOMATIC_SUMMARIES_PER_SESSION = 25;
export const SUMMARY_TIMEOUT_MS = 20_000;
export const GENERATING_STALE_MS = 30_000;

export const MAX_SKETCH_MESSAGES = 40;
export const MAX_SKETCH_CHARS = 12_000;
export const MAX_MESSAGE_SNIPPET_CHARS = 300;
export const MAX_AGENT_TITLE_CHARS = 80;
export const MAX_SUMMARY_CHARS = 120;

const SAFE_ID_RE = /^[A-Za-z0-9._-]+$/;

export function collapseWhitespace(value) {
	return String(value ?? "")
		.replace(/\s+/g, " ")
		.trim();
}

export function cleanPhrase(value, maxChars) {
	return collapseWhitespace(value)
		.replace(/^[-*\s]+/, "")
		.replace(/^['"`]+|['"`]+$/g, "")
		.replace(/[.!?]+$/g, "")
		.slice(0, maxChars)
		.trim();
}

export function truncatePhrase(value, maxChars) {
	const text = collapseWhitespace(value);
	if (text.length <= maxChars) return text;

	const slice = text.slice(0, Math.max(0, maxChars - 1));
	const lastSpace = slice.lastIndexOf(" ");
	const base = (
		lastSpace > maxChars * 0.5 ? slice.slice(0, lastSpace) : slice
	).trimEnd();
	return `${base}…`;
}

export function parseSummaryResponse(raw) {
	const text = String(raw ?? "").trim();
	if (!text) return {};

	const titleMatch = text.match(/^title\s*:\s*(.+)$/im);
	const summaryMatch = text.match(/^summary\s*:\s*(.+)$/im);

	if (!titleMatch && !summaryMatch) {
		const summary = cleanPhrase(text, MAX_SUMMARY_CHARS);
		return summary ? { summary } : {};
	}

	const title = titleMatch
		? cleanPhrase(titleMatch[1], MAX_AGENT_TITLE_CHARS)
		: "";
	const summary = summaryMatch
		? cleanPhrase(summaryMatch[1], MAX_SUMMARY_CHARS)
		: "";

	return {
		...(title ? { title } : {}),
		...(summary ? { summary } : {}),
	};
}

export function stripUserPromptMetadata(content) {
	const raw = String(content ?? "");
	const requestMatches = [...raw.matchAll(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/g)];
	if (requestMatches.length > 0) {
		return requestMatches
			.map((match) => match[1].trim())
			.filter(Boolean)
			.join("\n\n");
	}
	return raw
		.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, "")
		.replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, "")
		.trim();
}

export function parseTranscriptEntries(jsonlText) {
	const messages = [];
	for (const line of String(jsonlText ?? "").split("\n")) {
		if (!line.trim()) continue;
		let entry;
		try {
			entry = JSON.parse(line);
		} catch {
			continue;
		}
		if (!entry || typeof entry !== "object") continue;

		if (entry.type === "USER_INPUT" && typeof entry.content === "string") {
			const text = stripUserPromptMetadata(entry.content).trim();
			if (text) messages.push({ role: "user", text });
			continue;
		}

		if (entry.type === "PLANNER_RESPONSE" && typeof entry.content === "string") {
			const text = entry.content.trim();
			if (text) messages.push({ role: "assistant", text });
		}
	}
	return messages;
}

export function countAssistantMessages(messages) {
	return (messages ?? []).filter((message) => message?.role === "assistant").length;
}

export function buildSketch(messages) {
	const lines = [];
	for (const message of messages ?? []) {
		if (message?.role !== "user" && message?.role !== "assistant") continue;
		const text = String(message.text ?? "").trim();
		if (!text) continue;

		const snippet =
			text.length > MAX_MESSAGE_SNIPPET_CHARS
				? `${text.slice(0, MAX_MESSAGE_SNIPPET_CHARS)}…`
				: text;
		lines.push(`${message.role === "user" ? "User" : "Assistant"}: ${snippet}`);
	}

	const selected = [];
	let size = 0;

	for (let index = lines.length - 1; index >= 0; index -= 1) {
		if (selected.length >= MAX_SKETCH_MESSAGES) break;

		const line = lines[index];
		const nextSize = size + line.length + (selected.length > 0 ? 2 : 0);
		if (nextSize > MAX_SKETCH_CHARS && selected.length > 0) break;

		selected.unshift(
			line.length > MAX_SKETCH_CHARS
				? `${line.slice(0, MAX_SKETCH_CHARS)}…`
				: line,
		);
		size = nextSize;
	}

	if (selected.length < lines.length) {
		selected.unshift(
			`[${lines.length - selected.length} earlier messages omitted]`,
		);
	}

	return selected.join("\n\n");
}

export function buildSummaryPrompt(sketch) {
	return [
		"Return two labeled lines describing the conversation below.",
		"TITLE: an effective, unique-ish, but primarily identifiable title in 3-6 words, useful for finding the session later.",
		"SUMMARY: a very short summary in 8-15 words focused on the main task or goal.",
		"No quotes and no trailing punctuation. Use exactly the labels TITLE: and SUMMARY:. No preamble.",
		"",
		"<conversation>",
		sketch,
		"</conversation>",
	].join("\n");
}

export function isGenerating(state, now = Date.now()) {
	const startedAt = Number(state?.generatingAt);
	return Number.isFinite(startedAt) && startedAt > 0 && now - startedAt < GENERATING_STALE_MS;
}

export function shouldGenerateSummary(state, turnCount, now = Date.now()) {
	if (!Number.isFinite(turnCount) || turnCount < 1) return false;
	if (isGenerating(state, now)) return false;

	const currentSummary = typeof state?.summary === "string" && state.summary.trim();
	const lastSummaryAtTurn = Number(state?.lastSummaryAtTurn ?? 0);
	if (currentSummary && turnCount - lastSummaryAtTurn < MIN_TURNS_BETWEEN_UPDATES) {
		return false;
	}

	const automaticSummaryCount = Number(state?.automaticSummaryCount ?? 0);
	if (automaticSummaryCount >= MAX_AUTOMATIC_SUMMARIES_PER_SESSION) {
		return false;
	}

	const lastAttemptAt = Number(state?.lastAttemptAt ?? 0);
	if (lastAttemptAt > 0 && now - lastAttemptAt < MIN_MS_BETWEEN_UPDATES) {
		return false;
	}

	return true;
}

export function stateFilePath({
	conversationId,
	artifactDirectoryPath,
	appDataDir,
	homeDir,
}) {
	if (typeof artifactDirectoryPath === "string" && artifactDirectoryPath.trim()) {
		return path.join(artifactDirectoryPath.trim(), "scratch", STATE_FILENAME);
	}
	if (typeof conversationId !== "string" || !SAFE_ID_RE.test(conversationId)) {
		return undefined;
	}
	const root =
		(typeof appDataDir === "string" && appDataDir.trim()) ||
		(typeof homeDir === "string" && homeDir.trim()
			? path.join(homeDir.trim(), ".gemini", "antigravity-cli")
			: undefined);
	if (!root) return undefined;
	return path.join(root, "brain", conversationId, "scratch", STATE_FILENAME);
}

export function detectManualTitle(annotationsTitle, state) {
	const cleaned = cleanPhrase(annotationsTitle, MAX_AGENT_TITLE_CHARS);
	if (!cleaned) return undefined;

	const lastPublished = cleanPhrase(state?.lastConversationTitle, MAX_AGENT_TITLE_CHARS);
	if (lastPublished && cleaned === lastPublished) return undefined;

	return cleaned;
}

export function formatStatusLine(state, now = Date.now()) {
	const summary = typeof state?.summary === "string" ? state.summary.trim() : "";
	const generating = isGenerating(state, now);

	if (summary) {
		return generating ? `${summary} ↻` : summary;
	}
	if (generating) {
		return "(generating summary...)";
	}
	return "(awaiting first exchange)";
}
