// Incremental session state. Pi events update it as they happen, so route() never has to
// rescan the transcript: every decision reads O(1) fields from here.

import { shellWrites } from "./shell.ts";

export interface Totals {
	usd: number;
	input: number;
	cacheRead: number;
	cacheWrite: number;
	output: number;
	calls: number;
}

export interface SessionState {
	sessionId: string;
	callIndex: number;
	turnIndex: number;
	/** "provider/id" of the physical model that served the last call. */
	lastModel?: string;
	/** Epoch ms when the last call finished. */
	lastCallEnd?: number;
	/** Set by a compaction; cleared by the next call. A compaction rebuilds the prefix, so the cache is cold. */
	compactedSinceLastCall: boolean;
	/** Prompt size of the last call as the provider reported it: input + cacheRead + cacheWrite. */
	prefixTokens: number;
	/** Characters of tool results since the last call: the next prompt will contain them. */
	newToolChars: number;
	lastOutputTokens: number;
	/** Calls in a row on the current model slower than the policy's latency target. */
	slowCallsInARow: number;
	switches: number;
	turnsSinceSwitch: number;
	failedCommandsInARow: number;
	failingTestRunsInARow: number;
	/**
	 * Turns since the last passing test run or successful edit. Counted only once work has started
	 * (`workStartedTurn`): before the first edit or test run the agent is reading the code, and those
	 * turns are not a lack of progress (they made UP-NO-PROGRESS fire by turn 5 of every task).
	 */
	turnsWithoutProgress: number;
	/** Turn of the first edit (edit/write tool or a bash write to the project) or test run; null while exploring. */
	workStartedTurn: number | null;
	/** Successful edits to the project so far (edit/write tools and bash writes). */
	edits: number;
	/** A test run passed after the last edit. With edits > 0 this is the "verified" phase. */
	testsPassedSinceEdit: boolean;
	/** Thinking blocks per model that wrote them. Pi drops another model's thinking at a switch. */
	reasoning: Map<string, { blocks: number; chars: number }>;
	/** What every model keeps across a switch: tool calls (with their results) and visible text. */
	kept: { toolCalls: number; textChars: number };
	/** Effort the router asked for on the last routed call ("session" = the level Pi was given). */
	lastEffort: string;
	greenTurnsInARow: number;
	maxSameRegionEdits: number;
	editRegions: Map<string, number>;
	pathsTouched: Set<string>;
	progressThisTurn: boolean;
	failureThisTurn: boolean;
	routingOff: boolean;
	/** Sub-tasks started (level 2). */
	subtasks: number;
	/** What a sub-task's spec reports: files read and changed, and the commands run (the last 5). */
	work: { read: Set<string>; changed: Set<string>; commands: { command: string; failed: boolean }[]; run: number; failed: number };
	/** How the last assistant message ended: who wrote it, its stop reason, and how many tool calls it made. */
	lastAssistant: { model: string; stop: string; toolCalls: number } | null;
	perModel: Map<string, Totals>;
	totals: Totals;
}

export const emptyTotals = (): Totals => ({ usd: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, calls: 0 });

export function newState(sessionId: string): SessionState {
	return {
		sessionId,
		callIndex: 0,
		turnIndex: 0,
		compactedSinceLastCall: false,
		prefixTokens: 0,
		newToolChars: 0,
		lastOutputTokens: 0,
		slowCallsInARow: 0,
		switches: 0,
		turnsSinceSwitch: 0,
		failedCommandsInARow: 0,
		failingTestRunsInARow: 0,
		turnsWithoutProgress: 0,
		workStartedTurn: null,
		edits: 0,
		testsPassedSinceEdit: false,
		reasoning: new Map(),
		kept: { toolCalls: 0, textChars: 0 },
		lastEffort: "session",
		greenTurnsInARow: 0,
		maxSameRegionEdits: 0,
		editRegions: new Map(),
		pathsTouched: new Set(),
		progressThisTurn: false,
		failureThisTurn: false,
		routingOff: false,
		subtasks: 0,
		work: { read: new Set(), changed: new Set(), commands: [], run: 0, failed: 0 },
		lastAssistant: null,
		perModel: new Map(),
		totals: emptyTotals(),
	};
}

export type Phase = "exploring" | "working" | "verified";

/**
 * exploring: before the first edit or test run (reading the code).
 * working:   from then until a test run passes after an edit.
 * verified:  a test run passed after the last edit. A new edit goes back to working.
 */
export function phaseOf(s: SessionState): Phase {
	if (s.workStartedTurn === null) return "exploring";
	return s.edits > 0 && s.testsPassedSinceEdit ? "verified" : "working";
}

/** Add one assistant message to the reasoning ledger. Pi keeps thinking only for the model that wrote it. */
export function onAssistantMessage(s: SessionState, model: string, content: readonly Record<string, unknown>[]): void {
	for (const b of content) {
		if (b.type === "thinking") {
			const r = s.reasoning.get(model) ?? { blocks: 0, chars: 0 };
			r.blocks += 1;
			r.chars += String(b.thinking ?? "").length;
			s.reasoning.set(model, r);
		} else if (b.type === "text") s.kept.textChars += String(b.text ?? "").length;
		else if (b.type === "toolCall") s.kept.toolCalls += 1;
	}
}

/** Rebuild the ledger from the messages still in context (after a compaction replaced the rest). */
export function resetLedger(s: SessionState, messages: readonly { model?: string; provider?: string; role?: string; content?: unknown }[]): void {
	s.reasoning = new Map();
	s.kept = { toolCalls: 0, textChars: 0 };
	for (const m of messages) {
		if (m.role === "assistant" && Array.isArray(m.content)) onAssistantMessage(s, `${m.provider}/${m.model}`, m.content as Record<string, unknown>[]);
	}
}

/** What a switch to `to` loses: thinking written by other models (Pi drops it), and the old model's warm cache. */
export function switchLosses(s: SessionState, to: string, warmPrefixTokens: number) {
	let blocks = 0;
	let chars = 0;
	const by: string[] = [];
	for (const [model, r] of s.reasoning) {
		if (model === to || r.blocks === 0) continue;
		blocks += r.blocks;
		chars += r.chars;
		by.push(model);
	}
	return {
		thinking_dropped: { blocks, chars, written_by: by },
		cached_tokens_lost: warmPrefixTokens,
		kept: { tool_calls: s.kept.toolCalls, visible_text_chars: s.kept.textChars },
	};
}

const TEST_COMMAND = /\b(pytest|py\.test|tox|nox|unittest|npm (run )?test|yarn test|pnpm test|jest|vitest|mocha|go test|cargo test|mvn test|node --test|gradle test|make test|rspec|phpunit)\b/;

/**
 * A failure in a test run's own summary: "2 failed", "FAILED (errors=1)", "fail 3". Agents often pipe tests
 * through tail or grep, and the pipe's exit code hides the failure. Text can only count as a failure, never as
 * a pass, so nothing a repository prints can make a change look verified.
 */
const TEST_FAILURE = /\b[1-9]\d* (?:failed|failures?|errors?)\b|\bFAILED\b|\bfail(?:ed|ures)?[ =:]+[1-9]/;

/** Record one finished tool call. Cheap: a few comparisons and one map update. */
export function onToolResult(s: SessionState, toolName: string, input: Record<string, unknown>, isError: boolean, text: string): void {
	const startWork = () => {
		if (s.workStartedTurn === null) s.workStartedTurn = s.turnIndex;
	};
	if (toolName === "bash") {
		const command = String(input.command ?? "");
		// Pi sets isError on a non-zero exit and ends the output with "Command exited with code N".
		const failed = isError || /exit(?:ed)? (?:with )?code[: ]+[1-9]/i.test(text);
		s.failedCommandsInARow = failed ? s.failedCommandsInARow + 1 : 0;
		// Edits made through bash count like the edit tool's: they start the work, they are progress
		// when the command succeeded, and their paths reach the floors whether or not it did.
		const writes = shellWrites(command);
		for (const p of writes.paths) s.pathsTouched.add(p);
		s.work.run += 1;
		if (failed) s.work.failed += 1;
		s.work.commands.push({ command: command.replace(/\s+/g, " ").trim().slice(0, 200), failed });
		if (s.work.commands.length > 5) s.work.commands.shift();
		if (writes.edits && !failed) for (const p of writes.paths) s.work.changed.add(p);
		if (writes.edits) {
			startWork();
			if (!failed) {
				s.progressThisTurn = true;
				s.edits += 1;
				s.testsPassedSinceEdit = false;
			}
		}
		if (TEST_COMMAND.test(command)) {
			startWork();
			if (failed || TEST_FAILURE.test(text)) {
				s.failingTestRunsInARow += 1;
				s.testsPassedSinceEdit = false;
				s.failureThisTurn = true;
			}
			else {
				s.failingTestRunsInARow = 0;
				s.progressThisTurn = true;
				// a command that both edits and passes tests counts the edit first
				s.testsPassedSinceEdit = true;
			}
		}
		if (failed) s.failureThisTurn = true;
		return;
	}
	// Any other tool: a failed call (a read of a missing file, an edit whose old text is not there, a
	// malformed call) counts toward UP-FAILED-COMMANDS like a failed command; a good one ends the run.
	s.failedCommandsInARow = isError ? s.failedCommandsInARow + 1 : 0;
	const workPath = String(input.path ?? input.file_path ?? "").replace(/^\.\//, "");
	if (toolName === "read" && !isError && workPath) s.work.read.add(workPath);
	if ((toolName === "edit" || toolName === "write") && !isError && workPath) s.work.changed.add(workPath);
	if ((toolName === "edit" || toolName === "write") && !isError) {
		startWork();
		s.progressThisTurn = true;
		s.edits += 1;
		s.testsPassedSinceEdit = false;
		const path = String(input.path ?? input.file_path ?? "");
		// Pi 1.8's edit tool sends `edits: [{ oldText, newText }]`; older shapes sent oldText/old_string.
		const edits = Array.isArray(input.edits) ? (input.edits as Record<string, unknown>[]) : [];
		const anchor = String(edits[0]?.oldText ?? input.oldText ?? input.old_string ?? "").split("\n")[0].trim().slice(0, 60);
		const region = `${path}::${anchor}`;
		const n = (s.editRegions.get(region) ?? 0) + 1;
		s.editRegions.set(region, n);
		if (n > s.maxSameRegionEdits) s.maxSameRegionEdits = n;
	}
	if (isError) s.failureThisTurn = true;
}

export function onToolCall(s: SessionState, input: Record<string, unknown>): void {
	const path = input.path ?? input.file_path;
	if (typeof path === "string" && path.length > 0) s.pathsTouched.add(path.replace(/^\.\//, ""));
}

export function onTurnEnd(s: SessionState): void {
	s.turnIndex += 1;
	s.turnsSinceSwitch += 1;
	s.turnsWithoutProgress = s.workStartedTurn === null || s.progressThisTurn ? 0 : s.turnsWithoutProgress + 1;
	s.greenTurnsInARow = s.progressThisTurn && !s.failureThisTurn ? s.greenTurnsInARow + 1 : 0;
	s.progressThisTurn = false;
	s.failureThisTurn = false;
}
