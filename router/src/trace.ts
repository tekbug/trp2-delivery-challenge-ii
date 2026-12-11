// Decision records: one JSONL line per LLM call, plus compaction, cache-warming and receipt records.
// Written outside the task workspace (default: $TMPDIR/copperline-router) so traces never show up
// in the diff that a benchmark grades.

import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export const TRACE_SCHEMA = 1;

export class TraceWriter {
	private file: string;
	private dir: string;
	constructor(dir: string, sessionId: string) {
		this.dir = dir;
		mkdirSync(dir, { recursive: true });
		this.file = join(dir, `${sessionId}.jsonl`);
	}
	get path(): string {
		return this.file;
	}
	write(record: Record<string, unknown>): void {
		appendFileSync(this.file, `${JSON.stringify({ v: TRACE_SCHEMA, ts: new Date().toISOString(), ...record })}\n`);
	}
	writeText(name: string, text: string): string {
		const p = join(this.dir, name);
		appendFileSync(p, text);
		return p;
	}
}
