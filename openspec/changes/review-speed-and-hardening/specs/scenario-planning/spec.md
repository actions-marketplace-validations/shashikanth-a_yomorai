# Spec Delta

## ADDED Requirements

### Requirement: Diff-scoped scenario planning
ID SCEN-010. By default the planner SHALL plan scenarios only for routes the pull request affects (direct impact, or rendering a changed component) plus configured critical routes, and SHALL derive at most 2 scenarios per route and viewport from discovered controls (configurable, 0–10). Routes and derived scenarios left out by this scoping SHALL be listed as omitted with reason `not_affected` or `per_route_limit`, never reported as passed (CLASS-007).

#### Scenario: Footer padding change
- **WHEN** a pull request changes only the footer component, rendered on 3 of 11 routes
- **THEN** scenarios are planned for those 3 routes (and configured critical routes), each with at most 2 derived scenarios per viewport, and the other routes appear as omitted with reason `not_affected`

### Requirement: Opt-in interaction scenarios only on changed routes
ID SCEN-011. With the opt-in `budgets.limits.deriveOn: changed_routes` (default `all_routes`: full coverage), derived scenarios (SCEN-007) SHALL run only on routes with a changed file in their transitive import graph, and on every route when a change is global or cannot be placed. Other routes keep their planned scenarios; the left-out ones SHALL be listed as `route_not_changed` with the reason, and the report SHALL note the setting.

#### Scenario: Default
- **WHEN** a repository does not set `deriveOn`
- **THEN** derived scenarios run on every planned route, as before

#### Scenario: Shared component
- **WHEN** scoping is on and a pull request changes `src/components/Price.tsx`, imported by the pages of `/`, `/products` and `/products/:id`
- **THEN** those three routes keep their derived scenarios and any other visited route gets only its planned scenarios

#### Scenario: Global or unplaceable change
- **WHEN** scoping is on and a pull request changes `src/styles/base.css` (imported by the shell for every route), a design token, `package.json`, a lockfile, build configuration, the route table or a file the import graph cannot place
- **THEN** every route counts as changed, nothing is limited, and the report says "No route was limited"

#### Scenario: One page changed
- **WHEN** scoping is on, a pull request changes only `src/routes/Products.tsx`, and the review also visits `/checkout` as a critical route
- **THEN** derived scenarios run on `/products`; those found on `/checkout` are listed as `route_not_changed` with the reason, the review is not partial, and the report notes which routes were limited
