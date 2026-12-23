# Spendcy — Unit Economics

> **Status:** Hypothetical planning model. Spendcy has not established verified paying-customer, revenue, or retention data. All figures below are illustrative assumptions, not actual financial results.

## 1. Business model hypothesis

Spendcy is intended to help teams understand and optimize their LLM infrastructure expenditure.

A potential business model is subscription-based SaaS:

- Free: limited workload analysis and shareable reports.
- Pro: recurring analysis, additional workloads, historical comparisons, and advanced reporting.
- Team: shared workspaces, team-level reporting, and organizational cost visibility.

These tiers are proposed packaging options, not currently implemented subscription plans.

## 2. Illustrative pricing assumptions

For planning purposes, consider the following hypothetical monthly prices:

| Plan | Assumed monthly price | Intended customer |
|---|---:|---|
| Free | $0 | Individual developers evaluating the product |
| Pro | $19 | Individual developers and small AI teams |
| Team | $49 | Small engineering teams |

These prices require customer validation before commercial adoption.

## 3. Variable cost assumptions

Potential variable costs include:

- Hosting and server execution.
- Database storage and queries.
- Redis requests.
- Gemini extraction requests.
- Transactional email.
- Monitoring and observability.

The cost of Gemini extraction depends on actual input and output token usage. The application's budget guard is not a guaranteed hard provider-spending cap.

A useful model is:

**Contribution margin = Revenue − Variable service costs**

**Contribution margin percentage = (Contribution margin / Revenue) × 100**

Fixed development and operating expenses should be accounted for separately.

## 4. Illustrative monthly scenarios

The following scenarios use hypothetical customer counts and plan mixes. They are revenue scenarios only, not forecasts or actual results.

| Scenario | Pro customers | Team customers | Monthly revenue |
|---|---:|---:|---:|
| Early validation | 10 | 2 | $288 |
| Initial traction | 50 | 10 | $1,440 |
| Growth hypothesis | 200 | 40 | $5,760 |

Calculation:

- Pro revenue = Pro customers × $19.
- Team revenue = Team customers × $49.
- Total revenue = Pro revenue + Team revenue.

These scenarios do not account for discounts, churn, taxes, refunds, payment processing, or service costs.

## 5. Customer acquisition and retention

The business should initially prioritize direct outreach and developer-community engagement rather than paid advertising.

Customer acquisition cost should be measured as:

**CAC = Total acquisition expenditure / Number of new paying customers**

Retention should be measured through repeat analysis activity and subscription renewals.

A potential retention signal is whether customers return to compare current expenditure against previous reports after changing models, workload volumes, or provider pricing.

Without actual customer and marketing data, CAC, lifetime value, and payback period cannot be calculated reliably.

## 6. Gross margin and infrastructure efficiency

A major cost-control principle is to avoid using an LLM when deterministic application code is sufficient.

Spendcy therefore separates AI-assisted workload extraction from numerical cost calculations.

Potential infrastructure improvements include:

- Reusing validated workload data.
- Caching eligible public report responses.
- Keeping report payloads compact.
- Applying rate limits to expensive operations.
- Monitoring database and Redis usage.
- Setting provider-side usage alerts and limits where available.

The objective is to keep variable service costs low relative to subscription revenue without compromising the accuracy or security of the analysis.

## 7. Break-even analysis

A break-even calculation requires actual fixed operating expenses and contribution margin.

**Break-even customer count = Monthly fixed costs / Average monthly contribution per paying customer**

For illustration only, if fixed monthly operating costs were $300 and the average contribution per paying customer were $15, the business would require 20 paying customers to cover those fixed costs.

This example excludes taxes, founder compensation, and other unmodeled expenses.

## 8. Metrics required before commercialization

Spendcy should measure the following before claiming viable unit economics:

1. Actual monthly recurring revenue.
2. Paying customers by plan.
3. Variable infrastructure cost per active customer.
4. AI extraction cost per completed analysis.
5. Gross margin.
6. Customer acquisition cost.
7. Monthly churn.
8. Customer lifetime value.
9. Subscription conversion rate.
10. Average reports generated per customer.

## 9. Conclusion

Spendcy has a plausible subscription-based business model, but its commercial viability remains unvalidated.

The next step is to interview real LLM API users, verify that workload-aware cost analysis solves a recurring problem, and measure the actual service cost of delivering reports.

Pricing, margins, acquisition costs, and customer lifetime value should be revised using observed data rather than treating illustrative assumptions as business performance.