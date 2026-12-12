// Explain routing decisions from a saved trace, with the same explain() that `/route` uses inside Pi
// (router/src/explain.ts), plus the signals the decision read and what the call actually cost.
//
//   node scripts/explain_decision.ts <records.jsonl> [call ...]       the named calls (all if none)
//   node scripts/explain_decision.ts <records.jsonl> --draw 5 [--seed 7]   a seeded random draw (interview drill)
//   node scripts/explain_decision.ts traces/heldout --draw 5 --seed 7       draw across every trace file in a directory

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { explain } from "../router/src/explain.ts";

type Rec = Record<string, any>;
const argv = process.argv.slice(2);
const target = argv[0];
if (!target) {
	console.error("usage: node scripts/explain_decision.ts <records.jsonl | dir> [call ...] [--draw n] [--seed s]");
	process.exit(2);
}
const flag = (k: string) => {
	const i = argv.indexOf(`--${k}`);
	return i >= 0 ? argv[i + 1] : undefined;
};
const files = statSync(target).isDirectory()
	? readdirSync(target, { recursive: true })
			.map(String)
			.filter((f) => f.endsWith(".jsonl"))
			.sort()
			.map((f) => join(target, f))
	: [target];

const decisions: { file: string; rec: Rec }[] = [];
for (const file of files)
	for (const line of readFileSync(file, "utf8").split("\n"))
		if (line.trim()) {
			const rec = JSON.parse(line);
			if (rec.kind === "decision") decisions.push({ file, rec });
		}

function mulberry32(seed: number) {
	return () => {
		seed |= 0;
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

let picked = decisions;
if (flag("draw")) {
	const rand = mulberry32(Number(flag("seed") ?? 1));
	const pool = [...decisions];
	picked = [];
	for (let n = Math.min(Number(flag("draw")), pool.length); n > 0; n--) picked.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
} else {
	const calls = argv.slice(1).filter((a) => /^\d+$/.test(a)).map(Number);
	if (calls.length) picked = decisions.filter((d) => calls.includes(d.rec.call));
}

for (const { file, rec } of picked) {
	const f = rec.features ?? {};
	const a = rec.actual;
	console.log(`${file}`);
	console.log(`  ${explain(rec)}`);
	if (!rec.features) console.log("  No signals and no engine advice: this call did not go through the policy.");
	else {
		console.log(
			`  Signals: phase ${f.phase ?? "?"}, tier ${f.currentTier}, cache ${f.cache} (${f.prefixTokens} prefix tokens), ${f.turnsWithoutProgress} turns without progress, ` +
				`${f.failingTestRunsInARow} failing test runs and ${f.failedCommandsInARow} failed commands in a row, ${f.maxSameRegionEdits} edits to one region, ` +
				`${f.switches} switches so far${f.pathsTouched?.length ? `, paths: ${f.pathsTouched.slice(0, 5).join(", ")}` : ""}.`,
		);
		console.log(`  Engine ${rec.engine?.name ?? "?"} advised tier ${rec.engine?.advice?.tier} at effort ${rec.engine?.advice?.effort} (confidence ${rec.engine?.advice?.confidence}); policy ${rec.policy?.version} fired ${(rec.policy?.fired ?? []).join(", ") || "nothing"}${rec.policy?.unmet?.length ? `, unmet ${rec.policy.unmet.join(", ")}` : ""}.`);
	}
	if (a)
		console.log(
			`  Actual: ${a.model}, $${(a.usd ?? 0).toFixed(4)}, ${a.cacheRead} cached + ${(a.input ?? 0) + (a.cacheWrite ?? 0)} uncached prompt tokens, ${a.output} output, ${a.latency_s ?? "?"}s (stop: ${a.stop}).`,
		);
	console.log("");
}
if (!picked.length) console.log("no matching decision records");
