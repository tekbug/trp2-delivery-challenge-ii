// POLICY.md matches router/policy.yaml and the code, and every rule can fire.
// A rule in the YAML but not in POLICY.md, a number that differs between them, an id in POLICY.md
// that nothing defines, or a rule no scenario can fire: each fails here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import type { Advice, Features } from "../src/engines/types.ts";
import { applyPolicy, loadPolicy } from "../src/policy.ts";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const yamlText = readFileSync(here("../policy.yaml"), "utf8");
const raw = parse(yamlText) as Record<string, any>;
const policy = loadPolicy(here("../policy.yaml"));
const doc = readFileSync(here("../../POLICY.md"), "utf8");
const code = ["policy.ts", "index.ts"].map((f) => readFileSync(here(`../src/${f}`), "utf8")).join("\n");

const yamlRules: Record<string, any>[] = [
	...raw.floors,
	...raw.step_up,
	...raw.step_down,
	...raw.no_switch,
	...(raw.limits?.rules ?? []),
	...(raw.effort?.rules ?? []),
];
// Level 2 rules act when a session is about to end, not in applyPolicy(); anti_patterns.test.ts fires them.
const subtaskRules: Record<string, any>[] = raw.subtasks ?? [];
const documented = [...yamlRules, ...subtaskRules];
const CODE_ONLY = ["RETRY-UP-TIER", "RETRY-SAME-MODEL", "ROUTING-OFF", "DIRECT-CURRENT", "SKIP-CONTEXT-FIT", "FLOOR-UNMET"];
const row = (id: string) => doc.split("\n").find((l) => l.startsWith(`| \`${id}\``));

test("every rule in policy.yaml has a row in POLICY.md, with the same numbers", () => {
	for (const r of documented) {
		const line = row(r.id);
		assert.ok(line, `${r.id} has no row in POLICY.md`);
		const numbers = [...Object.values(r.when ?? {}), r.min_turns_between_switches, r.max_switches_per_task, r.max_per_task].filter((v) => typeof v === "number");
		for (const n of numbers) assert.match(line, new RegExp(`\\b${n}\\b`), `${r.id}: ${n} is in policy.yaml but not in its POLICY.md row`);
		for (const g of r.paths ?? []) assert.ok(line.includes(g), `${r.id}: path ${g} missing from POLICY.md`);
	}
});

test("the rules the code names on its own are explained in POLICY.md, and exist in the code", () => {
	for (const id of CODE_ONLY) {
		assert.ok(row(id), `${id} has no row in POLICY.md`);
		assert.ok(code.includes(id), `${id} is in POLICY.md but not in the code`);
	}
});

test("POLICY.md names no rule that nothing defines", () => {
	const defined = new Set([...documented.map((r) => r.id), ...CODE_ONLY]);
	for (const m of doc.matchAll(/^\| `([A-Z]+(?:-[A-Z]+)+)`/gm)) assert.ok(defined.has(m[1]), `${m[1]} is in POLICY.md but defined nowhere`);
});

test("POLICY.md's model table and pinned model match policy.yaml", () => {
	for (const m of raw.models) assert.ok(doc.includes(`| ${m.tier} | \`${m.id}\``), `model ${m.id} at tier ${m.tier} missing from POLICY.md`);
	assert.ok(doc.includes(`(v${raw.version})`), `POLICY.md does not say version ${raw.version}`);
	assert.ok(doc.includes(`| Cost ceiling per task | $${raw.limits.cost_ceiling_per_task_usd} |`), "POLICY.md has a different cost ceiling");
	assert.ok(doc.includes(`| Latency target per call | ${raw.limits.latency_target_per_call_s} seconds |`), "POLICY.md has a different latency target");
});

// ---- every rule fires in some scenario ----
const ids = Object.fromEntries(policy.models.map((m) => [m.tier, m.id]));
const strongest = Math.max(...policy.models.map((m) => m.tier));
const all = new Set(policy.models.map((m) => m.id));
const advise = (tier: number): Advice => ({ tier, effort: "low", confidence: 0.9, why: ["test"] });
const f = (over: Partial<Features> = {}): Features => ({
	reason: "user",
	callIndex: 20,
	turnIndex: 20,
	prefixTokens: 30_000,
	cache: "warm",
	sinceLastCallS: 5,
	currentTier: 0,
	failedCommandsInARow: 0,
	failingTestRunsInARow: 0,
	turnsWithoutProgress: 0,
	exploring: true,
	phase: "exploring",
	exploringTurns: 0,
	lastEffort: "session",
	greenTurnsInARow: 0,
	maxSameRegionEdits: 0,
	switches: 0,
	turnsSinceSwitch: 10,
	pathsTouched: [],
	spentUsd: 0,
	slowCallsInARow: 0,
	...over,
});
const fires = (advice: Advice, feat: Features, current: string, payback = true) => applyPolicy(policy, advice, feat, current, all, () => payback).fired;
const atStrongestVerified = { phase: "verified" as const, exploring: false, currentTier: strongest, greenTurnsInARow: 3, cache: "cold" as const };

const scenarios: Record<string, () => string[]> = {
	"FLOOR-PAYMENTS": () => fires(advise(0), f({ pathsTouched: ["services/payments/refund.py"] }), ids[0]),
	"FLOOR-AUTH": () => fires(advise(0), f({ pathsTouched: ["auth/session.py"] }), ids[0]),
	"FLOOR-WORK-PHASE": () => fires(advise(0), f({ phase: "working", exploring: false }), ids[0]),
	"UP-EXPLORED-ENOUGH": () => fires(advise(0), f({ exploringTurns: 8 }), ids[0]),
	"UP-FAILING-TESTS": () => fires(advise(0), f({ failingTestRunsInARow: 2 }), ids[0]),
	"UP-FAILED-COMMANDS": () => fires(advise(0), f({ failedCommandsInARow: 3 }), ids[0]),
	"UP-NO-PROGRESS": () => fires(advise(0), f({ turnsWithoutProgress: 5 }), ids[0]),
	"UP-SAME-REGION": () => fires(advise(0), f({ maxSameRegionEdits: 3 }), ids[0]),
	"UP-SLOW-CALLS": () => fires(advise(0), f({ slowCallsInARow: 2 }), ids[0]),
	"LIMIT-COST-CEILING": () => applyPolicy(policy, advise(strongest), f({ spentUsd: 1.95 }), ids[strongest], all, () => true, () => 0.1).fired,
	"UP-EFFORT": () => fires(advise(strongest), f({ phase: "working", exploring: false, currentTier: strongest, failingTestRunsInARow: 2 }), ids[strongest]),
	"DOWN-EFFORT": () => fires(advise(strongest), f({ phase: "working", exploring: false, currentTier: strongest, lastEffort: "high" }), ids[strongest]),
	"DOWN-GREEN-AND-COLD": () => fires(advise(strongest), f(atStrongestVerified), ids[strongest]),
	"HOLD-MID-TOOL-SEQUENCE": () => fires(advise(1), f({ ...atStrongestVerified, cache: "warm", reason: "continuation" }), ids[strongest]),
	"HOLD-MIN-DWELL": () => fires(advise(strongest), f({ ...atStrongestVerified, switches: 1, turnsSinceSwitch: 1 }), ids[strongest]),
	"HOLD-MAX-SWITCHES": () => fires(advise(strongest), f({ ...atStrongestVerified, switches: 4 }), ids[strongest]),
	"HOLD-NO-PAYBACK": () => applyPolicy(policy, advise(strongest), f({ ...atStrongestVerified, cache: "cold" }), ids[strongest], all, () => false).fired,
};

test("every rule in policy.yaml fires in a scenario", () => {
	for (const r of yamlRules) {
		const run = scenarios[r.id];
		assert.ok(run, `no scenario for ${r.id}: add one here`);
		const fired = run();
		assert.ok(fired.includes(r.id), `${r.id} did not fire; fired: ${fired.join(", ") || "nothing"}`);
	}
});

test("every sub-task rule is fired by a test in anti_patterns.test.ts", () => {
	const tests = readFileSync(here("anti_patterns.test.ts"), "utf8");
	for (const r of subtaskRules) assert.ok(tests.includes(`test("${r.id}`), `no test fires ${r.id}`);
});
