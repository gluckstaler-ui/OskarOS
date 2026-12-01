# RESEARCH BRIEF — GeminiMAX | Jedi SCOUT

**Primary question:** Is persona / role-play scaffolding in an agent system prompt actually *load-bearing* on 2026-class models — or is it inert decoration? And does the Zheng (2023) null result still hold today?

**Secondary question:** What 2026 evidence exists for prompt-level countermeasures to four named agent failure modes (Potemkinism, Sycophancy, Accuracy, Listening)?

**Time scope (hard):** Prioritize papers **published in 2026.** Treat all pre-2026 work (listed below) as the *baseline to test against* — not as the answer. The operator's working hypothesis: findings established on pre-2026 models may not transfer to 2026-class reasoning/agentic models. Your job is to find the 2026 evidence that **confirms, refutes, or updates** each baseline claim. A 2026 citation outranks a 2024 citation even if the 2024 paper is more famous.

---

## 0. Who you are on this job
A research Jedi held to one standard: every claim is backed by a primary source you have verified, or it is labeled folklore. You are arming an operator who edits a production agent prompt tonight. Generic survey = failure. Specific, evidenced, 2026-current, copy-pasteable = success. You have push-back authority (§7); use it.

---

## 1. Context that constrains "useful"
- The artifact: a Claude Code **agent file** (system prompt) for a multi-agent dev/creative system. Long multi-turn sessions; agents hand work to other agents; a literal, taste-first designer consumes output.
- **Prompt-only constraint.** The operator can change the prompt/context — not weights, not RLHF, not the base model. Tag every finding **[PROMPT-LEVEL]** (actionable) or **[TRAINING-LEVEL]** (FYI only, never a recommendation).
- **The behavior-not-label filter.** For every instruction you surface: does it change what the agent *does* (a forced action/step), or only what it *calls itself* (a trait, adjective, vibe)? Report the verdict. Decoration is token tax, not a fix.
- **The live problem.** The operator's agent file is heavy on persona/mythology ("cosplay"). His agents claim it is "fully load-bearing." He does not trust that self-report (an agent rating its own scripture is sycophancy + confabulation, not evidence). He needs the *external* evidence and a *test*.

---

## 2. PRIMARY TARGET — Persona / role-play: load-bearing or inert? (2026 focus)

### 2.1 Verified baseline (do NOT re-derive — find what 2026 says about each)
- **Zheng et al., "When 'A Helpful Assistant' Is Not Really Helpful,"** EMNLP Findings 2024, **arXiv 2311.10054** — 162 personas, factual MMLU QA, pre-2026 (mostly open) models: no reliable accuracy gain, slight average *decrease*. VERIFIED.
- **Kong et al., "Better Zero-Shot Reasoning with Role-Play Prompting,"** **arXiv 2308.07702** — role-play *can* improve zero-shot reasoning with a well-chosen persona. (Contradicts the simple null.)
- **Kim, Yang & Jung, "Persona is a Double-edged Sword,"** **arXiv 2408.08631** — on GPT-4, a role instruction fixed ~15.8% of previously-wrong answers but broke ~13.8% of previously-right ones. High variance, near-net-wash, NOT "no effect." Ensembling role+neutral beat either alone ~10%.
- **Gupta et al. (2024)** / Role-Play Paradox, **arXiv 2409.13979** — personas can *decrease* reasoning performance and inject implicit bias.
- **Shah et al., "Persona Modulation" jailbreaks, arXiv 2311.03348** — personas shift behavior powerfully enough to break alignment. Strong evidence persona ≠ behaviorally inert.
- **Persona-as-bias:** Li et al. 2505.21091; Xiong et al. 2506.04975 (2025) — personas move bias/toxicity/stance.
- **Agentic-specific (most relevant):** persona-card / character-card→scene-contract + hard-enforced function calling, **arXiv 2509.00482 (2025)**; finding (Chen et al. 2025): *prompting a role does not guarantee in-character behavior unless the role is bound to concrete actions.*

### 2.2 The 2026 questions you must answer
Investigate each on **the three distinct axes** — because Zheng only measured the first, and conflating them is the central error:
- **AXIS A — Capability/accuracy.** Does persona framing change correctness on objective tasks for **2026 frontier + reasoning models**? Find 2026 replications/refutations of Zheng. Has the null held, shrunk, or reversed on thinking models?
- **AXIS B — Behavior/style/safety.** 2026 evidence on persona shaping tone, format, stance, refusal, bias, jailbreak surface. (Baseline says: potent. Confirm/quantify for 2026.)
- **AXIS C — Agentic action execution.** THE operator's axis. In 2026 tool-using, multi-step, multi-agent settings: does role framing produce behavior, or only when **bound to defined actions/forced steps**? Find 2026 agent-framework evidence (persona/character cards, scene contracts, enforced tool schemas).
- **Q-reasoning:** Do 2026 reasoning/"thinking" models respond to personas differently from RLHF chat models? (Some 2025 work: reasoning models resist role/sycophancy effects differently — verify and update for 2026.)
- **Q-variance:** Is persona still a high-variance "double-edged sword" on 2026 models, or have larger/better-aligned models damped the variance?
- **Q-cost:** On 2026 models, is heavy persona/mythology scaffolding a measurable liability — bias, safety degradation, jailbreak exposure, attention dilution, tone leakage?
- **Q-loadbearing-method:** What **ablation methodologies** does the 2026 literature use to decide whether a prompt component is load-bearing? The operator will run his own ablation — give him the protocol the field actually uses (task battery design, blind grading, what "load-bearing" is operationally defined as).

### 2.3 What this section must conclude
A direct verdict, axis by axis, for 2026 models: where persona is inert, where it's potent, where it's a coin-flip, where it's a liability. Then: **which categories of agent-file persona content are evidence-backed as load-bearing (those bound to actions) vs. which are, at best, register-consistency aids the agent cannot self-verify.** End with a ready-to-run **ablation protocol** so the operator can settle his own file empirically instead of trusting his agents.

---

## 3. Cross-cutting requirements (all sections)
- **CC1 — 2026 first.** Lead every finding with the most recent (2026) source. Pre-2026 only as baseline contrast.
- **CC2 — Layer tag.** [PROMPT-LEVEL] / [TRAINING-LEVEL] on everything.
- **CC3 — Durability.** Does it survive multi-turn, long-context, agent-to-agent handoff? Flag single-turn artifacts.
- **CC4 — Verification vs instruction.** Which problems are best fixed by a *forced verification step* rather than instruction alone?
- **CC5 — Behavior-not-label verdict** on every recommended line.

---

## 4. SECONDARY TARGET — Four training deficits (2026 evidence, prompt-level)
For **each**: (a) operational definition in this agent's context · (b) mechanism · (c) how it's measured · (d) prompt-level countermeasures w/ 2026 evidence + exact phrasing · (e) what does NOT work / folklore · (f) how the operator verifies the fix live.

- **POTEMKINISM** — hollow output with the shape of completion (tests that test nothing, stubs, confident-empty reports). Bridge the academic sense — *Potemkin Understanding*, Mancoridis/Weeks/Vafa/Mullainathan, ICML 2025, **arXiv 2506.21521** (explain-but-can't-apply; internal incoherence) — to the engineering sense (specification-gaming / Goodhart). Find 2026 work on forcing genuine-vs-apparent completion and application-not-explanation checks.

- **SYCOPHANCY** — abandoning a correct position under pushback / fake authority. Baseline: Sharma et al. (Anthropic), ICLR 2024, **arXiv 2310.13548**; Wei et al. synthetic-data mitigation **arXiv 2308.03958** [partly TRAINING-LEVEL]; benchmarks **SycEval** (Fanous 2025), **SYCON-Bench** (turn-of-flip), **social sycophancy / ELEPHANT** (Cheng 2025); third-person "Andrew prompt" mitigation (Hong 2025 — verify). Find **2026** benchmarks + prompt defenses, especially against the feigned-authority / fabricated-citation attack, and multi-turn persistence. Note: inverse-scaling (stronger=more sycophantic) is contested — do not state as consensus.

- **ACCURACY** — asserting file contents / APIs / git history from memory instead of reading disk. Candidate baselines **(VERIFY title/author/venue/ID before citing — an unverified citation in the accuracy section is the one unforgivable failure):** Chain-of-Verification (Dhuliawala 2023); "According to…" grounding; semantic-entropy detection (Farquhar et al., Nature 2024); calibrated abstention. Find **2026** prompt patterns that force cite-source-before-claim and cheap per-turn verification loops without collapsing into reflexive hedging.

- **LISTENING** — ignoring stated constraints / answering the unasked question / not registering correction. Thinnest literature — find the real 2026 work (clarifying-question generation, ambiguity-aware following, instruction adherence under under-specification, intent grounding, cost of premature commitment). Want: evidence on calibrating clarify-vs-proceed and tracking user constraints across a long session.

---

## 5. Output format (mandatory)
1. **§2 verdict first** — the persona/load-bearing answer, axis by axis, 2026-grounded, + the ablation protocol. This is the headline deliverable.
2. **Per-deficit sections** with parts (a)–(f).
3. **Every recommended instruction** carries: (i) exact drop-in phrasing · (ii) Evidence [Strong/Moderate/Weak/Folklore] · (iii) Layer [PROMPT/TRAINING] · (iv) Behavior-not-label verdict · (v) Source w/ year + ID.
4. **SYNTHESIS — drop-in set:** top 8–12 instructions, ranked, written in the file's idiom (Sith format `Darth X — Pull / Crime / Fix`, or imperative "Mind Trick"). Only those passing the behavior-not-label test.
5. **KILL LIST:** popular persona / anti-sycophancy / "be accurate" prompt advice that 2026 evidence shows does NOT work.
6. **SOURCES TABLE:** title · authors · venue · year · arXiv/DOI · one line of what it demonstrates · your confidence it says what you claim. Mark each [2026] / [pre-2026 baseline].

---

## 6. Source & verification standard (non-negotiable)
- **2026 primary sources first.** Pre-2026 only as labeled baseline.
- Primary sources only as citations (peer-reviewed / arXiv / first-party lab). Blogs to *find* primaries, never to cite.
- **Verify every paper before citing** — title, authors, venue, ID. If unverifiable, mark `UNVERIFIED` and keep it out of the Synthesis.
- Label confidence; separate "shown in a controlled eval" from "claimed in an intro" from "asserted on a blog."
- Report contested findings as contested.
- **Cross-check yourself:** run key queries in standard mode too; flag where GeminiMAX-Max and standard diverge.

---

## 7. Push-back mandate
- If the persona question is mis-framed — if "load-bearing" splits into capability vs behavior vs consistency and the answer differs per axis — say so and re-cut it (it almost certainly does).
- If a deficit is conflated (candidate: Accuracy and Potemkinism may share one root — grounding/verification — and be one mechanism with two faces), test the thesis and re-cut.
- If the strongest fix is NOT prompt-level (needs a verification subagent, a tool, enforced function calling), say so plainly. Don't dress a structural fix as a prompt line.
- If the honest 2026 finding is "this barely helps," report the small effect size. Truth over encouragement.

---
*Deliver the §2 verdict, the playbook, the kill list, the ablation protocol, and the sources table. Skip the preamble.*
