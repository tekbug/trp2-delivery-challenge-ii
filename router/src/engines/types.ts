// The engine interface. An engine reads features and gives advice: a tier, an effort and a
// confidence. It never picks a concrete model and never sees the policy. The policy decides.

export type Effort = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface Features {
	reason: "user" | "continuation" | "retry" | "direct";
	callIndex: number;
	turnIndex: number;
	prefixTokens: number;
	cache: "warm" | "cold";
	sinceLastCallS: number | null;
	currentTier: number | null;
	failedCommandsInARow: number;
	failingTestRunsInARow: number;
	turnsWithoutProgress: number;
	/** True until the first edit or test run; turnsWithoutProgress stays 0 until then. */
	exploring: boolean;
	/** exploring -> working (first edit or test run) -> verified (tests pass after an edit). */
	phase: "exploring" | "working" | "verified";
	/** Turns spent reading before the first edit or test run (0 once work has started). */
	exploringTurns: number;
	/** Effort the router asked for on the last call: "session" or a raised level. */
	lastEffort: string;
	greenTurnsInARow: number;
	maxSameRegionEdits: number;
	switches: number;
	turnsSinceSwitch: number;
	pathsTouched: string[];
}

export interface Advice {
	tier: number;
	effort: Effort;
	/** 0..1, how sure the engine is. Logged; the policy may ignore it. */
	confidence: number;
	why: string[];
}

export interface Engine {
	name: string;
	suggest(f: Features): Advice;
}
