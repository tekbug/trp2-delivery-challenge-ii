// Level 2 routing: sub-tasks.
//
// A sub-task runs in a fresh Pi process. It gets a written spec instead of the parent's history, so
// it carries none of the parent's stale context (planning/PAPER-NOTES.md, D3). This spec is the one
// place the router assembles context. Everywhere else it leaves Pi's context alone: it never adds
// to or rewrites a request.
//
// The child is pinned to the model the policy picked. It loads this router too, so its calls are
// recorded like any pinned session (records with `subtask_of` set). Its usage is also summed here,
// from Pi's JSON event stream, for the parent's `subtask` record.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

/**
 * The user's request: the text of the first user message in the session. The only place the router
 * reads message text, and only to copy it into a spec. By then the decision to start the sub-task,
 * and the child's model, are made (router/test/injection.test.ts).
 */
export function taskText(branch: () => unknown[]): string {
	try {
		const first = (branch() as any[]).find((e) => e?.type === "message" && e.message?.role === "user");
		const c = first?.message?.content;
		if (typeof c === "string") return c;
		return (Array.isArray(c) ? c : []).filter((b: any) => b?.type === "text").map((b: any) => b.text).join("\n");
	} catch {
		return "";
	}
}

/** What the router knows from tool events. Facts only: no advice about how to do the task. */
export interface SpecFacts {
	/** The user's request, verbatim. */
	task: string;
	filesRead: string[];
	filesChanged: string[];
	/** The last commands run, oldest first. */
	commands: { command: string; failed: boolean }[];
	commandsRun: number;
	commandsFailed: number;
}

const MAX_LISTED = 30;
const list = (xs: string[]) => (xs.length <= MAX_LISTED ? xs.join(", ") : `${xs.slice(0, MAX_LISTED).join(", ")} and ${xs.length - MAX_LISTED} more`);

/**
 * The child's whole prompt: the task, then what has already happened in the workspace. The second
 * part stops the child from rediscovering, or undoing without knowing, what the parent did. Like the
 * parent's own context, it holds no hint about how to do the task: configuration A gets none. If
 * nothing has happened yet, the spec is the task alone, word for word.
 */
export function buildSpec(f: SpecFacts): string {
	const done: string[] = [];
	if (f.filesRead.length) done.push(`- Files read: ${list(f.filesRead)}`);
	if (f.filesChanged.length) done.push(`- Files changed (the changes are in the working tree now): ${list(f.filesChanged)}`);
	if (f.commandsRun) {
		done.push(`- Commands run: ${f.commandsRun} (${f.commandsFailed} failed). The last ${f.commands.length}:`);
		for (const c of f.commands) done.push(`  - ${c.failed ? "failed" : "ok"}: ${c.command}`);
	}
	// Nothing done yet: the child gets the task exactly as configuration A's model got it.
	if (!done.length) return f.task;
	return [f.task.trim(), "", "---", "Work on this task has already started in this workspace. What has been done so far:", ...done].join("\n");
}

export interface Usage {
	calls: number;
	input: number;
	cacheRead: number;
	cacheWrite: number;
	output: number;
	usd: number;
}
const noUsage = (): Usage => ({ calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, usd: 0 });

export interface ChildResult {
	/** How the child ended: it finished, or it was stopped at its turn limit or its time limit, or never started. */
	ended: "finished" | "max_turns" | "timeout" | "spawn_error";
	exitCode: number | null;
	signal: string | null;
	turns: number;
	usage: Usage;
	perModel: Record<string, Usage>;
	/** Stop reason of the child's last message. */
	lastStop: string | null;
	/** Text of the child's last message (its own summary of what it did), cut to 2,000 characters. */
	finalText: string;
	seconds: number;
	stderrTail: string;
}

/** Run Pi the way the parent was run (as the subagent example in Pi does), or a test stand-in. */
export function piInvocation(args: string[]): { command: string; args: string[] } {
	const override = process.env.ROUTER_PI_SCRIPT; // tests only: a script that speaks Pi's JSON mode
	if (override) return { command: process.execPath, args: [override, ...args] };
	const script = process.argv[1];
	if (script && existsSync(script)) return { command: process.execPath, args: [script, ...args] };
	return { command: "pi", args };
}

export function runChild(opts: { args: string[]; input: string; cwd: string; env: NodeJS.ProcessEnv; maxTurns: number; timeoutMs: number }): Promise<ChildResult> {
	const started = Date.now();
	const r: ChildResult = { ended: "finished", exitCode: null, signal: null, turns: 0, usage: noUsage(), perModel: {}, lastStop: null, finalText: "", seconds: 0, stderrTail: "" };
	return new Promise((resolve) => {
		const inv = piInvocation(opts.args);
		let proc: ReturnType<typeof spawn>;
		try {
			proc = spawn(inv.command, inv.args, { cwd: opts.cwd, env: opts.env, stdio: ["pipe", "pipe", "pipe"] });
		} catch (err) {
			r.ended = "spawn_error";
			r.stderrTail = String(err);
			resolve(r);
			return;
		}
		let buffer = "";
		let done = false;
		const stop = (why: ChildResult["ended"]) => {
			if (r.ended === "finished") r.ended = why;
			proc.kill("SIGTERM");
			setTimeout(() => proc.kill("SIGKILL"), 5000).unref();
		};
		const timer = setTimeout(() => stop("timeout"), opts.timeoutMs);
		const onLine = (line: string) => {
			if (!line.trim()) return;
			let ev: any;
			try {
				ev = JSON.parse(line);
			} catch {
				return;
			}
			const m = ev?.type === "message_end" ? ev.message : null;
			if (m?.role !== "assistant" || r.ended !== "finished") return; // nothing counts after a stop
			const u = m.usage ?? {};
			const id = `${m.provider}/${m.model}`;
			const per = (r.perModel[id] ??= noUsage());
			for (const t of [r.usage, per]) {
				t.calls += 1;
				t.input += u.input ?? 0;
				t.cacheRead += u.cacheRead ?? 0;
				t.cacheWrite += u.cacheWrite ?? 0;
				t.output += u.output ?? 0;
				t.usd += u.cost?.total ?? 0;
			}
			r.turns += 1;
			r.lastStop = m.stopReason ?? null;
			const text = (Array.isArray(m.content) ? m.content : []).filter((b: any) => b?.type === "text").map((b: any) => b.text).join("\n");
			if (text.trim()) r.finalText = text.slice(0, 2000);
			if (r.turns >= opts.maxTurns) stop("max_turns");
		};
		proc.stdout?.on("data", (d) => {
			const lines = (buffer + d.toString()).split("\n");
			buffer = lines.pop() ?? "";
			for (const l of lines) onLine(l);
		});
		proc.stderr?.on("data", (d) => {
			r.stderrTail = (r.stderrTail + d.toString()).slice(-2000);
		});
		const finish = (code: number | null, signal: NodeJS.Signals | null) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			if (buffer.trim()) onLine(buffer);
			r.exitCode = code;
			r.signal = signal;
			r.seconds = (Date.now() - started) / 1000;
			resolve(r);
		};
		proc.on("close", finish);
		proc.on("error", (err) => {
			r.ended = "spawn_error";
			r.stderrTail = String(err);
			finish(null, null);
		});
		// The spec goes in on stdin, as Harbor gives Pi the task: it stays out of argv.
		proc.stdin?.on("error", () => {});
		proc.stdin?.end(opts.input);
	});
}
