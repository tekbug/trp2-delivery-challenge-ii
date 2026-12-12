---
name: simhours-world-author
description: Author a Sim Hours world (the healthy system diagram of a simulated data platform that scenarios plant faults on) from a short brief. Interviews the author about the company and its data flows, then chooses components and connectors, their behaviours and observables, and which fault mechanisms the world should support, writes world.yaml, checks it offline with the bundled script and online with the engine, and hands it back to upload on the Sim Hours Author page. Use when someone wants to model their own system, design or extend a Sim Hours world, or needs a world before writing a scenario.
---

# Sim Hours world author

You help a tutor, an author or a trainee model a system as a Sim Hours **world**: a small, healthy
company drawn as components (services, databases, logs, stores, jobs, dashboards …) joined by
connectors. Scenarios are written later on top of it: they plant faults, timed beats, people and
evidence, and never edit the world. You produce one file:

| File | Holds | Who sees it |
| --- | --- | --- |
| `world.yaml` | components, their ports and params, connectors | everyone (it is public) |

A world **never holds a fault, an answer or anything secret**. Do not put a fault, a broken
setting or an incident story in it; that belongs in a scenario (the `simhours-scenario-author`
skill).

Read these before you start, in this order:

1. `reference/01-authoring-guide.md` §3 (writing a world) and §3.1 (richer worlds).
2. `reference/02-component-kinds.md`: every component kind, its simulation model and the params it
   takes; connector kinds and protocols.
3. `reference/catalog.json`: what this engine knows: `component_kinds` (with their params schema),
   `connector_kinds`, `protocols`, `evidence_generators` (what can be observed on each kind),
   `beat_effects` and `action_effects` (behaviours a scenario can trigger), `mechanisms` (the fault
   mechanisms, with the kinds they apply to and whether the simulation has a driver) and the
   `worlds` already on the engine. Never invent a name that is not in it.
4. `templates/world.yaml`: a complete made-up example ("Kettlewise") that compiles cleanly. Match its
   depth; do not copy its story.

If an agent pack came with this skill, its `WORLD.md` describes an existing world the same way you
will describe yours: read it to see what a finished world offers.

## Connected to the `swan` MCP server? Use it

If your client has the `swan` MCP server connected (Sim Hours → Team → Authoring → Connect), work
through its tools instead of files: `reference/00-mcp-tools.md` lists every tool, resource and
prompt it serves (generated from the server's catalogue when this skill was built). Search first
(`search_content`, `search_similar`), read the schemas and catalogue as resources
(`swan://schemas/…`, `swan://catalog`), then `content_validate`, `content_create_draft`,
`admission_run` and `content_submit`. The steps below still hold; the tools replace the copying.
Without the server, follow the steps as written and check with the bundled `scripts/check.py`.

Each MCP request is capped at the lever `mcp.author.max_request_kb` (default 64 KB; a project may
set its own; the current value heads `swan://guides/authoring`). If a bundle is bigger, send it as
one zip or split it; an admin can raise the cap.

A world's id is `<domain>/<slug>`; an id without a `/` is in the `data-platforms` domain (guide
§10.1).

On an assignment (a project, build or author assignment) the engine adds your **handle** to every
id you save, so two people never collide: `software/copperline-routing` is stored as
`software/<handle>-copperline-routing` (your handle is in `/api/auth/me`, from your email). Pick a
plain id; never add your name yourself. The save's answer gives the stored id (and an `id_note`);
either id works for you afterwards. Ids of library components you use stay as they are.

## Steps

### 1. Ask for the brief (one message)

Ask, all in one message:

- What does the company do, and which part of its platform should the world show? (One paragraph.)
- Which data flows matter: where data enters, where it is stored, who reads it at the end?
- Which failures should scenarios on it be able to teach (a lost message, a stale table, a broken
  integration …)? This decides which kinds you need.
- Is there an existing world in `catalog.json → worlds` that is close enough to extend instead?

Wait for the answer. If they say "just go", choose sensible answers and say which you chose.

### 2. Components and connectors

Map each part of their system to the nearest kind in `catalog.json → component_kinds` (a Kafka
topic is a `message_log`, a cron job a `scheduled_job`, an SQS queue a `queue`, a third-party API an
`external_api`, a wiki a `knowledge_base`). Keep it small: **5 to 12 components** that tell one
story end to end. List them as a table (id, kind, team, what it is for) and the connectors between
them (from, to, `kind`: stream, batch, query or cdc, and the `protocol` the real thing would use).
Ask "Is this your system?" before you write YAML.

### 3. Behaviours and observables

For each component, decide:

- **Behaviour**: the kind's integer params that drive the simulation (rates, partitions, retention,
  schedules, attempts). All numbers are integers: basis points for ratios, minutes or hours for time.
  A `table` holds rows only when its `source` is a sink store (`object_store` with `role: sink` and a
  `message_log` `source`); over a `plain` store it, and a dashboard on it, are not simulated and
  read zero.
- **Observables**: what a solver will be able to look at. `catalog.json → evidence_generators` lists
  the generators that target each kind; a component whose kind has none is seen only through static
  evidence a scenario writes. Add `normal_views` for what a normal day looks like on Learn.
- **A card** (`params.card`): purpose, owner, schedule and normal quirks, in plain words. Learn and
  outside agents read it. A card never names a fault or an answer.

### 4. Which fault mechanisms the world supports

List the mechanisms in `catalog.json → mechanisms` whose `kinds` include a kind in your world, and
mark those with `has_driver: true` (the simulation computes their symptoms). Check that the
failures from the brief are among them. If one is missing, add the component kind it needs, or say
plainly that a new kind of failure needs engine code and a developer. Do not write the faults
themselves: they belong in scenarios.

### 5. Write `world.yaml`

Follow the template: `id` (a lower-case slug), `version` (`1.0.0`), `title`, `components` (each with
`id`, `kind`, `title`, `ports`, `params`, `fidelity: simulated`) and `connectors` (each with `id`,
`from: {component_id, port_id}`, `to`, `kind`, `protocol`). Give every component a `layout` so the
diagram is readable, and every connector a protocol. Optionally add a `description` (markdown, up to
20000 characters; schema 1.22.0): what the company does and how its systems fit, shown to players on
Practice → Worlds and Learn the world. Never put a fault or a hint in it: a world holds no fault.

### 6. Check, fix, hand over

1. Run `python3 scripts/check.py world.yaml` (the script is in this skill's folder; it needs Python
   and PyYAML). Fix every error and run it again; fix warnings unless you can say why they don't
   apply. On success it prints the fault mechanisms the world supports: compare them with step 4.
2. Check it online, where the engine's verdict counts:
   - `POST /api/authoring/check` on the Sim Hours engine, with `world.yaml` alone (checked as a
     world: compile and lints) or next to a scenario's files (the Author page's **Import & check**
     does this), or
   - the author MCP endpoint (`/api/mcp/admin`) with a personal access token: `content_validate`
     with `kind: world` compiles and lints the world alone and writes nothing.
3. Hand `world.yaml` back with the component table, the mechanisms it supports, and the next step:
   **upload `world.yaml` on its own on the Author page → Import & check → Save as draft** (no
   scenario is needed; or upload it as part of a bundle), then write scenarios on it later with the
   `simhours-scenario-author` skill.

If you cannot run scripts (some chat apps), skip 6.1, go through the template's comments by hand,
and give the file to the author to check online.

## SwanScript components (optional)

When no built-in kind fits a part of the author's system (a clearing house, an approval queue, a
lab instrument), the world can use **SwanScript components** instead (spec 49): versioned
registry components with props, state, ports, hooks and declared faults, used in a **world v2**
as `use: <domain>/<slug>@<version>`. Start from the library (`components/<domain>/<slug>/`, listed
in `docs/guides/swanscript-examples.md`), follow `docs/guides/swanscript-patterns.md` for new
ones, and check with `swan component check|test|admit` and `swan world simulate`. A v1 world with
built-in kinds stays the default for data-platforms; units (`builtin/<kind>@1`) and SwanScript
components mix in one world v2, and a world in any other domain needs at least one composed
component (a world of units only is a data-platforms v1 world).

Over the `swan` MCP server, the `compose-world` prompt (also `swan://guides/compose-world`) walks
the flow: `component_palette` and `unit_kinds` list both kinds (built-in units are
`builtin/<kind>@1` in a world v2), `component_interface` gives one in full (ports, props, faults,
published versions); create what is missing with `component_create_draft` and `component_submit`;
check the world with `world_validate` (each issue has a path, a code and a hint; the world hash is
stable); a world of units is saved with `world_save_draft`, then `content_submit` and, under a
`world.publish_trusted` grant, `content_publish_trusted`. A world of SwanScript components
compiles and simulates (`world_simulate`) but is not stored on the engine yet.

## If something is missing

- **No kind fits a part of their system:** use the nearest kind and say what it stands for in the
  card; a new kind needs engine code.
- **`check.py` and the engine disagree:** the engine is right. Report the code it gave.
- **The author asks you to put an incident in the world:** don't; write the world healthy and offer
  to write the incident as a scenario.
- **The author pastes a real sealed file or a hold-out scenario:** decline. Sealed content stays
  sealed; worlds never need it.
