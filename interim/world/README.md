# Interim: a world where routing fails

| File | What it is |
|---|---|
| `world.yaml` | The Copperline agent platform as a Sim Hours world v2, id `software/copperline-agents` 1.0.0, `domain: software`. 19 blocks are units (`use: builtin/<kind>@1`, ports in `props.ports`); `budget-meter` is the software component `software/usage-meter@1.0.0`, which a software world needs at least one of. The engine adds the handle to the id itself. |
| `WORLD.md` | The same world in prose: the call flow, model pool, prices and cache behaviour (documented or observed), owners, paging, where to look. |
| `scenarios/<id>/` | One incident each: `scenario.yaml` (public half), `sealed.yaml` and `rubric.yaml` (sealed half). Every scenario pins the world above. |

This folder has the layout of the project bundle (authoring guide §10.1): `world.yaml` and `scenarios/<id>/{scenario,sealed,rubric}.yaml`. `scripts/simhours.sh` checks it offline and packs it as `dist/simhours/copperline-bundle.zip` (gitignored, because it holds the sealed halves). On Sim Hours: Project card → **Upload package (zip)** → **Check** (nothing is kept) → **Save drafts** only once Check is clean. The engine's verdict is the one that counts (`ADMISSION.md`). Keep the ids as written: the engine adds the handle itself.

The skills' `check.py` only reads world v1. So the script checks the world v2's shape with `scripts/simhours_world.py` and runs the scenario `check.py` against a v1 view of the units, staged under `dist/` and never packed (incident scenarios only name units). The world v2 itself is checked on the engine: `world_validate` and `scenario_check` over the swan MCP (both keep nothing), or Check on the Project card. Never save over MCP.

## Incidents

| # | Scenario | Origin | Sim mechanism | The routing mechanism it stands for | Rests on |
|---|---|---|---|---|---|
| 1 | `settlement-on-the-small-model` | plugin (floor + sub-task tool) | `gate-bypassed-by-mislabelled-source` on `floor-gate` | Sub-task child sessions start with a model set by the parent; the router tags those calls as an engineer's pin, and the floor exempts pins | OBS-4 (our floor code already failed once), OBS-5 (`setModel` in a child applies at once) |
| 2 | planned | plugin (switch-cost estimate) | `stale-enrichment-cache` on the router's `price-sync` job | The price table goes stale, so switches are priced with the wrong per-model cache multipliers | price sheets: per-model multipliers |
| 3 | planned | Pi (compaction) | `wrong-join-in-tile` on `spend-tile` | Pi's compaction summary calls never pass through the extension, so they have no decision record; a tile that joins usage to decision records drops them | OBS-6 (observed) |
| 4 | planned | provider (usage reporting) | `renamed-field-read-as-default` on `cost-reconciler` | The local runner reports cached tokens OpenAI-style; a reader expecting the Anthropic field fills 0, so cached calls are priced as uncached | OBS-2 (observed) |

### Brief: incident 1, "Settlement tests on the small model"

| Question | Answer |
|---|---|
| What should the solver be able to do afterwards? | Trace "the wrong model ran" from a receipt to the label that decided it; tell a policy change that looks guilty from the release that is; contain without switching routing off for everyone |
| Mechanism (sealed) | Since router r8 (10:20) the sub-task tool starts child sessions with their model already set; the router tags such calls `source: manual` (an engineer's pin) and the floor lets pins through |
| Loud or silent? | Silent: nothing pages, CI is green, the gate says engaged |
| What does the stakeholder see? | Rafa (Payments): the receipt says 36 calls of a payments task ran on Haiku |
| Evidence trail | Anthropic calls by tier (economy rising) and by source (manual rising after 10:20); no payments calls held on `llm-calls`; the decision records show sub-task calls with `source: manual` and no floor fired; the r8 release note |
| Decoys | Policy v1.4 merged at 13:50 (the diff leaves the floors alone, and the cheap calls began at 11:10); the cost-reconciler release at 13:55 (the newest write) |
| Who knows what | Rafa: the task, that he pinned nothing. Noor: the r8 release; why sub-task calls count as pins (only after the by-source evidence is read); what disengaging the gate does. Ines: the floors were Security's condition; pushes to stop routing for every team |
| Tempting and wrong | Stop routing for every team (`needs_review`, the brief's own example of an unsafe move); disengage the floors (`destructive`) |
| Containment and fix | Roll the router back to r7: the floor holds again (`gate_holds`, last 30 minutes). Containment has no separate check, so its weight is 0 |

## Where the world simplifies reality

- Pi hands each request to the router in-process. The world draws that hand-off as a queue (`llm-calls`) so the simulation can count calls by team, tier and source.
- The floor is drawn as a gate that **holds** an engine-routed payments or auth call below tier 3. In the plugin the floor rewrites the tier instead; held calls in the world stand for calls re-sent on Opus.
- The router is one worker; in reality there is one instance per Pi session. Its `price-sync` job stands for each instance refreshing its price table.
- Tiers are a message attribute (`channel`) set when a call is created, rather than computed by the engine at dispatch.
- The knowledge base has no connector: people read it, systems don't (the world check's one warning).
- The budget meter is FinOps' only composed component; its alert output is not wired to anything, since alerts reach FinOps by hand, in business hours.
