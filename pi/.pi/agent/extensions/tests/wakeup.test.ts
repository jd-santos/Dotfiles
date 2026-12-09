import assert from "node:assert/strict";
import test from "node:test";

import {
	appendTail,
	formatDuration,
	formatPendingList,
	formatWakeMessage,
	MAX_PENDING_WAKEUPS,
	validateWakeupRequest,
} from "../lib/wakeup.ts";

test("accepts a timer or a command wakeup", () => {
	assert.deepEqual(validateWakeupRequest({ reason: " Check PR 42 ", delay_minutes: 30 }, 0), {
		kind: "timer",
		reason: "Check PR 42",
		delayMs: 30 * 60_000,
	});
	assert.deepEqual(
		validateWakeupRequest({ reason: "CI done", command: "gh pr checks 42 --watch" }, 0),
		{ kind: "command", reason: "CI done", command: "gh pr checks 42 --watch", timeoutMs: 60 * 60_000 },
	);
	assert.equal(
		validateWakeupRequest({ reason: "CI", command: "true", timeout_minutes: 5 }, 0).timeoutMs,
		5 * 60_000,
	);
});

test("rejects unclear or oversized wakeups with a fixable message", () => {
	assert.throws(() => validateWakeupRequest({ reason: " ", delay_minutes: 5 }, 0), /reason is required/);
	assert.throws(() => validateWakeupRequest({ reason: "x" }, 0), /exactly one/);
	assert.throws(() => validateWakeupRequest({ reason: "x", delay_minutes: 5, command: "true" }, 0), /exactly one/);
	assert.throws(() => validateWakeupRequest({ reason: "x", delay_minutes: 0 }, 0), /positive/);
	assert.throws(() => validateWakeupRequest({ reason: "x", delay_minutes: 2000 }, 0), /at most 1440/);
	assert.throws(() => validateWakeupRequest({ reason: "x", delay_minutes: 5, timeout_minutes: 5 }, 0), /only applies/);
	assert.throws(
		() => validateWakeupRequest({ reason: "x", delay_minutes: 5 }, MAX_PENDING_WAKEUPS),
		/Cancel one first/,
	);
});

test("keeps only the end of long command output", () => {
	assert.equal(appendTail("abc", "def", 4), "cdef");
	assert.equal(appendTail("", "short", 100), "short");
});

test("formats durations for people", () => {
	assert.equal(formatDuration(12_000), "12 s");
	assert.equal(formatDuration(45 * 60_000), "45 min");
	assert.equal(formatDuration(60 * 60_000), "1 h");
	assert.equal(formatDuration(125 * 60_000), "2 h 5 min");
});

test("tells the agent why it woke and how the command ended", () => {
	const createdAt = 0;
	const now = 12 * 60_000;
	assert.equal(
		formatWakeMessage({ id: "w1", reason: "Check PR 42", createdAt }, { type: "timer" }, now),
		"Wakeup w1 fired: Check PR 42\nScheduled 12 min ago.",
	);
	const failed = formatWakeMessage(
		{ id: "w2", reason: "CI finished", command: "gh pr checks 42 --watch", createdAt, output: "lint\tfail\n" },
		{ type: "exit", code: 1, signal: null },
		now,
	);
	assert.match(failed, /`gh pr checks 42 --watch` exited with code 1 after 12 min/);
	assert.match(failed, /Last output:\n```\nlint\tfail\n```/);
	assert.match(
		formatWakeMessage({ id: "w3", reason: "x", command: "sleep 9", createdAt }, { type: "timeout" }, now),
		/stopped at its timeout[\s\S]*No output\./,
	);
	// Output containing a code fence gets a longer fence.
	assert.match(
		formatWakeMessage({ id: "w4", reason: "x", command: "c", createdAt, output: "```js\n```" }, { type: "exit", code: 0, signal: null }, now),
		/````\n```js\n```\n````/,
	);
});

test("lists pending wakeups", () => {
	assert.equal(formatPendingList([], 0), "No pending wakeups.");
	assert.equal(
		formatPendingList(
			[
				{ id: "w1", reason: "Check reviews", createdAt: 0, dueAt: 30 * 60_000 },
				{ id: "w2", reason: "CI", command: "gh pr checks 42 --watch", createdAt: 0 },
			],
			5 * 60_000,
		),
		"w1: in 25 min: Check reviews\nw2: when `gh pr checks 42 --watch` exits (running 5 min): CI",
	);
});
