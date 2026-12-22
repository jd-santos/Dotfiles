import { randomUUID } from "node:crypto";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { Api, AssistantMessage, Message, Model, ThinkingLevel, UserMessage } from "@earendil-works/pi-ai";
import {
	buildSessionContext,
	convertToLlm,
	sessionEntryToContextMessages,
	SessionManager,
	type ExtensionAPI,
	type ExtensionContext,
	type ExtensionCommandContext,
	type ContextWithSystemEvent,
	type BeforeProviderRequestEvent,
	type SessionEntry,
	type Theme,
} from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import {
	BtwBudget, BTW_DESCRIPTION, BTW_OUTPUT_LIMIT, BTW_TIMEOUT_MS, BTW_USAGE, SUPPORTED_APIS,
	completeToolPairs, estimateBtwCost, parseBtwArgs, positiveBudget,
	prepareBtwPayload, selectBtwMessages, usageReceipt,
	type BtwTurn, type Payload,
} from "./lib/btw.ts";
import { BtwOverlay } from "./lib/btw-ui.ts";

interface Snapshot {
	messages: AgentMessage[];
	leaf: string | null;
	sessionId: string;
	provider?: string;
	model?: string;
	payload?: Payload;
}

interface Operation {
	controller?: AbortController;
	close?: () => void;
}

interface RequestPlan {
	model: Model<Api>;
	messages: Message[];
	baseline?: Payload;
	scope: string;
	partial: boolean;
	reasoning?: ThinkingLevel;
	sessionId: string;
	budget: BtwBudget;
	perRequest: number;
	perSession: number;
}

function isPayload(value: unknown): value is Payload {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function seesUsage(value: unknown): boolean {
	if (!isPayload(value)) return false;
	let usage = value.usage;
	if (!isPayload(usage) && isPayload(value.response)) usage = value.response.usage;
	if (!isPayload(usage) && isPayload(value.message)) usage = value.message.usage;
	if (!isPayload(usage)) return false;
	const validCount = (count: unknown): boolean => typeof count === "number" && Number.isSafeInteger(count) && count >= 0;
	return (validCount(usage.input_tokens) && validCount(usage.output_tokens)) ||
		(validCount(usage.prompt_tokens) && validCount(usage.completion_tokens));
}

function snapshotMessages(snapshot: Snapshot | undefined, ctx: ExtensionContext): AgentMessage[] {
	const branch = ctx.sessionManager.getBranch();
	if (snapshot && snapshot.sessionId === ctx.sessionManager.getSessionId()) {
		const index = snapshot.leaf === null ? -1 : branch.findIndex((entry: SessionEntry) => entry.id === snapshot.leaf);
		if (snapshot.leaf === null || index >= 0) {
			return structuredClone([...snapshot.messages, ...branch.slice(index + 1).flatMap(sessionEntryToContextMessages)]);
		}
	}
	const messages = buildSessionContext(branch).messages;
	if (messages[0]?.role !== "system") {
		// A fresh session has not persisted prompt or tool declarations yet.
		messages.unshift({ role: "system", content: ctx.getSystemPrompt(), timestamp: Date.now() });
	}
	return structuredClone(messages);
}

function assistantText(message: AssistantMessage): string {
	return message.content.flatMap((part: AssistantMessage["content"][number]) => part.type === "text" ? [part.text] : []).join("\n");
}

async function runRequest(
	pi: ExtensionAPI,
	ctx: ExtensionContext,
	plan: RequestPlan,
	question: BtwTurn["question"],
	controller: AbortController,
	view: BtwOverlay,
	isCurrent: () => boolean,
): Promise<BtwTurn | undefined> {
	const { model, scope, partial, budget } = plan;
	const { signal } = controller;
	const requestId = randomUUID();
	const subscription = model.api === "openai-codex-responses" || (
		ctx.modelRegistry.isUsingOAuth(model) &&
		ctx.modelRegistry.getProvider(model.provider)?.auth.oauth?.isSubscription === true
	);
	let response: AssistantMessage | undefined;
	let nativeUsageSeen = false;
	let dispatched = false;
	let reservedEstimate: number | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let localError: string | undefined;
	const block = (message: string): never => { localError = message; throw new Error(message); };

	try {
		const stream = ctx.modelRegistry.streamSimple(model, { messages: plan.messages }, {
			signal,
			sessionId: plan.sessionId,
			transport: "sse",
			reasoning: plan.reasoning,
			toolChoice: "none",
			maxTokens: BTW_OUTPUT_LIMIT,
			maxRetries: 0,
			maxRetryDelayMs: 1,
			timeoutMs: BTW_TIMEOUT_MS,
			onProviderStreamEvent: (event: unknown) => { nativeUsageSeen ||= seesUsage(event); },
			onPayload: (generated: unknown) => {
				if (signal.aborted || !isCurrent()) return block("Side question cancelled before dispatch.");
				if (!isPayload(generated)) return block("Unsupported request payload. No request sent.");
				const payload = prepareBtwPayload(generated, plan.baseline, model);
				const estimate = estimateBtwCost(payload, model, subscription);
				if (!subscription) {
					try { budget.reserve(estimate.cost, plan.perRequest, plan.perSession); }
					catch (error) { return block((error as Error).message); }
				}
				reservedEstimate = estimate.cost;
				// Persist the reservation before dispatch so reload/resume cannot reset the budget.
				pi.appendEntry("btw-request", { requestId, provider: model.provider, model: model.id, scope, subscription, reservedEstimate });
				dispatched = true;
				timer = setTimeout(() => controller.abort(), BTW_TIMEOUT_MS);
				return payload;
			},
		});
		for await (const event of stream) {
			if (event.type === "text_delta") view.setText(assistantText(event.partial));
		}
		response = await stream.result();
		if (signal.aborted || !isCurrent() || response.stopReason === "error" || response.stopReason === "aborted") throw new Error("Side request did not finish.");
		const receipt = usageReceipt(response, nativeUsageSeen, subscription);
		const text = assistantText(response);
		const warning = response.stopReason === "toolUse" ? "Tool use was requested but not executed." : response.stopReason === "length" ? "Answer reached the output limit." : undefined;
		if (!text.trim()) {
			view.finish(warning ?? "No text answer returned.", receipt, true);
			return;
		}
		// Keep only the answer the user saw, not thinking signatures or unexecuted calls.
		const answer: AssistantMessage = { ...response, content: [{ type: "text", text: warning ? `${text}\n\n[${warning}]` : text }], stopReason: "stop" };
		return { question, answer, receipt };
	} catch {
		// Raw provider errors can contain prompts or headers. Only our own errors are displayed.
		const receipt = dispatched ? usageReceipt(response, nativeUsageSeen, subscription) : "No inference request was sent.";
		const text = localError ?? (dispatched ? "Side request failed, was cancelled, or timed out. No tools were executed." : "Side request was cancelled or blocked before dispatch. Check authentication, model pricing, and BTW budget flags.");
		view.finish(text, receipt, true);
	} finally {
		if (timer) clearTimeout(timer);
		if (dispatched && isCurrent()) {
			pi.appendEntry("btw-usage", {
				requestId, provider: model.provider, model: model.id, scope, partial,
				reservedEstimate, subscription, nativeUsageSeen,
				usage: nativeUsageSeen ? response?.usage : undefined,
				stopReason: response?.stopReason ?? "unknown",
			});
		}
	}
}

const userMessage = (text: string): BtwTurn["question"] => ({ role: "user", timestamp: Date.now(), content: text });

function threadMessages(plan: RequestPlan, turns: BtwTurn[], question: BtwTurn["question"]): Message[] {
	const scope = `${plan.scope}${plan.partial ? "; current exchange is still in progress; only finalized messages are included" : ""}`;
	const prompt = `Side question only. Answer concisely using the supplied context and your existing knowledge. Do not continue earlier tasks, execute tools, or claim to have performed new work. If the context is insufficient, say so. Context scope: ${scope}.\n\n`;
	const first = turns[0]?.question ?? question;
	const opening: UserMessage = { ...first, content: [{ type: "text", text: prompt + first.content }] };
	if (!turns.length) return [...plan.messages, opening];
	return [...plan.messages, opening, turns[0].answer, ...turns.slice(1).flatMap(({ question: earlier, answer }) => [earlier, answer]), question];
}

function sessionSaver(ctx: ExtensionContext, parentSession: string, turns: BtwTurn[]): (plan: RequestPlan) => string {
	const directory = ctx.sessionManager.getSessionDir();
	const cwd = ctx.cwd;
	let savedCount = 0;
	let name = "";
	return (plan) => {
		try {
			if (savedCount !== turns.length) {
				const session = SessionManager.create(cwd, directory, { parentSession });
				name = `BTW side chat (${session.getSessionId().slice(-6)})`;
				session.appendSessionInfo(name);
				session.appendModelChange(plan.model.provider, plan.model.id);
				session.appendThinkingLevelChange(plan.reasoning ?? "off");
				// The resumed session rebuilds its system prompt and tool loadout.
				for (const message of plan.messages) if (message.role !== "system") session.appendMessage(message);
				for (const { question, answer } of turns) {
					session.appendMessage(question);
					session.appendMessage(answer);
				}
				savedCount = turns.length;
			}
			return `Saved locally as ${name}. Open it with /resume.`;
		} catch { return "Could not save the Pi session. The side chat is still open."; }
	};
}

async function openOverlay(
	pi: ExtensionAPI, ctx: ExtensionCommandContext, initial: string,
	makePlan: () => RequestPlan, operation: Operation, isCurrent: () => boolean,
): Promise<void> {
	const turns: BtwTurn[] = [];
	const parentFile = ctx.sessionManager.getSessionFile();
	const saver = parentFile ? sessionSaver(ctx, parentFile, turns) : undefined;
	let plan: RequestPlan | undefined;
	let work: Promise<void> | undefined;
	const save = saver ? () => plan && isCurrent() ? saver(plan) : "Side chat is no longer active." : undefined;
	try {
		await ctx.ui.custom<void>((tui: TUI, theme: Theme, _keys: unknown, done: () => void) => {
			const submit = (text: string) => {
				if (operation.controller || !isCurrent()) return;
				view.start(text);
				let request: RequestPlan;
				const question = userMessage(text);
				try {
					plan ??= makePlan();
					request = { ...plan, messages: threadMessages(plan, turns, question) };
				} catch (error) {
					view.finish(error instanceof Error ? error.message : BTW_USAGE, "No inference request was sent.", true);
					return;
				}
				const controller = operation.controller = new AbortController();
				work = runRequest(pi, ctx, request, question, controller, view, isCurrent)
					.then((turn) => {
						if (!turn || controller.signal.aborted || !isCurrent()) return;
						turns.push(turn);
						view.finish(assistantText(turn.answer), turn.receipt);
					})
					.catch(() => view.finish("The side request ended, but its usage record could not be saved.", "Usage unknown; the request may have been charged.", true))
					.finally(() => { operation.controller = undefined; });
			};
			const view = new BtwOverlay(tui, theme, submit, save, () => {
				operation.controller?.abort();
				done();
			});
			operation.close = () => view.close();
			if (initial) submit(initial);
			return view;
		}, { overlay: true, overlayOptions: { width: 84, anchor: "center", margin: { left: 1, right: 1 } } });
	} catch {
		if (isCurrent()) ctx.ui.notify("BTW overlay closed unexpectedly; the side request was cancelled.", "warning");
	} finally {
		operation.controller?.abort();
		await work;
	}
}

export default function btw(pi: ExtensionAPI): void {
	let pending: Snapshot | undefined;
	let snapshot: Snapshot | undefined;
	let budget = new BtwBudget();
	let sessionSerial = 0;
	let active: Operation | undefined;

	pi.registerFlag("btw-max-cost", { description: "Maximum conservative catalog estimate per BTW API request, USD (default 1)", type: "string" });
	pi.registerFlag("btw-session-budget", { description: "Maximum reserved BTW API estimates per session, USD (default 5)", type: "string" });

	const resetSnapshot = () => { pending = undefined; snapshot = undefined; };
	const closeActive = () => { active?.close?.(); };
	pi.on("session_start", (_event: unknown, ctx: ExtensionContext) => {
		closeActive(); sessionSerial++; resetSnapshot(); budget = new BtwBudget();
		for (const entry of ctx.sessionManager.getEntries()) {
			if (entry.type !== "custom" || entry.customType !== "btw-request") continue;
			const data = entry.data as { reservedEstimate?: unknown } | undefined;
			if (typeof data?.reservedEstimate === "number" && Number.isFinite(data.reservedEstimate) && data.reservedEstimate > 0) budget.reserved += data.reservedEstimate;
		}
	});
	pi.on("session_shutdown", () => { closeActive(); sessionSerial++; resetSnapshot(); });
	pi.on("session_tree", () => { closeActive(); sessionSerial++; resetSnapshot(); });
	pi.on("session_compact", resetSnapshot);
	pi.on("model_select", resetSnapshot);
	pi.on("context_with_system", (event: ContextWithSystemEvent, ctx: ExtensionContext) => {
		pending = {
			messages: event.messages,
			leaf: ctx.sessionManager.getLeafId(),
			sessionId: ctx.sessionManager.getSessionId(),
			provider: ctx.model?.provider,
			model: ctx.model?.id,
		};
	});
	pi.on("before_provider_request", (event: BeforeProviderRequestEvent) => {
		if (!pending || !isPayload(event.payload)) return;
		snapshot = structuredClone({ ...pending, payload: event.payload });
		pending = undefined;
	});

	pi.registerCommand("btw", {
		description: BTW_DESCRIPTION,
		handler: async (args: string, ctx: ExtensionCommandContext) => {
			if (ctx.mode !== "tui") { ctx.ui.notify("/btw requires the interactive terminal UI.", "error"); return; }
			if (args.trim() === "--help") { ctx.ui.notify(BTW_USAGE, "info"); return; }
			if (active) { ctx.ui.notify("A BTW overlay is already open. Close it before asking another side question.", "warning"); return; }
			try {
				const { question, last } = parseBtwArgs(args);
				const model = ctx.model;
				if (!model || !SUPPORTED_APIS.has(model.api)) throw new Error("/btw currently supports OpenAI Responses, Codex, Chat Completions (including OpenRouter), and Anthropic Messages.");
				const perRequest = positiveBudget(pi.getFlag("btw-max-cost"), 1);
				const perSession = positiveBudget(pi.getFlag("btw-session-budget"), 5);
				const makePlan = (): RequestPlan => {
					const current = snapshot?.provider === model.provider && snapshot?.model === model.id ? snapshot : undefined;
					const selected = selectBtwMessages(snapshotMessages(current, ctx), last);
					const { messages } = completeToolPairs(convertToLlm(selected));
					const thinking = pi.getThinkingLevel();
					return {
						model, messages, baseline: current?.payload, partial: !ctx.isIdle(),
						scope: last === undefined ? "full current context" : `last ${last} exchange${last === 1 ? "" : "s"}`,
						reasoning: thinking === "off" ? undefined : thinking, sessionId: ctx.sessionManager.getSessionId(),
						budget, perRequest, perSession,
					};
				};
				const operation: Operation = {};
				active = operation;
				const serial = sessionSerial;
				// No parent prompts, steering, settings changes, or tool execution.
				void openOverlay(pi, ctx, question, makePlan, operation, () => serial === sessionSerial)
					.finally(() => { if (active === operation) active = undefined; })
					.catch(() => { /* UI shutdown can invalidate notification methods too. */ });
			} catch (error) {
				ctx.ui.notify(error instanceof Error ? error.message : BTW_USAGE, "error");
			}
		},
	});
}
