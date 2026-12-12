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
	/** Dollars spent on this task so far, sub-tasks included. */
	spentUsd: number;
	/** Calls in a row on the current model that took longer than the policy's latency target. */
	slowCallsInARow: number;
}

export interface Advice {
	tier: number;
	effort: Effort;
	/** 0..1, how sure the engine is. Logged; the policy may ignore it. */
	confidence: number;
	why: string[];
	/** What asking a hosted engine cost, when one was asked (jev). Logged with the decision. */
	classifier?: { model: string; usd: number; latency_s: number; reused: boolean } | null;
}

/** A hosted classifier's answer to one choice question: a probability per choice. */
export interface ClassifyOutcome {
	model: string;
	probabilities: Record<string, number>;
	usd: number;
	latency_s: number;
}

/** What the router lends an engine for one call. */
export interface EngineContext {
	/** Ask the configured classifier one choice question; null when none is set up, it fails or it is too slow. */
	classify?: (state: Record<string, number | string | boolean>, question: { instructions: string; criteria: Record<string, string> }) => Promise<ClassifyOutcome | null>;
}

export interface Engine {
	name: string;
	suggest(f: Features, ctx?: EngineContext): Advice | Promise<Advice>;
}
