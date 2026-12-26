import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const piDir = process.env.PI_TEST_PACKAGE_DIR ?? join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(), "@earendil-works/pi-coding-agent");
const require = createRequire(join(piDir, "package.json"));
const { createJiti } = require("jiti");
const tuiPath = require.resolve("@earendil-works/pi-tui");
const typeboxPath = require.resolve("typebox");
const jiti = createJiti(import.meta.url, {
	fsCache: false,
	alias: {
		"@earendil-works/pi-coding-agent": join(piDir, "dist/index.js"),
		"@earendil-works/pi-tui": tuiPath,
		"@earendil-works/pi-agent-core": join(piDir, "node_modules/@earendil-works/pi-agent-core/dist/index.js"),
		"@earendil-works/pi-ai": join(piDir, "dist/core/extensions/pi-ai-extension-view.js"),
		"typebox/compile": require.resolve("typebox/compile"),
		"typebox/value": require.resolve("typebox/value"),
		typebox: typeboxPath,
	},
});
const gate = await jiti.import(fileURLToPath(new URL("../permission-gate.ts", import.meta.url)));
const childMarker = await jiti.import(fileURLToPath(new URL("../lib/permission-gate-child.ts", import.meta.url)));
const { KeybindingsManager } = await import(join(piDir, "dist/core/keybindings.js"));
const { visibleWidth } = await import(tuiPath);
const { DefaultResourceLoader, SessionManager, SettingsManager, Theme, getAgentDir } = await import(join(piDir, "dist/index.js"));
const { ExtensionRunner } = await import(join(piDir, "dist/core/extensions/runner.js"));
const subagentsRequire = createRequire(join(getAgentDir(), "npm/package.json"));
let subagentsDir: string | undefined;
try { subagentsDir = join(subagentsRequire.resolve("pi-subagents"), ".."); } catch { /* Optional integration dependency. */ }
const subagentsModule = (path: string) => jiti.import(join(subagentsDir!, "src", path));
const palette = JSON.parse(readFileSync(new URL("../../themes/catppuccin-mocha.json", import.meta.url), "utf8"));
const resolveColor = (value: string): string => palette.vars[value] ? resolveColor(palette.vars[value]) : value;
const colors = Object.fromEntries(Object.entries(palette.colors).map(([key, value]) => [key, resolveColor(value as string)]));
const theme = new Theme(colors, colors, "truecolor");

function harness(options: {
	mode?: string; keys?: Record<string, string[]>; child?: boolean; sessionFile?: string;
	sessionManager?: { getSessionId(): string; getSessionFile(): string | undefined };
} = {}) {
	const handlers = new Map<string, any>();
	const commands = new Map<string, any>();
	const shortcuts = new Map<string, any>();
	const listeners = new Map<string, (data: unknown) => void>();
	const notices: string[] = [];
	const statuses: string[] = [];
	const widgets = new Map<string, unknown>();
	const messages: string[] = [];
	const customKeys: string[][] = [];
	const selections: Array<(title: string, items: string[]) => string | undefined> = [];
	const inputs: Array<string | undefined> = [];
	const screens: string[][] = [];
	const customOptions: any[] = [];
	const keys = new KeybindingsManager(options.keys);
	const ui = {
		theme,
		setStatus: (_name: string, value: string) => statuses.push(value),
		setWidget: (name: string, value: unknown) => widgets.set(name, value),
		notify: (message: string) => notices.push(message),
		select: async (title: string, items: string[]) => {
			const select = selections.shift();
			assert.ok(select, `Unexpected selector: ${title}`);
			return select(title, items);
		},
		input: async () => {
			assert.ok(inputs.length, "Unexpected note input");
			return inputs.shift();
		},
		custom: async (factory: any, config: any) => {
			customOptions.push(config);
			const data = customKeys.shift();
			assert.ok(data, "Unexpected custom prompt");
			let completed = false;
			let value: string | undefined;
			const component = factory({ requestRender() {} }, theme, keys, (result: string | undefined) => { completed = true; value = result; });
			for (const width of [18, 40, 100]) {
				const lines = component.render(width);
				assert.ok(lines.every((line: string) => visibleWidth(line) <= width), `Overflow at ${width}: ${lines.join("\n")}`);
			}
			screens.push(component.render(100));
			for (const key of data) {
				assert.equal(completed, false, "Keys remained after dialog closed");
				component.handleInput(key);
				component.invalidate();
				component.render(40);
			}
			assert.equal(completed, true, "Dialog did not resolve");
			return value;
		},
	};
	const id = randomUUID();
	const mode = options.mode ?? "tui";
	const ctx = { mode, hasUI: mode === "tui" || mode === "rpc", cwd: "/workspace/demo", ui,
		sessionManager: options.sessionManager ?? { getSessionId: () => id, getSessionFile: () => options.sessionFile } };
	const pi = {
		on: (name: string, handler: any) => handlers.set(name, handler),
		registerCommand: (name: string, command: any) => commands.set(name, command),
		registerShortcut: (key: string, shortcut: any) => shortcuts.set(key, shortcut),
		events: {
			on: (name: string, handler: (data: unknown) => void) => listeners.set(name, handler),
			emit: (name: string, data: unknown) => listeners.get(name)?.(data),
		},
		exec: async () => ({ code: 0, stdout: "", stderr: "" }),
		sendUserMessage: (message: string) => messages.push(message),
	};
	gate.default(pi);
	if (options.child) childMarker.default(pi);
	return {
		id, ctx, customKeys, selections, inputs, screens, customOptions, statuses, widgets, messages, notices, shortcuts,
		start: (reason = "startup") => handlers.get("session_start")({ reason }, ctx),
		shutdown: (reason = "quit") => handlers.get("session_shutdown")({ reason }, ctx),
		prompt: () => handlers.get("before_agent_start")({ systemPrompt: "Base prompt" }, ctx),
		command: (name: string) => commands.get(name).handler("", ctx),
		call: (command = "npm test") => handlers.get("tool_call")({ toolName: "bash", input: { command } }, ctx),
		write: (path: string) => handlers.get("tool_call")({ toolName: "write", input: { path } }, ctx),
		edit: (path: string) => handlers.get("tool_call")({ toolName: "edit", input: { path } }, ctx),
		result: (command: string, output: string, isError = false) => handlers.get("tool_result")({
			toolName: "bash", input: { command }, isError, content: [{ type: "text", text: output }],
		}, ctx),
	};
}
const choose = (prefix: string) => (_title: string, items: string[]) => {
	const selected = items.find((item) => item.startsWith(prefix));
	assert.ok(selected, `Missing ${prefix}: ${items.join(", ")}`);
	return selected;
};
const plain = (screen: string[]) => screen.join("\n").replace(/\x1b\[[0-9;]*m/g, "");

test("interactive startup defaults to YOLO and the advertised shortcut restores Ask", async (t) => {
	const h = harness();
	t.after(h.shutdown);
	await h.start();
	assert.deepEqual(h.statuses, ["yolo"]);
	assert.deepEqual(h.notices, [`Permissions: YOLO · ${process.platform === "darwin" ? "Option+A" : "Alt+A"} for Ask`]);
	assert.match(h.prompt().systemPrompt, /YOLO permits ordinary Bash/);
	assert.equal(await h.call(), undefined);
	assert.equal(await h.write("../other/demo.txt"), undefined);
	await h.shortcuts.get("alt+a").handler(h.ctx);
	await h.shortcuts.get("alt+a").handler(h.ctx);
	assert.equal(h.statuses.at(-1), "ask");
	assert.equal(h.prompt(), undefined);
	h.customKeys.push(["d"]);
	assert.equal((await h.call()).block, true);
	await h.command("yolo");
	assert.equal(await h.call(), undefined);
	await h.command("reset-rules");
	assert.equal(h.statuses.at(-1), "ask");
});

test("native child startup uses YOLO without a UI and blocks sensitive and high-risk calls", async () => {
	const h = harness({ mode: "print", child: true });
	await h.start();
	assert.equal(h.prompt() !== undefined, true);
	assert.equal(await h.call("touch /opt/example"), undefined);
	assert.match((await h.call("rm demo.txt")).reason, /requires an interactive confirmation/);
	assert.match((await h.write("/etc/demo")).reason, /requires an interactive confirmation/);
	assert.match((await h.call("cat .env")).reason, /sensitive files/);
	assert.deepEqual(h.notices, []);
	await h.command("readonly");
	await h.command("yolo");
	assert.match((await h.call("touch /opt/example")).reason, /Read-only mode/);
	await h.command("readonly");
	assert.match((await h.call("touch /opt/example")).reason, /requires an interactive confirmation/);
});

test("standalone headless modes still require confirmation for non-inspection system paths", async (t) => {
	for (const mode of ["print", "json"]) {
		const h = harness({ mode });
		t.after(h.shutdown);
		await h.start();
		assert.equal(h.prompt(), undefined);
		assert.equal(await h.call("npm test"), undefined);
		assert.match((await h.call("touch /opt/example")).reason, /requires an interactive confirmation/);
	}
});

test("same-session reload preserves explicit Ask, readonly and deny restrictions", async (t) => {
	const original = harness();
	await original.start();
	await original.shortcuts.get("alt+a").handler(original.ctx);
	original.customKeys.push(["m"]);
	original.selections.push(choose("Block for"), choose("⌨️  npm"));
	await original.call();
	original.shutdown("reload");
	const ask = harness({ sessionManager: original.ctx.sessionManager });
	await ask.start("reload");
	assert.equal(ask.statuses.at(-1), "-1");
	assert.equal(ask.prompt(), undefined);
	assert.match((await ask.call()).reason, /session rule/);
	await ask.command("readonly");
	ask.shutdown("reload");
	const readonly = harness({ sessionManager: original.ctx.sessionManager });
	t.after(readonly.shutdown);
	await readonly.start("reload");
	await readonly.shortcuts.get("alt+a").handler(readonly.ctx);
	await readonly.command("yolo");
	assert.equal(readonly.statuses.at(-1), "readonly | -1");
	assert.match((await readonly.write("demo.txt")).reason, /Read-only mode/);
	const fresh = harness();
	t.after(fresh.shutdown);
	await fresh.start("new");
	assert.equal(fresh.statuses.at(-1), "yolo");
});

test("pinned subagent plans load the gate and carry parent restrictions without launching agents", {
	skip: !subagentsDir && "pi-subagents is not installed in the Pi agent directory",
}, async (t) => {
	const { buildInProcessChildLaunch, inheritedChildRuntime } = await subagentsModule("runs/shared/child-launch.js");
	const { resolveCurrentSubagentCapabilityCeiling } = await subagentsModule("runs/shared/capability-ceiling.js");
	const { assertRequiredChildExtensionsAdmitted, resolveRequiredChildExtensions } = await subagentsModule("shared/required-child-extensions.js");
	const { registerPermissionGate } = await subagentsModule("runs/shared/subagent-prompt-runtime.js");
	const cwd = mkdtempSync(join(tmpdir(), "pi-gate-launch-test-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const h = harness({ sessionFile: join(cwd, "parent.jsonl") });
	t.after(h.shutdown);
	await h.start();
	const makePlan = (host: string, extensions?: string[], inherited?: unknown) => buildInProcessChildLaunch({
		host, cwd, extensions, inherited, childAgentName: "fixture", childIndex: 0,
		parentSessionId: h.id, tools: ["read", "bash", "edit", "write"],
		capabilityCeiling: inherited ? undefined : resolveCurrentSubagentCapabilityCeiling(h.ctx.sessionManager.getSessionFile()),
	});
	assert.deepEqual(resolveRequiredChildExtensions(h.id), resolveRequiredChildExtensions(h.ctx.sessionManager.getSessionFile()));
	for (const [host, extensions] of [["parent", undefined], ["runner", []], ["runner", undefined]] as const) {
		const { session } = makePlan(host, extensions === undefined ? undefined : [...extensions]);
		assert.equal(session.ambientExtensions, host === "runner" && extensions === undefined);
		assert.equal(session.requiredExtensions.length, 2);
		assert.equal(session.tools.includes("bash"), true);
		// Use the real SDK loader and event bus, but no model, tool execution, or child process.
		const loader = new DefaultResourceLoader({
			cwd, agentDir: cwd, settingsManager: SettingsManager.inMemory(),
			noExtensions: !session.ambientExtensions, noSkills: true,
			additionalExtensionPaths: session.extensionPaths,
			extensionFactories: [(pi: any) => registerPermissionGate(pi, { rules: { write: "deny" } })],
		});
		await loader.reload();
		const loaded = loader.getExtensions();
		assert.deepEqual(loaded.errors, []);
		// The child host orders its inline runtime (including native permissions) first.
		const runner = new ExtensionRunner([...loaded.extensions].sort((a, b) =>
			Number(b.path.startsWith("<inline")) - Number(a.path.startsWith("<inline"))),
		loaded.runtime, cwd, SessionManager.inMemory(cwd), undefined);
		runner.setUIContext(undefined, "print");
		assert.equal(runner.getShortcuts(new KeybindingsManager().getEffectiveConfig()).has("alt+a"), true);
		assert.deepEqual(runner.getShortcutDiagnostics(), []);
		const errors: unknown[] = [];
		runner.onError((error: unknown) => errors.push(error));
		await runner.emit({ type: "session_start", reason: "startup" });
		const call = (toolName: string, input: Record<string, string>) => runner.emitToolCall({ type: "tool_call", toolCallId: "fixture", toolName, input });
		assert.equal(await call("bash", { command: "touch /opt/example" }), undefined);
		assert.match((await call("write", { path: "demo.txt" })).reason, /pi-subagents permission rule/);
		assert.match((await call("bash", { command: "rm demo.txt" })).reason, /interactive confirmation/);
		assert.match((await call("bash", { command: "cat .env" })).reason, /sensitive files/);
		await runner.emit({ type: "session_shutdown", reason: "quit" });
		assert.deepEqual(errors, []);
	}
	const snapshots = [resolveRequiredChildExtensions(h.id)];
	assert.throws(() => assertRequiredChildExtensionsAdmitted(snapshots, { agent: "fixture", runnerType: "external-cli" }), /requires child extensions/);
	assert.throws(() => assertRequiredChildExtensionsAdmitted(snapshots, { agent: "fixture", machine: "remote" }), /requires child extensions/);
	const assertReadOnlyChildren = () => {
		const plan = makePlan("parent");
		assert.deepEqual(plan.session.tools, ["read"]);
		assert.deepEqual(makePlan("runner", [], inheritedChildRuntime(plan.config)).session.tools, ["read"]);
	};
	await h.shortcuts.get("alt+a").handler(h.ctx);
	assertReadOnlyChildren();
	h.customKeys.push(["m"]);
	h.selections.push(choose("Block for"), choose("⌨️  npm"));
	await h.call();
	await h.command("yolo");
	assertReadOnlyChildren();
	await h.command("reset-rules");
	await h.command("yolo");
	assert.equal(makePlan("runner").session.tools.includes("bash"), true);
	await h.command("readonly");
	await h.command("yolo");
	assertReadOnlyChildren();
	h.shutdown();
	assert.deepEqual(resolveRequiredChildExtensions(h.id), []);
	assert.equal(resolveCurrentSubagentCapabilityCeiling(h.ctx.sessionManager.getSessionFile()), undefined);
});

test("Enter and a approve once without enabling YOLO; prompt reports blocked permission status", async () => {
	const h = harness();
	for (const key of ["\r", "a"]) {
		h.customKeys.push([key]);
		assert.equal(await h.call(), undefined);
		assert.notEqual(h.statuses.at(-1), "yolo");
	}
	assert.match(plain(h.screens[0]), /→ \[a\] Allow once/);
	assert.match(plain(h.screens[0]), /\[y\] Enable YOLO for this session/);
	assert.deepEqual(h.customOptions[0], { blocked: { kind: "permission", message: "Tool approval required" } });
	assert.equal(h.widgets.get("permission-gate-alert"), undefined);
});

test("y explicitly enables session YOLO; subsequent ordinary calls stop prompting", async () => {
	const h = harness();
	h.customKeys.push(["y"]);
	assert.equal(await h.call(), undefined);
	assert.equal(h.statuses.at(-1), "yolo");
	assert.equal(await h.call("python3 demo.py"), undefined);
	assert.equal(await h.write("../other/demo.txt"), undefined);
	assert.equal(h.screens.length, 1);
});

test("deny, Escape, and Ctrl+C deny once without opening another selector", async () => {
	for (const key of ["d", "\x1b", "\x03"]) {
		const h = harness();
		h.customKeys.push([key], ["a"]);
		assert.equal((await h.call()).block, true);
		assert.equal(await h.call(), undefined);
		assert.equal(h.screens.length, 2);
		assert.equal(h.widgets.get("permission-gate-alert"), undefined);
	}
});

test("arrows select actions; injected selection bindings are honored", async () => {
	const h = harness();
	h.customKeys.push(["\x1b[B", "\r"]);
	assert.equal(await h.call(), undefined);
	assert.equal(h.statuses.at(-1), "yolo");
	const remapped = harness({ keys: { "tui.select.down": ["ctrl+j"], "tui.select.confirm": ["ctrl+l"], "tui.select.cancel": ["ctrl+q"] } });
	remapped.customKeys.push(["\n", "\x0c"]);
	assert.equal(await remapped.call(), undefined);
	assert.equal(remapped.statuses.at(-1), "yolo");
	remapped.customKeys.push(["\x11"]);
	assert.equal((await remapped.call("rm demo.txt")).block, true);
});

test("unknown keys and pasted text do not grant permission", async () => {
	const h = harness();
	h.customKeys.push(["z", "\x19", "\x1b[200~y\x1b[201~", "d"]);
	assert.equal((await h.call()).block, true);
	assert.notEqual(h.statuses.at(-1), "yolo");
});

test("More options cancels back to the prompt, never silently approving", async () => {
	const h = harness();
	h.customKeys.push(["m"], ["m"], ["m"], ["d"]);
	h.selections.push(() => undefined, choose("Allow for"), () => undefined, choose("Block for"), () => undefined);
	assert.equal((await h.call()).block, true);
	assert.equal(h.screens.length, 4);
});

test("narrow session allow rules remain available, with no YOLO or ancestor ladder", async () => {
	const h = harness();
	h.customKeys.push(["m"]);
	h.selections.push(choose("Allow for"), (_title, items) => {
		assert.equal(items.filter((item) => item.startsWith("📁")).length, 1);
		assert.ok(items.includes("📁 This directory (/workspace/demo/)"));
		assert.ok(!items.some((item) => /yolo|parent directory/i.test(item)));
		return items[0];
	});
	assert.equal(await h.call(), undefined);
	assert.equal(await h.call(), undefined);
	assert.equal(h.statuses.at(-1), "+1");
	h.customKeys.push(["d"]);
	assert.equal((await h.call("npm install")).block, true);
});

test("relative file directory scopes resolve against CWD and do not allow siblings", async () => {
	const h = harness();
	h.customKeys.push(["m"]);
	h.selections.push(choose("Allow for"), choose("📁 This directory (/workspace/other/)"));
	assert.equal(await h.write("../other/first.txt"), undefined);
	assert.equal(await h.write("/workspace/other/second.txt"), undefined);
	h.customKeys.push(["d"]);
	assert.equal((await h.write("/workspace/sibling/third.txt")).block, true);
});

test("persistent deny rules require explicit advanced selection and block matching calls", async () => {
	const h = harness();
	h.customKeys.push(["m"]);
	h.selections.push(choose("Block for"), (_title, items) => {
		assert.equal(items.filter((item) => item.startsWith("📁")).length, 1);
		assert.ok(!items.some((item) => /parent directory/i.test(item)));
		return choose("⌨️  npm")(_title, items);
	});
	assert.equal((await h.call()).block, true);
	assert.equal(h.statuses.at(-1), "-1");
	assert.match((await h.call("npm install")).reason, /session rule/);
	assert.equal(h.screens.length, 1);
});

test("enabling YOLO preserves session denies, including before high-risk approval", async () => {
	const h = harness();
	h.customKeys.push(["m"], ["y"]);
	h.selections.push(choose("Block for"), choose("⌨️  npm"));
	await h.call();
	assert.equal(await h.call("python3 demo.py"), undefined);
	assert.equal(h.statuses.at(-1), "yolo | -1");
	assert.match((await h.call("npm install")).reason, /session rule/);
	await h.command("yolo");
	h.customKeys.push(["m"]);
	h.selections.push(choose("Block for"), choose("🔧 This tool type (bash)"));
	await h.call("python3 demo.py");
	await h.command("yolo");
	assert.match((await h.call("rm demo.txt")).reason, /session rule/);
	assert.match((await h.call("cat .env")).reason, /sensitive files/);
	assert.equal(h.screens.length, 3);
	await h.command("reset-rules");
	h.customKeys.push(["a"]);
	assert.equal(await h.call(), undefined);
});

test("view and notes return to allow-once default; canceling a note preserves guidance", async () => {
	const h = harness();
	h.customKeys.push(["v"], ["n"], ["n"], ["\r"]);
	h.inputs.push("Please check the result", undefined);
	const command = "npm test\n# second\n# third\n# fourth\n# fifth\n# sixth";
	assert.equal(await h.call(command), undefined);
	assert.match(plain(h.screens[1]), /# sixth/);
	assert.match(plain(h.screens[1]), /→ \[a\] Allow once/);
	assert.match(plain(h.screens[3]), /Edit note: Please check the result/);
	assert.deepEqual(h.messages, ["Please check the result"]);
});

test("notes on denial are returned as the blocking reason", async () => {
	const h = harness();
	h.customKeys.push(["n"], ["d"]);
	h.inputs.push("Use the local fixture instead");
	assert.match((await h.call()).reason, /Use the local fixture instead/);
});

test("high-risk prompts cannot enable YOLO or session rules at interactive startup", async (t) => {
	const h = harness();
	t.after(h.shutdown);
	await h.start();
	for (const command of ["rm demo.txt", "chmod 755 demo.sh", "ssh example.invalid",
		"git reset --hard", "git clean -fd", "git push --force", "git push --force-with-lease",
		"git push origin +HEAD:main", "git push --mirror"]) {
		h.customKeys.push(["y", "m", "d"]);
		assert.equal((await h.call(command)).block, true);
		assert.doesNotMatch(plain(h.screens.at(-1)!), /\[y\]|\[m\]/);
	}
	h.customKeys.push(["a"], ["d"]);
	assert.equal(await h.call("rm demo.txt"), undefined);
	assert.equal((await h.call("rm demo.txt")).block, true);
	h.customKeys.push(["y", "m", "d"]);
	assert.equal((await h.write("/etc/demo")).block, true);
	assert.equal(h.statuses.at(-1), "yolo");
});

test("sensitive reads and read-only mode remain blocked without a prompt", async () => {
	const h = harness();
	await h.command("yolo");
	assert.equal((await h.call("cat .env")).block, true);
	await h.command("readonly");
	assert.equal((await h.call()).block, true);
	assert.equal((await h.write("demo.txt")).block, true);
	assert.equal(h.screens.length, 0);
});

test("system inspection does not prompt in default, YOLO, or readonly modes", async () => {
	for (const mode of [undefined, "yolo", "readonly"]) {
		const h = harness();
		if (mode) await h.command(mode);
		for (const command of ["ls /opt/homebrew/lib", "git -C /private/tmp/example status", "git -C /usr/lib diff --stat",
			"/opt/homebrew/bin/git status --short", "/opt/homebrew/bin/git -C /opt/tool diff --stat"]) {
			assert.equal(await h.call(command), undefined);
		}
		assert.equal(h.screens.length, 0);
	}
});

test("Homebrew Git writes still prompt in default mode, even when chained with inspection", async () => {
	const h = harness();
	h.customKeys.push(["d"]);
	assert.equal((await h.call("/opt/homebrew/bin/git status && /opt/homebrew/bin/git add demo.txt")).block, true);
	assert.equal(h.screens.length, 1);
});

test("destructive Git cannot bypass an all-Git session scope or headless execution", async () => {
	const h = harness();
	h.customKeys.push(["m"]);
	h.selections.push(choose("Allow for"), choose("⌨️  All Git"));
	assert.equal(await h.call("git add demo.txt"), undefined);
	h.customKeys.push(["d"]);
	assert.equal((await h.call("git reset --hard")).block, true);
	h.ctx.hasUI = false;
	await h.command("yolo");
	assert.equal((await h.call("git push --force")).block, true);
});

test("wrapped destructive Git still requires one-time approval under YOLO", async () => {
	const h = harness();
	await h.command("yolo");
	for (const command of [
		"nice git reset --hard", "nice -n 10 git clean -fd",
		"timeout 30s git push --force-with-lease", "nohup git push origin +HEAD:main",
		"xargs git reset --hard", "git clean -e -n -f", "git clean -n --no-dry-run -f",
		"env -a bogus git reset --hard", "env --argv0 bogus git push --force",
	]) {
		h.customKeys.push(["y", "m", "d"]);
		assert.equal((await h.call(command)).block, true);
		assert.doesNotMatch(plain(h.screens.at(-1)!), /\[y\]|\[m\]/);
	}
});

test("mutating sed cannot qualify as protected-path or readonly inspection", async () => {
	const h = harness();
	const command = "sed -n 'w /private/tmp/gate-output' /etc/hosts";
	h.customKeys.push(["d"]);
	assert.equal((await h.call(command)).block, true);
	await h.command("yolo");
	assert.equal(await h.call(command), undefined);
	await h.command("readonly");
	assert.match((await h.call(command)).reason, /Read-only mode/);
	assert.equal(await h.call("sed -n '1,20p' /etc/hosts"), undefined);
	assert.equal(h.screens.length, 1);
});

test("authentication stores remain blocked in every mode without reading them", async () => {
	for (const mode of [undefined, "yolo", "readonly"]) {
		const h = harness();
		if (mode) await h.command(mode);
		for (const command of [
			"cat /etc/shadow", "head '/private/etc/master.passwd'",
			"rg pattern /etc/gshadow", "cat /etc/security/opasswd",
			"ls /var/db/dslocal/nodes/Default/users",
			"cat /private/var/db/dslocal/nodes/Default/users/example.plist",
			"cat /etc/./shadow", "cat /etc/../etc/shadow", "cat /etc//gshadow",
			"head /private/etc/security/../master.passwd",
			"cat /var/db/dslocal/nodes/Default/./users/example.plist",
			"cat /private/var/db/dslocal/nodes/Default/users/../users/example.plist",
			"cd /etc && cat shadow",
		]) {
			assert.match((await h.call(command)).reason, /sensitive files/);
		}
		assert.equal(h.screens.length, 0);
		assert.equal(await h.call("cat /etc/passwd"), undefined);
		h.ctx.cwd = "/etc";
		assert.match((await h.call("cat ./shadow")).reason, /sensitive files/);
		assert.equal(h.screens.length, 0);
	}
});

test("readonly blocks destructive commands before any confirmation", async () => {
	const h = harness();
	await h.command("readonly");
	for (const command of ["git reset --hard", "git clean -fd", "git push --force", "rm demo.txt", "touch /etc/demo"]) {
		assert.match((await h.call(command)).reason, /Read-only mode/);
	}
	assert.equal(h.screens.length, 0);
});

test("YOLO skips generic Bash path prompts without changing high-risk checks", async () => {
	const h = harness();
	const commands = ["touch /opt/example", "hc run --bg --cwd /private/tmp/example 'npm test'", "hc exec --cwd /private/tmp/example pwd"];
	for (const command of commands) {
		h.customKeys.push(["d"]);
		assert.equal((await h.call(command)).block, true, command);
	}
	await h.command("yolo");
	for (const command of commands) assert.equal(await h.call(command), undefined, command);
	assert.equal(h.screens.length, commands.length);
	for (const command of ["rm /opt/example", "ssh host pwd", "git -C /opt/example reset --hard", "chmod 600 /opt/example"]) {
		h.customKeys.push(["d"]);
		assert.equal((await h.call(command)).block, true, command);
		assert.match(plain(h.screens.at(-1) ?? []), /One-time approval only/);
	}
	h.customKeys.push(["d"], ["d"]);
	assert.equal((await h.write("/opt/example")).block, true);
	assert.equal((await h.edit("/opt/example")).block, true);
});

test("YOLO recognizes session-created scratch directories for direct writes and edits", async (t) => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "pi-gate-hook-test-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const h = harness();
	await h.command("yolo");
	h.result("mktemp -d", root + "\n");
	assert.equal(await h.write(`${root}/new/deep/file.txt`), undefined);
	assert.equal(await h.edit(`${root}/new/deep/file.txt`), undefined);
	assert.equal(h.screens.length, 0);
	// Existing and new targets under a symlink out of scratch remain protected.
	symlinkSync("/etc", join(root, "escape"));
	for (const operation of [() => h.write(`${root}/escape/example`), () => h.edit(`${root}/escape/example`)]) {
		h.customKeys.push(["d"]);
		assert.equal((await operation()).block, true);
	}
	h.customKeys.push(["d"]);
	assert.equal((await h.call(`rm ${root}/new.txt`)).block, true);
	await h.command("yolo");
	// Without YOLO a protected scratch path still requires high-risk approval.
	if (gate.isProtectedPath(root, h.ctx.cwd)) {
		h.customKeys.push(["d"]);
		assert.equal((await h.write(`${root}/new.txt`)).block, true);
		const unregistered = harness();
		await unregistered.command("yolo");
		for (const [command, output, failed] of [
			["mktemp -d", root, true], ["echo scratch", root, false],
			["mktemp -d && pwd", root, false], ["mktemp -d", tmpdir(), false],
			["mktemp -d", root + "\nextra", false],
		] as const) {
			unregistered.result(command, output, failed);
		}
		unregistered.customKeys.push(["d"]);
		assert.equal((await unregistered.write(`${root}/new.txt`)).block, true);
		await h.command("reset-rules");
		await h.command("yolo");
		h.customKeys.push(["d"]);
		assert.equal((await h.write(`${root}/new.txt`)).block, true);
	}
});

test("complex commands do not gain executable-pattern scopes", async () => {
	const h = harness();
	h.customKeys.push(["m"]);
	h.selections.push(choose("Allow for"), (_title, items) => {
		assert.ok(!items.some((item) => item.startsWith("⌨️")));
		return items[0];
	});
	assert.equal(await h.call("python3 <<'PY'\nprint('demo')\nPY"), undefined);
});

test("RPC retains Ask at startup and ordinary selection dialogs", async (t) => {
	const h = harness({ mode: "rpc" });
	t.after(h.shutdown);
	await h.start();
	assert.equal(h.statuses.at(-1), "ask");
	assert.deepEqual(h.notices, []);
	h.selections.push(choose("[y]"));
	assert.equal(await h.call(), undefined);
	assert.equal(h.statuses.at(-1), "yolo");
	assert.equal(h.screens.length, 0);
	h.selections.push(() => undefined);
	assert.equal((await h.call("rm demo.txt")).block, true);
});
