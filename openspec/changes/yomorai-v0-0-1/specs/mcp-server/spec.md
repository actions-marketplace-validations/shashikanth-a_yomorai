# Spec Delta

## Purpose

Exposes reviews to coding agents through Model Context Protocol tools with structured outputs, so an agent can verify its own frontend changes.

## ADDED Requirements

### Requirement: Tool set
ID MCP-001. The MCP server SHALL expose tools `start_review`, `get_review_status`, `list_findings`, `get_finding_evidence`, `get_affected_routes`, `generate_test_candidates` and `verify_change` with JSON-schema inputs and structured outputs.

#### Scenario: Tool discovery
- **WHEN** an MCP client lists tools
- **THEN** all seven tools are returned with input and output schemas

### Requirement: Agent verification loop
ID MCP-002. `verify_change` SHALL run a review of a local or preview URL against a baseline URL for given routes, and return findings plus an overall status, so an agent can iterate after modifying code.

#### Scenario: Agent fixes regression
- **WHEN** an agent calls `verify_change` before and after fixing a layout regression
- **THEN** the first result contains the regression finding and the second does not

### Requirement: Meaningful error states
ID MCP-003. Tool failures SHALL return structured errors with a stable code (`not_found`, `not_authorized`, `budget_exhausted`, `preview_not_found_for_sha`, `invalid_input`, `provider_unavailable`), message and retryability flag.

#### Scenario: Unknown review
- **WHEN** `get_review_status` is called with an unknown review ID
- **THEN** it returns error code `not_found` with `retryable: false`

### Requirement: MCP respects authorization and safety
ID MCP-004 (critical). MCP-initiated reviews SHALL be subject to the same approval, budget, production guard and secret rules as any other review; MCP SHALL NOT expose secret values or raw storage state.

#### Scenario: MCP review on PR without approval
- **WHEN** an agent calls `start_review` for a PR requiring approval
- **THEN** the result is status `pending_approval` and no execution starts
