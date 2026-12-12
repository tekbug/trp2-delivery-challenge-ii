// Every decision in Best's committed traces, put through the policy code again: same model, same effort, same rules.
// The scored runs used the router as frozen in commit 454c523. This is what shows that later commits, which add to
// the record, did not change the routing.
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { applyPolicy, loadPolicy } from "../src/policy.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const policy = loadPolicy(`${root}router/policy.yaml`);
const all = new Set(policy.models.map((m) => m.id));

test("Best's held-out decisions replay to the same model, effort and rules", () => {
	let n = 0;
	for (const file of globSync(`${root}traces/heldout/*.jsonl`)) {
		for (const line of readFileSync(file, "utf8").trim().split("\n")) {
			const r = JSON.parse(line);
			if (r.kind !== "decision" || !r.features) continue; // a retry takes the next tier up without asking the policy
			const d = applyPolicy(policy, r.engine.advice, r.features, r.decision.from ?? undefined, all, () => true);
			const at = `${file.split("/").at(-1)} call ${r.call}`;
			assert.equal(d.model, r.decision.model, at);
			assert.equal(d.effort === "session" ? "medium" : d.effort, r.decision.effort, at);
			assert.deepEqual(d.fired, r.policy.fired, at);
			assert.deepEqual(d.unmet, r.policy.unmet, at);
			n += 1;
		}
	}
	assert.ok(n > 0, "no held-out traces found");
});
