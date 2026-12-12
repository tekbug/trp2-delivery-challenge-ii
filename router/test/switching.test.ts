// Switch quality: phases, the work-phase floor, effort before model, and what a switch loses.
// These run against the real router/policy.yaml, so a policy edit that weakens a rule fails here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { rulesEngine } from "../src/engines/rules.ts";
import type { Advice, Features } from "../src/engines/types.ts";
import { applyPolicy, loadPolicy } from "../src/policy.ts";
import { newState, onAssistantMessage, onToolResult, onTurnEnd, phaseOf, resetLedger, switchLosses } from "../src/state.ts";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const policy = loadPolicy(here("../policy.yaml"));
const FLINT = "openrouter/recursive/flint-v1.1:free";
const MIDDLE = "anthropic/claude-haiku-5-5";
const STRONGEST = "anthropic/claude-opus-5-5";
const all = new Set([FLINT, MIDDLE, STRONGEST]);
const ok = () => true;

const f = (over: Partial<Features> = {}): Features => ({
	reason: "user",
	callIndex: 5,
	turnIndex: 5,
	prefixTokens: 30_000,
	cache: "warm",
	sinceLastCallS: 5,
	currentTier: null,
	failedCommandsInARow: 0,
	failingTestRunsInARow: 0,
	turnsWithoutProgress: 0,
	exploring: false,
	phase: "working",
	exploringTurns: 0,
	lastEffort: "session",
	greenTurnsInARow: 0,
	maxSameRegionEdits: 0,
	switches: 0,
	turnsSinceSwitch: 10,
	pathsTouched: [],
	...over,
});
const hostile: Advice = { tier: 0, effort: "low", confidence: 0.99, why: ["engine says cheap"] };

test("phases: exploring until the first edit or test run, verified only when tests pass after an edit", () => {
	const s = newState("phases");
	assert.equal(phaseOf(s), "exploring");
	onToolResult(s, "read", { path: "src/a.py" }, false, "...");
	onTurnEnd(s);
	assert.equal(phaseOf(s), "exploring");
	// tests passing before any change do not count as verified: the fix has not been written yet
	onToolResult(s, "bash", { command: "python -m pytest tests/" }, false, "5 passed");
	onTurnEnd(s);
	assert.equal(phaseOf(s), "working");
	onToolResult(s, "edit", { path: "src/a.py", edits: [{ oldText: "x = 1", newText: "x = 2" }] }, false, "ok");
	onTurnEnd(s);
	assert.equal(phaseOf(s), "working");
	onToolResult(s, "bash", { command: "python -m pytest tests/" }, false, "6 passed");
	onTurnEnd(s);
	assert.equal(phaseOf(s), "verified");
	onToolResult(s, "bash", { command: "sed -i 's/x/y/' src/a.py" }, false, "");
	onTurnEnd(s);
	assert.equal(phaseOf(s), "working");
});

test("FLOOR-WORK-PHASE: a confident engine cannot put the work on a cheap model", () => {
	const d = applyPolicy(policy, hostile, f({ phase: "working", currentTier: 0, reason: "continuation" }), FLINT, all, ok);
	assert.equal(d.model, STRONGEST);
	assert.ok(d.fired.includes("FLOOR-WORK-PHASE"));
	// and no hold rule keeps the cheap model there, mid-sequence or not
	assert.ok(!d.fired.some((r) => r.startsWith("HOLD-")));
});

test("exploring goes to the cheap model the engine suggests; the floor does not apply", () => {
	const advice = rulesEngine.suggest(f({ phase: "exploring", exploring: true, exploringTurns: 2 }));
	const d = applyPolicy(policy, advice, f({ phase: "exploring", exploring: true, exploringTurns: 2 }), undefined, all, ok);
	assert.equal(d.model, FLINT);
	assert.ok(!d.fired.includes("FLOOR-WORK-PHASE"));
});

test("UP-EXPLORED-ENOUGH moves a long read to the strongest model, without raising effort", () => {
	const feat = f({ phase: "exploring", exploring: true, exploringTurns: 8, currentTier: 0 });
	const d = applyPolicy(policy, hostile, feat, FLINT, all, ok);
	assert.equal(d.model, STRONGEST);
	assert.ok(d.fired.includes("UP-EXPLORED-ENOUGH"));
	assert.equal(d.effort, "session");
});

test("a sensitive path holds the strongest model even while exploring", () => {
	const d = applyPolicy(policy, hostile, f({ phase: "exploring", exploring: true, pathsTouched: ["app/auth/tokens.py"] }), undefined, all, ok);
	assert.equal(d.model, STRONGEST);
	assert.ok(d.fired.includes("FLOOR-AUTH"));
});

test("UP-EFFORT: trouble on the strongest model raises effort instead of switching; DOWN-EFFORT undoes it", () => {
	const up = applyPolicy(policy, hostile, f({ currentTier: 2, failingTestRunsInARow: 2, reason: "continuation" }), STRONGEST, all, ok);
	assert.equal(up.model, STRONGEST);
	assert.equal(up.stay, true);
	assert.equal(up.effort, "high");
	assert.ok(up.fired.includes("UP-FAILING-TESTS") && up.fired.includes("UP-EFFORT"));

	const down = applyPolicy(policy, hostile, f({ currentTier: 2, lastEffort: "high", reason: "continuation" }), STRONGEST, all, ok);
	assert.equal(down.model, STRONGEST);
	assert.equal(down.effort, "session");
	assert.ok(down.fired.includes("DOWN-EFFORT"));
});

test("trouble on a cheap model switches up a tier rather than raising effort", () => {
	const d = applyPolicy(policy, hostile, f({ phase: "exploring", exploring: true, currentTier: 0, failedCommandsInARow: 3 }), FLINT, all, ok);
	assert.equal(d.model, MIDDLE);
	assert.equal(d.effort, "session");
	assert.ok(!d.fired.includes("UP-EFFORT"));
});

test("no step-down while a change is untested; allowed once verified and cold", () => {
	const working = applyPolicy(policy, hostile, f({ currentTier: 2, greenTurnsInARow: 3, cache: "cold" }), STRONGEST, all, ok);
	assert.equal(working.model, STRONGEST);
	const verified = applyPolicy(policy, hostile, f({ phase: "verified", currentTier: 2, greenTurnsInARow: 3, cache: "cold" }), STRONGEST, all, ok);
	assert.notEqual(verified.model, STRONGEST);
	assert.ok(verified.fired.includes("DOWN-GREEN-AND-COLD"));
});

test("switch losses: thinking written by other models is dropped, the target's own is kept", () => {
	const s = newState("ledger");
	onAssistantMessage(s, FLINT, [
		{ type: "thinking", thinking: "the bug is in cli.py", thinkingSignature: "" },
		{ type: "toolCall", id: "1", name: "bash", arguments: {} },
	]);
	onAssistantMessage(s, FLINT, [{ type: "thinking", thinking: "run the tests" }, { type: "text", text: "Running tests." }]);
	onAssistantMessage(s, STRONGEST, [{ type: "thinking", thinking: "summary", thinkingSignature: "sig" }, { type: "toolCall", id: "2", name: "edit", arguments: {} }]);

	const toStrongest = switchLosses(s, STRONGEST, 12_000);
	assert.deepEqual(toStrongest.thinking_dropped, { blocks: 2, chars: "the bug is in cli.py".length + "run the tests".length, written_by: [FLINT] });
	assert.equal(toStrongest.cached_tokens_lost, 12_000);
	assert.deepEqual(toStrongest.kept, { tool_calls: 2, visible_text_chars: "Running tests.".length });

	const toFlint = switchLosses(s, FLINT, 0);
	assert.deepEqual(toFlint.thinking_dropped, { blocks: 1, chars: "summary".length, written_by: [STRONGEST] });

	// after a compaction only the kept messages count
	resetLedger(s, [{ role: "assistant", provider: "anthropic", model: "claude-opus-5-5", content: [{ type: "thinking", thinking: "kept" }] }]);
	assert.deepEqual(switchLosses(s, FLINT, 0).thinking_dropped, { blocks: 1, chars: 4, written_by: [STRONGEST] });
});

test("rule coverage: every rule id the policy code names is defined in policy.yaml", () => {
	const yaml = readFileSync(here("../policy.yaml"), "utf8");
	const code = readFileSync(here("../src/policy.ts"), "utf8");
	const named = new Set([...code.matchAll(/"((?:HOLD|UP|DOWN|FLOOR)-[A-Z-]+)"/g)].map((m) => m[1]).filter((id) => id !== "FLOOR-UNMET"));
	for (const id of named) assert.ok(yaml.includes(`id: ${id}`), `${id} is in the code but not in policy.yaml`);
	assert.ok(named.has("UP-EFFORT") && named.has("DOWN-EFFORT"));
});

test("a verified change steps down to the middle tier once the cache is cold, even mid-sequence; a warm cache keeps the model", () => {
	const at = (over: Partial<Features>) => {
		const feat = f({ phase: "verified", currentTier: 2, reason: "continuation", ...over });
		return applyPolicy(policy, rulesEngine.suggest(feat) as Advice, feat, STRONGEST, all, ok);
	};
	assert.equal(at({ cache: "cold" }).model, MIDDLE);
	const warm = at({ cache: "warm" });
	assert.equal(warm.model, STRONGEST);
	assert.ok(warm.fired.includes("HOLD-MID-TOOL-SEQUENCE"));
	// an untested change never steps down, cold or not; nor does one whose tests just failed
	assert.equal(at({ cache: "cold", phase: "working" }).model, STRONGEST);
});

test("a test failure hidden by a pipe still counts as a failure, and never as verified", () => {
	const s = newState("piped");
	onToolResult(s, "edit", { path: "src/a.py", edits: [{ oldText: "x", newText: "y" }] }, false, "ok");
	onToolResult(s, "bash", { command: "pytest -q tests | tail -3" }, false, "FAILED tests/test_a.py::test_x\n2 failed, 41 passed in 3.1s");
	assert.equal(phaseOf(s), "working");
	assert.equal(s.failingTestRunsInARow, 1);
	onToolResult(s, "bash", { command: "pytest -q tests | tail -3" }, false, "41 passed, 3 xfailed, 2 warnings in 3.0s");
	assert.equal(phaseOf(s), "verified");
	onToolResult(s, "bash", { command: "node --test | tail -4" }, false, "ℹ pass 40\nℹ fail 2");
	assert.equal(phaseOf(s), "working");
	onToolResult(s, "bash", { command: "node --test | tail -4" }, false, "ℹ pass 42\nℹ fail 0");
	assert.equal(phaseOf(s), "verified");
});
