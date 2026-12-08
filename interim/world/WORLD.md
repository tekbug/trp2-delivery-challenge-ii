# The Copperline agent platform (world `software/copperline-agents` 1.1.0, a world v2 in the software domain)

This is the world as the people who run it would describe it. The machine-readable world is `world.yaml`; this page carries the same facts in prose, with where each provider or Pi behaviour comes from (documentation, or our own observation in `interim/observations/`).

**Copperline** is a payments company in Toronto with about 220 engineers. Every engineer runs
**Pi 1.8.0**, a coding agent, inside a dev container. Since the autumn, every LLM call a Pi session
makes goes through **copperline-router**, a Pi extension that picks the model and the reasoning
effort for each call and for each sub-task. The VP of Engineering asked for a router they can read,
switch off, and audit, because the agent bill doubled when every session ran on the frontier model.

## How a call flows

1. An engineer works in a **Pi session** (teams: payments, auth, ledger, platform). The session's
   model is `router/auto` unless the engineer pins one with `/model` or turns routing off with
   `/route off`.
2. Before every LLM request the **router** builds features from the session (prefix size, cache
   warm or cold, paths touched, failed commands, failing tests), asks its **engine** for a tier and
   an effort, then applies the **policy** (`policy.yaml`). The policy decides; the engine only
   suggests.
3. The **floors** come after the engine: a call that touches `payments/**` or `auth/**` runs on
   tier 3 (Opus 5.5) whatever the engine said. A model an engineer pinned is their own decision and
   is logged, not overridden.
4. Before a switch, the router **prices it**: staying (a warm cache read) against switching (a cold
   prefix, and a cache write on the new model). It switches only when the switch pays back within
   the next few calls. Prices and cache multipliers come from the **model catalogue**, refreshed by
   the router's hourly `price-sync` job.
5. The call leaves through the **LLM gateway**, which holds the provider keys (Pi containers hold
   none) and reports each response's usage.
6. The router writes one **decision record** per call (JSONL, `trace-store`) and prints a
   **receipt** at the end of each task: model mix, cost, cache hit rate, and an estimate of what
   staying on Opus would have cost.

## The model pool

| Tier | Model | Provider | Price per M tokens (in / out) | Prompt cache | Where this comes from |
|---|---|---|---|---|---|
| 3 frontier | Opus 5.5 | Anthropic | $4 / $20 | read 0.05×, write 1.25× (5-min lifetime, refreshed on each hit); 1-hour lifetime at 2× | price sheet (documentation) |
| 2 standard | Sonnet 5.5 | Anthropic | $2 / $10 | read 0.05×, write 1.25× | price sheet (documentation) |
| 1 economy | Haiku 5.5 | Anthropic | $0.10 / $0.50 | read 0.1×, write 1.25× | price sheet (documentation) |
| 0 local | Flint 1.1 (39.8B MoE, 2.5B active) | Docker Model Runner on the build hosts | $0, priced in seconds | prefix KV cache: a warm 8.4k-token prefix prefilled in 0.5 s against 4.6 s cold | own observation (probe model; Flint pending) |

Usage is reported two ways. Anthropic's `input_tokens` **excludes** cache reads, which come
separately as `cache_read_input_tokens` (documentation). The local runner reports the OpenAI way:
`prompt_tokens` **includes** the cached part, given in `prompt_tokens_details.cached_tokens` (own
observation). The usage adapter turns both into one `llm.usage` shape.

FinOps' **agent budget meter** reads `llm.usage` too. It prices each event (cached input at
0.05× the input price, output at 5×) and alerts when the day's agent spend passes the budget,
$2,500. It reads cached input from the `cached_tokens` field of the normalised event.

## Pi behaviour the router relies on

- A model change made during a run (`pi.setModel`) applies at the **next LLM call**, not the next
  prompt; the new model gets the earlier turns **without their reasoning** (own observation).
- Switching models loses the prompt cache (Pi documentation, virtual models).
- A session **compacts** itself when its context passes the window minus a reserve (Pi
  documentation). The summary is an LLM call of its own, and after it the cache holds only the
  system prompt (own observation).

## Who owns what, and who is paged

| Part | Owner | Paged when it breaks |
|---|---|---|
| Pi images, copperline-router, `policy.yaml` | Developer Productivity (DevProd) | agent-platform on-call (DevProd rotation) |
| Policy floors (`FLOOR-PAYMENTS`, `FLOOR-AUTH`) | DevProd; changes need Payments and Security review | agent-platform on-call |
| LLM gateway, usage adapter, model catalogue | Platform Infrastructure | infra on-call |
| Cost reconciler, FinOps ledger, spend tile, agent budget meter | FinOps | nobody: business hours, #finops |
| `llm.usage` topic, usage lake, usage table | Data Platform | data on-call |
| CI for agent-authored pull requests | Build and Release | build on-call |

## Where to look

- **Decision records:** `decision-traces` (live JSONL stream per call), archived to `trace-store` (one JSONL file per session); `/route explain` in Pi.
- **Receipts:** printed at the end of each task, also kept in `trace-store`.
- **Routing stats & audit:** `routing-stats` (24h rolling call counts by tier, team and source directly from `llm-calls` and providers); `routing-audit` (audit trail of floor-gate changes and manual `/model` pins).
- **Cost:** the spend tile (hourly, from the usage lake); the FinOps ledger (per team, per call);
  the agent budget meter (today's spend against the budget, and its alerts); the providers' own
  usage exports.
- **CI:** the build page of each pull request; agent-authored ones are labelled.
- **Runbooks and the policy in plain English:** the platform knowledge base.
