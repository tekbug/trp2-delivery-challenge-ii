// Stands in for `pi --print --mode json` in the sub-task tests (ROUTER_PI_SCRIPT). It reads the
// prompt on stdin, writes what it was given to FAKE_PI_OUT, and prints FAKE_PI_TURNS assistant
// message_end events: tool calls, then a last answer in text.
import { writeFileSync } from "node:fs";

let input = "";
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", async () => {
	const args = process.argv.slice(2);
	const arg = (name) => args[args.indexOf(name) + 1];
	if (process.env.FAKE_PI_OUT) {
		writeFileSync(process.env.FAKE_PI_OUT, JSON.stringify({ args, input, cwd: process.cwd(), subtaskOf: process.env.ROUTER_SUBTASK_OF, maxTurns: process.env.ROUTER_MAX_TURNS }));
	}
	const turns = Number(process.env.FAKE_PI_TURNS ?? 2);
	for (let i = 0; i < turns; i++) {
		const last = i === turns - 1;
		const message = {
			role: "assistant",
			provider: arg("--provider"),
			model: arg("--model"),
			stopReason: last ? "stop" : "toolUse",
			content: last ? [{ type: "text", text: "Fixed it." }] : [{ type: "toolCall", name: "bash", arguments: { command: "ls" } }],
			usage: { input: 1000, cacheRead: 500 * i, cacheWrite: 0, output: 50, cost: { total: 0.01 } },
		};
		process.stdout.write(`${JSON.stringify({ type: "message_end", message })}\n`);
		await new Promise((r) => setTimeout(r, 20));
	}
});
