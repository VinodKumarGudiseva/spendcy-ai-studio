# Spendcy — Engineering Retrospective

## 1. What was the hardest technical problem, and how did you solve it?

The most challenging technical problem was coordinating multiple cost-optimization phases without producing misleading savings. Model downgrades, routing, caching, batching, and committed-capacity discounts can interact. Applying each saving independently to the original baseline can double-count benefits and produce an unrealistically low optimized cost.

The solution was to build a unified optimization pipeline that evaluates phases in a controlled sequence and carries forward the result of earlier decisions. Each phase has explicit inputs, eligibility checks, and evidence requirements. The implementation also separates baseline calculation from optimization decisions, making it possible to test each component independently.

A second difficult issue appeared during public report integration. The application generated a 24-character URL-safe report slug, but the existing Supabase database required a minimum length of 32 characters. The insert failed even though the application-level validation accepted the slug. I corrected the generator to use 24 random bytes, producing a 32-character Base64URL slug with 192 bits of random entropy, and aligned the validation schema and tests with the database constraint.

This reinforced an important engineering lesson: application schemas, database constraints, and integration tests must agree. Passing unit tests alone does not establish that a feature works against the actual database schema.

## 2. What did you deliberately choose not to build, and why?

I deliberately avoided adding user authentication, a complex account-management system, and unnecessary infrastructure. The assignment does not require login, and the primary workflow can be demonstrated through anonymous workload drafts and shareable reports. Adding authentication would increase implementation and security complexity without improving the core cost-analysis experience.

I also avoided using an LLM to calculate costs or decide numerical savings. An LLM can help convert a plain-English description into structured workload assumptions, but financial calculations need predictable and testable logic. Spendcy therefore uses TypeScript-based deterministic calculations for baseline and optimization estimates.

Another deliberate decision was not to activate recommendations when pricing or quality evidence was missing. A model may appear cheaper based on incomplete information, but a lower price does not establish equivalent output quality. The cost engine includes C2, C3, and C4 calculation modules, but the public optimization endpoint does not claim these recommendations are fully available without the necessary evidence and configuration.

Finally, I did not claim a production-grade hard $5 daily Gemini spend cap. The current guard uses conservative reservations and reconciliation, but provider-side billing cannot be guaranteed by the application's preflight estimate alone. Documenting this limitation is more responsible than advertising a guarantee the implementation cannot enforce.

## 3. What would you change if you started again?

I would begin by establishing the complete product data model and evidence requirements before implementing the user interface. In particular, I would define the pricing registry, model-tier evidence, task suitability metadata, and effective-date handling early. These elements determine whether the cost engine can make defensible recommendations.

I would also establish a complete vertical slice earlier: enter one workload, validate it, calculate a baseline, create a report, retrieve the public report, and capture a lead. This would expose integration problems across the frontend, API, database, and email service before several independent modules were developed.

The report slug issue demonstrated the value of this approach. A unit test can verify the slug generator, but only a database integration test reveals whether the generated value satisfies the real table constraints.

I would introduce continuous integration at the beginning rather than leaving the workflow setup until the submission stage. Every meaningful change should run linting, type checking, automated tests, and a production build.

I would also allocate explicit time for documentation, customer conversations, and deployment. A technically strong local application is not equivalent to a validated, deployed product. These activities should be planned as engineering deliverables, not treated as optional work after coding is finished.

## 4. What is the biggest remaining technical or product risk?

The biggest remaining product risk is incomplete pricing and model-quality evidence. The application can calculate a baseline from available pricing data, but the model catalogue and evidence-backed tier assignments are not yet fully populated. Without reliable prices, effective dates, cache and batch pricing semantics, and task suitability evidence, the application cannot responsibly recommend the cheapest suitable model across all providers.

The second risk is the distinction between the cost engine's capabilities and the public optimization API. C2, C3, and C4 have calculation modules and automated tests, but the public report workflow currently exposes baseline calculations and optional Meterline pricing rather than every optimization phase. The product must not imply that a tested module is automatically an available production feature.

There are also operational risks. Gemini's daily budget guard is not a formal provider-enforced spending cap. Resend's testing sender is restricted to verified recipients until a sending domain is configured. Local integration tests do not prove production reliability, concurrency behavior, or availability.

The next priority should therefore be evidence completion, production configuration, and deployed integration testing—not adding more interface features. The application should earn trust through accurate estimates, explicit limitations, and reproducible results.

## 5. What did you learn about building an AI-powered product?

The most important lesson is that an AI-powered product does not need to use an LLM for every important operation. In Spendcy, the LLM's role is narrow: interpret natural-language workload descriptions and convert them into structured inputs. Cost calculations, validation, report serialization, and privacy enforcement remain deterministic.

I also learned that AI usage controls require careful accounting. A request's input and output usage may include cached tokens, reasoning tokens, and provider-specific accounting semantics. Missing usage fields cannot safely be interpreted as zero. Similarly, an application-side estimate cannot guarantee the final provider bill when the provider does not expose an exact preflight cost bound.

A second lesson is that evidence is part of the product, not merely documentation. A model recommendation needs more than a lower token price. It needs workload suitability evidence, compatible pricing semantics, and a clear explanation of uncertainty. If the evidence is missing, the system should say so.

Finally, security and privacy must be built into the architecture. Server-only credentials, request-size limits, IP-based throttling, strict schemas, separated lead storage, and public-report DTO validation are not optional finishing touches.

Spendcy has shown me that a useful AI product is defined less by how many AI calls it makes and more by how reliably it turns uncertain inputs into transparent, testable decisions.