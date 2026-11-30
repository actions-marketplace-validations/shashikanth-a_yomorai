# Spec Delta

## Purpose

Compares page structure and accessibility semantics between production and preview, and runs deterministic accessibility audits whose raw output stays available independent of AI explanation.

## ADDED Requirements

### Requirement: Semantic DOM comparison
ID DOM-001. Yomorai SHALL compare normalized DOM snapshots and report added, removed and changed semantic elements, headings, landmarks, interactive controls, visible text and ARIA attributes, matching elements by stable attributes, role and accessible name before position.

#### Scenario: Control removed
- **WHEN** a "Sign in" button present in production is absent in preview on the same route
- **THEN** a `missing_control` difference is reported with the production element evidence

### Requirement: Accessibility-tree comparison
ID DOM-002. Yomorai SHALL compare accessibility trees and report changes in role, accessible name, label association, focusability, state and keyboard focus order for matched nodes.

#### Scenario: Accessible name lost
- **WHEN** an icon button's accessible name changes from "Close dialog" to empty
- **THEN** a `broken_accessible_name` difference is reported with both tree nodes

### Requirement: Deterministic audit
ID DOM-003. Each checkpoint SHALL be audited with axe-core in both environments; Yomorai SHALL report violations new in preview, violations resolved in preview, and violations present in both, keeping the raw audit result stored and viewable.

#### Scenario: New contrast violation
- **WHEN** preview introduces a `color-contrast` violation absent in production
- **THEN** it is reported as a new violation with axe rule ID, impact, target selector and raw result reference

### Requirement: Deterministic and AI output separated
ID DOM-004. Any AI explanation of a DOM or accessibility difference SHALL be stored and displayed separately from, and labelled distinctly from, the deterministic observation it explains.

#### Scenario: Viewing an accessibility finding
- **WHEN** a user opens an accessibility finding
- **THEN** the axe result and tree diff are shown as "Observed" and the model text as "AI assessment"
