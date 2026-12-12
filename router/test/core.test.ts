// Unit tests for the pure parts of the router: cost model and policy. Run: node --test router/test/
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { breakEvenCalls, estimateCall, isWarm, loadPrices, newTokens, promptAfterSwitch, type PriceTable } from "../src/cost.ts";
import type { Advice, Features } from "../src/engines/types.ts";
import { applyPolicy, globToRegExp, loadPolicy } from "../src/policy.ts";
import { newState } from "../src/state.ts";

test("floor globs match nested paths and nothing else (regression: OBS-4)", () => {
	const nested = globToRegExp("**/payments/**");
	const top = globToRegExp("payments/**");
	assert.ok(nested.test("services/ledger/payments/refund.py"));
	assert.ok(nested.test("payments/x/y.py"));
	assert.ok(top.test("payments/a/b/c.py"));
	assert.ok(!nested.test("services/paymentsx/refund.py"));
	assert.ok(!top.test("src/payments.py"));
	assert.ok(globToRegExp("*.py").test("a.py") && !globToRegExp("*.py").test("a/b.py"));
});

// The brief's worked example (Prompt caching prices A, 5 Dec 2026): frontier input price 1.0 per token-unit,
// cache read 0.05×, cache write 1.25×; the other model costs one fifth.
const prices: PriceTable = {
	"x/frontier": { usd: { input: 1e6, output: 0, cacheRead: 0.05e6, cacheWrite: 1.25e6 }, cache: { kind: "explicit", ttl_s: 300 }, source: "brief" },
	"x/fifth": { usd: { input: 0.2e6, output: 0, cacheRead: 0.01e6, cacheWrite: 0.25e6 }, cache: { kind: "explicit", ttl_s: 300 }, source: "brief" },
};

test("brief worked example: staying costs 3,000, switching costs 15,000 token-equivalents", () => {
	const stay = estimateCall("x/frontier", true, 60_000, 0, 0, prices);
	const sw = estimateCall("x/fifth", false, 60_000, 0, 0, prices);
	assert.equal(Math.round(stay.usd), 3_000);
	assert.equal(Math.round(sw.usd), 15_000);
});

test("switch pays back only over later calls", () => {
	const n = 2_000;
	const stayNow = estimateCall("x/frontier", true, 60_000, n, 0, prices);
	const swNow = estimateCall("x/fifth", false, 60_000, n, 0, prices);
	const be = breakEvenCalls(stayNow, swNow, estimateCall("x/frontier", true, 62_000, n, 0, prices), estimateCall("x/fifth", true, 62_000, n, 0, prices));
	assert.ok(be > 1 && Number.isFinite(be), `break-even ${be}`);
});

test("a switch leaves out the old model's thinking and recounts the rest; the same tokenizer changes nothing", () => {
	const [flint, haiku, opus] = ["openrouter/recursive/flint-v1.1:free", "anthropic/claude-haiku-5-5", "anthropic/claude-opus-5-5"];
	const table = loadPrices(new URL("../prices.json", import.meta.url).pathname);
	assert.equal(promptAfterSwitch(10_000, 0, flint, opus, table), 18_000);
	assert.equal(promptAfterSwitch(10_000, 3_600, flint, opus, table), 16_200); // 1,000 tokens of thinking dropped
	assert.equal(promptAfterSwitch(10_000, 0, opus, haiku, table), 10_000);
	assert.equal(promptAfterSwitch(1_000, 1_000_000, flint, opus, table), 0);
	assert.equal(newTokens(opus, 100, 2_500, table), 1_100);
});

test("cold cache: switching is no dearer than staying", () => {
	const stayCold = estimateCall("x/frontier", false, 60_000, 0, 0, prices);
	const swCold = estimateCall("x/fifth", false, 60_000, 0, 0, prices);
	assert.equal(breakEvenCalls(stayCold, swCold, stayCold, swCold), 0);
});

const policyFile = join(tmpdir(), "router-test-policy.yaml");
writeFileSync(
	policyFile,
	`version: t
models:
  - { id: x/fifth, tier: 0 }
  - { id: x/frontier, tier: 3 }
when_routing_is_off: x/frontier
floors:
  - { id: FLOOR-PAYMENTS, paths: ["payments/**", "**/payments/**"], min_tier: 3 }
step_up:
  - { id: UP-FAILING-TESTS, when: { failing_test_runs_in_a_row: 2 }, by_tiers: 1 }
step_down: []
no_switch:
  - { id: HOLD-MID-TOOL-SEQUENCE }
  - { id: HOLD-MIN-DWELL, min_turns_between_switches: 3 }
  - { id: HOLD-NO-PAYBACK }
`,
);
const policy = loadPolicy(policyFile);
const all = new Set(["x/fifth", "x/frontier"]);
const f = (over: Partial<Features> = {}): Features => ({
	reason: "user",
	callIndex: 5,
	turnIndex: 5,
	prefixTokens: 60_000,
	cache: "warm",
	sinceLastCallS: 5,
	currentTier: 3,
	failedCommandsInARow: 0,
	failingTestRunsInARow: 0,
	turnsWithoutProgress: 0,
	exploring: false,
	phase: "verified",
	exploringTurns: 0,
	lastEffort: "session",
	greenTurnsInARow: 0,
	maxSameRegionEdits: 0,
	switches: 0,
	turnsSinceSwitch: 10,
	pathsTouched: [],
	...over,
});
const cheapAdvice: Advice = { tier: 0, effort: "low", confidence: 0.99, why: ["engine says cheap"] };

test("floor holds against a confident engine (nested payments path)", () => {
	const d = applyPolicy(policy, cheapAdvice, f({ currentTier: null, pathsTouched: ["services/ledger/payments/refund.py"] }), undefined, all, () => true);
	assert.equal(d.model, "x/frontier");
	assert.ok(d.fired.includes("FLOOR-PAYMENTS"));
});

test("no-payback rule keeps a warm session on its model", () => {
	const d = applyPolicy(policy, cheapAdvice, f(), "x/frontier", all, () => false);
	assert.equal(d.model, "x/frontier");
	assert.ok(d.fired.includes("HOLD-NO-PAYBACK"));
});

test("no switch in the middle of a tool sequence", () => {
	const d = applyPolicy(policy, cheapAdvice, f({ reason: "continuation" }), "x/frontier", all, () => true);
	assert.equal(d.model, "x/frontier");
	assert.ok(d.fired.includes("HOLD-MID-TOOL-SEQUENCE"));
});

test("step-up fires on repeated failing tests, even mid-sequence", () => {
	const d = applyPolicy(policy, cheapAdvice, f({ reason: "continuation", currentTier: 0, failingTestRunsInARow: 2 }), "x/fifth", all, () => true);
	assert.equal(d.model, "x/frontier");
	assert.ok(d.fired.includes("UP-FAILING-TESTS"));
});

test("a step-down that pays back is allowed", () => {
	const d = applyPolicy(policy, cheapAdvice, f({ cache: "cold" }), "x/frontier", all, () => true);
	assert.equal(d.model, "x/fifth");
	assert.equal(d.stay, false);
});

test("compaction invalidates cache warmth even inside the 5-minute TTL (OBS-6)", () => {
	const s = newState("sess-compact");
	const now = 1_700_000_012_000;
	s.lastModel = "x/frontier";
	s.lastCallEnd = now - 12_000; // 12s ago, well inside the 300s TTL
	assert.equal(isWarm("x/frontier", s, now, prices), true);
	s.compactedSinceLastCall = true;
	assert.equal(isWarm("x/frontier", s, now, prices), false);
});
