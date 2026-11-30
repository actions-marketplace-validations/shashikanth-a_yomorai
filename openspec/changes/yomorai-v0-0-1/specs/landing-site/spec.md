# Spec Delta

## Purpose

The public website that communicates Yomorai's proposition within seconds, shows the product honestly, and leads developers to documentation and installation.

## ADDED Requirements

### Requirement: Content coverage
ID LAND-001. The site SHALL present: value proposition, review workflow, core capabilities, real PR review and evidence examples, architecture overview, security and privacy model, bring-your-own-infrastructure model, open-source MIT positioning, quick start and documentation links, GitHub repository link, an example GitHub PR review, FAQ, and installation calls to action.

#### Scenario: Content audit
- **WHEN** the built site is checked against the content checklist
- **THEN** every listed section exists and is reachable from the navigation or page flow

### Requirement: Proposition in the first viewport
ID LAND-002. The first viewport SHALL state what Yomorai does (intent-aware verification of frontend PRs against production) and show a product visual and a primary call to action, at both 1440px and 390px widths.

#### Scenario: Five-second test
- **WHEN** the page loads at 390x844
- **THEN** the headline, one-line explanation and primary CTA are visible without scrolling

### Requirement: Truthful product imagery
ID LAND-003. Product screenshots, PR examples and evidence visuals SHALL be produced from real Yomorai runs against the sample application, and SHALL be labelled as such; no fabricated metrics, customer logos or testimonials SHALL appear.

#### Scenario: Example review provenance
- **WHEN** the example PR review is displayed
- **THEN** it links to the sample-application PR and review it was captured from

### Requirement: Approved landing design
ID LAND-004. The site SHALL implement the approved landing design specification (`docs/design/landing.md`), including its signature interactions, typography, colour and motion system.

#### Scenario: Design review
- **WHEN** the implemented site is reviewed against the design specification
- **THEN** each signature interaction and system token defined there is present

### Requirement: Accessibility and motion safety
ID LAND-005. The site SHALL meet WCAG 2.2 AA, be fully keyboard navigable, never hijack native scrolling in a way that blocks keyboard or assistive-technology users, and replace motion-heavy sequences with static equivalents under `prefers-reduced-motion: reduce`.

#### Scenario: Reduced motion
- **WHEN** the site loads with reduced motion preferred
- **THEN** scroll-linked animations are replaced by static states carrying the same information

### Requirement: Performance budget
ID LAND-006. On a mid-tier mobile profile the site SHALL achieve LCP ≤ 2.5s, CLS ≤ 0.05 and INP ≤ 200ms in lab measurement, with heavy visual effects loaded progressively after first paint.

#### Scenario: Lighthouse budget
- **WHEN** Lighthouse mobile runs against the production build
- **THEN** LCP, CLS and TBT meet the budget and the result is stored in CI
