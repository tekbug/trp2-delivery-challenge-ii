/**
 * How often did the router take a test command as passed when no test had passed?
 *
 *   node scripts/verified_check.ts                 # Best's runs, tuning and held-out
 *   node scripts/verified_check.ts runs/heldout    # one split
 *
 * Replays every bash call of a session through the router's own onToolResult(), so "counted as passed" is the
 * router's answer and not a copy of its rule. A pass is "shown" when the output holds a runner's own count of
 * passed tests. FAILURES.md uses these numbers.
 */
import { globSync, readFileSync } from "node:fs";
import { newState, onToolResult } from "../router/src/state.ts";

const SHOWN = /\b[1-9]\d* passed\b|^OK\b/m;
const roots = process.argv.slice(2);
let counted = 0;
let unshown = 0;
for (const file of (roots.length ? roots : ["runs/tuning", "runs/heldout"]).flatMap((r) => globSync(`${r}/*/best/pi-session.jsonl`)).sort()) {
	const commands = new Map<string, Record<string, unknown>>();
	let call = -1;
	const rows: string[] = [];
	let passes = 0;
	for (const line of readFileSync(file, "utf8").trim().split("\n")) {
		const m = JSON.parse(line).message;
		if (m?.role === "assistant") {
			call += 1;
			for (const b of m.content) if (b.type === "toolCall" && b.name === "bash") commands.set(b.id, b.arguments);
		}
		const input = m?.role === "toolResult" ? commands.get(m.toolCallId) : undefined;
		if (!input) continue;
		const text = m.content.map((b: { text?: string }) => b.text ?? "").join("\n");
		const s = newState("replay");
		onToolResult(s, "bash", input, Boolean(m.isError), text);
		if (!s.testsPassedSinceEdit) continue;
		passes += 1;
		if (!SHOWN.test(text)) rows.push(`    call ${call}: ${text.trim().slice(-70).replace(/\s+/g, " ")}`);
	}
	counted += passes;
	unshown += rows.length;
	console.log(`${file.split("/").slice(1, 3).join("/")}: ${passes} test commands counted as passed, ${rows.length} with no passing test in the output`);
	for (const r of rows) console.log(r);
}
console.log(`total: ${unshown} of ${counted} counted as passed show no passing test`);
