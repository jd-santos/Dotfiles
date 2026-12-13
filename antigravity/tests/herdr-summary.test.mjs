import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	mkdtempSync,
	mkdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { renderStatusLine } from "../.gemini/antigravity-cli/statusline.mjs";
import { shouldSpawnWorker } from "../.gemini/config/plugins/herdr-summary/hook.mjs";
import {
	APP_TITLE_LABEL,
	MAX_AUTOMATIC_SUMMARIES_PER_SESSION,
	MIN_MS_BETWEEN_UPDATES,
	buildSketch,
	countAssistantMessages,
	detectManualTitle,
	parseSummaryResponse,
	parseTranscriptEntries,
	shouldGenerateSummary,
	stripUserPromptMetadata,
} from "../.gemini/config/plugins/herdr-summary/lib/summary.mjs";
import { runWorker } from "../.gemini/config/plugins/herdr-summary/worker.mjs";

const statuslineScript = fileURLToPath(
	new URL("../.gemini/antigravity-cli/statusline.mjs", import.meta.url),
);

async function withTempDir(fn) {
	const dir = mkdtempSync(path.join(os.tmpdir(), "agy-summary-test-"));
	try {
		return await fn(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test("stripUserPromptMetadata extracts USER_REQUEST and strips metadata blocks", () => {
	const wrapped = [
		"<USER_REQUEST>",
		"Configure a rolling summarizer for Herdr",
		"</USER_REQUEST>",
		"<ADDITIONAL_METADATA>",
		"The current local time is: 2026-12-12T19:06:37-06:00.",
		"</ADDITIONAL_METADATA>",
	].join("\n");
	assert.equal(stripUserPromptMetadata(wrapped), "Configure a rolling summarizer for Herdr");
	assert.equal(
		stripUserPromptMetadata("Plain text\n<ADDITIONAL_METADATA>ignored</ADDITIONAL_METADATA>"),
		"Plain text",
	);
});

test("parseTranscriptEntries keeps user inputs and visible assistant replies only", () => {
	const jsonl = [
		JSON.stringify({
			type: "USER_INPUT",
			content: "<USER_REQUEST>\nFix login redirect\n</USER_REQUEST>",
		}),
		JSON.stringify({
			type: "PLANNER_RESPONSE",
			thinking: "Checking files",
			tool_calls: [{ name: "read_file" }],
		}),
		JSON.stringify({
			type: "GENERIC",
			content: "tool output that should be ignored",
		}),
		JSON.stringify({
			type: "PLANNER_RESPONSE",
			content: "I found the redirect issue in auth.ts and fixed it.",
		}),
		"not valid json",
	].join("\n");

	const messages = parseTranscriptEntries(jsonl);
	assert.deepEqual(messages, [
		{ role: "user", text: "Fix login redirect" },
		{ role: "assistant", text: "I found the redirect issue in auth.ts and fixed it." },
	]);
	assert.equal(countAssistantMessages(messages), 1);
	assert.match(buildSketch(messages), /User: Fix login redirect/);
	assert.match(buildSketch(messages), /Assistant: I found the redirect issue/);
});

test("parseSummaryResponse parses labeled TITLE and SUMMARY lines", () => {
	const parsed = parseSummaryResponse(
		"TITLE: Wire Antigravity summary\nSUMMARY: Add rolling Antigravity summaries for Ranchr cards and footer.",
	);
	assert.equal(parsed.title, "Wire Antigravity summary");
	assert.equal(parsed.summary, "Add rolling Antigravity summaries for Ranchr cards and footer");
});

test("shouldGenerateSummary enforces turn, cooldown, lock, and cap guardrails", () => {
	const t0 = 1_000_000;
	assert.equal(shouldGenerateSummary({}, 0, t0), false);
	assert.equal(shouldGenerateSummary({}, 1, t0), true);
	assert.equal(shouldGenerateSummary({ generatingAt: t0 - 5_000 }, 2, t0), false);
	assert.equal(shouldGenerateSummary({ generatingAt: t0 - 40_000 }, 2, t0), true);
	assert.equal(
		shouldGenerateSummary({ summary: "Existing", lastSummaryAtTurn: 2 }, 3, t0),
		false,
	);
	assert.equal(
		shouldGenerateSummary({ summary: "Existing", lastSummaryAtTurn: 2 }, 4, t0),
		true,
	);
	assert.equal(
		shouldGenerateSummary(
			{ summary: "Existing", lastSummaryAtTurn: 1, lastAttemptAt: t0 - 10_000 },
			5,
			t0,
		),
		false,
	);
	assert.equal(
		shouldGenerateSummary(
			{
				summary: "Existing",
				lastSummaryAtTurn: 1,
				lastAttemptAt: t0 - MIN_MS_BETWEEN_UPDATES,
			},
			5,
			t0,
		),
		true,
	);
	assert.equal(
		shouldGenerateSummary(
			{ automaticSummaryCount: MAX_AUTOMATIC_SUMMARIES_PER_SESSION },
			10,
			t0,
		),
		false,
	);
});

test("shouldSpawnWorker guards recursion, continuations, and non-normal stops", () => {
	assert.equal(
		shouldSpawnWorker(
			{ hookEventName: "Stop", transcriptPath: "/tmp/t.jsonl", terminationReason: "NO_TOOL_CALL" },
			{ AGY_SUMMARIZER_ACTIVE: "1" },
		),
		false,
	);
	assert.equal(
		shouldSpawnWorker(
			{ hookEventName: "Stop", transcriptPath: "/tmp/t.jsonl", continuationActive: true },
			{},
		),
		false,
	);
	assert.equal(
		shouldSpawnWorker(
			{ hookEventName: "Stop", transcriptPath: "/tmp/t.jsonl", terminationReason: "USER_CANCELED" },
			{},
		),
		false,
	);
	assert.equal(
		shouldSpawnWorker(
			{ hookEventName: "Stop", transcriptPath: "/tmp/t.jsonl", terminationReason: "NO_TOOL_CALL" },
			{},
		),
		true,
	);
	assert.equal(
		shouldSpawnWorker({ hookEventName: "SessionStart", conversationId: "c1" }, {}),
		true,
	);
});

test("detectManualTitle distinguishes user /rename from our own published title", () => {
	assert.equal(detectManualTitle("", {}), undefined);
	assert.equal(
		detectManualTitle("Wire Herdr summary", { lastConversationTitle: "Wire Herdr summary" }),
		undefined,
	);
	assert.equal(
		detectManualTitle("Custom rename", { lastConversationTitle: "Wire Herdr summary" }),
		"Custom rename",
	);
});

test("worker generates summary, falls back to OpenAI, publishes hc label, and updates conversation title", async () => {
	await withTempDir(async (dir) => {
		const artifactDir = path.join(dir, "brain", "conv-1");
		const transcriptPath = path.join(artifactDir, "transcript.jsonl");
		mkdirSync(artifactDir, { recursive: true });
		writeFileSync(
			transcriptPath,
			[
				JSON.stringify({ type: "USER_INPUT", content: "<USER_REQUEST>\nSet up Antigravity summary\n</USER_REQUEST>" }),
				JSON.stringify({ type: "PLANNER_RESPONSE", content: "Created the plugin and wired Ranchr." }),
			].join("\n"),
		);

		const commands = [];
		const serviceCalls = [];
		const llmCalls = [];

		const runCommand = async (bin, args) => {
			commands.push([bin, args]);
			if (bin === "op") return { code: 0, stdout: "resolved-or-key\n", stderr: "" };
			if (bin === "hc") return { code: 1, stdout: "", stderr: "not on PATH" };
			return { code: 0, stdout: "", stderr: "" };
		};

		const fetchImpl = async (url, init) => {
			const body = JSON.parse(init.body);
			if (url.includes("ConversationService/GetConversation")) {
				serviceCalls.push(["GetConversation", body]);
				return { ok: true, json: async () => ({ id: "conv-1", metadata: {}, annotations: { title: "" } }) };
			}
			if (url.includes("ConversationService/UpdateConversation")) {
				serviceCalls.push(["UpdateConversation", body]);
				return { ok: true, json: async () => ({ id: "conv-1", annotations: body.annotations }) };
			}
			if (url.includes("openrouter.ai")) {
				llmCalls.push(["openrouter", body.model, init.headers.Authorization]);
				return { ok: false, status: 503, json: async () => ({}) };
			}
			if (url.includes("api.openai.com")) {
				llmCalls.push(["openai", body.model, init.headers.Authorization]);
				return {
					ok: true,
					json: async () => ({
						choices: [
							{
								message: {
									content:
										"TITLE: Antigravity Herdr summary plugin\nSUMMARY: Built rolling conversation summaries for Antigravity cards and footer",
								},
							},
						],
					}),
				};
			}
			throw new Error(`Unexpected URL: ${url}`);
		};

		const result = await runWorker(
			{
				hookEventName: "Stop",
				conversationId: "conv-1",
				artifactDirectoryPath: artifactDir,
				transcriptPath,
			},
			{
				env: {
					HC_TERMINAL_ID: "t3q",
					ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:4321",
					ANTIGRAVITY_CSRF_TOKEN: "csrf-test",
					OPENROUTER_API_KEY: "op://vault/openrouter/key",
					OPENAI_API_KEY: "openai-test-key",
				},
				homeDir: dir,
				platform: "darwin",
				now: () => 2_000_000,
				runCommand,
				fetchImpl,
			},
		);

		assert.equal(result.status, "updated");
		assert.equal(result.title, "Antigravity Herdr summary plugin");
		assert.deepEqual(llmCalls, [
			["openrouter", "deepseek/deepseek-v4-flash", "Bearer resolved-or-key"],
			["openai", "gpt-6-luna", "Bearer openai-test-key"],
		]);
		assert.deepEqual(serviceCalls, [
			["GetConversation", { conversationId: "conv-1" }],
			[
				"UpdateConversation",
				{
					conversationId: "conv-1",
					annotations: { title: "Antigravity Herdr summary plugin" },
				},
			],
		]);
		assert.deepEqual(commands.at(-1), [
			path.join(dir, ".local", "bin", "hc"),
			[
				"label",
				"t3q",
				`${APP_TITLE_LABEL}=${JSON.stringify({ title: "Antigravity Herdr summary plugin" })}`,
			],
		]);

		const saved = JSON.parse(
			readFileSync(path.join(artifactDir, "scratch", "herdr-summary.json"), "utf8"),
		);
		assert.equal(saved.summary, "Built rolling conversation summaries for Antigravity cards and footer");
		assert.equal(saved.lastConversationTitle, "Antigravity Herdr summary plugin");
	});
});

test("worker skips child subagents and respects manual /rename titles", async () => {
	await withTempDir(async (dir) => {
		const artifactDir = path.join(dir, "brain", "conv-sub");
		mkdirSync(artifactDir, { recursive: true });
		let hcCalled = false;

		const subResult = await runWorker(
			{ hookEventName: "SessionStart", conversationId: "conv-sub", artifactDirectoryPath: artifactDir },
			{
				env: {
					HC_TERMINAL_ID: "t3q",
					ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:4321",
					ANTIGRAVITY_CSRF_TOKEN: "csrf-test",
				},
				homeDir: dir,
				runCommand: async () => {
					hcCalled = true;
					return { code: 0, stdout: "", stderr: "" };
				},
				fetchImpl: async () => ({
					ok: true,
					json: async () => ({ metadata: { parentConversationId: "conv-parent" } }),
				}),
			},
		);
		assert.equal(subResult.status, "skipped-subagent");
		assert.equal(hcCalled, false);

		// Now test manual /rename preservation on a top-level conversation.
		const mainDir = path.join(dir, "brain", "conv-main");
		const transcriptPath = path.join(mainDir, "transcript.jsonl");
		mkdirSync(path.join(mainDir, "scratch"), { recursive: true });
		writeFileSync(
			transcriptPath,
			[
				JSON.stringify({ type: "USER_INPUT", content: "First question" }),
				JSON.stringify({ type: "PLANNER_RESPONSE", content: "First reply" }),
			].join("\n"),
		);
		writeFileSync(
			path.join(mainDir, "scratch", "herdr-summary.json"),
			JSON.stringify({ lastConversationTitle: "Old auto title" }),
		);

		const updates = [];
		const hcWrites = [];
		const mainResult = await runWorker(
			{
				hookEventName: "Stop",
				conversationId: "conv-main",
				artifactDirectoryPath: mainDir,
				transcriptPath,
			},
			{
				env: {
					HC_TERMINAL_ID: "t3q",
					ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:4321",
					ANTIGRAVITY_CSRF_TOKEN: "csrf-test",
					OPENROUTER_API_KEY: "or-key",
				},
				homeDir: dir,
				now: () => 3_000_000,
				runCommand: async (_bin, args) => {
					hcWrites.push(args);
					return { code: 0, stdout: "", stderr: "" };
				},
				fetchImpl: async (url) => {
					if (url.includes("GetConversation")) {
						return {
							ok: true,
							json: async () => ({
								id: "conv-main",
								metadata: {},
								annotations: { title: "User renamed title" },
							}),
						};
					}
					if (url.includes("UpdateConversation")) {
						updates.push(url);
						return { ok: true, json: async () => ({}) };
					}
					return {
						ok: true,
						json: async () => ({
							choices: [
								{
									message: {
										content: "TITLE: Auto title\nSUMMARY: Updated footer summary text",
									},
								},
							],
						}),
					};
				},
			},
		);

		assert.equal(mainResult.status, "updated");
		assert.equal(mainResult.title, "User renamed title");
		assert.equal(mainResult.summary, "Updated footer summary text");
		assert.equal(updates.length, 0);
		assert.deepEqual(hcWrites.at(-1), [
			"label",
			"t3q",
			`${APP_TITLE_LABEL}=${JSON.stringify({ title: "User renamed title" })}`,
		]);
	});
});

test("SessionStart clears stale labels on a fresh session and restores stored titles", async () => {
	await withTempDir(async (dir) => {
		const freshDir = path.join(dir, "brain", "fresh");
		const writes = [];
		const runCommand = async (_bin, args) => {
			writes.push(args);
			return { code: 0, stdout: "", stderr: "" };
		};

		await runWorker(
			{ hookEventName: "SessionStart", conversationId: "fresh", artifactDirectoryPath: freshDir },
			{ env: { HC_TERMINAL_ID: "t3q" }, homeDir: dir, runCommand },
		);
		assert.deepEqual(writes[0], ["label", "t3q", `${APP_TITLE_LABEL}=`]);

		mkdirSync(path.join(freshDir, "scratch"), { recursive: true });
		writeFileSync(
			path.join(freshDir, "scratch", "herdr-summary.json"),
			JSON.stringify({ title: "Restored title" }),
		);
		await runWorker(
			{ hookEventName: "SessionStart", conversationId: "fresh", artifactDirectoryPath: freshDir },
			{ env: { HC_TERMINAL_ID: "t3q" }, homeDir: dir, runCommand },
		);
		assert.deepEqual(writes[1], [
			"label",
			"t3q",
			`${APP_TITLE_LABEL}=${JSON.stringify({ title: "Restored title" })}`,
		]);
	});
});

test("statusline formats waiting, generating, and cached summaries and works through a symlink", async () => {
	await withTempDir((dir) => {
		const scratch = path.join(dir, "brain", "conv-9", "scratch");
		const env = { ANTIGRAVITY_APP_DATA_DIR: dir };

		assert.equal(
			renderStatusLine({ conversation_id: "conv-9" }, { env, now: 50_000 }),
			"(awaiting first exchange)",
		);

		mkdirSync(scratch, { recursive: true });
		writeFileSync(
			path.join(scratch, "herdr-summary.json"),
			JSON.stringify({ generatingAt: 45_000 }),
		);
		assert.equal(
			renderStatusLine({ conversation_id: "conv-9" }, { env, now: 50_000 }),
			"(generating summary...)",
		);

		writeFileSync(
			path.join(scratch, "herdr-summary.json"),
			JSON.stringify({ summary: "Wire rolling Antigravity summaries", generatingAt: 45_000 }),
		);
		assert.equal(
			renderStatusLine({ conversation_id: "conv-9" }, { env, now: 50_000 }),
			"Wire rolling Antigravity summaries ↻",
		);
		assert.equal(
			renderStatusLine({ conversation_id: "conv-9" }, { env, now: 100_000 }),
			"Wire rolling Antigravity summaries",
		);

		const symlinkPath = path.join(dir, "statusline-link.mjs");
		symlinkSync(statuslineScript, symlinkPath);
		const output = execFileSync(process.execPath, [symlinkPath], {
			input: JSON.stringify({ conversation_id: "conv-9" }),
			env: { ...process.env, ANTIGRAVITY_APP_DATA_DIR: dir },
			encoding: "utf8",
		});
		assert.equal(output.trim(), "Wire rolling Antigravity summaries");
	});
});
