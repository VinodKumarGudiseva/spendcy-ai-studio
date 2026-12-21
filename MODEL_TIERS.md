# Model tiers

Spendcy uses tiers as decision aids, not as substitutes for workload-specific evaluation. A tier describes an evidence-backed position in a model's quality, capability, and cost profile. The tier does not, by itself, prove that a model is suitable for a particular task.

## Tier definitions

### Flagship

A flagship model is a provider-described top-tier or highest-capability model for demanding workloads, supported by relevant independent benchmark evidence where available. Flagship models may be appropriate for difficult reasoning, ambiguous language, agentic work, or tasks where quality failures are costly.

Flagship designation does not mean that the model is the least expensive or that it is required for every workload.

### Mid-tier

A mid-tier model provides a strong balance of general capability, speed, and cost for a broad range of workloads. It is suitable for workloads that need more reliability than the cheapest available models but do not require the provider's highest-capability tier.

Mid-tier designation requires evidence for the intended task category. A model may be mid-tier for one task and inappropriate for another.

### Economical

An economical model is intended for lower-complexity or high-volume workloads where cost and latency are especially important and quality can be verified. Economical designation must not be inferred solely from low price.

An economical model should require independent benchmark or workload evidence when used for quality-sensitive tasks.

## Workload suitability assessment

Every candidate model should be assessed for the workload categories below using the same quality criteria used by the assignment:

- **Chat:** Evaluate instruction following, conversational coherence, refusal behavior, useful detail, latency, and consistency across representative prompts.
- **Classification/extraction:** Evaluate schema adherence, label accuracy, hallucinated fields, boundary cases, malformed inputs, and output-format reliability.
- **Summarization:** Evaluate factuality, omission of critical details, hallucination, length control, and faithfulness to source material.
- **Code generation:** Evaluate correctness, test pass rate, language/framework coverage, security, maintainability, and tool or execution reliability.
- **RAG/Q&A:** Evaluate groundedness, citation or source fidelity, answer completeness, retrieval-confusion handling, unsupported-claim resistance, and abstention behavior.
- **Agentic/multi-step:** Evaluate planning, tool selection, state tracking, retry behavior, task completion, error recovery, cost per successful task, and safety.

Suitability should be workload-specific. Repository evidence may include provider documentation, independent benchmark results, and reproducible internal evaluations. One model's result on a general benchmark is not enough to establish suitability for every task.

## Task-specific evidence matrix

| Task category | Provider evidence to review | Independent evidence to seek | Verification outcome |
|---|---|---|---|
| Chat | Conversation, instruction-following, vision/text modality, context-window, and tool-use claims | Reproducible chat quality, instruction-following, and preference evaluations for the same model version | Verified, provisional, or unverified by workload evidence |
| Classification/extraction | Structured-output, function-calling, JSON, document-QA, and prefix-capability claims | Controlled label accuracy, schema validity, extraction recall/precision, and malformed-input tests | Verified, provisional, or unverified by task evidence |
| Summarization | Context window, text modality, supported language, and output-control claims | Reproducible factuality, faithfulness, omission, and length-control evaluations on representative documents | Verified, provisional, or unverified by task evidence |
| Code generation | Code, repository, tool-use, execution, and context capabilities | Language-specific test pass rates, bug-fix, security, and repository-level evaluations for the model version | Verified, provisional, or unverified by task evidence |
| RAG/Q&A | Context, document-QA, retrieval integration, grounding, citation, and structured-output claims | Reproducible groundedness, citation fidelity, abstention, retrieval-confusion, and answer-completeness evaluations | Verified, provisional, or unverified by task evidence |
| Agentic/multi-step | Tool use, function calling, planning, state, retry, and agent API claims | Reproducible tool-selection, success-rate, trajectory, cost-per-success, and recovery evaluations | Verified, provisional, or unverified by task evidence |

Provider documentation establishes intended capabilities and feature availability. It does not by itself establish independent task quality. External benchmarks and internal evaluations must name the model version, test set or domain, methodology, date, and result conditions.

## Evidence required for tier assignment

A tier assignment should record:

1. The model ID and provider.
2. The provider-described role or capability.
3. Independent benchmark evidence, if available, including benchmark name, date, methodology, and source.
4. Task-specific evaluation evidence for one or more of the supported workload categories.
5. Quality limitations or unsupported capabilities observed during evaluation.
6. Verification status, reviewer, and verification date.

Provider-described capabilities are claims by the provider. They help establish intended use and feature availability, but they do not independently prove quality.

Independent benchmark evidence is obtained from reproducible third-party tests or controlled evaluations. It is weighted only for the task, domain, and conditions it actually measures. Marketing claims are not independent evidence.

Price alone must never determine quality or tier. Cost is a separate input to recommendation decisions.

## Evidence-gating process

A model must not receive a **verified** tier assignment until both of the following have been reviewed:

1. Provider evidence for the model's stated role, capabilities, and limitations.
2. Relevant task-specific quality evidence for the workload categories where the model may be recommended.

An assignment may remain **provisional** until independent or internal evidence is complete. It must remain **unverified** until the required provider and task evidence has been reviewed.

Benchmark results must be interpreted only within their relevant task, domain, model version, and evaluation conditions. Spendcy must not invent or apply universal benchmark-score thresholds. A provider's marketing description alone cannot establish independent quality evidence.

A low price alone cannot qualify a model as economical. Economical status also requires evidence that the model is suitable for the target workload and that lower cost does not cause unacceptable quality failures.

## Structured evidence table

No model entries are populated below.

| Model ID | Provider | Task category | Provider evidence | Independent benchmark name and result | Benchmark date | Methodology | Sample size | Internal evaluation result | Limitations | Reviewer | Verification date | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Unverified |

The result fields must identify the model version and applicable evaluation conditions. Where benchmark or sample-size information is unavailable, it must be recorded as unavailable rather than inferred.

## Tier assignment status

- **Verified:** Provider evidence and relevant task-specific quality evidence have been reviewed and recorded by an assigned reviewer.
- **Provisional:** Some evidence is available and useful, but completeness or independent validation is not sufficient for a verified assignment.
- **Unverified:** Required provider or task-specific evidence has not been reviewed; no tier claim should be used for recommendations.

## Catalogue eligibility

Only active, publicly priced, non-aliased models may contribute to the stable-model count.

- Preview models are not stable.
- Deprecated models and retired aliases are excluded.
- Provider marketing descriptions are provider evidence, not independent benchmark or task-evaluation evidence.
- Independent evidence must be linked to the exact model version and applicable evaluation conditions.

## Pending verification

**PENDING VERIFICATION — NO MODEL ENTRIES HAVE BEEN POPULATED.**

The official model catalogue does not yet contain tier assignments. Model entries must remain unverified until tier evidence is reviewed and recorded.
