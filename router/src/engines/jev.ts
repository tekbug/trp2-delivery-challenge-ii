// E2: a hosted decision model (TypeSafe's Jev, through Pi's classifier API) picks the tier.
//
// Adapted from Pi 1.8.0's examples/extensions/jev-router.ts (MIT), which asks Jev to rate the
// first prompt. Here Jev is asked, from the session's signals, which tier should make the next call.
// What it is shown is numbers and fixed words only: no task text, no file names, no command output,
// so nothing in the repository can talk to it (router/test/injection.test.ts covers the router).
// Effort still comes from the rules engine, and the policy still decides: floors, holds and the
// work-phase floor apply to Jev's advice exactly as to the rules engine's.
//
// Jev is asked again only when the signals change; otherwise its last answer is reused, so a
// session pays for a handful of classifications, not one per call. When no classifier is set up,
// it fails, or it is slow, the rules engine's advice is used and the record says so.

import { rulesEngine } from "./rules.ts";
import type { Advice, Engine, EngineContext, Features } from "./types.ts";

/** Above any tier in the pool, as in rules.ts: the policy resolves it to the strongest model. */
const STRONGEST = 99;

export const QUESTION = {
	instructions:
		"A coding agent is fixing an issue in a repository. `state` describes the session so far. " +
		"Which model should make the agent's next call? Cheaper is better when it is enough; a weaker model " +
		"that writes a wrong change costs more than it saves.",
	criteria: {
		cheapest: "Reading and searching the code: nothing has been changed or tested yet, and nothing is failing.",
		middle: "Still reading, but the cheapest model has started to struggle: some failed commands or slow progress.",
		strongest:
			"Writing or testing a change, failing tests, repeated failures, editing the same place again, long exploration without a change, or sensitive files.",
	},
};
const CHOICE_TIER: Record<string, number> = { cheapest: 0, middle: 1, strongest: STRONGEST };

/** The classifier's view of the session: counts and fixed words, nothing copied from the session. */
export function jevState(f: Features): Record<string, number | string | boolean> {
	return {
		phase: f.phase,
		current_model: f.currentTier === null ? "none yet" : f.currentTier === 0 ? "cheapest" : f.currentTier === 1 ? "middle" : "strongest",
		calls_so_far: f.callIndex,
		turns_spent_reading: f.exploringTurns,
		failed_commands_in_a_row: f.failedCommandsInARow,
		failing_test_runs_in_a_row: f.failingTestRunsInARow,
		turns_without_progress: f.turnsWithoutProgress,
		edits_to_the_same_place: f.maxSameRegionEdits,
		good_turns_in_a_row: f.greenTurnsInARow,
		files_touched: f.pathsTouched.length,
		prompt_cache: f.cache,
	};
}

/** Signals that change Jev's answer; counts are capped where the policy stops caring. */
function signature(f: Features): string {
	const cap = (x: number, n: number) => Math.min(x, n);
	return JSON.stringify([f.phase, f.currentTier, f.cache, cap(f.exploringTurns, 9), cap(f.failedCommandsInARow, 4), cap(f.failingTestRunsInARow, 3), cap(f.turnsWithoutProgress, 6), cap(f.maxSameRegionEdits, 4), cap(f.greenTurnsInARow, 4)]);
}

export function createJevEngine(): Engine {
	let last: { session: number; sig: string; advice: Advice } | null = null;
	return {
		name: "jev",
		async suggest(f: Features, ctx?: EngineContext): Promise<Advice> {
			const rules = rulesEngine.suggest(f) as Advice;
			if (f.callIndex === 0) last = null; // a new session
			const sig = signature(f);
			if (last && last.sig === sig) {
				return { ...last.advice, effort: rules.effort, why: [...last.advice.why, "signals unchanged since the last classification: answer reused"], classifier: last.advice.classifier ? { ...last.advice.classifier, usd: 0, latency_s: 0, reused: true } : null };
			}
			const out = ctx?.classify ? await ctx.classify(jevState(f), QUESTION) : null;
			if (!out) return { ...rules, why: ["jev unavailable: the rules engine's advice", ...rules.why], classifier: null };
			const [choice, p] = Object.entries(out.probabilities).filter(([k]) => k in CHOICE_TIER).sort((a, b) => b[1] - a[1])[0] ?? [];
			if (choice === undefined) return { ...rules, why: ["jev gave no usable answer: the rules engine's advice", ...rules.why], classifier: null };
			const shown = Object.entries(out.probabilities).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(", ");
			const advice: Advice = {
				tier: CHOICE_TIER[choice],
				effort: rules.effort,
				confidence: p,
				why: [`jev: ${choice} (${shown})`],
				classifier: { model: out.model, usd: out.usd, latency_s: out.latency_s, reused: false },
			};
			last = { session: f.callIndex, sig, advice };
			return advice;
		},
	};
}
