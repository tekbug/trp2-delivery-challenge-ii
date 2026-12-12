// The two limits of policy.yaml: what they do, and what they must not do.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { estimateCall, loadPrices } from "../src/cost.ts";
import type { Advice, Features } from "../src/engines/types.ts";
import { applyPolicy, loadPolicy } from "../src/policy.ts";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const policy = loadPolicy(here("../policy.yaml"));
const prices = loadPrices(here("../prices.json"));
const [CHEAP, MIDDLE, STRONGEST] = policy.models.map((m) => m.id);
const all = new Set(policy.models.map((m) => m.id));
const advise = (tier: number): Advice => ({ tier, effort: "medium", confidence: 0.9, why: ["test"] });
const f = (over: Partial<Features> = {}): Features => ({
	reason: "continuation", callIndex: 20, turnIndex: 20, prefixTokens: 30_000, cache: "warm", sinceLastCallS: 5, currentTier: 2,
	failedCommandsInARow: 0, failingTestRunsInARow: 0, turnsWithoutProgress: 0, exploring: false, phase: "working", exploringTurns: 0,
	lastEffort: "session", greenTurnsInARow: 0, maxSameRegionEdits: 0, switches: 1, turnsSinceSwitch: 10, pathsTouched: [],
	spentUsd: 0, slowCallsInARow: 0, ...over,
});
const usd = (id: string) => estimateCall(id, false, 30_000, 1500, 400, prices).usd;
const decide = (feat: Features, current = STRONGEST) => applyPolicy(policy, advise(99), feat, current, all, () => true, usd);

test("an ordinary task never meets the ceiling: same decision with and without it", () => {
	const feat = f({ spentUsd: 0.5 });
	assert.deepEqual(decide(feat), applyPolicy(policy, advise(99), feat, STRONGEST, all, () => true));
});

test("past the ceiling the work goes on, on the cheapest model, even mid-sequence and mid-change", () => {
	const d = decide(f({ spentUsd: 1.99 }));
	assert.equal(d.model, CHEAP);
	assert.ok(d.fired.includes("LIMIT-COST-CEILING"));
	// and it stays there: the next decision, now from the cheap model, comes out the same
	assert.equal(decide(f({ spentUsd: 1.99, currentTier: 0 }), CHEAP).model, CHEAP);
});

test("the ceiling never goes below a sensitive-path floor", () => {
	const d = decide(f({ spentUsd: 5, pathsTouched: ["services/payments/refund.py"] }));
	assert.equal(d.model, STRONGEST);
	assert.ok(d.fired.includes("LIMIT-COST-CEILING") && d.fired.includes("FLOOR-PAYMENTS"));
});

test("past the ceiling trouble does not raise effort", () => {
	const d = decide(f({ spentUsd: 5, failingTestRunsInARow: 2, pathsTouched: ["auth/x.py"] }));
	assert.equal(d.effort, "session");
});

test("slow calls move the work up one tier; on the strongest model they change nothing", () => {
	const reading = { phase: "exploring" as const, exploring: true, slowCallsInARow: 2 };
	const up = applyPolicy(policy, advise(0), f({ ...reading, currentTier: 0 }), CHEAP, all, () => true, usd);
	assert.equal(up.model, MIDDLE);
	assert.ok(up.fired.includes("UP-SLOW-CALLS"));
	const top = decide(f({ slowCallsInARow: 5 }));
	assert.equal(top.effort, "session");
	assert.ok(!top.fired.includes("UP-SLOW-CALLS") && !top.fired.includes("UP-EFFORT"));
});

test("Haiku's price step: every price is five times higher past 100,000 prompt tokens", () => {
	const below = estimateCall(MIDDLE, true, 90_000, 5_000, 400, prices).usd;
	const above = estimateCall(MIDDLE, true, 100_000, 5_000, 400, prices).usd;
	assert.ok(Math.abs(below - (90_000 * 0.01 + 5_000 * 0.125 + 400 * 0.5) / 1e6) < 1e-12);
	assert.ok(Math.abs(above - (5 * (100_000 * 0.01 + 5_000 * 0.125 + 400 * 0.5)) / 1e6) < 1e-12);
	assert.equal(estimateCall(STRONGEST, true, 100_000, 5_000, 400, prices).usd, (100_000 * 0.2 + 5_000 * 5 + 400 * 20) / 1e6);
});
