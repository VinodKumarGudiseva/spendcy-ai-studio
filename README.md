# Spendcy — Your AI Spend, Under Control

Spendcy is an AI infrastructure cost-intelligence application designed to help teams understand their LLM workload costs and identify potential optimization opportunities. It combines deterministic cost calculations, workload analysis, evidence-aware recommendations, and shareable cost reports.

> **Project status:** Active development. Some optimization recommendations depend on pricing and model-quality evidence that is not yet fully populated. See the implementation status and limitations below.

## 1. Product overview

Teams using multiple LLM providers need to understand more than token prices. Their actual costs depend on input/output token distributions, workload types, caching, batching, routing, and service commitments.

Spendcy aims to make these factors easier to evaluate through a structured workload intake and cost-analysis workflow.

### Core capabilities

- Manual workload configuration with multiple workload lines.
- Anonymous workload draft persistence.
- Plain-English workload extraction API powered by Gemini.
- Deterministic baseline cost calculations.
- Evidence-gated optimization modules for model selection, routing, caching, and batching.
- Optional Meterline committed-capacity pricing evaluation.
- Shareable public cost reports.
- Lead capture and report-link email delivery.

## 2. Technology stack

- **Frontend:** Next.js 16, React 19, TypeScript
- **UI:** Tailwind CSS 4, shadcn/ui
- **Backend:** Next.js Route Handlers
- **Validation:** Zod
- **Cost engine:** TypeScript
- **AI:** Google Gemini API
- **Database:** Supabase PostgreSQL
- **Rate limiting:** Upstash Redis
- **Email:** Resend
- **Charts:** Recharts
- **Testing:** Vitest
- **Deployment target:** Vercel

## 3. Architecture

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the system diagram, request flows, security boundaries, database design, and scaling considerations.

## 4. Getting started

### Prerequisites

- Node.js 24 or compatible supported runtime.
- npm.
- A Supabase project.
- Upstash Redis credentials for production rate limiting.
- Gemini API credentials for AI extraction.
- Resend credentials for email delivery.

### Installation

```bash
git clone https://github.com/VinodKumarGudiseva/spendcy-ai-studio.git
cd spendcy-ai-studio
npm ci
```

### Environment configuration

Create `.env.local` in the repository root:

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

APP_URL=http://localhost:3000
```

Never commit `.env.local` or expose server-side credentials in browser code.

Use `.env.example` as the variable reference. Configure the Supabase schema using the migration already applied to the development project. Do not blindly re-run migrations against an existing database.

### Run locally

```bash
npm run dev
```

Open:

`http://localhost:3000`

### Available commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start development server |
| `npm run lint` | Run ESLint |
| `npx tsc --noEmit` | Run TypeScript checks |
| `npm test` | Run Vitest |
| `npm run build` | Build production application |
| `npm start` | Start production server |

## 5. Testing

The latest recorded local verification on 23 December 2026:

| Check | Result |
|---|---|
| Automated tests | 352 passed |
| Test files | 18 passed |
| TypeScript | Passed |
| ESLint | Passed |
| Production build | Passed |

See [TESTS.md](./TESTS.md) for the test inventory, coverage areas, and known testing limitations.

GitHub Actions CI is configured in `.github/workflows/ci.yml` to run lint, type checking, tests, and production build on pushes and pull requests targeting `main`.

## 6. Security and privacy

- Sensitive credentials are kept server-side.
- Server-only modules protect administrative database and provider operations.
- API requests have explicit size and schema validation.
- AI extraction uses IP-based rate limiting and a budget reservation mechanism.
- Public report data is separated from lead information.
- Public report retrieval excludes private lead fields.
- Database tables use Row Level Security.

**AI budget limitation:** The configured $5 daily target is a best-effort application-side guard, not a guaranteed hard provider billing cap.

## 7. Current implementation status

| Feature | Status |
|---|---|
| Manual workload builder | Implemented |
| Anonymous cloud draft persistence | Implemented and locally tested |
| Gemini extraction API | Implemented; mocked automated tests and manually tested locally |
| AI extraction integrated into the user-facing builder | Implemented and locally tested |
| Baseline cost engine | Implemented |
| C2/C3/C4 calculation modules | Implemented and tested |
| All optimization phases active in public API | Not yet |
| Meterline optional pricing path | Implemented |
| Public report creation and retrieval | Implemented and locally tested |
| Lead capture and database storage | Implemented and locally tested |
| Resend email delivery | Locally tested with restricted testing sender |
| Production deployment | Pending verification |

Pricing and model-tier evidence remains incomplete. Spendcy must not be interpreted as having a fully verified cross-provider model catalogue or production-ready recommendations for every optimization lever.

## 8. Screenshots and demo

### Landing page
![Spendcy landing page](./docs/screenshots/landing-page.png)

### Workload builder
![Workload builder](./docs/screenshots/workload-builder.png)

### Cost report
![Generated cost report](./docs/screenshots/cost-report.png)

### Lead capture
![Lead capture and report sharing](./docs/screenshots/lead-capture.png)

**Demo video:** To be recorded.

## 9. Deployment

The intended deployment platform is Vercel.

Before production deployment:

1. Configure all required environment variables.
2. Set `APP_URL` to the actual deployed origin.
3. Verify Supabase database access and schema.
4. Configure Upstash Redis.
5. Verify a Resend sending domain and sender address.
6. Confirm the production build and CI checks pass.
7. Test workload persistence, report creation, public retrieval, and email delivery in the deployed environment.

**Deployed application:** Not yet verified.

`TODO: Add the production application URL after deployment.`

## 10. Key engineering decisions

1. **Deterministic cost calculations:** Numerical cost estimates are handled by application code rather than generated by an LLM.
2. **Evidence-gated optimization:** Missing pricing or quality evidence prevents unsupported recommendations.
3. **Anonymous workflow:** Workload drafts and shareable reports do not require user login.
4. **Privacy separation:** Public reports and private lead information are stored and retrieved separately.
5. **Server-side credentials:** Provider keys and administrative database credentials are not exposed to the browser.

## 11. Repository

GitHub:

https://github.com/VinodKumarGudiseva/spendcy-ai-studio

## 12. Additional documentation

- [Architecture](./ARCHITECTURE.md)
- [Build log](./BUILD_LOG.md)
- [Test report](./TESTS.md)
- [Pricing sources](./PRICING_SOURCES.md)
- [Model tiers](./MODEL_TIERS.md)
- [AI prompts and safeguards](./PROMPTS.md)
- [Engineering retrospective](./RETRO.md)
- [Go-to-market strategy](./GTM.md)
- [Unit economics](./UNIT_ECONOMICS.md)
- [Customer conversations](./CUSTOMER_CONVERSATIONS.md)
- [Landing page copy](./LANDING_COPY.md)