# Paper notes: what we take from outside work on context switching

Both papers are in `docs/`, which is gitignored, so they are cited here by link. **Neither paper studies
switching between models, prompt caches, prices or coding agents.** We use their ideas by analogy and
never as evidence for a claim about our router. `CLAIMS.md` cites neither.

| Paper | What it is | How much weight to give it |
|---|---|---|
| §1. Ji et al., Entropy 2021 | Training a small GRU network to write multi-hop questions | Ideas only. Its "context switch" is a gate inside one decoder. |
| §2. Wang et al. (Google DeepMind), arXiv 2612.16519, 10 Dec 2026 | How 20 current LLMs, Sonnet 5.5 and Opus 5.5 among them, adapt within one conversation when the task changes under them | More useful: same models, same problem of old context. But it uses toy tasks (bandits, rock-paper-scissors), and it is a preprint, one day old. |

## 1. Multi-hop question generation with a "context switch" gate

**Paper:** Ji, Lyu, Cao and Cheng, *Multi-Hop Question Generation Using Hierarchical Encoding-Decoding
and Context Switch Mechanism*, Entropy 2021, 23, 1449, https://doi.org/10.3390/e23111449 (CC BY 4.0).
Read in full on Fri 11 Dec.

### What it is

The paper trains a GRU sequence-to-sequence model that writes multi-hop questions for HotpotQA. "Hop"
means that the answer needs facts from several passages. "Context switch" is a learned gate inside one
decoder. At each generated word, the gate gives a probability `p_switch` and compares it with a threshold
α = 0.5. Above α, the decoder keeps the previous step's context vector `c_{t-1}`; otherwise it uses the
new one `c_t`. Holding the old context keeps the words of one phrase consistent with each other.

How strong its own evidence is:
- Adding the gate to the Semantic-Graph baseline ("Semantic-Graph*") raised every automatic score in
  Table 1. Examples: METEOR 20.32 to 20.71, BLEU-4 5.56 to 6.05, ROUGE-L 25.74 to 26.06.
- Human scores went from 4.62 to 4.74 overall (Table 2, about 400 ratings per system, 7-point scale).
- But each system is a single run, with no variance and no significance test. The gains are small, and
  α was set by assumption ("equiprobable"), not tuned.

### Points we keep

| # | Paper's idea | Our version | Where it goes |
|---|---|---|---|
| K1 | **Default is to keep the current context.** It changes only when a gate clears a threshold. | Default is to stay on the current model. A switch needs a rule to fire, and the `HOLD-*` rules (no payback, mid tool sequence, minimum dwell, maximum switches) set the bar. | DESIGN.md, "why staying is the default". Already in `policy.yaml`. |
| K2 | **Hold context within a semantic unit.** Consecutive words of one phrase share a context, which reduces local drift. | The unit of work is the **working phase**: from the first edit or test run until tests pass. `FLOOR-WORK-PHASE` keeps one model (the strongest) through it, and `HOLD-MID-TOOL-SEQUENCE` stops a switch between a tool call and its follow-up. | DESIGN.md. Already in `policy.yaml`. |
| K3 | **Two kinds of drift.** Global drift: fluent output that answers the wrong question. Local drift: parts that are inconsistent with each other. | A **failure taxonomy** for FAILURES.md. *Global*: a plausible fix to the wrong target (faker-2309: `action="append"` still keeps Faker's default providers). *Local*: the steps after a switch contradict the plan made before it (a model that does not see the previous model's reasoning). The switch audit's disagreements are labelled the same way. | FAILURES.md; switch-audit write-up. |
| K4 | **Coarse to fine.** The document-level choice conditions the sentence-level one, and so on down to the word (eqs. 12–15). | **Level 2 conditions level 1.** A sub-task's written spec, and the tier and floors chosen for it, bound the per-call router inside that sub-task. Per-call routing may raise the tier, never go below what the sub-task set. | Sub-task routing build (requirement 4); DESIGN.md. |
| K5 | **An untuned threshold is a guess.** α = 0.5 was chosen because switching or not "should be equiprobable". | Our rule numbers (8 reading turns, 2 failing runs, 3 failed commands, 5 turns without progress, dwell 3, at most 4 switches) are guesses until tuning sets them. The policy header already says so. | KNOWN_GAPS.md, until tuning settles each number. |
| K6 | **Proxy metrics disagree.** BLEU, ROUGE and METEOR ranked the systems differently, so the authors added human ratings by dimension, with N for each system. | The verifier's pass or fail is ground truth for a task. For single steps, our cheap "same / different" comparison is only a proxy: the Opus judge's verdict is the measure. Every group in RESULTS and in the audit reports its N, and pass rates carry a Wilson interval. | RESULTS.md, CLAIMS.md, switch audit. Mostly done already in the scripts. |

### Points we drop

- The GRU encoder-decoder, dependency-parse injection, GloVe embeddings and training setup. We do not
  train models.
- BLEU, ROUGE and METEOR. Our outcome is a test suite.
- Question-type analysis (what, which, who…). Our analogue is grouping by phase and by model, which the
  scripts already do.

## 2. In-context continual learning under change (Google DeepMind)

**Paper:** Wang, Ni, Sun, Cook, Grefenstette and Klissarov, *Dissecting In-Context Continual Learning
Under Passive and Active Non-Stationarity*, arXiv 2612.16519v1, 10 Dec 2026. Read in full (main text,
and the appendix on models and settings) on Fri 11 Dec.

### What it is

The paper tests 20 LLMs on three games played over 500 rounds in one conversation, with no tools:
- **Two passive games:** a four-armed bandit and rock-paper-scissors against a fixed mix of moves. In
  both, the hidden rules change 14 times without warning.
- **One active game:** rock-paper-scissors against an opponent that counters the model's most frequent
  move, so the model's own play changes the game.

Claude models ran with adaptive thinking at `high`.

To find where each model loses, it compares four versions of every game, and each differs from the
next in **one thing only**:

| Version | What the model gets | The gap to the next version measures |
|---|---|---|
| Self (S) | Its own history, and must notice changes itself | detecting and reacting to a change |
| Oracle (O) | The same history, but told when each change happened | carrying old, now-wrong history (**negative transfer**) |
| Fresh (F) | A new conversation at each change, without the old history | learning within one stretch, compared with an optimal player |
| Bayes (B★) | An optimal player | (reference) |

The findings that bear on us:
- **Old context hurts.** 19 of 20 models do worse with the old history than with a fresh start,
  **even when told the rules changed**. Every frontier model pays a floor of 5.6 to 9.1 regret per game
  for it. The authors' first recommendation is explicit context management, which they call "more
  urgent than longer context windows".
- **Missing a change costs far more than a false alarm.** Mid-tier models often miss a change, yet
  react well once told about it.
- **More thinking did not help, but thinking at the right moment did.** Four frontier models reached
  nearly the same regret while their output varied 200× (20 to 3,895 tokens a round). The models that
  adapted well used a short burst of extra tokens right after each change, then settled back. The token
  logs cover 9 models; no Claude model is among them.
- **What a model says diverges from what it does.** Models named formal methods on under 8% of turns.
  The winners in the active game stated the true rule on under 2% of turns, but played it anyway.
- **Rankings reorder when the setting changes.** Sonnet 5.5 sits mid-pack on the passive games. On the
  active game it falls below a one-line heuristic (0.41 against 0.50) by repeating moves that had just
  won.

### Points we keep

| # | Paper's finding | Our version | Where it goes |
|---|---|---|---|
| D1 | **Spend reasoning at the change, not everywhere.** | Thinking stays at the default (`medium`, E0) and goes up only when a step-up rule fires on the strongest model (`UP-EFFORT`). It returns once no rule fires (`DOWN-EFFORT`). That is the paper's burst-then-settle pattern, built into the rules. **New measurement:** from Best's traces, Sonnet's output tokens on the calls after a rule fires, against its other calls. | DESIGN.md (effort); RESULTS.md (the measurement). Backs E0, by analogy only, since no Claude model was in the token logs. |
| D2 | **The model is a poor detector of change, and a missed change costs more than a false alarm.** | The router detects change itself, from what the agent does (edits, test runs, exit codes), and never asks the model. Its thresholds are **asymmetric**: step up fast (2 failing test runs, 3 failed commands) and step down slowly (3 good turns in a row and a cold cache). When tuning sets the numbers, a tie goes to stepping up sooner. | DESIGN.md; tuning notes in EXPERIMENTS.md. |
| D3 | **Old context hurts even when the model is told it is stale. A fresh start with only what matters avoids that.** | **Level-2 routing gets the paper's Fresh condition.** A sub-task's child starts a new conversation from its written spec, plus the files it names. It does not get the parent's history. Per-call switches (level 1) keep the full history on purpose, to keep the cache, and **we do not claim that history is free**. To do: POLICY.md's "What a switch loses" section adds stale context as a cost, alongside the lost thinking blocks. | Sub-task build (requirement 4); DESIGN.md; KNOWN_GAPS.md. |
| D4 | **Split a gap into parts by changing one thing at a time.** | Split Best's gap to A into two parts. **Routing cost:** cheap-model steps that the switch audit judged worse than Sonnet's. **Handover cost:** Sonnet's steps right after a switch up, against its steps in a run without a switch. Both come from data we already collect: the audit's verdicts, and each record's `decision.from` and `switch` fields. | RESULTS.md, "Where Best did worse than A"; FAILURES.md. |
| D5 | **Judge by actions, not by what the model says.** | Already how the router works: it reads tool calls and results, never the model's prose or the task text (`injection.test.ts`). The interview answers and FAILURES.md explain decisions from the trace records, not from what the model wrote. | DESIGN.md; interview drill. |
| D6 | **Rankings do not carry over between settings.** | We choose and rank models from our own tuning runs, not from benchmarks, and our claims stay within the held-out tasks. Sonnet 5.5's spot mid-pack, behind Opus 5.5, fits choosing it on price and saying so. | CLAIMS.md (scope); DESIGN.md (why Sonnet). |

### Points we drop

- The bandit and rock-paper-scissors specifics, the classical baselines (Gittins, BOCPD, UCB, fictitious
  play), and opponent modelling.
- Plasticity loss over 15 shifts. Our tasks run for 5 to about 80 calls in one stretch of work, not
  many independent stretches.
- "Restart the conversation at every model switch." It works in the paper because each stretch there is
  independent of the last. In a coding task, the files read and the commands run stay relevant, and a
  restart would throw away the cache. We use the fresh start only at a sub-task boundary (D3).
- Any reading of the paper as evidence about coding agents. The authors expect their failures to be
  worse with long contexts and noisy tool output, but that is their guess, not something they measured.

## Status: what is built (Fri 11 Dec, night; policy v0.5.0)

| Point | Done | Where | Still to do |
|---|---|---|---|
| K1, K2 | yes | `policy.yaml` holds and floors; POLICY.md "The idea" | DESIGN.md |
| K3 | no | | FAILURES.md taxonomy: global (wrong target) vs local (contradicts the plan after a switch) |
| K4, D3 | yes | Level 2 (`SUBTASK-EARLY-STOP`, `router/src/subtask.ts`): the child starts fresh from a written spec, never the parent's history; its model is chosen by the policy before the task text is read | Measure on Saturday's pool whether a fresh start helps after real work |
| K5 | partly | policy header says the numbers are guesses | KNOWN_GAPS.md, until tuning settles each number |
| K6 | yes | Wilson intervals and N per group in `make_results.py`; Opus judge in the audit | |
| D1 | yes | `UP-EFFORT` / `DOWN-EFFORT`; `make_results.py` "Thinking at the moment of trouble" | DESIGN.md |
| D2 | yes | Every hold is one-way, never blocking a move up (`policy.ts`; `anti_patterns.test.ts`); `UP-EARLY-STOP`; `RETRY-UP-TIER`; all failed tool calls count | Tuning: break ties toward stepping up sooner |
| D4 | yes | `make_results.py` "Best's calls, split by where they can lose to A" | Audit verdicts per Best run (`runs/<split>/<task>/best/audit/judgments.jsonl`) once OpenRouter is in |
| D5 | yes | the router reads tool events only (`injection.test.ts`); the early-stop handler reads the stop reason and tool-call count | Interview drill from records |
| D6 | no | | CLAIMS.md scope; DESIGN.md "why Sonnet" |
