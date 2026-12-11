# Paper notes: hierarchical encoding and a "context switch" gate

**Paper:** Ji, Lyu, Cao and Cheng, *Multi-Hop Question Generation Using Hierarchical Encoding-Decoding
and Context Switch Mechanism*, Entropy 2021, 23, 1449, https://doi.org/10.3390/e23111449 (CC BY 4.0).
Read in full on Fri 11 Dec. The PDF is in `docs/`, which is gitignored.

## What the paper is, and what it is not

The paper trains a GRU sequence-to-sequence model that writes multi-hop questions for HotpotQA. "Hop" means
that the answer needs facts from several passages. "Context switch" is a learned gate inside one decoder.
At each generated word, the gate gives a probability `p_switch` and compares it with a threshold
α = 0.5. Above α, the decoder keeps the previous step's context vector `c_{t-1}`; otherwise it uses the
new one `c_t`. Holding the old context keeps the words of one phrase consistent with each other.

**It says nothing about switching between models, caches, prices or tool calls.** It involves no LLM
agents. So it is **not evidence** for any claim we make about model switching, and `CLAIMS.md` must not
cite it as such. It is useful only for its ideas, by analogy, and DESIGN.md says so where it uses them.

How strong its own evidence is:
- Adding the gate to the Semantic-Graph baseline ("Semantic-Graph*") raised every automatic score in
  Table 1. Examples: METEOR 20.32 to 20.71, BLEU-4 5.56 to 6.05, ROUGE-L 25.74 to 26.06.
- Human scores went from 4.62 to 4.74 overall (Table 2, about 400 ratings per system, 7-point scale).
- But each system is a single run, with no variance and no significance test. The gains are small, and
  α was set by assumption ("equiprobable"), not tuned.

## Points we keep

| # | Paper's idea | Our version | Where it goes |
|---|---|---|---|
| K1 | **Default is to keep the current context.** It changes only when a gate clears a threshold. | Default is to stay on the current model. A switch needs a rule to fire, and the `HOLD-*` rules (no payback, mid tool sequence, minimum dwell, maximum switches) set the bar. | DESIGN.md, "why staying is the default". Already in `policy.yaml`. |
| K2 | **Hold context within a semantic unit.** Consecutive words of one phrase share a context, which reduces local drift. | The unit of work is the **working phase**: from the first edit or test run until tests pass. `FLOOR-WORK-PHASE` keeps one model (the strongest) through it, and `HOLD-MID-TOOL-SEQUENCE` stops a switch between a tool call and its follow-up. | DESIGN.md. Already in `policy.yaml`. |
| K3 | **Two kinds of drift.** Global drift: fluent output that answers the wrong question. Local drift: parts that are inconsistent with each other. | A **failure taxonomy** for FAILURES.md. *Global*: a plausible fix to the wrong target (faker-2309: `action="append"` still keeps Faker's default providers). *Local*: the steps after a switch contradict the plan made before it (a model that does not see the previous model's reasoning). The switch audit's disagreements are labelled the same way. | FAILURES.md; switch-audit write-up. |
| K4 | **Coarse to fine.** The document-level choice conditions the sentence-level one, and so on down to the word (eqs. 12–15). | **Level 2 conditions level 1.** A sub-task's written spec, and the tier and floors chosen for it, bound the per-call router inside that sub-task. Per-call routing may raise the tier, never go below what the sub-task set. | Sub-task routing build (requirement 4); DESIGN.md. |
| K5 | **An untuned threshold is a guess.** α = 0.5 was chosen because switching or not "should be equiprobable". | Our rule numbers (8 reading turns, 2 failing runs, 3 failed commands, 5 turns without progress, dwell 3, at most 4 switches) are guesses until tuning sets them. The policy header already says so. | KNOWN_GAPS.md, until tuning settles each number. |
| K6 | **Proxy metrics disagree.** BLEU, ROUGE and METEOR ranked the systems differently, so the authors added human ratings by dimension, with N for each system. | The verifier's pass or fail is ground truth for a task. For single steps, our cheap "same / different" comparison is only a proxy: the Opus judge's verdict is the measure. Every group in RESULTS and in the audit reports its N, and pass rates carry a Wilson interval. | RESULTS.md, CLAIMS.md, switch audit. Mostly done already in the scripts. |

## Points we drop

- The GRU encoder-decoder, dependency-parse injection, GloVe embeddings and training setup. We do not
  train models.
- BLEU, ROUGE and METEOR. Our outcome is a test suite.
- Question-type analysis (what, which, who…). Our analogue is grouping by phase and by model, which the
  scripts already do.
- Any reading of the paper as evidence that switching helps or hurts. It studies something else.
