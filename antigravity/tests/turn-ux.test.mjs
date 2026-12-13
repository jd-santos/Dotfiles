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

import {
	STATE_FILENAME,
	advisoryBucketForPercent,
	analyzeTranscript,
	formatCount,
	formatElapsed,
	formatReceipt,
	formatTimeRule,
	processPreInvocation,
	readTranscriptTail,
	resolveContextWindow,
} from "../.gemini/config/plugins/turn-ux/lib/turn-ux.mjs";

const pluginDir = fileURLToPath(
	new URL("../.gemini/config/plugins/turn-ux", import.meta.url),
);
const hookScript = path.join(pluginDir, "hook.mjs");

function withTempDir(fn) {
	const dir = mkdtempSync(path.join(os.tmpdir(), "agy-turn-ux-test-"));
	try {
		return fn(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

function writeTranscript(filePath, entries) {
	const content = `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`;
	writeFileSync(filePath, content, "utf8");
}

function assertStrictPreInvocationSchema(result) {
	assert.equal(typeof result, "object");
	assert.notEqual(result, null);
	const allowedTopKeys = new Set(["injectSteps", "terminationBehavior"]);
	for (const key of Object.keys(result)) {
		assert.ok(allowedTopKeys.has(key), `Unexpected top-level key: ${key}`);
	}

	if ("injectSteps" in result) {
		assert.ok(Array.isArray(result.injectSteps));
		for (const step of result.injectSteps) {
			assert.equal(typeof step, "object");
			assert.notEqual(step, null);
			const stepKeys = Object.keys(step);
			assert.deepEqual(stepKeys, ["systemMessage"]);
			const msg = step.systemMessage;
			assert.equal(typeof msg, "object");
			assert.notEqual(msg, null);
			assert.equal(typeof msg.systemMessage, "string");
			for (const msgKey of Object.keys(msg)) {
				assert.ok(
					msgKey === "systemMessage" || msgKey === "metadata",
					`Unexpected systemMessage key: ${msgKey}`,
				);
			}
			if ("metadata" in msg) {
				assert.equal(typeof msg.metadata, "object");
				assert.notEqual(msg.metadata, null);
				assert.equal(typeof msg.metadata.user_markdown, "string");
			}
		}
	}
}

test("plugin.json and hooks.json match Antigravity plugin/hook contract", () => {
	const pluginJson = JSON.parse(readFileSync(path.join(pluginDir, "plugin.json"), "utf8"));
	assert.deepEqual(pluginJson, { name: "turn-ux" });

	const hooksJson = JSON.parse(readFileSync(path.join(pluginDir, "hooks.json"), "utf8"));
	assert.deepEqual(hooksJson, {
		"turn-ux": {
			PreInvocation: [
				{
					type: "command",
					command: "node ./hook.mjs",
					timeout: 5,
				},
			],
		},
	});
});

test("skips immediately with {} when invocationNum > 0 or missing", () => {
	withTempDir((dir) => {
		const transcriptPath = path.join(dir, "transcript.jsonl");
		const artifactDir = path.join(dir, "artifacts");
		writeTranscript(transcriptPath, [
			{
				type: "USER_INPUT",
				step_index: 0,
				created_at: "2026-12-12T19:45:00.000Z",
			},
			{
				type: "PLANNER_RESPONSE",
				step_index: 1,
				created_at: "2026-12-12T19:45:14.000Z",
				input_tokens: 180_000,
				output_tokens: 1_200,
				cache_read_tokens: 0,
			},
		]);

		const res1 = processPreInvocation({
			invocationNum: 1,
			transcriptPath,
			artifactDirectoryPath: artifactDir,
			modelName: "claude-sonnet-4-6",
		});
		assert.deepEqual(res1, {});
		assertStrictPreInvocationSchema(res1);

		const resMissing = processPreInvocation({
			transcriptPath,
			artifactDirectoryPath: artifactDir,
			modelName: "claude-sonnet-4-6",
		});
		assert.deepEqual(resMissing, {});
		assertStrictPreInvocationSchema(resMissing);
	});
});

test("resolveContextWindow handles known models, env override, and unknown models", () => {
	assert.equal(resolveContextWindow("gemini-3-pro", {}), 1_000_000);
	assert.equal(resolveContextWindow("claude-opus-4-6", {}), 200_000);
	assert.equal(resolveContextWindow("gpt-6-codex", {}), 272_000);
	assert.equal(resolveContextWindow("gpt-6", {}), 272_000);
	assert.equal(resolveContextWindow("auto", {}), null);
	assert.equal(resolveContextWindow("unknown-model", {}), null);
	assert.equal(
		resolveContextWindow("unknown-model", { AGY_CONTEXT_WINDOW: "128000" }),
		128_000,
	);
	assert.equal(
		resolveContextWindow("claude-opus-4-6", { AGY_CONTEXT_WINDOW: "500000" }),
		500_000,
	);
});

test("formatTimeRule, formatElapsed, formatCount, and formatReceipt format compactly", () => {
	const fixedLocal = new Date(2026, 11, 12, 19, 46, 0);
	assert.equal(formatTimeRule(fixedLocal), "── 19:46 ────────────────────");

	const earlyMorning = new Date(2026, 11, 12, 7, 5, 0);
	assert.equal(formatTimeRule(earlyMorning), "── 07:05 ────────────────────");

	assert.equal(formatElapsed(14_000), "14s");
	assert.equal(formatElapsed(125_000), "2m 05s");
	assert.equal(formatElapsed(3_660_000), "1h 01m");

	assert.equal(formatCount(850), "850");
	assert.equal(formatCount(1_200), "1.2k");
	assert.equal(formatCount(2_000), "2k");

	assert.equal(
		formatReceipt({
			elapsedMs: 14_000,
			outputTokens: 1_200,
			cachePercent: 91,
			contextPercent: 38.2,
		}),
		"✓ 14s · 1.2k out · cache 91% · ctx 38%",
	);
});

test("computes previous-turn receipt across multi-step turn and is idempotent across calls", () => {
	withTempDir((dir) => {
		const transcriptPath = path.join(dir, "transcript.jsonl");
		const artifactDir = path.join(dir, "artifacts");
		const now = new Date(2026, 11, 12, 19, 46, 0);

		writeTranscript(transcriptPath, [
			{
				type: "USER_INPUT",
				step_index: 0,
				created_at: "2026-12-12T19:45:00.000Z",
				content: "Implement feature",
			},
			{
				type: "PLANNER_RESPONSE",
				step_index: 1,
				created_at: "2026-12-12T19:45:06.000Z",
				input_tokens: 8_000,
				output_tokens: 400,
				cache_read_tokens: 50_000,
			},
			{
				type: "GENERIC",
				step_index: 2,
				content: "tool result",
			},
			{
				type: "PLANNER_RESPONSE",
				step_index: 3,
				created_at: "2026-12-12T19:45:14.000Z",
				input_tokens: 6_840,
				output_tokens: 800,
				cache_read_tokens: 69_160,
			},
			{
				type: "USER_INPUT",
				step_index: 4,
				created_at: "2026-12-12T19:46:00.000Z",
				content: "Next question",
			},
		]);

		const payload = {
			invocationNum: 0,
			initialNumSteps: 5,
			transcriptPath,
			artifactDirectoryPath: artifactDir,
			modelName: "claude-sonnet-4-6",
		};

		// First call: emits receipt + timestamped rule.
		const first = processPreInvocation(payload, { now, env: {} });
		assertStrictPreInvocationSchema(first);
		assert.equal(first.injectSteps.length, 1);
		assert.equal(first.injectSteps[0].systemMessage.systemMessage, "");
		assert.equal(
			first.injectSteps[0].systemMessage.metadata.user_markdown,
			"✓ 14s · 1.2k out · cache 91% · ctx 38%\n── 19:46 ────────────────────",
		);

		// State persisted atomically under <artifactDirectoryPath>/scratch/turn-ux-state.json.
		const statePath = path.join(artifactDir, "scratch", STATE_FILENAME);
		const savedState = JSON.parse(readFileSync(statePath, "utf8"));
		assert.deepEqual(savedState, {
			lastReceiptStepIndex: 3,
			lastAdvisoryBucket: null,
		});

		// Second call with same transcript: receipt is NOT duplicated; only rule is emitted.
		const second = processPreInvocation(payload, { now, env: {} });
		assertStrictPreInvocationSchema(second);
		assert.equal(second.injectSteps.length, 1);
		assert.equal(
			second.injectSteps[0].systemMessage.metadata.user_markdown,
			"── 19:46 ────────────────────",
		);
	});
});

test("injects 50% and 80% context advisories, debounces repeats, and resets after compaction", () => {
	withTempDir((dir) => {
		const transcriptPath = path.join(dir, "transcript.jsonl");
		const artifactDir = path.join(dir, "artifacts");
		const now = new Date(2026, 11, 12, 20, 0, 0);

		const makePayload = () => ({
			invocationNum: 0,
			transcriptPath,
			artifactDirectoryPath: artifactDir,
			modelName: "claude-sonnet-4-6", // 200_000 context window
		});

		// 1. 55% usage (110k / 200k) -> triggers "50" wrap-up advisory.
		writeTranscript(transcriptPath, [
			{ type: "USER_INPUT", step_index: 0, created_at: "2026-12-12T19:50:00.000Z" },
			{
				type: "PLANNER_RESPONSE",
				step_index: 1,
				created_at: "2026-12-12T19:50:10.000Z",
				input_tokens: 10_000,
				cache_read_tokens: 100_000,
				output_tokens: 500,
			},
		]);
		const at55 = processPreInvocation(makePayload(), { now, env: {} });
		assertStrictPreInvocationSchema(at55);
		assert.equal(at55.injectSteps.length, 2);
		assert.match(
			at55.injectSteps[1].systemMessage.systemMessage,
			/<context-planning-advisory>[\s\S]*55\.0%[\s\S]*Planning state: wrap-up\.[\s\S]*<\/context-planning-advisory>/,
		);

		// 2. 62% usage (still in "50" bucket) -> debounced, no duplicate advisory.
		writeTranscript(transcriptPath, [
			{ type: "USER_INPUT", step_index: 2, created_at: "2026-12-12T19:52:00.000Z" },
			{
				type: "PLANNER_RESPONSE",
				step_index: 3,
				created_at: "2026-12-12T19:52:08.000Z",
				input_tokens: 14_000,
				cache_read_tokens: 110_000,
				output_tokens: 600,
			},
		]);
		const at62 = processPreInvocation(makePayload(), { now, env: {} });
		assertStrictPreInvocationSchema(at62);
		assert.equal(at62.injectSteps.length, 1);

		// 3. 84% usage (168k / 200k) -> escalates to "80" stop advisory.
		writeTranscript(transcriptPath, [
			{ type: "USER_INPUT", step_index: 4, created_at: "2026-12-12T19:54:00.000Z" },
			{
				type: "PLANNER_RESPONSE",
				step_index: 5,
				created_at: "2026-12-12T19:54:12.000Z",
				input_tokens: 18_000,
				cache_read_tokens: 150_000,
				output_tokens: 700,
			},
		]);
		const at84 = processPreInvocation(makePayload(), { now, env: {} });
		assertStrictPreInvocationSchema(at84);
		assert.equal(at84.injectSteps.length, 2);
		assert.match(
			at84.injectSteps[1].systemMessage.systemMessage,
			/<context-planning-advisory>[\s\S]*84\.0%[\s\S]*Planning state: stop\.[\s\S]*Do not start new work[\s\S]*<\/context-planning-advisory>/,
		);

		// 4. 88% usage (still "80" bucket) -> debounced.
		writeTranscript(transcriptPath, [
			{ type: "USER_INPUT", step_index: 6, created_at: "2026-12-12T19:56:00.000Z" },
			{
				type: "PLANNER_RESPONSE",
				step_index: 7,
				created_at: "2026-12-12T19:56:05.000Z",
				input_tokens: 16_000,
				cache_read_tokens: 160_000,
				output_tokens: 300,
			},
		]);
		const at88 = processPreInvocation(makePayload(), { now, env: {} });
		assertStrictPreInvocationSchema(at88);
		assert.equal(at88.injectSteps.length, 1);

		// 5. After compaction, usage drops to 25% (50k / 200k) -> resets bucket to null.
		writeTranscript(transcriptPath, [
			{ type: "USER_INPUT", step_index: 8, created_at: "2026-12-12T19:58:00.000Z" },
			{
				type: "PLANNER_RESPONSE",
				step_index: 9,
				created_at: "2026-12-12T19:58:04.000Z",
				input_tokens: 10_000,
				cache_read_tokens: 40_000,
				output_tokens: 200,
			},
		]);
		const afterCompaction = processPreInvocation(makePayload(), { now, env: {} });
		assertStrictPreInvocationSchema(afterCompaction);
		assert.equal(afterCompaction.injectSteps.length, 1);

		const stateAfterCompaction = JSON.parse(
			readFileSync(path.join(artifactDir, "scratch", STATE_FILENAME), "utf8"),
		);
		assert.equal(stateAfterCompaction.lastAdvisoryBucket, null);

		// 6. Rises back to 52% -> triggers "50" advisory again!
		writeTranscript(transcriptPath, [
			{ type: "USER_INPUT", step_index: 10, created_at: "2026-12-12T19:59:00.000Z" },
			{
				type: "PLANNER_RESPONSE",
				step_index: 11,
				created_at: "2026-12-12T19:59:06.000Z",
				input_tokens: 14_000,
				cache_read_tokens: 90_000,
				output_tokens: 400,
			},
		]);
		const reTriggered = processPreInvocation(makePayload(), { now, env: {} });
		assertStrictPreInvocationSchema(reTriggered);
		assert.equal(reTriggered.injectSteps.length, 2);
		assert.match(
			reTriggered.injectSteps[1].systemMessage.systemMessage,
			/Planning state: wrap-up\./,
		);
	});
});

test("skips advisory and ctx % when model context window is unknown", () => {
	withTempDir((dir) => {
		const transcriptPath = path.join(dir, "transcript.jsonl");
		const artifactDir = path.join(dir, "artifacts");
		const now = new Date(2026, 11, 12, 19, 46, 0);

		writeTranscript(transcriptPath, [
			{ type: "USER_INPUT", step_index: 0, created_at: "2026-12-12T19:45:00.000Z" },
			{
				type: "PLANNER_RESPONSE",
				step_index: 1,
				created_at: "2026-12-12T19:45:10.000Z",
				input_tokens: 50_000,
				cache_read_tokens: 150_000,
				output_tokens: 500,
			},
		]);

		const res = processPreInvocation(
			{
				invocationNum: 0,
				transcriptPath,
				artifactDirectoryPath: artifactDir,
				modelName: "auto",
			},
			{ now, env: {} },
		);
		assertStrictPreInvocationSchema(res);
		assert.equal(res.injectSteps.length, 1);
		assert.equal(
			res.injectSteps[0].systemMessage.metadata.user_markdown,
			"✓ 10s · 500 out · cache 75%\n── 19:46 ────────────────────",
		);
	});
});

test("readTranscriptTail cleanly drops partial leading line on large files", () => {
	withTempDir((dir) => {
		const transcriptPath = path.join(dir, "transcript.jsonl");
		const padding = "x".repeat(400);
		writeTranscript(transcriptPath, [
			{ type: "USER_INPUT", step_index: 0, content: padding },
			{ type: "PLANNER_RESPONSE", step_index: 1, output_tokens: 123 },
		]);

		const entries = readTranscriptTail(transcriptPath, 120);
		assert.equal(entries.length, 1);
		assert.equal(entries[0].type, "PLANNER_RESPONSE");
		assert.equal(entries[0].output_tokens, 123);
	});
});

test("advisoryBucketForPercent thresholds", () => {
	assert.equal(advisoryBucketForPercent(49.9), null);
	assert.equal(advisoryBucketForPercent(50), "50");
	assert.equal(advisoryBucketForPercent(79.9), "50");
	assert.equal(advisoryBucketForPercent(80), "80");
	assert.equal(advisoryBucketForPercent(100), "80");
});

test("analyzeTranscript handles empty transcript cleanly", () => {
	assert.deepEqual(analyzeTranscript([], 200_000), {
		previousTurn: null,
		latestContext: null,
	});
});

test("CLI hook.mjs runs through a symlink, short-circuits on invocationNum > 0, and fails open", () => {
	withTempDir((dir) => {
		const linkDir = path.join(dir, "stowed-plugin");
		mkdirSync(linkDir, { recursive: true });
		const symlinkPath = path.join(linkDir, "hook.mjs");
		symlinkSync(hookScript, symlinkPath);

		const transcriptPath = path.join(dir, "transcript.jsonl");
		const artifactDir = path.join(dir, "artifacts");
		writeTranscript(transcriptPath, [
			{ type: "USER_INPUT", step_index: 0, created_at: "2026-12-12T19:45:00.000Z" },
			{
				type: "PLANNER_RESPONSE",
				step_index: 1,
				created_at: "2026-12-12T19:45:12.000Z",
				input_tokens: 20_000,
				cache_read_tokens: 100_000,
				output_tokens: 1_500,
			},
		]);

		// invocationNum === 0 -> injects user_markdown + 60% wrap-up advisory (120k/200k).
		const out0 = execFileSync(process.execPath, [symlinkPath], {
			input: JSON.stringify({
				conversationId: "conv-1",
				invocationNum: 0,
				initialNumSteps: 2,
				transcriptPath,
				artifactDirectoryPath: artifactDir,
				modelName: "claude-sonnet-4-6",
			}),
			encoding: "utf8",
		});
		const parsed0 = JSON.parse(out0);
		assertStrictPreInvocationSchema(parsed0);
		assert.equal(parsed0.injectSteps.length, 2);
		assert.match(
			parsed0.injectSteps[0].systemMessage.metadata.user_markdown,
			/^✓ 12s · 1\.5k out · cache 83% · ctx 60%\n── \d{2}:\d{2} ────────────────────$/,
		);
		assert.match(
			parsed0.injectSteps[1].systemMessage.systemMessage,
			/Planning state: wrap-up\./,
		);

		// invocationNum === 1 -> immediate {}.
		const out1 = execFileSync(process.execPath, [symlinkPath], {
			input: JSON.stringify({
				conversationId: "conv-1",
				invocationNum: 1,
				initialNumSteps: 3,
				transcriptPath,
				artifactDirectoryPath: artifactDir,
				modelName: "claude-sonnet-4-6",
			}),
			encoding: "utf8",
		});
		assert.deepEqual(JSON.parse(out1), {});

		// Malformed stdin -> fail open with {} and exit 0.
		const outBad = execFileSync(process.execPath, [symlinkPath], {
			input: "{not valid json",
			encoding: "utf8",
		});
		assert.deepEqual(JSON.parse(outBad), {});
	});
});
