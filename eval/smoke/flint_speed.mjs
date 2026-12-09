// Local Flint speed probe: load time, cold prefill, warm prefill, decode speed, and the usage fields
// the runner reports. Runs inside a container; talks to Docker Model Runner.
const BASE = process.env.BASE ?? "http://model-runner.docker.internal/engines/v1";
const MODEL = process.env.MODEL ?? "hf.co/unsloth/flint-v1.1-gguf:ud-iq2_xxs";

// About 8K tokens of filler code-like text, deterministic.
const lines = [];
for (let i = 0; i < 900; i++) lines.push(`def f_${i}(x):\n    return (x * ${i} + ${i % 7}) % 9973`);
const prefix = `You are reviewing a Python module.\n\n${lines.join("\n")}\n\n`;

async function call(label, user, maxTokens) {
	const t0 = Date.now();
	let first = null;
	const r = await fetch(`${BASE}/chat/completions`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			model: MODEL,
			stream: true,
			stream_options: { include_usage: true },
			max_tokens: maxTokens,
			messages: [{ role: "system", content: prefix }, { role: "user", content: user }],
		}),
	});
	if (!r.ok) throw new Error(`${label}: HTTP ${r.status} ${await r.text()}`);
	let usage = null, text = "", buf = "";
	const dec = new TextDecoder();
	for await (const chunk of r.body) {
		buf += dec.decode(chunk, { stream: true });
		let i;
		while ((i = buf.indexOf("\n")) >= 0) {
			const line = buf.slice(0, i).trim();
			buf = buf.slice(i + 1);
			if (!line.startsWith("data:")) continue;
			const data = line.slice(5).trim();
			if (data === "[DONE]") continue;
			const j = JSON.parse(data);
			const d = j.choices?.[0]?.delta;
			if (d && (d.content || d.reasoning_content) && first === null) first = Date.now();
			if (d?.content) text += d.content;
			if (j.usage) usage = j.usage;
			if (j.timings) usage = { ...usage, timings: j.timings };
		}
	}
	const t1 = Date.now();
	const out = usage?.completion_tokens ?? 0;
	console.log(JSON.stringify({
		label,
		ttft_s: first ? (first - t0) / 1000 : null,
		total_s: (t1 - t0) / 1000,
		decode_tps: first && out ? +(out / ((t1 - first) / 1000)).toFixed(1) : null,
		usage,
		text_head: text.slice(0, 80),
	}));
}

await call("load+cold", "In one sentence, what does f_10 return for x=1?", 64);
await call("warm-same-prefix", "In one sentence, what does f_20 return for x=2?", 64);
await call("warm-decode-256", "Write a 200-word summary of what this module does.", 256);
