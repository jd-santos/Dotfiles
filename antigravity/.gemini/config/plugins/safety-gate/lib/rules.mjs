/**
 * Pure policy evaluation for the Antigravity safety-gate PreToolUse hook.
 *
 * Returns:
 * - { decision: "deny", reason } for prohibited secret file access
 * - { decision: "force_ask", reason } for recognized high-risk commands
 * - null when the hook has no opinion (ordinary tool calls fall through to
 *   Antigravity's built-in sandbox and approval rules)
 */
import { basename } from "node:path";

const FILE_TOOLS = new Set(["read_file", "write_file", "edit_file"]);

const FILE_READ_COMMANDS = new Set([
	".",
	"awk",
	"base64",
	"bat",
	"cat",
	"grep",
	"head",
	"less",
	"more",
	"nl",
	"od",
	"pbcopy",
	"rg",
	"sed",
	"source",
	"strings",
	"tail",
	"xxd",
]);

const PERMISSION_CHANGE_COMMANDS = new Set(["chgrp", "chmod", "chown"]);
const REMOTE_COMMANDS = new Set(["scp", "sftp", "ssh"]);

const EXECUTION_WRAPPER_VALUE_OPTIONS = {
	command: [],
	doas: ["-u"],
	env: ["-u", "--unset", "-C", "--chdir", "-a", "--argv0"],
	exec: ["-a"],
	gtimeout: ["-k", "--kill-after", "-s", "--signal"],
	nice: ["-n", "--adjustment"],
	nohup: [],
	stdbuf: ["-i", "--input", "-o", "--output", "-e", "--error"],
	sudo: ["-u", "-g", "-C", "-h", "-p", "-r", "-t", "-T", "-U"],
	time: ["-o", "--output", "-f", "--format"],
	timeout: ["-k", "--kill-after", "-s", "--signal"],
	xargs: [
		"-a",
		"--arg-file",
		"-E",
		"-I",
		"-L",
		"-n",
		"--max-args",
		"-P",
		"--max-procs",
		"-s",
		"--max-chars",
	],
};

function commandName(token) {
	return basename(token);
}

/**
 * Determine whether a file path matches a prohibited secret pattern.
 * Allows Varlock schema files (.env.schema, .env-schema).
 */
function isSecretFilePath(filePath) {
	if (!filePath || typeof filePath !== "string") return false;
	const trimmed = filePath.trim();
	if (!trimmed) return false;

	const normalized = trimmed.replaceAll("\\", "/").replace(/\/+$/, "");
	const base = basename(normalized);
	const lowerBase = base.toLowerCase();
	const lowerPath = normalized.toLowerCase();

	// Allowed Varlock schema exception.
	if (lowerBase === ".env.schema" || lowerBase === ".env-schema") {
		return false;
	}

	if (lowerBase.startsWith(".env")) return true;
	if (/(credentials|secrets|token)/i.test(base)) return true;
	if (/\.(key|pem)$/i.test(base)) return true;
	if (/(?:^|\/)\.aws\/credentials$/.test(lowerPath)) return true;
	if (/(?:^|\/)\.ssh\/id_(?:rsa|ed25519)[^/]*$/.test(lowerPath)) return true;

	return false;
}

/**
 * Split a shell command line into chained parts with quote awareness.
 */
function splitShellChains(command) {
	const parts = [];
	let current = "";
	let quote;
	let escaped = false;

	const pushPart = () => {
		const trimmed = current.trim();
		if (trimmed) parts.push(trimmed);
		current = "";
	};

	for (let i = 0; i < command.length; i++) {
		const char = command[i];
		const next = command[i + 1];

		if (escaped) {
			current += char;
			escaped = false;
			continue;
		}
		if (char === "\\" && quote !== "'") {
			current += char;
			escaped = true;
			continue;
		}
		if (quote) {
			current += char;
			if (char === quote) quote = undefined;
			continue;
		}
		if (char === "'" || char === '"') {
			quote = char;
			current += char;
			continue;
		}
		if (char === "\n" || char === ";") {
			pushPart();
			continue;
		}
		if ((char === "&" && next === "&") || (char === "|" && next === "|")) {
			pushPart();
			i++;
			continue;
		}
		if (char === "|") {
			pushPart();
			continue;
		}
		current += char;
	}

	pushPart();
	return parts;
}

/**
 * Split a single shell command part into unquoted words.
 */
function splitShellWords(part) {
	const words = [];
	let current = "";
	let quote;
	let escaped = false;

	const pushWord = () => {
		if (current) words.push(current);
		current = "";
	};

	for (const char of part.trim()) {
		if (escaped) {
			current += char;
			escaped = false;
			continue;
		}
		if (char === "\\" && quote !== "'") {
			escaped = true;
			continue;
		}
		if (quote) {
			if (char === quote) quote = undefined;
			else current += char;
			continue;
		}
		if (char === "'" || char === '"') {
			quote = char;
			continue;
		}
		if (/\s/.test(char)) pushWord();
		else current += char;
	}

	pushWord();
	return words;
}

function commandWordIndex(words) {
	let index = 0;
	while (index < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index])) {
		index++;
	}
	return index < words.length ? index : undefined;
}

function unwrappedCommandIndex(words) {
	let index = commandWordIndex(words);
	while (index !== undefined) {
		const wrapper = commandName(words[index]);
		if (!Object.hasOwn(EXECUTION_WRAPPER_VALUE_OPTIONS, wrapper)) {
			return index;
		}
		const valuedOptions = EXECUTION_WRAPPER_VALUE_OPTIONS[wrapper];
		let next = index + 1;
		while (next < words.length) {
			const word = words[next];
			if (wrapper === "command" && (word === "-v" || word === "-V")) {
				return undefined;
			}
			if (word === "--") {
				next++;
				break;
			}
			if (valuedOptions.includes(word)) {
				next += 2;
			} else if (
				word.startsWith("-") ||
				(wrapper === "env" && /^[A-Za-z_][A-Za-z0-9_]*=/.test(word))
			) {
				next++;
			} else {
				break;
			}
		}
		if (wrapper === "timeout" || wrapper === "gtimeout") next++;
		index = next < words.length ? next : undefined;
	}
	return undefined;
}

function extractInputRedirectionTargets(part) {
	const targets = [];
	const words = splitShellWords(part);
	for (let i = 0; i < words.length; i++) {
		const word = words[i];
		if (word === "<" && words[i + 1]) {
			targets.push(words[i + 1]);
		} else if (word.startsWith("<") && !word.startsWith("<<") && word.length > 1) {
			targets.push(word.slice(1));
		}
	}
	return targets;
}

function checkSecretReadInPart(part, words, cmdIdx) {
	const cmd = commandName(words[cmdIdx]);

	// Check input redirection into read commands (e.g., `cat < .env`).
	if (FILE_READ_COMMANDS.has(cmd)) {
		for (const target of extractInputRedirectionTargets(part)) {
			if (isSecretFilePath(target)) {
				return {
					decision: "deny",
					reason: `Blocked reading prohibited secret file: ${target}`,
				};
			}
		}

		let afterDoubleDash = false;
		for (let i = cmdIdx + 1; i < words.length; i++) {
			const word = words[i];
			if (!afterDoubleDash && word === "--") {
				afterDoubleDash = true;
				continue;
			}
			if (!afterDoubleDash && word.startsWith("-")) {
				const eqIdx = word.indexOf("=");
				if (eqIdx > 0) {
					const val = word.slice(eqIdx + 1);
					if (isSecretFilePath(val)) {
						return {
							decision: "deny",
							reason: `Blocked reading prohibited secret file: ${val}`,
						};
					}
				}
				continue;
			}
			if (word.startsWith("<") || word.startsWith(">")) continue;
			if (isSecretFilePath(word)) {
				return {
					decision: "deny",
					reason: `Blocked reading prohibited secret file: ${word}`,
				};
			}
		}
	}

	return null;
}

function isRecursiveOrForcedRm(args) {
	for (const arg of args) {
		if (arg === "--") break;
		if (!arg.startsWith("-") || arg === "-") continue;
		if (arg === "--recursive" || arg === "--force") return true;
		if (!arg.startsWith("--")) {
			const flags = arg.slice(1);
			if (/[rRf]/.test(flags)) return true;
		}
	}
	return false;
}

function gitSubcommandIndex(words) {
	const optionsWithValues = new Set([
		"-C",
		"-c",
		"--config-env",
		"--git-dir",
		"--namespace",
		"--work-tree",
	]);
	let index = 1;
	while (index < words.length) {
		const word = words[index];
		if (word === "--") return index + 1;
		if (optionsWithValues.has(word)) {
			index += 2;
			continue;
		}
		if (/^--(config-env|git-dir|namespace|work-tree)=/.test(word)) {
			index++;
			continue;
		}
		if (word.startsWith("-")) {
			index++;
			continue;
		}
		return index;
	}
	return undefined;
}

function gitRiskArguments(args, subcommand) {
	const shortValues = subcommand === "clean" ? ["e"] : subcommand === "push" ? ["o"] : [];
	const longValues =
		subcommand === "clean"
			? ["--exclude"]
			: subcommand === "push"
				? ["--push-option", "--repo", "--receive-pack", "--exec"]
				: ["--pathspec-from-file"];
	const options = [];
	const operands = [];
	let positional = false;

	for (let index = 0; index < args.length; index++) {
		const arg = args[index];
		if (positional || !arg.startsWith("-") || arg === "-") {
			operands.push(arg);
			continue;
		}
		if (arg === "--") {
			positional = true;
			continue;
		}
		if (arg.startsWith("--")) {
			options.push(arg);
			if (!arg.includes("=") && longValues.some((option) => option.startsWith(arg))) {
				index++;
			}
			continue;
		}
		for (let offset = 1; offset < arg.length; offset++) {
			const flag = arg[offset];
			options.push(`-${flag}`);
			if (shortValues.includes(flag)) {
				if (offset === arg.length - 1) index++;
				break;
			}
		}
	}

	return { options, operands };
}

function destructiveGitReason(words, cmdIdx) {
	if (commandName(words[cmdIdx]) !== "git") return null;
	const gitWords = ["git", ...words.slice(cmdIdx + 1)];
	const subIdx = gitSubcommandIndex(gitWords);
	if (subIdx === undefined || subIdx >= gitWords.length) return null;

	const subcommand = gitWords[subIdx];
	const { options, operands } = gitRiskArguments(gitWords.slice(subIdx + 1), subcommand);

	if (
		subcommand === "reset" &&
		options.some((option) => option.startsWith("--") && "--hard".startsWith(option))
	) {
		return "git reset --hard discards uncommitted work.";
	}

	if (subcommand === "clean") {
		let dryRun = false;
		let force = false;
		let understood = true;
		for (const option of options) {
			if (option === "-n" || option === "--dry-run") dryRun = true;
			else if (option === "--no-dry-run") dryRun = false;
			else if (option === "-f" || option === "--force") force = true;
			else if (!/^-[dfiqxXe]$|^--(?:interactive|quiet|exclude(?:=.*)?)$/.test(option)) {
				understood = false;
			}
		}
		if (!dryRun && (force || !understood)) {
			return "git clean permanently deletes untracked files.";
		}
	}

	if (
		subcommand === "push" &&
		(options.some(
			(arg) =>
				arg === "-f" ||
				arg === "-d" ||
				(arg.startsWith("--") &&
					["--force", "--force-with-lease", "--force-if-includes", "--mirror", "--delete"].some(
						(option) => option.startsWith(arg.split("=")[0]),
					)),
		) ||
			operands.some((arg) => arg.startsWith("+") || arg.startsWith(":")))
	) {
		return "git push can overwrite or delete remote history.";
	}

	return null;
}

function checkHighRiskInPart(words, cmdIdx) {
	const cmd = commandName(words[cmdIdx]);
	const args = words.slice(cmdIdx + 1);

	if (cmd === "rm" && isRecursiveOrForcedRm(args)) {
		return {
			decision: "force_ask",
			reason: "Recursive or forced deletion requires confirmation.",
		};
	}

	if (PERMISSION_CHANGE_COMMANDS.has(cmd)) {
		return {
			decision: "force_ask",
			reason: `${cmd} changes file permissions or ownership and requires confirmation.`,
		};
	}

	if (REMOTE_COMMANDS.has(cmd)) {
		return {
			decision: "force_ask",
			reason: `${cmd} connects to or transfers files with a remote host and requires confirmation.`,
		};
	}

	const gitReason = destructiveGitReason(words, cmdIdx);
	if (gitReason) {
		return {
			decision: "force_ask",
			reason: gitReason,
		};
	}

	return null;
}

function evaluateRunCommand(commandLine) {
	if (!commandLine || typeof commandLine !== "string") return null;

	const parts = splitShellChains(commandLine);
	const parsedParts = [];

	for (const part of parts) {
		const words = splitShellWords(part);
		const cmdIdx = unwrappedCommandIndex(words);
		if (cmdIdx !== undefined) {
			parsedParts.push({ part, words, cmdIdx });
		}
	}

	// Pass 1: hard deny always takes precedence over force_ask.
	for (const { part, words, cmdIdx } of parsedParts) {
		const denied = checkSecretReadInPart(part, words, cmdIdx);
		if (denied) return denied;
	}

	// Pass 2: high-risk commands require explicit confirmation.
	for (const { words, cmdIdx } of parsedParts) {
		const risk = checkHighRiskInPart(words, cmdIdx);
		if (risk) return risk;
	}

	return null;
}

/**
 * Evaluate a PreToolUse `toolCall` object.
 * @param {{ name?: string, args?: Record<string, unknown> } | null | undefined} toolCall
 * @returns {{ decision: "deny" | "force_ask", reason: string } | null}
 */
function evaluateToolCall(toolCall) {
	if (!toolCall || typeof toolCall !== "object") return null;
	const name = toolCall.name;
	const args = toolCall.args ?? {};

	if (FILE_TOOLS.has(name)) {
		const targetPath = args.Path ?? args.path;
		if (typeof targetPath === "string" && isSecretFilePath(targetPath)) {
			return {
				decision: "deny",
				reason: `Access to prohibited secret file is blocked: ${targetPath}`,
			};
		}
		return null;
	}

	if (name === "run_command") {
		const commandLine = args.CommandLine ?? args.command;
		return evaluateRunCommand(commandLine);
	}

	return null;
}

export { evaluateToolCall, isSecretFilePath, splitShellChains, splitShellWords };
