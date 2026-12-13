#!/usr/bin/env node
/**
 * Detached background worker for Antigravity rolling conversation summaries.
 *
 * Reads the conversation transcript, generates a short title + footer summary
 * with the configured primary/fallback model, writes per-conversation state
 * for `statusline.mjs`, updates Herdr Core's `antigravity.title` label for
 * Ranchr, and updates Antigravity's conversation title for `/resume`.
 */
import { execFile as execFileCallback } from "node:child_process";
import {
	mkdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
	APP_TITLE_LABEL,
	FALLBACK_SUMMARY_MODEL_ID,
	FALLBACK_SUMMARY_PROVIDER,
	MAX_AGENT_TITLE_CHARS,
	MAX_SUMMARY_CHARS,
	PRIMARY_SUMMARY_MODEL_ID,
	PRIMARY_SUMMARY_PROVIDER,
	SUMMARY_TIMEOUT_MS,
	buildSketch,
	buildSummaryPrompt,
	cleanPhrase,
	countAssistantMessages,
	detectManualTitle,
	parseSummaryResponse,
	parseTranscriptEntries,
	shouldGenerateSummary,
	stateFilePath,
} from "./lib/summary.mjs";

const execFile = promisify(execFileCallback);
const SERVICE_TIMEOUT_MS = 2_000;
const OP_TIMEOUT_MS = 5_000;
const HC_TIMEOUT_MS = 2_000;

function readState(filePath) {
	if (!filePath) return {};
	try {
		const parsed = JSON.parse(readFileSync(filePath, "utf8"));
		return parsed && typeof parsed === "object" ? parsed : {};
	} catch {
		return {};
	}
}

function writeStateAtomic(filePath, state) {
	if (!filePath) return;
	mkdirSync(path.dirname(filePath), { recursive: true });
	const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
	try {
		writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
		renameSync(tmp, filePath);
	} catch {
		try {
			unlinkSync(tmp);
		} catch {
			// Best effort cleanup.
		}
	}
}

async function defaultRunCommand(bin, args, options = {}) {
	try {
		const { stdout, stderr } = await execFile(bin, args, {
			timeout: options.timeout ?? HC_TIMEOUT_MS,
			maxBuffer: options.maxBuffer ?? 65_536,
			env: options.env ?? process.env,
		});
		return { code: 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") };
	} catch (error) {
		return {
			code: typeof error?.code === "number" ? error.code : 1,
			stdout: String(error?.stdout ?? ""),
			stderr: String(error?.stderr ?? error?.message ?? ""),
		};
	}
}

async function publishHerdrLabel(title, { env, homeDir, runCommand }) {
	const terminalId = env.HC_TERMINAL_ID;
	if (!terminalId) return false;

	const value = title ? JSON.stringify({ title }) : "";
	const args = ["label", terminalId, `${APP_TITLE_LABEL}=${value}`];
	const candidates = [
		env.HC_BIN,
		"hc",
		path.join(homeDir, ".local", "bin", "hc"),
	].filter(Boolean);

	const tried = new Set();
	for (const bin of candidates) {
		if (tried.has(bin)) continue;
		tried.add(bin);
		const result = await runCommand(bin, args, { timeout: HC_TIMEOUT_MS, env });
		if (result.code === 0) return true;
	}
	return false;
}

async function callConversationService(method, body, { env, fetchImpl }) {
	const address = env.ANTIGRAVITY_LS_ADDRESS;
	const csrf = env.ANTIGRAVITY_CSRF_TOKEN;
	if (!address || !csrf) return null;

	try {
		const response = await fetchImpl(
			`http://${address}/product.v1.ConversationService/${method}`,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"Connect-Protocol-Version": "1",
					"x-antigravity-csrf-token": csrf,
				},
				body: JSON.stringify(body),
				signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS),
			},
		);
		if (!response.ok) return null;
		return await response.json();
	} catch {
		return null;
	}
}

async function resolveApiKey(rawValue, { env, platform, runCommand }) {
	const value = typeof rawValue === "string" ? rawValue.trim() : "";
	if (!value) return undefined;
	if (!value.startsWith("op://")) return value;

	const opEnv = { ...env };
	if (
		(env.HC_TERMINAL_ID || env.HERDR_ENV === "1") &&
		platform === "darwin" &&
		opEnv.OP_BIOMETRIC_UNLOCK_ENABLED === undefined
	) {
		opEnv.OP_BIOMETRIC_UNLOCK_ENABLED = "true";
	}

	const result = await runCommand("op", ["read", value], {
		timeout: OP_TIMEOUT_MS,
		env: opEnv,
	});
	if (result.code !== 0) return undefined;
	const resolved = result.stdout.trim();
	return resolved || undefined;
}

function getProviderCandidates(env) {
	return [
		{
			provider: PRIMARY_SUMMARY_PROVIDER,
			modelId: env.AGY_SUMMARY_PRIMARY_MODEL || PRIMARY_SUMMARY_MODEL_ID,
			endpoint:
				env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1/chat/completions",
			rawKey: env.OPENROUTER_API_KEY,
			tokenParam: "max_tokens",
		},
		{
			provider: FALLBACK_SUMMARY_PROVIDER,
			modelId: env.AGY_SUMMARY_FALLBACK_MODEL || FALLBACK_SUMMARY_MODEL_ID,
			endpoint:
				env.OPENAI_BASE_URL || "https://api.openai.com/v1/chat/completions",
			rawKey: env.OPENAI_API_KEY,
			tokenParam: "max_completion_tokens",
		},
	];
}

function extractCompletionText(data) {
	const content = data?.choices?.[0]?.message?.content;
	if (typeof content === "string") return content;
	if (Array.isArray(content)) {
		return content
			.filter((part) => part?.type === "text" && typeof part.text === "string")
			.map((part) => part.text)
			.join("\n");
	}
	return "";
}

async function requestSummary(sketch, { env, platform, runCommand, fetchImpl }) {
	const prompt = buildSummaryPrompt(sketch);
	const errors = [];

	for (const candidate of getProviderCandidates(env)) {
		const apiKey = await resolveApiKey(candidate.rawKey, {
			env,
			platform,
			runCommand,
		});
		if (!apiKey) {
			errors.push(`No API key for ${candidate.provider}/${candidate.modelId}`);
			continue;
		}

		try {
			const response = await fetchImpl(candidate.endpoint, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${apiKey}`,
				},
				body: JSON.stringify({
					model: candidate.modelId,
					messages: [{ role: "user", content: prompt }],
					[candidate.tokenParam]: 128,
				}),
				signal: AbortSignal.timeout(SUMMARY_TIMEOUT_MS),
			});

			if (!response.ok) {
				errors.push(`${candidate.provider}/${candidate.modelId}: HTTP ${response.status}`);
				continue;
			}

			const data = await response.json();
			const rawText = extractCompletionText(data);
			const parsed = parseSummaryResponse(rawText);
			const summary = cleanPhrase(parsed.summary ?? rawText, MAX_SUMMARY_CHARS);
			const title = parsed.title
				? cleanPhrase(parsed.title, MAX_AGENT_TITLE_CHARS)
				: undefined;

			if (!summary && !title) {
				errors.push(`${candidate.provider}/${candidate.modelId}: empty summary`);
				continue;
			}

			return {
				ok: true,
				title: title || cleanPhrase(summary, MAX_AGENT_TITLE_CHARS),
				summary: summary || title,
				model: `${candidate.provider}/${candidate.modelId}`,
			};
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			errors.push(`${candidate.provider}/${candidate.modelId}: ${message}`);
		}
	}

	return {
		ok: false,
		error: errors.at(-1) ?? "summary generation failed",
	};
}

export async function runWorker(payload, deps = {}) {
	if (!payload || typeof payload !== "object") return { status: "ignored" };

	const env = deps.env ?? process.env;
	const now = deps.now ?? Date.now;
	const homeDir = deps.homeDir ?? os.homedir();
	const platform = deps.platform ?? process.platform;
	const runCommand = deps.runCommand ?? defaultRunCommand;
	const fetchImpl = deps.fetchImpl ?? globalThis.fetch;

	const conversationId = payload.conversationId || env.ANTIGRAVITY_CONVERSATION_ID;
	const event = payload.hookEventName;
	const statePath = stateFilePath({
		conversationId,
		artifactDirectoryPath: payload.artifactDirectoryPath,
		appDataDir: env.ANTIGRAVITY_APP_DATA_DIR,
		homeDir,
	});
	const state = readState(statePath);

	// Skip child/subagent conversations so they never overwrite the parent card.
	let conversation = null;
	if (conversationId) {
		conversation = await callConversationService(
			"GetConversation",
			{ conversationId },
			{ env, fetchImpl },
		);
		if (conversation?.metadata?.parentConversationId) {
			return { status: "skipped-subagent" };
		}
	}

	// Respect manual `/rename` changes made by the user.
	let stateDirty = false;
	if (conversation) {
		const annotationsTitle = conversation?.annotations?.title;
		const manualTitle = detectManualTitle(annotationsTitle, state);
		if (manualTitle) {
			if (state.manualTitle !== manualTitle || state.title !== manualTitle) {
				state.manualTitle = manualTitle;
				state.title = manualTitle;
				stateDirty = true;
			}
		} else if (!cleanPhrase(annotationsTitle, MAX_AGENT_TITLE_CHARS) && state.manualTitle) {
			delete state.manualTitle;
			stateDirty = true;
		}
	}

	if (event === "SessionStart") {
		const activeTitle = state.manualTitle || state.title || undefined;
		const published = await publishHerdrLabel(activeTitle, {
			env,
			homeDir,
			runCommand,
		});
		if (published && env.HC_TERMINAL_ID) {
			state.lastPublishedTerminalId = env.HC_TERMINAL_ID;
			stateDirty = true;
		}
		if (stateDirty) writeStateAtomic(statePath, state);
		return { status: "session-start", title: activeTitle ?? null };
	}

	if (event !== "Stop") {
		if (stateDirty) writeStateAtomic(statePath, state);
		return { status: "ignored" };
	}

	const transcriptPath = payload.transcriptPath;
	if (!transcriptPath) {
		if (stateDirty) writeStateAtomic(statePath, state);
		return { status: "no-transcript" };
	}

	let transcriptText = "";
	try {
		transcriptText = readFileSync(transcriptPath, "utf8");
	} catch {
		if (stateDirty) writeStateAtomic(statePath, state);
		return { status: "unreadable-transcript" };
	}

	const messages = parseTranscriptEntries(transcriptText);
	const turnCount = countAssistantMessages(messages);
	const currentTime = now();

	if (!shouldGenerateSummary(state, turnCount, currentTime)) {
		const activeTitle = state.manualTitle || state.title;
		if (
			activeTitle &&
			env.HC_TERMINAL_ID &&
			(stateDirty || state.lastPublishedTerminalId !== env.HC_TERMINAL_ID)
		) {
			const published = await publishHerdrLabel(activeTitle, {
				env,
				homeDir,
				runCommand,
			});
			if (published) {
				state.lastPublishedTerminalId = env.HC_TERMINAL_ID;
				stateDirty = true;
			}
		}
		if (stateDirty) writeStateAtomic(statePath, state);
		return { status: "throttled", turnCount };
	}

	const sketch = buildSketch(messages);
	if (!sketch.trim()) {
		if (stateDirty) writeStateAtomic(statePath, state);
		return { status: "empty-sketch" };
	}

	state.generatingAt = currentTime;
	state.lastAttemptAt = currentTime;
	writeStateAtomic(statePath, state);

	const result = await requestSummary(sketch, {
		env,
		platform,
		runCommand,
		fetchImpl,
	});

	if (!result.ok) {
		state.generatingAt = null;
		state.lastError = result.error;
		writeStateAtomic(statePath, state);
		return { status: "error", error: result.error };
	}

	const effectiveTitle = state.manualTitle || result.title || result.summary;
	state.summary = result.summary;
	state.title = effectiveTitle;
	state.turnCount = turnCount;
	state.lastSummaryAtTurn = turnCount;
	state.automaticSummaryCount = Number(state.automaticSummaryCount ?? 0) + 1;
	state.generatedAt = now();
	state.generatingAt = null;
	state.lastError = null;
	state.model = result.model;

	if (!state.manualTitle && conversationId && effectiveTitle) {
		const updated = await callConversationService(
			"UpdateConversation",
			{
				conversationId,
				annotations: { title: effectiveTitle },
			},
			{ env, fetchImpl },
		);
		if (updated) {
			state.lastConversationTitle = effectiveTitle;
		}
	}

	if (env.HC_TERMINAL_ID && effectiveTitle) {
		const published = await publishHerdrLabel(effectiveTitle, {
			env,
			homeDir,
			runCommand,
		});
		if (published) {
			state.lastPublishedTerminalId = env.HC_TERMINAL_ID;
		}
	}

	writeStateAtomic(statePath, state);
	return {
		status: "updated",
		title: effectiveTitle,
		summary: result.summary,
		turnCount,
	};
}

async function main() {
	const raw = process.env.AGY_SUMMARY_PAYLOAD;
	if (!raw) return;
	try {
		const payload = JSON.parse(raw);
		await runWorker(payload);
	} catch {
		// Background worker errors are silent so they never disrupt the terminal.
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
