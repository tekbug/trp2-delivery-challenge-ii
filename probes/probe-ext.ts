// Probe extension for Pi-level behaviour (loaded only for probes, never in benchmark runs).
//   PROBE_SETMODEL_AFTER_TOOL=<provider/id>  on the first tool result, call pi.setModel() mid-run,
//                                            to see whether the change applies at the next LLM call
//                                            (brief requirement 9) or only at the next prompt.
//   PROBE_COMPACT_AT_TURN=<n>                at the end of turn n, trigger a compaction, to see what
//                                            the next call costs (prefix rebuilt -> cache reset?).
//   PROBE_THINKING_AT_PROMPT=<n>:<level>,... before prompt n (1-based), call pi.setThinkingLevel(level),
//                                            to see whether an effort change keeps the provider's cache.
// Every event is logged to $ROUTER_TRACE_DIR/probe-events.jsonl; the router's own records show
// which physical model served each call.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function probe(pi: ExtensionAPI) {
	const dir = process.env.ROUTER_TRACE_DIR ?? "/traces";
	mkdirSync(dir, { recursive: true });
	const log = (r: Record<string, unknown>) => appendFileSync(join(dir, "probe-events.jsonl"), `${JSON.stringify({ ts: new Date().toISOString(), ...r })}\n`);
	const target = process.env.PROBE_SETMODEL_AFTER_TOOL;
	const compactAt = process.env.PROBE_COMPACT_AT_TURN ? Number(process.env.PROBE_COMPACT_AT_TURN) : null;
	let switched = false;
	const thinkingAt = new Map(
		(process.env.PROBE_THINKING_AT_PROMPT ?? "")
			.split(",")
			.filter(Boolean)
			.map((x) => [Number(x.split(":")[0]), x.split(":")[1]] as const),
	);
	let prompts = 0;

	pi.on("before_agent_start", () => {
		prompts += 1;
		const level = thinkingAt.get(prompts);
		log({ ev: "agent_start", prompt: prompts, level: pi.getThinkingLevel() });
		if (level) {
			try {
				pi.setThinkingLevel(level as any);
				log({ ev: "thinking_level_set", prompt: prompts, level, now: pi.getThinkingLevel() });
			} catch (e) {
				log({ ev: "thinking_level_error", error: String(e) });
			}
		}
	});

	pi.on("tool_result", async (event, ctx) => {
		log({ ev: "tool_result", tool: (event as any).toolName, model: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : null });
		if (target && !switched) {
			switched = true;
			const [prov, id] = [target.slice(0, target.indexOf("/")), target.slice(target.indexOf("/") + 1)];
			const m = ctx.modelRegistry.find(prov, id);
			const ok = m ? await pi.setModel(m) : false;
			log({ ev: "setModel_called", target, ok, ctxModelAfter: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : null });
		}
	});
	// Shape of each outgoing request (no content): which model, and per message its role, size, and
	// whether past reasoning is replayed. Shows what a switch or a compaction removes from the prefix.
	pi.on("before_provider_request", (event) => {
		const p = (event as any).payload ?? {};
		const msgs: any[] = Array.isArray(p.messages) ? p.messages : [];
		const len = (c: unknown) => (typeof c === "string" ? c.length : JSON.stringify(c ?? "").length);
		log({
			ev: "request",
			model: p.model,
			top_effort: p.output_config?.effort ?? null,
			thinking: p.thinking ?? null,
			messages: msgs.map((m) => ({
				effort: m.output_config?.effort,
				role: m.role,
				chars: len(m.content),
				reasoning_chars: len(m.reasoning_content ?? m.reasoning ?? "") - (m.reasoning_content || m.reasoning ? 0 : 2),
				tool_calls: Array.isArray(m.tool_calls) ? m.tool_calls.length : 0,
			})),
		});
		return undefined;
	});
	pi.on("model_select", (event) => log({ ev: "model_select", to: `${event.model.provider}/${event.model.id}`, source: event.source }));
	pi.on("message_end", (event) => {
		const m = event.message as any;
		if (m?.role === "assistant") log({ ev: "assistant_message", served_by: `${m.provider}/${m.model}`, stop: m.stopReason, usage: m.usage });
	});
	pi.on("turn_end", (event, ctx) => {
		log({ ev: "turn_end", turn: event.turnIndex });
		if (compactAt !== null && event.turnIndex === compactAt) {
			log({ ev: "compact_requested", turn: event.turnIndex });
			ctx.compact({ onComplete: () => log({ ev: "compact_done" }), onError: (e: Error) => log({ ev: "compact_error", error: e.message }) });
		}
	});
	pi.on("session_compact", (event) => log({ ev: "session_compact", reason: event.reason }));
}
