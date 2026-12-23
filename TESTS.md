# Spendcy Test Report

## 1. Test environment

- Test runner: Vitest 5.1.2
- Language: TypeScript
- Validation library: Zod
- Test command: `npm test`
- Latest recorded execution: 22 December 2026
- Result: **17 test files passed; 337 tests passed.**

## 2. Automated test inventory

| Area | Test file | Test count |
|---|---|---:|
| AI workload extraction and safeguards | `src/lib/ai/intake.test.ts` | 22 |
| C2 candidate selection | `src/lib/cost-engine/c2/candidate.test.ts` | 76 |
| C2 context | `src/lib/cost-engine/c2/context.test.ts` | 13 |
| C2 evidence | `src/lib/cost-engine/c2/evidence.test.ts` | 27 |
| C2 metadata | `src/lib/cost-engine/c2/metadata.test.ts` | 8 |
| C3 routing | `src/lib/cost-engine/c3/routing.test.ts` | 27 |
| C4 allocation | `src/lib/cost-engine/c4/allocation.test.ts` | 17 |
| C4 context | `src/lib/cost-engine/c4/context.test.ts` | 19 |
| C4 evidence | `src/lib/cost-engine/c4/evidence.test.ts` | 25 |
| C4 pricing-resolution fixtures | `src/lib/cost-engine/c4/pricing-resolution.fixture.test.ts` | 4 |
| C4 pricing resolution | `src/lib/cost-engine/c4/pricing-resolution.test.ts` | 12 |
| Baseline cost calculation | `src/lib/cost-engine/baseline.test.ts` | 23 |
| Unified optimization pipeline | `src/lib/cost-engine/optimization.test.ts` | 10 |
| Pricing catalogue | `src/lib/pricing/catalogue.test.ts` | 11 |
| Reports and optimization API | `src/lib/reports/reports.test.ts` | 10 |
| Workload validation | `src/lib/validation/workloads.test.ts` | 17 |
| Workload intake and persistence | `src/lib/workloads/workloads-intake.test.ts` | 16 |
| **Total** | **17 files** | **337** |

## 3. Test coverage areas

### Cost engine

Automated tests cover:

- Baseline cost calculations.
- C2 candidate selection, context, evidence, and metadata.
- C3 routing decisions.
- C4 allocation, context, evidence, and pricing resolution.
- Unified optimization pipeline behavior.
- Aggregation across multiple workloads.
- Optimization behavior when evidence is unavailable.

### AI extraction

Automated tests cover:

- Input validation and request limits.
- Structured extraction response handling.
- Workload schema validation.
- Rate-limit and budget-guard behavior.
- Usage accounting and reservation reconciliation.
- Failure handling for incomplete or inconsistent usage information.

### Reports and workload validation

Automated tests cover:

- Optimization request validation.
- Report serialization and retrieval.
- Public report privacy boundaries.
- Report slug validation and generation.
- Workload schema validation and intake behavior.

## 4. Verification commands

Run the following commands from the repository root:

```bash
npm test
npx tsc --noEmit
npm run lint
npm run build
```

The recorded verification on 22 December 2026 produced:

| Check | Result |
|---|---|
| Vitest | 337/337 passed |
| TypeScript | Passed |
| ESLint | Passed |
| Next.js production build | Passed |

The Vitest run emits a non-blocking warning about ESM syntax in `vitest.config.ts` being loaded as CommonJS. It did not cause test failures.

## 5. Integration-test limitations

The automated test suite uses mocks for external services in relevant tests.

The following should not be interpreted as verified production integration coverage:

- Live Gemini API behavior and billing reconciliation.
- Production Upstash Redis availability and concurrency behavior.
- Production Supabase behavior under deployment conditions.
- Production Resend delivery using a verified custom sending domain.
- End-to-end browser testing against a deployed environment.

Local manual checks have been performed for workload draft persistence, report creation and retrieval, and lead capture/email delivery. These checks do not replace automated deployed-environment tests.

## 6. Known limitations

- The Gemini daily budget guard uses conservative preflight reservations and reconciliation. It does not guarantee a mathematically hard $5 daily provider-spend cap.
- The pricing and model-tier evidence registries are not fully populated.
- C2, C3, and C4 recommendations remain dependent on the availability of verified model, pricing, and workload evidence.
- No production deployment verification is claimed by this report.

## 7. Re-running tests

Install dependencies and execute:

```bash
npm ci
npm test
```

Run the complete verification sequence before submitting changes or deploying.