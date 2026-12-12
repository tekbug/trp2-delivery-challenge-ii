// E1: hand-written rules over session features. No LLM, deterministic, microseconds per call.
//
// The shape follows what a switch loses (planning/SWITCH-QUALITY.md). Pi drops the old model's
// thinking at a switch, so a step up (cheap -> strong) costs little quality: the strong model
// re-reads the tool results. A step down after the strong model has planned loses the plan. So:
// read the code on a cheap model, make every edit and diagnosis on the strongest one, and step
// down only once the tests pass. Finishing a verified change (a last check, the summary) goes to the
// middle tier, not the cheapest: it costs a fraction of a cent, and the free model is slow.

import type { Advice, Engine, Features } from "./types.ts";

/** Above any tier in the pool: the policy picks the strongest model it allows. */
const STRONGEST = 99;

export const rulesEngine: Engine = {
	name: "rules",
	suggest(f: Features): Advice {
		const why: string[] = [];

		if (f.turnsWithoutProgress >= 4 || f.maxSameRegionEdits >= 3 || f.failingTestRunsInARow >= 1 || f.failedCommandsInARow >= 2) {
			why.push(
				`trouble: ${f.failingTestRunsInARow} failing test runs, ${f.failedCommandsInARow} failed commands in a row, ` +
					`${f.turnsWithoutProgress} turns without progress, ${f.maxSameRegionEdits} edits to one region`,
			);
			return { tier: STRONGEST, effort: "high", confidence: 0.7, why };
		}
		if (f.phase === "working") {
			why.push("working: edits and diagnosis go to the strongest model");
			return { tier: STRONGEST, effort: "medium", confidence: 0.8, why };
		}
		if (f.phase === "verified") {
			why.push(`verified: tests pass after the last edit (${f.greenTurnsInARow} green turns)`);
			return { tier: 1, effort: "low", confidence: 0.6, why };
		}
		why.push(`exploring: reading the code (${f.exploringTurns} turns so far)`);
		return { tier: 0, effort: "low", confidence: 0.6, why };
	},
};
