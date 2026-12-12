// Policy: loads policy.yaml and turns engine advice into a decision. Floors are applied after the
// engine, so no advice (and nothing in the task text) can push a decision below them.

import { readFileSync } from "node:fs";
import { parse } from "yaml";
import type { Advice, Features } from "./engines/types.ts";

type TierRef = number | "strongest";
/** `trouble: false`: the rule moves the work but says nothing about the model struggling, so it never raises effort. */
interface Rule { id: string; why?: string; when?: Record<string, number | string>; by_tiers?: number; to_tier?: TierRef; trouble?: boolean }
/** Per task and per call. LIMIT-COST-CEILING enforces the first; the second feeds `slow_calls_in_a_row`. */
interface Limits { cost_ceiling_per_task_usd: number; latency_target_per_call_s: number; rules?: { id: string; why?: string }[] }
/** A floor applies to paths the session touched, or to a phase of the work. */
interface Floor { id: string; paths?: string[]; phase?: string; min_tier: TierRef; why?: string; re?: RegExp[] }
interface EffortPolicy {
	/** "session" = the level Pi was started with (configuration A's default effort). */
	default: string;
	/** UP-EFFORT: a step-up rule fired but the model is already the strongest allowed. */
	on_step_up_at_strongest: string;
	why?: string;
}
/** `when`: the rule holds only while this is true (for example, while the cache is warm). */
interface NoSwitch { id: string; why?: string; when?: Record<string, number | string>; min_turns_between_switches?: number; max_switches_per_task?: number }
/**
 * Level 2. A sub-task gets a fresh context and a written spec, never the parent's history.
 * `trigger: early_stop`: a model below `to_tier` ended its turn (no tool call; finished or cut off at
 * its output limit) in a phase not listed in `unless_phase`.
 */
export interface SubtaskRule { id: string; trigger: "early_stop"; unless_phase?: string[]; to_tier: TierRef; effort: string; max_per_task: number; why?: string }

export interface Policy {
	version: string;
	models: { id: string; tier: number; note?: string }[];
	when_routing_is_off: string;
	limits?: Limits;
	floors: Floor[];
	step_up: Rule[];
	step_down: Rule[];
	no_switch: NoSwitch[];
	effort?: EffortPolicy;
	subtasks: SubtaskRule[];
}

// Placeholders first, so a later replacement cannot rewrite the regex an earlier one inserted.
// (v0.1.0 replaced `*` after inserting `.*`, so `**/payments/**` missed nested paths; see OBS-4.)
export function globToRegExp(glob: string): RegExp {
	const re = glob
		.replace(/[.+^${}()|[\]\\]/g, "\\$&")
		.replace(/\*\*\//g, "\u0000")
		.replace(/\*\*/g, "\u0001")
		.replace(/\*/g, "[^/]*")
		.replace(/\u0000/g, "(?:.*/)?")
		.replace(/\u0001/g, ".*");
	return new RegExp(`^${re}$`);
}

export function loadPolicy(path: string): Policy {
	const p = parse(readFileSync(path, "utf8")) as Policy;
	if (!p?.version || !Array.isArray(p.models) || p.models.length === 0) throw new Error(`policy ${path}: needs version and at least one model`);
	if (!p.models.some((m) => m.id === p.when_routing_is_off)) throw new Error(`policy ${path}: when_routing_is_off must be one of models`);
	for (const f of p.floors ?? []) {
		if (!f.paths && !f.phase) throw new Error(`policy ${path}: floor ${f.id} needs paths or a phase`);
		f.re = (f.paths ?? []).map(globToRegExp);
	}
	p.floors ??= [];
	p.step_up ??= [];
	p.step_down ??= [];
	p.no_switch ??= [];
	p.subtasks ??= [];
	for (const r of p.subtasks) {
		if (r.trigger !== "early_stop") throw new Error(`policy ${path}: sub-task rule ${r.id} has unknown trigger ${r.trigger}`);
		if (!(r.max_per_task >= 1)) throw new Error(`policy ${path}: sub-task rule ${r.id} needs max_per_task >= 1`);
	}
	return p;
}

export interface Decision {
	model: string;
	tier: number;
	/** "session" (keep the level Pi was given) or a raised level. Decided by the policy, not the engine. */
	effort: string;
	fired: string[];
	unmet: string[];
	/** True when the decision keeps the model that served the last call. */
	stay: boolean;
}

function counterMet(when: Record<string, number | string> | undefined, f: Features): boolean {
	if (!when) return false;
	const map: Record<string, number | string> = {
		failing_test_runs_in_a_row: f.failingTestRunsInARow,
		failed_commands_in_a_row: f.failedCommandsInARow,
		turns_without_progress: f.turnsWithoutProgress,
		edits_to_same_region: f.maxSameRegionEdits,
		green_turns_in_a_row: f.greenTurnsInARow,
		exploring_turns: f.exploringTurns,
		slow_calls_in_a_row: f.slowCallsInARow,
		cache: f.cache,
		phase: f.phase,
	};
	return Object.entries(when).every(([k, v]) => (typeof v === "number" ? Number(map[k] ?? 0) >= v : map[k] === v));
}

/**
 * advice + features -> decision. `available` = policy models that have credentials right now.
 * `payback` tells whether a switch from `current` to a candidate pays back before the task ends.
 * `callUsd` is the estimated cost of the next call on a candidate; without it the ceiling is not checked.
 */
export function applyPolicy(
	p: Policy,
	advice: Advice,
	f: Features,
	current: string | undefined,
	available: Set<string>,
	payback: (candidate: string) => boolean,
	callUsd?: (candidate: string) => number,
): Decision {
	const fired: string[] = [];
	const unmet: string[] = [];
	const pool = p.models.filter((m) => available.has(m.id)).sort((a, b) => a.tier - b.tier);
	if (pool.length === 0) throw new Error("no policy model has credentials");
	const tierOf = (id?: string) => p.models.find((m) => m.id === id)?.tier ?? null;
	const curTier = tierOf(current);
	const strongest = pool[pool.length - 1].tier;
	const resolve = (t: TierRef) => (t === "strongest" ? strongest : t);

	let target = advice.tier;

	let steppedUp = false;
	// A trouble signal (failing tests, failed commands, no progress, same region): rules that move by
	// tiers. Rules that name a tier (to_tier) move the work to a model; they are not trouble.
	let troubled = false;
	for (const r of p.step_up) {
		if (counterMet(r.when, f)) {
			if (r.trouble === false && curTier === strongest) continue; // nowhere to move, and not a reason to think harder
			target = Math.max(target, r.to_tier !== undefined ? resolve(r.to_tier) : (curTier ?? 0) + (r.by_tiers ?? 1));
			fired.push(r.id);
			steppedUp = true;
			if (r.to_tier === undefined && r.trouble !== false) troubled = true;
		}
	}
	if (!steppedUp) {
		for (const r of p.step_down) {
			if (counterMet(r.when, f) && curTier !== null) {
				target = Math.min(target, curTier - (r.by_tiers ?? 1));
				fired.push(r.id);
			}
		}
	}

	let floorTier = -1;
	let wanted = -1; // the tier the policy asks for, whether or not a model of that tier is available right now
	const strongestInPolicy = Math.max(...p.models.map((m) => m.tier));
	let pathFloor = -1; // the part of it that protects sensitive code: no limit goes below this
	for (const fl of p.floors) {
		const byPath = f.pathsTouched.some((path) => fl.re?.some((re) => re.test(path)));
		const byPhase = fl.phase !== undefined && fl.phase === f.phase;
		if (byPath || byPhase) {
			floorTier = Math.max(floorTier, resolve(fl.min_tier));
			wanted = Math.max(wanted, fl.min_tier === "strongest" ? strongestInPolicy : fl.min_tier);
			if (byPath) pathFloor = Math.max(pathFloor, resolve(fl.min_tier));
			fired.push(fl.id);
		}
	}
	if (floorTier > target) target = floorTier;

	// Lowest pool model at or above the target tier; the strongest one if none reaches it.
	let pick = pool.find((m) => m.tier >= target) ?? pool[pool.length - 1];
	if (pick.tier < wanted) unmet.push(`FLOOR-UNMET(min ${wanted}, best ${pick.tier})`);

	// No-switch rules. They hold the current model, but never below a floor, never against a step-up
	// rule, and never against any move to a stronger model, whoever advised it. A missed step up costs
	// far more than an unneeded one (planning/PAPER-NOTES.md, D2), and a cost rule such as
	// HOLD-NO-PAYBACK would otherwise keep a cheap model whenever the stronger one is dearer.
	const switching = current !== undefined && pick.id !== current && available.has(current);
	const currentMeetsFloor = curTier !== null && curTier >= floorTier;
	const movingUp = curTier !== null && pick.tier > curTier;
	if (switching && currentMeetsFloor && !steppedUp && !movingUp) {
		const hold = (id: string) => {
			fired.push(id);
			pick = pool.find((m) => m.id === current) ?? pick;
		};
		const dwell = p.no_switch.find((r) => r.min_turns_between_switches !== undefined);
		const maxSw = p.no_switch.find((r) => r.max_switches_per_task !== undefined);
		const midSequence = p.no_switch.find((r) => r.id === "HOLD-MID-TOOL-SEQUENCE");
		if (f.reason === "continuation" && midSequence && (!midSequence.when || counterMet(midSequence.when, f))) hold(midSequence.id);
		else if (dwell && f.switches > 0 && f.turnsSinceSwitch < (dwell.min_turns_between_switches ?? 0)) hold(dwell.id);
		else if (maxSw && f.switches >= (maxSw.max_switches_per_task ?? Infinity)) hold(maxSw.id);
		else if (p.no_switch.some((r) => r.id === "HOLD-NO-PAYBACK") && !payback(pick.id)) hold("HOLD-NO-PAYBACK");
	}

	// Cost ceiling. If the next call on the chosen model would take the task past it, use the cheapest
	// model that the sensitive-path floors allow. This beats FLOOR-WORK-PHASE and the holds: a ceiling
	// that gives way whenever work is under way is not a ceiling. The task goes on, on a cheaper model.
	const ceiling = p.limits?.cost_ceiling_per_task_usd;
	const capped = ceiling !== undefined && callUsd !== undefined && f.spentUsd + callUsd(pick.id) > ceiling;
	if (capped) {
		const least = pool.find((m) => m.tier >= pathFloor) ?? pool[pool.length - 1];
		if (least.tier < pick.tier) pick = least;
		fired.push("LIMIT-COST-CEILING");
	}

	// Effort. Changing a model drops its cache and its thinking; on models that take a per-message
	// effort marker (Opus 5.5 and Haiku 5.5 in Pi 1.8) changing effort keeps both (eval/smoke/observations/haiku_effort).
	// So a step-up signal on the strongest model raises effort instead, and effort returns to the
	// default as soon as no step-up rule fires.
	let effort = p.effort?.default ?? "session";
	if (p.effort && troubled && !capped && pick.tier === strongest && curTier === strongest) {
		effort = p.effort.on_step_up_at_strongest;
		fired.push("UP-EFFORT");
	} else if (p.effort && f.lastEffort === p.effort.on_step_up_at_strongest && effort !== f.lastEffort) {
		fired.push("DOWN-EFFORT");
	}

	return { model: pick.id, tier: pick.tier, effort, fired, unmet, stay: pick.id === current };
}
