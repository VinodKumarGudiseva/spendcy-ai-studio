# Product Metrics

## North Star Metric: Qualified Meterline Opportunities Generated

The North Star metric is the number of qualified Meterline sales opportunities generated from completed Spendcy reports each month. A qualified opportunity is a report from a team with meaningful LLM spending and identifiable optimization potential that progresses to a sales conversation.

Spendcy is an occasional-use cost assessment tool, not a daily productivity application. Daily active users would therefore measure the wrong behavior. The product succeeds when it helps teams understand their LLM costs and creates relevant opportunities for Meterline.

## Three Input Metrics

1. **Report completion rate:** Percentage of visitors who submit workload information and successfully receive an optimization report. This measures whether the intake experience is understandable and usable.

2. **High-potential report rate:** Percentage of completed reports identifying more than $1,000 in potential monthly savings. This measures whether Spendcy attracts and identifies teams that fit Meterline's target customer profile.

3. **Qualified lead conversion rate:** Percentage of completed reports that result in a consented lead submission and subsequently qualify for a Meterline sales conversation. This measures whether the tool converts useful analysis into commercial interest.

## Initial Instrumentation

I would initially instrument landing-page visits, intake starts, successful report generation, report-generation failures, savings bands, report sharing, lead-form submissions, and qualified sales conversations.

Events should use anonymous report identifiers wherever possible. Email addresses and company information must not be included in public analytics events. Tracking must respect user consent and the application's privacy requirements.

## Direction-Change Threshold

As an initial experiment, evaluate the first 100 completed reports or the first 30 days, whichever comes later. If fewer than 5% of completed reports generate qualified sales conversations, investigate the target audience, savings thresholds, report credibility, and lead-capture experience before investing further in acquisition.

These are proposed initial targets, not measured results. They should be revised using actual funnel data and customer feedback.
