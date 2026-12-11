// Anti-patterns that would limit Best for no good reason. Each test pins one of them down:
// - a hold (a cost or stability rule) blocking a move to a stronger model;
// - a cheap model ending the whole task by answering in prose (UP-EARLY-STOP);
// - a failed cheap model being retried as it is (RETRY-UP-TIER);
// - a compaction summary written by a weaker model than the one that held the context (DIRECT-CURRENT);
// - a model chosen whose context window cannot hold the prompt (SKIP-CONTEXT-FIT);
// - failed reads and edits not counting as failures (UP-FAILED-COMMANDS).
// The index.ts tests drive the real extension through a small fake of Pi's extension API.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Advice, Features } from "../src/engines/types.ts";
import copperlineRouter from "../src/index.ts";
import { applyPolicy, loadPolicy } from "../src/policy.ts";
import { newState, onToolResult, onTurnEnd } from "../src/state.ts";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const POLICY = here("../policy.yaml");
const policy = loadPolicy(POLICY);
const byTier = Object.fromEntries(policy.models.map((m) => [m.tier, m.id]));
const top = Math.max(...policy.models.map((m) => m.tier));
const CHEAP = byTier[0];
const MID = byTier[1];
const STRONG = byTier[top];
const all = new Set(policy.models.map((m) => m.id));

const f = (over: Partial<Features> = {}): Features => ({
	reason: "continuation",
	callIndex: 10,
	turnIndex: 10,
	prefixTokens: 20_000,
	cache: "warm",
	sinceLastCallS: 3,
	currentTier: 0,
	failedCommandsInARow: 0,
	failingTestRunsInARow: 0,
	turnsWithoutProgress: 0,
	exploring: true,
	phase: "exploring",
	exploringTurns: 2,
	lastEffort: "session",
	greenTurnsInARow: 0,
	maxSameRegionEdits: 0,
	switches: 1,
	turnsSinceSwitch: 1,
	pathsTouched: [],
	...over,
});
const advise = (tier: number): Advice => ({ tier, effort: "medium", confidence: 0.9, why: ["test"] });

// ---------------------------------------------------------------- policy: holds are one-way

test("no hold ever blocks a move to a stronger model, whoever advised it", () => {
	const situations: [string, Partial<Features>, boolean][] = [
		["mid tool sequence", { reason: "continuation" }, true],
		["inside the minimum dwell", { switches: 1, turnsSinceSwitch: 1 }, true],
		["after the maximum switches", { switches: 9, turnsSinceSwitch: 9 }, true],
		["no payback (the stronger model is dearer)", { switches: 0, turnsSinceSwitch: 9 }, false],
	];
	for (const [name, over, payback] of situations) {
		for (const target of [1, top]) {
			const d = applyPolicy(policy, advise(target), f(over), CHEAP, all, () => payback);
			assert.ok(d.tier >= target, `${name}: advice tier ${target} from the cheapest model was held at tier ${d.tier} (fired ${d.fired.join(", ")})`);
			assert.ok(!d.fired.some((r) => r.startsWith("HOLD-")), `${name}: a hold fired on a move up: ${d.fired.join(", ")}`);
		}
	}
});

test("holds still keep the current model instead of a cheaper one", () => {
	const d = applyPolicy(policy, advise(0), f({ currentTier: top, phase: "verified", exploring: false, reason: "continuation" }), STRONG, all, () => true);
	assert.equal(d.model, STRONG);
	assert.ok(d.fired.includes("HOLD-MID-TOOL-SEQUENCE"));
});

// ---------------------------------------------------------------- state: every failed tool call counts

test("failed reads and edits count toward UP-FAILED-COMMANDS; a good call ends the run", () => {
	const s = newState("t");
	onToolResult(s, "read", { path: "a.py" }, true, "ENOENT");
	onToolResult(s, "edit", { path: "a.py", edits: [{ oldText: "x", newText: "y" }] }, true, "old text not found");
	onToolResult(s, "bash", { command: "python -c 'import nope'" }, false, "Traceback\nexit code 1");
	assert.equal(s.failedCommandsInARow, 3);
	const d = applyPolicy(policy, advise(0), f({ failedCommandsInARow: s.failedCommandsInARow, switches: 0, turnsSinceSwitch: 9 }), CHEAP, all, () => true);
	assert.ok(d.fired.includes("UP-FAILED-COMMANDS"));
	assert.ok(d.tier > 0);
	onToolResult(s, "read", { path: "b.py" }, false, "contents");
	assert.equal(s.failedCommandsInARow, 0);
	onTurnEnd(s);
});

// ---------------------------------------------------------------- index.ts through a fake Pi

type Rec = Record<string, any>;
const split = (id: string) => [id.slice(0, id.indexOf("/")), id.slice(id.indexOf("/") + 1)];

function harness(opts: { windows?: Record<string, number>; sessionModel?: { provider: string; id: string } } = {}) {
	const traceDir = mkdtempSync(join(tmpdir(), "router-test-"));
	process.env.ROUTER_POLICY = POLICY;
	process.env.ROUTER_TRACE_DIR = traceDir;
	process.env.ROUTER_ENGINE = "rules";
	const handlers: Record<string, (event: Rec, ctx: Rec) => unknown> = {};
	let route: (req: Rec, ctx: Rec) => Promise<Rec>;
	const pi = {
		registerVirtualModel: (vm: Rec) => (route = vm.route),
		on: (name: string, h: (e: Rec, c: Rec) => unknown) => (handlers[name] = h),
		registerCommand: () => {},
		setModel: async () => {},
	};
	copperlineRouter(pi as any);
	const registry = new Map(
		policy.models.map((m) => {
			const [provider, id] = split(m.id);
			return [m.id, { provider, id, contextWindow: opts.windows?.[m.id] ?? 200_000, maxTokens: 8192 }];
		}),
	);
	const ctx = {
		model: opts.sessionModel ?? { provider: "router", id: "auto" },
		modelRegistry: { find: (p: string, id: string) => registry.get(`${p}/${id}`), findOfType: () => undefined },
		sessionManager: { getSessionId: () => "t-session", getBranch: () => [] },
		ui: { notify: () => {} },
	};
	handlers.session_start({}, ctx);
	const key = (m: Rec) => `${m.provider}/${m.id}`;
	const records = () =>
		readdirSync(traceDir)
			.filter((n) => n.endsWith(".jsonl"))
			.flatMap((n) => readFileSync(join(traceDir, n), "utf8").trim().split("\n").map((l) => JSON.parse(l)));
	return {
		async call(req: Rec) {
			const r = await route({ messages: [], thinkingLevel: "medium", ...req }, ctx);
			return key(r.model);
		},
		/** The assistant message for the call just routed: usage, a stop reason and optional tool calls. */
		answer(model: string, stop: string, toolCalls = 0, prompt = 20_000) {
			const [provider, id] = split(model);
			const content = [{ type: "text", text: "..." }, ...Array.from({ length: toolCalls }, () => ({ type: "toolCall", name: "read", arguments: {} }))];
			handlers.message_end({ message: { role: "assistant", provider, model: id, stopReason: stop, content, usage: { input: prompt, cacheRead: 0, cacheWrite: 0, output: 300, cost: { total: 0 } } } }, ctx);
			handlers.turn_end({}, ctx);
		},
		settle() {
			return handlers.agent_before_settle({ entries: [] }, ctx) as Rec | undefined;
		},
		records,
	};
}

test("UP-EARLY-STOP: a cheap model that answers in prose hands the task to the strongest model", async () => {
	const h = harness();
	const first = await h.call({ reason: "user" });
	assert.equal(first, CHEAP, "exploring starts on the cheapest model");
	h.answer(first, "stop");
	const out = h.settle();
	assert.ok(out?.continue, "the router asks Pi for one more turn");
	assert.equal(out.entries.length, 1);
	assert.equal(out.entries[0].type, "custom_message");
	assert.match(out.entries[0].content, /^\[copperline-router\] /);
	const next = await h.call({ reason: "continuation", previous: { model: { provider: split(CHEAP)[0], id: split(CHEAP)[1] } } });
	assert.equal(next, STRONG, "the next turn goes to the strongest model");
	h.answer(next, "toolUse", 1);
	const recs = h.records();
	assert.ok(recs.some((r) => r.kind === "early_stop" && r.model === CHEAP && r.handover_to === STRONG));
	assert.ok(recs.some((r) => r.kind === "decision" && r.policy?.fired?.includes("UP-EARLY-STOP") && r.decision.model === STRONG));
});

test("UP-EARLY-STOP stays out of the way when it should", async () => {
	// The strongest model ending its turn is the end of the task, as in configuration A.
	const h = harness();
	h.answer(STRONG, "stop");
	assert.equal(h.settle(), undefined);
	// A cheap model that made a tool call did not end the run.
	const h2 = harness();
	h2.answer(CHEAP, "toolUse", 1);
	assert.equal(h2.settle(), undefined);
	// A pinned session (configurations A and B) is never touched.
	const h3 = harness({ sessionModel: { provider: split(CHEAP)[0], id: split(CHEAP)[1] } });
	h3.answer(CHEAP, "stop");
	assert.equal(h3.settle(), undefined);
	// At most two handovers in one task.
	const h4 = harness();
	for (let i = 0; i < 2; i++) {
		h4.answer(CHEAP, "stop");
		assert.ok(h4.settle()?.continue, `handover ${i + 1}`);
	}
	h4.answer(CHEAP, "stop");
	assert.equal(h4.settle(), undefined, "a third early stop is left alone");
	// An answer cut off at the output limit counts like a finished one.
	const h5 = harness();
	h5.answer(MID, "length");
	assert.ok(h5.settle()?.continue);
});

test("RETRY-UP-TIER: a failed cheap call moves up a tier; a failed strongest call is retried as it is", async () => {
	const h = harness();
	const failed = (id: string) => ({ model: { provider: split(id)[0], id: split(id)[1] }, thinkingLevel: "medium", message: { stopReason: "error", errorMessage: "429 rate limited" } });
	assert.equal(await h.call({ reason: "retry", failed: failed(CHEAP) }), MID);
	h.answer(MID, "toolUse", 1);
	assert.equal(await h.call({ reason: "retry", failed: failed(STRONG) }), STRONG);
	h.answer(STRONG, "toolUse", 1);
	const rules = h.records().map((r) => r.decision?.rule).filter(Boolean);
	assert.deepEqual(rules, ["RETRY-UP-TIER", "RETRY-SAME-MODEL"]);
});

test("DIRECT-CURRENT: a compaction summary goes to the model that held the context", async () => {
	const h = harness();
	h.answer(STRONG, "toolUse", 1);
	assert.equal(await h.call({ reason: "direct" }), STRONG);
});

test("SKIP-CONTEXT-FIT: a model whose window cannot hold the prompt is left out", async () => {
	// The cheapest model has a 32K window; the conversation is already about 40K tokens.
	const h = harness({ windows: { [CHEAP]: 32_768 } });
	h.answer(MID, "toolUse", 1, 40_000);
	const got = await h.call({ reason: "user" });
	assert.notEqual(got, CHEAP);
	h.answer(got, "toolUse", 1, 41_000);
	const rec = h.records().find((r) => r.kind === "decision");
	assert.ok(rec.policy.fired.includes("SKIP-CONTEXT-FIT"));
	assert.match(rec.policy.skipped[0], /window 32768/);
});
