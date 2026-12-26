import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

type Registration = { dispose(): void };
type RegisterRequired = (options: {
	sessionId: string;
	extensions: { id: string; path: string }[];
	requireForAllRunners: boolean;
}) => Registration;
type RegisterCeiling = (options: {
	sessionId: string;
	source: string;
	ceiling: { allowedTools: string[] };
}) => Registration;

export async function bindChildPermissions(ctx: ExtensionContext) {
	const { getAgentDir } = await import("@earendil-works/pi-coding-agent");
	const resolvePackage = createRequire(join(getAgentDir(), "npm", "package.json")).resolve;
	try {
		resolvePackage("pi-subagents");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "MODULE_NOT_FOUND") return;
		throw error;
	}
	const [{ registerRequiredChildExtensions }, { registerSubagentCapabilityCeiling }] = await Promise.all([
		import(pathToFileURL(resolvePackage("pi-subagents/required-child-extensions")).href) as Promise<{ registerRequiredChildExtensions: RegisterRequired }>,
		import(pathToFileURL(resolvePackage("pi-subagents/capability-ceiling")).href) as Promise<{ registerSubagentCapabilityCeiling: RegisterCeiling }>,
	]);

	// 0.78.0 uses both the Pi UUID and the file-based identity across launch paths.
	const identities = [...new Set([ctx.sessionManager.getSessionId(), ctx.sessionManager.getSessionFile()].filter((id): id is string => !!id))];
	const extensions = [
		{ id: "dotfiles-permission-gate", path: fileURLToPath(new URL("../permission-gate.ts", import.meta.url)) },
		{ id: "dotfiles-permission-child-marker", path: fileURLToPath(new URL("./permission-gate-child.ts", import.meta.url)) },
	];
	const required: Registration[] = [];
	const restrictions: Registration[] = [];
	const clear = (registrations: Registration[]) => {
		for (const registration of registrations.splice(0)) registration.dispose();
	};
	try {
		for (const sessionId of identities) {
			required.push(registerRequiredChildExtensions({ sessionId, extensions, requireForAllRunners: true }));
		}
	} catch (error) {
		clear(required);
		throw error;
	}
	return {
		restrict(restricted: boolean) {
			if (!restricted) return clear(restrictions);
			if (restrictions.length) return;
			// Headless children cannot prompt or replay granular parent rules. Use the
			// native launch ceiling so a child cannot do work the parent would gate.
			for (const sessionId of identities) {
				restrictions.push(registerSubagentCapabilityCeiling({
					sessionId,
					source: "permission-gate",
					ceiling: { allowedTools: ["read", "grep", "find", "ls"] },
				}));
			}
		},
		dispose() {
			clear(restrictions);
			clear(required);
		},
	};
}
