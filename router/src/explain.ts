// One decision record in plain words. Used by `/route` inside Pi and by scripts/explain_decision.ts
// on saved traces, so an explanation given in the interview is the one the plugin itself prints.

import type { CallEstimate } from "./cost.ts";

type Rec = Record<string, any>;

export function explain(rec: Rec): string {
	const d = rec.decision ?? {};
	if (rec.kind === "observe") return `call ${rec.call}: ${d.model} (not routed)`;
	const est = rec.estimate ?? {};
	const fmt = (e?: CallEstimate) => (e ? `$${e.usd.toFixed(4)}${e.s ? `, ${e.s.toFixed(1)}s` : ""}, cache ${e.cache}` : "n/a");
	const why = [...(rec.engine?.advice?.why ?? []), ...(rec.policy?.fired ?? [])].join("; ") || d.rule || "";
	const lost = rec.loses
		? ` Lost at the switch: ${rec.loses.thinking_dropped.blocks} thinking blocks (${rec.loses.thinking_dropped.chars} chars) and ${rec.loses.cached_tokens_lost} cached tokens; kept ${rec.loses.kept.tool_calls} tool calls and ${rec.loses.kept.visible_text_chars} chars of visible text.`
		: "";
	const eff = rec.effort_change ? ` Effort ${rec.effort_change.from} -> ${rec.effort_change.to} (cache ${rec.effort_change.cache}).` : "";
	return `call ${rec.call} (${rec.reason}): ${d.switched ? `switched ${d.from} -> ${d.model}` : `stayed on ${d.model}`}, effort ${d.effort}. Why: ${why}. Staying: ${fmt(est.stay)}. Chosen: ${fmt(est.chosen)}.${lost}${eff}`;
}
