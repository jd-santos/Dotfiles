import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const CHILD_PERMISSION_PROBE = "permission-gate:child-startup";

// pi-subagents loads this marker alongside the gate in the child's own event bus.
export default function (pi: ExtensionAPI) {
	pi.events.on(CHILD_PERMISSION_PROBE, (probe) => {
		if (probe && typeof probe === "object" && "child" in probe && probe.child === false) {
			probe.child = true;
		}
	});
}
