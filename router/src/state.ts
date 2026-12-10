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
	/** Growth of the prompt between the last two calls (new tokens per call). */
	lastDeltaTokens: number;
	lastOutputTokens: number;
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
	greenTurnsInARow: number;
	maxSameRegionEdits: number;
	editRegions: Map<string, number>;
	pathsTouched: Set<string>;
	progressThisTurn: boolean;
	failureThisTurn: boolean;
	routingOff: boolean;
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
		lastDeltaTokens: 0,
		lastOutputTokens: 0,
		switches: 0,
		turnsSinceSwitch: 0,
		failedCommandsInARow: 0,
		failingTestRunsInARow: 0,
		turnsWithoutProgress: 0,
		workStartedTurn: null,
		greenTurnsInARow: 0,
		maxSameRegionEdits: 0,
		editRegions: new Map(),
		pathsTouched: new Set(),
		progressThisTurn: false,
		failureThisTurn: false,
		routingOff: false,
		perModel: new Map(),
		totals: emptyTotals(),
	};
}

const TEST_COMMAND = /\b(pytest|py\.test|tox|nox|unittest|npm (run )?test|yarn test|pnpm test|jest|vitest|mocha|go test|cargo test|mvn test|gradle test|make test|rspec|phpunit)\b/;

/** Record one finished tool call. Cheap: a few comparisons and one map update. */
export function onToolResult(s: SessionState, toolName: string, input: Record<string, unknown>, isError: boolean, text: string): void {
	const startWork = () => {
		if (s.workStartedTurn === null) s.workStartedTurn = s.turnIndex;
	};
	if (toolName === "bash") {
		const command = String(input.command ?? "");
		const failed = isError || /exit code[: ]+[1-9]/i.test(text);
		s.failedCommandsInARow = failed ? s.failedCommandsInARow + 1 : 0;
		// Edits made through bash count like the edit tool's: they start the work, they are progress
		// when the command succeeded, and their paths reach the floors whether or not it did.
		const writes = shellWrites(command);
		for (const p of writes.paths) s.pathsTouched.add(p);
		if (writes.edits) {
			startWork();
			if (!failed) s.progressThisTurn = true;
		}
		if (TEST_COMMAND.test(command)) {
			startWork();
			if (failed) s.failingTestRunsInARow += 1;
			else {
				s.failingTestRunsInARow = 0;
				s.progressThisTurn = true;
			}
		}
		if (failed) s.failureThisTurn = true;
		return;
	}
	if ((toolName === "edit" || toolName === "write") && !isError) {
		startWork();
		s.progressThisTurn = true;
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
