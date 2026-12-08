// P1: local prompt cache on Docker Model Runner (llama.cpp).
//   Q1. Does a repeated prefix get reused (faster prefill), and is that reported anywhere?
//   Q2. Does the usage block report cached tokens the way a cloud price sheet would?
//   Q3. When a second, different conversation hits the same server, is the first one's prefix evicted?
//
// Raw HTTP against the server, no Pi, so the numbers are the server's own.
// Usage: node p1_kv_cache.mjs <model> <out.jsonl>
import { appendFileSync } from "node:fs";

const BASE = process.env.LOCAL_BASE_URL ?? "http://model-runner.docker.internal/engines/v1";
const [model, out] = process.argv.slice(2);
if (!model || !out) throw new Error("usage: p1_kv_cache.mjs <model> <out.jsonl>");

// Two different long prefixes (~5-6k tokens each), shaped like a coding session's context.
const prefix = (tag) =>
	Array.from({ length: 220 }, (_, i) => `// ${tag} file src/module_${i}.ts line ${i}: export function f${i}(x: number) { return x * ${i} + ${i % 7}; }`).join("\n");
const A = prefix("session-A");
const B = prefix("session-B");

async function call(label, system, user) {
	const t0 = performance.now();
	const r = await fetch(`${BASE}/chat/completions`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ model, temperature: 0, max_tokens: 8, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
	});
	const j = await r.json();
	const rec = {
		probe: "P1",
		label,
		ts: new Date().toISOString(),
		model,
		status: r.status,
		wall_s: +((performance.now() - t0) / 1000).toFixed(3),
		usage: j.usage ?? null,
		timings: j.timings ?? null,
		error: j.error ?? null,
	};
	appendFileSync(out, `${JSON.stringify(rec)}\n`);
	const t = j.timings ?? {};
	console.log(
		`${label.padEnd(34)} wall=${rec.wall_s}s prompt_tokens=${j.usage?.prompt_tokens} cached=${j.usage?.prompt_tokens_details?.cached_tokens ?? "-"} ` +
			`| timings: prompt_n=${t.prompt_n ?? "-"} cache_n=${t.cache_n ?? "-"} prompt_ms=${t.prompt_ms?.toFixed?.(0) ?? "-"}`,
	);
	return rec;
}

await call("warmup (load model)", "You are terse.", "Say ok.");
await call("A1 cold: first time A", A, "Question 1: which function multiplies by 3?");
await call("A2 warm: same prefix, new question", A, "Question 2: which function multiplies by 4?");
await call("A3 warm again", A, "Question 3: which function multiplies by 5?");
await call("B1 other session (different prefix)", B, "Question 1: which function multiplies by 6?");
await call("A4 back to A after B", A, "Question 4: which function multiplies by 7?");
for (let i = 0; i < 3; i++) {
	await call(`B${i + 2} interleaved`, B, `Interleaved ${i}: which function multiplies by ${8 + i}?`);
	await call(`A${i + 5} interleaved`, A, `Interleaved ${i}: which function multiplies by ${8 + i}?`);
}
