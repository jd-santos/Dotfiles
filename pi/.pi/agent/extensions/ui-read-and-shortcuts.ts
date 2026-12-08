/// <reference path="../types.d.ts" />
// @ts-nocheck

import type {
	ExtensionAPI,
	ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import {
	CustomEditor,
	createReadToolDefinition,
	getLanguageFromPath,
	highlightCode,
	keyHint,
	keyText,
	type ReadToolDetails,
} from "@earendil-works/pi-coding-agent";
import {
	Box,
	type Component,
	Text,
	truncateToWidth,
	visibleWidth,
} from "@earendil-works/pi-tui";
import { BTW_DESCRIPTION } from "./lib/btw.ts";
import {
	SHELL_DATA,
	SHELL_DATA_REQUEST,
	border,
	shortenMiddle,
	workspaceLabel,
	type ShellData,
} from "./lib/shell-layout.ts";

declare const process: { cwd(): string };

const READ_PREVIEW_LINES = 5;
const PROMPT_DIVIDER_ENTRY = "prompt-divider";

type ThemeLike = {
	bg(color: string, text: string): string;
	fg(color: string, text: string): string;
	bold(text: string): string;
};

type ModelSource = "default" | "set" | "cycle" | "restore";

type CostColor =
	| "dim"
	| "error"
	| "mdHeading"
	| "mdLink"
	| "muted"
	| "success"
	| "text";

const MODEL_COST_RULES: Array<{ color: CostColor; patterns: RegExp[] }> = [
	{ color: "error", patterns: [/\bastra\b/i, /\bfable\b/i] },
	{ color: "mdHeading", patterns: [/\bsol\b/i, /\bopus\b/i, /\bkimi\b/i] },
	{
		color: "success",
		patterns: [
			/\bluna\b/i,
			/\bterra\b/i,
			/\bsonnet\b/i,
			/\bdeepseek\b.*\bflash\b/i,
			/\bglm\b.*\bflash\b/i,
		],
	},
	{
		color: "mdLink",
		patterns: [/\btiny\b/i, /\bmini\b/i, /\bnano\b/i, /\bsmall\b/i, /\bhaiku\b/i],
	},
];

// Slash command -> keybinding IDs. The IDs are stable Pi config keys. The
// displayed shortcuts come from the active keybinding config via keyText().
const COMMAND_KEYBINDINGS: Record<string, string[]> = {
	model: ["app.model.select"],
	new: ["app.session.new"],
	tree: ["app.session.tree"],
	fork: ["app.session.fork"],
	resume: ["app.session.resume"],
};

function textOutput(result?: {
	content?: Array<{ type: string; text?: string }>;
}): string {
	return (
		result?.content
			?.filter((part) => part.type === "text")
			.map((part) => part.text ?? "")
			.join("\n") ?? ""
	);
}

function normalizeDisplayText(text: string): string {
	return text.replace(/\t/g, "    ");
}

function trimTrailingEmptyLines(lines: string[]): string[] {
	let end = lines.length;
	while (end > 0 && lines[end - 1] === "") end--;
	return lines.slice(0, end);
}

function shortenPath(path: string, max = 80): string {
	if (path.length <= max) return path;
	const keep = Math.max(10, max - 1);
	return `…${path.slice(-keep)}`;
}

function formatLineRange(args: Record<string, unknown>): string {
	const offset = typeof args.offset === "number" ? args.offset : undefined;
	const limit = typeof args.limit === "number" ? args.limit : undefined;
	if (offset === undefined && limit === undefined) return "";

	const startLine = offset ?? 1;
	const endLine = limit === undefined ? undefined : startLine + limit - 1;
	return endLine ? `:${startLine}-${endLine}` : `:${startLine}`;
}

function truncatePlain(text: string, max: number): string {
	if (max <= 0) return "";
	if (text.length <= max) return text;
	if (max === 1) return "…";
	return `${text.slice(0, max - 1)}…`;
}

function describeModelSource(source: ModelSource): string {
	switch (source) {
		case "default":
			return "default";
		case "set":
			return "selected";
		case "cycle":
			return "scoped";
		case "restore":
			return "restored";
	}
}

function compactModelName(label: string): string {
	if (!label) return "none";
	return label.split("/").at(-1) ?? label;
}

function hasConsumerParameterCount(label: string): boolean {
	for (const match of label.matchAll(
		/(?:^|[^a-z0-9])(\d+(?:\.\d+)?)b(?:$|[^a-z0-9])/gi,
	)) {
		const billions = Number(match[1]);
		if (billions > 0 && billions <= 32) return true;
	}
	return false;
}

export function modelCostColor(label: string): CostColor {
	for (const rule of MODEL_COST_RULES) {
		if (rule.patterns.some((pattern) => pattern.test(label))) return rule.color;
	}
	return hasConsumerParameterCount(label) ? "mdLink" : "text";
}

export function thinkingCostColor(level: string | undefined): CostColor {
	switch (level) {
		case "off":
		case "minimal":
			return "dim";
		case "low":
			return "mdLink";
		case "medium":
			return "success";
		case "high":
			return "mdHeading";
		case "xhigh":
		case "max":
			return "error";
		default:
			return "muted";
	}
}

function formatModelBanner(
	pi: ExtensionAPI,
	ctx: any,
	modelLabel: string,
	source: ModelSource,
	theme: ThemeLike,
	width: number,
): string {
	const thinking = pi.getThinkingLevel?.();
	const provider = ctx.model?.provider;
	const auth =
		ctx.modelRegistry?.isUsingOAuth?.(ctx.model) === true ? "sub" : "key";
	const think = thinking
		? `${theme.fg("dim", "think ")}${theme.fg(thinkingCostColor(thinking), thinking)}`
		: "";
	const modelWidth = Math.max(4, width - visibleWidth(think) - 2);
	let line = theme.fg(
		modelCostColor(modelLabel),
		shortenMiddle(compactModelName(modelLabel), modelWidth),
	);
	for (const part of [
		think,
		provider ? theme.fg("muted", `${provider} (${auth})`) : "",
		source === "restore" ? theme.fg("dim", "restored") : "",
	]) {
		if (part && visibleWidth(`${line}  ${part}`) <= width) line += `  ${part}`;
	}
	return truncateToWidth(line, width, "…");
}

class EmptyComponent implements Component {
	render(): string[] {
		return [];
	}

	invalidate(): void {}
}

class ReadPreviewComponent implements Component {
	private box: Box;
	private header = new Text("", 0, 0);
	private body = new Text("", 0, 0);
	private theme: ThemeLike;
	private args: Record<string, unknown> = {};
	private result?: {
		content: Array<{ type: string; text?: string }>;
		details?: ReadToolDetails;
	};
	private expanded = false;
	private isError = false;

	constructor(theme: ThemeLike) {
		this.theme = theme;
		this.box = new Box(1, 1, (text) => theme.bg("customMessageBg", text));
		this.box.addChild(this.header);
		this.box.addChild(this.body);
	}

	setCall(
		args: Record<string, unknown>,
		theme: ThemeLike,
		expanded: boolean,
		isError: boolean,
	): void {
		this.args = args;
		this.theme = theme;
		this.expanded = expanded;
		this.isError = isError;
		this.refresh();
	}

	setResult(
		result: {
			content: Array<{ type: string; text?: string }>;
			details?: ReadToolDetails;
		},
		options: ToolRenderResultOptions,
		theme: ThemeLike,
		isError: boolean,
	): void {
		this.result = result;
		this.theme = theme;
		this.expanded = options.expanded;
		this.isError = isError;
		this.refresh();
	}

	private refresh(): void {
		const rawPath = String(this.args.path ?? this.args.file_path ?? "");
		const path = rawPath ? shortenPath(rawPath) : "…";
		const range = formatLineRange(this.args);
		const bgColor = this.isError ? "toolErrorBg" : "customMessageBg";
		this.box.setBgFn((text) => this.theme.bg(bgColor, text));
		this.header.setText(
			`${this.theme.fg("toolTitle", this.theme.bold("read"))} ${this.theme.fg("accent", path)}${
				range ? this.theme.fg("warning", range) : ""
			}`,
		);

		if (!this.result) {
			this.body.setText("");
			this.box.invalidate();
			return;
		}

		if (this.isError) {
			this.body.setText(`\n${this.theme.fg("error", textOutput(this.result))}`);
			this.box.invalidate();
			return;
		}

		const output = textOutput(this.result);
		if (!output) {
			this.body.setText("");
			this.box.invalidate();
			return;
		}

		const lang = rawPath ? getLanguageFromPath(rawPath) : undefined;
		const rendered = lang
			? highlightCode(normalizeDisplayText(output), lang)
			: normalizeDisplayText(output)
					.split("\n")
					.map((line) => this.theme.fg("toolOutput", line));
		const lines = trimTrailingEmptyLines(rendered);
		const maxLines = this.expanded ? lines.length : READ_PREVIEW_LINES;
		const displayLines = lines.slice(0, maxLines);
		const remaining = lines.length - maxLines;

		let body = `\n${displayLines.join("\n")}`;
		if (remaining > 0) {
			body += `${this.theme.fg("muted", `\n... (${remaining} more lines,`)} ${keyHint(
				"app.tools.expand",
				"to expand",
			)})`;
		}
		this.body.setText(body);
		this.box.invalidate();
	}

	render(width: number): string[] {
		return this.box.render(width);
	}

	invalidate(): void {
		this.box.invalidate();
	}
}

export function promptTimeLabel(at: number, now = Date.now()): string {
	const date = new Date(at);
	const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
	if (date.toDateString() === new Date(now).toDateString()) return time;
	return `${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${time}`;
}

// A rule above each prompt, labelled with the time it was sent.
class PromptDividerComponent implements Component {
	constructor(
		private theme: ThemeLike,
		private label: string,
	) {}

	render(width: number): string[] {
		if (width <= 0) return [];
		const label = ` ${this.label} `;
		const fill = Math.max(0, width - 2 - visibleWidth(label));
		return [
			truncateToWidth(
				this.theme.fg("border", "──") + this.theme.fg("dim", label) +
					this.theme.fg("border", "─".repeat(fill)),
				width,
				"",
			),
		];
	}

	invalidate(): void {}
}

function getShortcutHint(command: string): string | undefined {
	const keybindingIds = COMMAND_KEYBINDINGS[command];
	if (!keybindingIds) return undefined;

	const keys = keybindingIds.map((id) => keyText(id)).filter(Boolean);
	return keys.length > 0 ? keys.join(" / ") : undefined;
}

function appendShortcut(
	description: string | undefined,
	shortcut: string,
): string {
	if (!description) return `[${shortcut}]`;
	if (description.startsWith(`[${shortcut}]`)) return description;
	return `[${shortcut}] ${description}`;
}

export default function (pi: ExtensionAPI) {
	const readTool = createReadToolDefinition(process.cwd());
	let activeTui: { requestRender(): void } | undefined;
	let activeModelLabel = "";
	let activeModelSource: ModelSource = "default";
	// The prompt borders take the accent colour while a run is in progress.
	let running = false;
	let shellData: ShellData | undefined;
	let unsubscribeShell: (() => void) | undefined;

	const syncModelState = (
		ctx: { model?: { provider?: string; id?: string }; ui: any },
		next?: { provider?: string; id?: string },
		source?: ModelSource,
	) => {
		const model = next ?? ctx.model;
		activeModelLabel = model?.id ? `${model.provider}/${model.id}` : "";
		if (source) activeModelSource = source;

		if (!activeModelLabel) return;
		const color = activeModelSource === "restore" ? "warning" : "accent";
		ctx.ui.setStatus(
			"model-source",
			ctx.ui.theme.fg(
				color,
				`model ${describeModelSource(activeModelSource)}: ${activeModelLabel}`,
			),
		);
	};

	class ConversationEditor extends CustomEditor {
		private uiTheme: ThemeLike;
		private sessionCtx: any;

		constructor(
			tui: any,
			theme: any,
			keybindings: any,
			uiTheme: ThemeLike,
			sessionCtx: any,
		) {
			super(tui, theme, keybindings, { paddingX: 0 });
			this.uiTheme = uiTheme;
			this.sessionCtx = sessionCtx;
			activeTui = tui;
		}

		render(width: number): string[] {
			const lines = super.render(width);
			if (width < 1 || !/^\/btw[ \t]*$/.test(this.getText())) return lines;
			return [...lines, this.uiTheme.fg("muted", truncateToWidth(BTW_DESCRIPTION, width))];
		}

		protected renderTopBorder(width: number, hiddenLineCount: number): string {
			const overflow = hiddenLineCount > 0 ? `↑${hiddenLineCount}` : "";
			const budget = Math.max(
				0,
				width - 4 - (overflow ? visibleWidth(overflow) + 2 : 0),
			);
			const label = workspaceLabel(
				this.uiTheme,
				this.sessionCtx.cwd,
				shellData,
				budget,
			);
			return border(
				this.uiTheme,
				label,
				width,
				overflow,
				this.getText().startsWith("!"),
				running,
			);
		}

		protected renderBottomBorder(width: number, hiddenLineCount: number): string {
			const overflow = hiddenLineCount > 0 ? `↓${hiddenLineCount}` : "";
			const budget = Math.max(
				0,
				width - 4 - (overflow ? visibleWidth(overflow) + 2 : 0),
			);
			const label = formatModelBanner(
				pi,
				this.sessionCtx,
				activeModelLabel,
				activeModelSource,
				this.uiTheme,
				budget,
			);
			return border(
				this.uiTheme,
				label,
				width,
				overflow,
				this.getText().startsWith("!"),
				running,
			);
		}
	}

	pi.registerEntryRenderer<{ at: number }>(PROMPT_DIVIDER_ENTRY, (entry, _options, theme) =>
		typeof entry.data?.at === "number"
			? new PromptDividerComponent(theme, promptTimeLabel(entry.data.at))
			: undefined,
	);

	// before_agent_start runs before Pi adds the prompt, so the rule lands above it.
	pi.on("before_agent_start", (event, ctx) => {
		if (ctx.hasUI && event.messageType === "user") {
			pi.appendEntry(PROMPT_DIVIDER_ENTRY, { at: Date.now() });
		}
	});

	pi.registerTool({
		...readTool,
		renderShell: "self",
		renderCall(args, theme, context) {
			const state = context.state as { readPreview?: ReadPreviewComponent };
			const component = state.readPreview ?? new ReadPreviewComponent(theme);
			state.readPreview = component;
			component.setCall(
				args as Record<string, unknown>,
				theme,
				context.expanded,
				context.isError,
			);
			return component;
		},
		renderResult(result, options, theme, context) {
			const state = context.state as { readPreview?: ReadPreviewComponent };
			const component = state.readPreview ?? new ReadPreviewComponent(theme);
			state.readPreview = component;
			component.setResult(
				result as {
					content: Array<{ type: string; text?: string }>;
					details?: ReadToolDetails;
				},
				options,
				theme,
				context.isError,
			);
			return context.lastComponent ?? new EmptyComponent();
		},
	});

	pi.on("session_start", (_event, ctx) => {
		if (!ctx.hasUI) return;
		unsubscribeShell?.();
		shellData = undefined;
		unsubscribeShell = pi.events.on(SHELL_DATA, (data) => {
			shellData = data as ShellData | undefined;
			activeTui?.requestRender();
		});
		pi.events.emit(SHELL_DATA_REQUEST, undefined);
		syncModelState(ctx);
		ctx.ui.setEditorComponent(
			(tui, theme, keybindings) =>
				new ConversationEditor(tui, theme, keybindings, ctx.ui.theme, ctx),
		);
		ctx.ui.addAutocompleteProvider((current) => ({
			async getSuggestions(lines, cursorLine, cursorCol, options) {
				const suggestions = await current.getSuggestions(
					lines,
					cursorLine,
					cursorCol,
					options,
				);
				if (!suggestions?.prefix.startsWith("/")) return suggestions;

				return {
					...suggestions,
					items: suggestions.items.map((item) => {
						const command = String(item.value ?? item.label ?? "");
						const shortcut = getShortcutHint(command);
						if (!shortcut) return item;
						return {
							...item,
							description: appendShortcut(item.description, shortcut),
						};
					}),
				};
			},
			applyCompletion(lines, cursorLine, cursorCol, item, prefix) {
				return current.applyCompletion(lines, cursorLine, cursorCol, item, prefix);
			},
			shouldTriggerFileCompletion(lines, cursorLine, cursorCol) {
				return (
					current.shouldTriggerFileCompletion?.(lines, cursorLine, cursorCol) ?? true
				);
			},
		}));
	});

	pi.on("model_select", async (event, ctx) => {
		syncModelState(ctx, event.model, event.source);
		activeTui?.requestRender();

		if (event.source === "restore") {
			ctx.ui.notify(
				`Restored ${event.model.provider}/${event.model.id} from this session. Use /new for the configured default model.`,
				"info",
			);
		}
	});

	pi.on("thinking_level_select", () => activeTui?.requestRender());

	pi.on("agent_start", () => {
		running = true;
		activeTui?.requestRender();
	});

	// agent_settled, not agent_end: retries and queued work keep the run going.
	pi.on("agent_settled", () => {
		running = false;
		activeTui?.requestRender();
	});

	pi.on("session_shutdown", () => {
		running = false;
		unsubscribeShell?.();
		unsubscribeShell = undefined;
		shellData = undefined;
		activeTui = undefined;
	});
}
