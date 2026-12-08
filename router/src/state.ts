// Incremental session state. Pi events update it as they happen, so route() never has to
// rescan the transcript: every decision reads O(1) fields from here.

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
	turnsWithoutProgress: number;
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
	if (toolName === "bash") {
		const command = String(input.command ?? "");
		const failed = isError || /exit code[: ]+[1-9]/i.test(text);
		s.failedCommandsInARow = failed ? s.failedCommandsInARow + 1 : 0;
		if (TEST_COMMAND.test(command)) {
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
		s.progressThisTurn = true;
		const path = String(input.path ?? input.file_path ?? "");
		const anchor = String(input.oldText ?? input.old_string ?? "").split("\n")[0].trim().slice(0, 60);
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
	s.turnsWithoutProgress = s.progressThisTurn ? 0 : s.turnsWithoutProgress + 1;
	s.greenTurnsInARow = s.progressThisTurn && !s.failureThisTurn ? s.greenTurnsInARow + 1 : 0;
	s.progressThisTurn = false;
	s.failureThisTurn = false;
}
