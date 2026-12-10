// Replay a Pi session's tool calls through the router's progress signals, old rule against new.
//
//   node eval/harbor/replay_progress.ts <pi-session.jsonl> [threshold=5]
//
// Old rule (router before 2026-12-10): the no-progress counter ran from the first turn, and only a
// passing test run or Pi's edit/write tool reset it. New rule: router/src/state.ts as it is now
// (counter waits for the first edit or test run; edits made through bash count).
import { readFileSync } from "node:fs";
import { newState, onToolCall, onToolResult, onTurnEnd } from "../../router/src/state.ts";
import { shellWrites } from "../../router/src/shell.ts";

const [file, thresholdArg] = process.argv.slice(2);
const threshold = Number(thresholdArg ?? 5);
const TEST = /\b(pytest|py\.test|tox|nox|unittest|npm (run )?test|yarn test|pnpm test|jest|vitest|mocha|go test|cargo test|mvn test|gradle test|make test|rspec|phpunit)\b/;

type Rec = Record<string, any>;
const entries: Rec[] = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const results = new Map<string, Rec>();
for (const e of entries) if (e.message?.role === "toolResult") results.set(e.message.toolCallId, e.message);

const s = newState("replay");
let old = 0;
const oldFires: number[] = [];
const newFires: number[] = [];
const bashEdits: string[] = [];
let turn = 0;
for (const e of entries) {
	const m = e.message;
	if (m?.role !== "assistant") continue;
	let oldProgress = false;
	for (const c of m.content ?? []) {
		if (c.type !== "toolCall") continue;
		const r = results.get(c.id);
		const input = c.arguments ?? {};
		const text = (r?.content ?? []).map((x: Rec) => x.text ?? "").join("\n").slice(-2000);
		const isError = Boolean(r?.isError);
		onToolCall(s, input);
		onToolResult(s, c.name, input, isError, text);
		const failed = isError || /exit code[: ]+[1-9]/i.test(text);
		if (c.name === "bash" && TEST.test(String(input.command)) && !failed) oldProgress = true;
		if ((c.name === "edit" || c.name === "write") && !isError) oldProgress = true;
		if (c.name === "bash") {
			const w = shellWrites(String(input.command));
			if (w.edits) bashEdits.push(`turn ${turn}: ${w.paths.join(", ") || "(path not named)"}${failed ? " [command failed]" : ""}`);
		}
	}
	onTurnEnd(s);
	old = oldProgress ? 0 : old + 1;
	if (old >= threshold) oldFires.push(turn);
	if (s.turnsWithoutProgress >= threshold) newFires.push(turn);
	turn += 1;
}

const ranges = (turns: number[]) => {
	const out: string[] = [];
	for (let i = 0; i < turns.length; i++) {
		let j = i;
		while (j + 1 < turns.length && turns[j + 1] === turns[j] + 1) j++;
		out.push(i === j ? `${turns[i]}` : `${turns[i]}-${turns[j]}`);
		i = j;
	}
	return out.join(", ") || "never";
};
console.log(`${file}: ${turn} turns`);
console.log(`  work started at turn ${s.workStartedTurn ?? "never"} (first edit or test run)`);
console.log(`  bash edits found: ${bashEdits.length ? `\n    ${bashEdits.join("\n    ")}` : "none"}`);
console.log(`  UP-NO-PROGRESS (>= ${threshold} turns) would fire on turns:`);
console.log(`    old rule: ${ranges(oldFires)}  (${oldFires.length} of ${turn} turns)`);
console.log(`    new rule: ${ranges(newFires)}  (${newFires.length} of ${turn} turns)`);
