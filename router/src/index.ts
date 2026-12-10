// copperline-router: a cache-aware model router for Pi.
//
// Level 1 routing: a virtual model `router/auto` whose route() runs before every LLM call.
// route() reads incremental session state (no transcript rescans, no network), asks the engine
// for advice, lets the policy decide, prices staying and switching, and holds one decision record
// until the response arrives, when the provider-reported usage is added and the record is written.
//
// The extension also observes calls made with any pinned model (configurations A and B), so the
// same records exist for every configuration.

import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { breakEvenCalls, estimateCall, isWarm, loadPrices, type CallEstimate } from "./cost.ts";
import { createJevEngine } from "./engines/jev.ts";
import { rulesEngine } from "./engines/rules.ts";
import type { Engine, EngineContext, Features } from "./engines/types.ts";
import { explain } from "./explain.ts";
import { applyPolicy, loadPolicy } from "./policy.ts";
import { emptyTotals, newState, onAssistantMessage, onToolCall, onToolResult, onTurnEnd, phaseOf, resetLedger, switchLosses, type SessionState } from "./state.ts";
import { TraceWriter } from "./trace.ts";

const ENGINES: Record<string, () => Engine> = { rules: () => rulesEngine, jev: createJevEngine };
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

type Rec = Record<string, any>;

export default function copperlineRouter(pi: ExtensionAPI) {
	const policyPath = process.env.ROUTER_POLICY ?? here("../policy.yaml");
	const pricesPath = process.env.ROUTER_PRICES ?? here("../prices.json");
	const traceDir = process.env.ROUTER_TRACE_DIR ?? join(tmpdir(), "copperline-router");
	const engineName = process.env.ROUTER_ENGINE ?? "rules";
	if (!ENGINES[engineName]) throw new Error(`copperline-router: unknown engine ${engineName}`);
	const engine = ENGINES[engineName]();
	// The hosted classifier the jev engine asks (Pi's classifier API), and how long it may take.
	const classifierId = process.env.ROUTER_CLASSIFIER ?? "openrouter/~typesafe/jev-latest";
	const classifierTimeoutMs = Number(process.env.ROUTER_CLASSIFIER_TIMEOUT_MS ?? 4000);
	const horizonCalls = Number(process.env.ROUTER_HORIZON_CALLS ?? 10);

	const policy = loadPolicy(policyPath);
	const prices = loadPrices(pricesPath);

	let s: SessionState = newState("unstarted");
	let trace = new TraceWriter(traceDir, `unstarted-${process.pid}`);
	let pending: Rec | null = null;
	let requestSentAt: number | null = null;
	let firstTokenAt: number | null = null;
	const recent: Rec[] = [];

	const split = (id: string) => [id.slice(0, id.indexOf("/")), id.slice(id.indexOf("/") + 1)] as const;
	const find = (ctx: ExtensionContext, id: string) => ctx.modelRegistry.find(...split(id));
	const keyOf = (m: { provider: string; id: string }) => `${m.provider}/${m.id}`;
	const tierOf = (id?: string) => policy.models.find((m) => m.id === id)?.tier ?? null;
	const roughTokens = (messages: readonly unknown[]) => Math.ceil(JSON.stringify(messages).length / 4);

	function features(reason: Features["reason"], current: string | undefined, warm: boolean, P: number, now: number): Features {
		return {
			reason,
			callIndex: s.callIndex,
			turnIndex: s.turnIndex,
			prefixTokens: P,
			cache: warm ? "warm" : "cold",
			sinceLastCallS: s.lastCallEnd === undefined ? null : (now - s.lastCallEnd) / 1000,
			currentTier: tierOf(current),
			failedCommandsInARow: s.failedCommandsInARow,
			failingTestRunsInARow: s.failingTestRunsInARow,
			turnsWithoutProgress: s.turnsWithoutProgress,
			exploring: s.workStartedTurn === null,
			phase: phaseOf(s),
			exploringTurns: s.workStartedTurn === null ? s.turnIndex : 0,
			lastEffort: s.lastEffort,
			greenTurnsInARow: s.greenTurnsInARow,
			maxSameRegionEdits: s.maxSameRegionEdits,
			switches: s.switches,
			turnsSinceSwitch: s.turnsSinceSwitch,
			pathsTouched: [...s.pathsTouched],
		};
	}

	/** Lent to the engine for one call: a classifier it may ask, bounded by a timeout. Never throws. */
	function engineContext(ctx: ExtensionContext, signal?: AbortSignal): EngineContext {
		return {
			classify: async (state, question) => {
				const model = ctx.modelRegistry.findOfType("classifier", ...split(classifierId));
				if (!model) return null;
				const t0 = Date.now();
				try {
					const signals = [AbortSignal.timeout(classifierTimeoutMs), ...(signal ? [signal] : [])];
					const res = await ctx.modelRegistry.classify(model, { state, questions: { tier: { type: "choice", ...question } } }, { signal: AbortSignal.any(signals) });
					const a = res.answers?.tier;
					if (res.stopReason !== "stop" || a?.type !== "choice") return null;
					const cost = (res.usage?.cost ?? {}) as Rec;
					return { model: classifierId, probabilities: a.probabilities, usd: typeof cost.total === "number" ? cost.total : 0, latency_s: (Date.now() - t0) / 1000 };
				} catch {
					return null;
				}
			},
		};
	}

	pi.registerVirtualModel({
		provider: "router",
		id: "auto",
		name: "Copperline router",
		thinkingLevels: ["off", "low", "medium", "high"],
		async route(request, ctx) {
			const now = Date.now();
			const thinkingLevel = request.thinkingLevel;
			const base: Rec = { kind: "decision", session: s.sessionId, call: s.callIndex, reason: request.reason, t_route: now };

			if (request.reason === "retry" && request.failed) {
				pending = { ...base, decision: { model: keyOf(request.failed.model), rule: "RETRY-SAME-MODEL" }, error: request.failed.message.errorMessage };
				return { model: request.failed.model, thinkingLevel: request.failed.thinkingLevel ?? thinkingLevel };
			}
			if (s.routingOff || request.reason === "direct") {
				const id = s.routingOff ? policy.when_routing_is_off : [...policy.models].sort((a, b) => a.tier - b.tier)[0].id;
				pending = { ...base, decision: { model: id, rule: s.routingOff ? "ROUTING-OFF" : "DIRECT-CHEAPEST" } };
				return { model: find(ctx, id)!, thinkingLevel };
			}

			const current = request.previous ? keyOf(request.previous.model) : s.lastModel;
			const P = s.prefixTokens || roughTokens(request.messages);
			const n = s.lastDeltaTokens || 1500;
			const o = s.lastOutputTokens || 400;
			const warm = current ? isWarm(current, s, now, prices) : false;
			const f = features(request.reason, current, warm, P, now);
			const advice = await engine.suggest(f, engineContext(ctx, request.signal));
			const available = new Set(policy.models.map((m) => m.id).filter((id) => find(ctx, id)));

			const stayNow: CallEstimate | null = current ? estimateCall(current, warm, P, n, o, prices) : null;
			const estimates: Rec = {};
			const payback = (candidate: string) => {
				if (!stayNow || !current) return true;
				const switchNow = estimateCall(candidate, false, P, n, o, prices);
				const be = breakEvenCalls(stayNow, switchNow, estimateCall(current, true, P + n, n, o, prices), estimateCall(candidate, true, P + n, n, o, prices));
				estimates.switch = { ...switchNow, breakeven_calls: be, horizon_calls: horizonCalls };
				return be <= horizonCalls;
			};
			const d = applyPolicy(policy, advice, f, current, available, payback);
			// switches are counted in message_end from the model that actually served the call,
			// so a switch made outside the router (another extension, /model) is counted too (OBS-5)
			const chosen = d.stay && stayNow ? stayNow : estimateCall(d.model, false, P, n, o, prices);
			const target = find(ctx, d.model)!;
			// "session" keeps the level Pi was given (configuration A's default effort); UP-EFFORT raises it.
			const level = (d.effort === "session" ? thinkingLevel : d.effort) as typeof thinkingLevel;
			const switched = !d.stay && current !== undefined;
			pending = {
				...base,
				features: f,
				engine: { name: engine.name, advice },
				policy: { version: policy.version, fired: d.fired, unmet: d.unmet },
				decision: { model: d.model, tier: d.tier, effort: level, from: current ?? null, switched },
				estimate: { stay: stayNow, chosen, ...estimates },
			};
			// Context integrity: name what this switch loses before it happens. Pi drops thinking that
			// another model wrote (pi-ai transformMessages); tool calls, results and visible text survive.
			if (switched) pending.loses = switchLosses(s, d.model, warm ? P : 0);
			if (d.effort !== s.lastEffort) {
				const marker = (target as Rec).compat?.supportsMidConvoEffort === true;
				pending.effort_change = {
					from: s.lastEffort,
					to: d.effort,
					cache: marker ? "kept: Pi sends the level as a per-message effort marker" : "provider-dependent: the level is a request parameter",
				};
			}
			s.lastEffort = d.effort;
			return { model: target, thinkingLevel: level };
		},
	});

	pi.on("session_start", (_event, ctx) => {
		s = newState(ctx.sessionManager.getSessionId());
		trace = new TraceWriter(traceDir, s.sessionId);
		trace.write({ kind: "session_start", session: s.sessionId, policy: policy.version, engine: engine.name, model: ctx.model ? keyOf(ctx.model) : null, pid: process.pid });
	});

	pi.on("before_provider_request", () => {
		requestSentAt = Date.now();
		firstTokenAt = null;
		return undefined; // never rewrite the payload: that would break the provider's cache
	});

	pi.on("message_update", (event) => {
		if (firstTokenAt === null && (event.message as Rec)?.role === "assistant") firstTokenAt = Date.now();
	});

	pi.on("message_end", (event) => {
		const m = event.message as Rec;
		if (m?.role !== "assistant") return;
		const now = Date.now();
		const id = `${m.provider}/${m.model}`;
		const u = m.usage ?? {};
		const prompt = (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
		const rec: Rec = pending ?? { kind: "observe", session: s.sessionId, call: s.callIndex, decision: { model: id } };
		const start = requestSentAt ?? rec.t_route ?? now;
		rec.actual = {
			model: id,
			stop: m.stopReason,
			input: u.input ?? 0,
			cacheRead: u.cacheRead ?? 0,
			cacheWrite: u.cacheWrite ?? 0,
			output: u.output ?? 0,
			usd: u.cost?.total ?? 0,
			latency_s: (now - start) / 1000,
			ttft_s: firstTokenAt ? (firstTokenAt - start) / 1000 : null,
		};
		onAssistantMessage(s, id, Array.isArray(m.content) ? m.content : []);
		if (s.lastModel !== undefined && s.lastModel !== id) {
			s.switches += 1;
			s.turnsSinceSwitch = 0;
			rec.switch = { from: s.lastModel, to: id, by: pending ? "router" : "external" };
		}
		const est = rec.estimate?.chosen as CallEstimate | undefined;
		if (est) {
			rec.drift = {
				usd: est.usd > 0 ? (rec.actual.usd - est.usd) / est.usd : null,
				s: est.s ? (rec.actual.latency_s - est.s) / est.s : null,
				cached_tokens: rec.actual.cacheRead - est.tokens.cached,
			};
		}
		trace.write(rec);
		recent.push(rec);
		if (recent.length > 20) recent.shift();

		if (s.prefixTokens > 0) s.lastDeltaTokens = Math.max(0, prompt - s.prefixTokens);
		s.prefixTokens = prompt;
		s.lastOutputTokens = u.output ?? s.lastOutputTokens;
		s.lastModel = id;
		s.lastCallEnd = now;
		s.compactedSinceLastCall = false;
		s.callIndex += 1;
		const t = s.perModel.get(id) ?? emptyTotals();
		for (const tot of [t, s.totals]) {
			tot.usd += rec.actual.usd;
			tot.input += rec.actual.input;
			tot.cacheRead += rec.actual.cacheRead;
			tot.cacheWrite += rec.actual.cacheWrite;
			tot.output += rec.actual.output;
			tot.calls += 1;
		}
		s.perModel.set(id, t);
		pending = null;
		requestSentAt = null;
	});

	pi.on("tool_call", (event) => onToolCall(s, (event as Rec).input ?? {}));
	pi.on("tool_result", (event) => {
		const e = event as Rec;
		const text = (e.content ?? []).map((c: Rec) => (c.type === "text" ? c.text : "")).join("\n").slice(-2000);
		onToolResult(s, e.toolName, e.input ?? {}, Boolean(e.isError), text);
	});
	pi.on("turn_end", () => onTurnEnd(s));

	pi.on("session_compact", (event, ctx) => {
		s.compactedSinceLastCall = true; // a compaction rebuilds the prefix: treat it as a cache reset
		// The summary is an LLM call of its own that never reaches message_end, so its usage is only
		// on the compaction entry. Count it, or the totals miss it: on local Flint (32K window) the
		// summaries were 82% of a task's output tokens (eval/README.md, smoke-stock run).
		// Routed sessions send the summary through route() with reason "direct"; that decision is still
		// pending here, and names the model that wrote the summary. Pinned sessions use ctx.model.
		const entry = (event.compactionEntry ?? {}) as Rec;
		const u = entry.usage ?? {};
		const direct = pending?.reason === "direct" ? pending : null;
		const pinned = ctx.model && ctx.model.provider !== "router" ? keyOf(ctx.model) : undefined;
		const id: string = direct?.decision?.model ?? pinned ?? s.lastModel ?? "unknown";
		const now = Date.now();
		const usage = {
			model: id,
			input: u.input ?? 0,
			cacheRead: u.cacheRead ?? 0,
			cacheWrite: u.cacheWrite ?? 0,
			output: u.output ?? 0,
			usd: u.cost?.total ?? 0,
			latency_s: requestSentAt ? (now - requestSentAt) / 1000 : null,
		};
		if (direct) {
			pending = null;
			requestSentAt = null;
		}
		const t = s.perModel.get(id) ?? emptyTotals();
		for (const tot of [t, s.totals]) {
			tot.usd += usage.usd;
			tot.input += usage.input;
			tot.cacheRead += usage.cacheRead;
			tot.cacheWrite += usage.cacheWrite;
			tot.output += usage.output;
			tot.calls += 1;
		}
		s.perModel.set(id, t);
		// The summary replaces the history before firstKeptEntryId, thinking blocks included: rebuild the
		// ledger from what is still in context. Rare, so one pass over the branch is fine here.
		try {
			const branch = ctx.sessionManager.getBranch() as Rec[];
			const ci = branch.findLastIndex((e) => e.type === "compaction");
			const first = branch.findIndex((e) => e.id === entry.firstKeptEntryId);
			const keptEntries = first >= 0 ? branch.slice(first, ci > first ? ci : undefined) : [];
			resetLedger(s, keptEntries.filter((e) => e.type === "message").map((e) => e.message));
		} catch {
			resetLedger(s, []);
		}
		trace.write({
			kind: "compaction",
			session: s.sessionId,
			call: s.callIndex,
			reason: event.reason,
			tokensBefore: entry.tokensBefore ?? null,
			cache_reset: { model: s.lastModel ?? null, cached_tokens_lost: s.prefixTokens, why: "the summary rewrites the prefix, so the next call on any model starts cold" },
			decision: direct?.decision ?? null,
			usage,
		});
	});

	pi.on("cache_warming_decision", (event, ctx) => {
		trace.write({ kind: "cache_warming", session: s.sessionId, model: ctx.model ? keyOf(ctx.model) : null, lastModel: s.lastModel ?? null, ...(event as Rec) });
	});

	function receipt(): string {
		const strongest = [...policy.models].sort((a, b) => b.tier - a.tier)[0].id;
		const pA = prices[strongest]?.usd;
		const T = s.totals;
		const promptTokens = T.input + T.cacheRead + T.cacheWrite;
		const pinnedA = pA ? (T.input * pA.input + T.cacheRead * pA.cacheRead + T.cacheWrite * pA.cacheWrite + T.output * pA.output) / 1e6 : null;
		const lines = [
			`Copperline router receipt  (policy ${policy.version}, engine ${engine.name}, session ${s.sessionId})`,
			...[...s.perModel].map(([id, t]) => `  ${id}: ${t.calls} calls, $${t.usd.toFixed(4)}, ${t.cacheRead} cached / ${t.input + t.cacheWrite} uncached input, ${t.output} output`),
			`  total: ${T.calls} calls, $${T.usd.toFixed(4)}, ${s.switches} switches`,
			`  cache hit rate: ${promptTokens ? ((100 * T.cacheRead) / promptTokens).toFixed(1) : "n/a"}% of prompt tokens read from cache`,
			`  ESTIMATE, staying on ${strongest} (configuration A's model): ${pinnedA === null ? "n/a" : `$${pinnedA.toFixed(4)}`} (same tokens re-priced; a pinned run would differ)`,
		];
		return lines.join("\n");
	}

	pi.registerCommand("route", {
		description: "Explain recent routing decisions; `/route off` pins one model, `/route on` resumes, `/route receipt` shows the receipt",
		handler: async (args, ctx) => {
			const arg = args.trim();
			if (arg === "off") {
				s.routingOff = true;
				const m = find(ctx, policy.when_routing_is_off);
				if (m) await pi.setModel(m);
				trace.write({ kind: "routing_off", session: s.sessionId, pinned: policy.when_routing_is_off });
				ctx.ui.notify(`Routing off. Pinned to ${policy.when_routing_is_off}.`, "info");
				return;
			}
			if (arg === "on") {
				s.routingOff = false;
				const m = ctx.modelRegistry.find("router", "auto");
				if (m) await pi.setModel(m);
				trace.write({ kind: "routing_on", session: s.sessionId });
				ctx.ui.notify("Routing on (router/auto).", "info");
				return;
			}
			if (arg === "receipt") {
				ctx.ui.notify(receipt(), "info");
				return;
			}
			ctx.ui.notify(recent.slice(-5).map(explain).join("\n") || "No decisions yet.", "info");
		},
	});

	pi.on("session_shutdown", () => {
		if (s.totals.calls === 0) return;
		const text = receipt();
		trace.write({ kind: "receipt", session: s.sessionId, text, totals: s.totals, switches: s.switches });
		trace.writeText(`${s.sessionId}.receipt.txt`, `${text}\n`);
	});
}
