# Spec Delta

## ADDED Requirements

### Requirement: Diff-scoped scenario planning
ID SCEN-010. By default the planner SHALL plan scenarios only for routes the pull request affects (direct impact, or rendering a changed component) plus configured critical routes, and SHALL derive at most 2 scenarios per route and viewport from discovered controls (configurable, 0–10). Routes and derived scenarios left out by this scoping SHALL be listed as omitted with reason `not_affected` or `per_route_limit`, never reported as passed (CLASS-007).

#### Scenario: Footer padding change
- **WHEN** a pull request changes only the footer component, rendered on 3 of 11 routes
- **THEN** scenarios are planned for those 3 routes (and configured critical routes), each with at most 2 derived scenarios per viewport, and the other routes appear as omitted with reason `not_affected`
