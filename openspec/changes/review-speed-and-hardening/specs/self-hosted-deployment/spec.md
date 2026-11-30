# Spec Delta

## ADDED Requirements

### Requirement: Placement and CPU limits configured
ID DEPLOYOPS-006. The generated Cloudflare configuration SHALL enable smart placement for the control-plane Worker and SHALL set the per-invocation CPU limit needed by the comparison steps (up to the platform maximum); `doctor` SHALL report a missing CPU limit on a paid plan as an error.

#### Scenario: Generated configuration
- **WHEN** `init` writes the deployment configuration
- **THEN** it contains smart placement and an explicit CPU limit, and `doctor` passes
