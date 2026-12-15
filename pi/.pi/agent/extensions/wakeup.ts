// @ts-nocheck

/**
 * Wakeups: lets the agent wait for something outside the session, such as CI
 * checks or PR reviews, without blocking. A wakeup fires after a delay or when
 * a background command exits, and starts a new turn with a message saying why.
 *
 * Wakeups live in this Pi process. Closing or reloading the session cancels
 * them. Background commands pass the permission gate's bash checks (see
 * gatedToolName in permission-gate.ts).
 */

import { spawn } from "node:child_process";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import {
	appendTail,
	formatDuration,
	formatPendingList,
	formatWakeMessage,
	MAX_COMMAND_TIMEOUT_MINUTES,
	MAX_DELAY_MINUTES,
	MAX_PENDING_WAKEUPS,
	validateWakeupRequest,
	type WakeupOutcome,
} from "./lib/wakeup.ts";

type Wakeup = {
	id: string;
	reason: string;
	createdAt: number;
	dueAt?: number;
	command?: string;
	output?: string;
	timer?: ReturnType<typeof setTimeout>;
	child?: ReturnType<typeof spawn>;
	timedOut?: boolean;
};

export default function (pi: ExtensionAPI) {
	const pending = new Map<string, Wakeup>();
	let nextId = 1;

	const killChild = (wakeup: Wakeup) => {
		const child = wakeup.child;
		if (!child || child.exitCode !== null || child.signalCode !== null) return;
		try {
			// Detached children lead their own process group; end the whole group.
			process.kill(-child.pid, "SIGTERM");
		} catch {
			child.kill("SIGTERM");
		}
	};

	const release = (wakeup: Wakeup) => {
		if (wakeup.timer) clearTimeout(wakeup.timer);
		killChild(wakeup);
	};

	const cancel = (id?: string): Wakeup[] => {
		const targets = id
			? [pending.get(id)].filter(Boolean)
			: Array.from(pending.values());
		for (const wakeup of targets) {
			pending.delete(wakeup.id);
			release(wakeup);
		}
		return targets;
	};

	const fire = (wakeup: Wakeup, outcome: WakeupOutcome) => {
		// A cancelled wakeup is already gone; its exiting command must stay quiet.
		if (!pending.delete(wakeup.id)) return;
		release(wakeup);
		pi.sendMessage(
			{
				customType: "wakeup",
				content: formatWakeMessage(wakeup, outcome, Date.now()),
				display: true,
				details: {
					id: wakeup.id,
					reason: wakeup.reason,
					command: wakeup.command,
					outcome,
				},
			},
			// Starts a turn when idle; queues behind the current run when busy.
			{ triggerTurn: true, deliverAs: "followUp" },
		);
	};

	const startCommand = (
		wakeup: Wakeup,
		command: string,
		timeoutMs: number,
		cwd: string,
	) => {
		wakeup.command = command;
		wakeup.output = "";
		const child = spawn("bash", ["-c", command], {
			cwd,
			detached: true,
			stdio: ["ignore", "pipe", "pipe"],
		});
		wakeup.child = child;
		const collect = (chunk: Buffer) => {
			wakeup.output = appendTail(wakeup.output ?? "", chunk.toString());
		};
		child.stdout.on("data", collect);
		child.stderr.on("data", collect);
		child.on("error", (error) =>
			fire(wakeup, { type: "error", message: error.message }),
		);
		child.on("close", (code, signal) =>
			fire(
				wakeup,
				wakeup.timedOut ? { type: "timeout" } : { type: "exit", code, signal },
			),
		);
		wakeup.timer = setTimeout(() => {
			wakeup.timedOut = true;
			killChild(wakeup);
		}, timeoutMs);
	};

	pi.on("session_start", () => {
		cancel();
	});
	pi.on("session_shutdown", () => {
		cancel();
	});

	pi.registerTool({
		name: "schedule_wakeup",
		label: "Schedule wakeup",
		description:
			"Wake yourself up later with a new turn. Give delay_minutes to wake after a delay, or command to run a shell command in the background and wake when it exits, with its exit code and the end of its output. The reason is shown back to you when the wakeup fires. Wakeups end if this Pi session closes.",
		promptSnippet:
			"Wait for CI, reviews, or other outside events without blocking, by scheduling a wakeup",
		promptGuidelines: [
			"To wait for something outside the session, such as CI checks or PR reviews, use schedule_wakeup instead of sleeping or polling in bash, then end your turn.",
			"Write the wakeup reason as an instruction to your future self, naming the PR, branch, or task, since you will read it after other work.",
		],
		parameters: Type.Object({
			reason: Type.String({
				description:
					"What to do when the wakeup fires, for example 'Check PR 42 for new reviews and failed checks'.",
			}),
			delay_minutes: Type.Optional(
				Type.Number({
					minimum: 1,
					maximum: MAX_DELAY_MINUTES,
					description: "Wake after this many minutes. Use this or command.",
				}),
			),
			command: Type.Optional(
				Type.String({
					description:
						"Shell command to run in the background, for example 'gh pr checks 42 --watch'. Wake when it exits. Use this or delay_minutes.",
				}),
			),
			timeout_minutes: Type.Optional(
				Type.Number({
					minimum: 1,
					maximum: MAX_COMMAND_TIMEOUT_MINUTES,
					description:
						"Stop the command and wake after this many minutes if it is still running. Default 60.",
				}),
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const request = validateWakeupRequest(params, pending.size);
			const wakeup: Wakeup = {
				id: `w${nextId++}`,
				reason: request.reason,
				createdAt: Date.now(),
			};
			pending.set(wakeup.id, wakeup);

			let text: string;
			if (request.kind === "timer") {
				wakeup.dueAt = wakeup.createdAt + request.delayMs;
				wakeup.timer = setTimeout(
					() => fire(wakeup, { type: "timer" }),
					request.delayMs,
				);
				text = `Wakeup ${wakeup.id} scheduled in ${formatDuration(request.delayMs)}.`;
			} else {
				startCommand(wakeup, request.command, request.timeoutMs, ctx.cwd);
				text = `Wakeup ${wakeup.id} will fire when \`${request.command}\` exits (timeout ${formatDuration(request.timeoutMs)}).`;
			}
			return {
				content: [
					{
						type: "text",
						text: `${text} It fires only while this Pi session stays open. You can end your turn now.`,
					},
				],
				details: { id: wakeup.id },
			};
		},
	});

	pi.registerTool({
		name: "cancel_wakeup",
		label: "Cancel wakeup",
		description:
			"Cancel a pending wakeup by id, or all pending wakeups when no id is given. Stops any background command it started.",
		parameters: Type.Object({
			id: Type.Optional(
				Type.String({ description: "Wakeup id, such as w3. Omit to cancel all." }),
			),
		}),
		async execute(_toolCallId, params) {
			const cancelled = cancel(params.id?.trim() || undefined);
			const text = cancelled.length
				? `Cancelled ${cancelled.map((w) => w.id).join(", ")}.`
				: params.id
					? `No pending wakeup ${params.id}.`
					: "No pending wakeups.";
			return { content: [{ type: "text", text }], details: {} };
		},
	});

	pi.registerCommand("wakeups", {
		description: `List pending wakeups (max ${MAX_PENDING_WAKEUPS}), or cancel them: /wakeups cancel [id]`,
		handler: async (args, ctx) => {
			const [action, id] = String(args ?? "").trim().split(/\s+/);
			if (action === "cancel") {
				const cancelled = cancel(id || undefined);
				ctx.ui.notify(
					cancelled.length
						? `Cancelled ${cancelled.map((w) => w.id).join(", ")}.`
						: "Nothing to cancel.",
					"info",
				);
				return;
			}
			ctx.ui.notify(
				formatPendingList(Array.from(pending.values()), Date.now()),
				"info",
			);
		},
	});
}
