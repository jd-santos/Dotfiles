// @ts-nocheck

/**
 * Pure helpers for the wakeup extension: request validation, output capture,
 * and the text of the message that starts the agent's next turn.
 */

export const MAX_PENDING_WAKEUPS = 5;
export const MAX_DELAY_MINUTES = 24 * 60;
export const DEFAULT_COMMAND_TIMEOUT_MINUTES = 60;
export const MAX_COMMAND_TIMEOUT_MINUTES = 24 * 60;
export const OUTPUT_TAIL_CHARS = 3_000;

const MINUTE_MS = 60_000;

export type WakeupRequest =
	| { kind: "timer"; reason: string; delayMs: number }
	| { kind: "command"; reason: string; command: string; timeoutMs: number };

export type WakeupOutcome =
	| { type: "timer" }
	| { type: "exit"; code: number | null; signal: string | null }
	| { type: "timeout" }
	| { type: "error"; message: string };

function positiveMinutes(value: unknown, name: string, max: number): number {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
		throw new Error(`${name} must be a positive number of minutes.`);
	if (value > max) throw new Error(`${name} can be at most ${max} minutes.`);
	return value;
}

/** Checks a schedule_wakeup call. Throws an Error the model can act on. */
export function validateWakeupRequest(
	params: {
		reason?: unknown;
		delay_minutes?: unknown;
		command?: unknown;
		timeout_minutes?: unknown;
	},
	pendingCount: number,
): WakeupRequest {
	const reason = typeof params.reason === "string" ? params.reason.trim() : "";
	if (!reason)
		throw new Error("reason is required: say what to do when the wakeup fires.");

	const command =
		typeof params.command === "string" ? params.command.trim() : "";
	const hasDelay = params.delay_minutes !== undefined;
	if (hasDelay === Boolean(command))
		throw new Error("Give exactly one of delay_minutes or command.");
	if (!command && params.timeout_minutes !== undefined)
		throw new Error("timeout_minutes only applies to command wakeups.");

	if (pendingCount >= MAX_PENDING_WAKEUPS)
		throw new Error(
			`${pendingCount} wakeups are already pending, the limit is ${MAX_PENDING_WAKEUPS}. Cancel one first.`,
		);

	if (command) {
		const timeout =
			params.timeout_minutes === undefined
				? DEFAULT_COMMAND_TIMEOUT_MINUTES
				: positiveMinutes(
						params.timeout_minutes,
						"timeout_minutes",
						MAX_COMMAND_TIMEOUT_MINUTES,
					);
		return { kind: "command", reason, command, timeoutMs: timeout * MINUTE_MS };
	}

	const delay = positiveMinutes(
		params.delay_minutes,
		"delay_minutes",
		MAX_DELAY_MINUTES,
	);
	return { kind: "timer", reason, delayMs: delay * MINUTE_MS };
}

/** Appends a chunk and keeps only the last `limit` characters. */
export function appendTail(
	current: string,
	chunk: string,
	limit = OUTPUT_TAIL_CHARS,
): string {
	const next = current + chunk;
	return next.length > limit ? next.slice(next.length - limit) : next;
}

export function formatDuration(ms: number): string {
	const totalSeconds = Math.max(0, Math.round(ms / 1000));
	if (totalSeconds < 60) return `${totalSeconds} s`;
	const totalMinutes = Math.round(totalSeconds / 60);
	if (totalMinutes < 60) return `${totalMinutes} min`;
	const hours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;
	return minutes ? `${hours} h ${minutes} min` : `${hours} h`;
}

function fence(text: string): string {
	const longest = Math.max(
		2,
		...Array.from(text.matchAll(/`+/g), (m) => m[0].length),
	);
	const ticks = "`".repeat(longest + 1);
	return `${ticks}\n${text}\n${ticks}`;
}

/** The message that starts the agent's turn when a wakeup fires. */
export function formatWakeMessage(
	wakeup: {
		id: string;
		reason: string;
		command?: string;
		createdAt: number;
		output?: string;
	},
	outcome: WakeupOutcome,
	now: number,
): string {
	const elapsed = formatDuration(now - wakeup.createdAt);
	const lines = [`Wakeup ${wakeup.id} fired: ${wakeup.reason}`];

	if (outcome.type === "timer") {
		lines.push(`Scheduled ${elapsed} ago.`);
		return lines.join("\n");
	}

	const command = `\`${wakeup.command}\``;
	if (outcome.type === "exit") {
		const status =
			outcome.code === null
				? `was stopped by ${outcome.signal ?? "a signal"}`
				: `exited with code ${outcome.code}`;
		lines.push(`Command ${command} ${status} after ${elapsed}.`);
	} else if (outcome.type === "timeout") {
		lines.push(
			`Command ${command} was still running after ${elapsed} and was stopped at its timeout.`,
		);
	} else {
		lines.push(`Command ${command} could not start: ${outcome.message}`);
	}

	const output = wakeup.output?.trim();
	lines.push("", output ? `Last output:\n${fence(output)}` : "No output.");
	return lines.join("\n");
}

/** One line per pending wakeup, for /wakeups and cancel results. */
export function formatPendingList(
	wakeups: Array<{
		id: string;
		reason: string;
		command?: string;
		dueAt?: number;
		createdAt: number;
	}>,
	now: number,
): string {
	if (wakeups.length === 0) return "No pending wakeups.";
	return wakeups
		.map((w) => {
			const when = w.command
				? `when \`${w.command}\` exits (running ${formatDuration(now - w.createdAt)})`
				: `in ${formatDuration((w.dueAt ?? now) - now)}`;
			return `${w.id}: ${when}: ${w.reason}`;
		})
		.join("\n");
}
