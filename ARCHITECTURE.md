# Spendcy — System Architecture

## 1. System overview

Spendcy is an AI infrastructure cost-intelligence application. It accepts LLM workload assumptions, calculates estimated costs, evaluates optimization opportunities where sufficient evidence is available, and generates shareable cost reports.

The application uses a server-centric architecture. External service credentials and sensitive operations remain on the server; browser components communicate through Next.js Route Handlers.

## 2. Technology stack

| Layer | Technology | Responsibility |
|---|---|---|
| Frontend | Next.js 16 App Router, React 19, TypeScript | Application UI and routing |
| Styling | Tailwind CSS 4, shadcn/ui | Responsive interface |
| Validation | Zod | Workload, API, and report validation |
| Forms | React Hook Form | Form state and input handling |
| Visualization | Recharts | Cost and savings charts |
| Backend | Next.js Route Handlers | Server-side application APIs |
| Cost engine | TypeScript | Deterministic cost and optimization calculations |
| AI extraction | Google Gemini via `@google/genai` | Plain-English workload extraction |
| Database | Supabase PostgreSQL | Workload drafts, reports, and leads |
| Rate limiting | Upstash Redis and `@upstash/ratelimit` | Request throttling and budget tracking |
| Email | Resend | Report-link email delivery |
| Testing | Vitest | Automated unit and integration tests |
| Deployment target | Vercel | Planned hosting platform |

## 3. High-level architecture

```mermaid
flowchart TD
    U[User / Browser]
    UI[Next.js UI]
    API[Next.js Route Handlers]

    subgraph SERVER[Server-side application]
        W[Workload validation]
        AI[Gemini extraction]
        CE[Deterministic cost engine]
        RR[Report repository]
        LG[Lead processing]
        RL[Rate limiting and budget guard]
    end

    subgraph EXTERNAL[External services]
        DB[(Supabase PostgreSQL)]
        REDIS[(Upstash Redis)]
        GEM[Google Gemini API]
        EMAIL[Resend]
    end

    U --> UI
    UI --> API
    API --> W
    API --> AI
    API --> CE
    API --> RR
    API --> LG

    AI --> RL
    RL --> REDIS
    AI --> GEM

    W --> DB
    RR --> DB
    LG --> DB
    LG --> REDIS
    LG --> EMAIL

    CE --> RR
    RR --> API
    API --> UI
```

## 4. Application request flows

### 4.1 Workload intake and draft persistence

1. The user opens `/analyze`.
2. The workload builder accepts workload assumptions through a manual form.
3. Client-side state is validated against workload constraints.
4. Draft data is saved locally and synchronized with the server.
5. The server identifies an anonymous draft owner using an HTTP-only cookie.
6. The owner token is hashed before it is used as the database lookup key.
7. The server stores the workload draft in Supabase.

API endpoint:

- `GET /api/workloads/draft`
- `PUT /api/workloads/draft`
- `DELETE /api/workloads/draft`

Draft ownership does not require a user login.

### 4.2 Plain-English AI extraction

API endpoint:

- `POST /api/ai/intake`

Flow:

1. The server checks the request content type and streamed body size.
2. The workload description is validated against configured limits.
3. Per-IP request throttling and budget reservation are applied.
4. Gemini receives the extraction prompt and structured response requirements.
5. The response is validated against the workload schema.
6. Validated workload data is returned to the caller.

The Gemini API key is server-side only.

The current manual workload builder is implemented. A complete user-facing integration of plain-English extraction into the `/analyze` workflow is not yet claimed.

### 4.3 Cost optimization and report creation

API endpoint:

- `POST /api/optimization`

Flow:

1. The server validates the submitted workload data.
2. The deterministic cost engine calculates the baseline.
3. Eligible Meterline committed-capacity pricing is evaluated when selected.
4. Optimization coverage and unavailable evidence are recorded.
5. The report is serialized and validated.
6. A unique report slug is generated.
7. The published report is stored in Supabase.
8. The API returns the report URL.

The report endpoint currently exposes baseline and optional Meterline calculations. C2, C3, and C4 are not represented as fully active production recommendations unless the required verified evidence and configuration are available.

### 4.4 Public report retrieval

Routes:

- `/report/[slug]`
- `GET /api/reports/[slug]`

The report page retrieves published report data using the slug.

Public report retrieval:

- Selects explicit report fields.
- Rejects unpublished, expired, password-protected, or malformed reports.
- Validates report data against a strict schema.
- Does not retrieve or expose the leads table.
- Does not include email, company, or role in the public report DTO.

The report page includes cost summaries, workload breakdowns, optimization coverage, warnings, and a shareable URL.

### 4.5 Lead capture and email delivery

API endpoint:

- `POST /api/leads`

Flow:

1. A visitor submits the lead form from a public report.
2. The server validates the email, consent, optional company and role, spend band, and report slug.
3. The request is rate-limited by hashed IP.
4. The server verifies that the referenced report is published.
5. Lead information is stored separately in Supabase.
6. Resend attempts to email the report link.
7. The API reports whether the lead was saved and whether email delivery was accepted.

Email delivery can fail independently of lead storage. The form reports this distinction rather than treating an email failure as a successful delivery.

## 5. Database architecture

Supabase PostgreSQL contains three principal tables.

| Table | Purpose |
|---|---|
| `workload_drafts` | Anonymous workload draft persistence |
| `reports` | Published cost reports and report metadata |
| `leads` | Visitor contact information and consent |

### Data separation

- Draft ownership is represented by a hashed anonymous owner token.
- Public report data is stored separately from lead information.
- Public report retrieval does not query the leads table.
- Leads reference reports through the report submission workflow; the current implementation does not populate a relational `report_id` association.
- Row Level Security is enabled on the tables.
- Direct `anon` and `authenticated` table access is revoked; server-side service-role access is used for application operations.

The Supabase service-role credential must never be exposed to browser code.

## 6. Security architecture

### Server-side boundaries

Sensitive modules use the `server-only` package to prevent accidental import into client components.

Protected areas include:

- Gemini integration and intake handling.
- Supabase administrative access.
- Report repository and optimization handlers.
- IP hashing and rate-limit handling.
- Anonymous draft ownership.

### Request validation

The server applies:

- JSON content-type checks.
- Streaming request-body limits.
- Fatal UTF-8 decoding for bounded request bodies.
- Zod schema validation.
- Workload-count and description-length limits.
- Strict report slug validation.

### Rate limiting and AI budget controls

The AI extraction endpoint uses Upstash-backed request throttling and a daily budget reservation/reconciliation mechanism.

Configured limits include:

- Maximum description length: 8,000 characters.
- Maximum request body: 64 KB.
- Maximum workload lines: 20.
- Maximum configured output tokens: 4,096.
- Per-IP rate limits: 10 requests per minute and 60 per day.
- Target daily AI budget: $5.

**Important limitation:** The $5/day budget guard is not a guaranteed hard provider-side spending cap. It uses conservative preflight estimates and reconciliation. Provider-side billing may exceed the target if actual usage exceeds the estimate. Uncertain outcomes retain reservations, and overruns are tracked rather than hidden.

Production should fail closed when required Redis credentials are unavailable.

### Secrets

The following credentials belong in server-side environment variables only:

- `GEMINI_API_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `UPSTASH_REDIS_REST_TOKEN`
- `RESEND_API_KEY`

Public Supabase configuration may be exposed only where required by the chosen client architecture. The current application uses server-side administrative access for database operations.

## 7. Cost engine architecture

The deterministic cost engine is organized into distinct calculation phases:

- Baseline cost calculation.
- C2: evidence-gated model downgrade evaluation.
- C3: workload routing evaluation.
- C4: cache and batch allocation evaluation.
- Meterline committed-capacity pricing.

The unified optimization pipeline is designed to coordinate the phases and avoid double-counting savings.

Optimization decisions depend on workload assumptions, model metadata, pricing evidence, and eligibility rules.

The cost engine has automated tests for its calculation phases. However, test coverage does not imply that every phase is enabled in the public optimization API. Missing or unverified evidence must be disclosed instead of replaced with invented savings.

## 8. Scaling considerations

For a target of 10,000 reports per day, the following improvements would be evaluated:

1. Keep Next.js request handlers stateless so application instances can scale horizontally.
2. Use indexed report-slug and draft-owner lookups.
3. Apply database connection pooling and monitor Supabase connection limits.
4. Cache immutable public report responses where appropriate.
5. Keep report data compact and avoid unnecessary database reads.
6. Use Redis for distributed rate limiting and shared request-budget state.
7. Move non-critical email delivery to a durable background queue.
8. Add structured logs, tracing, error monitoring, and service-level metrics.
9. Define retention and cleanup policies for expired reports and anonymous drafts.
10. Load-test report creation, retrieval, and rate-limit behavior before making production capacity claims.

These are scaling recommendations, not evidence that the application has already been load-tested at 10,000 reports per day.

## 9. Deployment configuration

Required environment variables:

```env
GEMINI_API_KEY=
GEMINI_MODEL=

NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=

RESEND_API_KEY=
RESEND_FROM_EMAIL=

APP_URL=
```

For production, `APP_URL` must contain the deployed public origin. Resend requires a verified sending domain for general recipient delivery. The testing sender `onboarding@resend.dev` is restricted to the account's verified recipient during testing.

## 10. Current implementation status

| Capability | Status |
|---|---|
| Manual workload intake | Implemented |
| Anonymous workload draft persistence | Implemented and locally tested |
| Gemini extraction API | Implemented; mocked automated tests |
| User-facing AI extraction integration | Not yet claimed |
| Baseline cost calculation | Implemented |
| C2/C3/C4 calculation modules | Implemented with automated tests |
| C2/C3/C4 public API activation | Evidence/configuration gated |
| Meterline committed-capacity calculation | Implemented as an optional path |
| Public report creation and retrieval | Implemented and locally tested |
| Lead capture and storage | Implemented and locally tested |
| Resend email delivery | Locally tested with restricted testing sender |
| Production deployment | Not yet verified |
| 10,000 reports/day load test | Not performed |

## 11. Architectural principles

Spendcy follows five principles:

1. **Deterministic calculations:** Cost calculations should be reproducible from explicit workload and pricing inputs.
2. **Evidence before recommendations:** Unverified model quality or pricing must not be presented as proven savings.
3. **Server-side secret isolation:** Provider and administrative credentials must remain outside the browser.
4. **Privacy separation:** Public reports must not expose lead information.
5. **Honest failure behavior:** Missing services, incomplete usage data, and unavailable evidence must produce explicit limitations rather than fabricated results.