// E1: hand-written rules over session features. No LLM, deterministic, microseconds per call.

import type { Advice, Engine, Features } from "./types.ts";

export const rulesEngine: Engine = {
	name: "rules",
	suggest(f: Features): Advice {
		const why: string[] = [];
		let tier = 1;
		let effort: Advice["effort"] = "medium";
		let confidence = 0.5;

		if (f.turnsWithoutProgress >= 4 || f.maxSameRegionEdits >= 3) {
			tier = 3;
			effort = "high";
			confidence = 0.7;
			why.push(`${f.turnsWithoutProgress} turns without progress, ${f.maxSameRegionEdits} edits to one region`);
		} else if (f.failingTestRunsInARow >= 1 || f.failedCommandsInARow >= 2) {
			tier = 2;
			confidence = 0.6;
			why.push(`${f.failingTestRunsInARow} failing test runs, ${f.failedCommandsInARow} failed commands in a row`);
		} else if (f.greenTurnsInARow >= 3) {
			tier = 0;
			effort = "low";
			confidence = 0.6;
			why.push(`${f.greenTurnsInARow} green turns in a row`);
		} else {
			why.push("no signal yet: default start tier");
		}
		return { tier, effort, confidence, why };
	},
};
