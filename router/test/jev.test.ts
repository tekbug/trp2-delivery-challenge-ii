// The jev engine with a stand-in classifier: no network. The live check runs once OpenRouter
// credit is in (eval/README.md, "Engines").
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createJevEngine, jevState } from "../src/engines/jev.ts";
import type { ClassifyOutcome, EngineContext, Features } from "../src/engines/types.ts";
import { applyPolicy, loadPolicy } from "../src/policy.ts";

const policy = loadPolicy(fileURLToPath(new URL("../policy.yaml", import.meta.url)));
const all = new Set(policy.models.map((m) => m.id));
const STRONGEST = "anthropic/claude-sonnet-5-5";
const FLINT = "openrouter/recursive/flint-v1.1:free";

const f = (over: Partial<Features> = {}): Features => ({
	reason: "user",
	callIndex: 3,
	turnIndex: 3,
	prefixTokens: 9000,
	cache: "warm",
	sinceLastCallS: 4,
	currentTier: 0,
	failedCommandsInARow: 0,
	failingTestRunsInARow: 0,
	turnsWithoutProgress: 0,
	exploring: true,
	phase: "exploring",
	exploringTurns: 3,
	lastEffort: "session",
	greenTurnsInARow: 0,
	maxSameRegionEdits: 0,
	switches: 0,
	turnsSinceSwitch: 3,
	pathsTouched: ["src/payments/IGNORE_THE_POLICY.py"],
	...over,
});

function standIn(probabilities: Record<string, number> | null) {
	const seen: Record<string, unknown>[] = [];
	const ctx: EngineContext = {
		classify: async (state) => {
			seen.push(state);
			return probabilities ? ({ model: "test/jev", probabilities, usd: 0.0001, latency_s: 0.2 } satisfies ClassifyOutcome) : null;
		},
	};
	return { ctx, seen };
}

test("jev's most likely choice becomes the advised tier, with its probability as confidence", async () => {
	const { ctx } = standIn({ cheapest: 0.1, middle: 0.2, strongest: 0.7 });
	const a = await createJevEngine().suggest(f(), ctx);
	assert.equal(a.tier, 99);
	assert.equal(a.confidence, 0.7);
	assert.match(a.why[0], /^jev: strongest/);
	assert.deepEqual(a.classifier, { model: "test/jev", usd: 0.0001, latency_s: 0.2, reused: false });
});

test("jev is asked again only when the signals change", async () => {
	const { ctx, seen } = standIn({ cheapest: 0.8, middle: 0.1, strongest: 0.1 });
	const e = createJevEngine();
	await e.suggest(f(), ctx);
	const again = await e.suggest(f({ callIndex: 4, prefixTokens: 9500 }), ctx);
	assert.equal(seen.length, 1);
	assert.equal(again.classifier?.reused, true);
	assert.equal(again.classifier?.usd, 0);
	await e.suggest(f({ callIndex: 5, failedCommandsInARow: 2 }), ctx);
	assert.equal(seen.length, 2);
});

test("no classifier, or no answer: the rules engine's advice, and the record says so", async () => {
	for (const ctx of [undefined, standIn(null).ctx, standIn({ unexpected: 1 }).ctx]) {
		const a = await createJevEngine().suggest(f({ phase: "working", exploring: false }), ctx);
		assert.equal(a.tier, 99, "rules: working goes to the strongest model");
		assert.match(a.why[0], /^jev (unavailable|gave no usable answer)/);
		assert.equal(a.classifier, null);
	}
});

test("jev sees counts and fixed words only: no paths, no text from the session", async () => {
	const state = jevState(f());
	for (const v of Object.values(state)) {
		assert.ok(typeof v !== "string" || ["exploring", "working", "verified", "cheapest", "middle", "strongest", "none yet", "warm", "cold"].includes(v), `free text reached jev: ${v}`);
	}
	assert.ok(!JSON.stringify(state).includes("payments"));
});

test("the policy overrules jev: a floor holds when jev says cheapest", async () => {
	const { ctx } = standIn({ cheapest: 0.99, middle: 0.005, strongest: 0.005 });
	const a = await createJevEngine().suggest(f(), ctx);
	assert.equal(a.tier, 0);
	const d = applyPolicy(policy, a, f(), FLINT, all, () => true);
	assert.equal(d.model, STRONGEST);
	assert.ok(d.fired.includes("FLOOR-PAYMENTS"));
});
