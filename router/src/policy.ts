// Policy: loads policy.yaml and turns engine advice into a decision. Floors are applied after the
// engine, so no advice (and nothing in the task text) can push a decision below them.

import { readFileSync } from "node:fs";
import { parse } from "yaml";
import type { Advice, Features } from "./engines/types.ts";

interface Rule { id: string; why?: string; when?: Record<string, number | string>; by_tiers?: number }
interface Floor { id: string; paths: string[]; min_tier: number; why?: string; re?: RegExp[] }
interface NoSwitch { id: string; why?: string; min_turns_between_switches?: number; max_switches_per_task?: number }

export interface Policy {
	version: string;
	models: { id: string; tier: number; note?: string }[];
	when_routing_is_off: string;
	limits: { cost_ceiling_per_task_usd: number; latency_target_per_call_s: number };
	floors: Floor[];
	step_up: Rule[];
	step_down: Rule[];
	no_switch: NoSwitch[];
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
	for (const f of p.floors ?? []) f.re = f.paths.map(globToRegExp);
	p.floors ??= [];
	p.step_up ??= [];
	p.step_down ??= [];
	p.no_switch ??= [];
	return p;
}

export interface Decision {
	model: string;
	tier: number;
	effort: Advice["effort"];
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
		cache: f.cache,
	};
	return Object.entries(when).every(([k, v]) => (typeof v === "number" ? Number(map[k] ?? 0) >= v : map[k] === v));
}

/**
 * advice + features -> decision. `available` = policy models that have credentials right now.
 * `payback` tells whether a switch from `current` to a candidate pays back before the task ends.
 */
export function applyPolicy(
	p: Policy,
	advice: Advice,
	f: Features,
	current: string | undefined,
	available: Set<string>,
	payback: (candidate: string) => boolean,
): Decision {
	const fired: string[] = [];
	const unmet: string[] = [];
	const pool = p.models.filter((m) => available.has(m.id)).sort((a, b) => a.tier - b.tier);
	if (pool.length === 0) throw new Error("no policy model has credentials");
	const tierOf = (id?: string) => p.models.find((m) => m.id === id)?.tier ?? null;
	const curTier = tierOf(current);

	let target = advice.tier;

	let steppedUp = false;
	for (const r of p.step_up) {
		if (counterMet(r.when, f)) {
			target = Math.max(target, (curTier ?? 0) + (r.by_tiers ?? 1));
			fired.push(r.id);
			steppedUp = true;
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
	for (const fl of p.floors) {
		if (f.pathsTouched.some((path) => fl.re?.some((re) => re.test(path)))) {
			floorTier = Math.max(floorTier, fl.min_tier);
			fired.push(fl.id);
		}
	}
	if (floorTier > target) target = floorTier;

	// Lowest pool model at or above the target tier; the strongest one if none reaches it.
	let pick = pool.find((m) => m.tier >= target) ?? pool[pool.length - 1];
	if (floorTier >= 0 && pick.tier < floorTier) unmet.push(`FLOOR-UNMET(min ${floorTier}, best ${pick.tier})`);

	// No-switch rules. They hold the current model, but never below a floor or against a step-up.
	const switching = current !== undefined && pick.id !== current && available.has(current);
	const currentMeetsFloor = curTier !== null && curTier >= floorTier;
	if (switching && currentMeetsFloor && !steppedUp) {
		const hold = (id: string) => {
			fired.push(id);
			pick = pool.find((m) => m.id === current) ?? pick;
		};
		const dwell = p.no_switch.find((r) => r.min_turns_between_switches !== undefined);
		const maxSw = p.no_switch.find((r) => r.max_switches_per_task !== undefined);
		if (f.reason === "continuation" && p.no_switch.some((r) => r.id === "HOLD-MID-TOOL-SEQUENCE")) hold("HOLD-MID-TOOL-SEQUENCE");
		else if (dwell && f.switches > 0 && f.turnsSinceSwitch < (dwell.min_turns_between_switches ?? 0)) hold(dwell.id);
		else if (maxSw && f.switches >= (maxSw.max_switches_per_task ?? Infinity)) hold(maxSw.id);
		else if (p.no_switch.some((r) => r.id === "HOLD-NO-PAYBACK") && !payback(pick.id)) hold("HOLD-NO-PAYBACK");
	}

	return { model: pick.id, tier: pick.tier, effort: advice.effort, fired, unmet, stay: pick.id === current };
}
