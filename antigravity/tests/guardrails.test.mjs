import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
	formatFile,
	getFormatter,
	handlePostToolUse,
} from "../.gemini/config/plugins/format-on-save/hook.mjs";
import {
	evaluateToolCall,
	isSecretFilePath,
} from "../.gemini/config/plugins/safety-gate/lib/rules.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ANTIGRAVITY_ROOT = resolve(__dirname, "..");
const CONFIG_ROOT = resolve(ANTIGRAVITY_ROOT, ".gemini/config");
const FORMAT_HOOK = resolve(CONFIG_ROOT, "plugins/format-on-save/hook.mjs");
const SAFETY_HOOK = resolve(CONFIG_ROOT, "plugins/safety-gate/hook.mjs");

function runHook(scriptPath, input) {
	const stdout = execFileSync(process.execPath, [scriptPath], {
		input: typeof input === "string" ? input : JSON.stringify(input),
		encoding: "utf8",
		timeout: 5000,
	});
	return JSON.parse(stdout);
}

describe("format-on-save", () => {
	it("maps all configured extensions to the right formatter", () => {
		const prettierExts = [
			".js",
			".jsx",
			".ts",
			".tsx",
			".mjs",
			".cjs",
			".json",
			".css",
			".scss",
			".html",
			".md",
			".yaml",
			".yml",
			".svelte",
		];
		for (const ext of prettierExts) {
			assert.deepEqual(getFormatter(`/tmp/example${ext}`), ["prettier", "--write"]);
		}
		assert.deepEqual(getFormatter("/tmp/app.py"), ["ruff", "format"]);
		assert.deepEqual(getFormatter("/tmp/types.pyi"), ["ruff", "format"]);
		assert.deepEqual(getFormatter("/tmp/main.go"), ["gofmt", "-w"]);
		assert.deepEqual(getFormatter("/tmp/player.gd"), ["gdformat"]);
		assert.deepEqual(getFormatter("/tmp/UPPER.TS"), ["prettier", "--write"]);
		assert.equal(getFormatter("/tmp/notes.txt"), null);
		assert.equal(getFormatter("/tmp/Makefile"), null);
	});

	it("skips formatting when the tool reported an error", () => {
		let called = false;
		const ran = handlePostToolUse(
			{
				error: "permission denied",
				toolCall: { name: "write_file", args: { Path: "/tmp/file.ts" } },
			},
			{
				exists: () => true,
				execFn: () => {
					called = true;
				},
			},
		);
		assert.equal(ran, false);
		assert.equal(called, false);
	});

	it("skips formatting when path is missing or does not exist", () => {
		let called = false;
		const missingPath = handlePostToolUse(
			{ toolCall: { name: "write_file", args: {} } },
			{ exists: () => true, execFn: () => (called = true) },
		);
		const missingFile = handlePostToolUse(
			{ toolCall: { name: "edit_file", args: { path: "/tmp/nope.ts" } } },
			{ exists: () => false, execFn: () => (called = true) },
		);
		assert.equal(missingPath, false);
		assert.equal(missingFile, false);
		assert.equal(called, false);
	});

	it("invokes execFileSync without a shell for matching files", () => {
		const calls = [];
		const ran = handlePostToolUse(
			{ toolCall: { name: "edit_file", args: { Path: "/tmp/demo.go" } } },
			{
				exists: () => true,
				execFn: (cmd, args, opts) => {
					calls.push({ cmd, args, opts });
				},
			},
		);
		assert.equal(ran, true);
		assert.equal(calls.length, 1);
		assert.equal(calls[0].cmd, "gofmt");
		assert.deepEqual(calls[0].args, ["-w", "/tmp/demo.go"]);
		assert.equal(calls[0].opts.timeout, 10_000);
	});

	it("fails open when the formatter binary is missing or exits non-zero", () => {
		const ran = formatFile("/tmp/demo.py", () => {
			const err = new Error("spawn ruff ENOENT");
			err.code = "ENOENT";
			throw err;
		});
		assert.equal(ran, false);
	});

	it("returns {} on stdout via CLI entrypoint", () => {
		assert.deepEqual(
			runHook(FORMAT_HOOK, {
				error: "failed",
				toolCall: { name: "write_file", args: { Path: "/tmp/nonexistent.ts" } },
			}),
			{},
		);
		assert.deepEqual(runHook(FORMAT_HOOK, "not valid json"), {});
	});
});

describe("safety-gate secret file detection", () => {
	it("denies prohibited secret files across file tools", () => {
		const secretPaths = [
			".env",
			".env.local",
			"/app/.env.production",
			"foo.pem",
			"/etc/ssl/server.key",
			"~/.ssh/id_ed25519",
			"/Users/example/.ssh/id_rsa",
			"credentials.json",
			"~/.aws/credentials",
			"config/app-secrets.yaml",
			"auth_token.txt",
		];

		for (const target of secretPaths) {
			assert.equal(isSecretFilePath(target), true, `expected secret: ${target}`);
			for (const tool of ["read_file", "write_file", "edit_file"]) {
				const res = evaluateToolCall({ name: tool, args: { Path: target } });
				assert.equal(res?.decision, "deny", `${tool} on ${target} should deny`);
			}
		}
	});

	it("allows Varlock schema files and normal project files", () => {
		const allowedPaths = [
			".env.schema",
			".env-schema",
			"/workspace/.env.schema",
			"/workspace/.env-schema",
			"src/index.ts",
			"README.md",
		];

		for (const target of allowedPaths) {
			assert.equal(isSecretFilePath(target), false, `expected allowed: ${target}`);
			const res = evaluateToolCall({ name: "read_file", args: { path: target } });
			assert.equal(res, null, `read_file on ${target} should return null`);
		}
	});
});

describe("safety-gate run_command rules", () => {
	it("denies direct reads of prohibited secret files", () => {
		const deniedCommands = [
			"cat .env",
			"cat .env.local",
			"head -n 20 ~/.ssh/id_ed25519",
			"tail credentials.json",
			"grep API_KEY .env",
			"cat < .env",
			"rm -rf /tmp/foo && cat .env",
		];

		for (const cmd of deniedCommands) {
			const res = evaluateToolCall({ name: "run_command", args: { CommandLine: cmd } });
			assert.equal(res?.decision, "deny", `expected deny for: ${cmd}`);
		}
	});

	it("allows safe diagnostics and Varlock schema reads", () => {
		const allowedCommands = [
			"bash -n .env",
			"file .env",
			"cat .env.schema",
			"head .env-schema",
		];

		for (const cmd of allowedCommands) {
			const res = evaluateToolCall({ name: "run_command", args: { CommandLine: cmd } });
			assert.equal(res, null, `expected null for: ${cmd}`);
		}
	});

	it("forces confirmation on high-risk commands", () => {
		const highRiskCommands = [
			"rm -rf dist",
			"rm -fr dist",
			"rm -r dist",
			"rm --recursive dist",
			"chmod 755 script.sh",
			"chown root:wheel file",
			"ssh devbox",
			"scp file.txt devbox:/tmp/",
			"sftp devbox",
			"git reset --hard",
			"git -C /tmp/repo reset --hard HEAD~1",
			"git clean -fd",
			"git clean --force",
			"git clean -e -n -f",
			"git push --force",
			"git push -f origin main",
			"git push --force-with-lease",
			"git push --force-with-lease=main",
			"git push origin +main:main",
			"git push origin :old",
			"git push --delete origin old",
			"git push --mirror",
			"env FOO=1 git push --force",
			"echo ok && rm -rf build",
		];

		for (const cmd of highRiskCommands) {
			const res = evaluateToolCall({ name: "run_command", args: { CommandLine: cmd } });
			assert.equal(res?.decision, "force_ask", `expected force_ask for: ${cmd}`);
			assert.ok(res?.reason && res.reason.length > 0);
		}
	});

	it("returns null for ordinary commands", () => {
		const ordinaryCommands = [
			"git status",
			"git push",
			"git push origin main",
			"git clean -n",
			"git clean -nd",
			"npm test",
			"ls -la",
			"rm single-file.txt",
		];

		for (const cmd of ordinaryCommands) {
			const res = evaluateToolCall({ name: "run_command", args: { CommandLine: cmd } });
			assert.equal(res, null, `expected null for: ${cmd}`);
		}
	});

	it("outputs strict protojson decisions via CLI entrypoint", () => {
		const denyOut = runHook(SAFETY_HOOK, {
			hookEventName: "PreToolUse",
			toolCall: { name: "read_file", args: { Path: ".env.local" } },
		});
		assert.equal(denyOut.decision, "deny");

		const askOut = runHook(SAFETY_HOOK, {
			hookEventName: "PreToolUse",
			toolCall: { name: "run_command", args: { CommandLine: "git push --force" } },
		});
		assert.equal(askOut.decision, "force_ask");

		const passOut = runHook(SAFETY_HOOK, {
			hookEventName: "PreToolUse",
			toolCall: { name: "run_command", args: { CommandLine: "git status" } },
		});
		assert.deepEqual(passOut, {});

		const invalidOut = runHook(SAFETY_HOOK, "{invalid");
		assert.deepEqual(invalidOut, {});
	});
});

describe("config and manifest validity", () => {
	it("validates format-on-save plugin.json and hooks.json", () => {
		const plugin = JSON.parse(
			readFileSync(resolve(CONFIG_ROOT, "plugins/format-on-save/plugin.json"), "utf8"),
		);
		assert.equal(plugin.name, "format-on-save");

		const hooks = JSON.parse(
			readFileSync(resolve(CONFIG_ROOT, "plugins/format-on-save/hooks.json"), "utf8"),
		);
		const groups = hooks["format-on-save"]?.PostToolUse;
		assert.ok(Array.isArray(groups) && groups.length === 1);
		assert.equal(groups[0].matcher, "write_file|edit_file");
		assert.equal(groups[0].hooks[0].type, "command");
		assert.equal(groups[0].hooks[0].command, "node ./hook.mjs");
		assert.equal(groups[0].hooks[0].timeout, 15);
	});

	it("validates safety-gate plugin.json and hooks.json", () => {
		const plugin = JSON.parse(
			readFileSync(resolve(CONFIG_ROOT, "plugins/safety-gate/plugin.json"), "utf8"),
		);
		assert.equal(plugin.name, "safety-gate");

		const hooks = JSON.parse(
			readFileSync(resolve(CONFIG_ROOT, "plugins/safety-gate/hooks.json"), "utf8"),
		);
		const groups = hooks["safety-gate"]?.PreToolUse;
		assert.ok(Array.isArray(groups) && groups.length === 1);
		assert.equal(groups[0].matcher, "run_command|read_file|write_file|edit_file");
		assert.equal(groups[0].hooks[0].type, "command");
		assert.equal(groups[0].hooks[0].command, "node ./hook.mjs");
		assert.equal(groups[0].hooks[0].timeout, 5);
	});

	it("validates mcp_config.base.json", () => {
		const config = JSON.parse(readFileSync(resolve(CONFIG_ROOT, "mcp_config.base.json"), "utf8"));
		assert.ok(config.mcpServers && typeof config.mcpServers === "object");

		assert.deepEqual(config.mcpServers.svelte, {
			command: "npx",
			args: ["-y", "@sveltejs/mcp"],
		});
		assert.deepEqual(config.mcpServers.xcode, {
			command: "xcrun",
			args: ["mcpbridge"],
		});
		assert.deepEqual(config.mcpServers["parallel-task"], {
			url: "https://task-mcp.parallel.ai/mcp",
			headers: {
				Authorization: "Bearer ${PARALLEL_API_KEY}",
			},
		});
	});

	it("validates global AGENTS.md rules", () => {
		const rules = readFileSync(resolve(CONFIG_ROOT, "rules/AGENTS.md"), "utf8");
		assert.ok(Buffer.byteLength(rules, "utf8") < 24_000, "AGENTS.md should stay under 24 KB");
		assert.ok(rules.includes(".env.schema"));
		assert.ok(rules.includes("gh repo view --json isPrivate"));
		assert.ok(rules.includes("<context-planning-advisory>"));
		assert.ok(!rules.includes("pi-subagents"));
		assert.ok(!rules.includes("FleetView"));
		assert.ok(!rules.includes("/subagents-fleet"));
		assert.ok(!rules.includes("~/.pi/agent/sessions/"));
	});
});
