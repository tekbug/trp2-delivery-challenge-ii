// Switch-cost model. Prices every candidate call before it happens, in dollars and, where the
// latency profile is known, in seconds. See planning/ARCHITECTURE.md §4.5 for the formulas.

import { readFileSync } from "node:fs";
import type { SessionState } from "./state.ts";

export interface PriceEntry {
	usd: { input: number; output: number; cacheRead: number; cacheWrite: number };
	cache: { kind: "explicit" | "implicit" | "kv-prefix"; ttl_s: number | null; note?: string };
	latency?: { prefill_tps: number | null; decode_tps: number | null; load_s: number | null };
	/**
	 * How this model counts text, measured on our tuning runs: characters of tool output per token, and how many
	 * tokens it counts in a whole prompt that Flint counts as 1 (system prompt and tool definitions included).
	 */
	tokenizer?: { chars_per_token: number; prompt_ratio: number; note?: string };
	/** Every price is multiplied when the prompt is longer than this (Haiku 5.5: 5x above 100K tokens). */
	long_context?: { above_tokens: number; multiplier: number };
	source: string;
}
export type PriceTable = Record<string, PriceEntry>;

export function loadPrices(path: string): PriceTable {
	return JSON.parse(readFileSync(path, "utf8")).models as PriceTable;
}

export interface CallEstimate {
	model: string;
	cache: "warm" | "cold";
	usd: number;
	s: number | null;
	tokens: { cached: number; uncached: number; output: number };
}

/** Warm means: same physical model as the last call, within its cache lifetime, no compaction since. */
export function isWarm(model: string, s: SessionState, nowMs: number, prices: PriceTable): boolean {
	if (s.lastModel !== model || s.lastCallEnd === undefined || s.compactedSinceLastCall) return false;
	const ttl = prices[model]?.cache.ttl_s;
	return ttl == null || (nowMs - s.lastCallEnd) / 1000 <= ttl;
}

const CHARS_PER_TOKEN = 3.5; // for a model whose tokenizer we have not measured

/** Tokens the next prompt adds on the same model: the last reply, and the tool results that came back since. */
export function newTokens(model: string | undefined, lastOutputTokens: number, toolResultChars: number, prices: PriceTable): number {
	const cpt = (model && prices[model]?.tokenizer?.chars_per_token) || CHARS_PER_TOKEN;
	return lastOutputTokens + Math.round(toolResultChars / cpt);
}

/**
 * The size of the same prompt after a switch. Pi leaves out the thinking that other models wrote
 * (`droppedChars`), and the new model counts what is left with its own tokenizer.
 */
export function promptAfterSwitch(promptTokens: number, droppedChars: number, from: string | undefined, to: string, prices: PriceTable): number {
	const a = from ? prices[from]?.tokenizer : undefined;
	const b = prices[to]?.tokenizer;
	const kept = Math.max(0, promptTokens - droppedChars / (a?.chars_per_token ?? CHARS_PER_TOKEN));
	return Math.round((kept * (b?.prompt_ratio ?? 1)) / (a?.prompt_ratio ?? 1));
}

/**
 * One call on `model`. P = cached-prefix tokens, n = new tokens, o = expected output tokens.
 *   warm:               P·cacheRead + n·cacheWrite + o·output
 *   cold, explicit:     (P+n)·cacheWrite + o·output        (the whole prefix is written again)
 *   cold, implicit:     (P+n)·input + o·output
 * All of it times the long-context multiplier when the prompt (P+n) is past the model's price step.
 * Seconds (local models): prefill of the uncached tokens + decode, plus a load when cold.
 */
export function estimateCall(model: string, warm: boolean, P: number, n: number, o: number, prices: PriceTable, resident = true): CallEstimate {
	const p = prices[model];
	const M = 1_000_000;
	const cached = warm ? P : 0;
	const uncached = warm ? n : P + n;
	let usd = 0;
	if (p) {
		if (warm) usd = (P * p.usd.cacheRead + n * p.usd.cacheWrite + o * p.usd.output) / M;
		else if (p.cache.kind === "implicit") usd = ((P + n) * p.usd.input + o * p.usd.output) / M;
		else usd = ((P + n) * p.usd.cacheWrite + o * p.usd.output) / M;
		if (p.long_context && P + n > p.long_context.above_tokens) usd *= p.long_context.multiplier;
	}
	let s: number | null = null;
	const lat = p?.latency;
	if (lat?.prefill_tps && lat.decode_tps) {
		s = uncached / lat.prefill_tps + o / lat.decode_tps + (!warm && !resident && lat.load_s ? lat.load_s : 0);
	}
	return { model, cache: warm ? "warm" : "cold", usd, s, tokens: { cached, uncached, output: o } };
}

/**
 * Calls after this one before switching pays back: the switch premium now divided by the saving
 * per later (warm) call. Compares dollars, or seconds when both sides cost nothing.
 * 0 = the switch is cheaper right away; Infinity = it never pays back.
 */
export function breakEvenCalls(stayNow: CallEstimate, switchNow: CallEstimate, stayWarm: CallEstimate, switchWarm: CallEstimate): number {
	const useSeconds = stayNow.usd === 0 && switchNow.usd === 0 && stayNow.s != null && switchNow.s != null;
	const v = (e: CallEstimate) => (useSeconds ? (e.s ?? 0) : e.usd);
	const premium = v(switchNow) - v(stayNow);
	if (premium <= 0) return 0;
	const saving = v(stayWarm) - v(switchWarm);
	return saving <= 0 ? Number.POSITIVE_INFINITY : premium / saving;
}
