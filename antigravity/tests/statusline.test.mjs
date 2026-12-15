import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
	readCacheHitPercent,
	renderStatusLine,
	resolveSummaryStatePath,
	resolveTranscriptPath,
	stripAnsi,
	visibleWidth,
} from "../.gemini/antigravity-cli/statusline.mjs";

const statuslineScript = fileURLToPath(
	new URL("../.gemini/antigravity-cli/statusline.mjs", import.meta.url),
);

function withTempDir(fn) {
	const dir = mkdtempSync(path.join(os.tmpdir(), "agy-statusline-test-"));
	try {
		return fn(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

function writeSummary(appDataDir, conversationId, state) {
	const scratch = path.join(appDataDir, "brain", conversationId, "scratch");
	mkdirSync(scratch, { recursive: true });
	writeFileSync(path.join(scratch, "herdr-summary.json"), JSON.stringify(state));
}

function writeTranscript(appDataDir, conversationId, lines) {
	const logsDir = path.join(appDataDir, "brain", conversationId, ".system_generated", "logs");
	mkdirSync(logsDir, { recursive: true });
	writeFileSync(path.join(logsDir, "transcript.jsonl"), lines.join("\n"));
}

test("renders full 2-row Catppuccin Mocha ANSI footer with all telemetry fields", () => {
	withTempDir((dir) => {
		const homeDir = path.join(dir, "home");
		const projectDir = path.join(homeDir, "Projects", "Dotfiles");
		const convId = "conv-full";
		const env = { ANTIGRAVITY_APP_DATA_DIR: dir };

		writeSummary(dir, convId, { summary: "Upgrade Antigravity statusline footer" });
		writeTranscript(dir, convId, [
			JSON.stringify({ type: "USER_INPUT", content: "Hello" }),
			JSON.stringify({
				type: "PLANNER_RESPONSE",
				input_tokens: 200,
				cache_read_tokens: 800,
			}),
		]);

		const output = renderStatusLine(
			{
				conversation_id: convId,
				agent_state: "idle",
				workspace: { current_dir: projectDir },
				vcs: { branch: "main", dirty: true },
				model: { id: "claude-opus-4-6", display_name: "Claude Opus 4.6" },
				context_window: { used_percentage: 42, context_window_size: 200000 },
				subagents: [{ id: "a1" }, { id: "a2" }],
				bg_tasks: 1,
				cost: { estimated: 0.14 },
				terminal_width: 140,
			},
			{ env, homeDir, now: 100_000 },
		);

		const rows = output.split("\n");
		assert.equal(rows.length, 2);

		// Contains 24-bit Catppuccin Mocha ANSI sequences
		assert.match(rows[0], /\x1b\[38;2;137;180;250m/); // blue leaf
		assert.match(rows[0], /\x1b\[38;2;148;226;213m/); // teal branch
		assert.match(rows[0], /\x1b\[38;2;203;166;247m/); // mauve model
		assert.match(rows[0], /\x1b\[38;2;166;227;161m/); // green context (<50%)
		assert.match(rows[1], /\x1b\[38;2;166;173;200m/); // subtext0 summary

		const plainRow1 = stripAnsi(rows[0]);
		const plainRow2 = stripAnsi(rows[1]);

		assert.match(plainRow1, /~\/Projects\/Dotfiles/);
		assert.match(plainRow1, /main\*/);
		assert.match(plainRow1, /Claude Opus 4\.6/);
		assert.match(plainRow1, /┃/);
		assert.match(plainRow1, /ctx 42%/);
		assert.match(plainRow1, /cache 80%/);
		assert.match(plainRow1, /2 agents · 1 bg/);
		assert.match(plainRow1, /\$0\.14/);
		assert.equal(plainRow2, "» Upgrade Antigravity statusline footer");
		assert.ok(visibleWidth(rows[0]) <= 140);
		assert.ok(visibleWidth(rows[1]) <= 140);
	});
});

test("applies context meter color thresholds (<50% green, 50-79% yellow, >=80% red) and missing fallback", () => {
	withTempDir((dir) => {
		const env = { ANTIGRAVITY_APP_DATA_DIR: dir };
		const base = {
			conversation_id: "conv-ctx",
			workspace: { current_dir: "/tmp/repo" },
			terminal_width: 120,
		};

		const low = renderStatusLine(
			{ ...base, context_window: { used_percentage: 25 } },
			{ env },
		).split("\n")[0];
		assert.match(low, /\x1b\[38;2;166;227;161m25%/); // green

		const mid = renderStatusLine(
			{ ...base, context_window: { used_percentage: 65 } },
			{ env },
		).split("\n")[0];
		assert.match(mid, /\x1b\[38;2;249;226;175m65%/); // yellow

		const high = renderStatusLine(
			{ ...base, context_window: { used_percentage: 85 } },
			{ env },
		).split("\n")[0];
		assert.match(high, /\x1b\[38;2;243;139;168m85%/); // red

		const missing = renderStatusLine(
			{ ...base, context_window: {} },
			{ env },
		).split("\n")[0];
		assert.match(stripAnsi(missing), /ctx \?/);
	});
});

test("extracts latest cache hit % from transcript.jsonl tail including files > 64KB", () => {
	withTempDir((dir) => {
		const convId = "conv-cache";
		const env = { ANTIGRAVITY_APP_DATA_DIR: dir };
		const transcriptPath = resolveTranscriptPath({ conversation_id: convId }, { env });

		// Pad > 70KB before the final PLANNER_RESPONSE lines so tail-reading is exercised.
		const filler = JSON.stringify({ type: "GENERIC", content: "x".repeat(4000) });
		const lines = Array.from({ length: 20 }, () => filler);
		lines.push(
			JSON.stringify({
				type: "PLANNER_RESPONSE",
				input_tokens: 500,
				cache_read_tokens: 500,
			}),
		);
		lines.push(
			JSON.stringify({
				type: "PLANNER_RESPONSE",
				input_tokens: 100,
				cache_read_tokens: 900,
			}),
		);
		lines.push("not-valid-json-tail");

		writeTranscript(dir, convId, lines);
		assert.equal(readCacheHitPercent(transcriptPath), 90);

		// Missing file returns undefined safely
		assert.equal(readCacheHitPercent(path.join(dir, "does-not-exist.jsonl")), undefined);
	});
});

test("progressively drops lowest-priority fields at narrow widths without wrapping", () => {
	withTempDir((dir) => {
		const homeDir = path.join(dir, "home");
		const projectDir = path.join(homeDir, "Development", "Workspaces", "Dotfiles");
		const convId = "conv-narrow";
		const env = { ANTIGRAVITY_APP_DATA_DIR: dir };

		writeSummary(dir, convId, {
			summary:
				"A very long rolling summary that should be clipped cleanly with an ellipsis on narrow terminals",
		});
		writeTranscript(dir, convId, [
			JSON.stringify({
				type: "PLANNER_RESPONSE",
				input_tokens: 250,
				cache_read_tokens: 750,
			}),
		]);

		const payload = {
			conversation_id: convId,
			workspace: { current_dir: projectDir },
			vcs: { branch: "feature/statusline", dirty: true },
			model: { display_name: "Claude Opus 4.6" },
			context_window: { used_percentage: 55 },
			subagents: 2,
			cost: { estimated: 0.42 },
		};

		// Width 60: drops lowest-priority fields (cost/subagents/cache/model) and stays <= 60
		const out60 = renderStatusLine({ ...payload, terminal_width: 60 }, { env, homeDir });
		const [r1_60, r2_60] = out60.split("\n");
		assert.ok(visibleWidth(r1_60) <= 60, `row1 width ${visibleWidth(r1_60)} > 60`);
		assert.ok(visibleWidth(r2_60) <= 60, `row2 width ${visibleWidth(r2_60)} > 60`);
		assert.doesNotMatch(stripAnsi(r1_60), /\$0\.42/);
		assert.match(stripAnsi(r1_60), /ctx 55%/);
		assert.match(stripAnsi(r2_60), /…$/);

		// Width 40: drops further and shortens path, still <= 40 with zero wrapping
		const out40 = renderStatusLine({ ...payload, terminal_width: 40 }, { env, homeDir });
		const [r1_40, r2_40] = out40.split("\n");
		assert.ok(visibleWidth(r1_40) <= 40, `row1 width ${visibleWidth(r1_40)} > 40`);
		assert.ok(visibleWidth(r2_40) <= 40, `row2 width ${visibleWidth(r2_40)} > 40`);
		assert.match(stripAnsi(r1_40), /Dotfiles/);
		assert.match(stripAnsi(r1_40), /ctx 55%/);

		// Width 20: extreme narrow width still never exceeds budget
		const out20 = renderStatusLine({ ...payload, terminal_width: 20 }, { env, homeDir });
		const [r1_20, r2_20] = out20.split("\n");
		assert.ok(visibleWidth(r1_20) <= 20, `row1 width ${visibleWidth(r1_20)} > 20`);
		assert.ok(visibleWidth(r2_20) <= 20, `row2 width ${visibleWidth(r2_20)} > 20`);
	});
});

test("renders waiting, generating, cached, and refreshing summary states on Row 2", () => {
	withTempDir((dir) => {
		const convId = "conv-states";
		const env = { ANTIGRAVITY_APP_DATA_DIR: dir };
		const base = {
			conversation_id: convId,
			workspace: { current_dir: "/tmp/app" },
			terminal_width: 100,
		};

		assert.ok(resolveSummaryStatePath(base, { env })?.endsWith("herdr-summary.json"));

		// Waiting
		const waiting = renderStatusLine(base, { env, now: 50_000 }).split("\n")[1];
		assert.equal(stripAnsi(waiting), "» (awaiting first exchange)");

		// Generating
		writeSummary(dir, convId, { generatingAt: 45_000 });
		const generating = renderStatusLine(base, { env, now: 50_000 }).split("\n")[1];
		assert.equal(stripAnsi(generating), "» (generating summary...)");

		// Refreshing (cached summary + fresh generatingAt)
		writeSummary(dir, convId, {
			summary: "Refactor statusline layout",
			generatingAt: 45_000,
		});
		const refreshing = renderStatusLine(base, { env, now: 50_000 }).split("\n")[1];
		assert.equal(stripAnsi(refreshing), "» Refactor statusline layout ↻");

		// Cached (stale generatingAt)
		const cached = renderStatusLine(base, { env, now: 100_000 }).split("\n")[1];
		assert.equal(stripAnsi(cached), "» Refactor statusline layout");
	});
});

test("executes cleanly through a Stow-style symlink with full telemetry payload", () => {
	withTempDir((dir) => {
		const convId = "conv-cli";
		writeSummary(dir, convId, { summary: "Symlink CLI check" });
		writeTranscript(dir, convId, [
			JSON.stringify({
				type: "PLANNER_RESPONSE",
				input_tokens: 300,
				cache_read_tokens: 700,
			}),
		]);

		const symlinkPath = path.join(dir, "statusline-link.mjs");
		symlinkSync(statuslineScript, symlinkPath);

		const output = execFileSync(process.execPath, [symlinkPath], {
			input: JSON.stringify({
				conversation_id: convId,
				workspace: { current_dir: path.join(dir, "repo") },
				vcs: { branch: "main", dirty: false },
				model: { display_name: "Claude Sonnet 4.6" },
				context_window: { used_percentage: 33 },
				terminal_width: 120,
			}),
			env: { ...process.env, ANTIGRAVITY_APP_DATA_DIR: dir },
			encoding: "utf8",
		});

		const rows = output.trimEnd().split("\n");
		assert.equal(rows.length, 2);
		assert.match(stripAnsi(rows[0]), /repo/);
		assert.match(stripAnsi(rows[0]), /main/);
		assert.match(stripAnsi(rows[0]), /Claude Sonnet 4\.6/);
		assert.match(stripAnsi(rows[0]), /ctx 33%/);
		assert.match(stripAnsi(rows[0]), /cache 70%/);
		assert.equal(stripAnsi(rows[1]), "» Symlink CLI check");
	});
});
