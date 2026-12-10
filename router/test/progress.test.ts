// Progress signals: shell edits, and the no-progress counter that waits for real work.
// Commands marked "smoke run" are taken from the Harbor smoke run (eval/smoke/harbor/), shortened.
import assert from "node:assert/strict";
import { test } from "node:test";
import { shellWrites } from "../src/shell.ts";
import { newState, onToolResult, onTurnEnd, type SessionState } from "../src/state.ts";

const edits = (command: string) => shellWrites(command);

test("shell writes: project edits through bash are found, with their paths where named", () => {
	// smoke run, call 29: a Python heredoc that rewrites faker/cli.py
	const heredoc = `cd /testbed && python - <<'EOF'\nimport re\np='faker/cli.py'\ns=open(p).read()\ns=s.replace('a','b')\nopen(p,'w').write(s)\nEOF`;
	assert.deepEqual(edits(heredoc), { edits: true, paths: ["faker/cli.py"] });
	// smoke run, call 32: a redirect into the repo's tests
	assert.deepEqual(edits("cd /tmp/fakerup && git show c48adb7a:tests/t.py > /testbed/tests/t.py && cat /testbed/tests/t.py"), {
		edits: true,
		paths: ["/testbed/tests/t.py"],
	});
	assert.deepEqual(edits("cd /repo && sed -i 's/old/new/' src/payments/refund.py"), { edits: true, paths: ["src/payments/refund.py"] });
	assert.deepEqual(edits("cat > src/app.py <<EOF\nx = 1 > 0\nEOF"), { edits: true, paths: ["src/app.py"] });
	assert.deepEqual(edits("echo done | tee -a CHANGELOG.md"), { edits: true, paths: ["CHANGELOG.md"] });
	assert.deepEqual(edits("cd /repo && git apply fix.patch"), { edits: true, paths: [] });
	assert.deepEqual(edits(`python -c "open('setup.cfg','w').write('x')"`), { edits: true, paths: ["setup.cfg"] });
});

test("shell writes: reading, running and scratch files are not edits", () => {
	for (const command of [
		"cat /testbed/faker/cli.py",
		"cd /testbed && grep -n \"-i\" docs/*.rst 2>/dev/null | head -20",
		"cd /testbed && python -m pytest tests/ -q 2>&1 | tail -8",
		// smoke run, call 13: a heredoc that writes, but only under /tmp
		`cd /tmp/fw && python - <<'EOF'\nfor v in ['40.2.0']:\n    open(f'/tmp/fw/cli_{v}.py','w').write(s)\nEOF`,
		// smoke run, call 15: awk into a scratch file
		"cd /tmp/fw && awk '/^def x/,/^def y/' /testbed/faker/cli.py > /tmp/testbed_exec.py",
		// smoke run, call 40: a throwaway package for reproducing the bug
		"mkdir -p /tmp/pkgs/p && cat > /tmp/pkgs/p/__init__.py <<'EOF'\nclass P: pass\nEOF\ncd /testbed && python -c \"print(1)\"",
		// smoke run, call 77: a heredoc that runs code and writes nothing
		`cd /testbed && python - <<'EOF'\nfrom faker.cli import Command\nif len(x) > 2: print(x >= 3)\nEOF`,
		"pytest -q 2>&1 | tee /tmp/test.log",
		"echo hi > /dev/null; ls >&2",
	]) {
		assert.equal(edits(command).edits, false, command);
	}
});

const bash = (s: SessionState, command: string, ok = true, text = "") => onToolResult(s, "bash", { command }, !ok, text);

test("no-progress counter waits for the first edit or test run", () => {
	const s = newState("explore");
	for (let turn = 0; turn < 8; turn++) {
		bash(s, `cat src/module_${turn}.py`); // reading the code
		onTurnEnd(s);
	}
	assert.equal(s.workStartedTurn, null);
	assert.equal(s.turnsWithoutProgress, 0, "exploration is not a lack of progress");

	bash(s, "python -m pytest tests/test_x.py", false, "1 failed"); // first test run: work has started
	onTurnEnd(s);
	assert.equal(s.workStartedTurn, 8);
	assert.equal(s.turnsWithoutProgress, 1);
	for (let turn = 0; turn < 4; turn++) {
		bash(s, "grep -rn foo src/");
		onTurnEnd(s);
	}
	assert.equal(s.turnsWithoutProgress, 5, "from here the counter runs as before");
});

test("a bash edit starts the work, counts as progress, and reaches the floors", () => {
	const s = newState("bash-edit");
	bash(s, "cat services/ledger/payments/refund.py");
	onTurnEnd(s);
	bash(s, "cd /repo && sed -i 's/round(/floor(/' services/ledger/payments/refund.py");
	onTurnEnd(s);
	assert.equal(s.workStartedTurn, 1);
	assert.equal(s.turnsWithoutProgress, 0);
	assert.equal(s.greenTurnsInARow, 1);
	assert.ok(s.pathsTouched.has("services/ledger/payments/refund.py"));
});

test("a failed bash edit starts the work but is not progress", () => {
	const s = newState("bash-edit-failed");
	bash(s, "sed -i 's/a/b/' src/missing.py", false, "sed: can't read src/missing.py: No such file");
	onTurnEnd(s);
	assert.equal(s.workStartedTurn, 0);
	assert.equal(s.turnsWithoutProgress, 1);
});

test("edit regions follow Pi 1.8's edits[] shape", () => {
	const s = newState("regions");
	const edit = (oldText: string) => onToolResult(s, "edit", { path: "src/a.py", edits: [{ oldText, newText: "x" }] }, false, "");
	edit("def one():");
	edit("def two():");
	edit("def three():");
	assert.equal(s.maxSameRegionEdits, 1, "three different places in one file are not one region");
	edit("def one():");
	assert.equal(s.maxSameRegionEdits, 2);
});
